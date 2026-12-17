#!/usr/bin/env python3
"""
audit_inventory_series.py — Unlocated objects whose inventory series points to one site. Read-only.

Museums number objects in series that often follow a find or an excavation: in the
Antikensammlung, "FA-Perg13a-0027" and its neighbours are photographs from Pergamon,
"FA-Mag14-…" from Magnesia. Where most of a series is located at one site and some members
are not ("FA-Perg11b-0001": place "N/A"), the unlocated members are listed here with that
site as a candidate, for review by hand. This is a review queue, not a placement:
METHODOLOGY places an origin only where the record itself names it, so nothing here is
applied, and a candidate is only as good as the reviewer's check of the source record.

Series, within one institution:
  fine     the inventory number with its last number taken off: "FA-Perg13a-0027" -> "FA-Perg13a-#",
           "LP 2585" -> "LP #", "MND 1183.e" -> "MND #.e"
  coarse   the letters before the first digit: "FA-Perg13a-0027" -> "FA-Perg"
A series needs at least two letters (plain numbers are not a series). The fine series is
used when it has MIN_LOCATED located members; otherwise the coarse one.

A candidate needs:
  - MIN_LOCATED located members in the series, and
  - one site (the map's site key, as in audit_site_variants.py) holding at least SHARE of them.
Columns say how strong it is (located, share, the other sites), and flag:
  raw_place        the record has a place name of its own that did not locate
                   ("Theaterorchestra, Boden"): maybe a findspot under the site, not a new place
  country_differs  the record's own country_en is not the candidate site's country
  audited          the point was removed by an audit (geocoding_notes): it was taken off on purpose

Usage (from etl/):
    python3 audit/audit_inventory_series.py                               # reports/inventory_series.csv
    python3 audit/audit_inventory_series.py --institution Antikensammlung
    python3 audit/audit_inventory_series.py --self-test                   # checks the series rules, no database
"""

import argparse
import csv
import os
import re
import sys
from collections import Counter, defaultdict
from pathlib import Path

ETL = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ETL))

REPORTS = ETL / "reports"
MIN_LOCATED = 5
SHARE = 0.9
EMPTY_PLACES = {"", "n/a", "na", "unknown", "unbekannt", "inconnu", "-", "?"}
COLUMNS = ["institution", "series", "level", "inventory_number", "object_id", "candidate_site", "candidate_country",
           "located_in_series", "at_candidate", "share", "other_sites", "flags", "raw_place", "own_country",
           "geocoding_notes", "source_link"]


def series_keys(inventory):
    """(fine, coarse) series of an inventory number; None where it has no series."""
    s = re.sub(r"\s+", " ", (inventory or "").strip())
    m = re.match(r"^(.*?)(\d+)(\D*)$", s)
    if not m:
        return None, None
    fine = f"{m.group(1)}#{m.group(3)}"
    lead = re.match(r"^[^\d]*", s).group(0).strip(" -_./,")
    fine = fine if len(re.findall(r"[A-Za-zÀ-ÿ]", m.group(1))) >= 2 else None
    coarse = lead if len(re.findall(r"[A-Za-zÀ-ÿ]", lead)) >= 2 else None
    return fine, coarse


def has_own_place(raw):
    return (raw or "").strip().lower() not in EMPTY_PLACES


