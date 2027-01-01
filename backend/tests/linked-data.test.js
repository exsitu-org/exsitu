'use strict';

/** Linked Art / Linked Places mapping and parameter validation: no database. Run: npm test */

const test = require('node:test');
const assert = require('node:assert/strict');
const m = require('../src/api/linked-data/lib/mapping');
const p = require('../src/api/linked-data/lib/params');
const { BASE_URL, slugify } = require('../src/api/linked-data/lib/config');


const row = {
  id: 42, inventory_number: 'VA 1234', institution_name: 'Vorderasiatisches Museum',
  source_link: 'https://recherche.smb.museum/detail/1', place_name_normalized: 'Assur',
  city_en: 'Al-Shirqat', country_en: 'Iraq', precise_place: null, origin_type: 'valid_location',
  geocoding_status: 'ok', review_status: 'verified', latitude: 35.458, longitude: 43.26,
  title: 'Should never appear', origin_person_name: 'Should never appear',
};

const rowWithInstitution = { ...row, institution_latitude: 52.52, institution_longitude: 13.4 };
/** The origin Place (label, point, precision note) the record names; Moves reference it by id. */
const originOf = (patch = {}, origins = []) => m.mapOriginPlace(m.originCandidates({ ...rowWithInstitution, ...patch }, origins)[0]).place;

test('object record: Linked Art core fields', () => {
  const d = m.mapObjectToLinkedArt(row);
  assert.equal(d['@context'], 'https://linked.art/ns/v1/linked-art.json');
  assert.equal(d.id, `${BASE_URL}/object/42`);
  assert.equal(d.type, 'HumanMadeObject');
  assert.equal(d._label, 'Vorderasiatisches Museum, VA 1234');
  assert.equal(d.identified_by[0].content, 'VA 1234');
  assert.equal(d.identified_by[0].classified_as[0].id, 'http://vocab.getty.edu/aat/300312355');
  assert.equal(d.current_owner[0].type, 'Group');
  assert.equal(d.subject_of[0].digitally_carried_by[0].access_point[0].id, 'https://recherche.smb.museum/detail/1');
});

test('object record: WKT is longitude first, with the place label and precision', () => {
  const place = originOf();
  assert.equal(place.defined_by, 'POINT (43.26 35.458)');
  assert.equal(place._label, 'Assur');
  assert.match(place.referred_to_by[0].content, /Point precision: named_place/);
  assert.match(place.referred_to_by[0].content, /reviewed: verified/);
});

test('object record: no title, person name, classification', () => {
  const json = JSON.stringify(m.mapObjectToLinkedArt(row));
  assert.doesNotMatch(json, /Should never appear/);
  assert.doesNotMatch(json, /produced_by|encountered_by|Encounter|made_of|carried_out_by|current_keeper/i);
  assert.equal(m.mapObjectToLinkedArt(row).classified_as, undefined);
});

test('country-level point is labelled as the country, not a site', () => {
  const place = originOf({ place_name_normalized: 'Iraq', city_en: null });
  assert.match(place.referred_to_by[0].content, /Point precision: country/);
  assert.equal(place.classified_as, undefined);
});

test('zero coordinates are kept; rejected and invalid geocodes carry none', () => {
  assert.equal(originOf({ latitude: 0, longitude: 0 }).defined_by, 'POINT (0 0)');
  for (const patch of [{ review_status: 'rejected' }, { origin_type: 'invalid' }, { latitude: null }, { latitude: 91 }]) {
    const place = originOf(patch);
    assert.equal(place.defined_by, undefined, JSON.stringify(patch));
    assert.match(place.referred_to_by[0].content, /Point precision: none/);
  }
});

test('ambiguous geocoding status is carried', () => {
  const place = originOf({ geocoding_status: 'ambiguous', review_status: 'pending' });
  assert.match(place.referred_to_by[0].content, /geocoding status: ambiguous; reviewed: pending/);
});

