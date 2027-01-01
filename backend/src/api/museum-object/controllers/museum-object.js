'use strict';

/**
 * museum-object controller
 */

const { createCoreController } = require('@strapi/strapi').factories;
const { buildPublicDateFields } = require('../services/date-display');
const { IMAGE_USES } = require('../services/has-image');

/** The uses of the picture asked for; nothing when all are, or none is named. */
function parseImageUses(query) {
  const uses = IMAGE_USES.filter((use) => String(query.images || '').split(',').includes(use));
  if (uses.length > 0 && uses.length < IMAGE_USES.length) return { images: uses };
  return query.onlyWithImages === 'true' ? { onlyWithImages: true } : {};
}

/**
 * Parse the Time (dateStart/dateEnd/undated) and Migration
 * (acqDateStart/acqDateEnd/acqUndated) query params shared by the
 * geospatial and by-country endpoints, and images=open,nc,museum,none (services/has-image.js;
 * onlyWithImages=true is the first three),
 * which they all take too. Returns { filters } on success or
 * { error } with a message suitable for ctx.badRequest on invalid input.
 */
function parseDateQueryFilters(query) {
  const { dateStart, dateEnd, undated, acqDateStart, acqDateEnd, acqUndated } = query;
  const filters = {};
  Object.assign(filters, parseImageUses(query));

  if (undated === 'true' || undated === '1') {
    filters.undated = true;
  } else {
    if (dateStart !== undefined) {
      const parsed = parseInt(dateStart, 10);
      if (isNaN(parsed)) return { error: 'Invalid dateStart. Must be an integer year (negative for BCE).' };
      filters.dateStart = parsed;
    }
    if (dateEnd !== undefined) {
      const parsed = parseInt(dateEnd, 10);
      if (isNaN(parsed)) return { error: 'Invalid dateEnd. Must be an integer year (negative for BCE).' };
      filters.dateEnd = parsed;
    }
  }

  if (acqUndated === 'true' || acqUndated === '1') {
    filters.acqUndated = true;
  } else {
    if (acqDateStart !== undefined) {
      const parsed = parseInt(acqDateStart, 10);
      if (isNaN(parsed)) return { error: 'Invalid acqDateStart. Must be an integer year.' };
      filters.acqDateStart = parsed;
    }
    if (acqDateEnd !== undefined) {
      const parsed = parseInt(acqDateEnd, 10);
      if (isNaN(parsed)) return { error: 'Invalid acqDateEnd. Must be an integer year.' };
      filters.acqDateEnd = parsed;
    }
  }

  return { filters };
}

/** { q } for the words typed in Search; nothing when there are too few to search. */
function parseSearch(query) {
  const q = typeof query.q === 'string' ? query.q.trim().slice(0, 100) : '';
  return q.length >= 2 ? { q } : {};
}

