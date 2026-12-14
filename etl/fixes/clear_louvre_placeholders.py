#!/usr/bin/env python3
"""
clear_louvre_placeholders.py — empty img_url where the Louvre serves its own "Œuvre recherchée"
placeholder instead of a photograph.

The Louvre answers 200 with the same grey placeholder file (exactly 22,302 bytes) for records
that have no photo. Those rows then show a grey tile with text in the feed. With img_url empty they
are listed after the images as plain inventory numbers, like every record without an image.

How: a HEAD request per Louvre row with an img_url (the stored URL as is) and a check of
Content-Length. Results are kept in a jsonl cache, so an interrupted run resumes; run it again
with --apply to write. Nothing is copied or downloaded: HEAD only.

Dry run by default. Reads DB credentials from backend/.env (--env to point elsewhere).
Undo: the report file lists id and the old img_url of every changed row (--undo REPORT).

Usage:
    python fixes/clear_louvre_placeholders.py --env /path/to/backend/.env --cache cache.jsonl          # scan, report
    python fixes/clear_louvre_placeholders.py --env ... --cache cache.jsonl --apply --report report.jsonl
    python fixes/clear_louvre_placeholders.py --env ... --undo report.jsonl
Run on the Mac with: caffeinate -is taskpolicy -B python3 fixes/clear_louvre_placeholders.py ...
"""

import argparse
import concurrent.futures as cf
import json
import os
import sys
import threading
import time
import urllib.error
import urllib.request

import psycopg2

PLACEHOLDER_BYTES = 22302
INSTITUTION = "Musée du Louvre"
UA = "ExSitu placeholder check (HEAD only)"


def load_env(path):
    env = {}
    for line in open(path, encoding="utf-8"):
        line = line.strip()
        if line and not line.startswith("#") and "=" in line:
            k, v = line.split("=", 1)
            env[k.strip()] = v.strip().strip('"').strip("'")
    return env


def connect(env_path):
    e = load_env(env_path)
    return psycopg2.connect(
        host=e.get("DATABASE_HOST", "127.0.0.1"), port=int(e.get("DATABASE_PORT", "5432")),
        user=e["DATABASE_USERNAME"], password=e.get("DATABASE_PASSWORD", ""), dbname=e["DATABASE_NAME"],
    )


def head_length(url):
    """Content-Length of a HEAD request, or an error string (a 404 page is a different length)."""
    req = urllib.request.Request(url, method="HEAD", headers={"User-Agent": UA})
    for attempt in range(3):
        try:
            with urllib.request.urlopen(req, timeout=25) as r:
                return int(r.headers.get("Content-Length") or -1)
        except urllib.error.HTTPError as err:
            if err.code in (404, 403, 410):
                return f"http{err.code}"
            time.sleep(1 + attempt * 2)
        except Exception:
            time.sleep(1 + attempt * 2)
    return "error"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--env", default="backend/.env")
    ap.add_argument("--cache", default="louvre_placeholder_cache.jsonl")
    ap.add_argument("--report", default="louvre_placeholder_report.jsonl")
    ap.add_argument("--workers", type=int, default=6)
    ap.add_argument("--limit", type=int, default=0, help="scan only this many rows (testing)")
    ap.add_argument("--apply", action="store_true")
    ap.add_argument("--undo")
    args = ap.parse_args()

    conn = connect(args.env)
    cur = conn.cursor()

    if args.undo:
        n = 0
        for line in open(args.undo, encoding="utf-8"):
            r = json.loads(line)
            cur.execute("UPDATE museum_objects SET img_url = %s WHERE id = %s AND img_url IS NULL", (r["img_url"], r["id"]))
            n += cur.rowcount
        conn.commit()
        print(f"restored {n} rows")
        return

    cur.execute("SELECT id, img_url FROM museum_objects WHERE institution_name = %s AND img_url IS NOT NULL AND img_url <> '' ORDER BY id", (INSTITUTION,))
    rows = cur.fetchall()
    if args.limit:
        rows = rows[: args.limit]
    done = {}
    if os.path.exists(args.cache):
        for line in open(args.cache, encoding="utf-8"):
            try:
                r = json.loads(line)
                done[r["id"]] = r["len"]
            except Exception:
                pass
    todo = [(i, u) for i, u in rows if i not in done]
    print(f"{len(rows)} rows with an image, {len(done)} cached, {len(todo)} to check", flush=True)

    lock = threading.Lock()
    out = open(args.cache, "a", encoding="utf-8")
    count = [0]
    start = time.time()

    def work(item):
        i, u = item
        n = head_length(u)
        with lock:
            out.write(json.dumps({"id": i, "len": n}) + "\n")
            done[i] = n
            count[0] += 1
            if count[0] % 2000 == 0:
                out.flush()
                rate = count[0] / (time.time() - start)
                ph = sum(1 for v in done.values() if v == PLACEHOLDER_BYTES)
                print(f"{count[0]}/{len(todo)}  {rate:.1f}/s  placeholders so far {ph}", flush=True)

    with cf.ThreadPoolExecutor(args.workers) as ex:
        list(ex.map(work, todo))
    out.flush()

    placeholder = [(i, u) for i, u in rows if done.get(i) == PLACEHOLDER_BYTES]
    errors = sum(1 for i, _ in rows if done.get(i) == "error")
    print(f"placeholders: {len(placeholder)} of {len(rows)}; unchecked after retries: {errors}")
    if not args.apply:
        print("dry run: nothing written (use --apply)")
        return
    with open(args.report, "w", encoding="utf-8") as rep:
        for i, u in placeholder:
            rep.write(json.dumps({"id": i, "img_url": u}) + "\n")
    for i, _ in placeholder:
        cur.execute("UPDATE museum_objects SET img_url = NULL WHERE id = %s AND institution_name = %s", (i, INSTITUTION))
    conn.commit()
    print(f"img_url emptied on {len(placeholder)} rows; undo list in {args.report}")


if __name__ == "__main__":
    sys.exit(main())
