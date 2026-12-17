#!/usr/bin/env python3
"""
audit_site_qids.py — Find one place listed as several sites, through Wikidata. Read-only.

audit_site_variants.py finds one place written several ways ("Faiyum" / "Fayûm"). It
cannot find an ancient site and the present-day village it lies in, or a French and an
English name for the same city: "Magnesia on the Maeander" (Louvre) and "Tekin" (Berlin),
"Dali" and "Idalion", "Salamine" and "Salamis". The names share nothing; their Wikidata
items do. This lists, for review by hand:

  same          two sites carry the same Wikidata QID, or items with the same Pleiades id
                (P1584). Candidates for one site (normalize_present_day_names.py, a variant).
  inside        a site's item is located in (P131 / P276) the item of another site, and the
                points are within INSIDE_KM. Not the same place: a candidate for a findspot
                (precise_place) under the other site, e.g. a temple inside a city.
  no_country    a place stored with no country_en has, case- and accent-folded, exactly the
                name of a site in a country. Every such country is listed ("Salamine" is
                Salamis on Cyprus and Salamína in Greece): the reviewer chooses, nothing is
                picked here.

QIDs come from the matching reports (etl/wikidata/match_wikidata*.py: rows with a qid, any
confidence, the confidence is shown) and from the exported store
backend/src/api/linked-data/lib/wikidata-ids.json. A site the matcher did not match has no
QID and is not compared; the summary says how many objects that leaves out.

Wikidata claims (P1584, P131, P276) are read through the matcher's disk cache
(etl/reports/wikidata_cache/), 1 request/second, generic User-Agent. With --no-network only
the cache is used and the summary says what was missing. Nothing in the database is changed.

Usage (from etl/):
    python3 audit/audit_site_qids.py                  # reports/site_qid_groups.csv
    python3 audit/audit_site_qids.py --no-network     # cache only
    python3 audit/audit_site_qids.py --country Cyprus
    python3 audit/audit_site_qids.py --self-test      # checks the grouping rules, no database
"""

import argparse
import csv
import json
import os
import sys
from collections import defaultdict
from pathlib import Path

ETL = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ETL))  # modules in etl/ itself and in its folders

REPORTS = ETL / "reports"
STORE = ETL.parent / "backend" / "src" / "api" / "linked-data" / "lib" / "wikidata-ids.json"
MATCH_REPORTS = ("wikidata_match_places_full.csv", "wikidata_match_places_phase_a.csv",
                 "wikidata_match_places_phase_b.csv")
INSIDE_KM = 25.0  # the matcher's SITE_RADIUS_KM
SPARQL_BATCH = 150
COLUMNS = ["group", "relation", "evidence", "country", "label", "objects", "qid", "qid_confidence",
           "pleiades", "km_from_first", "spellings", "institutions"]


def fold(s):
    from wikidata.match_wikidata import fold as mw_fold
    return mw_fold(s)


# ----------------------------------------------------------------------------- QIDs
def load_qids(reports=REPORTS, store=STORE):
    """(folded country, folded site label) -> (qid, confidence, source). The store wins over reports."""
    out = {}
    for name in MATCH_REPORTS:
        path = Path(reports) / name
        if not path.exists():
            continue
        with open(path, encoding="utf-8") as fh:
            for r in csv.DictReader(fh):
                if not (r.get("qid") or "").strip() or not (r.get("site_or_name") or "").strip():
                    continue
                if "site=" not in (r.get("key") or ""):
                    continue  # countries and institutions
                out[(fold(r["country"]), fold(r["site_or_name"]))] = (
                    r["qid"].strip(), r.get("confidence") or "", name)
    if Path(store).exists():
        sites = json.loads(Path(store).read_text(encoding="utf-8")).get("sites") or {}
        for country, by_label in sites.items():
            for label, e in (by_label or {}).items():
                if e.get("qid"):
                    out[(fold(country), fold(label))] = (e["qid"], e.get("confidence") or "", "wikidata-ids.json")
    return out


