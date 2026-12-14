'use strict';

/**
 * Wikidata / GeoNames identifiers for places and institutions, read from the curated store
 * lib/wikidata-ids.json (written by etl/wikidata/export_wikidata_ids.py). The store is a file, not a table:
 * it is small and deterministic. Its matches are desk review, not verified; each carries its method
 * and confidence. Nothing here queries a service: no entry, no identifier is emitted.
 *
 * Store keys follow the Place record ids: a top-level place by `country`, a site by `country` and
 * `site` (compared by the same site key as the grouping, so spelling variants of one site agree),
 * an institution by `institution_name`.
 */

const store = require('./wikidata-ids.json');

const WD = 'http://www.wikidata.org/entity/';
const GN = 'https://sws.geonames.org/';

const FROM = 'çğıöşüâêîôûáàäãåéèëíìïóòõúùñýÿčšžřďťňěůłńśźżćęāēīōūșțőűøđ';
const TO = 'cgiosuaeiouaaaaaeeeiiiooouunyycszrdtneulnszzceaeioustouod';

/** Mirrors SITE_KEY in museum-object/services/place-group.js (and siteKey() in frontend/lib/site-key.ts). */
function siteKey(value) {
  let v = String(value || '').trim().toLowerCase().replace(/̇/g, '');
  v = Array.from(v, (ch) => { const i = FROM.indexOf(ch); return i >= 0 ? TO[i] : ch; }).join('');
  v = v.replace(/\s*\((city|province|provinz|stad|state|district|region|prov\.)\)\s*$/i, '');
  return v.replace(/\s*\?+\s*$/, '').trim();
}

const norm = (s) => String(s || '').trim().toLowerCase();

function index(data) {
  const countries = new Map();
  for (const [c, e] of Object.entries(data.countries || {})) countries.set(norm(c), e);
  const sites = new Map();
  for (const [c, bySite] of Object.entries(data.sites || {})) {
    for (const [s, e] of Object.entries(bySite)) sites.set(`${norm(c)}\u0000${siteKey(s)}`, e);
  }
  const institutions = new Map();
  for (const [i, e] of Object.entries(data.institutions || {})) institutions.set(norm(i), e);
  return { countries, sites, institutions };
}

const idx = index(store);

const forCountry = (country) => idx.countries.get(norm(country)) || null;
const forSite = (country, site) => idx.sites.get(`${norm(country)}\u0000${siteKey(site)}`) || null;
const forInstitution = (name) => idx.institutions.get(norm(name)) || null;
/** A top-level place (no site) or a site. */
const forPlace = (country, site) => (site ? forSite(country, site) : forCountry(country));

/** Linked Art `equivalent` references for an entry: Wikidata, plus GeoNames when known. */
function equivalents(entry, type = 'Place') {
  if (!entry || !entry.qid) return [];
  const list = [{ id: `${WD}${entry.qid}`, type, _label: entry.label || entry.qid }];
  if (type === 'Place' && entry.geonames_id) list.push({ id: `${GN}${entry.geonames_id}/`, type: 'Place' });
  return list;
}

/** Linked Places Format `links` entries (closeMatch to Wikidata and, when known, GeoNames). */
function links(entry) {
  if (!entry || !entry.qid) return [];
  const out = [{ type: 'closeMatch', identifier: `wd:${entry.qid}` }];
  if (entry.geonames_id) out.push({ type: 'closeMatch', identifier: `gn:${entry.geonames_id}` });
  return out;
}

module.exports = { siteKey, forCountry, forSite, forInstitution, forPlace, equivalents, links, index };
