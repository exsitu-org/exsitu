#!/usr/bin/env python3
"""
Phase B: a second matching path for site-level places that the GeoNames-first path of
etl/wikidata/match_wikidata.py left as "none" or "review". READ-ONLY (database opened read-only, reports only).
Results are NOT applied to the mapping store; the owner reviews first.

Path that does not go through GeoNames: for each site, the Wikidata SPARQL endpoint is asked for items
whose English label or English alias equals (exact string, as stored in Ex Situ: present-day label,
historical_name, city_en spelling variants) one of the site's names AND that have a coordinate (P625)
within MAX_SEARCH_KM of the Ex Situ point. Candidates are then checked in Python:
  class     instance of (subclass of) geographic location / geographic region / political territorial entity /
            historical country (this covers settlements, administrative regions, archaeological sites, islands,
            historical regions); works, people, taxa etc. are dropped
  country   the item's country (P17 -> P297) equals the Ex Situ country's ISO code. Where the top-level place is
            a region and has no ISO code, no country is available to compare: the gate is replaced by "unique
            candidate within SITE_RADIUS_KM and label equal" and the row says so
  distance  settlements, archaeological sites and other points: SITE_RADIUS_KM (25 km) as in the GeoNames path;
            regions, islands and administrative areas: max(SITE_RADIUS_KM, 0.6 x radius of an equal-area circle
            from the item's area P2046), because the Ex Situ point of a region is one shared point
  name      the item's English LABEL equals one of the Ex Situ names (case/accent-insensitive); an alias-only
            match is "review"
Pleiades (P1584) and Getty TGN (P1667) ids on the item are reported as corroboration only, never as the basis.
Accepted needs: class, country (or the region-case rule), distance, label equality and exactly one candidate.
Several candidates, a different country, a distance above the threshold, alias-only: review. Nothing else is
matched; no fuzzy matching.

Outputs (never overwriting earlier reports): etl/reports/wikidata_match_places_phase_b.csv (the sites it
tried: previous full-run status in `previous`), wikidata_match_summary_phase_b.md.
"""
import argparse
import csv
import math
import re
import sys
from collections import Counter, defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))  # etl/
import wikidata.match_wikidata as mw  # noqa: E402
import wikidata.match_wikidata_phase_a as pa  # noqa: E402

MAX_SEARCH_KM = 400.0
BATCH = 40
COLUMNS = mw.COLUMNS + ["previous", "corroboration", "via"]
EXTRA_ISO = {"federated states of micronesia": "FM", "netherlands": "NL", "united states virgin islands": "VI",
             "tahiti": None}


def esc(s):
    return s.replace("\\", "\\\\").replace('"', '\\"')


def names_of(site):
    names = {}
    for kind, vals in (("label", [site["label"]]), ("historical", site["hist"]), ("variant", site["variants"] + site["names"])):
        for v in vals:
            v = (v or "").strip()
            if v and v not in names:
                names[v] = kind
    return names


def label_query(names, pred):
    """One predicate per query: a UNION of label and altLabel makes the endpoint time out."""
    vals = " ".join(f'"{esc(n)}"@en' for n in names)
    return f"""SELECT ?n ?item ?coord WHERE {{
  VALUES ?n {{ {vals} }}
  ?item {pred} ?n .
  ?item wdt:P625 ?coord .
}}"""


def detail_query(qids):
    vals = " ".join(f"wd:{q}" for q in qids)
    return f"""SELECT ?item ?il ?iso ?area ?pl ?tgn ?t WHERE {{
  VALUES ?item {{ {vals} }}
  OPTIONAL {{ ?item rdfs:label ?il FILTER(LANG(?il) = "en") }}
  OPTIONAL {{ ?item wdt:P17 ?c . ?c wdt:P297 ?iso }}
  OPTIONAL {{ ?item p:P2046/psn:P2046/wikibase:quantityAmount ?area }}
  OPTIONAL {{ ?item wdt:P1584 ?pl }}
  OPTIONAL {{ ?item wdt:P1667 ?tgn }}
  OPTIONAL {{ ?item wdt:P31 ?t }}
}}"""


