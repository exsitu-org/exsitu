#!/usr/bin/env python3
"""
fill_source_read_at.py — the day a record was last read at its institution (museum_objects.source_read_at).

Not the day of import, and not the day of a correction: both can be later than the reading. The day comes from
  1. the reading's own log, where it kept a day per record (Louvre, Weltmuseum Wien);
  2. else READ below: the first day of the reading, from the files it left. A record is never older than its day says.
Records read before these logs existed stay empty: the Staatliche Museen zu Berlin from museum-digital and The Met
(both imported in 2024; later runs re-read single fields, not whole records). An existing later day is kept.

    python3 sources/fill_source_read_at.py --collect data/source_read_at.jsonl --louvre FILE --wmw FILE --smvk FILE
    python3 sources/fill_source_read_at.py --days data/source_read_at.jsonl             # dry run
    python3 sources/fill_source_read_at.py --days data/source_read_at.jsonl --apply
"""
import argparse
import json
import re
import sys
from collections import defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from audit.audit_places import get_conn

BATCH = 20000
# (day, SQL condition on museum_objects). Only literals of this file: nothing is taken from input.
READ = [
    ("2026-10-09", "source_link NOT LIKE '%id.rijksmuseum.nl%' AND created_at::date = '2026-10-09'"),  # Europeana scan, 51 institutions
    ("2026-10-15", "institution_name = 'Rijksmuseum'"),
    ("2026-10-17", "institution_name = 'Ethnologisches Museum' AND geocoding_notes LIKE '[smb-search]%'"),
    ("2026-07-13", "institution_name = 'Art Institute of Chicago'"),
    ("2026-10-22", "institution_name = 'The Walters Art Museum'"),
    ("2026-12-23", "institution_name = 'The Cleveland Museum of Art'"),
    ("2026-12-23", "institution_name = 'Penn Museum'"),
    ("2026-12-23", "source_link LIKE 'https://pop.culture.gouv.fr/%'"),  # Joconde
    ("2026-12-23", "geocoding_notes LIKE '[smithsonian]%'"),
    ("2026-12-24", "institution_name = 'Victoria and Albert Museum'"),  # refresh_vam.py keeps it current from here on
    ("2026-12-27", "geocoding_notes LIKE '[vhmml]%'"),  # the day of HMML's data file
]
DAY = re.compile(r"\d{4}-\d\d-\d\d")


def newest(records):
    """{link: day} from (link, day) pairs; the latest reading of a link counts."""
    days = {}
    for link, day in records:
        if link and day and DAY.fullmatch(day) and day > days.get(link, ""):
            days[link] = day
    return days


def collect(args):
    def lines(path):
        with open(path, encoding="utf-8") as f:
            for line in f:
                if line.strip():
                    yield json.loads(line)

    def pairs():
        for path, key in ((args.louvre, "ark"), (args.wmw, "url")):
            for r in lines(path) if path else ():
                if r.get("status") == 200:
                    yield r[key], r.get("fetched")
        for r in lines(args.smvk) if args.smvk else ():  # its run of 22 October kept no day per page
            if r.get("fields"):
                yield r["url"], "2026-10-22"

    days = newest(pairs())
    by_day = defaultdict(list)
    for link, day in days.items():
        by_day[day].append(link)
    with open(args.collect, "w", encoding="utf-8") as f:
        for day in sorted(by_day):
            f.write(json.dumps({"day": day, "links": sorted(by_day[day])}) + "\n")
    print(f"{len(days)} links on {len(by_day)} days")


def fill(args):
    from psycopg2.extras import execute_values

    conn = get_conn()
    cur = conn.cursor()
    cur.execute("CREATE TEMP TABLE read_days (id integer PRIMARY KEY, day date)")
    for day, condition in READ:
        cur.execute(f"INSERT INTO read_days SELECT id, %s::date FROM museum_objects WHERE {condition.replace('%', '%%')} "
                    "ON CONFLICT (id) DO UPDATE SET day = GREATEST(read_days.day, EXCLUDED.day)", (day,))
        print(f"{day}  {cur.rowcount:>7}  {condition}")
    if args.days:
        cur.execute("CREATE TEMP TABLE links (link text PRIMARY KEY, day date)")
        for line in open(args.days, encoding="utf-8"):
            r = json.loads(line)
            execute_values(cur, "INSERT INTO links VALUES %s", [(link, r["day"]) for link in r["links"]], page_size=5000)
        cur.execute("""INSERT INTO read_days SELECT m.id, l.day FROM museum_objects m JOIN links l ON l.link = m.source_link
                       ON CONFLICT (id) DO UPDATE SET day = GREATEST(read_days.day, EXCLUDED.day)""")
        print(f"by link     {cur.rowcount:>7}  {args.days}")
    cur.execute("""DELETE FROM read_days d USING museum_objects m
                   WHERE m.id = d.id AND (m.source_read_at >= d.day OR m.review_status = 'verified')""")
    cur.execute("""SELECT count(*), count(d.day), count(COALESCE(d.day, m.source_read_at)) FROM museum_objects m
                   LEFT JOIN read_days d USING (id) WHERE m.published_at IS NOT NULL""")
    total, new, known = cur.fetchone()
    print(f"\n{total} published records: {new} get a day, {known} have one then, {total - known} stay empty")
    cur.execute("""SELECT m.institution_name, count(*) FROM museum_objects m LEFT JOIN read_days d USING (id)
                   WHERE m.published_at IS NOT NULL AND COALESCE(d.day, m.source_read_at) IS NULL
                   GROUP BY 1 ORDER BY 2 DESC LIMIT 15""")
    for name, n in cur.fetchall():
        print(f"  empty {n:>7}  {name}")
    if not args.apply:
        conn.rollback()
        print("Dry run: nothing written. Use --apply.")
        return
    cur.execute("SELECT id FROM read_days ORDER BY id")
    ids = [r[0] for r in cur.fetchall()]
    conn.commit()  # the temporary table stays for the session; rows are written in batches, so no long lock
    for i in range(0, len(ids), BATCH):
        cur.execute("""UPDATE museum_objects m SET source_read_at = d.day FROM read_days d
                       WHERE d.id = m.id AND d.id BETWEEN %s AND %s""", (ids[i], ids[min(i + BATCH, len(ids)) - 1]))
        conn.commit()
    print(f"Written: {len(ids)} rows.")


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--collect", type=Path, help="write the days kept per record to this file, and stop")
    for name in ("louvre", "wmw", "smvk"):
        parser.add_argument(f"--{name}", type=Path, help="with --collect: the reading's log (JSONL)")
    parser.add_argument("--days", type=Path, help="the file --collect wrote")
    parser.add_argument("--apply", action="store_true", help="write (default: dry run)")
    args = parser.parse_args()
    collect(args) if args.collect else fill(args)


if __name__ == "__main__":
    main()
