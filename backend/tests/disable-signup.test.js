'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { disablePublicSignup } = require('../src/disable-signup');
const routes = require('../src/api/museum-object/routes/custom-routes');

function fakeStrapi(advanced) {
  const state = { advanced, sets: 0 };
  return {
    state,
    store: () => ({
      get: async () => state.advanced,
      set: async ({ value }) => { state.advanced = value; state.sets += 1; },
    }),
  };
}

test('turns sign-up off and keeps the other advanced settings', async () => {
  const strapi = fakeStrapi({ allow_register: true, email_confirmation: false, default_role: 'authenticated' });
  assert.equal(await disablePublicSignup(strapi), true);
  assert.deepEqual(strapi.state.advanced, { allow_register: false, email_confirmation: false, default_role: 'authenticated' });
});

test('writes nothing when sign-up is already off or the store is empty', async () => {
  for (const advanced of [{ allow_register: false }, null]) {
    const strapi = fakeStrapi(advanced);
    assert.equal(await disablePublicSignup(strapi), false);
    assert.equal(strapi.state.sets, 0);
  }
});

test('correction routes are for admin-panel users only', () => {
  const list = (routes.routes || routes).filter((r) => /corrections|\/correct$/.test(r.path));
  assert.equal(list.length, 2);
  for (const r of list) assert.deepEqual(r.config.policies, ['global::is-admin-user']);
});
