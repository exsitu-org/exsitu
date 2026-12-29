const test = require('node:test');
const assert = require('node:assert');

// The service factory only needs createCoreService to hand back the object it builds.
const Module = require('node:module');
const strapi = { log: { info() {}, warn() {}, error() {} } };
const load = Module._load;
Module._load = function (request, ...rest) {
  if (request === '@strapi/strapi') return { factories: { createCoreService: (_uid, build) => build({ strapi }) } };
  return load.call(this, request, ...rest);
};
const service = require('../src/api/museum-object/services/museum-object');
Module._load = load;

async function queries(filters) {
  const run = [];
  const db = { raw: async (sql, bindings) => { run.push({ sql, bindings }); return { rows: [] }; } };
  strapi.db = { connection: db };
  await service._dateBucketCounts.call({ ...service, _materializedViewExists: async () => true }, filters);
  return run;
}

test('the period narrows acquisition years, and acquisition years narrow Time', async () => {
  const run = await queries({ country: 'Namibia', dateStart: 1801, dateEnd: 1900, acqDateStart: 1900, acqDateEnd: 1910 });
  const time = run.find((q) => q.sql.includes('time_undated'));
  const years = run.find((q) => q.sql.includes('GROUP BY acquisition_year_earliest'));
  assert.ok(time.sql.includes(':db_acquired_end') && !time.sql.includes(':db_period_end'));
  assert.ok(years.sql.includes(':db_period_end') && !years.sql.includes(':db_acquired_end'));
  assert.strictEqual(time.bindings.db_acquired_start, 1900);
  assert.strictEqual(years.bindings.db_period_start, 1801);
});

test('without a date filter the views still answer', async () => {
  const run = await queries({});
  assert.ok(run[0].sql.includes('mv_time_bucket_stats'));
});

test('image uses: read from the per-group views, or counted live inside a site', async () => {
  const uses = (q) => /AS image_use|SELECT image_use/.test(q.sql); // the counts of the uses themselves
  const all = await queries({ onlyWithImages: true });
  assert.ok(all.every((q) => /_by_group/.test(q.sql) && /AND is_primary/.test(q.sql)));
  assert.ok(all.filter((q) => !uses(q)).every((q) => /AND image_use IN \('open', 'nc', 'museum'\)/.test(q.sql)));
  assert.strictEqual(all.filter(uses).length, 1);
  const live = await queries({ country: 'Mali', city: 'Mopti', onlyWithImages: true });
  assert.ok(live.filter((q) => !uses(q)).every((q) => /AND NULLIF\(BTRIM\(img_url\), ''\) IS NOT NULL/.test(q.sql)));
  const open = await queries({ country: 'Mali', city: 'Mopti', images: ['open'] });
  assert.ok(open.filter((q) => !uses(q)).every((q) => /END IN \('open'\)/.test(q.sql)));
});
