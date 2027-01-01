'use strict';

const test = require('node:test');
const assert = require('node:assert');

// A record taken off the site must not be reachable by its id or by Strapi's preview switch.
const strapiFactories = require('@strapi/strapi').factories;

function controller(published) {
  const calls = [];
  const original = strapiFactories.createCoreController;
  let build;
  strapiFactories.createCoreController = (_, fn) => { build = fn; return fn; };
  const file = require.resolve('../src/api/museum-object/controllers/museum-object.js');
  delete require.cache[file];
  require(file);
  strapiFactories.createCoreController = original;
  const strapi = { db: { connection: { raw: async (sql) => ({ rows: sql.includes('published_at') && published ? [{}] : [] }) } } };
  const base = {
    async findOne(ctx) { calls.push(['findOne', ctx]); return { data: { id: 1, attributes: {} } }; },
    async find(ctx) { calls.push(['find', ctx.query]); return { data: [] }; },
  };
  const own = build({ strapi });
  Object.setPrototypeOf(own, base);
  return { own, calls };
}

test('an unpublished record is not found by its id', async () => {
  const { own, calls } = controller(false);
  assert.strictEqual(await own.findOne({ params: { id: '1' }, query: {}, notFound: () => 'not found' }), 'not found');
  assert.strictEqual(calls.length, 0);
});

test('a published record is returned', async () => {
  const { own } = controller(true);
  assert.strictEqual((await own.findOne({ params: { id: '1' }, query: {}, notFound: () => 'not found' })).data.id, 1);
});

test('the list ignores publicationState=preview', async () => {
  const { own, calls } = controller(true);
  await own.find({ query: { publicationState: 'preview' } });
  assert.strictEqual(calls[0][1].publicationState, 'live');
});