def find_candidates(rows):
    """rows: dicts with institution, inventory_number, located, site_key, label, country, ... -> candidate rows."""
    series = defaultdict(list)  # (institution, level, key) -> rows
    for r in rows:
        fine, coarse = series_keys(r["inventory_number"])
        r["_fine"], r["_coarse"] = fine, coarse
        if fine:
            series[(r["institution"], "fine", fine)].append(r)
        if coarse:
            series[(r["institution"], "coarse", coarse)].append(r)

    def verdict(members):
        located = [m for m in members if m["located"]]
        if len(located) < MIN_LOCATED:
            return None
        sites = Counter((m["country"], m["site_key"]) for m in located)
        (top, n), = sites.most_common(1)
        if n / len(located) < SHARE:
            return None
        labels = {}
        for m in located:
            labels.setdefault((m["country"], m["site_key"]), m["label"])
        others = "; ".join(f"{labels[k]} ({k[0]}) x{c}" for k, c in sites.most_common()[1:])
        return dict(country=top[0], label=labels[top], located=len(located), at=n, share=n / len(located),
                    others=others)

    verdicts = {}
    out = []
    for r in rows:
        if r["located"]:
            continue
        for level, key in (("fine", r["_fine"]), ("coarse", r["_coarse"])):
            if not key:
                continue
            k = (r["institution"], level, key)
            if k not in verdicts:
                verdicts[k] = verdict(series[k])
            v = verdicts[k]
            if v is None:
                if level == "fine" and len([m for m in series[k] if m["located"]]) >= MIN_LOCATED:
                    break  # enough evidence at the fine level and it is mixed: the coarse series must not overrule it
                continue
            flags = []
            if has_own_place(r.get("raw_place")):
                flags.append("raw_place")
            if (r.get("own_country") or "").strip() and r["own_country"].strip() != v["country"]:
                flags.append("country_differs")
            if (r.get("geocoding_notes") or "").strip():
                flags.append("audited")
            out.append(dict(institution=r["institution"], series=key, level=level,
                            inventory_number=r["inventory_number"], object_id=r.get("id"),
                            candidate_site=v["label"], candidate_country=v["country"],
                            located_in_series=v["located"], at_candidate=v["at"], share=f"{v['share']:.2f}",
                            other_sites=v["others"], flags=" ".join(flags), raw_place=r.get("raw_place") or "",
                            own_country=r.get("own_country") or "", geocoding_notes=r.get("geocoding_notes") or "",
                            source_link=r.get("source_link") or ""))
            break
    out.sort(key=lambda c: (c["institution"], c["series"], c["inventory_number"]))
    return out


# ----------------------------------------------------------------------------- database (read-only)
def load_rows(cur, institution=None):
    from audit.audit_site_variants import place_group_sql
    expr, key = place_group_sql()
    where = "AND institution_name = %(i)s" if institution else ""
    cur.execute(f"""
        SELECT id, institution_name, BTRIM(inventory_number),
               (COALESCE(manual_latitude, latitude) IS NOT NULL AND COALESCE(manual_longitude, longitude) IS NOT NULL),
               {key}, {expr}, NULLIF(BTRIM(country_en::text), ''), place_name, geocoding_notes, source_link
        FROM museum_objects
        WHERE published_at IS NOT NULL AND NULLIF(BTRIM(inventory_number), '') IS NOT NULL {where}
    """, {"i": institution} if institution else None)
    rows = []
    for oid, inst, inv, located, skey, label, country, raw, notes, link in cur.fetchall():
        rows.append(dict(id=oid, institution=inst, inventory_number=inv, located=bool(located),
                         site_key=skey if located else None, label=label if located else None,
                         country=country if located else None, own_country=country,
                         raw_place=raw, geocoding_notes=notes, source_link=link))
    return rows


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--institution")
    p.add_argument("--self-test", action="store_true", help="check the series rules and exit")
    args = p.parse_args()
    if args.self_test:
        return self_test()

    from audit.audit_places import get_conn
    conn = get_conn()
    conn.set_session(readonly=True, autocommit=True)
    try:
        with conn.cursor() as cur:
            rows = load_rows(cur, args.institution)
    finally:
        conn.close()

    cands = find_candidates(rows)
    os.makedirs(REPORTS, exist_ok=True)
    path = REPORTS / "inventory_series.csv"
    with open(path, "w", newline="", encoding="utf-8") as fh:
        w = csv.DictWriter(fh, fieldnames=COLUMNS)
        w.writeheader()
        w.writerows(cands)

    unlocated = Counter(r["institution"] for r in rows if not r["located"])
    found = Counter(c["institution"] for c in cands)
    per_series = Counter((c["institution"], c["series"], c["candidate_site"]) for c in cands)
    print(f"{'institution':<44} {'unlocated':>9} {'candidates':>10}")
    for inst, n in unlocated.most_common():
        if found[inst]:
            print(f"{inst[:44]:<44} {n:>9} {found[inst]:>10}")
    print("\nLargest series:")
    for (inst, s, site), n in per_series.most_common(20):
        print(f"  {n:>6}  {inst[:30]:<30} {s:<24} -> {site}")
    flagged = Counter(f for c in cands for f in c["flags"].split())
    print(f"\n{len(cands)} candidates of {sum(unlocated.values())} unlocated objects with an inventory number; "
          f"flags: {dict(flagged)}. CSV: {path}")


