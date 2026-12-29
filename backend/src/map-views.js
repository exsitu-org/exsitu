'use strict';

/**
 * The map's materialized views: pre-aggregated counts the map, the Time/Migration
 * filters and the place search read instead of the million-row museum_objects
 * table. Built at startup by src/index.js when missing, refreshed after data
 * imports by refresh_geospatial_views(), and rebuilt side by side by
 * scripts/rebuild-map-views.js when their definitions change.
 */

const fs = require('fs');
const path = require('path');
const { buildEraBuckets } = require('./api/museum-object/services/era-buckets');
const { PLACE_GROUP_KEY, PLACE_DISPLAY_EXPR, PLACE_VARIANTS_AGG, HISTORICAL_NAMES_AGG } = require('./api/museum-object/services/place-group');
const { HAS_IMAGE, IMAGE_USE, IMAGE_USES } = require('./api/museum-object/services/has-image');

// ── Object points: where the map draws each object. One row per object at its own
// point, except for a record that names several possible origins ("Egypt or Syria"):
// one row per named place in museum_object_origins (migration 019), and none at the
// record's own point. The place columns (point, country, label) are the named
// place's, under the museum_objects names, so the site grouping (place-group.js) and
// every filter read them unchanged; id is the object's, so an object on two arcs is
// one object (COUNT(DISTINCT …), DISTINCT ON). The record's own label stays in
// museum_objects, which the panel reads.
//   origin_ordinal    1 for an object's own point, else the named place's ordinal
//   is_primary        the one point a total spanning places counts the object at
//   first_in_country  false for a second named place in the same country ("Bursa or
//                     Istanbul"): per-country totals count the object once
//   from_origins      the row is a named place, not the record's own point
// Both branches have exactly the same column types, so Postgres flattens the UNION
// ALL and a filter on the view reaches museum_objects' indexes.
const POINT_COLUMNS = [
  'id', 'object_id', 'title', 'img_url', 'inventory_number', 'institution_name', 'institution_place',
  'institution_city_en', 'institution_latitude', 'institution_longitude', 'source_link', 'image_rights',
  'published_at', 'place_name', 'origin_event_type_en', 'origin_is_findspot', 'origin_person_name',
  'object_date_precision', 'object_date_earliest', 'object_date_latest', 'acquisition_date_confidence',
  'acquisition_year_earliest', 'acquisition_year_latest', 'review_status',
];
const POINTS_VIEW_SQL = `
  CREATE OR REPLACE VIEW public.museum_object_points AS
  SELECT ${POINT_COLUMNS.map((c) => `mo.${c}`).join(', ')},
      mo.latitude, mo.longitude, mo.manual_latitude, mo.manual_longitude,
      mo.country_en, mo.city_en, mo.place_name_normalized, mo.historical_name, mo.precise_place,
      1::smallint AS origin_ordinal, true AS is_primary, true AS first_in_country, false AS from_origins, mo.maker
  FROM museum_objects mo
  WHERE NOT EXISTS (SELECT 1 FROM museum_object_origins o WHERE o.object_id = mo.id)
  UNION ALL
  SELECT ${POINT_COLUMNS.map((c) => `mo.${c}`).join(', ')},
      o.latitude, o.longitude, NULL::double precision, NULL::double precision,
      o.country_en::varchar(255), NULL::varchar(255), o.label, NULL::varchar(255), NULL::varchar(255),
      o.ordinal, o.ordinal = 1,
      NOT EXISTS (SELECT 1 FROM museum_object_origins e WHERE e.object_id = o.object_id
                  AND e.ordinal < o.ordinal AND e.country_en IS NOT DISTINCT FROM o.country_en),
      true, mo.maker
  FROM museum_object_origins o
  JOIN museum_objects mo ON mo.id = o.object_id;
`;

// The table the points view reads. scripts/rebuild-map-views.js runs before the
// restart that would run the migration, so it creates the table itself.
const ORIGINS_MIGRATION = path.join(__dirname, '..', 'database', 'migrations', '019_add_object_origins.sql');

// Counted once per dedup key (inventory number, else row id), as on every arc.
const DEDUP_COUNT = `COUNT(DISTINCT CASE
          WHEN inventory_number IS NOT NULL AND inventory_number != ''
          THEN inventory_number ELSE id::text END)::integer`;
const PRIMARY_COUNT = `COUNT(DISTINCT CASE
          WHEN NOT is_primary THEN NULL
          WHEN inventory_number IS NOT NULL AND inventory_number != ''
          THEN inventory_number ELSE id::text END)::integer`;

