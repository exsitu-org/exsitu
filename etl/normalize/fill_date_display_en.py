#!/usr/bin/env python3
"""
fill_date_display_en.py — French and German datings in English, for the API.

The public API shows object_date_display. Rows whose public date is still French or
German get an English one there; object_date (the museum's own words) is not changed.
Words the rules don't know are left as written. Verified rows are not touched.

    python3 normalize/fill_date_display_en.py            # dry run
    python3 normalize/fill_date_display_en.py --apply
"""

import argparse
import json
import os
import re
import sys

ETL = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))  # etl/
sys.path.insert(0, ETL)

import audit.audit_places as ap

HERE = ETL

PERIODS = {k: v for k, v in json.load(open(os.path.join(HERE, "data", "louvre_periods.json"), encoding="utf-8")).items()
           if not k.startswith("_")}
PERIODS.update({
    "chypro-archaïque i": "Cypro-Archaic I", "chypro-archaïque ii": "Cypro-Archaic II",
    "chypro-classique i": "Cypro-Classical I", "chypro-classique ii": "Cypro-Classical II",
    "haut empire": "Early Roman Empire", "bas empire": "Late Roman Empire", "bronze": "Bronze Age",
    "chypriote récent": "Late Cypriot", "époque contemporaine": "Contemporary period", "obeid": "Ubaid",
    "hittite impérial": "Hittite Empire", "médio-babylonien": "Middle Babylonian", "kassite": "Kassite",
    "période des mukarribs de saba'": "Period of the mukarribs of Saba", "époque amarnienne": "Amarna period",
    "3ème période intermédiaire": "Third Intermediate Period", "paléo-élamite": "Old Elamite",
    "paléo-élamite iii": "Old Elamite III", "néo-élamite i": "Neo-Elamite I", "néo-élamite iii": "Neo-Elamite III",
    "début": "beginning", "fin": "end", "milieu": "middle", "alexandre": "Alexander",
    "islamique": "Islamic", "dynastie des shutrukides": "Shutrukid dynasty",
    "dynastie de shimashki": "Shimashki dynasty", "dynastie des sukkal-mah": "Sukkalmah dynasty",
    "début époque islamique": "early Islamic period", "époque prédynastique": "Predynastic period",
    "dynasties amorites": "Amorite dynasties", "époque libyenne": "Libyan period", "époque méroïtique": "Meroitic period", "époque post-méroïtique": "Post-Meroitic period", "époque napatéenne": "Napatan period", "dynastie d'awan": "Awan dynasty",
})

NOT_ENGLISH = re.compile(r"\(Ende\)|\(Anfang\)|siècle|époque|J\.-C\.|\bquart\b|dynastie\\b|\\bdynasties amorites|millénaire|moitié|\bmill\b|\bs\. a[vp]|début|"
                         r"Jahrhundert|Jh\.|Chr\.|Mitte|Anfang|Ende ", re.I)
GERMAN = re.compile(r"\(Ende\)|\(Anfang\)|-Zeit\b|Mandschu|Jahrhundert|Jh\.|Jhdt|Chr\.|\bMitte\b|\bAnfang\b|\bEnde\b|Hälfte|Viertel|Drittel")
ROMAN = {"I": 1, "V": 5, "X": 10, "L": 50}


def ordinal(n):
    n = int(n)
    return f"{n}{'th' if 11 <= n % 100 <= 13 else {1: 'st', 2: 'nd', 3: 'rd'}.get(n % 10, 'th')}"


def roman(s):
    return sum(-ROMAN[c] if ROMAN[c] < ROMAN.get(s[i + 1:i + 2], 0) else ROMAN[c] for i, c in enumerate(s))


FRACTION = {"quart": "quarter", "moitié": "half", "tiers": "third"}
WHICH = {"1": "first", "2": "second", "3": "third", "4": "fourth", "premier": "first", "première": "first",
         "second": "second", "seconde": "second", "deuxième": "second", "troisième": "third", "dernier": "last",
         "dernière": "last"}
ERE = r"(?:ère|ere|ème|eme|er|è|e)"
OF = r"(?![a-z])(?:\s+(?:du|de la|de l'))?"

FRENCH_RULES = [
    (rf"\b([1-4])\s?{ERE}\s+(quart|moitié|tiers){OF}", lambda m: f"{WHICH[m[1]]} {FRACTION[m[2]]} of the"),
    (rf"(?i)\b(premier|première|second|seconde|deuxième|troisième|dernier|dernière)\s+(quart|moitié|tiers){OF}",
     lambda m: f"{WHICH[m[1].lower()]} {FRACTION[m[2].lower()]} of the"),
    (rf"\b([IVXL]+){ERE}?\s+(?:siècle|s\.)", lambda m: f"{ordinal(roman(m[1]))} century"),
    (rf"\b([IVXL]+){ERE}\s+(?:millénaire|mill\.?)", lambda m: f"{ordinal(roman(m[1]))} millennium"),
    (rf"\b([IVXL]+){ERE}\s+dyn(?:astie\b|\.)?", lambda m: f"{ordinal(roman(m[1]))} Dynasty"),
    (rf"\b(\d{{1,2}}){ERE}\s+dyn(?:astie\b|\.)?", lambda m: f"{ordinal(m[1])} Dynasty"),
    (r"av\.\s?J\.-C\.|avant J\.-C\.", "BCE"),
    (r"ap\.\s?J\.-C\.|après J\.-C\.", "CE"),
    (r"(?i)début(?:\s+du|\s+de la)?\s+", "early "),
    (r"(?i)\bfin(?:\s+du|\s+de la)?\s+", "late "),
    (r"(?i)milieu(?:\s+du|\s+de la)?\s+", "mid-"),
    (r"(?i)\bvers\s+", "c. "),
    (r"(?i)\bentre\b", "between"),
    (r" et ", " and "),
    (r" ou ", " or "),
]

