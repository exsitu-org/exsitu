#!/usr/bin/env python3
"""
Put place labels on the right level: country (Places) → town or site (Sites) → spot (Spots).

A desk review of all origin labels (2026-12-24) found landmarks listed as if they were
towns, named places drawn on the middle of their country, named places without a country
and buildings the museum names that were not recorded as spots. The corrections are in
place_levels.tsv, one line per label, each written by hand and with the source of its point:

  fix      wrong place or country; replaces label, country and point. Without a point it only renames:
           one place under two names, or a province the museum names shown as the town (2027-01-01)
  move     a landmark that belongs to a town: the town becomes the site, the landmark the
           spot; the record keeps its own point
  place    a named place without a country, or drawn on its country's middle, gets its country
           and a documented point (the index, GeoNames or Wikidata)
  country  the label is only a country
  spot     the museum's place name starts with a building or part of the site
  respell  one spot written two ways

A name whose country is certain but whose site has no documented point is drawn on the
country's middle (source "the country's middle"); names whose country is not certain are not
in the table: nothing is guessed. A trailing "?"
(the museum's own doubt) stays on the site. place_name is never changed, rows with
review_status = 'verified' are never touched, records whose places are in
museum_object_origins are left alone except the Dome of the Rock ones (17 records the museum
files under "Palestine / Israël; Dôme du Rocher": Jerusalem, one place).
Labels "N/A" (the museum's own "no place") are emptied.

--louvre-text: the Louvre import kept only the last word of a record's place ("abbaye",
"Citadelle", "Thèbes"), while the museum writes "abbaye (France->Saint-Denis)", "Citadelle
(Syrie->Alep)", "Thèbes (Haute Égypte->région thébaine)". The JSON file {"cl01…": text} holds that fuller text from
the record cache (sources/scrape_louvre.py); rules with a pattern are matched against it, and
a record a rule corrects gets it as place_name (the old value goes to geocoding_notes).

Run from etl/:
  python3 fixes/correct_place_levels.py                          # dry run
  python3 fixes/correct_place_levels.py --apply --backup old.json
  python3 fixes/correct_place_levels.py --undo old.json
then SELECT refresh_geospatial_views();
"""
import argparse
import csv
import json
import math
import os
import re
import sys
from collections import Counter, defaultdict

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from audit.audit_places import get_conn  # noqa: E402

TAG = '[place-levels] desk review'
TABLE = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'place_levels.tsv')
TEXT_TAG = '[place-levels] place_name from the museum\'s current record; was: '
FIELDS = ['place_name', 'place_name_normalized', 'city_en', 'country_en', 'precise_place', 'historical_name',
          'manual_latitude', 'manual_longitude', 'geocoding_notes']
LOUVRE = 'Musée du Louvre'
DOME = 'Palestine / Israël; Dôme du Rocher'
NEAR_KM = 3


def km(a, b):
    p, q = math.radians(a[0]), math.radians(b[0])
    h = math.sin((q - p) / 2) ** 2 + math.cos(p) * math.cos(q) * math.sin(math.radians(b[1] - a[1]) / 2) ** 2
    return 12742 * math.asin(math.sqrt(min(1, h)))


def split_doubt(label):
    base = re.sub(r'\s*\?+\s*$', '', label)
    return base, base != label


def label_of(row):
    return (row['place_name_normalized'] or '').strip() or (row['city_en'] or '').strip()


def point_of(row):
    lat = row['latitude'] if row['manual_latitude'] is None else row['manual_latitude']
    lon = row['longitude'] if row['manual_longitude'] is None else row['manual_longitude']
    return None if lat is None or lon is None else (float(lat), float(lon))


def country_middles(rows):
    """Points that records with only a country are drawn on."""
    seen = defaultdict(Counter)
    for row in rows:
        country, point = row['country_en'], point_of(row)
        if country and point and split_doubt(label_of(row))[0] in ('', country):
            seen[country][(round(point[0], 3), round(point[1], 3))] += 1
    return {c: [p for p, _ in points.most_common(4)] for c, points in seen.items()}