def search(http, sites, ptsites):
    """Two light queries instead of one geo join (which the endpoint cannot answer in time):
    1. every item with a coordinate whose English label or alias equals one of the names, in batches of names;
    2. distances in Python against each site's point; details (country, area, classes, ids) for the survivors.
    Returns ({site idx: {qid: candidate}}, failed batches, number of name probes)."""
    by_name = defaultdict(list)          # exact name -> [(idx, lat, lon)]
    for idx, s in ptsites:
        for n in names_of(s):
            by_name[n].append((idx, s["pt"][0], s["pt"][1]))
    names = sorted(by_name)
    failed = 0
    hits = defaultdict(dict)             # name -> {qid: (lat, lon, set(via))}
    for i in range(0, len(names), BATCH):
        for pred, via in (("rdfs:label", "label"), ("skos:altLabel", "alias")):
            rows = http.sparql(label_query(names[i:i + BATCH], pred))
            if rows is None:
                failed += 1
                continue
            for r in rows:
                q = mw.qid_of(r["item"]["value"])
                lat, lon = mw.parse_point(r["coord"]["value"])
                if lat is None:     # coordinate on another globe or not a plain point
                    continue
                h = hits[r["n"]["value"]].setdefault(q, [lat, lon, set()])
                h[2].add(via)
    found = defaultdict(dict)
    survivors = set()
    for n, items in hits.items():
        for q, (lat, lon, via) in items.items():
            for idx, slat, slon in by_name[n]:
                d = mw.haversine(slat, slon, lat, lon)
                if d <= MAX_SEARCH_KM:
                    c = found[idx].setdefault(q, dict(qid=q, label="", lat=lat, lon=lon, dist=d, area=0.0, isos=set(), classes=set(),
                                                      via=set(), matched=set(), pleiades="", tgn=""))
                    c["via"] |= via
                    c["matched"].add(n)
                    survivors.add(q)
    detail = {}
    sv = sorted(survivors)
    for i in range(0, len(sv), 60):
        rows = http.sparql(detail_query(sv[i:i + 60]))
        if rows is None:
            failed += 1
            continue
        for r in rows:
            d = detail.setdefault(mw.qid_of(r["item"]["value"]), dict(label="", isos=set(), area=0.0, classes=set(), pleiades="", tgn=""))
            d["label"] = r.get("il", {}).get("value", d["label"])
            if "iso" in r:
                d["isos"].add(r["iso"]["value"])
            if "area" in r:
                d["area"] = max(d["area"], float(r["area"]["value"]))
            if "t" in r:
                d["classes"].add(mw.qid_of(r["t"]["value"]))
            d["pleiades"] = r.get("pl", {}).get("value", d["pleiades"])
            d["tgn"] = r.get("tgn", {}).get("value", d["tgn"])
    for idx, cands in found.items():
        for q, c in cands.items():
            c.update({k: v for k, v in detail.get(q, {}).items()})
    return found, failed, len(names)


def decide(site, iso, cands, geo):
    forms_label = {mw.fold(site["label"])}
    forms_other = {mw.fold(h) for h in site["hist"]} | {mw.fold(v) for v in site["variants"]} | {mw.fold(x) for x in site["names"]}
    # A stored spelling that is only the country's own name ("Iran" in "Iran, Khurasan") says nothing about the
    # site: an item labelled with the country name is the country, not this site.
    forms_all = (forms_label | forms_other) - {"", mw.fold(site["country"])} | (forms_label if mw.fold(site["label"]) == mw.fold(site["country"]) else set())
    lat, lon = site["pt"][0], site["pt"][1]
    ok, notes = [], []
    for c in cands.values():
        if not (c["classes"] & geo):
            continue
        regionish = c["area"] > 0
        radius = max(mw.SITE_RADIUS_KM, 0.6 * math.sqrt(c["area"] / math.pi) / 1000.0) if regionish else mw.SITE_RADIUS_KM
        label_eq = mw.fold(c["label"]) in forms_all
        why = []
        if iso and iso not in c["isos"]:
            why.append(f"Wikidata country {','.join(sorted(c['isos'])) or '(none)'} differs from {iso}")
        if c["dist"] > radius:
            why.append(f"{c['dist']:.1f} km from the Ex Situ point (limit {radius:.0f} km)")
        if not label_eq:
            why.append(f"English label \"{c['label'] or '(none)'}\" is none of the Ex Situ names (alias match only)")
        c["why"], c["radius"], c["label_eq"] = why, radius, label_eq
        c["present_day"] = mw.fold(c["label"]) in forms_label
        if not why:
            ok.append(c)
        else:
            notes.append(c)
    return ok, notes


def row_for(site, key, prev, conf, reason, c=None, via=""):
    kw = dict(previous=prev, method="wikidata-label-around+class+country+distance", confidence=conf, reason=reason,
              historical_names="; ".join(site["hist"]), via=via)
    if c:
        kw.update(qid=c["qid"], wikidata_label=c["label"], wikidata_lat=c["lat"], wikidata_lon=c["lon"], distance_km=round(c["dist"], 1),
                  other_candidates="; ".join(sorted(set(x for x in c.get("others", [])))),
                  corroboration="; ".join(x for x in (f"Pleiades {c['pleiades']}" if c["pleiades"] else "", f"Getty TGN {c['tgn']}" if c["tgn"] else "") if x))
    return mw.row(key, site["country"], site["label"], site["pt"][0] if site["pt"] else None, site["pt"][1] if site["pt"] else None, site["n"], **kw)


