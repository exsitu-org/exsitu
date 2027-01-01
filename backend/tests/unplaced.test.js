'use strict';

/**
 * Group shows a museum's artifacts on its cards and the rest below them. These hold the two
 * rules that keep every artifact in one of the two, for every museum.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const strapiPath = require.resolve('@strapi/strapi');
require.cache[strapiPath] = {
  id: strapiPath, filename: strapiPath, loaded: true,
  exports: { factories: { createCoreService: (_uid, factory) => factory } },
};
const serviceFactory = require(path.join(__dirname, '../src/api/museum-object/services/museum-object.js'));

async function countQuery(options) {
  const calls = [];
  const noop = () => {};
  const connection = {
    schema: { hasColumn: async () => true },
    async raw(query, bindings) { calls.push({ query, bindings }); return { rows: [] }; },
  };
  const service = serviceFactory({ strapi: { log: { info: noop, debug: noop, error: noop, warn: noop }, db: { connection } } });
  await service._objectsByCountry(null, { ...options, countOnly: true });
  return calls.find((c) => c.query.includes('COUNT(*)::integer as total'));
}

test('a spot without a site is below the cards, not lost', async () => {
  const { query } = await countQuery({ institution: 'The Met', unplaced: 'spots' });
  assert.match(query, /NULLIF\(BTRIM\(precise_place\), ''\) IS NULL OR NULLIF\(BTRIM\(country_en\), ''\) IS NULL OR COALESCE\(/);
});

test("a museum's own name does not also select museums whose name contains it", async () => {
  const { query, bindings } = await countQuery({ institution: 'Château-musée' });
  assert.equal(bindings.institution, 'Château-musée');
  assert.match(query, /institution_name = :institution OR \(institution_name ILIKE :institutionPart\s+AND NOT EXISTS/);
});

test('typed words filter the list on their own or inside a museum, and are bound, not inlined', async () => {
  const { query, bindings } = await countQuery({ q: "Laila 50%" });
  assert.match(query, /id IN \(SELECT id FROM museum_objects WHERE published_at IS NOT NULL AND \(/);
  assert.equal(bindings.w0, '%laila%');
  assert.equal(bindings.w1, '%50\\%%');
  const inside = await countQuery({ q: 'laila', institution: 'The Met' });
  assert.match(inside.query, /institution_name = :institution/);
  assert.match(inside.query, /id IN \(/);
});

test('a single character is no search', async () => {
  const { query } = await countQuery({ q: 'a', institution: 'The Met' });
  assert.doesNotMatch(query, /id IN \(/);
});

test('a year alone lists what is below the cards from every museum', async () => {
  const { query, bindings } = await countQuery({ unplaced: 'spots', acqDateStart: 1955, acqDateEnd: 1955 });
  assert.match(query, /NULLIF\(BTRIM\(precise_place\), ''\) IS NULL/);
  assert.doesNotMatch(query, /:institution|:country/);
  assert.equal(bindings.oc_acq_start, 1955);
});

test('undated alone lists what is below the cards too', async () => {
  const { query } = await countQuery({ unplaced: 'spots', undated: true });
  assert.match(query, /object_date_precision = 'unknown'/);
  assert.doesNotMatch(query, /:institution|:country/);
});