def fetch_claims(http, qids):
    """QID -> {"pleiades": set, "in": set of QIDs (P131, P276)}. Missing from cache/network: absent."""
    from wikidata.match_wikidata import qid_of
    out = {}
    qids = sorted(set(qids))
    for i in range(0, len(qids), SPARQL_BATCH):
        vals = " ".join(f"wd:{q}" for q in qids[i:i + SPARQL_BATCH])
        rows = http.sparql(f"""SELECT ?item ?pl ?loc WHERE {{
  VALUES ?item {{ {vals} }}
  OPTIONAL {{ ?item wdt:P1584 ?pl }}
  OPTIONAL {{ ?item wdt:P131|wdt:P276 ?loc }}
}}""")
        if rows is None:
            continue
        for q in qids[i:i + SPARQL_BATCH]:
            out[q] = {"pleiades": set(), "in": set()}
        for r in rows:
            c = out[qid_of(r["item"]["value"])]
            if "pl" in r:
                c["pleiades"].add(r["pl"]["value"])
            if "loc" in r:
                c["in"].add(qid_of(r["loc"]["value"]))
    return out


# ----------------------------------------------------------------------------- grouping
def km(a, b):
    from audit.audit_site_variants import km as variants_km
    return variants_km(a, b)


def find_groups(sites, claims):
    """sites: dicts with country_en, label, n, pt, qid. Returns [(relation, evidence, members)]."""
    with_qid = [s for s in sites if s.get("qid")]
    out = []

    # same: one QID or one Pleiades id
    parent = {}

    def root(i):
        while parent.setdefault(i, i) != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    evidence = defaultdict(set)
    for field, label in (("qid", "QID"), ("pleiades", "Pleiades")):
        buckets = defaultdict(list)
        for s in with_qid:
            ids = {s["qid"]} if field == "qid" else claims.get(s["qid"], {}).get("pleiades", set())
            for x in ids:
                buckets[x].append(s)
        for x, b in buckets.items():
            for a, c in zip(b, b[1:]):
                parent[root(id(a))] = root(id(c))
                evidence[id(a)].add(f"{label} {x}")
                evidence[id(c)].add(f"{label} {x}")
    groups = defaultdict(list)
    for s in with_qid:
        if id(s) in parent:
            groups[root(id(s))].append(s)
    for members in groups.values():
        if len(members) > 1:
            ev = sorted(set().union(*(evidence[id(m)] for m in members)))
            out.append(("same", "; ".join(ev), sorted(members, key=lambda m: -m["n"])))

    # inside: A's item is located in B's item, points close
    by_qid = defaultdict(list)
    for s in with_qid:
        by_qid[s["qid"]].append(s)
    for s in with_qid:
        for parent_qid in sorted(claims.get(s["qid"], {}).get("in", ())):
            if parent_qid == s["qid"]:
                continue
            parents = [p for p in by_qid.get(parent_qid, ())
                       if s.get("pt") and p.get("pt") and km(s["pt"], p["pt"]) <= INSIDE_KM]
            if parents:  # the containing site(s) first, the contained site last
                out.append(("inside", f"{s['qid']} located in {parent_qid}",
                            sorted(parents, key=lambda m: -m["n"]) + [s]))
    return out


def find_countryless(countryless, sites):
    """Places with no country whose folded name equals a site's label or one of its spellings."""
    names = defaultdict(list)
    for s in sites:
        for n in {s["label"], *(s.get("spellings") or [])}:
            if n:
                names[fold(n)].append(s)
    out = []
    for c in countryless:
        hits = {id(s): s for s in names.get(fold(c["label"]), [])}
        if hits:
            members = [c] + sorted(hits.values(), key=lambda m: -m["n"])
            countries = sorted({m["country_en"] for m in members[1:]})
            out.append(("no_country", "same name in " + ", ".join(countries), members))
    return out


# ----------------------------------------------------------------------------- database (read-only)
def load_countryless(cur, expr, key):
    cur.execute(f"""
        SELECT {key} AS site_key, mode() WITHIN GROUP (ORDER BY {expr}) AS label,
               array_agg(DISTINCT {expr}) AS spellings, COUNT(*) AS n,
               avg(COALESCE(manual_latitude, latitude)) AS lat, avg(COALESCE(manual_longitude, longitude)) AS lon,
               array_agg(DISTINCT institution_name) AS institutions
        FROM museum_objects
        WHERE published_at IS NOT NULL AND NULLIF(BTRIM(country_en::text), '') IS NULL
        GROUP BY 1
    """)
    cols = [d[0] for d in cur.description]
    rows = [dict(zip(cols, r)) for r in cur.fetchall()]
    rows = [r for r in rows if r["label"] and fold(r["label"]) not in ("", "unknown", "n a")]
    for r in rows:
        r["country_en"] = ""
        r["pt"] = (float(r["lat"]), float(r["lon"])) if r["lat"] is not None else None
    return rows