class Corrections:
    def __init__(self, table, middles):
        self.middles = middles
        self.by_label, self.spots = defaultdict(list), defaultdict(list)
        for rule in table:
            rule['re'] = re.compile(rule['raw']) if rule['raw'] and rule['kind'] != 'respell' and rule['raw'] != '@far' else None
            rule['point'] = (float(rule['latitude']), float(rule['longitude'])) if rule['latitude'] else None
            rule['used'] = 0
            if rule['kind'] == 'spot' and not rule['site']:
                self.spots[rule['label']].append(rule)
            else:
                self.by_label[(rule['country_from'], rule['label'])].append(rule)
        self.prefixes = [r for rules in self.by_label.values() for r in rules if r['label'].endswith('*')]

    def at_middle(self, country, point):
        return any(km(point, m) < NEAR_KM for m in self.middles.get(country, []))

    def rules_for(self, row, country, base):
        raw = row['place_name'] or ''
        found = list(self.by_label.get((country, base), []))
        if not country:
            found += [r for c in self.countries.get(base, []) for r in self.by_label[(c, base)]
                      if r['kind'] in ('place', 'country')]
            found += [r for r in self.prefixes if base.startswith(r['label'][:-1])]
        return found

    def correct(self, row):
        """The new values for a row, and the rules that gave them."""
        country, raw = row['country_en'] or '', row['place_name'] or ''
        base, doubt = split_doubt(label_of(row))
        point, spot = point_of(row), (row['precise_place'] or '').strip()
        new, used = {}, []
        for rule in self.rules_for(row, country, base):
            if rule['institution'] and rule['institution'] != row['institution_name']:
                continue
            if rule['re'] and not rule['re'].search(raw):
                continue
            kind = rule['kind']
            if kind == 'respell':
                if spot == rule['raw']:
                    return {'precise_place': rule['spot']}, [rule]
                continue
            if rule['raw'] == '@far' and (not point or km(point, rule['point']) < 200):
                continue
            if kind in ('place', 'country') and country and point and not self.at_middle(country, point):
                continue
            if kind == 'country' and country:
                continue
            site, site_doubt = split_doubt(rule['site'])
            new['place_name_normalized'] = site + ('?' if doubt or site_doubt else '')
            new['country_en'] = rule['country']
            if row['city_en']:
                new['city_en'] = new['place_name_normalized']
            if rule['spot'] and not spot:
                new['precise_place'] = spot = rule['spot']
            if rule['historical_name'] and not row['historical_name']:
                new['historical_name'] = rule['historical_name']
            if kind == 'country':
                middle = self.middles.get(rule['country'])
                if middle:
                    new['manual_latitude'], new['manual_longitude'] = middle[0]
            elif rule['point'] and (kind != 'move' or not point or self.at_middle(country, point)):
                new['manual_latitude'], new['manual_longitude'] = rule['point']
            used.append(rule)
            break
        site = split_doubt(new.get('place_name_normalized', label_of(row)))[0]
        if not spot and (new.get('country_en') or country) and ';' not in raw:
            for rule in self.spots.get(site, []):
                if rule['institution'] in ('', row['institution_name']) and rule['re'].search(raw):
                    new['precise_place'] = rule['spot']
                    used.append(rule)
                    break
        return {k: v for k, v in new.items() if v != row[k]}, used


def load_table():
    with open(TABLE, newline='', encoding='utf-8') as f:
        return list(csv.DictReader(f, delimiter='\t'))


