'use strict';

const { PLACE_GROUP_EXPR } = require('./place-group');

// "Other places": records with no country but a named place (Casas Grandes; "Iran, Caucasus,
// or SWANA"). The frontend sends it as the country; the rows are those with no country_en
// whose place group is a real name, not "N/A" or left blank. Kept out of place-group.js,
// whose text is part of the map views' fingerprint (scripts/view-fingerprint.js).
const OTHER_PLACES = 'Other places';
const NO_COUNTRY = `NULLIF(BTRIM(country_en), '') IS NULL`;
const OTHER_PLACES_WHERE = `${NO_COUNTRY} AND ${PLACE_GROUP_EXPR} <> 'Unknown'
  AND LOWER(BTRIM(${PLACE_GROUP_EXPR})) NOT IN ('n/a', 'na', 'unknown', 'unbekannt', 'inconnu', 'onbekend')`;

module.exports = { OTHER_PLACES, NO_COUNTRY, OTHER_PLACES_WHERE };