def write(groups, path):
    os.makedirs(path.parent, exist_ok=True)
    with open(path, "w", newline="", encoding="utf-8") as fh:
        w = csv.writer(fh)
        w.writerow(COLUMNS)
        for g, (relation, ev, members) in enumerate(groups, 1):
            first = members[0]
            print(f"\n#{g} {relation}  [{ev}]")
            for m in members:
                d = f"{km(first['pt'], m['pt']):.1f}" if first.get("pt") and m.get("pt") else ""
                print(f"   {m['country_en'] or '(no country)':<14} {m['label']:<42} {m['n']:>6}  "
                      f"{m.get('qid') or '':<11} {d:>7} km  {'; '.join(sorted(m.get('institutions') or []))[:70]}")
                w.writerow([g, relation, ev, m["country_en"], m["label"], m["n"], m.get("qid") or "",
                            m.get("qid_confidence") or "", " | ".join(sorted(m.get("pleiades") or [])), d,
                            " | ".join(sorted(x for x in (m.get("spellings") or []) if x)),
                            " | ".join(sorted(m.get("institutions") or []))])


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--country")
    p.add_argument("--no-network", action="store_true", help="use the Wikidata cache only")
    p.add_argument("--self-test", action="store_true", help="check the grouping rules and exit")
    args = p.parse_args()
    if args.self_test:
        return self_test()

    from audit.audit_places import get_conn
    from audit.audit_site_variants import load_sites, place_group_sql
    from wikidata.match_wikidata import Http

    conn = get_conn()
    conn.set_session(readonly=True, autocommit=True)
    try:
        with conn.cursor() as cur:
            sites = load_sites(cur, args.country)
            expr, key = place_group_sql()
            countryless = [] if args.country else load_countryless(cur, expr, key)
    finally:
        conn.close()

    qids = load_qids()
    for s in sites:
        s["pt"] = (float(s["lat"]), float(s["lon"]))
        hit = qids.get((fold(s["country_en"]), fold(s["label"])))
        if hit:
            s["qid"], s["qid_confidence"], _ = hit
    matched = [s for s in sites if s.get("qid")]
    http = Http(network=not args.no_network)
    claims = fetch_claims(http, [s["qid"] for s in matched])
    for s in matched:
        s["pleiades"] = claims.get(s["qid"], {}).get("pleiades", set())

    groups = find_groups(sites, claims) + find_countryless(countryless, sites)
    path = REPORTS / "site_qid_groups.csv"
    write(groups, path)

    n_all = sum(s["n"] for s in sites)
    n_q = sum(s["n"] for s in matched)
    by = defaultdict(int)
    for r, *_ in groups:
        by[r] += 1
    print(f"\nSites with a QID: {len(matched)} of {len(sites)} ({n_q} of {n_all} objects); "
          f"claims read for {len(claims)} QIDs.")
    if not qids:
        print("No QIDs found: run etl/wikidata/match_wikidata.py first (reports/wikidata_match_places_*.csv).")
    if http.missing or http.errors:
        print(f"Wikidata: {http.missing} queries not in cache, {len(http.errors)} failed; "
              "Pleiades and 'inside' links are incomplete.")
    print(f"Groups: {dict(by)}. CSV: {path}")