def pattern(site):
    l = site["label"]
    if re.search(r"\d", l):
        return "label has digits (grid squares, house numbers, excavation units)"
    if re.search(r",|\(", l):
        return "compound label (comma or parenthesis: country prefix, location detail)"
    if re.search(r"\b(valley|region|coast|area|culture|people|province|district|mountains?|desert|plateau)\b", l, re.I):
        return "cultural or geographic area label"
    if len(l.split()) >= 3:
        return "long descriptive label (three or more words)"
    return "single-name label with no candidate within the radius"


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--limit", type=int, default=0, help="only the N largest sites (test run)")
    ap.add_argument("--no-network", action="store_true")
    ap.add_argument("--overwrite", action="store_true")
    ap.add_argument("--suffix", default="phase_b")
    args = ap.parse_args()
    R = mw.REPORTS
    outs = [R / f"wikidata_match_places_{args.suffix}.csv", R / f"wikidata_match_summary_{args.suffix}.md"]
    if not args.overwrite and any(p.exists() for p in outs):
        sys.exit("phase B reports exist; use --overwrite or --suffix")
    prev = {}
    with open(R / "wikidata_match_places_full.csv", encoding="utf-8") as fh:
        for r in csv.DictReader(fh):
            if "&site=" in r["key"]:
                prev[r["key"]] = r
    http = mw.Http(network=not args.no_network)
    if not args.no_network and http.get("https://www.wikidata.org/w/api.php?action=query&meta=siteinfo&format=json&_probe=b") is None:
        sys.exit("Wikidata is not reachable: " + "; ".join(http.errors))
    isomap = mw.load_country_info()
    for k, v in EXTRA_ISO.items():
        if v:
            isomap.setdefault(k, v)
    conn = mw.db_connect()
    _c, sites, _i, _h = mw.load_exsitu(conn)
    conn.close()
    sites.sort(key=lambda s: -s["n"])

    todo, rows = [], []
    all_sites = {f"country={s['country']}&site={s['label']}": s for s in sites}
    total_objects = sum(s["n"] for s in sites)
    for key, s in all_sites.items():
        p = prev.get(key)
        if not p or p["confidence"] == "accepted":
            continue
        todo.append((key, s, p))
    if args.limit:
        todo = todo[:args.limit]
    print(f"{len(todo)} sites to try (previous none/review)", file=sys.stderr)

    searchable = [(i, s) for i, (k, s, p) in enumerate(todo) if s["pt"]]
    found, failed, nq = search(http, [t[1] for t in todo], searchable)
    geo = pa.geo_classes(http, [c for d in found.values() for x in d.values() for c in x["classes"]])
    for i, (key, s, p) in enumerate(todo):
        pv = f"{p['confidence']}: {p['reason'][:80]}"
        if not s["pt"]:
            rows.append(row_for(s, key, pv, "none", "no point stored for this place")); continue
        iso = isomap.get(mw.fold(s["country"]))
        ok, notes = decide(s, iso, found.get(i, {}), geo)
        # present-day name first: an item labelled with the historical name ("Edo" for Tokyo) only counts
        # when no item carries the present-day label
        present = [c for c in ok if c["present_day"]]
        if present:
            notes += [c for c in ok if not c["present_day"]]
            ok = present
        if len(ok) == 1:
            c = ok[0]
            c["others"] = [x["qid"] for x in notes]
            via = "label" if "label" in c["via"] else "alias"
            conf = "accepted"
            why = (f"Wikidata label equals an Ex Situ name; {c['dist']:.1f} km (limit {c['radius']:.0f}); "
                   + (f"country {iso} = Wikidata {','.join(sorted(c['isos']))}" if iso else "no ISO code for this top-level place: country gate replaced by unique candidate")
                   + ("; has area, region-sized threshold" if c["area"] else ""))
            rows.append(row_for(s, key, pv, conf, why, c, via))
        elif len(ok) > 1:
            c = sorted(ok, key=lambda x: x["dist"])[0]
            c["others"] = [x["qid"] for x in ok if x is not c]
            rows.append(row_for(s, key, pv, "review", f"{len(ok)} candidates pass all checks ({', '.join(x['qid'] + ' ' + x['label'] for x in ok)}): ambiguous", c, "label"))
        elif notes:
            c = sorted(notes, key=lambda x: (len(x["why"]), x["dist"]))[0]
            c["others"] = [x["qid"] for x in notes if x is not c]
            rows.append(row_for(s, key, pv, "review", "; ".join(c["why"]), c, "label" if "label" in c["via"] else "alias"))
        else:
            rows.append(row_for(s, key, pv, "none", "no Wikidata item with this English label or alias, a geographic class and a coordinate within the search radius"))

    with open(outs[0], "w", newline="", encoding="utf-8") as fh:
        w = csv.DictWriter(fh, fieldnames=COLUMNS, extrasaction="ignore", restval="")
        w.writeheader()
        w.writerows(rows)

    # ------------------------------------------------------------- summary
    prev_acc = [r for r in prev.values() if r["confidence"] == "accepted"]
    prev_acc_obj = sum(int(r["object_count"]) for r in prev_acc)
    new = [r for r in rows if r["confidence"] == "accepted"]
    new_obj = sum(int(r["object_count"] or 0) for r in new)
    cnt = Counter(r["confidence"] for r in rows)
    obj = Counter()
    for r in rows:
        obj[r["confidence"]] += int(r["object_count"] or 0)
    left = [r for r in rows if r["confidence"] != "accepted"]
    L = ["# Wikidata matching, phase B (second path, not through GeoNames): summary", "",
         "Desk review, not verified. Not applied anywhere; the owner reviews first. "
         "Path: exact English label or alias in Wikidata within the search radius of the Ex Situ point, class / country / distance gates, "
         "unique candidate (see the script header). Pleiades and Getty TGN ids are corroboration only.", "",
         f"- Sites tried (previous none or review): {len(todo)}; Wikidata queries: {nq} name probes in batches of {BATCH}; failed batches: {failed}.",
         f"- Requests: {http.fetched} fetched, {http.cached} from cache, {http.retries} retries, {len(http.errors)} failed.", "",
         "## Result", "",
         f"- Newly accepted: {cnt['accepted']} sites, {new_obj:,} objects; review {cnt['review']} ({obj['review']:,} objects); none {cnt['none']} ({obj['none']:,} objects).",
         f"- Accepted before (GeoNames path): {len(prev_acc)} sites, {prev_acc_obj:,} objects = {prev_acc_obj / total_objects:.1%} of the {total_objects:,} site-level objects.",
         f"- Accepted after (both paths): {len(prev_acc) + cnt['accepted']} sites, {prev_acc_obj + new_obj:,} objects = {(prev_acc_obj + new_obj) / total_objects:.1%}.", ""]
    L += ["## What is left, and why", ""]
    why = Counter(); why_o = Counter()
    for r in left:
        k = ("alias-only match" if "alias match only" in r["reason"] else "country differs" if "differs from" in r["reason"] else
             "distance above the limit" if "limit" in r["reason"] else "several candidates pass" if "candidates pass" in r["reason"] else
             "no candidate" if r["confidence"] == "none" else "other")
        why[k] += 1; why_o[k] += int(r["object_count"] or 0)
    L += [f"- {k}: {n} sites, {why_o[k]:,} objects" for k, n in why.most_common()]
    L += ["", "## Unmatched sites (no candidate) by label pattern: which plausibly do not exist in Wikidata", "",
          "Heuristic from the label only; a site with no Wikidata item under any of its stored names may still exist under another language's label, "
          "which this path (English labels and aliases) does not search. New Wikidata items for such places are the owner's separate decision.", ""]
    pc = Counter(); po = Counter()
    for r in left:
        if r["confidence"] == "none":
            s = all_sites[r["key"]]
            p = pattern(s); pc[p] += 1; po[p] += s["n"]
    L += [f"- {p}: {n} sites, {po[p]:,} objects" for p, n in pc.most_common()]
    L += ["", "## 40 largest remaining cases", "", "| key | objects | status | reason |", "|---|---|---|---|"]
    for r in sorted(left, key=lambda r: -int(r["object_count"] or 0))[:40]:
        L.append(f"| {r['key']} | {r['object_count']} | {r['confidence']} | {str(r['reason'])[:170].replace('|', '/')} |")
    L += ["", "## Newly accepted: 25 most doubtful (spot check)", "", "| key | QID | label | km | via | corroboration |", "|---|---|---|---|---|---|"]
    doubt = sorted(new, key=lambda r: -(float(r["distance_km"] or 0) + (10 if r["other_candidates"] else 0) + (8 if r["via"] == "alias" else 0)))[:25]
    L += [f"| {r['key']} | {r['qid']} | {r['wikidata_label']} | {r['distance_km']} | {r['via']} | {r['corroboration']} |" for r in doubt]
    L += ["", "## Newly accepted: 25 largest", "", "| key | objects | QID | label | km |", "|---|---|---|---|---|"]
    L += [f"| {r['key']} | {r['object_count']} | {r['qid']} | {r['wikidata_label']} | {r['distance_km']} |" for r in sorted(new, key=lambda r: -int(r["object_count"]))[:25]]
    L += ["", "## Errors", ""] + ([f"- {e}" for e in sorted(set(http.errors))] or ["- none"])
    outs[1].write_text("\n".join(L) + "\n", encoding="utf-8")
    print(cnt, file=sys.stderr)


if __name__ == "__main__":
    main()