def undo(cur, path):
    with open(path, encoding='utf-8') as f:
        old = json.load(f)
    for row in old['rows']:
        fields = [k for k in FIELDS if k in row]  # older backups have no place_name
        cur.execute(f"UPDATE museum_objects SET {', '.join(f'{k} = %s' for k in fields)} WHERE id = %s AND source_link IS NOT DISTINCT FROM %s",
                    [row[k] for k in fields] + [row['id'], row['source_link']])
    for origin in old['origins']:
        cur.execute(f"INSERT INTO museum_object_origins ({', '.join(origin)}) VALUES ({', '.join(['%s'] * len(origin))})",
                    list(origin.values()))
    print(f"restored {len(old['rows'])} rows and {len(old['origins'])} origin rows")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--apply', action='store_true')
    ap.add_argument('--backup', help='JSON file for the old values (required with --apply)')
    ap.add_argument('--undo', metavar='BACKUP', help='write the old values back')
    ap.add_argument('--louvre-text', metavar='JSON', help="the Louvre's full place text per record")
    ap.add_argument('--list', help='write every change to this CSV')
    args = ap.parse_args()
    if args.apply and not args.backup:
        ap.error('--apply needs --backup')

    conn = get_conn()
    cur = conn.cursor()
    if args.undo:
        undo(cur, args.undo)
        conn.commit()
        return

    cur.execute("""
        SELECT id, source_link, institution_name, latitude, longitude, review_status,
               published_at IS NOT NULL AS published, """ + ', '.join(FIELDS) + """
        FROM museum_objects ORDER BY id""")
    columns = [c[0] for c in cur.description]
    rows = [dict(zip(columns, r)) for r in cur.fetchall()]
    cur.execute('SELECT object_id FROM museum_object_origins')
    several = {r[0] for r in cur.fetchall()}

    table = load_table()
    todo = Corrections(table, country_middles(r for r in rows if r['published']))
    todo.countries = defaultdict(set)
    for rule in table:
        if rule['kind'] in ('place', 'country'):
            todo.countries[rule['label']].add(rule['country_from'])

    texts = {}
    if args.louvre_text:
        with open(args.louvre_text, encoding='utf-8') as f:
            texts = json.load(f)
    changes, summary, left = [], Counter(), Counter()
    for row in rows:
        if row['review_status'] == 'verified':
            continue
        if (row['place_name'] or '') == DOME and row['institution_name'] == LOUVRE:
            new = {'place_name_normalized': 'Jerusalem', 'country_en': 'Palestine', 'precise_place': 'Dome of the Rock',
                   'manual_latitude': 31.76904, 'manual_longitude': 35.21633}
            if row['city_en']:
                new['city_en'] = 'Jerusalem'
            if all(row[k] == v for k, v in new.items()):
                continue
            kind = 'dome'
        elif label_of(row) == 'N/A' and not row['country_en'] and (row['place_name'] or '') == 'N/A':
            new, kind = {k: None for k in ('place_name_normalized', 'city_en') if row[k]}, 'n/a'
        else:
            text = row['institution_name'] == LOUVRE and texts.get((row['source_link'] or '').split('/')[-1])
            new, used = todo.correct({**row, 'place_name': text or row['place_name']})
            if used and text and text != row['place_name'] and any(r['re'] for r in used):
                new['place_name'] = text
            if not new:
                continue
            kind = '+'.join(r['kind'] for r in used)
            if row['id'] in several:
                left['has its own rows in museum_object_origins'] += 1
                continue
            for rule in used:
                rule['used'] += 1
        changes.append((row, new, kind))
        summary[(kind, row['published'])] += 1

    for (kind, published), n in sorted(summary.items()):
        print(f"{n:7}  {kind}{'' if published else ' (not published)'}")
    print(f'{len(changes):7}  rows to change')
    for why, n in left.items():
        print(f'{n:7}  left alone: {why}')
    unused = [f"{r['kind']} {r['country_from']}|{r['label']}|{r['raw']}" for r in table if not r['used']]
    print(f'{len(unused)} lines of the table match no row' + (': ' + '; '.join(unused) if args.list else ''))
    if args.list:
        with open(args.list, 'w', newline='', encoding='utf-8') as f:
            writer = csv.writer(f)
            writer.writerow(['kind', 'institution', 'place_name', 'old_country', 'old_label', 'old_spot', 'old_point',
                             'country', 'label', 'spot', 'point', 'source_link'])
            for row, new, kind in changes:
                now = {**row, **new}
                writer.writerow([kind, row['institution_name'], row['place_name'], row['country_en'], label_of(row),
                                 row['precise_place'], point_of(row), now['country_en'], label_of(now),
                                 now['precise_place'], point_of(now), row['source_link']])

    if not args.apply:
        conn.rollback()
        print('dry run: nothing written')
        return
    dome = [row['id'] for row, _, kind in changes if kind == 'dome']
    cur.execute("""SELECT object_id, ordinal, label, country_en, latitude, longitude, source
                   FROM museum_object_origins WHERE object_id = ANY(%s)""", (dome,))
    names = [c[0] for c in cur.description]
    origins = [dict(zip(names, r)) for r in cur.fetchall()]
    with open(args.backup, 'x', encoding='utf-8') as f:
        json.dump({'rows': [{k: row[k] for k in ['id', 'source_link', 'institution_name', *FIELDS]} for row, _, _ in changes],
                   'origins': origins}, f, ensure_ascii=False, default=float)
    cur.execute('DELETE FROM museum_object_origins WHERE object_id = ANY(%s)', (dome,))
    for row, new, kind in changes:
        if kind != 'n/a':
            text = f"{TEXT_TAG}{row['place_name']} | " if 'place_name' in new else ''
            note = f"{text}{TAG}; was: {row['place_name_normalized']}|{row['country_en']}|{row['precise_place']}|{row['manual_latitude']}|{row['manual_longitude']}"
            new['geocoding_notes'] = f"{row['geocoding_notes']} | {note}" if row['geocoding_notes'] else note
        cur.execute(f"UPDATE museum_objects SET {', '.join(f'{k} = %s' for k in new)} WHERE id = %s",
                    (*new.values(), row['id']))
    conn.commit()
    print(f'applied; old values in {args.backup}')


if __name__ == '__main__':
    main()