# ----------------------------------------------------------------------------- self-test
def self_test():
    def site(country, label, n, pt, qid=None, spellings=()):
        return dict(country_en=country, label=label, n=n, pt=pt, qid=qid, spellings=list(spellings), institutions=[])

    magnesia = site("Turkey", "Magnesia on the Maeander", 52, (37.85, 27.53), "Q_MAG")
    meander = site("Turkey", "Magnesia on the Meander", 22, (37.85, 27.53), "Q_MAG")
    tekin = site("Turkey", "Tekin", 11, (37.86, 27.52), "Q_TEKIN")
    temple = site("Turkey", "Temple of Artemis", 3, (37.85, 27.53), "Q_TEMPLE")
    far = site("Turkey", "Far away", 4, (39.0, 30.0), "Q_FAR")
    dali = site("Cyprus", "Dali", 275, (35.02, 33.42), "Q_DALI")
    idalion = site("Cyprus", "Idalion", 1, (35.02, 33.42), "Q_IDALION")
    luxor_a = site("Egypt", "Asasif", 10, (25.73, 32.61), "Q_ASASIF")
    luxor_b = site("Egypt", "Deir el-Bahri", 10, (25.74, 32.61), "Q_DEB")
    claims = {
        "Q_MAG": {"pleiades": {"599779"}, "in": {"Q_GERMENCIK"}},
        "Q_TEKIN": {"pleiades": set(), "in": {"Q_GERMENCIK"}},
        "Q_TEMPLE": {"pleiades": set(), "in": {"Q_MAG"}},
        "Q_FAR": {"pleiades": set(), "in": {"Q_MAG"}},
        "Q_DALI": {"pleiades": {"707569"}, "in": set()},
        "Q_IDALION": {"pleiades": {"707569"}, "in": set()},
        "Q_ASASIF": {"pleiades": set(), "in": {"Q_LUXOR"}},
        "Q_DEB": {"pleiades": set(), "in": {"Q_LUXOR"}},
    }
    sites = [magnesia, meander, tekin, temple, far, dali, idalion, luxor_a, luxor_b]
    groups = find_groups(sites, claims)
    same = [{m["label"] for m in ms} for r, _, ms in groups if r == "same"]
    inside = [(ms[0]["label"], ms[-1]["label"]) for r, _, ms in groups if r == "inside"]
    checks = [
        ("same QID groups the two spellings", {"Magnesia on the Maeander", "Magnesia on the Meander"} in same),
        ("same Pleiades id groups Dali and Idalion", {"Dali", "Idalion"} in same),
        ("a shared administrative parent alone is not a match", not any("Tekin" in g for g in same)),
        ("Luxor findspots stay separate", not any("Asasif" in g for g in same)),
        ("a temple inside the site is reported once, under both spellings",
         [len(ms) for r, _, ms in groups if r == "inside" and ms[-1] is temple] == [3]),
        ("inside needs nearby points", not any(c == "Far away" for _, c in inside)),
    ]
    salamine_cy = site("Cyprus", "Salamis", 2, (35.18, 33.90), spellings=["Salamine"])
    salamina_gr = site("Greece", "Salamina", 5, (37.96, 23.49), spellings=["Salamine"])
    milet = site("Turkey", "Milet", 58, (37.53, 27.28))
    orphan = [dict(country_en="", label="Salamine", n=3, pt=None, institutions=[]),
              dict(country_en="", label="Milet", n=7, pt=None, institutions=[]),
              dict(country_en="", label="Nowhere", n=1, pt=None, institutions=[])]
    cl = find_countryless(orphan, [salamine_cy, salamina_gr, milet])
    checks += [
        ("a countryless name lists every country it names", any(
            g[2][0]["label"] == "Salamine" and {m["country_en"] for m in g[2][1:]} == {"Cyprus", "Greece"} for g in cl)),
        ("countryless Milet finds Milet", any(g[2][0]["label"] == "Milet" for g in cl)),
        ("an unknown name finds nothing", not any(g[2][0]["label"] == "Nowhere" for g in cl)),
    ]
    tmp = Path(os.environ.get("TMPDIR", "/tmp")) / "audit_site_qids_selftest"
    tmp.mkdir(parents=True, exist_ok=True)
    (tmp / "wikidata_match_places_full.csv").write_text(
        "key,country,site_or_name,qid,confidence\n"
        "country=Turkey&site=Tekin,Turkey,Tekin,Q1,accepted\n"
        "country=Turkey,Turkey,,Q43,accepted\n"
        "country=Cyprus&site=Dali,Cyprus,Dali,,none\n", encoding="utf-8")
    (tmp / "store.json").write_text(json.dumps({"sites": {"Turkey": {"Tekin": {"qid": "Q2", "confidence": "accepted"}}}}),
                                    encoding="utf-8")
    q = load_qids(tmp, tmp / "store.json")
    checks += [
        ("the exported store wins over a report", q.get(("turkey", "tekin"), ("",))[0] == "Q2"),
        ("rows without a qid and country rows are skipped", len(q) == 1),
    ]
    bad = [name for name, ok in checks if not ok]
    for name, ok in checks:
        print(("ok   " if ok else "FAIL ") + name)
    if bad:
        sys.exit(1)


if __name__ == "__main__":
    main()