# ----------------------------------------------------------------------------- self-test
def self_test():
    def obj(inv, site=None, country="Turkey", raw=None, notes=None, inst="Antikensammlung", own=None):
        loc = site is not None
        return dict(id=inv, institution=inst, inventory_number=inv, located=loc, site_key=(site or "").lower() or None,
                    label=site, country=country if loc else None, own_country=own if own is not None else (country if loc else None),
                    raw_place=raw, geocoding_notes=notes, source_link="")

    checks = [
        ("FA series", series_keys("FA-Perg13a-0027") == ("FA-Perg13a-#", "FA-Perg")),
        ("Louvre with suffix", series_keys("MND 1183.e") == ("MND #.e", "MND")),
        ("corpus number", series_keys("AvP VII 110") == ("AvP VII #", "AvP VII")),
        ("plain numbers are no series", series_keys("2163 x") == (None, None)),
        ("one letter is no series", series_keys("P- 991 x") == (None, None)),
        ("no number", series_keys("Fr. a") == (None, None)),
    ]
    rows = [obj(f"FA-Perg13a-{i:04d}", "Bergama") for i in range(1, 8)]
    rows += [obj("FA-Perg13a-0099", raw="N/A")]                                  # fine series
    rows += [obj("FA-Perg11b-0001", raw="N/A")]                                  # coarse series only
    rows += [obj("FA-Perg13a-0100", raw="Theaterorchestra, Boden")]              # own place
    rows += [obj("FA-Perg13a-0101", own="Greece")]                               # other country in the record
    rows += [obj("FA-Perg13a-0102", notes="[place-audit] outside_country")]      # removed on purpose
    rows += [obj(f"LP {i}", s) for i, s in enumerate(["Paris"] * 5 + ["Magnesia"] * 5, 1)]
    rows += [obj("LP 999")]                                                      # mixed series: nothing
    rows += [obj(f"Ma {i}", "Magnesia") for i in range(1, 4)] + [obj("Ma 9")]    # too few located
    rows += [obj(f"FA-Mag14-{i:04d}", "Tekin") for i in range(1, 31)]
    # fine series mixed (3 + 3), coarse "FA-Mag" 33 of 36 at Tekin
    rows += [obj(f"FA-Mag11c-{i:04d}", "Paris" if i <= 3 else "Tekin") for i in range(1, 7)] + [obj("FA-Mag11c-0099")]
    rows += [obj(f"FA-Perg13a-{i:04d}", "Bergama", inst="Other museum") for i in range(1, 7)]
    rows += [obj("FA-Perg13a-0050", inst="Third museum")]                        # series do not cross museums
    c = {r["inventory_number"]: r for r in find_candidates(rows)}
    checks += [
        ("unlocated member of a fine series", c.get("FA-Perg13a-0099", {}).get("candidate_site") == "Bergama"
         and c["FA-Perg13a-0099"]["level"] == "fine"),
        ("coarse series when the fine one is empty", c.get("FA-Perg11b-0001", {}).get("level") == "coarse"),
        ("own place name is flagged", c.get("FA-Perg13a-0100", {}).get("flags") == "raw_place"),
        ("country in the record differs", "country_differs" in c.get("FA-Perg13a-0101", {}).get("flags", "")),
        ("audited point is flagged", "audited" in c.get("FA-Perg13a-0102", {}).get("flags", "")),
        ("mixed series gives nothing", "LP 999" not in c),
        ("too few located gives nothing", "Ma 9" not in c),
        ("a mixed fine series is not overruled by the coarse one", "FA-Mag11c-0099" not in c),
        ("series do not cross museums", "FA-Perg13a-0050" not in c),
        ("N/A is not an own place", c.get("FA-Perg13a-0099", {}).get("flags") == ""),
    ]
    bad = [name for name, ok in checks if not ok]
    for name, ok in checks:
        print(("ok   " if ok else "FAIL ") + name)
    if bad:
        sys.exit(1)


if __name__ == "__main__":
    main()
