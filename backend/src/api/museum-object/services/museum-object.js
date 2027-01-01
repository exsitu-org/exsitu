'use strict';

/**
 * museum-object service
 */

const { PLACE_GROUP_EXPR, PLACE_GROUP_KEY, PLACE_DISPLAY_EXPR, PLACE_VARIANTS_AGG, HISTORICAL_NAMES_AGG, SITE_KEY } = require('./place-group');
const { OTHER_PLACES, NO_COUNTRY, OTHER_PLACES_WHERE } = require('./other-places');
const { HAS_IMAGE, IMAGE_USE, IMAGE_USES, imageUses, imageFilter, groupImageFilter, viewCounts } = require('./has-image');
const { createCoreService } = require('@strapi/strapi').factories;
const { buildPublicDateFields } = require('./date-display');
const { placeKey, placesNamed, placesNamedByWord } = require('./place-aliases');
const { buildEraBuckets } = require('./era-buckets');
const { groupLabels, groupName, precisePlaceFilter, isReviewedGroup } = require('./precise-place-groups');

// MUST stay structurally in sync with frontend/lib/era-buckets.ts — same ids
// and boundaries. Omits 'undated' (handled here as a separate predicate —
// see buildDateRangeFilter/buildAcquisitionDateRangeFilter and the
// time_undated/acq_undated aggregates below); the frontend's copy includes
// it as a normal, renderable list row.
const ERA_BUCKETS = buildEraBuckets(new Date().getFullYear());

/**
 * Inventory number as stored in inventory_number_normalized (migration 011):
 * lowercased, trailing letter parts dropped ("1991.17.58a, b" → "1991.17.58").
 */
function normalizeInventoryNumber(value) {
  return String(value)
    .trim()
    .toLowerCase()
    .replace(/[,\s]*[a-zA-Z]\s*(,\s*[a-zA-Z]\s*)*$/g, '')
    .trim();
}

// The text searchObjects matches words against. Migration 017 indexes this exact
// expression (pg_trgm); change both together or the index stops being used.
const OBJECT_SEARCH_TEXT = `lower(coalesce(inventory_number, '') || ' ' || coalesce(place_name, '') || ' ' || coalesce(place_name_normalized, '') || ' ' || coalesce(city_en, '') || ' ' || coalesce(country_en, '') || ' ' || coalesce(historical_name, '') || ' ' || coalesce(precise_place, '') || ' ' || coalesce(institution_name, ''))`;
// Titles, matched by searchObjects only; src/index.js indexes this expression.
const OBJECT_TITLE_TEXT = `lower(coalesce(title, ''))`;
// Makers, in the museum's words; src/index.js indexes this expression too.
const OBJECT_MAKER_TEXT = `lower(coalesce(maker, ''))`;

/**
 * The search both searchObjects and by-country's `q` run on museum_objects: the
 * inventory number (exact or as a prefix), or every word in the place fields, title or maker.
 * Words in quotation marks are read as one phrase: "Fan Ho" is not a fan from Hoorn.
 * A place may be typed in any language (place-aliases.js).
 * @returns {{ clause: string, placeClause: string, bindings: object } | null} null under 2 characters
 */
function objectSearch(query) {
  const q = String(query || '').trim().slice(0, 100);
  if (q.length < 2) return null;
  const escapeLike = (s) => s.replace(/[\\%_]/g, (c) => `\\${c}`);
  const phrase = q.match(/^["“”](.{2,})["“”]$/)?.[1].trim().toLowerCase();
  if (phrase) {
    // LIKE finds the rows through the index; the pattern keeps "Fan Ho" from matching "Fan Hong".
    // A name is written both ways, "David Goldblatt" and "Goldblatt, David": either finds both.
    const [, last, first] = phrase.match(/^([^,]+), ([^,]+)$/) || [];
    const split = phrase.lastIndexOf(' ');
    const turned = last ? `${first} ${last}` : split > 0 && !phrase.includes(',') ? `${phrase.slice(split + 1)}, ${phrase.slice(0, split)}` : null;
    const bindings = { invExact: normalizeInventoryNumber(phrase), invPrefix: `${escapeLike(phrase)}%` };
    const forms = [phrase, turned].filter(Boolean).map((form, i) => {
      bindings[`w${i}`] = `%${escapeLike(form)}%`;
      bindings[`whole${i}`] = `(^|\\W)${form.replace(/[\\^$.|?*+()[\]{}]/g, '\\$&')}(\\W|$)`;
      return i;
    });
    const has = (text, which) => which.map((i) => `(${text} LIKE :w${i} AND ${text} ~ :whole${i})`).join(' OR ');
    const placeClause = `(${has(OBJECT_SEARCH_TEXT, [0])})`;
    return { clause: `(${placeClause} OR ${has(OBJECT_TITLE_TEXT, [0])} OR ${has(OBJECT_MAKER_TEXT, forms)})`, placeClause, bindings };
  }
  const words = q.toLowerCase().split(/\s+/).filter(Boolean).slice(0, 6);
  const bindings = { invExact: normalizeInventoryNumber(q), invPrefix: `${escapeLike(q.toLowerCase())}%` };
  // The places named, by their label and country ("Kudüs" → Jerusalem in Palestine).
  const named = (places, id) => places.slice(0, 12).map(([country, site], n) => {
    bindings[`${id}c${n}`] = country;
    const here = `country_en = :${id}c${n}`;
    // "Syria or Iraq" is found under both of its places.
    const either = (own, listed) => `((${own}) OR id IN (SELECT object_id FROM museum_object_origins WHERE ${listed}))`;
    if (!site) return either(here, here);
    bindings[`${id}s${n}`] = `${escapeLike(site)}%`;
    return either(`${here} AND COALESCE(place_name_normalized, place_name) ILIKE :${id}s${n}`, `${here} AND label ILIKE :${id}s${n}`);
  });
  // Titles only when a word is long enough for the trigram index on them.
  const inTitle = words.some((w) => w.length >= 3);
  const placeClauses = [];
  const wordClauses = words.map((w, i) => {
    bindings[`w${i}`] = `%${escapeLike(w)}%`;
    const inOther = words.length > 1 ? named(placesNamedByWord(w), `a${i}`) : [];
    const place = `(${[`${OBJECT_SEARCH_TEXT} LIKE :w${i}`, ...inOther].join(' OR ')})`;
    placeClauses.push(place);
    return inTitle ? `(${place} OR ${OBJECT_TITLE_TEXT} LIKE :w${i} OR ${OBJECT_MAKER_TEXT} LIKE :w${i})` : place;
  });
  const whole = named(placesNamed(q), 'q').map((clause) => ` OR ${clause}`).join('');
  return {
    clause: `(
          inventory_number_normalized = :invExact
          OR lower(inventory_number) LIKE :invPrefix
          OR (${wordClauses.join(' AND ')})${whole}
        )`,
    placeClause: `(${placeClauses.join(' AND ')})${whole}`,
    bindings,
  };
}

/** The records the words typed in Search find (filters.q), as a filter on the object points. */
function searchFilter(filters) {
  const search = objectSearch(filters.q);
  if (!search) return { clause: '', bindings: {} };
  return {
    clause: `AND id IN (SELECT id FROM museum_objects WHERE published_at IS NOT NULL AND ${search.clause})`,
    bindings: search.bindings,
  };
}

// One object per inventory number and institution, so duplicate rows show once;
// rows without an inventory number stay apart. COLLATE "C" sorts the DISTINCT ON
// key by bytes: the same groups (equal strings are byte-equal either way), but
// sorting the 500k objects of a large country takes ~2 s instead of ~25 s under
// the database's locale collation.
const DEDUP_KEY = `CASE WHEN inventory_number IS NOT NULL AND inventory_number != ''
    THEN inventory_number ELSE id::text END COLLATE "C", institution_name COLLATE "C"`;

// Identical requests that arrive while the same query runs share its result
// instead of each running it again: a map view opened by several visitors at once,
// or one visitor's repeated requests, cost one query. Nothing is kept afterwards.
const inFlight = new Map();
function singleFlight(key, fn) {
  if (!inFlight.has(key)) {
    inFlight.set(key, Promise.resolve().then(fn).finally(() => inFlight.delete(key)));
  }
  return inFlight.get(key);
}

// The rows only change through imports and corrections. This counter of rows
// written to museum_objects and museum_object_origins (inserted + updated + deleted,
// from Postgres' table statistics) moves with every such change, so a result stored
// with it is current for as long as the counter has not moved.
async function dataVersion(db) {
  const { rows } = await db.raw(
    `SELECT string_agg((n_tup_ins + n_tup_upd + n_tup_del)::text, '.' ORDER BY relname) AS v
     FROM pg_stat_user_tables WHERE relname IN ('museum_objects', 'museum_object_origins')`
  );
  return rows[0]?.v ?? null;
}

// The objects with a point matching place filters on the object points
// (src/map-views.js): an object that names Egypt or Syria is found under either,
// and counts once however many of its points match.
const OBJECTS_AT_POINTS = (where) => `id IN (SELECT id FROM museum_object_points WHERE ${where})`;

// Results that took long to compute (a whole Smithsonian collection or country in
// the object grid: half a million rows to read), kept until the data changes.
// The home feed alone asks for up to three pages of about 300 countries, with and without
// the image filter.
const MIX_IMAGES = 8;
const SLOW_RESULT_MS = 100;
const RESULT_CACHE_MAX = 2000;
const resultCache = new Map(); // key → { version, value }, oldest first

async function cachedUntilDataChanges(db, key, fn) {
  const version = await dataVersion(db);
  const hit = resultCache.get(key);
  if (hit && hit.version === version) {
    resultCache.delete(key); // move to the end: most recently used
    resultCache.set(key, hit);
    return hit.value;
  }
  const started = Date.now();
  const value = await fn();
  if (version !== null && Date.now() - started >= SLOW_RESULT_MS) {
    resultCache.set(key, { version, value });
    if (resultCache.size > RESULT_CACHE_MAX) resultCache.delete(resultCache.keys().next().value);
  }
  return value;
}

const resolverStatsCache = { value: null, version: null, pending: null };

/**
 * Decade sub-buckets within a single century bucket, for the Time section's
 * expand-to-drill-down UI (matches frontend/lib/era-buckets.ts's
 * buildDecadeBuckets — same ids/boundaries). Decades are derived from the
 * century NUMBER (not the century bucket's own start/end), which is why
 * "19th century" drills into "1800s"..."1890s" rather than "1801s": century
 * 19 covers 1801-1900 by ordinal convention, but decades use the ordinary
 * 0-indexed convention (1800-1809, ..., 1890-1899). Only real century
 * buckets (ids 'bce-N'/'ce-N') support this — 'ancient' and 'undated' don't.
 */
function buildDecadeBuckets(centuryId, currentYear) {
  const bceMatch = /^bce-(\d+)$/.exec(centuryId);
  const ceMatch = /^ce-(\d+)$/.exec(centuryId);
  if (!bceMatch && !ceMatch) return null;

  const decades = [];
  if (bceMatch) {
    const n = parseInt(bceMatch[1], 10);
    const centuryFloor = -n * 100; // e.g. 5th century BCE -> -500
    for (let d = 0; d < 10; d++) {
      const decadeStart = centuryFloor + d * 10;
      const decadeEnd = decadeStart + 9;
      decades.push({ id: `${centuryId}-d${d}`, label: `${Math.abs(decadeStart)}s BCE`, start: decadeStart, end: decadeEnd });
    }
  } else {
    const n = parseInt(ceMatch[1], 10);
    const centuryFloor = (n - 1) * 100; // e.g. 19th century -> 1800
    const isCurrentCentury = n === Math.ceil(currentYear / 100);
    for (let d = 0; d < 10; d++) {
      const decadeStart = centuryFloor + d * 10;
      const isLastDecadeOfCurrentCentury = isCurrentCentury && d === 9;
      decades.push({
        id: `${centuryId}-d${d}`,
        label: `${decadeStart}s`,
        start: decadeStart,
        end: isLastDecadeOfCurrentCentury ? null : decadeStart + 9,
      });
    }
  }
  return decades;
}

let manualCoordsCache = null;

async function hasManualCoords(db) {
  if (manualCoordsCache !== null) return manualCoordsCache;
  const [hasManualLat, hasManualLon] = await Promise.all([
    db.schema.hasColumn('museum_objects', 'manual_latitude'),
    db.schema.hasColumn('museum_objects', 'manual_longitude')
  ]);
  manualCoordsCache = Boolean(hasManualLat && hasManualLon);
  return manualCoordsCache;
}

// A museum's own name selects that museum alone ("Château-musée", not also "Château-musée de
// Saumur"); only a name no museum has is read as part of one ("Louvre").
const institutionFilter = ` AND (institution_name = :institution OR (institution_name ILIKE :institutionPart
  AND NOT EXISTS (SELECT 1 FROM museum_objects named WHERE named.institution_name = :institution)))`;
// Whether a name is one of the index's countries, among the records or the places they name.
async function isCountry(db, name) {
  const { rows } = await db.raw(`SELECT EXISTS (SELECT 1 FROM museum_objects WHERE country_en::text = :name)
    OR EXISTS (SELECT 1 FROM museum_object_origins WHERE country_en::text = :name) AS found`, { name });
  return !!rows[0]?.found;
}

// Within a country the country's rows are few and quickly read: the museum is checked on them.
// The added '' keeps Postgres from also collecting all of a big museum's rows in the index first.
const institutionFilterInCountry = institutionFilter
  .replace(' AND (institution_name =', " AND (institution_name || '' =")
  .replace('OR (institution_name ILIKE', "OR (institution_name || '' ILIKE");

