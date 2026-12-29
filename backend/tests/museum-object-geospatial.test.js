'use strict';

/**
 * Unit tests for the geospatial parts of the museum-object service.
 * No database or Strapi boot: @strapi/strapi is stubbed so createCoreService
 * returns the plain service object, and db.raw is a fake that records each
 * query and answers from a handler.
 *
 * Run: npm test (node:test, Node 20+)
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

// Stub @strapi/strapi before the service requires it.
const strapiPath = require.resolve('@strapi/strapi');
require.cache[strapiPath] = {
  id: strapiPath,
  filename: strapiPath,
  loaded: true,
  exports: { factories: { createCoreService: (_uid, factory) => factory } },
};

const serviceFactory = require(path.join(__dirname, '../src/api/museum-object/services/museum-object.js'));
const { SITE_KEY } = require('../src/api/museum-object/services/place-group');

const noop = () => {};
const fakeStrapi = { log: { info: noop, debug: noop, error: noop, warn: noop } };

/** Fresh service per test, so the materialized-view cache doesn't leak. */
function makeService() {
  return serviceFactory({ strapi: fakeStrapi });
}

/**
 * Fake Knex connection. `mviews` lists materialized views that "exist";
 * `rows` is returned for every non-pg_matviews query.
 */
function makeDb({ mviews = [], rows = [] } = {}) {
  const calls = [];
  return {
    calls,
    schema: { hasColumn: async () => true },
    async raw(query, bindings) {
      if (query.includes('pg_matviews')) {
        return { rows: [{ exists: mviews.includes(bindings[0]) }] };
      }
      calls.push({ query, bindings });
      return { rows };
    },
  };
}

const withDb = (service, db) => {
  fakeStrapi.db = { connection: db };
  return service;
};

// ── Filter builders ─────────────────────────────────────────────────────────

test('buildMultiValueFilter: single value uses =, several use IN', () => {
  const s = makeService();
  assert.deepEqual(s.buildMultiValueFilter('country_en', 'Egypt', 'p'), {
    clause: 'AND country_en = :p_0 ',
    bindings: { p_0: 'Egypt' },
  });
  assert.deepEqual(s.buildMultiValueFilter('country_en', ' Egypt , ,Iraq', 'p'), {
    clause: 'AND country_en IN (:p_0, :p_1) ',
    bindings: { p_0: 'Egypt', p_1: 'Iraq' },
  });
});

test('buildMultiValueFilter: empty input adds nothing, values capped at 50', () => {
  const s = makeService();
  assert.deepEqual(s.buildMultiValueFilter('country_en', '', 'p'), { clause: '', bindings: {} });
  assert.deepEqual(s.buildMultiValueFilter('country_en', ' , ', 'p'), { clause: '', bindings: {} });

  const many = Array.from({ length: 60 }, (_, i) => `c${i}`).join(',');
  const { bindings } = s.buildMultiValueFilter('country_en', many, 'p');
  assert.equal(Object.keys(bindings).length, 50);
});

test('buildMultiValueFilter: values are bound, never inlined into SQL', () => {
  const s = makeService();
  const { clause, bindings } = s.buildMultiValueFilter('institution_name', "x'; DROP TABLE museum_objects; --", 'p');
  assert.ok(!clause.includes('DROP'));
  assert.equal(bindings.p_0, "x'; DROP TABLE museum_objects; --");
});

test('buildSiteFilter: splits on "|" so site names keep their commas', () => {
  const s = makeService();
  const { clause, bindings } = s.buildSiteFilter('Mortuary Temple of Sahure, Abusir | Giza', 'site', 'LOWER(origin_city)');
  // Values go through the same site key as the grouping ("Çorum" = "Corum (Province)").
  assert.equal(clause, `AND LOWER(origin_city) IN (${SITE_KEY(':site_0')}, ${SITE_KEY(':site_1')}) `);
  assert.deepEqual(bindings, { site_0: 'Mortuary Temple of Sahure, Abusir', site_1: 'Giza' });
  assert.deepEqual(s.buildSiteFilter(undefined, 'site'), { clause: '', bindings: {} });
});

