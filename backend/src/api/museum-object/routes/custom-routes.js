'use strict';

/**
 * Custom routes for museum-object (geospatial endpoint)
 */

module.exports = {
  routes: [
    {
      method: 'GET',
      path: '/museum-objects/geospatial',
      handler: 'museum-object.geospatial',
      config: {
        auth: false,
        policies: [],
        middlewares: [],
      },
    },
    {
      method: 'GET',
      path: '/museum-objects/date-buckets',
      handler: 'museum-object.dateBuckets',
      config: {
        auth: false,
        policies: [],
        middlewares: [],
      },
    },
    {
      method: 'GET',
      path: '/museum-objects/date-buckets/decades',
      handler: 'museum-object.dateBucketDecades',
      config: {
        auth: false,
        policies: [],
        middlewares: [],
      },
    },
    {
      method: 'GET',
      path: '/museum-objects/place-list',
      handler: 'museum-object.placeList',
      config: {
        auth: false,
        policies: [],
        middlewares: [],
      },
    },
    {
      method: 'GET',
      path: '/museum-objects/precise-places',
      handler: 'museum-object.precisePlaces',
      config: {
        auth: false,
        policies: [],
        middlewares: [],
      },
    },
    {
      method: 'GET',
      path: '/museum-objects/by-country',
      handler: 'museum-object.byCountry',
      config: {
        auth: false,
        policies: [],
        middlewares: [],
      },
    },
    {
      method: 'GET',
      path: '/museum-objects/by-inventory/:inventoryNo',
      handler: 'museum-object.byInventoryNumber',
      config: {
        auth: false,
        policies: [],
        middlewares: [],
      },
    },
    {
      method: 'GET',
      path: '/museum-objects/resolver-stats',
      handler: 'museum-object.resolverStats',
      config: {
        auth: false,
        policies: [],
        middlewares: [],
      },
    },
    {
      method: 'GET',
      path: '/museum-objects/resolver-stats/:institution',
      handler: 'museum-object.resolverDetail',
      config: {
        auth: false,
        policies: [],
        middlewares: [],
      },
    },
    {
      method: 'GET',
      path: '/museum-objects/quality-stats',
      handler: 'museum-object.qualityStats',
      config: {
        auth: false,
        policies: [],
        middlewares: [],
      },
    },
    {
      method: 'GET',
      path: '/museum-objects/search',
      handler: 'museum-object.search',
      config: {
        auth: false,
        policies: [],
        middlewares: [],
      },
    },
    {
      method: 'GET',
      path: '/museum-objects/suggest',
      handler: 'museum-object.suggest',
      config: {
        auth: false,
        policies: [],
        middlewares: [],
      },
    },
    {
      method: 'GET',
      path: '/museum-objects/synonyms',
      handler: 'museum-object.synonyms',
      config: {
        auth: false,
        policies: [],
        middlewares: [],
      },
    },
    {
      method: 'GET',
      path: '/museum-objects/pending-corrections',
      handler: 'museum-object.pendingCorrections',
      config: {
        // Admin panel only — see src/policies/is-admin-user.js
        auth: false,
        policies: ['global::is-admin-user'],
        middlewares: [],
      },
    },
    {
      method: 'PATCH',
      path: '/museum-objects/:id/correct',
      handler: 'museum-object.applyCorrection',
      config: {
        // Admin panel only — see src/policies/is-admin-user.js
        auth: false,
        policies: ['global::is-admin-user'],
        middlewares: [],
      },
    },
    {
      method: 'PUT',
      path: '/museum-objects/refresh-views',
      handler: 'museum-object.refreshViews',
      config: {
        // Admin panel (GeoCorrection) only — see src/policies/is-admin-user.js
        auth: false,
        policies: ['global::is-admin-user'],
        middlewares: [],
      },
    },
    {
      method: 'GET',
      path: '/museum-objects/lookup',
      handler: 'museum-object.lookup',
      config: {
        auth: false,
        policies: [],
        middlewares: [],
      },
    },
    {
      method: 'GET',
      path: '/museum-objects/review-queue',
      handler: 'museum-object.reviewQueue',
      config: {
        // Admin panel (Review) only — see src/policies/is-admin-user.js
        auth: false,
        policies: ['global::is-admin-user'],
        middlewares: [],
      },
    },
    {
      method: 'PUT',
      path: '/museum-objects/review-resolve',
      handler: 'museum-object.reviewResolve',
      config: {
        auth: false,
        policies: ['global::is-admin-user'],
        middlewares: [],
      },
    },
    {
      method: 'PUT',
      path: '/museum-objects/bulk-geocode',
      handler: 'museum-object.bulkGeocode',
      config: {
        // Admin panel (GeoCorrection) only — see src/policies/is-admin-user.js
        auth: false,
        policies: ['global::is-admin-user'],
        middlewares: [],
      },
    },
  ]
};
