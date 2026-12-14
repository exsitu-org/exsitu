#!/usr/bin/env python3
"""
audit_place_language.py — place labels shown in German, Dutch or French (read-only).

The map shows place_name_normalized, else place_name. This lists every such label of a
German, Dutch or French catalogue that reads as that language, with the number of objects
and, where Wikidata has one, the English name, for review by hand. Nothing is written
to the database.

A label is listed when
  exonym  a Wikidata place has it as its de/nl/fr label, no place has it as its English
          label or alias, and (where the row has a country) the place is in that country;
  marker  it carries a word of that language ("Inseln", "Fluss", "Nord-", "tombe").

Usage (from etl/):  python audit_place_language.py   → reports/place_language_audit.csv
"""

import collections
import csv
import json
import os
import re
import socket
import sys
import time
import urllib.parse
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))  # etl/
import audit.audit_places as ap

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
REPORT = os.path.join(HERE, "reports", "place_language_audit.csv")
CACHE = os.path.join(HERE, "reports", "wikidata_exonyms.json")
SPARQL = "https://query.wikidata.org/sparql"
UA = {"User-Agent": "place-label-audit/1.0", "Accept": "application/sparql-results+json"}

GERMAN = ["Ethnologisches Museum", "Weltmuseum Wien", "Ägyptisches Museum und Papyrussammlung",
          "Antikensammlung", "Museum für Asiatische Kunst", "Museum für Islamische Kunst",
          "Vorderasiatisches Museum", "Dresden State Art Collections. Porcelain collection"]
LANGUAGE = {**{m: "de" for m in GERMAN}, "Rijksmuseum": "nl", "Musée du Louvre": "fr"}

MARKERS = {
    "de": re.compile(
        r"Inseln?\b|-insel|\((Insel|Fluss|Fluß|Halbinsel|Berg|Gebirge|See|Stadt|Gebiet)\)|[Hh]albinsel|[Gg]ebirge"
        r"|[Kk]üste|[Gg]ebiet\b|\bFluss\b|\b(Nord|Süd|Ost|West|Zentral|Mittel)-|\b(Nord|Süd|Ost|West)(en|osten|westen)\b"
        r"|\bNeu[a-zäöü]{3,}|\b(Oberer?|Unterer?)\b|[Hh]ochland|[Vv]orberge|\b(und|oder|bei)\b|[Ii]nsel\b|[Ss]ee\b"),
    "nl": re.compile(r"eiland(en)?\b|\b(Noord|Zuid|Oost)[- ]?[a-z]|gebergte|\brivier\b"),
    "fr": re.compile(
        r"\b(nord|sud|est|ouest|région|Région|tombe|temple|cimetière|église|palais|Monde|Vallée|Île(?!-de-France)|île"
        r"|Proche-Orient|souterrains|du|de la|des)\b|->| = "),
}


# Where IPv6 is announced but dead, each request waits out a connect timeout first.
_getaddrinfo = socket.getaddrinfo
socket.getaddrinfo = lambda *a, **k: [i for i in _getaddrinfo(*a, **k) if i[0] == socket.AF_INET]


def plain(label):
    """The name without its "(tag)" and "?" — what is looked up."""
    return re.sub(r"\s*\([^()]*\)\s*$", "", label.strip().rstrip("?").strip()).strip()


def sparql(query):
    data = urllib.parse.urlencode({"query": query}).encode()
    for attempt in range(5):
        try:
            with urllib.request.urlopen(urllib.request.Request(SPARQL, data=data, headers=UA), timeout=90) as resp:
                return json.load(resp)["results"]["bindings"]
        except Exception as e:  # rate limit or timeout: wait and retry
            print(f"  Wikidata: {e}; retrying", flush=True)
            time.sleep(15 * (attempt + 1))
    raise RuntimeError("Wikidata unreachable")


def quote(s, lang):
    return json.dumps(s, ensure_ascii=False) + "@" + lang


