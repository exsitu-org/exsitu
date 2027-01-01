#!/usr/bin/env python3
"""
Phase C: general rules on top of the two site paths (match_wikidata.py --site-limit 0 --out-suffix full,
match_wikidata_sites_phase_b.py). READ-ONLY: the database is only read (the museums' own place words), reports only. No fuzzy matching, no rule for a
single place or country. Results are desk review, not verified.

Withdrawn from "accepted" (and judged again below):
  - the item is no place: a mint, electoral unit, airport, station, port or titular see and no settlement, or it is a
    protected area while the exsitu name does not say so; or the item has no type at all (bot-made stubs)
  - two sites of one country whose names differ only by a type word ("Durango", "Durango (State)") got one item:
    a town stays with the plain name; a region with the typed name, and with the plain one only at the same point
  - the item is a river or lake and the name does not say so; a town more than 10 km from the exsitu point; or a
    namesake lies on the exsitu point and this item does not (lessons of the first desk-reviewed sample)
  - the item is a town while most of the museums' records name only the province, state, district or island of that
    name; the item is a modern settlement with an archaeological site of the same name within 5 km; or the item is
    marked as a duplicate page (lessons of the second sample)
  - the pair was read by hand and not found correct (desk_review_sites.csv)
Accepted in addition, always with a place type, the 25 km / area limit of phase B, the country gate and exactly one candidate:
  label           the item's English or language-neutral ("mul") label equals an exsitu name, once non-places are gone
  label-language  its label in another language (LANGS) equals an exsitu name
  type-word       its label equals the exsitu name but for a type word (Majiayao / Majiayao Site); a river never stands for a region
                  a name that says which kind of area it is ("Oaxaca State") takes an item labelled "Oaxaca" only if the item is
                  a state, and never one that is labelled as another kind (Trujillo Province / Trujillo district)
  alias           the exsitu name is an alias of the item (Tiahuanaco / Tiwanaku); only where the country can be compared
                  and no further off than a town may be
A site's own name counts before its historical names: Cairo is Cairo, though Fustat and Heliopolis are filed under it.
A large region (LARGE: a first-level division, historical or cultural region, island group, mountain range, plain) whose English
label is the site's own name may lie up to REGION_KM from the exsitu point: two centre points of Mesopotamia or Patagonia are
easily that far apart. A hill, ward or canyon may not. Where the country cannot be compared, a first-level division may not either.
A pair chosen by hand (desk_review_sites.csv, sample "by-hand", decision "correct") is taken as it is.
Country gate: the item's country (by ISO code, or the item the store holds for that country), or, for a dependent territory with its own ISO code, the state Wikidata gives that
territory (Tahiti: French Polynesia, France). Contested places (phase A's list) are left out of that second way.
Everything else stays "review" or "none".

Writes etl/reports/wikidata_match_places_phase_c.csv (every site, with its final status) and a summary.
"""
import argparse
import csv
import json
import math
import re
import sys
from collections import Counter, defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))  # etl/
import wikidata.match_wikidata as mw  # noqa: E402
import wikidata.match_wikidata_phase_a as pa  # noqa: E402
import wikidata.match_wikidata_sites_phase_b as pb  # noqa: E402

LANGS = ["en", "mul", "es", "fr", "de", "pt", "it", "nl", "id"]
NOT_A_PLACE = {"Q464780": "mint", "Q15217609": "titular see", "Q1248784": "airport", "Q62447": "aerodrome",
               "Q55488": "railway station", "Q719456": "station", "Q44782": "port"}
# "electoral unit" only as the type itself or a constituency: Wikidata files communes of France and U.S. states below it
ELECTORAL = "Q192611"
PROTECTED = {"Q473972": "protected area"}
NOT_BY_ALIAS = {"Q465299": "archaeological culture", "Q8432": "civilization", "Q43229": "organization", "Q41710": "ethnic group"}
WATER = {"Q15324": "body of water", "Q355304": "watercourse"}
PLACE_ANYWAY = {"Q486972": "human settlement", "Q56061": "administrative territorial entity", "Q839954": "archaeological site",
                "Q23442": "island"}