module.exports = createCoreService('api::museum-object.museum-object', ({ strapi }) => ({
  /**
   * Build parameterized SQL filter clause for a field that supports comma-separated values.
   * Returns { clause: string, bindings: object } for safe use with Knex .raw().
   * @param {string} fieldName - SQL column name (must be a known column, never user input)
   * @param {string} filterValue - Filter value (can be comma-separated)
   * @param {string} bindingPrefix - Unique prefix for named bindings to avoid collisions
   * @returns {{ clause: string, bindings: object }}
   */
  buildMultiValueFilter(fieldName, filterValue, bindingPrefix) {
    if (!filterValue) return { clause: '', bindings: {} };

    const values = filterValue
      .split(',')
      .map(v => v.trim())
      .filter(v => v.length > 0)
      .slice(0, 50); // cap at 50 values to prevent abuse

    if (values.length === 0) return { clause: '', bindings: {} };
    // "Other places" is the records with no country (place-group.js).
    if (fieldName === 'country_en' && values.length === 1 && values[0] === OTHER_PLACES) {
      return { clause: `AND ${NO_COUNTRY} `, bindings: {} };
    }

    const bindings = {};
    if (values.length === 1) {
      const key = `${bindingPrefix}_0`;
      bindings[key] = values[0];
      return { clause: `AND ${fieldName} = :${key} `, bindings };
    }
    const placeholders = values.map((v, i) => {
      const key = `${bindingPrefix}_${i}`;
      bindings[key] = v;
      return `:${key}`;
    });
    return { clause: `AND ${fieldName} IN (${placeholders.join(', ')}) `, bindings };
  },

  /**
   * Filter by origin site, matching the same site name the map shows
   * (place-group.js), case-insensitively. Multiple sites are separated by "|"
   * — site names often contain commas ("Mortuary Temple of Sahure, North Side
   * …, Abusir"), so the comma split above would cut them apart.
   * @param {string} filterValue - one site, or several joined with "|"
   * @param {string} bindingPrefix
   * @param {string} [column] - SQL expression to compare (default: site key on museum_objects)
   */
  buildSiteFilter(filterValue, bindingPrefix, column = PLACE_GROUP_KEY) {
    if (!filterValue) return { clause: '', bindings: {} };
    const values = String(filterValue).split('|').map(v => v.trim()).filter(Boolean).slice(0, 50);
    if (values.length === 0) return { clause: '', bindings: {} };
    const bindings = {};
    const placeholders = values.map((v, i) => {
      const key = `${bindingPrefix}_${i}`;
      bindings[key] = v;
      return SITE_KEY(`:${key}`);
    });
    return { clause: `AND ${column} IN (${placeholders.join(', ')}) `, bindings };
  },

  /**
   * Place filters (site, country, precise place) for a query that counts objects in
   * museum_objects: they select the objects with a matching point
   * (OBJECTS_AT_POINTS), so each object counts once. Empty when no filter is set.
   * @param {...{clause: string, bindings: object}} filters - from buildSiteFilter etc.
   */
  atPoints(...filters) {
    const clauses = filters.map((f) => f.clause).filter(Boolean);
    if (clauses.length === 0) return { clause: '', bindings: {} };
    return {
      clause: `AND ${OBJECTS_AT_POINTS(`published_at IS NOT NULL ${clauses.join(' ')}`)} `,
      bindings: Object.assign({}, ...filters.map((f) => f.bindings)),
    };
  },

  /**
   * Build parameterized SQL clause for the object-date time filter.
   * Two mutually exclusive modes:
   *  - filters.undated: matches only object_date_precision = 'unknown'
   *  - filters.dateStart / filters.dateEnd: interval-OVERLAP test against
   *    object_date_earliest/latest (not containment) — an object whose date
   *    range spans two buckets should show up in both, not be silently
   *    dropped from either. NULL earliest/latest (unknown-precision rows)
   *    never satisfy this comparison, so they're naturally excluded without
   *    an extra check.
   * @param {object} filters - filters.dateStart / filters.dateEnd (integers) / filters.undated (bool)
   * @param {string} bindingPrefix - unique prefix for named bindings
   * @returns {{ clause: string, bindings: object }}
   */
  buildDateRangeFilter(filters, bindingPrefix) {
    if (filters.undated) {
      return { clause: `AND object_date_precision = 'unknown' `, bindings: {} };
    }
    const hasStart = filters.dateStart !== undefined && filters.dateStart !== null;
    const hasEnd = filters.dateEnd !== undefined && filters.dateEnd !== null;
    if (!hasStart && !hasEnd) return { clause: '', bindings: {} };

    const bindings = {};
    let clause = '';
    if (hasEnd) {
      const key = `${bindingPrefix}_end`;
      bindings[key] = filters.dateEnd;
      clause += `AND object_date_earliest <= :${key} `;
    }
    if (hasStart) {
      const key = `${bindingPrefix}_start`;
      bindings[key] = filters.dateStart;
      clause += `AND object_date_latest >= :${key} `;
    }
    return { clause, bindings };
  },

  /**
   * Build parameterized SQL clause for the "Migration" (acquisition-date) filter.
   * Same overlap-test shape as buildDateRangeFilter, but on
   * acquisition_year_earliest/latest, and — critically — it only ever
   * matches rows where acquisition_date_confidence = 'confirmed'. Rows with
   * an 'inferred' (regex-derived, e.g. V&A's accession-number guess) or
   * absent acquisition value must never be filterable into a specific
   * bucket; they always count as "Unknown" here, never a real year.
   * @param {object} filters - filters.acqDateStart / filters.acqDateEnd (integers) / filters.acqUndated (bool)
   * @param {string} bindingPrefix - unique prefix for named bindings
   * @returns {{ clause: string, bindings: object }}
   */
  buildAcquisitionDateRangeFilter(filters, bindingPrefix) {
    if (filters.acqUndated) {
      return { clause: `AND (acquisition_date_confidence IS DISTINCT FROM 'confirmed') `, bindings: {} };
    }
    const hasStart = filters.acqDateStart !== undefined && filters.acqDateStart !== null;
    const hasEnd = filters.acqDateEnd !== undefined && filters.acqDateEnd !== null;
    if (!hasStart && !hasEnd) return { clause: '', bindings: {} };

    const bindings = {};
    let clause = `AND acquisition_date_confidence = 'confirmed' `;
    if (hasEnd) {
      const key = `${bindingPrefix}_end`;
      bindings[key] = filters.acqDateEnd;
      clause += `AND acquisition_year_earliest <= :${key} `;
    }
    if (hasStart) {
      const key = `${bindingPrefix}_start`;
      bindings[key] = filters.acqDateStart;
      clause += `AND acquisition_year_latest >= :${key} `;
    }
    return { clause, bindings };
  },

  /**
   * Get per-bucket object counts for the "Time" and "Migration" left-panel
   * filters, respecting the current institution/city/country selection
   * (same cross-filter behavior as the existing Places/Sites/Collections
   * panel) so the counts shown always reflect what a click would actually
   * select.
   *
   * Fast path: when no institution/city/country filter is active, reads
   * from mv_time_bucket_stats / mv_acquisition_year_stats (bootstrap-created
   * in src/index.js, same pattern as mv_country_institution_stats) instead
   * of scanning museum_objects live — mirrors getCountryStatistics' MV
   * fast-path / live-query fallback split.
   *
   * Migration counts only ever consider acquisition_date_confidence =
   * 'confirmed' rows; everything else (inferred or absent) falls into the
   * migrationBuckets 'undated' bucket — inferred values are never exposed
   * as a selectable year here.
   *
   * @param {object} filters - filters.institution / filters.city / filters.country (comma-separated)
   * @returns {Promise<{ objectDateBuckets: Array, acquisitionBuckets: Array }>}
   */
  getDateBucketCounts(filters = {}) {
    const key = `date-buckets:${JSON.stringify(filters)}`;
    return singleFlight(key, () =>
      cachedUntilDataChanges(strapi.db.connection, key, () => this._dateBucketCounts(filters)));
  },

  async _dateBucketCounts(filters = {}) {
    const db = strapi.db.connection;
    const hasFilters = !!(filters.institution || filters.city || filters.country || filters.precise);
    // The two date filters narrow each other: Time is counted within the picked acquisition
    // years and acquisition years within the picked period, never within its own pick.
    // The views hold no such cross counts, so these are counted live.
    const periodFilter = this.buildDateRangeFilter(filters, 'db_period');
    const acquiredFilter = this.buildAcquisitionDateRangeFilter(filters, 'db_acquired');
    const dated = !!(periodFilter.clause || acquiredFilter.clause);

    let timeRow, acqUndatedCount, acqYearRows;

    const mvReady = !hasFilters && !dated && !imageUses(filters)
      && await this._materializedViewExists(db, 'mv_time_bucket_stats')
      && await this._materializedViewExists(db, 'mv_acquisition_year_stats');
    // Institution and/or country filters (no city): sums over the views' rows per
    // institution and country (src/map-views.js), the same counts as the live query.
    // An object that names places in two countries has a row under each: the rows
    // add up for one country, and without a country filter only the is_primary rows
    // are summed. Several countries are counted live, where it counts once.
    const groupInstitution = this.buildMultiValueFilter('institution_name', filters.institution, 'grp_inst');
    const groupCountry = this.buildMultiValueFilter('country_en', filters.country, 'grp_country');
    const countryCount = Object.keys(groupCountry.bindings).length;
    const groupedReady = (hasFilters || imageUses(filters)) && !dated && !filters.city && !filters.precise && countryCount <= 1
      && await this._materializedViewExists(db, 'mv_time_bucket_by_group')
      && await this._materializedViewExists(db, 'mv_acquisition_year_by_group')
      && await this._materializedViewExists(db, 'mv_date_span_by_group');
    const groupWhere = `WHERE TRUE ${groupInstitution.clause} ${groupCountry.clause} ${countryCount === 0 ? 'AND is_primary' : ''} `;
    const groupImages = groupImageFilter(filters);
    const groupBindings = { ...groupInstitution.bindings, ...groupCountry.bindings };

    if (mvReady) {
      // ── Fast path: pre-aggregated materialized views (unfiltered case only) ──
      const timeResult = await db.raw('SELECT * FROM mv_time_bucket_stats LIMIT 1');
      timeRow = this.getRows(timeResult)[0] || {};

      const acqResult = await db.raw('SELECT year, count FROM mv_acquisition_year_stats');
      const acqRows = this.getRows(acqResult);
      acqUndatedCount = parseInt(acqRows.find((r) => r.year === null)?.count, 10) || 0;
      acqYearRows = acqRows
        .filter((r) => r.year !== null)
        .sort((a, b) => a.year - b.year);
    } else if (groupedReady) {
      const timeCols = ['time_undated', 'time_exact_total', ...ERA_BUCKETS.map((b) => `time_${b.id.replace(/-/g, '_')}`)];
      const timeResult = await db.raw(
        `SELECT ${timeCols.map((c) => `COALESCE(SUM(${c}), 0)::bigint AS ${c}`).join(', ')}
         FROM mv_time_bucket_by_group ${groupWhere} ${groupImages}`,
        groupBindings
      );
      timeRow = this.getRows(timeResult)[0] || {};
      const [acqUndatedResult, acqYearsResult] = await Promise.all([
        db.raw(`SELECT COALESCE(SUM(count), 0)::integer AS count FROM mv_acquisition_year_by_group ${groupWhere} ${groupImages} AND NOT confirmed`, groupBindings),
        db.raw(`SELECT year, SUM(count)::integer AS count FROM mv_acquisition_year_by_group ${groupWhere} ${groupImages} AND confirmed
                GROUP BY year ORDER BY year`, groupBindings),
      ]);
      acqUndatedCount = parseInt(this.getRows(acqUndatedResult)[0]?.count, 10) || 0;
      acqYearRows = this.getRows(acqYearsResult);
    } else {
      // ── Fallback: live aggregate query (city filter, or MVs not yet
      // created) — Time uses overlap-FILTER per bucket since object_date
      // ranges can be wide and span multiple centuries. ──
      const institutionFilter = this.buildMultiValueFilter('institution_name', filters.institution, 'db_inst');
      const cityFilter = this.buildSiteFilter(filters.city, 'db_city');
      const countryFilter = this.buildMultiValueFilter('country_en', filters.country, 'db_country');
      // A precise place inside the site ("Kabirion" in Thiva), as getObjectsByCountry filters it.
      const preciseFilter = precisePlaceFilter(filters.country, filters.city, filters.precise);
      const places = this.atPoints(cityFilter, countryFilter, preciseFilter);

      const timeSelects = [
        `COUNT(*) FILTER (WHERE object_date_precision = 'unknown') AS time_undated`,
        `COUNT(*) FILTER (WHERE object_date_precision = 'exact') AS time_exact_total`,
      ];
      for (const bucket of ERA_BUCKETS) {
        const overlapConds = [];
        if (bucket.end !== null) overlapConds.push(`object_date_earliest <= ${bucket.end}`);
        if (bucket.start !== null) overlapConds.push(`object_date_latest >= ${bucket.start}`);
        timeSelects.push(`COUNT(*) FILTER (WHERE ${overlapConds.join(' AND ')}) AS time_${bucket.id.replace(/-/g, '_')}`);
      }

      const timeQuery = `
        SELECT ${timeSelects.join(',\n        ')}
        FROM museum_objects
        WHERE published_at IS NOT NULL
          ${institutionFilter.clause}
          ${places.clause}
          ${acquiredFilter.clause}
          ${imageFilter(filters)}
      `;
      const timeResult = await db.raw(timeQuery, {
        ...institutionFilter.bindings,
        ...places.bindings,
        ...acquiredFilter.bindings,
      });
      timeRow = this.getRows(timeResult)[0] || {};

      // ── Migration: flat per-year list, not buckets. Every confirmed
      // acquisition record is a single exact year (start === end, never a
      // range — confirmed by inspection: 100% of confirmed rows are
      // precision='exact'), so a plain GROUP BY is both correct and simpler
      // than the overlap-FILTER approach Time needs. ──
      const acqInstitutionFilter = this.buildMultiValueFilter('institution_name', filters.institution, 'acqy_inst');
      const acqCityFilter = this.buildSiteFilter(filters.city, 'acqy_city');
      const acqCountryFilter = this.buildMultiValueFilter('country_en', filters.country, 'acqy_country');
      const acqPlaces = this.atPoints(acqCityFilter, acqCountryFilter, preciseFilter);

      const acqUndatedQuery = `
        SELECT COUNT(*)::integer AS count
        FROM museum_objects
        WHERE published_at IS NOT NULL
          AND acquisition_date_confidence IS DISTINCT FROM 'confirmed'
          ${acqInstitutionFilter.clause}
          ${acqPlaces.clause}
          ${periodFilter.clause}
          ${imageFilter(filters)}
      `;
      const acqYearsQuery = `
        SELECT acquisition_year_earliest AS year, COUNT(*)::integer AS count
        FROM museum_objects
        WHERE published_at IS NOT NULL
          AND acquisition_date_confidence = 'confirmed'
          ${acqInstitutionFilter.clause}
          ${acqPlaces.clause}
          ${periodFilter.clause}
          ${imageFilter(filters)}
        GROUP BY acquisition_year_earliest
        ORDER BY acquisition_year_earliest
      `;
      const acqBindings = {
        ...acqInstitutionFilter.bindings,
        ...acqPlaces.bindings,
        ...periodFilter.bindings,
      };
      const [acqUndatedResult, acqYearsResult] = await Promise.all([
        db.raw(acqUndatedQuery, acqBindings),
        db.raw(acqYearsQuery, acqBindings),
      ]);
      acqUndatedCount = parseInt(this.getRows(acqUndatedResult)[0]?.count, 10) || 0;
      acqYearRows = this.getRows(acqYearsResult);
    }

    const objectDateBuckets = [
      { id: 'undated', label: 'Unknown', count: parseInt(timeRow.time_undated, 10) || 0 },
      ...ERA_BUCKETS.map((b) => ({
        id: b.id,
        label: b.label,
        count: parseInt(timeRow[`time_${b.id.replace(/-/g, '_')}`], 10) || 0,
      })),
    ];

    const acquisitionBuckets = [
      { id: 'undated', label: 'Unknown', count: acqUndatedCount },
      ...acqYearRows.map((r) => ({
        id: `year-${r.year}`,
        label: String(r.year),
        count: parseInt(r.count, 10) || 0,
      })),
    ];
    const acquisitionExactCount = acqYearRows.reduce((sum, r) => sum + (parseInt(r.count, 10) || 0), 0);

    // ── Contiguous-bucket collapsing support: group objects by their exact
    // (earliest, latest) span so the frontend can tell when a run of century
    // buckets all trace back to the very same object(s) — see
    // lib/era-buckets.ts's collapseContiguousBuckets. One extra aggregate
    // query (same filter cost as the queries above), not one per bucket:
    // a bucket's count is always the sum of every span overlapping it, so a
    // span whose count equals a bucket's whole count is provably its only
    // contributor — no per-bucket object-id fetch needed.
    const spanInstitutionFilter = this.buildMultiValueFilter('institution_name', filters.institution, 'span_inst');
    const spanCityFilter = this.buildSiteFilter(filters.city, 'span_city');
    const spanCountryFilter = this.buildMultiValueFilter('country_en', filters.country, 'span_country');
    const spanPlaces = this.atPoints(spanCityFilter, spanCountryFilter);
    const usePlaces = this.atPoints(spanCityFilter, spanCountryFilter, precisePlaceFilter(filters.country, filters.city, filters.precise));
    const spansQuery = `
      SELECT object_date_earliest AS earliest, object_date_latest AS latest, COUNT(*)::integer AS count
      FROM museum_objects
      WHERE published_at IS NOT NULL
        AND object_date_earliest IS NOT NULL AND object_date_latest IS NOT NULL
        ${spanInstitutionFilter.clause}
        ${spanPlaces.clause}
        ${acquiredFilter.clause}
        ${imageFilter(filters)}
      GROUP BY object_date_earliest, object_date_latest
    `;
    const spansResult = !hasFilters && !dated && !imageUses(filters) && await this._materializedViewExists(db, 'mv_date_span_stats')
      ? await db.raw('SELECT earliest, latest, count FROM mv_date_span_stats')
      : groupedReady
      ? await db.raw(`SELECT earliest, latest, SUM(count)::integer AS count FROM mv_date_span_by_group ${groupWhere} ${groupImages}
                      GROUP BY earliest, latest`, groupBindings)
      : await db.raw(spansQuery, {
        ...spanInstitutionFilter.bindings,
        ...spanPlaces.bindings,
        ...acquiredFilter.bindings,
      });
    const objectDateSpans = this.getRows(spansResult).map((r) => ({
      earliest: parseInt(r.earliest, 10),
      latest: parseInt(r.latest, 10),
      count: parseInt(r.count, 10) || 0,
    }));

    // What the pictures may be used for, whatever uses are picked (as Time counts every period).
    const useGroups = !dated && !filters.city && !filters.precise && countryCount <= 1
      && await this._materializedViewExists(db, 'mv_acquisition_year_by_group');
    const usesResult = useGroups
      ? await db.raw(`SELECT image_use, SUM(count)::integer AS count FROM mv_acquisition_year_by_group ${groupWhere} GROUP BY image_use`, groupBindings)
      : await db.raw(`
        SELECT ${IMAGE_USE} AS image_use, COUNT(*)::integer AS count
        FROM museum_objects
        WHERE published_at IS NOT NULL
          ${spanInstitutionFilter.clause}
          ${usePlaces.clause}
          ${periodFilter.clause}
          ${acquiredFilter.clause}
        GROUP BY 1`, {
        ...spanInstitutionFilter.bindings,
        ...usePlaces.bindings,
        ...periodFilter.bindings,
        ...acquiredFilter.bindings,
      });
    const useCounts = new Map(this.getRows(usesResult).map((r) => [r.image_use, parseInt(r.count, 10) || 0]));

    return {
      imageUses: IMAGE_USES.map((id) => ({ id, count: useCounts.get(id) || 0 })),
      objectDateBuckets,
      acquisitionBuckets,
      objectDateExactCount: parseInt(timeRow.time_exact_total, 10) || 0,
      acquisitionExactCount,
      objectDateSpans,
    };
  },

  /**
   * Decade-level counts within a single Time century bucket (the Time
   * section's expand-to-drill-down). Same overlap-FILTER approach as the
   * century list, just scoped to 10 decades instead of ~26 centuries.
   * @param {string} centuryId - one of ERA_BUCKETS' century ids (e.g. 'ce-19')
   */
  async getDecadeBucketCounts(centuryId, filters = {}) {
    const decades = buildDecadeBuckets(centuryId, new Date().getFullYear());
    if (!decades) return { decadeBuckets: [] };

    const db = strapi.db.connection;
    const institutionFilter = this.buildMultiValueFilter('institution_name', filters.institution, 'dec_inst');
    const cityFilter = this.buildSiteFilter(filters.city, 'dec_city');
    const countryFilter = this.buildMultiValueFilter('country_en', filters.country, 'dec_country');
    const places = this.atPoints(cityFilter, countryFilter);

    const selects = decades.map((bucket) => {
      const overlapConds = [];
      if (bucket.end !== null) overlapConds.push(`object_date_earliest <= ${bucket.end}`);
      if (bucket.start !== null) overlapConds.push(`object_date_latest >= ${bucket.start}`);
      return `COUNT(*) FILTER (WHERE ${overlapConds.join(' AND ')}) AS dec_${bucket.id.replace(/-/g, '_')}`;
    });

    const query = `
      SELECT ${selects.join(',\n        ')}
      FROM museum_objects
      WHERE published_at IS NOT NULL
        ${institutionFilter.clause}
        ${places.clause}
        ${imageFilter(filters)}
    `;
    const result = await db.raw(query, {
      ...institutionFilter.bindings,
      ...places.bindings,
    });
    const row = this.getRows(result)[0] || {};

    const decadeBuckets = decades.map((b) => ({
      id: b.id,
      label: b.label,
      start: b.start,
      end: b.end,
      count: parseInt(row[`dec_${b.id.replace(/-/g, '_')}`], 10) || 0,
    }));

    return { decadeBuckets };
  },

  /**
   * Get geospatial data based on zoom level, bounding box, and optional filters
   * @param {number} zoom - Map zoom level
   * @param {object} bbox - Bounding box {minLon, minLat, maxLon, maxLat}
   * @param {object} filters - Optional filters {institution: string (comma-sep), city: string (comma-sep), country: string (comma-sep), q: the words typed in Search}
   * @returns {Promise<object>} - Geospatial data with appropriate aggregation
   */
  getGeospatialData(zoom, bbox, filters = {}) {
    // A search is counted live: every visitor who opens its map shares one result.
    if (!filters.q) return this._geospatialData(zoom, bbox, filters);
    const key = `geospatial:${JSON.stringify([zoom, bbox, filters])}`;
    return singleFlight(key, () =>
      cachedUntilDataChanges(strapi.db.connection, key, () => this._geospatialData(zoom, bbox, filters)));
  },

  async _geospatialData(zoom, bbox, filters) {
    const db = strapi.db.connection;

    // Zoom < 4: Return country-level statistics (pre-aggregated)
    if (zoom < 4) {
      return await this.getCountryStatistics(db, filters);
    }

    // "Other places": its named places, most without a point (getOtherPlaces).
    if (filters.country === OTHER_PLACES && zoom >= 4) {
      return await this.getOtherPlaces(db, filters);
    }

    // Zoom 4-7: Return clustered data (city level)
    if (zoom >= 4 && zoom < 7) {
      return await this.getClusteredData(db, zoom, bbox, filters);
    }

    // Zoom 7+: Return individual objects within bbox
    return await this.getIndividualObjects(db, bbox, filters);
  },

  /**
   * Extract rows from raw query result (handles different Knex driver formats)
   */
  getRows(result) {
    // PostgreSQL driver returns { rows: [...] }
    if (result && result.rows) {
      return result.rows;
    }
    // Some drivers return the array directly
    if (Array.isArray(result)) {
      return result;
    }
    // Knex sometimes wraps in [0] for some drivers
    if (result && result[0] && Array.isArray(result[0])) {
      return result[0];
    }
    // Fallback
    return [];
  },

  /**
   * Get country-level statistics (zoom < 4)
   * Returns ONE arc per country → institution pair
   * Uses materialized view for instant response (<10ms vs 15s+)
   */
  async getCountryStatistics(db, filters = {}) {
    try {
      // Build filter clauses (now supporting multi-select via comma-separated values)
      const instFilter = this.buildMultiValueFilter('institution_name', filters.institution, 'cs_inst');
      const countryFilter = this.buildMultiValueFilter('origin_country', filters.country, 'cs_country');
      const dateFilter = this.buildDateRangeFilter(filters, 'cs_date');
      const acqDateFilter = this.buildAcquisitionDateRangeFilter(filters, 'cs_acq');
      const search = searchFilter(filters);

      // Check if materialized view exists — fall back to raw query if not
      const mvExists = await this._materializedViewExists(db, 'mv_country_institution_stats');

      // The materialized view has no date columns and no names, so any active Time or
      // Migration filter or search forces the live fallback query below (same reason
      // `filters.city` does).
      if (mvExists && !filters.city && !dateFilter.clause && !acqDateFilter.clause && !search.clause) {
        // ── Fast path: pre-aggregated materialized view ──
        const viewCount = viewCounts(filters);
        const query = `
          SELECT origin_country, origin_lat, origin_lon, institution_name, inst_lat, inst_lon, sample_img_url,
            ${viewCount.all} AS object_count, ${viewCount.primary} AS primary_count
          FROM mv_country_institution_stats
          WHERE 1=1
            ${instFilter.clause}
            ${countryFilter.clause}
            ${viewCount.clause}
          ORDER BY ${viewCount.all} DESC;
        `;
        const result = await db.raw(query, { ...instFilter.bindings, ...countryFilter.bindings });
        const rows = this.getRows(result);

        return {
          type: 'statistics',
          data: rows.map(row => ({
            place_name: row.origin_country,
            latitude: parseFloat(row.origin_lat) || 0,
            longitude: parseFloat(row.origin_lon) || 0,
            institution_name: row.institution_name,
            institution_place: row.institution_name,
            institution_latitude: parseFloat(row.inst_lat) || 0,
            institution_longitude: parseFloat(row.inst_lon) || 0,
            object_count: parseInt(row.object_count) || 0,
            primary_count: parseInt(row.primary_count) || 0,
            sample_img_url: row.sample_img_url || null,
            type: 'arc',
            cluster_id: `arc_country_${row.origin_country}_${row.institution_name}`
          }))
        };
      }

      // ── Fallback: raw query (runs if MV not yet created) ──
      const hasManual = await hasManualCoords(db);
      const latExpr = hasManual ? 'COALESCE(manual_latitude, latitude)' : 'latitude';
      const lonExpr = hasManual ? 'COALESCE(manual_longitude, longitude)' : 'longitude';
      const latFilter = hasManual ? '(manual_latitude IS NOT NULL OR latitude IS NOT NULL)' : 'latitude IS NOT NULL';
      const lonFilter = hasManual ? '(manual_longitude IS NOT NULL OR longitude IS NOT NULL)' : 'longitude IS NOT NULL';

      const fallbackInstitutionFilter = this.buildMultiValueFilter('institution_name', filters.institution, 'fb_inst');
      const fallbackCityFilter = this.buildSiteFilter(filters.city, 'fb_city');
      const fallbackCountryFilter = this.buildMultiValueFilter('country_en', filters.country, 'fb_country');
      const fallbackDateFilter = this.buildDateRangeFilter(filters, 'fb_date');
      const fallbackAcqDateFilter = this.buildAcquisitionDateRangeFilter(filters, 'fb_acq');

      const query = `
        WITH country_groups AS (
          SELECT
            COALESCE(NULLIF(country_en, ''), 'Unknown') as origin_country,
            AVG(${latExpr}) as origin_lat,
            AVG(${lonExpr}) as origin_lon,
            institution_name,
            AVG(institution_latitude) as inst_lat,
            AVG(institution_longitude) as inst_lon,
            COUNT(*)::integer as object_count,
            COUNT(*) FILTER (WHERE is_primary)::integer as primary_count,
            MIN(img_url) as sample_img_url
          FROM museum_object_points
          -- an object with two named places in one country is one object there
          WHERE published_at IS NOT NULL AND first_in_country
            AND ${latFilter}
            AND ${lonFilter}
            AND institution_latitude IS NOT NULL
            AND institution_longitude IS NOT NULL
            AND country_en IS NOT NULL
            AND country_en != ''
            AND institution_name IS NOT NULL
            ${fallbackInstitutionFilter.clause}
            ${fallbackCityFilter.clause}
            ${fallbackCountryFilter.clause}
            ${fallbackDateFilter.clause}
            ${fallbackAcqDateFilter.clause}
            ${imageFilter(filters)}
            ${search.clause}
          GROUP BY
            COALESCE(NULLIF(country_en, ''), 'Unknown'),
            institution_name
          HAVING COUNT(*) >= 1
        )
        -- The arcs start at the country's point in the view (its centre point), not at
        -- the average of the filtered records.
        SELECT g.origin_country,
          ${mvExists ? 'COALESCE(mv.origin_lat, g.origin_lat)' : 'g.origin_lat'} AS origin_lat,
          ${mvExists ? 'COALESCE(mv.origin_lon, g.origin_lon)' : 'g.origin_lon'} AS origin_lon,
          g.institution_name, g.inst_lat, g.inst_lon, g.object_count, g.primary_count, g.sample_img_url
        FROM country_groups g
        ${mvExists ? 'LEFT JOIN mv_country_institution_stats mv ON mv.origin_country = g.origin_country AND mv.institution_name = g.institution_name' : ''}
        ORDER BY g.object_count DESC;
      `;

      const result = await db.raw(query, {
        ...fallbackInstitutionFilter.bindings,
        ...fallbackCityFilter.bindings,
        ...fallbackCountryFilter.bindings,
        ...fallbackDateFilter.bindings,
        ...fallbackAcqDateFilter.bindings,
        ...search.bindings,
      });
      const rows = this.getRows(result);

      return {
        type: 'statistics',
        data: rows.map(row => ({
          place_name: row.origin_country,
          latitude: parseFloat(row.origin_lat) || 0,
          longitude: parseFloat(row.origin_lon) || 0,
          institution_name: row.institution_name,
          institution_place: row.institution_name,
          institution_latitude: parseFloat(row.inst_lat) || 0,
          institution_longitude: parseFloat(row.inst_lon) || 0,
          object_count: parseInt(row.object_count) || 0,
          primary_count: parseInt(row.primary_count) || 0,
          sample_img_url: row.sample_img_url || null,
          type: 'arc',
          cluster_id: `arc_country_${row.origin_country}_${row.institution_name}`
        }))
      };
    } catch (error) {
      strapi.log.error('Error in getCountryStatistics:', error);
      throw error;
    }
  },

  /**
   * Get city-level clustered data (zoom 4-7)
   * Returns ONE arc per city → institution pair
   * Uses materialized view when available for instant response.
   */
  /**
   * "Other places" as sites: one row per named place and collection among the records
   * with no country, in the shape getClusteredData gives a country's sites. Most have no
   * point; latitude/longitude are null then (never invented), and the map leaves them out.
   */
  async getOtherPlaces(db, filters = {}) {
    const institutionFilter = this.buildMultiValueFilter('institution_name', filters.institution, 'op_inst');
    const dateFilter = this.buildDateRangeFilter(filters, 'op_date');
    const acqDateFilter = this.buildAcquisitionDateRangeFilter(filters, 'op_acq');
    const search = searchFilter(filters);
    const result = await db.raw(`
      SELECT mode() WITHIN GROUP (ORDER BY ${PLACE_DISPLAY_EXPR}) AS place_name, institution_name,
             COUNT(DISTINCT CASE WHEN NULLIF(inventory_number, '') IS NOT NULL THEN inventory_number ELSE id::text END)::integer AS object_count,
             AVG(COALESCE(manual_latitude, latitude)) AS lat, AVG(COALESCE(manual_longitude, longitude)) AS lon,
             AVG(institution_latitude) AS ilat, AVG(institution_longitude) AS ilon,
             (array_agg(img_url ORDER BY id) FILTER (WHERE NULLIF(BTRIM(img_url), '') IS NOT NULL))[1] AS sample_img_url
      FROM museum_object_points
      WHERE published_at IS NOT NULL AND ${OTHER_PLACES_WHERE}
        ${institutionFilter.clause} ${dateFilter.clause} ${acqDateFilter.clause} ${imageFilter(filters)} ${search.clause}
      GROUP BY ${PLACE_GROUP_KEY}, institution_name
      ORDER BY object_count DESC
      LIMIT 5000`, { ...institutionFilter.bindings, ...dateFilter.bindings, ...acqDateFilter.bindings, ...search.bindings });
    return {
      type: 'clusters',
      data: this.getRows(result).map((row) => ({
        place_name: row.place_name,
        place_variants: [],
        historical_names: [],
        country: null,
        latitude: row.lat == null ? null : parseFloat(row.lat),
        longitude: row.lon == null ? null : parseFloat(row.lon),
        institution_name: row.institution_name,
        institution_place: row.institution_name,
        institution_latitude: row.ilat == null ? null : parseFloat(row.ilat),
        institution_longitude: row.ilon == null ? null : parseFloat(row.ilon),
        object_count: parseInt(row.object_count) || 0,
        primary_count: parseInt(row.object_count) || 0,
        sample_img_url: row.sample_img_url || null,
        type: 'arc',
        cluster_id: `arc_other_${row.place_name}_${row.institution_name}`,
      })),
    };
  },

  /**
   * Named sites of a country whose records have no point, one row per site and collection in
   * the shape of mv_city_institution_stats. The coordinates stay null (never invented): the
   * lists show these sites and the map leaves them out.
   */
  async getSitesWithoutPoint(db, filters = {}) {
    const hasManual = await hasManualCoords(db);
    const at = (c) => (hasManual ? `COALESCE(manual_${c}, ${c})` : c);
    const institutionFilter = this.buildMultiValueFilter('institution_name', filters.institution, 'np_inst');
    const cityFilter = this.buildSiteFilter(filters.city, 'np_city');
    const countryFilter = this.buildMultiValueFilter('country_en', filters.country, 'np_country');
    const dateFilter = this.buildDateRangeFilter(filters, 'np_date');
    const acqDateFilter = this.buildAcquisitionDateRangeFilter(filters, 'np_acq');
    const search = searchFilter(filters);
    const result = await db.raw(`
      SELECT mode() WITHIN GROUP (ORDER BY ${PLACE_DISPLAY_EXPR}) AS origin_city,
             ${PLACE_VARIANTS_AGG} AS place_variants, ${HISTORICAL_NAMES_AGG} AS historical_names,
             country_en, NULL AS origin_lat, NULL AS origin_lon, institution_name,
             AVG(institution_latitude) AS inst_lat, AVG(institution_longitude) AS inst_lon,
             COUNT(*)::integer AS object_count, COUNT(*) FILTER (WHERE is_primary)::integer AS primary_count,
             MIN(img_url) AS sample_img_url
      FROM museum_object_points
      WHERE published_at IS NOT NULL AND NULLIF(country_en::text, '') IS NOT NULL
        AND NULLIF(BTRIM(COALESCE(place_name_normalized, city_en)), '') IS NOT NULL
        AND (${at('latitude')} IS NULL OR ${at('longitude')} IS NULL)
        ${institutionFilter.clause} ${cityFilter.clause} ${countryFilter.clause} ${dateFilter.clause} ${acqDateFilter.clause} ${imageFilter(filters)} ${search.clause}
      GROUP BY ${PLACE_GROUP_KEY}, country_en, institution_name
      ORDER BY object_count DESC
      LIMIT 5000`, {
      ...institutionFilter.bindings, ...cityFilter.bindings, ...countryFilter.bindings,
      ...dateFilter.bindings, ...acqDateFilter.bindings, ...search.bindings,
    });
    return this.getRows(result);
  },

  async getClusteredData(db, zoom, bbox, filters = {}) {
    try {
      // Default bbox if not provided (global view). 0 is a valid edge (equator,
      // prime meridian), so only missing/non-numeric values fall back.
      const coord = (value, fallback) => {
        const n = value === null || value === undefined || value === '' ? NaN : Number(value);
        return Number.isFinite(n) ? n : fallback;
      };
      const minLat = coord(bbox?.minLat, -90);
      const maxLat = coord(bbox?.maxLat, 90);
      const minLon = coord(bbox?.minLon, -180);
      const maxLon = coord(bbox?.maxLon, 180);

      // A country's own list (no bbox) is complete: its sites without a point are in it too.
      const wholeCountry = !!filters.country && ['minLat', 'maxLat', 'minLon', 'maxLon'].every((k) => coord(bbox?.[k], null) === null);
      const limit = wholeCountry ? 10000 : 1000;

      // Build filter clauses
      const institutionFilter = this.buildMultiValueFilter('institution_name', filters.institution, 'cl_inst');
      const cityFilter = this.buildSiteFilter(filters.city, 'cl_city', SITE_KEY('origin_city'));
      const countryFilter = this.buildMultiValueFilter('country_en', filters.country, 'cl_country');
      const dateFilter = this.buildDateRangeFilter(filters, 'cl_date');
      const acqDateFilter = this.buildAcquisitionDateRangeFilter(filters, 'cl_acq');
      const search = searchFilter(filters);

      strapi.log.info(`getClusteredData: zoom=${zoom}, bbox=[${minLat},${maxLat},${minLon},${maxLon}]`);

      const mvExists = await this._materializedViewExists(db, 'mv_city_institution_stats');

      let rows;

      // The materialized view has no date columns and no names, so any active Time or
      // Migration filter or search forces the live fallback query below.
      if (mvExists && !dateFilter.clause && !acqDateFilter.clause && !search.clause) {
        // ── Fast path: materialized view with bbox filter on pre-computed coords ──
        const viewCount = viewCounts(filters);
        const query = `
          SELECT
            origin_city, place_variants, historical_names, country_en, origin_lat, origin_lon,
            institution_name, inst_lat, inst_lon,
            ${viewCount.all} AS object_count, ${viewCount.primary} AS primary_count, sample_img_url
          FROM mv_city_institution_stats
          WHERE origin_lat BETWEEN :minLat AND :maxLat
            AND origin_lon BETWEEN :minLon AND :maxLon
            ${institutionFilter.clause}
            ${cityFilter.clause}
            ${countryFilter.clause}
            ${viewCount.clause}
          ORDER BY ${viewCount.all} DESC
          LIMIT ${limit};
        `;
        const result = await db.raw(query, {
          minLat, maxLat, minLon, maxLon,
          ...institutionFilter.bindings,
          ...cityFilter.bindings,
          ...countryFilter.bindings,
        });
        rows = this.getRows(result);
      } else {
        // ── Fallback: raw query when MV not yet created ──
        const hasManual = await hasManualCoords(db);
        const latExpr = hasManual ? 'COALESCE(manual_latitude, latitude)' : 'latitude';
        const lonExpr = hasManual ? 'COALESCE(manual_longitude, longitude)' : 'longitude';
        const latFilter = hasManual ? '(manual_latitude IS NOT NULL OR latitude IS NOT NULL)' : 'latitude IS NOT NULL';
        const lonFilter = hasManual ? '(manual_longitude IS NOT NULL OR longitude IS NOT NULL)' : 'longitude IS NOT NULL';

        const fbInstitutionFilter = this.buildMultiValueFilter('institution_name', filters.institution, 'cfb_inst');
        const fbCityFilter = this.buildSiteFilter(filters.city, 'cfb_city');
        const fbCountryFilter = this.buildMultiValueFilter('country_en', filters.country, 'cfb_country');
        const fbDateFilter = this.buildDateRangeFilter(filters, 'cfb_date');
        const fbAcqDateFilter = this.buildAcquisitionDateRangeFilter(filters, 'cfb_acq');

        const query = `
          WITH bbox_filter AS (
            SELECT
              is_primary,
              ${latExpr} as latitude,
              ${lonExpr} as longitude,
              city_en,
              place_name_normalized,
              historical_name,
              precise_place,
              country_en,
              institution_name,
              institution_latitude,
              institution_longitude,
              img_url
            FROM museum_object_points
            WHERE published_at IS NOT NULL
              AND ${latFilter}
              AND ${lonFilter}
              AND institution_latitude IS NOT NULL
              AND institution_longitude IS NOT NULL
              AND ${latExpr} BETWEEN :minLat AND :maxLat
              AND ${lonExpr} BETWEEN :minLon AND :maxLon
              ${fbInstitutionFilter.clause}
              ${fbCityFilter.clause}
              ${fbCountryFilter.clause}
              ${fbDateFilter.clause}
              ${fbAcqDateFilter.clause}
              ${imageFilter(filters)}
              ${search.clause}
          ),
          city_aggregations AS (
            SELECT
              mode() WITHIN GROUP (ORDER BY ${PLACE_DISPLAY_EXPR}) as origin_city,
              ${PLACE_VARIANTS_AGG} as place_variants,
              ${HISTORICAL_NAMES_AGG} as historical_names,
              country_en,
              AVG(latitude) as origin_lat,
              AVG(longitude) as origin_lon,
              institution_name,
              AVG(institution_latitude) as inst_lat,
              AVG(institution_longitude) as inst_lon,
              COUNT(*)::integer as object_count,
              COUNT(*) FILTER (WHERE is_primary)::integer as primary_count,
              MIN(img_url) as sample_img_url
            FROM bbox_filter
            GROUP BY
              ${PLACE_GROUP_KEY},
              country_en,
              institution_name
          )
          SELECT * FROM city_aggregations
          ORDER BY object_count DESC
          LIMIT ${limit};
        `;
        const result = await db.raw(query, {
          minLat, maxLat, minLon, maxLon,
          ...fbInstitutionFilter.bindings,
          ...fbCityFilter.bindings,
          ...fbCountryFilter.bindings,
          ...fbDateFilter.bindings,
          ...fbAcqDateFilter.bindings,
          ...search.bindings,
        });
        rows = this.getRows(result);
      }
      if (wholeCountry) rows = rows.concat(await this.getSitesWithoutPoint(db, filters));

      return {
        type: 'clusters',
        data: rows.map(row => ({
          place_name: row.origin_city,
          // Raw city_en spellings grouped into this place (see place-group.js).
          place_variants: Array.isArray(row.place_variants) ? row.place_variants : [],
          historical_names: Array.isArray(row.historical_names) ? row.historical_names : [],
          country: row.country_en || null,
          latitude: row.origin_lat === null ? null : parseFloat(row.origin_lat) || 0,
          longitude: row.origin_lon === null ? null : parseFloat(row.origin_lon) || 0,
          institution_name: row.institution_name,
          institution_place: row.institution_name,
          institution_latitude: parseFloat(row.inst_lat) || 0,
          institution_longitude: parseFloat(row.inst_lon) || 0,
          object_count: parseInt(row.object_count) || 0,
          // Of these, the objects this is the first-named place of: totals spanning
          // places add these up, so an object named at two places counts once.
          primary_count: parseInt(row.primary_count) || 0,
          sample_img_url: row.sample_img_url || null,
          type: 'arc',
          cluster_id: `arc_city_${row.origin_city}_${row.institution_name}`
        }))
      };
    } catch (error) {
      strapi.log.error('Error in getClusteredData:', error);
      throw error;
    }
  },

  /**
   * Get individual objects (zoom 7+)
   */
  async getIndividualObjects(db, bbox, filters = {}) {
    try {
      const hasManual = await hasManualCoords(db);
      const latExpr = hasManual ? 'COALESCE(manual_latitude, latitude)' : 'latitude';
      const lonExpr = hasManual ? 'COALESCE(manual_longitude, longitude)' : 'longitude';
      const latFilter = hasManual ? '(manual_latitude IS NOT NULL OR latitude IS NOT NULL)' : 'latitude IS NOT NULL';
      const lonFilter = hasManual ? '(manual_longitude IS NOT NULL OR longitude IS NOT NULL)' : 'longitude IS NOT NULL';
      const manualSelect = hasManual
        ? 'manual_latitude, manual_longitude'
        : 'NULL::float as manual_latitude, NULL::float as manual_longitude';
      if (!bbox) {
        throw new Error('Bounding box is required for individual object queries at zoom level 10+');
      }

      const minLat = Number(bbox.minLat);
      const maxLat = Number(bbox.maxLat);
      const minLon = Number(bbox.minLon);
      const maxLon = Number(bbox.maxLon);

      // Validate bbox coordinates
      if (isNaN(minLat) || isNaN(maxLat) || isNaN(minLon) || isNaN(maxLon)) {
        throw new Error(`Invalid bbox coordinates: minLat=${minLat}, maxLat=${maxLat}, minLon=${minLon}, maxLon=${maxLon}`);
      }

      // Build filter clauses (now supporting multi-select via comma-separated values)
      const institutionFilter = this.buildMultiValueFilter('institution_name', filters.institution, 'io_inst');
      const cityFilter = this.buildSiteFilter(filters.city, 'io_city');
      const countryFilter = this.buildMultiValueFilter('country_en', filters.country, 'io_country');
      const dateFilter = this.buildDateRangeFilter(filters, 'io_date');
      const acqDateFilter = this.buildAcquisitionDateRangeFilter(filters, 'io_acq');
      const search = searchFilter(filters);

      strapi.log.info(`getIndividualObjects: bbox=[${minLat},${maxLat},${minLon},${maxLon}], institution=${filters.institution || 'all'}, city=${filters.city || 'all'}, country=${filters.country || 'all'}`);

      // SAFETY GATE: Use Named Bindings to ensure query always sees 4 bindings
      // Deduplicate by inventory_number+institution so duplicate DB rows show only once,
      // at each of the object's points: a record that names Egypt or Syria has one
      // here at each, with that place's label, so its arc leads to that site.
      // The link lookups run outside the LIMIT, for the returned rows only: inside
      // it the planner evaluated them for every row in the bbox (48k in the eastern
      // United States, 4 s instead of 0.6 s).
      const query = `
        SELECT page.*,
          (SELECT ol.link_text FROM museum_objects_components moc
           JOIN components_object_links_object_link_infos ol ON ol.id = moc.component_id
           WHERE moc.entity_id = page.id AND moc.field = 'object_links'
           ORDER BY moc."order" LIMIT 1) as object_link_url,
          (SELECT ol.link_display FROM museum_objects_components moc
           JOIN components_object_links_object_link_infos ol ON ol.id = moc.component_id
           WHERE moc.entity_id = page.id AND moc.field = 'object_links'
           ORDER BY moc."order" LIMIT 1) as object_link_display
        FROM (
        SELECT * FROM (
          SELECT DISTINCT ON (${DEDUP_KEY}, origin_ordinal)
          id,
          object_id,
          origin_ordinal,
          title,
          img_url,
          ${latExpr} as resolved_latitude,
          ${lonExpr} as resolved_longitude,
          institution_place,
          institution_city_en,
          institution_name,
          place_name,
          place_name_normalized,
          source_link,
          image_rights,
          inventory_number,
          institution_latitude,
          institution_longitude,
          country_en,
          city_en,
          origin_event_type_en,
          origin_is_findspot,
          origin_person_name,
          historical_name,
          precise_place,
          maker,
          ${manualSelect}
          FROM museum_object_points
          WHERE published_at IS NOT NULL
            AND ${latFilter}
            AND ${lonFilter}
            AND institution_latitude IS NOT NULL
            AND institution_longitude IS NOT NULL
            AND ${latExpr} BETWEEN :minLat AND :maxLat
            AND ${lonExpr} BETWEEN :minLon AND :maxLon
            ${institutionFilter.clause}
            ${cityFilter.clause}
            ${countryFilter.clause}
            ${dateFilter.clause}
            ${acqDateFilter.clause}
            ${imageFilter(filters)}
            ${search.clause}
          ORDER BY ${DEDUP_KEY}, origin_ordinal, id
        ) deduped
        ORDER BY object_id, origin_ordinal
        LIMIT 5000
        ) page
        ORDER BY object_id, origin_ordinal;
      `;

      // Create named bindings object
      const bindings = {
        minLat, maxLat, minLon, maxLon,
        ...institutionFilter.bindings,
        ...cityFilter.bindings,
        ...countryFilter.bindings,
        ...dateFilter.bindings,
        ...acqDateFilter.bindings,
        ...search.bindings,
      };
      
      // Debug logging
      strapi.log.debug('SQL Query:', query);
      strapi.log.debug('Named Bindings:', JSON.stringify(bindings));
      
      const result = await db.raw(query, bindings);

      const rows = this.getRows(result);

      return {
        type: 'objects',
        count: rows.length,
        data: rows.map(row => ({
          id: row.id,
          object_id: row.object_id,
          title: row.title,
          img_url: row.img_url,
          latitude: row.resolved_latitude ? parseFloat(row.resolved_latitude) : 0,
          longitude: row.resolved_longitude ? parseFloat(row.resolved_longitude) : 0,
          institution_place: row.institution_city_en || row.institution_place || 'Unknown',
          institution_city_en: row.institution_city_en || null,
          institution_name: row.institution_name || 'Unmapped',
          place_name: row.place_name,
          place_name_normalized: row.place_name_normalized,
          source_link: row.object_link_url || row.source_link,
          image_rights: row.image_rights || null,
          institution_latitude: row.institution_latitude ? parseFloat(row.institution_latitude) : null,
          institution_longitude: row.institution_longitude ? parseFloat(row.institution_longitude) : null,
          country_en: row.country_en || null,
          city_en: row.city_en || null,
          origin_event_type_en: row.origin_event_type_en || null,
          origin_is_findspot: row.origin_is_findspot,
          origin_person_name: row.origin_person_name || null,
          historical_name: row.historical_name || null,
          precise_place: row.precise_place || null,
          maker: row.maker || null,
          manual_latitude: row.manual_latitude ? parseFloat(row.manual_latitude) : null,
          manual_longitude: row.manual_longitude ? parseFloat(row.manual_longitude) : null,
          object_links: row.object_link_url ? [{ link_text: row.object_link_url, link_display: row.object_link_display }] : null,
          type: 'object',
          cluster_id: row.origin_ordinal > 1 ? `object_${row.object_id}_${row.origin_ordinal}` : `object_${row.object_id}`
        }))
      };
    } catch (error) {
      strapi.log.error('Error in getIndividualObjects:', error);
      throw error;
    }
  },

  /**
   * Calculate grid size based on zoom level
   * Smaller values = smaller grid cells = more clusters
   */
  calculateGridSize(zoom) {
    const gridSizes = {
      5: 2.0,    // ~220km grid cells
      6: 1.0,    // ~110km
      7: 0.5,    // ~55km
      8: 0.25,   // ~28km
      9: 0.1     // ~11km
    };

    return gridSizes[zoom] || 0.1;
  },

  /**
   * Get objects by country with optional site/institution filters
   * Uses direct PostGIS SQL for speed — bypasses Strapi's slow _q search
   * @param {string} country - Country name (matched against country_en)
   * @param {object} options - { site, institution, page, pageSize }
   * @returns {Promise<object>} - { data: [...], meta: { pagination: {...} } }
   */
  /**
   * Precise places inside one site (country → city → precise location):
   * [{ name, count, latitude, longitude }], largest first. Empty for most sites —
   * most records name only their city.
   */
  async getPrecisePlaces({ country, site, institution, ...dateFilters }) {
    const db = strapi.db.connection;
    const bindings = { site };
    let where = `published_at IS NOT NULL AND NULLIF(BTRIM(precise_place), '') IS NOT NULL
      AND ${PLACE_GROUP_KEY} = ${SITE_KEY(':site')}`;
    if (country) { where += ` AND country_en = :country`; bindings.country = country; }
    if (institution) { where += institutionFilter; bindings.institution = institution; bindings.institutionPart = `%${institution}%`; }
    // The Time and Migration picks count too, as they do for the sites above it.
    const dateFilter = this.buildDateRangeFilter(dateFilters, 'pp_date');
    const acqDateFilter = this.buildAcquisitionDateRangeFilter(dateFilters, 'pp_acq');
    where += ` ${dateFilter.clause} ${acqDateFilter.clause} ${imageFilter(dateFilters)}`;
    Object.assign(bindings, dateFilter.bindings, acqDateFilter.bindings);
    const labels = groupLabels(country, site);
    const result = await db.raw(`
      SELECT mode() WITHIN GROUP (ORDER BY label) AS name, COUNT(*)::integer AS count, (COUNT(*) FILTER (WHERE pictured))::integer AS pictures,
             AVG(latitude) AS latitude, AVG(longitude) AS longitude
      FROM (
        SELECT ${labels.expression} AS label, ${HAS_IMAGE} AS pictured, COALESCE(manual_latitude, latitude) AS latitude,
               COALESCE(manual_longitude, longitude) AS longitude
        FROM museum_object_points WHERE ${where}
      ) named
      GROUP BY LOWER(label) ORDER BY count DESC, name LIMIT 200`, { ...bindings, ...labels.bindings });
    return (result.rows || []).map((r) => {
      // The records retain their original coordinates. Their average does not locate a reviewed group.
      const reviewed = isReviewedGroup(country, site, r.name);
      return {
        name: r.name,
        count: r.count,
        pictures: r.pictures,
        latitude: reviewed || r.latitude == null ? null : parseFloat(r.latitude),
        longitude: reviewed || r.longitude == null ? null : parseFloat(r.longitude),
      };
    });
  },

  /**
   * Group's Sites and Spots lists: every site, or every precise place inside a site, with its
   * country: [{ name, country, count, pictures }] and, for a precise place, its site. Largest first.
   * `pictures` are the artifacts with a picture: Group puts the places that have them first.
   */
  getPlaceList(options) {
    const key = `place-list:${JSON.stringify(options)}`;
    return singleFlight(key, () =>
      cachedUntilDataChanges(strapi.db.connection, key, () => this._placeList(options)));
  },

  async _placeList({ level, institution, ...dateFilters }) {
    const spots = level === 'spots';
    const viewCount = viewCounts(dateFilters);
    const db = strapi.db.connection;
    const hasManual = await hasManualCoords(db);
    const located = ['latitude', 'longitude'].map((c) => `${hasManual ? `COALESCE(manual_${c}, ${c})` : c} IS NOT NULL`).join(' AND ');
    const bindings = {};
    if (level === 'site-arcs' || level === 'spot-arcs') {
      const spotArcs = level === 'spot-arcs';
      const search = searchFilter(dateFilters);
      const fromView = !search.clause && !this.buildDateRangeFilter(dateFilters, 'sa_date').clause && !this.buildAcquisitionDateRangeFilter(dateFilters, 'sa_acq').clause;
      // Sites without dates or a search: the map's own per-museum view, as the country map draws them.
      if (!spotArcs && fromView && await this._materializedViewExists(db, 'mv_city_institution_stats')) {
        const res = await db.raw(`
          SELECT country_en AS country, origin_city AS site, institution_name AS institution,
                 ROUND(origin_lat::numeric, 4)::float AS lat, ROUND(origin_lon::numeric, 4)::float AS lng,
                 ROUND(inst_lat::numeric, 4)::float AS ilat, ROUND(inst_lon::numeric, 4)::float AS ilng, ${viewCount.all} AS count
          FROM mv_city_institution_stats
          WHERE NULLIF(country_en::text, '') IS NOT NULL AND place_key <> country_key
            AND origin_lat IS NOT NULL AND inst_lat IS NOT NULL ${institution ? 'AND institution_name = :institution' : ''} ${viewCount.clause}
          ORDER BY ${viewCount.all} DESC`, institution ? { institution } : {});
        return res.rows || [];
      }
      const at = (c) => (hasManual ? `COALESCE(manual_${c}, ${c})` : c);
      let w = `published_at IS NOT NULL AND NULLIF(country_en::text, '') IS NOT NULL ${spotArcs ? "AND NULLIF(BTRIM(precise_place), '') IS NOT NULL" : ''}
        AND NULLIF(BTRIM(place_name_normalized), '') IS NOT NULL AND LOWER(BTRIM(place_name_normalized)) <> LOWER(BTRIM(country_en))
        AND ${located} AND institution_latitude IS NOT NULL AND institution_longitude IS NOT NULL`;
      if (institution) { w += ` AND institution_name = :institution`; bindings.institution = institution; }
      const df = this.buildDateRangeFilter(dateFilters, 'sa_date');
      const af = this.buildAcquisitionDateRangeFilter(dateFilters, 'sa_acq');
      w += ` ${df.clause} ${af.clause} ${imageFilter(dateFilters)} ${search.clause}`;
      Object.assign(bindings, df.bindings, af.bindings, search.bindings);
      const res = await db.raw(`
        SELECT country_en AS country, place_name_normalized AS site, ${spotArcs ? 'BTRIM(precise_place) AS spot,' : ''} institution_name AS institution,
               ROUND(AVG(${at('latitude')})::numeric, 4)::float AS lat, ROUND(AVG(${at('longitude')})::numeric, 4)::float AS lng,
               ROUND(MIN(institution_latitude)::numeric, 4)::float AS ilat, ROUND(MIN(institution_longitude)::numeric, 4)::float AS ilng, COUNT(*)::integer AS count
        FROM museum_object_points WHERE ${w}
        GROUP BY country_en, place_name_normalized, ${spotArcs ? 'BTRIM(precise_place),' : ''} institution_name
        ORDER BY count DESC LIMIT 20000`, bindings);
      return res.rows || [];
    }
    let where = `published_at IS NOT NULL AND NULLIF(country_en::text, '') IS NOT NULL`;
    // Sites without a point are listed too, as in a country's own Sites list.
    if (spots) where += ` AND NULLIF(BTRIM(precise_place), '') IS NOT NULL`;
    if (institution) { where += ` AND institution_name = :institution`; bindings.institution = institution; }
    const dateFilter = this.buildDateRangeFilter(dateFilters, 'pl_date');
    const acqDateFilter = this.buildAcquisitionDateRangeFilter(dateFilters, 'pl_acq');
    where += ` ${dateFilter.clause} ${acqDateFilter.clause} ${imageFilter(dateFilters)}`;
    Object.assign(bindings, dateFilter.bindings, acqDateFilter.bindings);
    const spot = spots ? ', spot' : '';
    // Without dates the sites are already summed per museum in the map's view.
    if (!spots && !dateFilter.clause && !acqDateFilter.clause && await this._materializedViewExists(db, 'mv_city_institution_stats')) {
      const summed = await db.raw(`
        WITH keyed AS (
          SELECT country_en AS country, ${SITE_KEY('origin_city')} AS site_key, ${SITE_KEY('country_en')} AS country_key,
                 origin_city AS site, object_count AS n, pictures
          FROM (
            SELECT country_en, origin_city, institution_name, ${viewCount.all} AS object_count, image_count AS pictures FROM mv_city_institution_stats
            WHERE TRUE ${viewCount.clause}
            UNION ALL
            SELECT country_en, ${PLACE_DISPLAY_EXPR}, institution_name, COUNT(*)::integer, (COUNT(*) FILTER (WHERE ${HAS_IMAGE}))::integer
            FROM museum_object_points
            WHERE published_at IS NOT NULL AND NOT (${located})
              AND NULLIF(BTRIM(COALESCE(place_name_normalized, city_en)), '') IS NOT NULL ${imageFilter(dateFilters)}
            GROUP BY 1, 2, 3
          ) all_sites
          WHERE NULLIF(country_en::text, '') IS NOT NULL ${institution ? 'AND institution_name = :institution' : ''}
        )
        SELECT country, (array_agg(site ORDER BY n DESC, site))[1] AS name, SUM(n)::integer AS count, SUM(pictures)::integer AS pictures
        FROM keyed WHERE site_key <> country_key
        GROUP BY country, site_key ORDER BY count DESC, name LIMIT 20000`, institution ? { institution } : {});
      return (summed.rows || []).map((r) => ({ name: r.name, country: r.country, count: r.count, pictures: r.pictures }));
    }
    // The site key is costly to compute: rows are summed by their raw columns first, so it
    // runs once per distinct name. Artifacts known only by their country are not a site.
    const result = await db.raw(`
      WITH named AS (
        SELECT country_en, place_name_normalized, city_en${spots ? ', BTRIM(precise_place) AS spot' : ''}, COUNT(*)::integer AS n, (COUNT(*) FILTER (WHERE ${HAS_IMAGE}))::integer AS pictures
        FROM museum_object_points WHERE ${where}
        GROUP BY country_en, place_name_normalized, city_en${spot}
      ), keyed AS (
        SELECT country_en AS country, ${PLACE_GROUP_KEY} AS site_key, ${PLACE_DISPLAY_EXPR} AS site, n, pictures${spot}
        FROM named WHERE ${PLACE_GROUP_KEY} <> ${SITE_KEY('country_en')}
      )
      SELECT country, (array_agg(site ORDER BY n DESC, site))[1] AS site, ${spots ? '(array_agg(spot ORDER BY n DESC, spot))[1] AS spot,' : ''}
             SUM(n)::integer AS count, SUM(pictures)::integer AS pictures
      FROM keyed GROUP BY country, site_key${spots ? ', LOWER(spot)' : ''}
      ORDER BY count DESC, site LIMIT ${spots ? 2000 : 20000}`, bindings);
    const rows = result.rows || [];
    if (!spots) return rows.map((r) => ({ name: r.site, country: r.country, count: r.count, pictures: r.pictures }));
    // Spellings of one reviewed place are one entry, as in the list inside its site.
    const merged = new Map();
    for (const r of rows) {
      const name = groupName(r.country, r.site, r.spot);
      const key = JSON.stringify([r.country, r.site, name]);
      const entry = merged.get(key);
      if (entry) { entry.count += r.count; entry.pictures += r.pictures; }
      else merged.set(key, { name, country: r.country, site: r.site, count: r.count, pictures: r.pictures });
    }
    return [...merged.values()].sort((a, b) => b.count - a.count);
  },

  getObjectsByCountry(country, options = {}) {
    const key = `by-country:${JSON.stringify([country, options])}`;
    return singleFlight(key, () =>
      cachedUntilDataChanges(strapi.db.connection, key, () => this._objectsByCountry(country, options)));
  },

  async _objectsByCountry(country, options = {}) {
    const db = strapi.db.connection;
    const { site, precise, institution, page = 1, pageSize = 60, mix = false, located = false, countOnly = false, unplaced = null, q = null } = options;
    const offset = (page - 1) * pageSize;

    try {
      const hasManual = await hasManualCoords(db);
      const latExpr = hasManual ? 'COALESCE(manual_latitude, latitude)' : 'latitude';
      const lonExpr = hasManual ? 'COALESCE(manual_longitude, longitude)' : 'longitude';
      // Build WHERE clauses with parameterized queries for safety. They select rows of
      // the object points (src/map-views.js), so an object that names Egypt or Syria
      // is found under either; DISTINCT ON below keeps one row per object, and the
      // page's columns (its own label among them) come from museum_objects.
      // Match country_en OR place_name so that arc-click works at every zoom level.
      // country is optional — when null, only institution filter is used (global institution drill-down).
      let whereClause = `WHERE published_at IS NOT NULL`;
      const bindings = {};

      // A record that names several places ("Syria or Lebanon") is on the points under each
      // of them, not under its own label. Its page links to that label under "Other places",
      // so a site there is looked up in the records themselves.
      const source = country === OTHER_PLACES && site
        ? '(SELECT mo.*, 1 AS origin_ordinal FROM museum_objects mo) AS object_rows'
        : 'museum_object_points';

      if (country === OTHER_PLACES) {
        whereClause += ` AND ${OTHER_PLACES_WHERE}`;
      } else if (country && await isCountry(db, country)) {
        // A country of the index is that country alone: "Mali" is not in "Somalia".
        whereClause += ` AND country_en::text = :country`;
        bindings.country = country;
        if (source === 'museum_object_points') whereClause += ` AND (NOT from_origins OR country_en::text = :country)`;
      } else if (country) {
        whereClause += ` AND (country_en ILIKE :country OR COALESCE(place_name_normalized, place_name) ILIKE :country)`;
        bindings.country = `%${country}%`;
        // The same test on the origins' own columns: without it the points of records that
        // name several places are found by reading every record. On other rows it is a constant.
        if (source === 'museum_object_points') {
          whereClause += ` AND (NOT from_origins OR country_en ILIKE :country OR place_name_normalized ILIKE :country OR place_name_normalized IS NULL)`;
        }
      }

      if (site) {
        // Same site name as the map's Sites list (place-group.js) — an exact,
        // case-insensitive match, so "Kano" doesn't also pull in "Kano (City)".
        whereClause += ` AND ${PLACE_GROUP_KEY} = ${SITE_KEY(':site')}`;
        bindings.site = site;
      }

      // A precise place inside the site ("Dolmabahçe Palace" in Istanbul).
      const findspot = precisePlaceFilter(country, site, precise);
      whereClause += ` ${findspot.clause}`;
      Object.assign(bindings, findspot.bindings);

      if (institution) {
        whereClause += country && country !== OTHER_PLACES ? institutionFilterInCountry : institutionFilter;
        bindings.institution = institution;
        bindings.institutionPart = `%${institution}%`;
      }

      whereClause += ` ${imageFilter(options)}`;

      // The words typed in Search. Titles are matched, never returned.
      const search = searchFilter({ q });
      whereClause += ` ${search.clause}`;
      Object.assign(bindings, search.bindings);

      // Only objects with map coordinates (used by the MCP server's located/unlocated coverage).
      if (located) {
        whereClause += ` AND ${latExpr} IS NOT NULL AND ${lonExpr} IS NOT NULL`;
      }

      // The artifacts that are in none of the Sites or Spots (getPlaceList): Group shows them under its cards.
      // A spot without a site ("North Coast" with only Peru) has no card there, so it is among them.
      const noSite = `NULLIF(BTRIM(country_en), '') IS NULL OR COALESCE(${PLACE_GROUP_KEY} = ${SITE_KEY('country_en')}, TRUE)`;
      if (unplaced === 'spots') whereClause += ` AND (NULLIF(BTRIM(precise_place), '') IS NULL OR ${noSite})`;
      if (unplaced === 'sites') whereClause += ` AND (${noSite})`;

      // Time / Migration filters — same overlap logic as the geospatial
      // endpoint, so the object grid, its total count, and the map arcs all
      // agree on what "1906" or "19th century" means.
      const dateFilter = this.buildDateRangeFilter(options, 'oc_date');
      const acqDateFilter = this.buildAcquisitionDateRangeFilter(options, 'oc_acq');
      whereClause += ` ${dateFilter.clause} ${acqDateFilter.clause}`;
      Object.assign(bindings, dateFilter.bindings, acqDateFilter.bindings);

      // Count query — deduplicate first so the count reflects unique objects
      const countQuery = `
        SELECT COUNT(*)::integer as total FROM (
          SELECT DISTINCT ON (${DEDUP_KEY}) id
          FROM ${source}
          ${whereClause}
          ORDER BY ${DEDUP_KEY}, id
        ) deduped
      `;
      // Count-only callers (the MCP server) skip the much slower row query.
      if (countOnly) {
        const total = this.getRows(await db.raw(countQuery, bindings))[0]?.total || 0;
        return { data: [], meta: { pagination: { page, pageSize, pageCount: Math.ceil(total / pageSize), total } } };
      }

      // Data query — dedupe (lowest id per inv+institution group) and page on ids
      // alone, then fetch columns and the per-row component lookups for just this
      // page. Running those lookups inside the DISTINCT ON evaluated them for every
      // matching row (33k for AIC) and made each page take 1–2 s.
      // mix: one artifact without an image among every MIX_IMAGES with one, for the feed.
      const mixed = mix && !search.clause;
      const everywhere = !country && !institution;
      const turn = search.clause || (everywhere && !mixed) ? 'ROW_NUMBER() OVER (PARTITION BY institution_name, has_image ORDER BY id DESC)'
        : mixed ? `ROW_NUMBER() OVER (PARTITION BY has_image ORDER BY id DESC) * CASE WHEN has_image THEN 1 ELSE ${MIX_IMAGES} END`
        : '0';
      const order = (from) => (mixed ? `${from}turn, ${from}has_image DESC, ` : `${from}has_image DESC, ${from}turn, `);
      const dataQuery = `
        WITH page AS (
          -- total: the deduplicated count, from the same pass (window functions run
          -- before LIMIT), so the matching rows are deduplicated once, not twice.
          -- point_*: the point the filters matched, the record's own or, for a record
          -- that names several places, the named place's (its first one that matched).
          SELECT id, has_image, turn, point_lat, point_lon, COUNT(*) OVER () AS total FROM (
           SELECT *, ${turn} AS turn FROM (
            SELECT DISTINCT ON (${DEDUP_KEY}) id, institution_name,
              ${HAS_IMAGE} AS has_image,
              ${latExpr} AS point_lat, ${lonExpr} AS point_lon
            FROM ${source}
            ${whereClause}
            ORDER BY ${DEDUP_KEY}, id, origin_ordinal
           ) deduped
          ) turns
          -- Objects with an image first, so the grid shows images before the
          -- inventory-number tiles of objects without one. Search results take turns
          -- between the museums, so the newest import does not fill the first page.
          ORDER BY ${order('')}id DESC
          LIMIT :limit OFFSET :offset
        )
        SELECT
            m.id,
            page.total,
            object_id,
            title,
            img_url,
            place_name,
            place_name_normalized,
            city_en,
            country_en,
            institution_name,
            institution_place,
            institution_city_en,
            inventory_number,
            source_link,
            image_rights,
            origin_event_type_en,
            origin_is_findspot,
            origin_person_name,
            historical_name,
            precise_place,
            maker,
            to_char(source_read_at, 'YYYY-MM-DD') AS source_read_at,
            (SELECT ti.time_name FROM museum_objects_components moc
             JOIN components_time_name_time_infos ti ON ti.id = moc.component_id
             WHERE moc.entity_id = m.id AND moc.field = 'time'
             ORDER BY moc."order" LIMIT 1) as time_name,
            (SELECT ti.time_start FROM museum_objects_components moc
             JOIN components_time_name_time_infos ti ON ti.id = moc.component_id
             WHERE moc.entity_id = m.id AND moc.field = 'time'
             ORDER BY moc."order" LIMIT 1) as time_start,
            (SELECT ti.time_end FROM museum_objects_components moc
             JOIN components_time_name_time_infos ti ON ti.id = moc.component_id
             WHERE moc.entity_id = m.id AND moc.field = 'time'
             ORDER BY moc."order" LIMIT 1) as time_end,
            page.point_lat as latitude,
            page.point_lon as longitude,
            institution_latitude,
            institution_longitude,
            (SELECT ol.link_text FROM museum_objects_components moc
             JOIN components_object_links_object_link_infos ol ON ol.id = moc.component_id
             WHERE moc.entity_id = m.id AND moc.field = 'object_links'
             ORDER BY moc."order" LIMIT 1) as object_link_url,
            (SELECT ol.link_display FROM museum_objects_components moc
             JOIN components_object_links_object_link_infos ol ON ol.id = moc.component_id
             WHERE moc.entity_id = m.id AND moc.field = 'object_links'
             ORDER BY moc."order" LIMIT 1) as object_link_display,
            object_date,
            acquisition_year,
            object_date_earliest,
            object_date_latest,
            object_date_precision,
            object_date_display,
            acquisition_year_earliest,
            acquisition_date_confidence,
            -- set by etl/audit/check_withdrawn_sources.py when the source record was withdrawn
            COALESCE(geocoding_notes LIKE '%[source-withdrawn]%', false) AS source_withdrawn
        FROM museum_objects m
        JOIN page ON page.id = m.id
        ORDER BY ${order('page.')}m.id DESC
      `;

      const dataResult = await db.raw(dataQuery, { ...bindings, limit: pageSize, offset: offset });
      const rows = this.getRows(dataResult);
      // A page past the end has no row to carry the total.
      const total = rows.length
        ? parseInt(rows[0].total, 10)
        : this.getRows(await db.raw(countQuery, bindings))[0]?.total || 0;

      const pageCount = Math.ceil(total / pageSize);

      return {
        data: rows.map(row => {
          const { object_date, acquisition_year } = buildPublicDateFields(row);
          return {
          id: row.id,
          attributes: {
            object_id: row.object_id,
            title: row.title,
            img_url: row.img_url,
            place_name: row.place_name,
            place_name_normalized: row.place_name_normalized,
            city_en: row.city_en,
            country_en: row.country_en,
            country: row.country_en,
            origin_event_type_en: row.origin_event_type_en || null,
            origin_is_findspot: row.origin_is_findspot,
            origin_person_name: row.origin_person_name || null,
            historical_name: row.historical_name || null,
            precise_place: row.precise_place || null,
            maker: row.maker || null,
            source_read_at: row.source_read_at || null,
            institution_name: row.institution_name,
            institution_place: row.institution_place,
            institution_city_en: row.institution_city_en || null,
            inventory_number: row.inventory_number,
            source_link: row.object_link_url || row.source_link,
            image_rights: row.image_rights || null,
            time: row.time_name || row.time_start || row.time_end ? [{
              time_name: row.time_name || null,
              time_start: row.time_start || null,
              time_end: row.time_end || null,
            }] : null,
            object_links: row.object_link_url ? [{ link_text: row.object_link_url, link_display: row.object_link_display }] : null,
            latitude: row.latitude ? parseFloat(row.latitude) : null,
            longitude: row.longitude ? parseFloat(row.longitude) : null,
            institution_latitude: row.institution_latitude ? parseFloat(row.institution_latitude) : null,
            institution_longitude: row.institution_longitude ? parseFloat(row.institution_longitude) : null,
            object_date,
            acquisition_year,
            source_withdrawn: row.source_withdrawn === true,
          }
          };
        }),
        meta: {
          pagination: {
            page: page,
            pageSize: pageSize,
            pageCount: pageCount,
            total: total,
          }
        }
      };
    } catch (error) {
      strapi.log.error('Error in getObjectsByCountry:', error);
      throw error;
    }
  },

  /**
   * Fetch a single object by inventory_number (exact match, then normalized fallback).
   * Returns the Strapi-shaped { id, attributes } object or null.
   */
  async getObjectByInventoryNumber(inventoryNumber) {
    const db = strapi.db.connection;

    try {
      const hasManual = await hasManualCoords(db);
      const latExpr = hasManual ? 'COALESCE(manual_latitude, latitude)' : 'latitude';
      const lonExpr = hasManual ? 'COALESCE(manual_longitude, longitude)' : 'longitude';

      const dataQuery = `
        SELECT
          id,
          object_id,
          title,
          img_url,
          place_name,
          city_en,
          city_native,
          country_en,
          country_native,
          institution_name,
          institution_place,
          institution_city_en,
          institution_country_en,
          inventory_number,
          source_link,
          image_rights,
          cultural_context,
          transfer_method,
          historical_relation,
          enrichment_confidence,
          origin_type,
          normalized_origin,
          geocoded_country,
          geocoded_region,
          geocoder_source,
          geocoding_confidence,
          geocoding_status,
          geocoding_notes,
          origin_event_type_en,
          origin_is_findspot,
          origin_person_name,
          historical_name,
          precise_place,
          maker,
          to_char(source_read_at, 'YYYY-MM-DD') AS source_read_at,
          ${latExpr} as latitude,
          ${lonExpr} as longitude,
          institution_latitude,
          institution_longitude,
          (SELECT ol.link_text FROM museum_objects_components moc
           JOIN components_object_links_object_link_infos ol ON ol.id = moc.component_id
           WHERE moc.entity_id = museum_objects.id AND moc.field = 'object_links'
           ORDER BY moc."order" LIMIT 1) as object_link_url,
          (SELECT ol.link_display FROM museum_objects_components moc
           JOIN components_object_links_object_link_infos ol ON ol.id = moc.component_id
           WHERE moc.entity_id = museum_objects.id AND moc.field = 'object_links'
           ORDER BY moc."order" LIMIT 1) as object_link_display
        FROM museum_objects
        WHERE published_at IS NOT NULL AND inventory_number = :inventoryNumber
        LIMIT 1
      `;

      const result = await db.raw(dataQuery, { inventoryNumber });
      let rows = this.getRows(result);

      // Normalized fallback: if no exact match, try matching against
      // inventory_number_normalized using the same normalization as migration 011.
      if (rows.length === 0) {
        const normalizedInput = normalizeInventoryNumber(inventoryNumber);

        const fallbackQuery = dataQuery.replace(
          'WHERE published_at IS NOT NULL AND inventory_number = :inventoryNumber',
          'WHERE published_at IS NOT NULL AND inventory_number_normalized = :inventoryNumber'
        );
        const fallbackResult = await db.raw(fallbackQuery, { inventoryNumber: normalizedInput });
        rows = this.getRows(fallbackResult);
      }
      if (!rows.length) return null;

      const row = rows[0];
      return {
        id: row.id,
        attributes: {
          object_id: row.object_id,
          title: row.title,
          img_url: row.img_url,
          place_name: row.place_name,
          city_en: row.city_en,
          city_native: row.city_native,
          country_en: row.country_en,
          country_native: row.country_native,
          institution_name: row.institution_name,
          institution_place: row.institution_place,
          institution_city_en: row.institution_city_en,
          institution_country_en: row.institution_country_en,
          inventory_number: row.inventory_number,
          source_link: row.object_link_url || row.source_link,
          image_rights: row.image_rights || null,
          object_links: row.object_link_url ? [{ link_text: row.object_link_url, link_display: row.object_link_display }] : null,
          cultural_context: row.cultural_context,
          transfer_method: row.transfer_method,
          historical_relation: row.historical_relation,
          enrichment_confidence: row.enrichment_confidence,
          origin_type: row.origin_type,
          normalized_origin: row.normalized_origin,
          geocoded_country: row.geocoded_country,
          geocoded_region: row.geocoded_region,
          geocoder_source: row.geocoder_source,
          geocoding_confidence: row.geocoding_confidence ? parseFloat(row.geocoding_confidence) : null,
          geocoding_status: row.geocoding_status,
          geocoding_notes: row.geocoding_notes,
          origin_event_type_en: row.origin_event_type_en || null,
          origin_is_findspot: row.origin_is_findspot,
          origin_person_name: row.origin_person_name || null,
          historical_name: row.historical_name || null,
          precise_place: row.precise_place || null,
          maker: row.maker || null,
          source_read_at: row.source_read_at || null,
          latitude: row.latitude ? parseFloat(row.latitude) : null,
          longitude: row.longitude ? parseFloat(row.longitude) : null,
          institution_latitude: row.institution_latitude ? parseFloat(row.institution_latitude) : null,
          institution_longitude: row.institution_longitude ? parseFloat(row.institution_longitude) : null,
        },
      };
    } catch (error) {
      strapi.log.error('Error in getObjectByInventoryNumber:', error);
      throw error;
    }
  },

  /**
   * Check if a materialized view exists in the database.
   * Cached after first check to avoid repeated pg_matviews queries.
   */
  _mvExistsCache: {},
  async _materializedViewExists(db, viewName) {
    if (this._mvExistsCache[viewName] !== undefined) {
      return this._mvExistsCache[viewName];
    }
    try {
      const result = await db.raw(
        `SELECT EXISTS (SELECT 1 FROM pg_matviews WHERE matviewname = ?) AS exists`,
        [viewName]
      );
      const rows = this.getRows(result);
      const exists = rows[0]?.exists === true;
      this._mvExistsCache[viewName] = exists;
      return exists;
    } catch {
      return false;
    }
  },

  /**
   * Refresh all geospatial materialized views.
   * Call after data imports.
   */
  async refreshGeospatialViews() {
    const db = strapi.db.connection;
    try {
      await db.raw('SELECT refresh_geospatial_views()');
      // Invalidate cache so next check re-queries
      this._mvExistsCache = {};
      strapi.log.info('Geospatial materialized views refreshed successfully');
    } catch (error) {
      strapi.log.error('Error refreshing geospatial views:', error);
    }
  },

  // ─────────────────────────────────────────────────────────────────────────
  // Resolver Dashboard endpoints
  // ─────────────────────────────────────────────────────────────────────────

  /**
   * Get aggregated stats per institution for the resolver dashboard.
   * Returns object counts, geocoding quality stats, origin type breakdown, etc.
   * Note: columns like geocoding_confidence, geocoder_source, geocoding_status,
   * review_status, origin_type, enrichment_confidence do not exist in the DB yet;
   * we return sensible defaults (0 / null) for those fields to keep the API shape
   * stable for the frontend.
   */
  async getResolverStats() {
    // Every map page and the MCP overview ask for these totals, and over a million
    // rows they take seconds to count. Served from memory while the data is
    // unchanged; after a change the stored totals are still returned while new ones
    // are counted in the background, so only the very first request waits.
    const version = await dataVersion(strapi.db.connection);
    if (!resolverStatsCache.pending && (!resolverStatsCache.value || resolverStatsCache.version !== version)) {
      resolverStatsCache.pending = this._countResolverStats()
        .then((value) => Object.assign(resolverStatsCache, { value, version }))
        .catch((error) => {
          // A failed background count keeps the stored totals; only a request
          // with nothing stored to return sees the error.
          if (!resolverStatsCache.value) throw error;
        })
        .finally(() => { resolverStatsCache.pending = null; });
    }
    if (resolverStatsCache.value) return resolverStatsCache.value;
    await resolverStatsCache.pending;
    return resolverStatsCache.value;
  },

  /**
   * Per museum: the site most of its records link to, and its most used image credits
   * as the records state them (up to four, most used first). Extra to the totals: if
   * this fails, they are returned without it.
   */
  async _countSources() {
    const db = strapi.db.connection;
    try {
      const [sites, credits] = await Promise.all([
        db.raw(`
          SELECT DISTINCT ON (institution_name) institution_name,
            SUBSTRING(source_link FROM '^https{0,1}://([^/]+)') AS site
          FROM museum_objects
          WHERE published_at IS NOT NULL AND institution_name IS NOT NULL
          GROUP BY 1, 2
          ORDER BY institution_name, COUNT(*) DESC;
        `),
        db.raw(`
          SELECT institution_name, JSON_AGG(credit ORDER BY place) AS credits
          FROM (
            SELECT institution_name, TRIM(image_rights) AS credit,
              ROW_NUMBER() OVER (PARTITION BY institution_name ORDER BY COUNT(*) DESC, TRIM(image_rights)) AS place
            FROM museum_objects
            WHERE published_at IS NOT NULL AND institution_name IS NOT NULL AND TRIM(image_rights) <> ''
            GROUP BY 1, 2
          ) counted
          WHERE place <= 4
          GROUP BY 1;
        `),
      ]);
      return {
        sites: new Map(this.getRows(sites).map((r) => [r.institution_name, r.site])),
        credits: new Map(this.getRows(credits).map((r) => [r.institution_name, r.credits])),
      };
    } catch (error) {
      strapi.log.error('Error in _countSources:', error);
      return { sites: new Map(), credits: new Map() };
    }
  },

  async _countResolverStats() {
    const db = strapi.db.connection;
    // A point of its own, or the points of the places it names ("Egypt or Syria").
    const LOCATED = `((latitude IS NOT NULL AND longitude IS NOT NULL)
      OR id IN (SELECT object_id FROM museum_object_origins))`;
    try {
      // Main per-institution aggregation (only existing columns)
      const query = `
        SELECT
          institution_name,
          institution_place,
          institution_latitude,
          institution_longitude,
          COUNT(*)::integer AS total_objects,
          COUNT(CASE WHEN ${LOCATED} THEN 1 END)::integer AS geocoded_count,
          ROUND(
            COUNT(CASE WHEN ${LOCATED} THEN 1 END)::numeric
            / NULLIF(COUNT(*), 0) * 100, 1
          ) AS resolved_pct,
          COUNT(DISTINCT country_en COLLATE "C")::integer AS distinct_countries,
          MIN(img_url) AS sample_img_url,
          TO_CHAR(MIN(created_at), 'YYYY-MM-DD') AS added_at
        FROM museum_objects
        WHERE published_at IS NOT NULL
          AND institution_name IS NOT NULL
          AND institution_name != ''
        GROUP BY institution_name, institution_place, institution_latitude, institution_longitude
        ORDER BY total_objects DESC;
      `;

      // Global totals
      const totalsQuery = `
        SELECT
          COUNT(*)::integer AS total_objects,
          COUNT(CASE WHEN ${LOCATED} THEN 1 END)::integer AS total_geocoded,
          COUNT(DISTINCT institution_name COLLATE "C")::integer AS total_institutions,
          COUNT(DISTINCT country_en COLLATE "C")::integer AS total_countries
        FROM museum_objects
        WHERE published_at IS NOT NULL;
      `;
      const [result, totalsResult] = await Promise.all([db.raw(query), db.raw(totalsQuery)]);
      const sources = await this._countSources();
      const rows = this.getRows(result);
      const totals = this.getRows(totalsResult)[0] || {};

      // Compute a simple "confidence" proxy: geocoded_pct / 100
      const totalObj = parseInt(totals.total_objects) || 1;
      const totalGeo = parseInt(totals.total_geocoded) || 0;
      const globalConf = Math.round((totalGeo / totalObj) * 100) / 100;

      return {
        totals: {
          totalObjects: parseInt(totals.total_objects) || 0,
          totalGeocoded: parseInt(totals.total_geocoded) || 0,
          totalInstitutions: parseInt(totals.total_institutions) || 0,
          totalCountries: parseInt(totals.total_countries) || 0,
          globalAvgConfidence: globalConf,
        },
        institutions: rows.map(row => {
          const total = parseInt(row.total_objects) || 0;
          const geocoded = parseInt(row.geocoded_count) || 0;
          const conf = total > 0 ? Math.round((geocoded / total) * 100) / 100 : 0;
          return {
            name: row.institution_name,
            place: row.institution_place || '',
            // The day its first record came into the index.
            addedAt: row.added_at || null,
            sourceSite: sources.sites.get(row.institution_name) || null,
            imageCredits: sources.credits.get(row.institution_name) || [],
            latitude: parseFloat(row.institution_latitude) || 0,
            longitude: parseFloat(row.institution_longitude) || 0,
            totalObjects: total,
            geocodedCount: geocoded,
            resolvedPct: parseFloat(row.resolved_pct) || 0,
            avgConfidence: conf,
            geocoderSource: {
              postgis: 0,
              nominatim: geocoded,
            },
            geocodingStatus: {
              ok: geocoded,
              ambiguous: 0,
              disputed: 0,
            },
            reviewStatus: {
              pending: total,
              verified: 0,
              rejected: 0,
            },
            originTypes: {
              valid: geocoded,
              historical: 0,
              cultural: 0,
              micro: 0,
              invalid: total - geocoded,
            },
            enrichedCount: 0,
            distinctCountries: parseInt(row.distinct_countries) || 0,
            sampleImgUrl: row.sample_img_url || null,
          };
        }),
      };
    } catch (error) {
      strapi.log.error('Error in getResolverStats:', error);
      throw error;
    }
  },

  /**
   * Get detailed stats for a single institution/resolver.
   * Includes recent objects, origin breakdown, geocoding quality distribution, etc.
   */
  async getResolverDetail(institutionName) {
    const db = strapi.db.connection;
    try {
      // Top origin countries — parameterized. An object that names places in two
      // countries counts under each.
      const countriesQuery = `
        SELECT
          COALESCE(NULLIF(country_en, ''), 'Unknown') AS country,
          COUNT(DISTINCT id)::integer AS count
        FROM museum_object_points
        WHERE published_at IS NOT NULL
          AND institution_name = :institutionName
        GROUP BY COALESCE(NULLIF(country_en, ''), 'Unknown')
        ORDER BY count DESC
        LIMIT 20;
      `;

      // Recently updated objects — parameterized
      const recentQuery = `
        SELECT id, title, latitude, longitude, country_en, city_en,
               img_url, place_name, source_link, updated_at,
               (SELECT ol.link_text FROM museum_objects_components moc
                JOIN components_object_links_object_link_infos ol ON ol.id = moc.component_id
                WHERE moc.entity_id = museum_objects.id AND moc.field = 'object_links'
                ORDER BY moc."order" LIMIT 1) as object_link_url
        FROM museum_objects
        WHERE published_at IS NOT NULL
          AND institution_name = :institutionName
        ORDER BY updated_at DESC
        LIMIT 10;
      `;

      // Confidence distribution — parameterized
      const confidenceQuery = `
        SELECT
          CASE
            WHEN latitude IS NOT NULL AND longitude IS NOT NULL THEN '0.9-1.0'
            ELSE 'none'
          END AS bucket,
          COUNT(*)::integer AS count
        FROM museum_objects
        WHERE published_at IS NOT NULL
          AND institution_name = :institutionName
        GROUP BY bucket
        ORDER BY bucket DESC;
      `;

      const queryBindings = { institutionName };
      const [countriesResult, recentResult, confidenceResult] = await Promise.all([
        db.raw(countriesQuery, queryBindings),
        db.raw(recentQuery, queryBindings),
        db.raw(confidenceQuery, queryBindings),
      ]);

      return {
        institution: institutionName,
        topCountries: this.getRows(countriesResult).map(r => ({
          country: r.country,
          count: parseInt(r.count) || 0,
          avgConfidence: 0,
        })),
        recentObjects: this.getRows(recentResult).map(r => {
          const hasCoords = r.latitude != null && r.longitude != null;
          return {
            id: r.id,
            title: r.title,
            latitude: parseFloat(r.latitude) || null,
            longitude: parseFloat(r.longitude) || null,
            country: r.country_en,
            city: r.city_en,
            confidence: hasCoords ? 1.0 : null,
            status: hasCoords ? 'ok' : null,
            reviewStatus: null,
            originType: null,
            imgUrl: r.img_url,
            placeName: r.place_name,
            sourceLink: r.object_link_url || r.source_link,
            updatedAt: r.updated_at,
          };
        }),
        confidenceDistribution: this.getRows(confidenceResult).map(r => ({
          bucket: r.bucket,
          count: parseInt(r.count) || 0,
        })),
      };
    } catch (error) {
      strapi.log.error('Error in getResolverDetail:', error);
      throw error;
    }
  },

  async getPendingCorrections(options = {}) {
    const db = strapi.db.connection;
    const { institution, page = 1, pageSize = 50 } = options;
    const offset = (page - 1) * pageSize;
    try {
      let whereClause = `WHERE published_at IS NOT NULL AND review_status = 'pending'`;
      const countBindings = {};
      const dataBindings = { limit: parseInt(pageSize), offset: parseInt(offset) };

      if (institution) {
        whereClause += ` AND institution_name = :institution`;
        countBindings.institution = institution;
        dataBindings.institution = institution;
      }

      const countQuery = `SELECT COUNT(*)::integer AS total FROM museum_objects ${whereClause}`;
      const countResult = await db.raw(countQuery, countBindings);
      const total = this.getRows(countResult)[0]?.total || 0;

      const dataQuery = `
        SELECT
          id, object_id, title, img_url,
          place_name, country_en, city_en,
          latitude, longitude,
          manual_latitude, manual_longitude,
          geocoding_confidence, geocoding_status, geocoding_notes,
          review_status, institution_name
        FROM museum_objects
        ${whereClause}
        ORDER BY COALESCE(geocoding_confidence, -1) ASC, id ASC
        LIMIT :limit OFFSET :offset
      `;
      const dataResult = await db.raw(dataQuery, dataBindings);
      const rows = this.getRows(dataResult);

      return {
        data: rows.map(row => ({
          id: row.id,
          objectId: row.object_id,
          title: row.title,
          imgUrl: row.img_url,
          placeName: row.place_name,
          countryEn: row.country_en,
          cityEn: row.city_en,
          latitude: row.latitude != null ? parseFloat(row.latitude) : null,
          longitude: row.longitude != null ? parseFloat(row.longitude) : null,
          manualLatitude: row.manual_latitude != null ? parseFloat(row.manual_latitude) : null,
          manualLongitude: row.manual_longitude != null ? parseFloat(row.manual_longitude) : null,
          geocodingConfidence: row.geocoding_confidence != null ? parseFloat(row.geocoding_confidence) : null,
          geocodingStatus: row.geocoding_status,
          geocodingNotes: row.geocoding_notes,
          reviewStatus: row.review_status,
          institutionName: row.institution_name,
        })),
        meta: {
          pagination: {
            page: parseInt(page),
            pageSize: parseInt(pageSize),
            total,
            pageCount: Math.ceil(total / pageSize) || 1,
          },
        },
      };
    } catch (error) {
      strapi.log.error('Error in getPendingCorrections:', error);
      throw error;
    }
  },

  /**
   * Review queue (admin panel → Review). One row per place label still waiting for a
   * person: flagged by the ETL (review_status 'pending' / geocoding_status 'ambiguous'),
   * still sitting on its country's centroid under a label that isn't the country
   * (hedged "probably Isfahan", regions, names no gazetteer resolved), or decided in a
   * desk review ([desk-review] moved/kept note) and waiting for a person to confirm.
   * Verified rows are done and never listed.
   */
  async getReviewQueue() {
    const db = strapi.db.connection;
    const result = await db.raw(`
      WITH eff AS (
        SELECT id, country_en, place_name, place_name_normalized, institution_name, title,
               geocoding_status, geocoding_notes, review_status,
               round(COALESCE(manual_latitude, latitude)::numeric, 4) AS la,
               round(COALESCE(manual_longitude, longitude)::numeric, 4) AS lo
        FROM museum_objects
        WHERE published_at IS NOT NULL AND COALESCE(review_status, '') <> 'verified'
      ), centroid AS (
        SELECT country_en, la, lo FROM eff
        WHERE lower(COALESCE(place_name_normalized, place_name)) = lower(country_en)
        GROUP BY 1, 2, 3 HAVING count(*) >= 5
      ), queued AS (
        SELECT e.*,
               CASE WHEN e.desk_reviewed THEN 'desk reviewed'
                    WHEN e.review_status = 'pending' OR e.geocoding_status = 'ambiguous' THEN 'flagged'
                    ELSE 'country centroid' END AS reason
        FROM (SELECT *, geocoding_notes ~ '\\[desk-review\\] [0-9-]+ (moved|kept)' AS desk_reviewed FROM eff) e
        LEFT JOIN centroid c ON c.country_en = e.country_en AND c.la = e.la AND c.lo = e.lo
        WHERE (e.desk_reviewed OR e.review_status = 'pending' OR e.geocoding_status = 'ambiguous'
               OR (c.country_en IS NOT NULL AND lower(COALESCE(e.place_name_normalized, e.place_name, '')) <> lower(e.country_en)))
          AND COALESCE(e.place_name_normalized, e.place_name, '') <> ''
      )
      SELECT COALESCE(place_name_normalized, place_name) AS label, country_en,
             min(reason) AS reason, count(*)::integer AS objects,
             min(la)::float AS latitude, min(lo)::float AS longitude,
             (array_agg(DISTINCT place_name))[1:3] AS raw_names,
             (array_agg(DISTINCT institution_name))[1:3] AS institutions,
             (array_agg(geocoding_notes ORDER BY length(COALESCE(geocoding_notes, '')) DESC))[1] AS note,
             (array_agg(title))[1] AS sample_title
      FROM queued
      GROUP BY 1, 2
      ORDER BY count(*) DESC, 1
      LIMIT 500
    `);
    return { data: this.getRows(result) };
  },

  /**
   * Resolve one review-queue row: every not-yet-verified object with that label (and
   * country) either gets coordinates the reviewer looked up ("set") or is accepted as
   * it is ("accept"). Either way it becomes review_status 'verified', so scripts leave
   * it alone from now on; the note records what was decided.
   */
  async resolveReviewGroup({ label, country, action, latitude, longitude, note }) {
    const db = strapi.db.connection;
    const when = new Date().toISOString().slice(0, 10);
    const reviewNote = action === 'set'
      ? `[review] ${when} set to ${latitude}, ${longitude}${note ? ` — ${note}` : ''}`
      : `[review] ${when} accepted as is${note ? ` — ${note}` : ''}`;
    const bindings = { label, country, note: reviewNote };
    let set = `review_status = 'verified',
               geocoding_notes = concat_ws(' | ', NULLIF(geocoding_notes, ''), :note::text)`;
    if (action === 'set') {
      set += `, manual_latitude = :lat, manual_longitude = :lng, geocoding_status = 'ok'`;
      bindings.lat = latitude;
      bindings.lng = longitude;
    }
    const result = await db.raw(`
      UPDATE museum_objects SET ${set}
      WHERE published_at IS NOT NULL AND COALESCE(review_status, '') <> 'verified'
        AND COALESCE(place_name_normalized, place_name) = :label
        AND country_en IS NOT DISTINCT FROM :country
    `, bindings);
    return { updated: result.rowCount ?? 0 };
  },

  /**
   * Phase 7: Data quality statistics per institution.
   * Returns counts, null-coordinate rates, geocoding confidence distribution,
   * and coordinate_precision breakdown for the quality dashboard.
   */
  async getQualityStats() {
    const db = strapi.db.connection;
    try {
      // Check which Phase 1/3 columns exist before using them in aggregation
      const [hasConfidence, hasPrecision, hasReviewStatus] = await Promise.all([
        db.schema.hasColumn('museum_objects', 'geocoding_confidence'),
        db.schema.hasColumn('museum_objects', 'coordinate_precision'),
        db.schema.hasColumn('museum_objects', 'review_status'),
      ]);

      const confidenceExpr = hasConfidence
        ? `ROUND(AVG(geocoding_confidence)::numeric, 3)`
        : `NULL`;
      const lowConfExpr = hasConfidence
        ? `COUNT(*) FILTER (WHERE geocoding_confidence < 0.5 AND geocoding_confidence IS NOT NULL)::integer`
        : `0`;
      const reviewPendingExpr = hasReviewStatus
        ? `COUNT(*) FILTER (WHERE review_status = 'pending')::integer`
        : `0`;

      const precisionCols = hasPrecision
        ? `COUNT(*) FILTER (WHERE coordinate_precision = 'exact')::integer   AS prec_exact,
           COUNT(*) FILTER (WHERE coordinate_precision = 'site')::integer    AS prec_site,
           COUNT(*) FILTER (WHERE coordinate_precision = 'city')::integer    AS prec_city,
           COUNT(*) FILTER (WHERE coordinate_precision = 'region')::integer  AS prec_region,
           COUNT(*) FILTER (WHERE coordinate_precision = 'country')::integer AS prec_country,`
        : `0 AS prec_exact, 0 AS prec_site, 0 AS prec_city, 0 AS prec_region, 0 AS prec_country,`;

      const query = `
        SELECT
          COALESCE(NULLIF(institution_name, ''), 'Unknown') AS institution,
          COUNT(*)::integer                                                     AS total,
          COUNT(*) FILTER (WHERE latitude IS NOT NULL
                               AND longitude IS NOT NULL)::integer             AS has_coords,
          COUNT(*) FILTER (WHERE latitude IS NULL
                             OR  longitude IS NULL)::integer                   AS missing_coords,
          ROUND(
            100.0 * COUNT(*) FILTER (WHERE latitude IS NOT NULL AND longitude IS NOT NULL)
            / NULLIF(COUNT(*), 0), 1
          )                                                                     AS coord_coverage_pct,
          ${confidenceExpr}                                                     AS avg_confidence,
          ${lowConfExpr}                                                        AS low_confidence_count,
          ${reviewPendingExpr}                                                  AS pending_review_count,
          ${precisionCols}
          0 AS _dummy
        FROM museum_objects
        WHERE published_at IS NOT NULL
          AND institution_name IS NOT NULL
          AND institution_name != ''
        GROUP BY COALESCE(NULLIF(institution_name, ''), 'Unknown')
        ORDER BY total DESC;
      `;

      const result = await db.raw(query);
      const rows = this.getRows(result);

      return {
        institutions: rows.map(row => ({
          institution:       row.institution,
          total:             parseInt(row.total) || 0,
          hasCoords:         parseInt(row.has_coords) || 0,
          missingCoords:     parseInt(row.missing_coords) || 0,
          coordCoveragePct:  parseFloat(row.coord_coverage_pct) || 0,
          avgConfidence:     row.avg_confidence != null ? parseFloat(row.avg_confidence) : null,
          lowConfidenceCount: parseInt(row.low_confidence_count) || 0,
          pendingReviewCount: parseInt(row.pending_review_count) || 0,
          coordinatePrecision: {
            exact:   parseInt(row.prec_exact)   || 0,
            site:    parseInt(row.prec_site)    || 0,
            city:    parseInt(row.prec_city)    || 0,
            region:  parseInt(row.prec_region)  || 0,
            country: parseInt(row.prec_country) || 0,
          },
        })),
      };
    } catch (error) {
      strapi.log.error('Error in getQualityStats:', error);
      throw error;
    }
  },

  async applyCorrection(id, correctionData) {    const db = strapi.db.connection;
    const { country_en, city_en, manual_latitude, manual_longitude, geocoding_status, note } = correctionData;
    try {
      const setClauses = [];
      const bindings = { id };

      if (country_en !== undefined) {
        setClauses.push('country_en = :country_en');
        bindings.country_en = country_en;
      }
      if (city_en !== undefined) {
        setClauses.push('city_en = :city_en');
        bindings.city_en = city_en;
      }
      if (manual_latitude !== undefined) {
        setClauses.push('manual_latitude = :manual_latitude');
        bindings.manual_latitude = manual_latitude;
      }
      if (manual_longitude !== undefined) {
        setClauses.push('manual_longitude = :manual_longitude');
        bindings.manual_longitude = manual_longitude;
      }

      const allowedStatuses = ['ok', 'ambiguous', 'disputed'];
      const safeStatus = allowedStatuses.includes(geocoding_status) ? geocoding_status : 'ok';
      setClauses.push('geocoding_status = :geocoding_status');
      bindings.geocoding_status = safeStatus;

      setClauses.push(`review_status = 'verified'`);
      setClauses.push('updated_at = NOW()');

      if (note) {
        setClauses.push(`geocoding_notes = CASE WHEN geocoding_notes IS NULL OR geocoding_notes = '' THEN :note ELSE geocoding_notes || chr(10) || :note END`);
        bindings.note = note;
      }

      const query = `
        UPDATE museum_objects
        SET ${setClauses.join(', ')}
        WHERE id = :id AND published_at IS NOT NULL
        RETURNING id, object_id, title, country_en, city_en,
                  manual_latitude, manual_longitude,
                  geocoding_status, review_status, geocoding_notes
      `;

      const result = await db.raw(query, bindings);
      const rows = this.getRows(result);
      if (rows.length === 0) {
        throw new Error(`Object with id=${id} not found or not published`);
      }

      await this.refreshGeospatialViews();

      strapi.log.info(`Correction applied: id=${id} country=${country_en} city=${city_en} lat=${manual_latitude} lon=${manual_longitude}`);
      return rows[0];
    } catch (error) {
      strapi.log.error('Error in applyCorrection:', error);
      throw error;
    }
  },

  /**
   * Object search for the search palette and the MCP search_objects tool.
   * Matches the inventory number (exact, normalized as in migration 011, or as a
   * prefix) and the record's place fields; every word of the query must appear.
   * Titles are searched but never returned: they are not part of the public API
   * (strip-object-titles.js). A hit that needed the title or maker is marked `match: 'title'`.
   *
   * Unlocated objects are found too: search is how a reader reaches a record
   * that has no point on the map.
   * @param {string} query - min 2 chars
   * @param {number} limit - default 8, max 20
   */
  async searchObjects(query, limit = 8, filters = {}) {
    const db = strapi.db.connection;
    const safeLimit = Math.min(Math.max(1, parseInt(limit) || 8), 20);
    const search = objectSearch(query);
    if (!search) return [];

    const bindings = { ...search.bindings, limit: safeLimit };

    const result = await db.raw(`
      SELECT id, inventory_number, institution_name, institution_place, institution_city_en,
             place_name, ${PLACE_DISPLAY_EXPR} AS place_display, city_en, country_en,
             img_url, source_link, latitude, longitude, manual_latitude, manual_longitude,
             object_date, acquisition_year, object_date_display, object_date_earliest,
             object_date_latest, object_date_precision, acquisition_date_confidence,
             acquisition_year_earliest,
             EXISTS (SELECT 1 FROM museum_object_origins o WHERE o.object_id = museum_objects.id) AS has_origin_points,
             CASE
               WHEN inventory_number_normalized = :invExact THEN 0
               WHEN lower(inventory_number) LIKE :invPrefix THEN 1
               WHEN NOT (${search.placeClause}) THEN 2
               ELSE 3
             END AS match_rank
      FROM museum_objects
      WHERE published_at IS NOT NULL
        AND ${search.clause} ${imageFilter(filters)}
      ORDER BY match_rank, (img_url IS NULL OR img_url = ''), id
      LIMIT :limit
    `, bindings);

    return this.getRows(result).map((r) => {
      const lat = r.manual_latitude ?? r.latitude;
      const lng = r.manual_longitude ?? r.longitude;
      const { object_date, acquisition_year } = buildPublicDateFields(r);
      return {
        id: r.id,
        inventory_number: r.inventory_number,
        institution_name: r.institution_name,
        institution_place: r.institution_city_en || r.institution_place || null,
        // 'Unknown' is the map's group label for a record with no city or country;
        // the record's own place text ("Spain or North Africa") says more.
        place_name: (r.place_display && r.place_display !== 'Unknown' ? r.place_display : r.place_name) || null,
        city_en: r.city_en || null,
        country_en: r.country_en || null,
        img_url: r.img_url || null,
        source_link: r.source_link || null,
        object_date: object_date || null,
        acquisition_year,
        located: r.has_origin_points === true || (lat !== null && lat !== undefined && lng !== null && lng !== undefined),
        match: r.match_rank < 2 ? 'inventory_number' : r.match_rank === 2 ? 'title' : 'text',
      };
    });
  },

  /**
   * Autocomplete suggest endpoint — returns ranked place name suggestions using
   * PostgreSQL tsvector full-text search. Falls back to ILIKE if search_vector
   * column does not yet exist (pre-migration).
   * @param {string} query - User search query (min 2 chars)
   * @param {number} limit - Max results to return (default 8, max 20)
   * @returns {Promise<Array<{place_name: string, country_en: string, city_en: string, latitude: number, longitude: number, object_count: number}>>}
   */
  async getSuggestions(query, limit = 8, filters = {}) {
    // A name in another language: its place first, then what the letters themselves match.
    const named = placesNamed(query).filter(([, site]) => site).slice(0, 4);
    const found = (await Promise.all(named.map(async ([country, site]) =>
      (await this._suggestions(site, 20, filters)).filter((r) => r.country_en === country && placeKey(r.place_name || '') === placeKey(site))))).flat();
    const rest = await this._suggestions(query, limit, filters);
    const same = (a, b) => a.country_en === b.country_en && a.place_name === b.place_name;
    return [...found, ...rest].filter((r, i, all) => all.findIndex((x) => same(x, r)) === i).slice(0, Math.min(Math.max(1, parseInt(limit) || 8), 20));
  },

  async _suggestions(query, limit = 8, filters = {}) {
    const db = strapi.db.connection;
    const safeLimit = Math.min(Math.max(1, parseInt(limit) || 8), 20);

    // Sanitize query: strip characters that break tsquery, collapse whitespace
    const cleanQuery = String(query).replace(/[^a-zA-Z0-9\s\u00C0-\u024F\-']/g, '').trim().slice(0, 100);
    if (!cleanQuery) return [];

    try {
      const hasVector = await db.schema.hasColumn('museum_objects', 'search_vector');

      let rows;
      if (hasVector) {
        // Full-text search with prefix matching (term:*) and weighted ranking
        const tsQuery = cleanQuery.split(/\s+/).filter(Boolean).map(w => `${w}:*`).join(' & ');
        // Matches raw and normalized text (search_vector) but returns the same
        // place label the map's Sites list shows (place-group.js).
        const result = await db.raw(`
          SELECT
            mode() WITHIN GROUP (ORDER BY ${PLACE_DISPLAY_EXPR}) AS place_name,
            country_en,
            MIN(city_en)                               AS city_en,
            AVG(COALESCE(manual_latitude, latitude))  AS latitude,
            AVG(COALESCE(manual_longitude, longitude)) AS longitude,
            COUNT(*)                                   AS object_count,
            MAX(ts_rank(search_vector, to_tsquery('simple', :tsQuery))) AS rank
          FROM museum_objects
          WHERE published_at IS NOT NULL AND search_vector @@ to_tsquery('simple', :tsQuery)
            AND place_name IS NOT NULL ${imageFilter(filters)}
          GROUP BY ${PLACE_GROUP_KEY}, country_en
          ORDER BY rank DESC, object_count DESC
          LIMIT :limit
        `, { tsQuery, limit: safeLimit });
        rows = this.getRows(result);
      } else if (await this._materializedViewExists(db, 'mv_place_suggest')) {
        // The live query below, answered from the pre-grouped rows of
        // mv_place_suggest (src/index.js): the same matches, counts and points.
        // The site's name is its most frequent display name among the matches,
        // as mode() picks it.
        const result = await db.raw(`
          WITH m AS (
            SELECT place_name, city_en, country_en, place_key, display_name, sum_lat, n_lat, sum_lon, n_lon,
              ${viewCounts(filters).all} AS object_count
            FROM mv_place_suggest
            WHERE (LOWER(place_name) LIKE :prefix
               OR LOWER(place_name_normalized) LIKE :prefix
               OR LOWER(country_en) LIKE :prefix
               OR LOWER(city_en) LIKE :prefix) ${viewCounts(filters).clause}
          ),
          names AS (
            SELECT DISTINCT ON (place_key, country_en) place_key, country_en, display_name
            FROM (
              SELECT place_key, country_en, display_name, SUM(object_count) AS n
              FROM m GROUP BY place_key, country_en, display_name
            ) d
            ORDER BY place_key, country_en, n DESC, display_name
          )
          SELECT names.display_name AS place_name, g.country_en, g.city_en, g.latitude, g.longitude, g.object_count
          FROM (
            SELECT place_key, country_en,
                   MIN(city_en)                        AS city_en,
                   SUM(sum_lat) / NULLIF(SUM(n_lat), 0) AS latitude,
                   SUM(sum_lon) / NULLIF(SUM(n_lon), 0) AS longitude,
                   SUM(object_count)                   AS object_count
            FROM m GROUP BY place_key, country_en
          ) g
          JOIN names ON names.place_key = g.place_key
                    AND names.country_en IS NOT DISTINCT FROM g.country_en
          ORDER BY g.object_count DESC
          LIMIT :limit
        `, { prefix: `${cleanQuery.toLowerCase()}%`, limit: safeLimit });
        rows = this.getRows(result);
      } else {
        // Fallback: ILIKE on key columns before the view exists
        const result = await db.raw(`
          SELECT
            mode() WITHIN GROUP (ORDER BY ${PLACE_DISPLAY_EXPR}) AS place_name,
            country_en,
            MIN(city_en)                               AS city_en,
            AVG(COALESCE(manual_latitude, latitude))  AS latitude,
            AVG(COALESCE(manual_longitude, longitude)) AS longitude,
            COUNT(*)                                   AS object_count
          FROM museum_objects
          WHERE published_at IS NOT NULL AND (
            place_name ILIKE :pattern
            OR place_name_normalized ILIKE :pattern
            OR country_en ILIKE :pattern
            OR city_en ILIKE :pattern
          )
            -- Implied by the prefix match above (all four fields are in the search
            -- text), and the object search's trigram index (migration 017) can
            -- answer it, so the match needs no scan of every row.
            AND ${OBJECT_SEARCH_TEXT} LIKE :contains
            AND place_name IS NOT NULL ${imageFilter(filters)}
          GROUP BY ${PLACE_GROUP_KEY}, country_en
          ORDER BY object_count DESC
          LIMIT :limit
        `, { pattern: `${cleanQuery}%`, contains: `%${cleanQuery.toLowerCase()}%`, limit: safeLimit });
        rows = this.getRows(result);
      }

      return rows.map(r => ({
        place_name: r.place_name,
        country_en: r.country_en || null,
        city_en: r.city_en || null,
        latitude: parseFloat(r.latitude) || 0,
        longitude: parseFloat(r.longitude) || 0,
        object_count: parseInt(r.object_count) || 0,
      }));
    } catch (error) {
      strapi.log.error('Error in getSuggestions:', error);
      return [];
    }
  },

  async lookupByPlaceName(placeName, institutionName) {
    const db = strapi.db.connection;
    const bindings = {};
    let where = 'WHERE published_at IS NOT NULL';
    if (placeName) {
      where += ' AND place_name = :place_name';
      bindings.place_name = placeName;
    }
    if (institutionName) {
      where += ' AND institution_name = :institution_name';
      bindings.institution_name = institutionName;
    }
    const countResult = await db.raw(`SELECT COUNT(*)::integer AS total FROM museum_objects ${where}`, bindings);
    const sampleResult = await db.raw(`
      SELECT id, title, place_name, institution_name, city_en, country_en, latitude, longitude, geocoding_notes
      FROM museum_objects ${where}
      ORDER BY id LIMIT 5
    `, bindings);
    return {
      total: this.getRows(countResult)[0]?.total || 0,
      sample: this.getRows(sampleResult),
    };
  },

  async bulkGeocode(placeName, institutionName, updates) {
    const db = strapi.db.connection;
    const { place_name_normalized, city_en, country_en, latitude, longitude, geocoding_notes } = updates;
    const setClauses = [];
    const bindings = {};

    if (place_name_normalized) {
      setClauses.push('place_name_normalized = :place_name_normalized');
      bindings.place_name_normalized = String(place_name_normalized).slice(0, 255);
    }
    if (city_en) {
      const cityStr = String(city_en).slice(0, 255);
      const countryToCompare = country_en || (await db.raw(
        'SELECT country_en FROM museum_objects WHERE place_name = :place_name AND country_en IS NOT NULL LIMIT 1',
        { place_name: placeName }
      )).rows?.[0]?.country_en;
      if (
        countryToCompare &&
        cityStr.toLowerCase() !== countryToCompare.toLowerCase() &&
        cityStr.toLowerCase().includes(countryToCompare.toLowerCase())
      ) {
        throw new Error(
          `city_en ("${cityStr}") appears to duplicate country_en ("${countryToCompare}") — strip the country suffix before saving.`
        );
      }
      setClauses.push('city_en = :city_en');
      bindings.city_en = cityStr;
    }
    if (country_en) {
      setClauses.push('country_en = :country_en');
      bindings.country_en = String(country_en).slice(0, 100);
    }
    if (latitude !== undefined && latitude !== '') {
      const lat = parseFloat(latitude);
      if (!isFinite(lat) || lat < -90 || lat > 90) throw new Error('Invalid latitude: must be between -90 and 90');
      setClauses.push('latitude = :latitude');
      bindings.latitude = lat;
    }
    if (longitude !== undefined && longitude !== '') {
      const lon = parseFloat(longitude);
      if (!isFinite(lon) || lon < -180 || lon > 180) throw new Error('Invalid longitude: must be between -180 and 180');
      setClauses.push('longitude = :longitude');
      bindings.longitude = lon;
    }
    if (geocoding_notes) {
      setClauses.push('geocoding_notes = :geocoding_notes');
      bindings.geocoding_notes = String(geocoding_notes).slice(0, 1000);
    }

    if (setClauses.length === 0) throw new Error('No fields to update');

    setClauses.push(`review_status = 'verified'`);
    setClauses.push('updated_at = NOW()');

    let where = 'WHERE published_at IS NOT NULL';
    if (placeName) {
      where += ' AND place_name = :place_name';
      bindings.place_name = placeName;
    }
    if (institutionName) {
      where += ' AND institution_name = :institution_name';
      bindings.institution_name = institutionName;
    }

    const result = await db.raw(`UPDATE museum_objects SET ${setClauses.join(', ')} ${where}`, bindings);
    const updatedCount = result.rowCount || 0;
    await this.refreshGeospatialViews();
    strapi.log.info(`bulkGeocode: place_name=${placeName} institution=${institutionName} updated=${updatedCount}`);
    return { updatedCount };
  },

  /**
   * Return all rows from the place_name_synonyms table so the frontend can
   * cache them and replace the hardcoded COUNTRY_ALIASES map.
   * @returns {Promise<Array<{alias: string, canonical: string}>>}
   */
  async getSynonyms() {
    const db = strapi.db.connection;
    try {
      const tableExists = await db.schema.hasTable('place_name_synonyms');
      if (!tableExists) return [];
      const result = await db.raw('SELECT alias, canonical FROM place_name_synonyms ORDER BY alias');
      return this.getRows(result).map(r => ({ alias: r.alias, canonical: r.canonical }));
    } catch (error) {
      strapi.log.error('Error in getSynonyms:', error);
      return [];
    }
  },
}));
