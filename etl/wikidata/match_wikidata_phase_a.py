#!/usr/bin/env python3
"""
Phase A of the Wikidata matching: re-evaluate the top-level places and institutions that the
full run left in "review" (etl/wikidata/match_wikidata.py, *_full.csv). READ-ONLY; writes only report files.

Why a second matcher: in Ex Situ the top level (country_en) is a PLACE, not necessarily a state.
"Kashmir", "Polynesia", "Central Asia" are top-level places like "Egypt", so "no ISO country" is not
a failure. Every top-level place is matched to the best Wikidata item of any geographic class
(country, region, territory, continent, cultural or historical region, archipelago).

Top-level places (Wikidata search by label / alias, exact equality only, no fuzzy matching):
  signals  1. name      the item's label equals (an alias alone is doubtful) the Ex Situ name (case/accent-insensitive;
                        also the text before a parenthesis or the acronym inside it)
           2. class     instance of (subclass of) geographic location, geographic region, political
                        territorial entity or historical country
           3. location  the item's coordinate P625 lies within max(REGION_RADIUS_KM, radius of an
                        equal-area circle from the item's area P2046) of the Ex Situ point
           4. unique    exactly one candidate passes signals 1 to 3 (no rival of the same name)
           5. not a disambiguation page / not a Wikimedia category
  strong (written to the store as confidence "accepted-desk-review"): all five.
  doubtful (not written; listed with candidates): anything else, including several current items
  for one ISO code (Cyprus, Netherlands) and every contested political case.
Institutions: signals type (museum, gallery, library, archives), country, own-website domain equals the
source-link domain, coordinate within INST_RADIUS_KM, name equals label or alias. Strong: type and
country and at least four of the five signals, unique candidate. Otherwise doubtful.

Writes etl/reports/wikidata_match_places_phase_a.csv, wikidata_match_institutions_phase_a.csv and
wikidata_match_review_phase_a.md. Data decisions are desk review, not verified.
"""
import argparse
import csv
import math
import re
import sys
import urllib.parse
from collections import defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))  # etl/
import wikidata.match_wikidata as mw  # noqa: E402

REGION_RADIUS_KM = 500.0   # floor of the radius for a region/country centre point vs Wikidata coordinate
CONTESTED = {"Kashmir", "Korea", "Somaliland", "Cyprus", "Palestine", "Western Sahara", "Taiwan", "Kosovo", "Tibet"}
GEO_CLASSES = {"Q2221906": "geographic location", "Q82794": "geographic region",
               "Q1048835": "political territorial entity", "Q3024240": "historical country"}
COLUMNS = mw.COLUMNS + ["signals"]


def geo_classes(http, class_qids):
    """Which of these classes are (subclasses of) a geographic class. The closure is asked with the target
    classes bound outside the path (a closure inside EXISTS times out on the Wikidata endpoint)."""
    out = set()
    class_qids = sorted(set(class_qids))
    targets = " ".join(f"wd:{t}" for t in GEO_CLASSES)
    for i in range(0, len(class_qids), 50):
        vals = " ".join(f"wd:{q}" for q in class_qids[i:i + 50])
        q = f"SELECT DISTINCT ?t WHERE {{ VALUES ?t {{ {vals} }} VALUES ?ty {{ {targets} }} ?t wdt:P279* ?ty }}"
        for r in http.sparql(q) or []:
            out.add(mw.qid_of(r["t"]["value"]))
    return out


