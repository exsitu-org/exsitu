'use strict';

// Public sign-up stays off. users-permissions keeps "Enable sign-ups" in its plugin store
// (advanced.allow_register), not in config/plugins.js, so it is set here at every start:
// a sign-up would otherwise give anyone an Authenticated account on the production API.
async function disablePublicSignup(strapi) {
  const store = strapi.store({ type: 'plugin', name: 'users-permissions' });
  const advanced = await store.get({ key: 'advanced' });
  if (!advanced || advanced.allow_register === false) return false;
  await store.set({ key: 'advanced', value: { ...advanced, allow_register: false } });
  return true;
}

module.exports = { disablePublicSignup };