// The same two counts for the artifacts with an image, and for each use of the picture
// (the images filter, services/has-image.js).
const countOf = (test, prefix) => `COUNT(DISTINCT CASE
          WHEN NOT (${test}) THEN NULL
          WHEN inventory_number IS NOT NULL AND inventory_number != ''
          THEN inventory_number ELSE id::text END)::integer AS ${prefix}_count,
      COUNT(DISTINCT CASE
          WHEN NOT is_primary OR NOT (${test}) THEN NULL
          WHEN inventory_number IS NOT NULL AND inventory_number != ''
          THEN inventory_number ELSE id::text END)::integer AS primary_${prefix}_count`;
// The points with the use worked out once per row, not once per count (OFFSET 0 keeps
// Postgres from folding it back into each).
const POINTS_WITH_USE = `(SELECT *, ${IMAGE_USE} AS image_use FROM museum_object_points OFFSET 0) points_with_use`;
const IMAGE_COUNTS = [
  countOf("image_use <> 'none'", 'image'),
  ...IMAGE_USES.map((use) => countOf(`image_use = '${use}'`, use)),
].join(',\n      ');

// A country's arcs on the world map start at its own centre point: the point most of
// its country-level records ("No site") share (etl/fix_centre_points.py). An average of
// all its records' points drifts out to sea for a country with distant islands (Chile
// with Rapa Nui, Portugal with the Azores). A country without country-level records
// keeps that average.
const COUNTRY_CENTRES_SQL = `
  SELECT DISTINCT ON (country_en) country_en AS centre_country, lat AS centre_lat, lon AS centre_lon
  FROM (
      SELECT country_en, COALESCE(manual_latitude, latitude) AS lat,
             COALESCE(manual_longitude, longitude) AS lon, count(*) AS n
      FROM museum_object_points
      WHERE published_at IS NOT NULL
        AND country_en IS NOT NULL AND country_en::text <> ''
        AND (place_name_normalized = country_en OR city_en = country_en)
        AND COALESCE(manual_latitude, latitude) IS NOT NULL
        AND COALESCE(manual_longitude, longitude) IS NOT NULL
      GROUP BY 1, 2, 3
  ) points
  ORDER BY country_en, n DESC, lat, lon
`;

const MV_COUNTRY_SQL = `
  CREATE MATERIALIZED VIEW IF NOT EXISTS public.mv_country_institution_stats AS
  SELECT
      COALESCE(NULLIF(country_en::text, ''), 'Unknown') AS origin_country,
      COALESCE(min(centre_lat), avg(COALESCE(manual_latitude, latitude)))   AS origin_lat,
      COALESCE(min(centre_lon), avg(COALESCE(manual_longitude, longitude))) AS origin_lon,
      institution_name,
      avg(institution_latitude)                         AS inst_lat,
      avg(institution_longitude)                        AS inst_lon,
      ${DEDUP_COUNT} AS object_count,
      ${PRIMARY_COUNT} AS primary_count,
      ${IMAGE_COUNTS},
      min(img_url)                                      AS sample_img_url
  FROM ${POINTS_WITH_USE}
  LEFT JOIN (${COUNTRY_CENTRES_SQL}) centres ON centres.centre_country = country_en
  WHERE
      published_at IS NOT NULL
      AND first_in_country
      AND (manual_latitude IS NOT NULL OR latitude IS NOT NULL)
      AND (manual_longitude IS NOT NULL OR longitude IS NOT NULL)
      AND institution_latitude IS NOT NULL
      AND institution_longitude IS NOT NULL
      AND country_en IS NOT NULL
      AND country_en::text <> ''
      AND institution_name IS NOT NULL
  GROUP BY
      COALESCE(NULLIF(country_en::text, ''), 'Unknown'),
      institution_name
  WITH DATA;
`;