def sparql_geo_items(http, qids):
    out = {}
    qids = sorted(set(qids))
    for i in range(0, len(qids), 40):
        vals = " ".join(f"wd:{q}" for q in qids[i:i + 40])
        q = f"""SELECT ?item ?itemLabel ?coord ?area ?iso ?t ?tl WHERE {{
  VALUES ?item {{ {vals} }}
  OPTIONAL {{ ?item wdt:P625 ?coord }}
  OPTIONAL {{ ?item p:P2046/psn:P2046/wikibase:quantityAmount ?area }}
  OPTIONAL {{ ?item wdt:P297 ?iso }}
  OPTIONAL {{ ?item wdt:P31 ?t . ?t rdfs:label ?tl FILTER(LANG(?tl) = "en") }}
  SERVICE wikibase:label {{ bd:serviceParam wikibase:language "en" }}
}}"""
        for r in http.sparql(q) or []:
            d = out.setdefault(mw.qid_of(r["item"]["value"]), dict(
                label=r.get("itemLabel", {}).get("value", ""), lat=None, lon=None, area=0.0, iso="",
                classes=set(), typelabels=set()))
            lat, lon = mw.parse_point(r.get("coord", {}).get("value"))
            if lat is not None:
                d["lat"], d["lon"] = lat, lon
            if "area" in r:
                d["area"] = max(d["area"], float(r["area"]["value"]))
            d["iso"] = r.get("iso", {}).get("value", d["iso"])
            if "t" in r:
                d["classes"].add(mw.qid_of(r["t"]["value"]))
                d["typelabels"].add(r.get("tl", {}).get("value", ""))
    geo = geo_classes(http, [c for d in out.values() for c in d["classes"]])
    for d in out.values():
        d["isgeo"] = bool(d["classes"] & geo)
        d["isdis"] = "Q4167410" in d["classes"]
        d["iscat"] = "Q4167836" in d["classes"]
        d["types"] = "|".join(sorted(t for t in d["typelabels"] if t))
    return out


def name_forms(name):
    forms = {mw.fold(name)}
    m = re.match(r"^(.*?)\s*\((.*)\)\s*$", name)
    if m:
        forms |= {mw.fold(m.group(1)), mw.fold(m.group(2))}
    forms.discard("")
    return forms


def top_level(http, rows):
    """rows: full-run CSV rows of top-level places in review. Returns result rows."""
    cands = {}
    for r in rows:
        name = r["country"]
        hits = {}
        for q in {name, re.sub(r"\s*\(.*\)\s*$", "", name)}:
            res = http.api(action="wbsearchentities", search=q, language="en", uselang="en", type="item", limit=10)
            for h in (res or {}).get("search", []):
                hits.setdefault(h["id"], h)
        cands[name] = list(hits.values())
    items = sparql_geo_items(http, [h["id"] for v in cands.values() for h in v])
    out = []
    for r in rows:
        name = r["country"]
        lat = float(r["ex_situ_lat"]) if r["ex_situ_lat"] != "" else None
        lon = float(r["ex_situ_lon"]) if r["ex_situ_lon"] != "" else None
        forms = name_forms(name)
        evaluated = []
        for h in cands[name]:
            it = items.get(h["id"])
            if not it:
                continue
            texts = {mw.fold(h.get("label", "")), mw.fold(h.get("match", {}).get("text", ""))}
            sig_name = bool(texts & forms)
            if not sig_name:
                continue          # exact equality only: other search hits are not candidates
            dist = mw.haversine(lat, lon, it["lat"], it["lon"]) if None not in (lat, it["lat"]) else None
            radius = max(REGION_RADIUS_KM, math.sqrt(it["area"] / math.pi) / 1000.0) if it["area"] else REGION_RADIUS_KM
            evaluated.append(dict(qid=h["id"], it=it, dist=dist, radius=radius, sig_name=True, label_eq=mw.fold(it["label"]) in forms,
                                  sig_class=it["isgeo"], sig_loc=dist is not None and dist <= radius,
                                  sig_clean=not it["isdis"] and not it["iscat"]))
        ok = [e for e in evaluated if e["sig_class"] and e["sig_loc"] and e["sig_clean"]]
        base = dict(method="wbsearch+class+area-radius")
        key = r["key"]
        if not evaluated:
            out.append(mw.row(key, r["country"], "", lat, lon, r["object_count"], confidence="review",
                              reason="no Wikidata item whose label or alias equals this name: doubtful, not written", **base))
            continue
        pick = sorted(ok or evaluated, key=lambda e: (not e["sig_loc"], not e["sig_class"], e["dist"] if e["dist"] is not None else 1e9))[0]
        it = pick["it"]
        sig = ", ".join(f"{k} {'yes' if v else 'NO'}" for k, v in
                        (("name", pick["sig_name"]), ("class", pick["sig_class"]), (f"location (within {pick['radius']:.0f} km)", pick["sig_loc"]),
                         ("not disambiguation", pick["sig_clean"])))
        others = [e["qid"] for e in evaluated if e is not pick]
        if name in CONTESTED:
            conf, why = "review", "contested or politically sensitive top-level place: not decided by the matcher, left to the owner; best candidate: " + sig
        elif len(ok) == 1 and ok[0] is pick and not pick["label_eq"]:
            conf, why = "review", f"equal to an alias only (Wikidata label \"{it['label']}\" differs from the Ex Situ name): doubtful, not written; " + sig
        elif len(ok) == 1 and ok[0] is pick:
            conf, why = "accepted-desk-review", (f"the only geographic candidate with an equal label or alias ({len(evaluated) - 1} same-named items of other kinds, e.g. works or people, ignored); " + sig)
        elif False:
            conf, why = "review", f"{len(evaluated)} items share the name ({', '.join(e['qid'] + ' ' + e['it']['label'] + ' [' + e['it']['types'][:40] + ']' for e in evaluated)}); one passes class and location; {sig}: doubtful, not written"
        elif len(ok) > 1:
            conf, why = "review", f"{len(ok)} candidates pass name, class and location ({', '.join(e['qid'] + ' ' + e['it']['label'] for e in ok)}): ambiguous, not written"
        else:
            conf, why = "review", "no candidate passes all signals; best: " + sig + ": doubtful, not written"
        out.append(mw.row(key, r["country"], "", lat, lon, r["object_count"], qid=it and pick["qid"], wikidata_label=it["label"],
                          wikidata_lat=it["lat"] if it["lat"] is not None else "", wikidata_lon=it["lon"] if it["lon"] is not None else "",
                          distance_km=round(pick["dist"], 1) if pick["dist"] is not None else "", confidence=conf, reason=why,
                          wikidata_types=it["types"], other_candidates="; ".join(others), signals=sig, **base))
    return out