test('buildDateRangeFilter: overlap test, and year 0 / BCE values count', () => {
  const s = makeService();
  assert.deepEqual(s.buildDateRangeFilter({ dateStart: -500, dateEnd: 0 }, 'd'), {
    clause: 'AND object_date_earliest <= :d_end AND object_date_latest >= :d_start ',
    bindings: { d_end: 0, d_start: -500 },
  });
  assert.deepEqual(s.buildDateRangeFilter({ dateStart: 1800 }, 'd'), {
    clause: 'AND object_date_latest >= :d_start ',
    bindings: { d_start: 1800 },
  });
  assert.deepEqual(s.buildDateRangeFilter({}, 'd'), { clause: '', bindings: {} });
});

test('buildDateRangeFilter: undated wins over a date range', () => {
  const s = makeService();
  assert.deepEqual(s.buildDateRangeFilter({ undated: true, dateStart: 1800 }, 'd'), {
    clause: "AND object_date_precision = 'unknown' ",
    bindings: {},
  });
});

test('buildAcquisitionDateRangeFilter: only confirmed acquisition dates match a range', () => {
  const s = makeService();
  const { clause, bindings } = s.buildAcquisitionDateRangeFilter({ acqDateStart: 1880, acqDateEnd: 1889 }, 'a');
  assert.match(clause, /^AND acquisition_date_confidence = 'confirmed' /);
  assert.match(clause, /acquisition_year_earliest <= :a_end/);
  assert.match(clause, /acquisition_year_latest >= :a_start/);
  assert.deepEqual(bindings, { a_end: 1889, a_start: 1880 });

  // "Unknown" bucket = everything not confirmed (inferred or missing)
  assert.equal(
    s.buildAcquisitionDateRangeFilter({ acqUndated: true }, 'a').clause,
    "AND (acquisition_date_confidence IS DISTINCT FROM 'confirmed') "
  );
  assert.deepEqual(s.buildAcquisitionDateRangeFilter({}, 'a'), { clause: '', bindings: {} });
});

// ── getRows ─────────────────────────────────────────────────────────────────

test('getRows handles the driver result shapes', () => {
  const s = makeService();
  assert.deepEqual(s.getRows({ rows: [1] }), [1]);
  assert.deepEqual(s.getRows([2]), [2]);
  assert.deepEqual(s.getRows({ 0: [3] }), [3]);
  assert.deepEqual(s.getRows(null), []);
});

// ── getGeospatialData routing ───────────────────────────────────────────────

test('getGeospatialData: zoom picks country stats / clusters / objects', async () => {
  const bbox = { minLat: 0, maxLat: 10, minLon: 0, maxLon: 10 };
  const cases = [[0, 'statistics'], [3.9, 'statistics'], [4, 'clusters'], [6.9, 'clusters'], [7, 'objects'], [12, 'objects']];
  for (const [zoom, type] of cases) {
    const s = withDb(makeService(), makeDb());
    const result = await s.getGeospatialData(zoom, bbox, {});
    assert.equal(result.type, type, `zoom ${zoom}`);
  }
});

// ── Country level (zoom < 4) ────────────────────────────────────────────────

test('getCountryStatistics: uses the materialized view when no city/date filter', async () => {
  const db = makeDb({
    mviews: ['mv_country_institution_stats'],
    rows: [{
      origin_country: 'Egypt', origin_lat: '26.8', origin_lon: '30.8',
      institution_name: 'Antikensammlung', inst_lat: '52.52', inst_lon: '13.39',
      object_count: '42', sample_img_url: null,
    }],
  });
  const s = withDb(makeService(), db);
  const result = await s.getCountryStatistics(db, { country: 'Egypt' });

  assert.equal(db.calls.length, 1);
  assert.match(db.calls[0].query, /FROM mv_country_institution_stats/);
  assert.match(db.calls[0].query, /origin_country = :cs_country_0/);
  assert.deepEqual(db.calls[0].bindings, { cs_country_0: 'Egypt' });

  assert.deepEqual(result.data[0], {
    place_name: 'Egypt', latitude: 26.8, longitude: 30.8,
    institution_name: 'Antikensammlung', institution_place: 'Antikensammlung',
    institution_latitude: 52.52, institution_longitude: 13.39,
    object_count: 42, primary_count: 0, sample_img_url: null, type: 'arc',
    cluster_id: 'arc_country_Egypt_Antikensammlung',
  });
});