module.exports = createCoreController('api::museum-object.museum-object', ({ strapi }) => ({
  /**
   * GET /api/museum-objects/:id — Strapi's own, plus the public date the lists show
   * (buildPublicDateFields). Without it an artifact opened by link showed no Time
   * when only the migrated date columns are set (Nofretete, ÄM 21300: object_date
   * empty, 1351–1334 BCE in object_date_earliest/latest/display).
   */
  async findOne(ctx) {
    // Strapi's findOne also returns unpublished records: a record taken off the site is not found.
    const id = /^\d{1,9}$/.test(String(ctx.params.id)) ? Number(ctx.params.id) : null;
    const live = id !== null && (await strapi.db.connection.raw(
      'SELECT 1 FROM museum_objects WHERE id = ? AND published_at IS NOT NULL', [id])).rows.length > 0;
    if (!live) return ctx.notFound();
    const response = await super.findOne(ctx);
    const attrs = response && response.data && response.data.attributes;
    if (attrs) {
      const { object_date, acquisition_year } = buildPublicDateFields(attrs);
      attrs.object_date = object_date;
      attrs.acquisition_year = acquisition_year;
      // The places a record names when it gives several ("Egypt or Syria"), as the map
      // draws them (museum_object_origins, etl/normalize/split_origin_places.py).
      const found = await strapi.db.connection.raw(
        'SELECT label, country_en FROM museum_object_origins WHERE object_id = ? ORDER BY ordinal', [response.data.id]);
      attrs.origins = (found.rows || []).map((r) => ({ label: r.label, country_en: r.country_en }));
    }
    return response;
  },

  /**
   * GET /api/museum-objects — Strapi's own list (and its _q search), with the same
   * public date as findOne. Without it a Met record listed with no date although its
   * object_date_earliest/latest were set (1974.294.2: 1500–1560).
   */
  async find(ctx) {
    ctx.query = { ...ctx.query, publicationState: 'live' }; // never ?publicationState=preview
    const response = await super.find(ctx);
    for (const item of (response && response.data) || []) {
      const attrs = item && item.attributes;
      if (!attrs) continue;
      const { object_date, acquisition_year } = buildPublicDateFields(attrs);
      attrs.object_date = object_date;
      attrs.acquisition_year = acquisition_year;
    }
    return response;
  },

  /**
   * Custom geospatial endpoint
   * GET /api/museum-objects/geospatial?zoom=5&minLon=-180&minLat=-90&maxLon=180&maxLat=90&institution=...
   */
  async geospatial(ctx) {
    try {
      // Parse query parameters
      const { zoom, minLon, minLat, maxLon, maxLat, institution, city, country } = ctx.query;

      // Validate zoom parameter
      const zoomLevel = parseInt(zoom);
      if (isNaN(zoomLevel) || zoomLevel < 0 || zoomLevel > 20) {
        return ctx.badRequest('Invalid zoom level. Must be between 0 and 20.');
      }

      // Parse bounding box (optional for zoom < 7)
      // SAFETY GATE: Validate and parseFloat bbox coordinates
      let bbox = null;
      if (minLon && minLat && maxLon && maxLat) {
        // First parse - ensure we always get numbers
        const parsedMinLon = parseFloat(minLon);
        const parsedMinLat = parseFloat(minLat);
        const parsedMaxLon = parseFloat(maxLon);
        const parsedMaxLat = parseFloat(maxLat);

        // Validate immediately after parsing
        if (
          !isFinite(parsedMinLon) || !isFinite(parsedMinLat) ||
          !isFinite(parsedMaxLon) || !isFinite(parsedMaxLat)
        ) {
          strapi.log.error(`Invalid bbox - non-numeric values: minLon=${minLon}, minLat=${minLat}, maxLon=${maxLon}, maxLat=${maxLat}`);
          return ctx.badRequest('Bounding box coordinates must be valid numbers.');
        }

        // Validate ranges
        if (
          parsedMinLon < -180 || parsedMinLon > 180 ||
          parsedMaxLon < -180 || parsedMaxLon > 180 ||
          parsedMinLat < -90 || parsedMinLat > 90 ||
          parsedMaxLat < -90 || parsedMaxLat > 90
        ) {
          strapi.log.error(`Invalid bbox - out of range: minLon=${parsedMinLon}, minLat=${parsedMinLat}, maxLon=${parsedMaxLon}, maxLat=${parsedMaxLat}`);
          return ctx.badRequest('Bounding box coordinates out of valid range (lon: -180 to 180, lat: -90 to 90).');
        }

        // Validate min < max
        if (parsedMinLon >= parsedMaxLon || parsedMinLat >= parsedMaxLat) {
          strapi.log.error(`Invalid bbox - min >= max: minLon=${parsedMinLon}, minLat=${parsedMinLat}, maxLon=${parsedMaxLon}, maxLat=${parsedMaxLat}`);
          return ctx.badRequest('Invalid bounding box: minimum values must be less than maximum values.');
        }

        bbox = {
          minLon: parsedMinLon,
          minLat: parsedMinLat,
          maxLon: parsedMaxLon,
          maxLat: parsedMaxLat
        };

        // Debug logging
        strapi.log.debug(`Controller validated bbox: ${JSON.stringify(bbox)}`);
      } else if (zoomLevel >= 10) {
        // Require bbox for high zoom levels
        strapi.log.error(`Missing bbox parameters at zoom ${zoomLevel}: minLon=${minLon}, minLat=${minLat}, maxLon=${maxLon}, maxLat=${maxLat}`);
        return ctx.badRequest('Bounding box (minLon, minLat, maxLon, maxLat) is required for zoom level 10+');
      }

      // Build filters object
      const filters = {};
      if (institution) {
        filters.institution = institution;
      }
      if (city) {
        filters.city = city;
      }
      if (country) {
        filters.country = country;
      }
      const { filters: dateFilters, error: dateError } = parseDateQueryFilters(ctx.query);
      if (dateError) return ctx.badRequest(dateError);
      Object.assign(filters, dateFilters, parseSearch(ctx.query));

      // Call service method
      const data = await strapi
        .service('api::museum-object.museum-object')
        .getGeospatialData(zoomLevel, bbox, filters);

      // Return response
      ctx.send({
        zoom: zoomLevel,
        bbox: bbox,
        filters: filters,
        ...data
      });

    } catch (error) {
      strapi.log.error('Geospatial endpoint error:', error.message);
      strapi.log.error('Stack trace:', error.stack);
      ctx.internalServerError('Geospatial query failed');
    }
  },

  /**
   * Per-bucket counts for the "Time" and "Migration" left-panel filters.
   * GET /api/museum-objects/date-buckets?institution=...&city=...&country=...
   */
  async dateBuckets(ctx) {
    try {
      const { institution, city, country, precise } = ctx.query;
      const filters = {};
      if (institution) filters.institution = institution;
      if (city) filters.city = city;
      if (country) filters.country = country;
      if (city && precise) filters.precise = String(precise).slice(0, 200);
      const { filters: dateFilters, error: dateError } = parseDateQueryFilters(ctx.query);
      if (dateError) return ctx.badRequest(dateError);
      Object.assign(filters, dateFilters);

      const data = await strapi
        .service('api::museum-object.museum-object')
        .getDateBucketCounts(filters);

      ctx.send(data);
    } catch (error) {
      strapi.log.error('Date buckets endpoint error:', error.message);
      strapi.log.error('Stack trace:', error.stack);
      ctx.internalServerError('Date buckets query failed');
    }
  },

  /**
   * Decade-level counts within a single Time century bucket.
   * GET /api/museum-objects/date-buckets/decades?century=ce-19&institution=...
   */
  async dateBucketDecades(ctx) {
    try {
      const { century, institution, city, country } = ctx.query;
      if (!century) return ctx.badRequest('century parameter is required');

      const filters = {};
      if (institution) filters.institution = institution;
      if (city) filters.city = city;
      if (country) filters.country = country;
      Object.assign(filters, parseImageUses(ctx.query));

      const data = await strapi
        .service('api::museum-object.museum-object')
        .getDecadeBucketCounts(century, filters);

      ctx.send(data);
    } catch (error) {
      strapi.log.error('Date bucket decades endpoint error:', error.message);
      strapi.log.error('Stack trace:', error.stack);
      ctx.internalServerError('Date bucket decades query failed');
    }
  },

  /**
   * GET /api/museum-objects/place-list?level=sites|spots|site-arcs|spot-arcs&institution=...
   * All sites, or all precise places inside sites, for the Group display; site-arcs and spot-arcs:
   * one arc per site (or precise place) and museum, for the map at the Sites and Spots levels;
   * with q, of the records a search finds.
   */
  async placeList(ctx) {
    try {
      const { level, institution } = ctx.query;
      if (!['sites', 'spots', 'site-arcs', 'spot-arcs'].includes(level)) return ctx.badRequest('level must be sites, spots, site-arcs or spot-arcs');
      if (institution && String(institution).length > 200) return ctx.badRequest('institution parameter is too long');
      const { filters: dateFilters, error: dateError } = parseDateQueryFilters(ctx.query);
      if (dateError) return ctx.badRequest(dateError);
      const data = await strapi.service('api::museum-object.museum-object')
        .getPlaceList({ level, institution: institution ? String(institution) : null, ...dateFilters, ...(level.endsWith('-arcs') ? parseSearch(ctx.query) : {}) });
      ctx.send({ data });
    } catch (error) {
      strapi.log.error('placeList endpoint error:', error.message);
      ctx.internalServerError('Query failed');
    }
  },

  /**
   * GET /api/museum-objects/precise-places?site=Istanbul&country=Turkey&institution=...
   * Precise places inside a site, for the drill-down below a city.
   */
  async precisePlaces(ctx) {
    try {
      const { site, country, institution } = ctx.query;
      if (!site || String(site).length > 200) return ctx.badRequest('site parameter is required');
      const { filters: dateFilters, error: dateError } = parseDateQueryFilters(ctx.query);
      if (dateError) return ctx.badRequest(dateError);
      const data = await strapi.service('api::museum-object.museum-object')
        .getPrecisePlaces({ site: String(site), country: country ? String(country) : null, institution: institution ? String(institution) : null, ...dateFilters });
      ctx.send({ data });
    } catch (error) {
      strapi.log.error('precisePlaces endpoint error:', error.message);
      ctx.internalServerError('Query failed');
    }
  },

  /**
   * Fast PostGIS endpoint for fetching objects by country
   * GET /api/museum-objects/by-country?country=Turkey&site=Pergamon&institution=...&page=1&pageSize=60
   */
  async byCountry(ctx) {
    try {
      const { country, site, precise, institution, page, pageSize, located, countOnly, unplaced } = ctx.query;
      const q = typeof ctx.query.q === 'string' ? ctx.query.q.trim() : '';

      const { filters: dateFilters, error: dateError } = parseDateQueryFilters(ctx.query);
      if (dateError) return ctx.badRequest(dateError);

      // Group on a year or period alone: the artifacts below its cards, from everywhere.
      // Undated alone is most of the index, with cards enough of its own.
      const belowCards = ['sites', 'spots'].includes(unplaced)
        && ['dateStart', 'dateEnd', 'acqDateStart', 'acqDateEnd'].some((k) => dateFilters[k] !== undefined);
      if (!country && !institution && q.length < 2 && !belowCards) {
        return ctx.badRequest('country, institution or q (at least 2 characters) is required');
      }

      const pageNum = parseInt(page) || 1;
      const size = Math.min(parseInt(pageSize) || 60, 200);

      const data = await strapi
        .service('api::museum-object.museum-object')
        .getObjectsByCountry(country || null, {
          site: site || null,
          precise: precise || null,
          institution: institution || null,
          page: pageNum,
          pageSize: size,
          located: located === 'true',
          countOnly: countOnly === 'true',
          mix: ctx.query.mix === 'true',
          unplaced: ['sites', 'spots'].includes(unplaced) ? unplaced : null,
          q: q || null,
          ...dateFilters,
        });

      ctx.send(data);
    } catch (error) {
      strapi.log.error('byCountry endpoint error:', error.message);
      ctx.internalServerError('Query failed');
    }
  },

  /**
   * Fetch a single object by inventory number (exact match)
   * GET /api/museum-objects/by-inventory/:inventoryNo
   */
  async byInventoryNumber(ctx) {
    try {
      const { inventoryNo } = ctx.params;
      if (!inventoryNo) {
        return ctx.badRequest('inventoryNo parameter is required');
      }

      const data = await strapi
        .service('api::museum-object.museum-object')
        .getObjectByInventoryNumber(decodeURIComponent(inventoryNo));

      if (!data) {
        return ctx.notFound('Object not found');
      }

      ctx.send({ data });
    } catch (error) {
      strapi.log.error('byInventoryNumber endpoint error:', error.message);
      ctx.internalServerError('Query failed');
    }
  },

  /**
   * Resolver stats endpoint — returns per-institution aggregation for the resolver dashboard
   * GET /api/museum-objects/resolver-stats
   */
  async resolverStats(ctx) {
    try {
      const data = await strapi
        .service('api::museum-object.museum-object')
        .getResolverStats();

      ctx.send(data);
    } catch (error) {
      strapi.log.error('resolverStats endpoint error:', error.message);
      ctx.internalServerError('Resolver stats query failed');
    }
  },

  /**
   * Resolver detail endpoint — returns detailed stats for a single institution
   * GET /api/museum-objects/resolver-stats/:institution
   */
  async resolverDetail(ctx) {
    try {
      const { institution } = ctx.params;
      if (!institution) {
        return ctx.badRequest('institution parameter is required');
      }

      const data = await strapi
        .service('api::museum-object.museum-object')
        .getResolverDetail(decodeURIComponent(institution));

      ctx.send(data);
    } catch (error) {
      strapi.log.error('resolverDetail endpoint error:', error.message);
      ctx.internalServerError('Resolver detail query failed');
    }
  },

  async pendingCorrections(ctx) {
    try {
      const { institution, page, pageSize } = ctx.query;
      const pageNum = parseInt(page) || 1;
      const size = Math.min(parseInt(pageSize) || 50, 200);

      const data = await strapi
        .service('api::museum-object.museum-object')
        .getPendingCorrections({
          institution: institution || null,
          page: pageNum,
          pageSize: size,
        });

      ctx.send(data);
    } catch (error) {
      strapi.log.error('pendingCorrections endpoint error:', error.message);
      ctx.internalServerError('Query failed');
    }
  },

  /**
   * Phase 7: Data quality statistics per institution
   * GET /api/museum-objects/quality-stats
   */
  async qualityStats(ctx) {
    try {
      const data = await strapi
        .service('api::museum-object.museum-object')
        .getQualityStats();
      ctx.send(data);
    } catch (error) {
      strapi.log.error('qualityStats endpoint error:', error.message);
      ctx.internalServerError('Quality stats query failed');
    }
  },

  async applyCorrection(ctx) {    try {
      const id = parseInt(ctx.params.id);
      if (!id || id <= 0) {
        return ctx.badRequest('Invalid object id');
      }

      const body = ctx.request.body || {};
      const { country_en, city_en, manual_latitude, manual_longitude, geocoding_status, note } = body;

      if (!country_en && !city_en && manual_latitude === undefined && manual_longitude === undefined) {
        return ctx.badRequest('Provide at least one of: country_en, city_en, manual_latitude, manual_longitude');
      }

      if (manual_latitude !== undefined) {
        const lat = parseFloat(manual_latitude);
        if (!isFinite(lat) || lat < -90 || lat > 90) {
          return ctx.badRequest('manual_latitude must be between -90 and 90');
        }
      }
      if (manual_longitude !== undefined) {
        const lon = parseFloat(manual_longitude);
        if (!isFinite(lon) || lon < -180 || lon > 180) {
          return ctx.badRequest('manual_longitude must be between -180 and 180');
        }
      }

      const correctionData = {};
      if (country_en) correctionData.country_en = String(country_en).slice(0, 100);
      if (city_en) correctionData.city_en = String(city_en).slice(0, 200);
      if (manual_latitude !== undefined) correctionData.manual_latitude = parseFloat(manual_latitude);
      if (manual_longitude !== undefined) correctionData.manual_longitude = parseFloat(manual_longitude);
      if (geocoding_status) correctionData.geocoding_status = geocoding_status;
      if (note) correctionData.note = String(note).slice(0, 500);

      const updated = await strapi
        .service('api::museum-object.museum-object')
        .applyCorrection(id, correctionData);

      ctx.send({ success: true, data: updated });
    } catch (error) {
      strapi.log.error('applyCorrection endpoint error:', error.message);
      ctx.internalServerError('Correction failed');
    }
  },

  /**
   * Object search by inventory number or place (search palette, MCP search_objects)
   * GET /api/museum-objects/search?q=1974.294.2&limit=8
   */
  async search(ctx) {
    try {
      const { q, limit } = ctx.query;
      if (!q || String(q).trim().length < 2) {
        return ctx.send({ data: [] });
      }
      const results = await strapi
        .service('api::museum-object.museum-object')
        .searchObjects(q, limit, parseImageUses(ctx.query));
      ctx.send({ data: results });
    } catch (error) {
      strapi.log.error('search endpoint error:', error.message);
      ctx.internalServerError('Search query failed');
    }
  },

  /**
   * Autocomplete suggest endpoint
   * GET /api/museum-objects/suggest?q=benin&limit=8
   */
  async suggest(ctx) {
    try {
      const { q, limit } = ctx.query;
      if (!q || String(q).trim().length < 2) {
        return ctx.send({ data: [] });
      }
      const results = await strapi
        .service('api::museum-object.museum-object')
        .getSuggestions(q, limit, parseImageUses(ctx.query));
      ctx.send({ data: results });
    } catch (error) {
      strapi.log.error('suggest endpoint error:', error.message);
      ctx.internalServerError('Suggest query failed');
    }
  },

  async reviewQueue(ctx) {
    try {
      ctx.send(await strapi.service('api::museum-object.museum-object').getReviewQueue());
    } catch (error) {
      strapi.log.error('reviewQueue endpoint error:', error.message);
      ctx.internalServerError('Review queue query failed');
    }
  },

  async reviewResolve(ctx) {
    try {
      const { label, country, action, latitude, longitude, note } = ctx.request.body || {};
      if (!label || typeof label !== 'string') return ctx.badRequest('label is required');
      if (action !== 'set' && action !== 'accept') return ctx.badRequest('action must be "set" or "accept"');
      let lat = null;
      let lng = null;
      if (action === 'set') {
        lat = parseFloat(latitude);
        lng = parseFloat(longitude);
        if (!isFinite(lat) || lat < -90 || lat > 90 || !isFinite(lng) || lng < -180 || lng > 180) {
          return ctx.badRequest('latitude must be -90…90 and longitude -180…180');
        }
      }
      const data = await strapi.service('api::museum-object.museum-object').resolveReviewGroup({
        label: label.slice(0, 255),
        country: country ? String(country).slice(0, 100) : null,
        action,
        latitude: lat,
        longitude: lng,
        note: note ? String(note).slice(0, 300) : '',
      });
      ctx.send({ success: true, ...data });
    } catch (error) {
      strapi.log.error('reviewResolve endpoint error:', error.message);
      ctx.internalServerError('Review update failed');
    }
  },

  async refreshViews(ctx) {
    try {
      await strapi
        .service('api::museum-object.museum-object')
        .refreshGeospatialViews();
      ctx.send({ success: true, message: 'Materialized views refreshed' });
    } catch (error) {
      strapi.log.error('refreshViews endpoint error:', error.message);
      ctx.internalServerError('Refresh failed');
    }
  },

  async lookup(ctx) {
    try {
      const { place_name, institution } = ctx.query;
      if (!place_name) return ctx.badRequest('place_name is required');
      const data = await strapi
        .service('api::museum-object.museum-object')
        .lookupByPlaceName(String(place_name).slice(0, 255), institution ? String(institution).slice(0, 255) : null);
      ctx.send(data);
    } catch (error) {
      strapi.log.error('lookup endpoint error:', error.message);
      ctx.internalServerError('Query failed');
    }
  },

  async bulkGeocode(ctx) {
    try {
      const { place_name, institution_name, updates } = ctx.request.body || {};
      if (!place_name) return ctx.badRequest('place_name is required');
      if (!updates || typeof updates !== 'object' || Array.isArray(updates)) {
        return ctx.badRequest('updates must be an object');
      }
      const data = await strapi
        .service('api::museum-object.museum-object')
        .bulkGeocode(
          String(place_name).slice(0, 255),
          institution_name ? String(institution_name).slice(0, 255) : null,
          updates
        );
      ctx.send({ success: true, ...data });
    } catch (error) {
      strapi.log.error('bulkGeocode endpoint error:', error.message);
      if (error.message.startsWith('Invalid') || error.message === 'No fields to update') {
        return ctx.badRequest(error.message);
      }
      ctx.internalServerError('Bulk update failed');
    }
  },

  /**
   * Synonyms table endpoint — returns all alias→canonical mappings
   * GET /api/museum-objects/synonyms
   */
  async synonyms(ctx) {
    try {
      const results = await strapi
        .service('api::museum-object.museum-object')
        .getSynonyms();
      ctx.send({ data: results });
    } catch (error) {
      strapi.log.error('synonyms endpoint error:', error.message);
      ctx.internalServerError('Synonyms query failed');
    }
  },
}));