def institutions(http, rows, insts, hosts, isomap):
    info = {i[0]: i for i in insts}
    cands = {}
    for r in rows:
        res = http.api(action="wbsearchentities", search=r["site_or_name"], language="en", uselang="en", type="item", limit=8)
        cands[r["site_or_name"]] = (res or {}).get("search", [])
    items = mw.sparql_institution_items(http, [h["id"] for v in cands.values() for h in v])
    out = []
    for r in rows:
        name = r["site_or_name"]
        _, n, lat, lon, city, country, _h = info[name]
        lat = float(lat) if lat is not None else None
        lon = float(lon) if lon is not None else None
        iso = isomap.get(mw.fold(country or ""))
        src = {d for d, _ in hosts[name].most_common(3)}
        ev = []
        for h in cands[name]:
            it = items.get(h["id"])
            if not it or not it["isinst"]:
                continue
            dist = mw.haversine(lat, lon, it["lat"], it["lon"]) if None not in (lat, it["lat"]) else None
            texts = {mw.fold(h.get("label", "")), mw.fold(h.get("match", {}).get("text", ""))}
            sig = dict(type=True, country=(iso in it["isos"]) if iso else (dist is not None and dist <= mw.INST_RADIUS_KM),
                       domain=bool(it["sites"] & src), coord=dist is not None and dist <= mw.INST_RADIUS_KM,
                       name=mw.fold(name) in texts)
            ev.append(dict(qid=h["id"], it=it, dist=dist, sig=sig, score=sum(sig.values())))
        if not ev:
            out.append(mw.row(r["key"], country or "", name, lat, lon, n, confidence="none", method="phase-a-institution",
                              reason="no museum-like Wikidata candidate"))
            continue
        ev.sort(key=lambda e: (-e["sig"]["country"], -e["score"], e["dist"] if e["dist"] is not None else 1e9))
        best = ev[0]
        strong_set = [e for e in ev if e["sig"]["country"] and e["score"] >= 4 and (e["sig"]["domain"] or e["sig"]["name"])]
        sigtxt = ", ".join(f"{k} {'yes' if v else 'NO'}" for k, v in best["sig"].items())
        it = best["it"]
        if len(strong_set) == 1 and strong_set[0] is best:
            conf, why = "accepted-desk-review", f"{best['score']} of 5 signals: {sigtxt}"
        elif len(strong_set) > 1:
            conf, why = "review", f"{len(strong_set)} candidates pass ({', '.join(e['qid'] + ' ' + e['it']['label'] for e in strong_set)}): ambiguous, not written"
        else:
            conf, why = "review", f"{best['score']} of 5 signals: {sigtxt}: doubtful, not written"
        out.append(mw.row(r["key"], country or "", name, lat, lon, n, qid=best["qid"], wikidata_label=it["label"],
                          wikidata_lat=it["lat"] if it["lat"] is not None else "", wikidata_lon=it["lon"] if it["lon"] is not None else "",
                          distance_km=round(best["dist"], 2) if best["dist"] is not None else "", confidence=conf, reason=why,
                          wikidata_types=it["types"], other_candidates="; ".join(e["qid"] for e in ev[1:4]),
                          method="phase-a-institution", signals=sigtxt))
    return out