test('record naming several origins: one Move each, own point not used', () => {
  const d = m.mapMovementToLinkedArt(rowWithInstitution, [
    { label: 'Cairo', country_en: 'Egypt', latitude: 30.04, longitude: 31.23 },
    { label: 'Damascus', country_en: 'Syria', latitude: 33.51, longitude: 36.29 },
  ]);
  assert.equal(d.part.length, 2);
  assert.equal(d.part[1].moved_from.id, `${BASE_URL}/api/linked-data/place-records?country=Syria&site=Damascus`);
  assert.equal(d.part[0].moved_from._label, 'Cairo');
  assert.match(d.referred_to_by[0].content, /several possible origins/);
});

test('non-http source links are dropped; missing fields do not break', () => {
  const d = m.mapObjectToLinkedArt({ id: 7, source_link: 'javascript:alert(1)' });
  assert.equal(d.subject_of, undefined);
  assert.equal(d.current_owner, undefined);
  assert.equal(d._label, 'Object 7');
  assert.deepEqual(d.identified_by, []);
});

test('place GeoJSON: place feature, then institutions; precision and pagination', () => {
  const fc = m.mapPlaceToGeoJSON(
    { label: 'Assur', country: 'Iraq', site: 'Assur', point: { lat: 35.458, lon: 43.26 }, objectCount: 3,
      locatedCount: 3, historicalNames: ['Ashur'], review: { verified: 1, pending: 0 } },
    [{ name: 'Vorderasiatisches Museum', lat: 52.52, lon: 13.4, objectCount: 3 }],
    { page: 1, pageSize: 50, total: 1 });
  assert.equal(fc.type, 'FeatureCollection');
  assert.deepEqual(fc.features[0].geometry, { type: 'Point', coordinates: [43.26, 35.458] });
  assert.equal(fc.features[0].properties.point_precision, 'named_place');
  assert.deepEqual(fc.features[0].names, [{ toponym: 'Assur' }, { toponym: 'Ashur' }]);
  assert.equal(fc.features[1].properties.kind, 'holding_institution');
  assert.equal(fc.features[0]['@id'], `${BASE_URL}/place/iraq#assur`);
  assert.equal(fc.pagination.pageCount, 1);
});

test('place GeoJSON without a site is the country, precision country; no point = null geometry', () => {
  const fc = m.mapPlaceToGeoJSON(
    { label: 'Iraq', country: 'Iraq', site: null, point: null, objectCount: 1, locatedCount: 0,
      historicalNames: [], review: { verified: 0, pending: 0 } }, [], { page: 1, pageSize: 50, total: 0 });
  assert.equal(fc.features[0].properties.point_precision, 'none');
  assert.equal(fc.features[0].geometry, null);
  assert.equal(fc.features[0]['@id'], `${BASE_URL}/place/iraq`);
});

test('collection GeoJSON: institution first, origins with counts, country-level flagged', () => {
  const fc = m.mapCollectionToGeoJSON(
    { name: 'The Met', lat: 40.78, lon: -73.96, objectCount: 10 },
    [{ label: 'Egypt', country: 'Egypt', lat: 26, lon: 30, objectCount: 6 },
      { label: 'Thebes', country: 'Egypt', lat: 25.7, lon: 32.6, objectCount: 4 }],
    { page: 2, pageSize: 2, total: 5 });
  assert.equal(fc.features[0].properties.origin_place_count, 5);
  assert.equal(fc.features[1].properties.point_precision, 'country');
  assert.equal(fc.features[1]['@id'], `${BASE_URL}/place/egypt`);
  assert.equal(fc.features[2].properties.point_precision, 'named_place');
  assert.equal(fc.pagination.pageCount, 3);
});

test('params: accept names and integers, reject URLs, arrays, odd values', () => {
  assert.deepEqual(p.placeParams({ country: ' Iraq ', site: 'Assur' }), { country: 'Iraq', site: 'Assur', page: 1, pageSize: 50 });
  assert.equal(p.collectionParams({ institution: 'The Met', pageSize: '500' }).pageSize, 500);
  assert.throws(() => p.placeParams({}), p.ParamError);
  assert.throws(() => p.placeParams({ country: 'https://evil.example/x' }), /not a URL/);
  assert.throws(() => p.placeParams({ country: ['a', 'b'] }), p.ParamError);
  assert.throws(() => p.placeParams({ country: 'Iraq', pageSize: '101' }), p.ParamError);
  assert.throws(() => p.placeParams({ country: 'Iraq', page: '0' }), p.ParamError);
  assert.throws(() => p.collectionParams({ institution: 'x\u0000y' }), p.ParamError);
  assert.equal(p.objectId('42'), 42);
  for (const bad of ['0', '-1', '1.5', 'abc', '1e3', '']) assert.throws(() => p.objectId(bad), p.ParamError, bad);
});