GERMAN_RULES = [
    (r"\b(Jh\.?|Jhs\.?)(?=[vn]\.\s?Chr)", r"\1 "),
    (r"\bn\.\s?Chr\.?", "CE"),
    (r"\bv\.\s?Chr\.?", "BCE"),
    (r"\b([1-4])\.\s?(Hälfte|Viertel|Drittel)(?:\s+des)?\b",
     lambda m: f"{WHICH[m[1]]} {dict(Hälfte='half', Viertel='quarter', Drittel='third')[m[2]]} of the"),
    (r"\b(\d{1,2})\.\s?(?:Jahrhunderts?|Jhdt\.?|Jhs\.?|Jh\.?)", lambda m: f"{ordinal(m[1])} century"),
    (r"\b(?:Mitte)(?:\s+des)?\s+", "mid-"),
    (r"\b(?:Anfang|frühes|frühe|früh)(?:\s+des)?\s+", "early "),
    (r"\b(?:Ende|spätes|späte|spät)(?:\s+des)?\s+", "late "),
    (r"\b(?:um|ca\.)\s+", "c. "),
    (r"\bzwischen\b", "between"),
    (r"\bbis\b", "to"),
    (r"\bnach\b", "after"),
    (r"\bvor\b", "before"),
    (r"\bund\b", "and"),
    (r"\boder\b", "or"),
    (r"\(Ende\)", "(late)"),
    (r"\(Anfang\)", "(early)"),
    (r"\(Mandschu\)\s*–?\s*Dynastie", "(Manchu) Dynasty"),
    (r"-Zeit\b", " period"),
    (r"-?Dynastie\b", " Dynasty"),
    (r"(\d)\s?-\s?(\d)", r"\1–\2"),
]


def french_part(raw):
    doubt = bool(re.search(r"\(\?\)", raw))
    s = re.sub(r"\s*\(\?\)", "", raw).strip()
    if s.lower() in PERIODS:
        s = PERIODS[s.lower()]
    else:
        for rx, to in FRENCH_RULES:
            s = re.sub(rx, to, s)
        s = re.sub(r"^(early |late |mid-)(.+)$", lambda m: m[1] + PERIODS.get(m[2].lower(), m[2]), s)
    return f"{s} (?)" if doubt else s


def english(date):
    s = date.strip()
    if GERMAN.search(s):
        engl = re.search(r";?\s*Datierung engl\.:\s*(.+)$", s)
        if engl:
            s = engl[1].strip()
        book = re.match(r"^(.*?)\s*\(([^()]*-\][^()]*)\)\s*$", s)
        if book and book[1]:
            s = book[1]
        for rx, to in GERMAN_RULES:
            s = re.sub(rx, to, s)
    else:
        parts = []
        for part in re.split(r"\s*;\s*", s):
            part = re.sub(r"\s*=\s*(?=(?:dernier|premier)\b).*$", "", part)   # "4e quart … = dernier quart …"
            out = ": ".join(" = ".join(french_part(x) for x in re.split(r"\s+=\s+", c)) for c in re.split(r"\s*:\s*", part))
            if out and out not in parts:
                parts.append(out)
        s = "; ".join(parts)
    return re.sub(r"\s{2,}", " ", s).strip()


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--apply", action="store_true")
    apply = p.parse_args().apply
    conn = ap.get_conn()
    try:
        with conn.cursor() as cur:
            cur.execute("""SELECT CASE WHEN object_date_precision IS NOT NULL THEN object_date_display ELSE object_date END AS d,
                                  array_agg(id) FROM museum_objects
                           WHERE published_at IS NOT NULL AND COALESCE(review_status, '') <> 'verified' GROUP BY 1""")
            changed, left, sample = 0, 0, []
            for date, ids in cur.fetchall():
                if not date or not (NOT_ENGLISH.search(date) or date.strip().lower() in PERIODS
                                    and PERIODS[date.strip().lower()] != date.strip()):
                    continue
                new = english(date)
                if NOT_ENGLISH.search(new):
                    left += len(ids)
                    sample.append((len(ids), date, new))
                if new != date:
                    cur.execute("UPDATE museum_objects SET object_date_display = %s WHERE id = ANY(%s)", (new, ids))
                    changed += len(ids)
            print(f"{changed} rows get an English date; {left} still hold a French or German word")
            for n, a, b in sorted(sample, reverse=True)[:8]:
                print(f"  {n}  {a}  →  {b}")
        if apply:
            conn.commit()
            print("Committed.")
        else:
            conn.rollback()
            print("Dry run — rolled back.")
    finally:
        conn.close()


if __name__ == "__main__":
    main()