TYPE_WORDS = (r"\b(archaeological site|site|province|department|region|prefecture|regency|county|district|state|governorate|"
              r"municipality|banner|island|islands|plateau|mountains|autonomous okrug|regional unit|commune|"
              r"canton|peninsula|archipelago)\b")
WATER_WORDS = r"\b(river|rio|lake|lac|lago|laguna|lagoon|fleuve|riviere|oued|wadi|creek|bay|gulf|sea|strait|estero|falls|sound|inlet|fjord|fiord|channel|pass|passage|harbor|harbour|cove|spring|springs|swamp|canadon|arroyo|cienega)\b"
TOWN_KM = 10.0       # a town this far from the exsitu point is often the namesake of a region (Idlib, Bouira)
RIVAL_KM, FAR_KM = 1.0, 2.0
PARK_WORDS = r"\b(park|reserve|reservation|refuge|sanctuary|monument)\b"
REGION_KM = 300.0
FIRST_LEVEL, REGION_ITSELF = "Q10864048", "Q82794"
LARGE = {FIRST_LEVEL: "first-level administrative division", "Q1620908": "historical region", "Q3502482": "cultural region",
         "Q3024240": "historical country", "Q28171280": "ancient civilization", "Q1402592": "island group",
         "Q46831": "mountain range", "Q34763": "peninsula", "Q160091": "plain"}
SITE_KM = 5.0
TOWN_LIKE = {"Q15284": "municipality", "Q3257686": "locality"}      # with Q486972: what a region's name must not land on
DUPLICATE = "Q17362920"     # Wikimedia duplicated page
# how museums write a region: "Idlib (département)", "Province de Saratov", "wilaya de Bouira", "Salamis (Insel)"
REGION = (r"(?:province|provinz|provincie|region|etat|state|bundesstaat|wilaya|gouvernorat|governorate|departement|department|"
          r"oblast|zila|distrikt|district|prefecture|ile|isle|insel|island|eiland)")
AREA = r"(province|department|region|prefecture|regency|county|district|state|governorate|canton)"
COLUMNS = ["key", "country", "site_or_name", "ex_situ_lat", "ex_situ_lon", "object_count", "qid", "wikidata_label", "wikidata_description",
           "wikidata_types", "wikidata_lat", "wikidata_lon", "geonames_id", "distance_km", "method", "confidence", "reason",
           "historical_names", "other_candidates", "previous"]


def bare(s):
    return re.sub(r"\s+", " ", re.sub(TYPE_WORDS, "", mw.fold(re.sub(r"[()]", " ", s or "")))).strip()


def area_word(name):
    """("oaxaca", "state") for "Oaxaca State" or "Oaxaca (State)"; (None, None) for a name without such a word"""
    m = re.fullmatch(rf"(.+?) {AREA}", re.sub(r"\s+", " ", mw.fold(re.sub(r"[()]", " ", name or ""))).strip())
    return m.groups() if m else (None, None)


def same_area(name, labels, types, first_level=False):
    """Whether an item can be the kind of area the name says. labels, types: the item's own. For a country's first-level
    divisions the words are used for one another (Cajamarca Region, Cajamarca Department)."""
    word = area_word(name)[1]
    if not word:
        return True
    said = {area_word(x)[1] for x in labels} - {None}
    if said:
        return word in said or first_level and {word, *said} <= {"region", "department", "state", "governorate"}
    return any(re.search(rf"\b{word}\b", mw.fold(t)) and "elect" not in mw.fold(t) for t in types)


def museum_words(conn):
    """{(country, site label): [(records, place_name as the museum wrote it)]}"""
    gkey, gdisp = mw.place_group_sql()
    cur = conn.cursor()
    cur.execute(f"""
      WITH o AS (SELECT COALESCE(NULLIF(country_en::text, ''), 'Unknown') AS c, {gkey} AS k, {gdisp} AS d, place_name AS p
                 FROM museum_objects WHERE published_at IS NOT NULL AND review_status IS DISTINCT FROM 'rejected'),
           l AS (SELECT c, k, mode() WITHIN GROUP (ORDER BY d) AS label FROM o GROUP BY 1, 2)
      SELECT o.c, l.label, o.p, COUNT(*) FROM o JOIN l ON l.c = o.c AND l.k = o.k WHERE o.p IS NOT NULL GROUP BY 1, 2, 3""")
    out = defaultdict(list)
    for c, label, p, n in cur:
        out[(c, label)].append((n, p))
    return out