// Origin place grouping is shared with getClusteredData — see place-group.js.
const MV_CITY_SQL = `
  CREATE MATERIALIZED VIEW IF NOT EXISTS public.mv_city_institution_stats AS
  SELECT
      ${PLACE_GROUP_KEY}                         AS place_key,
      COALESCE(country_en::text, CHR(1))         AS country_key,
      mode() WITHIN GROUP (ORDER BY ${PLACE_DISPLAY_EXPR}) AS origin_city,
      ${PLACE_VARIANTS_AGG}                      AS place_variants,
      ${HISTORICAL_NAMES_AGG}                    AS historical_names,
      country_en,
      avg(COALESCE(manual_latitude, latitude))   AS origin_lat,
      avg(COALESCE(manual_longitude, longitude)) AS origin_lon,
      institution_name,
      avg(institution_latitude)                  AS inst_lat,
      avg(institution_longitude)                 AS inst_lon,
      ${DEDUP_COUNT} AS object_count,
      ${PRIMARY_COUNT} AS primary_count,
      ${IMAGE_COUNTS},
      min(img_url)                               AS sample_img_url,
      min(COALESCE(manual_latitude, latitude))   AS min_lat,
      max(COALESCE(manual_latitude, latitude))   AS max_lat,
      min(COALESCE(manual_longitude, longitude)) AS min_lon,
      max(COALESCE(manual_longitude, longitude)) AS max_lon
  FROM ${POINTS_WITH_USE}
  WHERE
      published_at IS NOT NULL
      AND (manual_latitude IS NOT NULL OR latitude IS NOT NULL)
      AND (manual_longitude IS NOT NULL OR longitude IS NOT NULL)
      AND institution_latitude IS NOT NULL
      AND institution_longitude IS NOT NULL
      AND institution_name IS NOT NULL
  GROUP BY
      ${PLACE_GROUP_KEY},
      country_en,
      institution_name
  WITH DATA;
`;

// ── Time/Migration ("date bucket") stats — fast path for getDateBucketCounts
// when no institution/city/country filter is active. Mirrors the shape of
// the live aggregate query in services/museum-object.js exactly, built from
// the same buildEraBuckets() list so the two never drift out of sync. ──
const ERA_BUCKETS = buildEraBuckets(new Date().getFullYear());

const TIME_SELECTS = (() => {
  const selects = [
    `COUNT(*) FILTER (WHERE object_date_precision = 'unknown') AS time_undated`,
    `COUNT(*) FILTER (WHERE object_date_precision = 'exact') AS time_exact_total`,
  ];
  for (const bucket of ERA_BUCKETS) {
    const overlapConds = [];
    if (bucket.end !== null) overlapConds.push(`object_date_earliest <= ${bucket.end}`);
    if (bucket.start !== null) overlapConds.push(`object_date_latest >= ${bucket.start}`);
    selects.push(`COUNT(*) FILTER (WHERE ${overlapConds.join(' AND ')}) AS time_${bucket.id.replace(/-/g, '_')}`);
  }
  return selects;
})();

const MV_TIME_SQL = (() => {
  const selects = TIME_SELECTS;
  return `
  CREATE MATERIALIZED VIEW IF NOT EXISTS public.mv_time_bucket_stats AS
  SELECT 1 AS row_key, ${selects.join(',\n      ')}
  FROM museum_objects
  WHERE published_at IS NOT NULL
  WITH DATA;
`;
})();

// One row per acquisition year (year IS NULL represents the "Unknown"
// bucket — everything not acquisition_date_confidence = 'confirmed').
const MV_ACQUISITION_YEAR_SQL = `
  CREATE MATERIALIZED VIEW IF NOT EXISTS public.mv_acquisition_year_stats AS
  SELECT acquisition_year_earliest AS year, COUNT(*)::integer AS count
  FROM museum_objects
  WHERE published_at IS NOT NULL AND acquisition_date_confidence = 'confirmed'
  GROUP BY acquisition_year_earliest
  UNION ALL
  SELECT NULL::integer AS year, COUNT(*)::integer AS count
  FROM museum_objects
  WHERE published_at IS NOT NULL AND acquisition_date_confidence IS DISTINCT FROM 'confirmed'
  WITH DATA;
`;

// Object-date spans (getDateBucketCounts' objectDateSpans) for the unfiltered case:
// a GROUP BY over every dated row, a second and a half with the Smithsonian rows.
const MV_DATE_SPAN_SQL = `
  CREATE MATERIALIZED VIEW IF NOT EXISTS public.mv_date_span_stats AS
  SELECT object_date_earliest AS earliest, object_date_latest AS latest, COUNT(*)::integer AS count
  FROM museum_objects
  WHERE published_at IS NOT NULL
    AND object_date_earliest IS NOT NULL AND object_date_latest IS NOT NULL
  GROUP BY object_date_earliest, object_date_latest
  WITH DATA;
`;

