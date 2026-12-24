'use strict';

/**
 * Our places' names in other languages and spellings ("Kudüs" is Jerusalem), for search only.
 * The list is built from GeoNames (CC BY 4.0) by etl/normalize/build_place_aliases.py.
 */
const LINES = require('../../../place-aliases.json');

// name → its places, as [country] or [country, site]; WHOLE: names that are ordinary words in titles too.
const ALIASES = new Map();
const WHOLE = new Set();
for (const [country, site, names, wholeNames] of LINES) {
  const place = site ? [country, site] : [country];
  const add = (name) => ALIASES.get(name)?.push(place) ?? ALIASES.set(name, [place]);
  if (names) names.split('|').forEach(add);
  if (wholeNames) wholeNames.split('|').forEach((name) => { add(name); WHOLE.add(name); });
}

/** Same folding as key() in etl/normalize/build_place_aliases.py. */
function placeKey(text) {
  return String(text).trim().toLowerCase().replace(/ı/g, 'i').replace(/ß/g, 'ss')
    .normalize('NFKD').replace(/\p{M}/gu, '')
    .replace(/[\s\-‐-―'’‘`ʻʼʿʾ.]+/g, ' ').trim();
}

/** The places the whole text names. */
function placesNamed(text) {
  return ALIASES.get(placeKey(text)) ?? [];
}

/** The places one word of a longer search names; words that titles use too are left out. */
function placesNamedByWord(word) {
  const name = placeKey(word);
  return WHOLE.has(name) ? [] : ALIASES.get(name) ?? [];
}

module.exports = { placeKey, placesNamed, placesNamedByWord };