def names_region(words, names):
    """True when most records that use one of the names use it only for a region or island, not for a town."""
    region = town = 0
    for n, text in words:
        tagged = plain = False
        for part in re.split(r"\s*(?:<|,|->|;)\s*", text):
            f = re.sub(r"\s+", " ", mw.fold(part)).strip()
            for x in names:
                e = re.escape(x)
                if re.fullmatch(rf"{e} \(?{REGION}( d[eu]s?)?\)?|{REGION} (?:d[eu]s? |of )?{e}", f):
                    tagged = True
                elif re.fullmatch(rf"{e}( \(.*\))?", f):
                    plain = True
        region += n * (tagged and not plain)
        town += n * plain
    return region > town


def closure(http, classes, targets):
    """{class: set of targets it is, or is a subclass of}"""
    out = defaultdict(set)
    classes = sorted(classes)
    vals_t = " ".join(f"wd:{t}" for t in targets)
    for i in range(0, len(classes), 50):
        vals = " ".join(f"wd:{c}" for c in classes[i:i + 50])
        rows = http.sparql(f"SELECT DISTINCT ?t ?ty WHERE {{ VALUES ?t {{ {vals} }} VALUES ?ty {{ {vals_t} }} ?t wdt:P279* ?ty }}")
        if rows is None:
            sys.exit("class query failed: " + "; ".join(http.errors))
        for r in rows:
            out[mw.qid_of(r["t"]["value"])].add(mw.qid_of(r["ty"]["value"]))
    return out


def details(http, qids):
    D = {}
    qids = sorted(qids)
    for i in range(0, len(qids), 100):
        batch = qids[i:i + 100]
        vals = " ".join(f"wd:{q}" for q in batch)
        rows = http.sparql(f"""SELECT * WHERE {{ VALUES ?i {{ {vals} }} {{ ?i rdfs:label ?l FILTER(LANG(?l) IN ("en","mul")) }}
  UNION {{ ?i schema:description ?d FILTER(LANG(?d)="en") }} UNION {{ ?i wdt:P1566 ?g }} UNION {{ ?i wdt:P625 ?c }}
  UNION {{ ?i wdt:P17/wdt:P297 ?iso }} UNION {{ ?i wdt:P17 ?p17 }} UNION {{ ?i wdt:P31 ?t . OPTIONAL {{ ?t rdfs:label ?tl FILTER(LANG(?tl)="en") }} }}
  UNION {{ ?i p:P2046/psn:P2046/wikibase:quantityAmount ?a }} }}""")
        if rows is None:
            sys.exit("detail query failed: " + "; ".join(http.errors))
        for q in batch:
            D[q] = dict(en="", mul="", desc="", types={}, iso=set(), p17=set(), gn=set(), coord=[], area=0.0)
        for b in rows:
            d = D[mw.qid_of(b["i"]["value"])]
            if "l" in b:
                d[b["l"]["xml:lang"]] = b["l"]["value"]
            if "d" in b:
                d["desc"] = b["d"]["value"]
            if "g" in b:
                d["gn"].add(b["g"]["value"])
            if "c" in b:
                p = mw.parse_point(b["c"]["value"])
                if p[0] is not None:
                    d["coord"].append(p)
            if "iso" in b:
                d["iso"].add(b["iso"]["value"])
            if "p17" in b:
                d["p17"].add(mw.qid_of(b["p17"]["value"]))
            if "a" in b:
                d["area"] = max(d["area"], float(b["a"]["value"]))
            if "t" in b:
                d["types"][mw.qid_of(b["t"]["value"])] = b.get("tl", {}).get("value", "")
    return D