test('getCountryStatistics: a date filter forces the live query (MV has no dates)', async () => {
  const db = makeDb({ mviews: ['mv_country_institution_stats'] });
  const s = withDb(makeService(), db);
  await s.getCountryStatistics(db, { dateStart: 1800, dateEnd: 1899 });

  assert.equal(db.calls.length, 1);
  const { query, bindings } = db.calls[0];
  // The object points: an object that names Egypt or Syria is on both arcs, once on each.
  assert.match(query, /FROM museum_object_points/);
  assert.match(query, /first_in_country/);
  assert.match(query, /FILTER \(WHERE is_primary\)::integer as primary_count/);
  // Counts come from the live records; the view only gives each arc its start point.
  assert.doesNotMatch(query, /FROM mv_country_institution_stats/);
  assert.match(query, /LEFT JOIN mv_country_institution_stats mv ON mv\.origin_country = g\.origin_country/);
  assert.match(query, /published_at IS NOT NULL/);
  assert.match(query, /COALESCE\(manual_latitude, latitude\)/);
  assert.deepEqual(bindings, { fb_date_end: 1899, fb_date_start: 1800 });
});

test('getCountryStatistics: falls back to the live query when the MV is missing', async () => {
  const db = makeDb({ mviews: [] });
  const s = withDb(makeService(), db);
  await s.getCountryStatistics(db, { institution: 'Antikensammlung' });
  assert.match(db.calls[0].query, /FROM museum_object_points/);
  assert.deepEqual(db.calls[0].bindings, { fb_inst_0: 'Antikensammlung' });
});

test('only with image: the views\' image counts, without the arcs that have none', async () => {
  for (const [view, run] of [['mv_country_institution_stats', 'getCountryStatistics'], ['mv_city_institution_stats', 'getClusteredData']]) {
    const db = makeDb({ mviews: [view] });
    const s = withDb(makeService(), db);
    await (run === 'getClusteredData' ? s[run](db, 5, undefined, { onlyWithImages: true }) : s[run](db, { onlyWithImages: true }));
    assert.match(db.calls[0].query, new RegExp(`FROM ${view}`));
    assert.match(db.calls[0].query, /image_count AS object_count, primary_image_count AS primary_count/);
    assert.match(db.calls[0].query, /AND image_count > 0/);
  }
});