test('ids use the page slugs', () => {
  assert.equal(slugify('The Metropolitan Museum of Art'), 'the-metropolitan-museum-of-art');
  assert.equal(slugify('Çorum'), 'corum');
  assert.equal(slugify('Arts & Crafts'), 'arts-and-crafts');
  assert.equal(m.mapObjectToLinkedArt(row).current_owner[0].id, `${BASE_URL}/collection/vorderasiatisches-museum`);
});

test('places of unknown country get no identifier', () => {
  const fc = m.mapCollectionToGeoJSON({ name: 'X', objectCount: 1 },
    [{ label: 'N/A', country: 'Unknown', lat: null, lon: null, objectCount: 1 }], { page: 1, pageSize: 10, total: 1 });
  assert.equal(fc.features[1]['@id'], undefined);
  assert.equal(fc.features[1].geometry, null);
});

test('object-ids params: defaults and bounds', () => {
  assert.deepEqual(p.objectIdsParams({}), { offset: 0, limit: 10000 });
  assert.deepEqual(p.objectIdsParams({ offset: '40000', limit: '40000' }), { offset: 40000, limit: 40000 });
  assert.throws(() => p.objectIdsParams({ limit: '0' }), p.ParamError);
  assert.throws(() => p.objectIdsParams({ limit: '50001' }), p.ParamError);
  assert.throws(() => p.objectIdsParams({ offset: '-1' }), p.ParamError);
});