def sovereigns(http, isos):
    """ISO code of a dependent territory -> ISO codes of the state Wikidata gives it."""
    vals = " ".join(f'"{c}"' for c in sorted(isos))
    rows = http.sparql(f"SELECT ?iso ?s WHERE {{ VALUES ?iso {{ {vals} }} ?i wdt:P297 ?iso ; wdt:P17/wdt:P297 ?s . FILTER(?s != ?iso) }}")
    if rows is None:
        sys.exit("territory query failed")
    out = defaultdict(set)
    for r in rows:
        out[r["iso"]["value"]].add(r["s"]["value"])
    return out


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--no-network", action="store_true")
    ap.add_argument("--overwrite", action="store_true")
    args = ap.parse_args()
    R = mw.REPORTS
    out_csv, out_md = R / "wikidata_match_places_phase_c.csv", R / "wikidata_match_summary_phase_c.md"
    if not args.overwrite and out_csv.exists():
        sys.exit("phase C report exists; use --overwrite")
    http = mw.Http(network=not args.no_network)
    isomap = mw.load_country_info()
    for k, v in pb.EXTRA_ISO.items():
        if v:
            isomap.setdefault(k, v)
    rd = lambda n: list(csv.DictReader(open(R / n, encoding="utf-8")))
    sites = {r["key"]: dict(r) for r in rd("wikidata_match_places_full.csv") if "&site=" in r["key"]}
    first = {k: (r["confidence"], r["qid"]) for k, r in sites.items()}
    for r in rd("wikidata_match_places_phase_b.csv"):
        old = sites[r["key"]]
        r["_extra"] = " ".join((old["qid"], old["other_candidates"], old["reason"]))
        sites[r["key"]] = dict(r)

    # every item named so far, plus label / alias hits in LANGS for the sites that are not accepted
    cands = {k: set(re.findall(r"Q\d+", " ".join((r["qid"], r["other_candidates"], r["reason"], r.get("_extra", "")))))
             for k, r in sites.items()}
    D = details(http, {q for k, r in sites.items() if r["confidence"] == "accepted" for q in [r["qid"]]})
    cls = closure(http, {t for d in D.values() for t in d["types"]}, {**NOT_A_PLACE, **PROTECTED, **PLACE_ANYWAY, **WATER, **TOWN_LIKE})

    def kinds(q, cl):
        return [cl[t] - ({"Q56061", "Q486972"} if t == ELECTORAL or "constituency" in name.lower() else set())
                | ({ELECTORAL} if t == ELECTORAL or "constituency" in name.lower() else set()) for t, name in D[q]["types"].items()]

    def no_place(q, label, cl):
        ks = kinds(q, cl)
        if not ks:
            return "the item has no type"
        if DUPLICATE in D[q]["types"]:
            return "the item is a duplicate page"
        if any(k & set(PLACE_ANYWAY) for k in ks):
            return ""
        if any(k & {*NOT_A_PLACE, ELECTORAL} for k in ks):
            return "the item is no place: " + ", ".join(sorted(D[q]["types"].values()))
        if all(k & set(PROTECTED) for k in ks) and not re.search(PARK_WORDS, label, re.I):
            return "the item is a protected area, the name does not say so"
        return ""

    def km_of(q, r):
        return min((mw.haversine(float(r["ex_situ_lat"]), float(r["ex_situ_lon"]), *p) for p in D[q]["coord"]), default=1e9)

    def unsafe(q, r, cl):
        """Lessons of the first desk-reviewed sample: a river for the region, a far town for the region around it."""
        if (r["key"], q) in rejected:
            return "read by hand, not found correct"
        ks = set().union(*kinds(q, cl))
        if ks & set(WATER) and not re.search(WATER_WORDS, mw.fold(r["site_or_name"])):
            return "the item is a water, the name does not say so"
        if "Q486972" in ks and km_of(q, r) > max(TOWN_KM, 0.6 * math.sqrt(D[q]["area"] / math.pi) / 1000):
            return f"a town {km_of(q, r):.0f} km from the exsitu point: may be the region of that name"
        if ks & {"Q486972", *TOWN_LIKE} and "Q23442" not in ks and names_region(words[(r["country"], r["site_or_name"])], names_of(r)):
            return "the item is a town, the museums name the region or island"
        return ""

    with open(Path(__file__).with_name("desk_review_sites.csv"), encoding="utf-8") as fh:
        desk = list(csv.DictReader(fh))
    rejected = {(r["key"], r["qid"]) for r in desk if r["decision"] != "correct"}
    chosen = {r["key"]: r["qid"] for r in desk if r["sample"] == "by-hand" and r["decision"] == "correct"}
    words = museum_words(mw.db_connect())

    def names_of(r):
        return ({mw.fold(r["site_or_name"])} | {mw.fold(h) for h in r["historical_names"].split("; ") if h}) - {"", mw.fold(r["country"])}

    withdrawn = {}
    for k, r in sites.items():
        if r["confidence"] == "accepted":
            why = no_place(r["qid"], r["site_or_name"], cls) or unsafe(r["qid"], r, cls)
            if why:
                withdrawn[k] = why

    dig = set()        # settlement and archaeological site both possible: never settled by distance
    # an accepted item that lies off the point while a namesake lies on it (Samos: the town, the island)
    at = defaultdict(list)
    for k, r in sites.items():
        if r["confidence"] == "accepted" and k not in withdrawn and km_of(r["qid"], r) >= FAR_KM:
            at[r["wikidata_label"]].append(k)
            at[r["site_or_name"]].append(k)
    off = sorted(at)
    for i in range(0, len(off), pb.BATCH):
        vals = " ".join(f'"{pb.esc(n)}"@{l}' for n in off[i:i + pb.BATCH] for l in ("en", "mul"))
        rows = http.sparql(f"SELECT ?n ?item ?coord WHERE {{ VALUES ?n {{ {vals} }} ?item rdfs:label ?n . ?item wdt:P625 ?coord . }}")
        if rows is None:
            sys.exit("namesake query failed: " + "; ".join(http.errors))
        for b in rows:
            la, lo = mw.parse_point(b["coord"]["value"])
            q = mw.qid_of(b["item"]["value"])
            for k in at[b["n"]["value"]] if la is not None else []:
                r = sites[k]
                if q != r["qid"] and mw.haversine(float(r["ex_situ_lat"]), float(r["ex_situ_lon"]), la, lo) <= RIVAL_KM:
                    cands[k].add(q)
                    withdrawn[k] = f"a namesake ({q}) lies on the exsitu point, this item does not"

    # a modern settlement whose namesake is an archaeological site close by: the record may mean the dig (El Tajín)
    at = defaultdict(list)
    for k, r in sites.items():
        if r["confidence"] == "accepted" and k not in withdrawn:
            ks = set().union(*kinds(r["qid"], cls))
            if "Q486972" in ks and "Q839954" not in ks:
                at[r["site_or_name"]].append(k)
                at[r["wikidata_label"]].append(k)
    near = sorted(at)
    beside = defaultdict(set)   # namesakes close by; asked without the class, which is too much for one query
    for i in range(0, len(near), pb.BATCH):
        vals = " ".join(f'"{pb.esc(n)}"@{l}' for n in near[i:i + pb.BATCH] for l in ("en", "mul"))
        rows = http.sparql(f"SELECT ?n ?item ?coord WHERE {{ VALUES ?n {{ {vals} }} ?item rdfs:label ?n . ?item wdt:P625 ?coord . }}")
        if rows is None:
            sys.exit("archaeological namesake query failed: " + "; ".join(http.errors))
        for b in rows:
            la, lo = mw.parse_point(b["coord"]["value"])
            q = mw.qid_of(b["item"]["value"])
            for k in at[b["n"]["value"]] if la is not None else []:
                r = sites[k]
                if q != r["qid"] and mw.haversine(float(r["ex_situ_lat"]), float(r["ex_situ_lon"]), la, lo) <= SITE_KM:
                    beside[q].add(k)
    found = details(http, set(beside))
    digs = closure(http, {t for d in found.values() for t in d["types"]}, {"Q839954": "archaeological site"})
    for q, d in found.items():
        if any("Q839954" in digs[t] for t in d["types"]):
            for k in beside[q]:
                cands[k].add(q)
                withdrawn[k] = f"a modern settlement; an archaeological site of the same name ({q}) is close by"
                dig.add(k)

    def same_item_type_word(acc, cl):
        """{key: reason} for the sites to take back: "Durango" and "Durango (State)" on one item."""
        out, by = {}, defaultdict(list)
        for k, (c, q, label) in acc.items():
            by[(c, q, bare(label))].append(k)
        typed = lambda k: bool(re.search(TYPE_WORDS, mw.fold(re.sub(r"[()]", " ", acc[k][2]))))
        pt = lambda k: (float(sites[k]["ex_situ_lat"]), float(sites[k]["ex_situ_lon"]))
        for (c, q, b), ks in by.items():
            a, p = [k for k in ks if typed(k)], [k for k in ks if not typed(k)]
            if not a or not p:
                continue
            town = any("Q486972" in k and "Q56061" not in k for k in kinds(q, cl))
            for k in (a if town else p):       # a town is not the province; the plain name is the province only at its point
                if town or min(mw.haversine(*pt(k), *pt(x)) for x in a) > 5:
                    out[k] = "shares its item with a site that differs only by a type word: " + "; ".join(sorted(acc[x][2] for x in ks))
        return out

    todo = [k for k, r in sites.items() if (r["confidence"] != "accepted" or k in withdrawn) and r["ex_situ_lat"]]
    by_name = defaultdict(list)
    for k in todo:
        for n in {sites[k]["site_or_name"], *[h for h in sites[k]["historical_names"].split("; ") if h]}:
            by_name[n].append(k)
        if area_word(sites[k]["site_or_name"])[1]:      # "Oaxaca State": the item may be labelled "Oaxaca"
            by_name[re.sub(rf"\s*\(?{AREA}\)?$", "", sites[k]["site_or_name"], flags=re.I)].append(k)
    names = sorted(by_name)
    hit = defaultdict(lambda: defaultdict(set))        # site -> item -> {"label@fr", ...}
    for i in range(0, len(names), pb.BATCH):
        vals = " ".join(f'"{pb.esc(n)}"@{l}' for n in names[i:i + pb.BATCH] for l in LANGS)
        for pred, via in (("rdfs:label", "label"), ("skos:altLabel", "alias")):
            rows = http.sparql(f"SELECT ?n ?item ?coord WHERE {{ VALUES ?n {{ {vals} }} ?item {pred} ?n . ?item wdt:P625 ?coord . }}")
            if rows is None:
                sys.exit("name query failed: " + "; ".join(http.errors))
            for b in rows:
                la, lo = mw.parse_point(b["coord"]["value"])
                if la is None:
                    continue
                q = mw.qid_of(b["item"]["value"])
                for k in by_name[b["n"]["value"]]:
                    if mw.haversine(float(sites[k]["ex_situ_lat"]), float(sites[k]["ex_situ_lon"]), la, lo) <= pb.MAX_SEARCH_KM:
                        own = {mw.fold(sites[k]["site_or_name"]), *map(mw.fold, sites[k]["historical_names"].split("; "))}
                        hit[k][q].add(f"{via if mw.fold(b['n']['value']) in own else 'stem'}@{b['n']['xml:lang']}")
    for k in todo:
        cands[k] |= set(hit[k])
    D.update(details(http, ({q for k in todo for q in cands[k]} | set(chosen.values())) - set(D)))
    allt = {t for d in D.values() for t in d["types"]}
    cls = closure(http, allt, {**NOT_A_PLACE, **PROTECTED, **PLACE_ANYWAY, **NOT_BY_ALIAS, **WATER, **TOWN_LIKE, **LARGE})
    geo = pa.geo_classes(http, allt)
    sov = sovereigns(http, {v for v in isomap.values()})
    store = json.loads((Path(mw.__file__).resolve().parents[2] / "backend/src/api/linked-data/lib/wikidata-ids.json").read_text(encoding="utf-8"))
    country_qid = {c: e["qid"] for c, e in store["countries"].items()}
    contested = {isomap[mw.fold(c)] for c in pa.CONTESTED if mw.fold(c) in isomap}

    rows = []
    for k, r in sites.items():
        prev = "GeoNames path" if first[k][0] == "accepted" else "second path" if r["confidence"] == "accepted" else r["confidence"]
        base = dict({c: r.get(c, "") for c in COLUMNS}, previous=prev)

        def fill(q, **kw):
            d = D[q]
            km, (la, lo) = min(((mw.haversine(float(r["ex_situ_lat"]), float(r["ex_situ_lon"]), *p), p) for p in d["coord"]), default=(None, ("", "")))
            return dict(base, qid=q, wikidata_label=d["en"] or d["mul"] or r["wikidata_label"], wikidata_description=d["desc"],
                        wikidata_types="|".join(sorted(t for t in d["types"].values() if t)), wikidata_lat=la, wikidata_lon=lo,
                        distance_km=round(km, 1) if km is not None else "", geonames_id=next(iter(d["gn"])) if len(d["gn"]) == 1 else "", **kw)
        if k in chosen:
            rows.append(fill(chosen[k], method="by hand", confidence="accepted", reason="chosen by hand (desk review)", other_candidates=""))
            continue
        if r["confidence"] == "accepted" and k not in withdrawn:
            x = fill(r["qid"])
            x["geonames_id"] = r["geonames_id"] or x["geonames_id"]
            rows.append(x)
            continue
        if not r["ex_situ_lat"]:
            rows.append(base)
            continue
        iso = isomap.get(mw.fold(r["country"]))
        ours = names_of(r)
        tiers, near_any = defaultdict(list), []
        for q in cands[k]:
            d = D.get(q)
            if not d or not d["coord"] or not (set(d["types"]) & geo) or no_place(q, r["site_or_name"], cls):
                continue
            if unsafe(q, r, cls):
                continue
            km = km_of(q, r)
            lim = max(mw.SITE_RADIUS_KM, 0.6 * math.sqrt(d["area"] / math.pi) / 1000) if d["area"] else mw.SITE_RADIUS_KM
            own = mw.fold(r["site_or_name"])
            ks = set().union(*kinds(q, cls))
            stem = area_word(r["site_or_name"])[0]
            fits = same_area(r["site_or_name"], (d["en"], d["mul"]), d["types"].values(), FIRST_LEVEL in ks)
            region = (own in {mw.fold(d["en"]), mw.fold(d["mul"])} or stem and fits and stem in {mw.fold(d["en"]), mw.fold(d["mul"])}) and not ks & {"Q486972", "Q839954", "Q23442", *TOWN_LIKE, *WATER} \
                and bool(ks & (set(LARGE) if iso else set(LARGE) - {FIRST_LEVEL}) or REGION_ITSELF in d["types"] and (iso or FIRST_LEVEL not in ks))
            if km > (max(lim, REGION_KM) if region else lim):
                continue
            okc = not iso or iso in d["iso"] or country_qid.get(r["country"]) in d["p17"] or bool(iso not in contested and sov.get(iso, set()) & d["iso"])
            if not okc:
                near_any.append(q)
                continue
            via = hit[k].get(q, set())
            lab = {mw.fold(d["en"]), mw.fold(d["mul"])} - {""}
            ks = set().union(*kinds(q, cls))
            our_water = bool(re.search(WATER_WORDS, mw.fold(r["site_or_name"])))
            if not (lab & ours) and our_water != bool(ks & set(WATER)):
                continue                # a river is not the region named after it, nor the other way round
            if lab & ours:
                tiers["label"].append(q)
            elif any(v.startswith("label@") for v in via):
                tiers["label-language"].append(q)
            elif stem and fits and stem in {bare(x) for x in lab}:      # Wikidata files states below "organization" as well
                tiers["type-word"].append(q)
            elif not (ks & set(NOT_BY_ALIAS)):
                if fits and {bare(x) for x in lab} & ({bare(x) for x in ours} - {""}):
                    tiers["type-word"].append(q)
                elif km > max(TOWN_KM, lim if d["area"] else 0):
                    continue
                elif any(v.startswith("alias@") for v in via) or q in re.findall(r"Q\d+", r["qid"]) and "alias match only" in r["reason"]:
                    tiers["alias"].append(q)
        own = mw.fold(r["site_or_name"])
        mine = [q for q in tiers["label"] if own in {mw.fold(D[q]["en"]), mw.fold(D[q]["mul"])}]
        if mine and k not in dig:
            tiers["label"] = mine
        for t in ("label", "label-language"):      # of two namesakes the one on the point, if the others are off it
            on = [q for q in tiers[t] if km_of(q, r) <= RIVAL_KM]
            if k not in dig and len(tiers[t]) > 1 and len(on) == 1 and all(km_of(q, r) >= FAR_KM for q in tiers[t] if q != on[0]):
                tiers[t] = on
        pick = None
        if len(tiers["label"]) == 1:
            pick = ("label", tiers["label"][0])
        elif not tiers["label"]:
            if len(tiers["label-language"]) == 1:
                pick = ("label-language", tiers["label-language"][0])
            elif not tiers["label-language"]:
                low = tiers["type-word"] + tiers["alias"]
                if len(low) == 1 and (iso or tiers["type-word"]):
                    pick = ("type-word" if tiers["type-word"] else "alias", low[0])
        everything = [q for t in tiers.values() for q in t]
        if pick:
            rule, q = pick
            rows.append(fill(q, method=f"rules:{rule}", confidence="accepted",
                             reason=f"one place within the limit; {rule}" + ("" if not iso or iso in D[q]["iso"] else f"; {iso} is filed under {','.join(sorted(D[q]['iso']))} on Wikidata"),
                             other_candidates=""))
        elif everything:
            rows.append(dict(fill(sorted(everything)[0]), confidence="review", method="rules",
                             reason=f"{len(everything)} places pass: " + ", ".join(f"{q} {D[q]['en'] or D[q]['mul']}" for q in sorted(everything)[:6]),
                             other_candidates="; ".join(sorted(everything)[1:])))
        elif near_any:
            rows.append(dict(fill(near_any[0]), confidence="review", method="rules", other_candidates="",
                             reason=f"Wikidata country {','.join(sorted(D[near_any[0]]['iso'])) or '(none)'} differs from {iso}"))
        elif k in withdrawn:
            rows.append(dict(base, confidence="review", method="rules", reason="withdrawn: " + withdrawn[k]))
        else:
            rows.append(base)
    acc = {x["key"]: (x["country"], x["qid"], x["site_or_name"]) for x in rows if x["confidence"] == "accepted"}
    shared = same_item_type_word(acc, cls)
    for x in rows:
        if x["key"] in shared:
            x.update(confidence="review", reason=shared[x["key"]])
    with open(out_csv, "w", newline="", encoding="utf-8") as fh:
        w = csv.DictWriter(fh, fieldnames=COLUMNS, extrasaction="ignore", restval="")
        w.writeheader()
        w.writerows(rows)

    cnt = lambda rs: f"{len(rs):,} sites, {sum(int(x['object_count']) for x in rs):,} records"
    st = lambda s: [x for x in rows if x["confidence"] == s]
    L = ["# Wikidata matching, phase C (general rules): summary", "", "Desk review, not verified.", "",
         f"- Accepted: {cnt(st('accepted'))}", f"- Review: {cnt(st('review'))}", f"- None: {cnt(st('none'))}", f"- All: {cnt(rows)}", "",
         "## Withdrawn from the first two paths", "", *(f"- {why}: {cnt([sites[k] for k in withdrawn if re.sub(r'[0-9]+ km|Q[0-9]+|:.*', '', withdrawn[k]) == why])}"
           for why in sorted({re.sub(r"[0-9]+ km|Q[0-9]+|:.*", "", w) for w in withdrawn.values()})),
         f"- names that differ only by a type word share an item: {cnt([x for x in rows if x['key'] in shared])}", "", "## Newly accepted by rule", ""]
    for m in sorted({x["method"] for x in st("accepted") if x["method"].startswith("rules:")}):
        rs = [x for x in st("accepted") if x["method"] == m]
        L.append(f"- {m[6:]}: {cnt(rs)}; largest: " + ", ".join(f"{x['site_or_name']} = {x['wikidata_label']} ({x['qid']})" for x in sorted(rs, key=lambda x: -int(x["object_count"]))[:12]))
    L += ["", f"Requests: {http.fetched} fetched, {http.cached} from cache, {len(http.errors)} failed."]
    out_md.write_text("\n".join(L) + "\n", encoding="utf-8")
    print("\n".join(L))


if __name__ == "__main__":
    main()