// The same Time / Migration / span counts per institution and country, for the
// filtered case (getDateBucketCounts with an institution and/or country filter):
// the filters select rows of these views exactly as they selected objects, and the
// counts add up. Counting a Smithsonian collection live took seconds per request.
// inst_key / country_key: the unique index columns, NULL written as CHR(1) so it
// stays apart from an empty string.
// Rows come from the object points, once per object and country (first_in_country):
// an object that names Egypt or Syria counts under both. is_primary marks the rows
// that count each object once in all: an institution's totals sum those only.
// image_use separates what the picture may be used for, for the images filter; has_image
// is kept for a backend still running the previous version while the views are swapped.
const MV_TIME_BY_GROUP_SQL = `
  CREATE MATERIALIZED VIEW IF NOT EXISTS public.mv_time_bucket_by_group AS
  SELECT institution_name, country_en, is_primary, has_image, image_use,
      COALESCE(institution_name::text, CHR(1)) AS inst_key, COALESCE(country_en::text, CHR(1)) AS country_key,
      ${TIME_SELECTS.join(',\n      ')}
  FROM (SELECT *, ${HAS_IMAGE} AS has_image, ${IMAGE_USE} AS image_use FROM museum_object_points) p
  WHERE published_at IS NOT NULL AND first_in_country
  GROUP BY institution_name, country_en, is_primary, has_image, image_use
  WITH DATA;
`;

const MV_ACQUISITION_BY_GROUP_SQL = `
  CREATE MATERIALIZED VIEW IF NOT EXISTS public.mv_acquisition_year_by_group AS
  SELECT institution_name, country_en, is_primary, has_image, image_use,
      COALESCE(institution_name::text, CHR(1)) AS inst_key, COALESCE(country_en::text, CHR(1)) AS country_key,
      confirmed, year, COALESCE(year, -2147483648) AS year_key, COUNT(*)::integer AS count
  FROM (
    SELECT institution_name, country_en, is_primary, ${HAS_IMAGE} AS has_image, ${IMAGE_USE} AS image_use,
        acquisition_date_confidence IS NOT DISTINCT FROM 'confirmed' AS confirmed,
        CASE WHEN acquisition_date_confidence = 'confirmed' THEN acquisition_year_earliest END AS year
    FROM museum_object_points
    WHERE published_at IS NOT NULL AND first_in_country
  ) o
  GROUP BY institution_name, country_en, is_primary, has_image, image_use, confirmed, year
  WITH DATA;
`;

const MV_DATE_SPAN_BY_GROUP_SQL = `
  CREATE MATERIALIZED VIEW IF NOT EXISTS public.mv_date_span_by_group AS
  SELECT institution_name, country_en, is_primary, has_image, image_use,
      COALESCE(institution_name::text, CHR(1)) AS inst_key, COALESCE(country_en::text, CHR(1)) AS country_key,
      object_date_earliest AS earliest, object_date_latest AS latest, COUNT(*)::integer AS count
  FROM (SELECT *, ${HAS_IMAGE} AS has_image, ${IMAGE_USE} AS image_use FROM museum_object_points) p
  WHERE published_at IS NOT NULL AND first_in_country
    AND object_date_earliest IS NOT NULL AND object_date_latest IS NOT NULL
  GROUP BY institution_name, country_en, is_primary, has_image, image_use, object_date_earliest, object_date_latest
  WITH DATA;
`;

// Place autocomplete (getSuggestions): the matching rows grouped by site, as the
// map's Sites list groups them, counting the rows whose raw place, label, city or
// country starts with what was typed. Grouping the live table on every keystroke
// took 12 s for "Unit" (United States, 500k Smithsonian rows). One row here per
// distinct combination of those four fields: a prefix selects rows of this view
// exactly as it selected rows of the table, and their counts and coordinate sums
// add up to the same result. The site key and display name follow from the four
// fields, so they are stored per row too. Built from the object points, so a site
// counts the objects that name it among other places; for those rows the raw place
// is the named place's label, so "Egypt" doesn't find Syria through "Egypt or Syria".
const MV_PLACE_SUGGEST_SQL = `
  CREATE MATERIALIZED VIEW IF NOT EXISTS public.mv_place_suggest AS
  SELECT
      md5(concat_ws(CHR(1), place_name, place_name_normalized, city_en, country_en,
          (place_name_normalized IS NULL)::text, (city_en IS NULL)::text, (country_en IS NULL)::text)) AS row_key,
      place_name,
      place_name_normalized,
      city_en,
      country_en,
      ${PLACE_GROUP_KEY}                         AS place_key,
      ${PLACE_DISPLAY_EXPR}                      AS display_name,
      COUNT(*)::integer                          AS object_count,
      COUNT(*) FILTER (WHERE ${HAS_IMAGE})::integer AS image_count,
      ${IMAGE_USES.map((use) => `COUNT(*) FILTER (WHERE image_use = '${use}')::integer AS ${use}_count`).join(',\n      ')},
      SUM(COALESCE(manual_latitude, latitude))   AS sum_lat,
      COUNT(COALESCE(manual_latitude, latitude))::integer AS n_lat,
      SUM(COALESCE(manual_longitude, longitude)) AS sum_lon,
      COUNT(COALESCE(manual_longitude, longitude))::integer AS n_lon
  FROM (
    SELECT CASE WHEN from_origins THEN place_name_normalized ELSE place_name END AS place_name,
           place_name_normalized, city_en, country_en, latitude, longitude, manual_latitude, manual_longitude, img_url,
           ${IMAGE_USE} AS image_use
    FROM museum_object_points
  ) p
  WHERE place_name IS NOT NULL
  GROUP BY place_name, place_name_normalized, city_en, country_en
  WITH DATA;
`;