def lookup(names, lang, cache):
    """cache["lang|name"] = {"english": bool, "hits": [[english, iso, sitelinks]]}."""
    todo = [n for n in names if f"{lang}|{n}" not in cache]
    for i in range(0, len(todo), 80):
        batch = todo[i:i + 80]
        found = {n: {"english": False, "hits": []} for n in batch}
        english = sparql(
            "SELECT DISTINCT ?n WHERE { hint:Query hint:optimizer \"None\". VALUES ?l { " + " ".join(quote(n, "en") for n in batch) + " } "
            "?p rdfs:label|skos:altLabel ?l . ?p wdt:P625 [] . BIND(STR(?l) AS ?n) }")
        for b in english:
            found[b["n"]["value"]]["english"] = True
        hits = sparql(
            "SELECT ?n ?en ?iso ?links WHERE { hint:Query hint:optimizer \"None\". VALUES ?l { " + " ".join(quote(n, lang) for n in batch) + " } "
            "?p rdfs:label ?l ; wdt:P625 [] ; wikibase:sitelinks ?links ; rdfs:label ?en . "
            'FILTER(LANG(?en) = "en") OPTIONAL { ?p wdt:P17?/wdt:P297 ?iso } BIND(STR(?l) AS ?n) }')
        for b in hits:
            found[b["n"]["value"]]["hits"].append(
                [b["en"]["value"], b.get("iso", {}).get("value", ""), int(b["links"]["value"])])
        cache.update({f"{lang}|{n}": v for n, v in found.items()})
        json.dump(cache, open(CACHE, "w", encoding="utf-8"), ensure_ascii=False)
        print(f"  {lang} {min(i + 80, len(todo))}/{len(todo)}", flush=True)
        time.sleep(1)


def exonym(entry, cc):
    if not entry or entry["english"]:
        return None
    hits = [h for h in entry["hits"] if not cc or h[1] in {cc, *ap.EXTRA_CODES.get(cc, [])}]
    return max(hits, key=lambda h: h[2])[0] if hits else None


def main():
    country_code = ap.load_gazetteer()[0]
    conn = ap.get_conn()
    conn.set_session(readonly=True)
    with conn.cursor() as cur:
        cur.execute("""SELECT COALESCE(NULLIF(BTRIM(place_name_normalized), ''), BTRIM(place_name)),
                              institution_name, COALESCE(country_en, ''),
                              COALESCE(manual_latitude, latitude) IS NULL, COUNT(*), MIN(source_link)
                       FROM museum_objects
                       WHERE published_at IS NOT NULL AND institution_name = ANY(%s)
                       GROUP BY 1, 2, 3, 4""", (list(LANGUAGE),))
        rows = [r for r in cur.fetchall() if r[0]]
    conn.close()

    cache = json.load(open(CACHE, encoding="utf-8")) if os.path.exists(CACHE) else {}
    for lang in ("de", "nl", "fr"):
        # Long descriptive strings are no place name: the markers catch them.
        names = sorted({plain(r[0]) for r in rows if LANGUAGE[r[1]] == lang
                        and 2 < len(plain(r[0])) <= 45 and not re.search(r'[;=>"\\]', plain(r[0]))})
        lookup(names, lang, cache)

    out = collections.defaultdict(lambda: [0, 0, 0, ""])   # objects, without point, without country, sample
    for label, museum, country, nopoint, n, link in rows:
        lang = LANGUAGE[museum]
        english = exonym(cache.get(f"{lang}|{plain(label)}"), country_code.get(ap.key(country)))
        if english and ap.key(english) == ap.key(plain(label)):
            english = None
        reason = "exonym" if english else "marker" if MARKERS[lang].search(label) else None
        if not reason:
            continue
        v = out[(lang, label, english or "", reason, country)]
        v[0] += n
        v[1] += n if nopoint else 0
        v[2] += n if not country else 0
        v[3] = v[3] or link

    with open(REPORT, "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(["language", "label", "english", "reason", "country_en", "objects", "without_point",
                    "without_country", "sample_link"])
        for (lang, label, english, reason, country), v in sorted(out.items(), key=lambda x: -x[1][0]):
            w.writerow([lang, label, english, reason, country, *v])

    totals = collections.Counter()
    for (lang, _l, _e, reason, _c), v in out.items():
        totals[(lang, reason, "labels")] += 1
        totals[(lang, reason, "objects")] += v[0]
        totals[(lang, reason, "without country (not clickable)")] += v[2]
    for k, v in sorted(totals.items()):
        print(*k, v)
    print(f"→ {REPORT}")


if __name__ == "__main__":
    main()