test('image uses: the counts of the uses picked add up; all four are no filter', () => {
  const { viewCounts, imageFilter } = require('../src/api/museum-object/services/has-image');
  assert.deepEqual(viewCounts({ images: ['none', 'open'] }), {
    all: '(open_count + none_count)', primary: '(primary_open_count + primary_none_count)', clause: 'AND (open_count + none_count) > 0',
  });
  assert.equal(imageFilter({ images: ['open', 'nc', 'museum', 'none'] }), '');
  assert.equal(imageFilter({}), '');
  assert.match(imageFilter({ images: ['none'] }), /AND NOT \(NULLIF/);
  assert.doesNotMatch(imageFilter({ images: ['open'] }), /\?/); // a binding to knex
});

// ── City level (zoom 4–6) ───────────────────────────────────────────────────

test('getClusteredData: missing bbox defaults to the whole world', async () => {
  const db = makeDb({ mviews: ['mv_city_institution_stats'] });
  const s = withDb(makeService(), db);
  await s.getClusteredData(db, 5, undefined, {});
  assert.match(db.calls[0].query, /FROM mv_city_institution_stats/);
  assert.deepEqual(db.calls[0].bindings, { minLat: -90, maxLat: 90, minLon: -180, maxLon: 180 });
});

test('getClusteredData: 0 is a real bbox edge, not "missing"', async () => {
  const db = makeDb({ mviews: ['mv_city_institution_stats'] });
  const s = withDb(makeService(), db);
  await s.getClusteredData(db, 5, { minLat: 0, maxLat: 10, minLon: '0', maxLon: 'x' }, {});
  assert.deepEqual(db.calls[0].bindings, { minLat: 0, maxLat: 10, minLon: 0, maxLon: 180 });
});

test('getClusteredData: maps rows and keeps place_variants only when an array', async () => {
  const db = makeDb({
    mviews: ['mv_city_institution_stats'],
    rows: [
      { origin_city: 'Thebes', place_variants: ['Thebes', 'Theben'], country_en: 'Egypt', origin_lat: '25.7', origin_lon: '32.6', institution_name: 'Ägyptisches Museum und Papyrussammlung', inst_lat: '52.52', inst_lon: '13.40', object_count: 7 },
      { origin_city: 'Giza', place_variants: null, country_en: null, origin_lat: null, origin_lon: null, institution_name: 'X', inst_lat: null, inst_lon: null, object_count: null },
    ],
  });
  const s = withDb(makeService(), db);
  const { type, data } = await s.getClusteredData(db, 5, { minLat: 20, maxLat: 30, minLon: 25, maxLon: 35 }, { city: 'Thebes' });

  assert.equal(type, 'clusters');
  assert.ok(db.calls[0].query.includes(`${SITE_KEY('origin_city')} IN (${SITE_KEY(':cl_city_0')})`));
  assert.deepEqual(data[0].place_variants, ['Thebes', 'Theben']);
  assert.equal(data[0].latitude, 25.7);
  assert.equal(data[0].cluster_id, 'arc_city_Thebes_Ägyptisches Museum und Papyrussammlung');
  assert.deepEqual(data[1].place_variants, []);
  assert.equal(data[1].country, null);
  assert.equal(data[1].object_count, 0);
});

test('getClusteredData: an acquisition filter forces the live query', async () => {
  const db = makeDb({ mviews: ['mv_city_institution_stats'] });
  const s = withDb(makeService(), db);
  await s.getClusteredData(db, 5, null, { acqUndated: true });
  assert.match(db.calls[0].query, /FROM museum_object_points/);
  assert.match(db.calls[0].query, /acquisition_date_confidence IS DISTINCT FROM 'confirmed'/);
});

// ── Object level (zoom 7+) ──────────────────────────────────────────────────

test('getIndividualObjects: requires a valid bbox', async () => {
  const db = makeDb();
  const s = withDb(makeService(), db);
  await assert.rejects(s.getIndividualObjects(db, null, {}), /Bounding box is required/);
  await assert.rejects(
    s.getIndividualObjects(db, { minLat: 'a', maxLat: 1, minLon: 0, maxLon: 1 }, {}),
    /Invalid bbox/
  );
  assert.equal(db.calls.length, 0);
});

test('getIndividualObjects: binds bbox + filters and maps rows', async () => {
  const db = makeDb({
    rows: [{
      id: 1, object_id: 'o1', title: 't', img_url: null,
      resolved_latitude: '30.1', resolved_longitude: '31.2',
      institution_place: null, institution_city_en: 'Berlin', institution_name: 'Antikensammlung',
      place_name: 'Gizeh', place_name_normalized: 'Giza',
      source_link: 'https://example.org/record/1',
      object_link_url: 'https://example.org/record/1-permalink', object_link_display: 'Permalink',
      institution_latitude: '52.52', institution_longitude: '13.39',
      country_en: 'Egypt', city_en: 'Giza', manual_latitude: null, manual_longitude: null,
    }],
  });
  const s = withDb(makeService(), db);
  const bbox = { minLat: '29', maxLat: '31', minLon: '30', maxLon: '32' };
  const result = await s.getIndividualObjects(db, bbox, { institution: 'Antikensammlung', country: 'Egypt,Sudan' });

  const { query, bindings } = db.calls[0];
  assert.match(query, /DISTINCT ON/);
  assert.match(query, /LIMIT 5000/);
  assert.deepEqual(bindings, {
    minLat: 29, maxLat: 31, minLon: 30, maxLon: 32,
    io_inst_0: 'Antikensammlung', io_country_0: 'Egypt', io_country_1: 'Sudan',
  });

  assert.equal(result.type, 'objects');
  assert.equal(result.count, 1);
  const obj = result.data[0];
  assert.equal(obj.latitude, 30.1);
  assert.equal(obj.institution_place, 'Berlin');
  // The object link (institution permalink) takes priority over source_link.
  assert.equal(obj.source_link, 'https://example.org/record/1-permalink');
  assert.deepEqual(obj.object_links, [{ link_text: 'https://example.org/record/1-permalink', link_display: 'Permalink' }]);
  assert.equal(obj.manual_latitude, null);
  assert.equal(obj.cluster_id, 'object_o1');
});

// ── Records that name several origins ("Egypt or Syria") ─────────────────────

test('getIndividualObjects: one row per point of an object, each with its own cluster id', async () => {
  const row = { id: 7, object_id: 'o7', resolved_latitude: '26.2', resolved_longitude: '29.2', institution_name: 'X' };
  const db = makeDb({ rows: [{ ...row, origin_ordinal: 1 }, { ...row, origin_ordinal: 2, resolved_latitude: '34.8' }] });
  const s = withDb(makeService(), db);
  const result = await s.getIndividualObjects(db, { minLat: 20, maxLat: 40, minLon: 20, maxLon: 40 }, {});

  const { query } = db.calls[0];
  assert.match(query, /FROM museum_object_points/);
  assert.match(query, /DISTINCT ON \(.*, origin_ordinal\)/s);
  assert.deepEqual(result.data.map((o) => o.cluster_id), ['object_o7', 'object_o7_2']);
  assert.deepEqual(result.data.map((o) => o.id), [7, 7]);
});

test('getObjectsByCountry: filters the object points, one row per object, the record\'s own columns', async () => {
  const db = makeDb({ rows: [] });
  const s = withDb(makeService(), db);
  await s._objectsByCountry('Syria', { site: 'Syria', page: 1, pageSize: 60 });

  const dataQuery = db.calls.find((c) => c.query.includes('WITH page AS')).query;
  assert.match(dataQuery, /SELECT DISTINCT ON \(.*\) id,.*FROM museum_object_points/s);
  // The page's label and other columns are the record's; its point is the one that matched.
  assert.match(dataQuery, /FROM museum_objects m\s+JOIN page ON page.id = m.id/);
  assert.match(dataQuery, /page.point_lat as latitude/);
});

test('getObjectsByCountry: a country of the index is that country alone ("Mali" is not in "Somalia")', async () => {
  const known = makeDb({ rows: [{ found: true, total: 0 }] });
  await withDb(makeService(), known)._objectsByCountry('Mali', { page: 1, countOnly: true });
  const count = known.calls.find((c) => /museum_object_points/.test(c.query));
  assert.match(count.query, /country_en::text = :country/);
  assert.equal(count.bindings.country, 'Mali');

  const other = makeDb({ rows: [] });
  await withDb(makeService(), other)._objectsByCountry('Luxor', { page: 1, countOnly: true });
  assert.equal(other.calls.find((c) => /museum_object_points/.test(c.query)).bindings.country, '%Luxor%');
});

test('getObjectsByCountry: a site under "Other places" is looked up in the records, combined names too', async () => {
  const db = makeDb({ rows: [] });
  const s = withDb(makeService(), db);
  await s._objectsByCountry('Other places', { site: 'Syria or Lebanon', page: 1, pageSize: 60 });
  assert.ok(db.calls.length && db.calls.every((c) => !/museum_object_points/.test(c.query)));

  const list = makeDb({ rows: [] });
  await withDb(makeService(), list)._objectsByCountry('Other places', { page: 1, pageSize: 60 });
  assert.ok(list.calls.some((c) => /FROM museum_object_points/.test(c.query)));
});

test('getDateBucketCounts: grouped sums count an object once per country, and once in all', async () => {
  const mviews = ['mv_time_bucket_by_group', 'mv_acquisition_year_by_group', 'mv_date_span_by_group'];

  let db = makeDb({ mviews, rows: [] });
  let s = withDb(makeService(), db);
  await s._dateBucketCounts({ institution: 'Antikensammlung' });
  assert.ok(db.calls.every((c) => /mv_\w+_by_group/.test(c.query) && /AND is_primary/.test(c.query)));

  db = makeDb({ mviews, rows: [] });
  s = withDb(makeService(), db);
  await s._dateBucketCounts({ country: 'Syria' });
  assert.ok(db.calls.every((c) => /mv_\w+_by_group/.test(c.query) && !/is_primary/.test(c.query)));

  // Two countries: an object that names both would be summed twice, so it counts live.
  db = makeDb({ mviews, rows: [] });
  s = withDb(makeService(), db);
  await s._dateBucketCounts({ country: 'Egypt,Syria' });
  assert.ok(db.calls.every((c) => !/_by_group/.test(c.query)));
  const live = db.calls.find((c) => c.query.includes('time_undated'));
  assert.match(live.query, /FROM museum_objects\s+WHERE published_at IS NOT NULL/);
  assert.match(live.query, /id IN \(SELECT id FROM museum_object_points WHERE published_at IS NOT NULL AND country_en IN/);
  assert.deepEqual(live.bindings, { db_country_0: 'Egypt', db_country_1: 'Syria' });
});

test('atPoints: no place filter, no subquery', () => {
  const s = makeService();
  assert.deepEqual(s.atPoints({ clause: '', bindings: {} }), { clause: '', bindings: {} });
  const f = s.atPoints(s.buildMultiValueFilter('country_en', 'Peru', 'x'), { clause: '', bindings: {} });
  assert.equal(f.clause, 'AND id IN (SELECT id FROM museum_object_points WHERE published_at IS NOT NULL AND country_en = :x_0 ) ');
  assert.deepEqual(f.bindings, { x_0: 'Peru' });
});

test('getClusteredData: a whole country also lists its sites without a point, with null coordinates', async () => {
  const s = makeService();
  const db = makeDb({ mviews: ['mv_city_institution_stats'], rows: [{ origin_city: 'Yortan', country_en: 'Turkey', institution_name: 'Musée du Louvre', origin_lat: null, origin_lon: null, object_count: 3 }] });
  const { data } = await s.getClusteredData(db, 4, undefined, { country: 'Turkey' });
  assert.equal(db.calls.length, 2);
  assert.match(db.calls[1].query, /IS NULL OR/);
  assert.equal(data[1].latitude, null);
  assert.equal(data[1].longitude, null);
  const inView = makeDb({ mviews: ['mv_city_institution_stats'] });
  await makeService().getClusteredData(inView, 4, { minLat: 30, maxLat: 40, minLon: 20, maxLon: 40 }, { country: 'Turkey' });
  assert.equal(inView.calls.length, 1);
});

test('a search narrows the arcs at every level and skips the views, which know no names', async () => {
  const db = makeDb({ mviews: ['mv_country_institution_stats', 'mv_city_institution_stats'] });
  const service = withDb(makeService(), db);
  await service._geospatialData(1, null, { q: 'allah' });
  await service._geospatialData(4, null, { q: 'allah', country: 'Egypt' });
  await service._placeList({ level: 'site-arcs', q: 'allah' });
  await service._placeList({ level: 'spot-arcs', q: 'allah' });
  assert.equal(db.calls.length, 5); // a country's sites: with and without a point
  for (const { query, bindings } of db.calls) {
    assert.match(query, /id IN \(SELECT id FROM museum_objects WHERE published_at IS NOT NULL AND/);
    assert.equal(bindings.w0, '%allah%');
    assert.doesNotMatch(query, /FROM mv_/);
  }
});