def write_csv(path, rows):
    with open(path, "w", newline="", encoding="utf-8") as fh:
        w = csv.DictWriter(fh, fieldnames=COLUMNS, extrasaction="ignore", restval="")
        w.writeheader()
        w.writerows(rows)


def read(path):
    with open(path, encoding="utf-8") as fh:
        return list(csv.DictReader(fh))


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--no-network", action="store_true")
    ap.add_argument("--overwrite", action="store_true")
    args = ap.parse_args()
    R = mw.REPORTS
    outs = [R / "wikidata_match_places_phase_a.csv", R / "wikidata_match_institutions_phase_a.csv", R / "wikidata_match_review_phase_a.md"]
    if not args.overwrite and any(p.exists() for p in outs):
        sys.exit("phase A reports exist; use --overwrite")
    http = mw.Http(network=not args.no_network)
    places = [r for r in read(R / "wikidata_match_places_full.csv") if "&site=" not in r["key"]]
    review_places = [r for r in places if r["confidence"] == "review"]
    inst_review = [r for r in read(R / "wikidata_match_institutions_full.csv") if r["confidence"] == "review"]
    conn = mw.db_connect()
    _c, _s, insts, hosts = mw.load_exsitu(conn)
    conn.close()
    isomap = mw.load_country_info()
    pr = top_level(http, review_places)
    ir = institutions(http, inst_review, insts, hosts, isomap)
    write_csv(outs[0], pr)
    write_csv(outs[1], ir)

    lines = ["# Phase A: review cases of the full run, re-evaluated", "",
             "Desk review, not verified. Top level = a PLACE of any geographic class, not necessarily a state. "
             f"Location threshold for top-level places: max({REGION_RADIUS_KM:g} km, radius of an equal-area circle from the item's area) "
             "between the Ex Situ centre point and the Wikidata coordinate. Institutions: coordinate within "
             f"{mw.INST_RADIUS_KM:g} km. Written to the store: `accepted-desk-review` rows only; everything below marked doubtful is NOT written.", ""]
    for title, rows in (("Top-level places", pr), ("Institutions", ir)):
        strong = [r for r in rows if r["confidence"] == "accepted-desk-review"]
        doubt = sorted([r for r in rows if r["confidence"] != "accepted-desk-review"], key=lambda r: -int(r["object_count"] or 0))
        lines += [f"## {title}: {len(strong)} strong, {len(doubt)} doubtful", "", "### Strong (spot check)", "",
                  "| key | objects | QID | Wikidata label | evidence |", "|---|---|---|---|---|"]
        lines += [f"| {r['key']} | {r['object_count']} | {r['qid']} | {r['wikidata_label']} | {r['reason'][:160].replace('|', '/')} |" for r in sorted(strong, key=lambda r: -int(r["object_count"] or 0))]
        lines += ["", "### Doubtful (not written)", "", "| key | objects | best candidate | reason | other candidates |", "|---|---|---|---|---|"]
        lines += [f"| {r['key']} | {r['object_count']} | {r['qid']} {r['wikidata_label']} | {r['reason'][:260].replace('|', '/')} | {r['other_candidates']} |" for r in doubt]
        lines.append("")
    pal = next((r for r in places if r["country"] == "Palestine"), None)
    lines += ["## For the owner", "",
              f"- Palestine: matched by ISO code PS to {pal['qid'] if pal else '?'} ({pal['wikidata_label'] if pal else ''}), the Wikidata item for the State of Palestine. "
              "Project rule: Palestine is an ordinary country, labels follow UN/ICJ usage. The matcher made no political choice; this row is flagged for your look.",
              "- Contested or ambiguous top-level places (Korea, Kashmir, Somaliland, Cyprus, Netherlands) are not decided by the matcher: any with more than one passing candidate is in the doubtful list.",
              f"- Requests: {http.fetched} fetched, {http.cached} from cache, {http.retries} retries, {len(http.errors)} failed."]
    outs[2].write_text("\n".join(lines) + "\n", encoding="utf-8")
    from collections import Counter
    print("places", Counter(r["confidence"] for r in pr), "institutions", Counter(r["confidence"] for r in ir), file=sys.stderr)


if __name__ == "__main__":
    main()