test('object record: no encountered_by; current_location is the institution, origin is a plain note', () => {
  const d = m.mapObjectToLinkedArt(rowWithInstitution);
  assert.equal(d.encountered_by, undefined);
  assert.equal(d.current_location.type, 'Place');
  assert.equal(d.current_location.defined_by, undefined, 'a reference carries no geometry');
  assert.equal(d.current_location.id, `${BASE_URL}/api/linked-data/institution-places?institution=Vorderasiatisches%20Museum`);
  assert.match(d.referred_to_by[0].content, /Origin in the holding institution's record: Assur/);
});

test('movement record: Provenance Activity with a Move from origin to institution, nothing else', () => {
  const d = m.mapMovementToLinkedArt(rowWithInstitution);
  assert.equal(d.type, 'Activity');
  assert.equal(d.id, `${BASE_URL}/api/linked-data/movements/42`);
  assert.equal(d.classified_as[0].id, 'http://vocab.getty.edu/aat/300055863');
  assert.equal(d.part.length, 1);
  const mv = d.part[0];
  assert.equal(mv.type, 'Move');
  assert.equal(mv.moved[0].id, `${BASE_URL}/object/42`);
  assert.equal(mv.moved_from._label, 'Assur');
  assert.equal(mv.moved_from.id, `${BASE_URL}/api/linked-data/place-records?country=Iraq&site=Assur`);
  assert.deepEqual(Object.keys(mv.moved_from).sort(), ['_label', 'id', 'type'], 'references only: id, type, _label');
  assert.deepEqual(Object.keys(mv.moved_to).sort(), ['_label', 'id', 'type']);
  assert.equal(mv.moved_to.id, `${BASE_URL}/api/linked-data/institution-places?institution=Vorderasiatisches%20Museum`);
  assert.match(mv.referred_to_by[0].content, /Origin point precision: named_place/);
  assert.equal(d.timespan, undefined);
  assert.equal(mv.carried_out_by, undefined);
  assert.doesNotMatch(JSON.stringify(d), /Should never appear/);
});

test('movement record: none without an origin or an institution', () => {
  assert.equal(m.mapMovementToLinkedArt({ id: 1, institution_name: 'X' }), null);
  assert.equal(m.mapMovementToLinkedArt({ id: 1, country_en: 'Iraq' }), null);
  assert.equal(m.mapMovementToLinkedArt({ id: 1, institution_name: 'X', place_name_normalized: 'Assur' }), null, 'no country, no id for the place');
  assert.equal(m.hasMovement(rowWithInstitution), true);
});

test('country-level origin refers to the country record', () => {
  const d = m.mapMovementToLinkedArt({ ...rowWithInstitution, place_name_normalized: 'Iraq', city_en: null });
  assert.equal(d.part[0].moved_from.id, `${BASE_URL}/api/linked-data/place-records?country=Iraq`);
  assert.match(d.part[0].referred_to_by[0].content, /precision: country/);
});

test('place records: Linked Art Place with WKT (lon lat) from the Linked Places feature', () => {
  const fc = m.mapPlaceToGeoJSON({ label: 'Assur', country: 'Iraq', site: 'Assur', point: { lat: 35.458, lon: 43.26 },
    objectCount: 3, locatedCount: 3, historicalNames: [], review: { verified: 0, pending: 0 } }, [], { page: 1, pageSize: 1, total: 0 });
  const rec = m.mapPlaceRecord(fc.features[0], { id: `${BASE_URL}/x`, countryId: { id: `${BASE_URL}/c`, label: 'Iraq' } });
  assert.equal(rec.type, 'Place');
  assert.equal(rec.defined_by, 'POINT (43.26 35.458)');
  assert.equal(rec.part_of[0].id, `${BASE_URL}/c`);
  assert.match(rec.referred_to_by[0].content, /Point precision: named_place/);
  const inst = m.mapInstitutionPlaceRecord(m.mapCollectionToGeoJSON({ name: 'Vorderasiatisches Museum', lat: 52.52, lon: 13.4, objectCount: 1 }, [], { page: 1, pageSize: 1, total: 0 }).features[0], 'Vorderasiatisches Museum');
  assert.equal(inst.defined_by, 'POINT (13.4 52.52)');
  assert.equal(inst.id, `${BASE_URL}/api/linked-data/institution-places?institution=Vorderasiatisches%20Museum`);
});

// ---- Wikidata / GeoNames identifiers (curated store, desk review) ----
const wd = require('../src/api/linked-data/lib/wikidata');
const store = require('../src/api/linked-data/lib/wikidata-ids.json');

test('store: only desk-review matches with a Q-id and a stated method', () => {
  const entries = [...Object.values(store.countries), ...Object.values(store.institutions),
    ...Object.values(store.sites).flatMap((b) => Object.values(b))];
  assert.ok(entries.length > 0);
  for (const e of entries) {
    assert.match(e.qid, /^Q\d+$/);
    assert.match(e.confidence, /^(accepted(-desk-review)?|owner-decided-desk-review)$/);
    assert.ok(e.method);
    if (e.geonames_id) assert.match(String(e.geonames_id), /^\d+$/);
  }
  assert.match(store._note, /not verified/i);
});

test('store: sites are held, and no two sites of a country share a key with different items', () => {
  assert.ok(Object.keys(store.sites).length > 100);
  for (const [country, bySite] of Object.entries(store.sites)) {
    const seen = new Map();
    for (const [site, e] of Object.entries(bySite)) {
      const k = wd.siteKey(site);
      assert.ok(!seen.has(k) || seen.get(k) === e.qid, `${country}: ${site}`);
      seen.set(k, e.qid);
    }
  }
  assert.equal(wd.forSite('Iraq', 'Khorsabad').qid, 'Q253208');
});

test('wikidata lookups: case-insensitive, site spellings share one key', () => {
  const sites = wd.index({ sites: { Iraq: { Assur: { qid: 'Q1' } } }, countries: { Egypt: { qid: 'Q79' } }, institutions: { Rijksmuseum: { qid: 'Q2' } } });
  assert.equal(sites.sites.get(`iraq\u0000${wd.siteKey('Assur?')}`).qid, 'Q1');
  assert.equal(sites.sites.get(`iraq\u0000${wd.siteKey('ASSUR (city)')}`).qid, 'Q1');
  assert.equal(wd.forCountry('EGYPT').qid, 'Q79');
  assert.equal(wd.forCountry('Atlantis'), null);
  assert.equal(wd.forInstitution('no such museum'), null);
  assert.deepEqual(wd.equivalents(null), []);
  assert.deepEqual(wd.equivalents({ qid: 'Q5', label: 'X', geonames_id: '12' }), [
    { id: 'http://www.wikidata.org/entity/Q5', type: 'Place', _label: 'X' }, { id: 'https://sws.geonames.org/12/', type: 'Place' }]);
  assert.deepEqual(wd.equivalents({ qid: 'Q5', label: 'X', geonames_id: '12' }, 'Group'), [
    { id: 'http://www.wikidata.org/entity/Q5', type: 'Group', _label: 'X' }]);
  assert.deepEqual(wd.links({ qid: 'Q5', geonames_id: '12' }), [
    { type: 'closeMatch', identifier: 'wd:Q5' }, { type: 'closeMatch', identifier: 'gn:12' }]);
});

test('place record: top-level place carries equivalent Wikidata; unmatched site carries none', () => {
  const egypt = m.mapPlaceToGeoJSON({ label: 'Egypt', country: 'Egypt', site: null, point: { lat: 26, lon: 30 },
    objectCount: 3, locatedCount: 3, historicalNames: [], review: { verified: 0, pending: 0 } }, [], { page: 1, pageSize: 1, total: 0 });
  const rec = m.mapPlaceRecord(egypt.features[0], { id: `${BASE_URL}/x`, countryId: null });
  assert.equal(rec.equivalent[0].id, 'http://www.wikidata.org/entity/Q79');
  assert.equal(rec.equivalent[0].type, 'Place');
  assert.deepEqual(egypt.features[0].links[0], { type: 'closeMatch', identifier: 'wd:Q79' });
  const site = m.mapPlaceToGeoJSON({ label: 'Nowhereville', country: 'Egypt', site: 'Nowhereville', point: { lat: 26, lon: 30 },
    objectCount: 1, locatedCount: 1, historicalNames: [], review: { verified: 0, pending: 0 } }, [], { page: 1, pageSize: 1, total: 0 });
  assert.equal(site.features[0].links, undefined);
  assert.equal(m.mapPlaceRecord(site.features[0], { id: `${BASE_URL}/y`, countryId: { id: `${BASE_URL}/c`, label: 'Egypt' } }).equivalent, undefined);
});

test('institution: equivalent on the Place record, on the object owner Group and as GeoJSON links; Move refs stay plain', () => {
  const name = Object.keys(store.institutions)[0];
  const qid = store.institutions[name].qid;
  const rec = m.mapInstitutionPlaceRecord(m.mapCollectionToGeoJSON({ name, lat: 52.5, lon: 13.4, objectCount: 1 }, [], { page: 1, pageSize: 1, total: 0 }).features[0], name);
  assert.equal(rec.equivalent[0].id, `http://www.wikidata.org/entity/${qid}`);
  const obj = m.mapObjectToLinkedArt({ ...rowWithInstitution, institution_name: name });
  assert.equal(obj.current_owner[0].equivalent[0].type, 'Group');
  assert.equal(obj.current_owner[0].equivalent[0].id, `http://www.wikidata.org/entity/${qid}`);
  assert.equal(obj.current_location.equivalent, undefined);
  const fc = m.mapCollectionToGeoJSON({ name, lat: 52.5, lon: 13.4, objectCount: 1 }, [], { page: 1, pageSize: 1, total: 0 });
  assert.equal(fc.features[0].links[0].identifier, `wd:${qid}`);
  const mv = m.mapMovementToLinkedArt({ ...rowWithInstitution, institution_name: name });
  assert.equal(mv.part[0].moved_to.equivalent, undefined);
  assert.equal(m.mapObjectToLinkedArt({ ...rowWithInstitution, institution_name: 'Unlisted museum' }).current_owner[0].equivalent, undefined);
});