// Each view with the plain columns of its unique index: REFRESH ... CONCURRENTLY
// needs one.
const MAP_VIEWS = [
  { name: 'mv_country_institution_stats', sql: MV_COUNTRY_SQL, key: 'origin_country, institution_name' },
  { name: 'mv_city_institution_stats', sql: MV_CITY_SQL, key: 'place_key, country_key, institution_name' },
  { name: 'mv_time_bucket_stats', sql: MV_TIME_SQL, key: 'row_key' },
  { name: 'mv_acquisition_year_stats', sql: MV_ACQUISITION_YEAR_SQL, key: 'year' },
  { name: 'mv_date_span_stats', sql: MV_DATE_SPAN_SQL, key: 'earliest, latest' },
  { name: 'mv_place_suggest', sql: MV_PLACE_SUGGEST_SQL, key: 'row_key' },
  { name: 'mv_time_bucket_by_group', sql: MV_TIME_BY_GROUP_SQL, key: 'inst_key, country_key, is_primary, has_image, image_use' },
  { name: 'mv_acquisition_year_by_group', sql: MV_ACQUISITION_BY_GROUP_SQL, key: 'inst_key, country_key, is_primary, has_image, image_use, confirmed, year_key' },
  { name: 'mv_date_span_by_group', sql: MV_DATE_SPAN_BY_GROUP_SQL, key: 'inst_key, country_key, is_primary, has_image, image_use, earliest, latest' },
];

/** The view's CREATE statement under another name (scripts/rebuild-map-views.js). */
function createViewSql(view, name = view.name) {
  return view.sql.replace(`public.${view.name} AS`, `public.${name} AS`);
}

function uniqueIndexSql(view, name = view.name) {
  return `CREATE UNIQUE INDEX IF NOT EXISTS ${name}_key ON public.${name} (${view.key});`;
}

// Called after data imports (services/museum-object.js refreshGeospatialViews,
// etl/normalize/normalize_country_names.py, the ETL steps in CLAUDE.md). CONCURRENTLY, with
// the unique indexes: the map keeps reading the old rows while the new ones are
// counted. A plain refresh locked the views for the whole count, a minute and a
// half with the Smithsonian rows, and every map request waited for it.
const REFRESH_FUNCTION_SQL = `
  CREATE OR REPLACE FUNCTION public.refresh_geospatial_views() RETURNS void
  LANGUAGE plpgsql AS $$
  BEGIN
${MAP_VIEWS.map((v) => `    REFRESH MATERIALIZED VIEW CONCURRENTLY public.${v.name};`).join('\n')}
  END;
  $$;
`;

/** The origins table (migration 019) and the points view the map views read. */
async function ensurePointsView(db) {
  await db.raw(fs.readFileSync(ORIGINS_MIGRATION, 'utf8'));
  await db.raw(POINTS_VIEW_SQL);
}

/** Create any missing view and its unique index, and the refresh function. */
async function ensureMapViews(db) {
  await ensurePointsView(db);
  for (const view of MAP_VIEWS) {
    const { rows } = await db.raw('SELECT EXISTS (SELECT 1 FROM pg_matviews WHERE matviewname = ?) AS exists', [view.name]);
    if (!rows[0].exists) await db.raw(createViewSql(view));
    await db.raw(uniqueIndexSql(view));
  }
  await db.raw(REFRESH_FUNCTION_SQL);
}

module.exports = { MAP_VIEWS, POINTS_VIEW_SQL, ORIGINS_MIGRATION, REFRESH_FUNCTION_SQL, createViewSql, uniqueIndexSql, ensurePointsView, ensureMapViews };
