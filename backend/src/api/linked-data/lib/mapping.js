'use strict';

/**
 * Pure mapping from exsitu rows to Linked Art (https://linked.art, JSON-LD) and to
 * Linked Places Format GeoJSON (https://github.com/LinkedPasts/linked-places-format).
 * No database access: the service passes rows in, these return the documents.
 *
 * Rules carried over from the project:
 *  - origin + source link only: no object type, no donor or any other person's name
 *    (origin_person_name is never read; the maker the site shows is not part of these documents), no object title (titles are not public);
 *  - the point is the one the map draws, COALESCE(manual, geocoded); a country-level
 *    point is labelled as the country's, never presented as a site;
 *  - a rejected or invalid geocode carries no coordinates;
 *  - nothing is invented: no dates, no images; Wikidata / GeoNames identifiers only from the curated
 *    store (lib/wikidata.js), whose matches are desk review, not verified;
 *  - the origin is not called a find or a production: the museum's origin field mixes places
 *    of making, finding and use, so the object carries no encountered_by / produced_by.
 *    The origin → institution link is a Move (a Provenance Activity, linked.art/model/provenance/
 *    movement), served as its own record, and says only that, with no date, route or actor.
 */

const { AAT, uris } = require('./config');
const wd = require('./wikidata');

const LINKED_ART_CONTEXT = 'https://linked.art/ns/v1/linked-art.json';
const LPF_CONTEXT = 'https://raw.githubusercontent.com/LinkedPasts/linked-places/master/linkedplaces-context-v1.1.jsonld';

const ACCESSION_NUMBER = { id: `${AAT}300312355`, type: 'Type', _label: 'Accession Number' };
const DESCRIPTION = { id: `${AAT}300435416`, type: 'Type', _label: 'Description' };
const PROVENANCE_ACTIVITY = { id: `${AAT}300055863`, type: 'Type', _label: 'Provenance Activity' };
const WEB_PAGE = { id: `${AAT}300264578`, type: 'Type', _label: 'Web Page' };

const clean = (v) => (typeof v === 'string' && v.trim() !== '' ? v.trim() : null);
const num = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const httpUrl = (v) => {
  const s = clean(v);
  return s && /^https?:\/\/\S+$/i.test(s) ? s : null;
};

/** Valid WGS84 point, or null. Longitude 0 / latitude 0 are valid numbers. */
function validPoint(lat, lon) {
  const la = num(lat);
  const lo = num(lon);
  if (la === null || lo === null || Math.abs(la) > 90 || Math.abs(lo) > 180) return null;
  return { lat: la, lon: lo };
}

/** WKT is longitude first. */
const wktPoint = (p) => `POINT (${p.lon} ${p.lat})`;

/**
 * What the point stands for, from the data only:
 *   country       the label is the country field itself (a country, or a region the source files
 *                 as one, e.g. Central Asia): its centre point, not a site
 *   precise_place the record names a precise place inside the site
 *   named_place   a settlement, region or site named by the museum; the geocoder's
 *                 point for that name (region vs settlement is not recorded)
 *   cultural_area / archaeological_micro_location  as origin_type says
 *   none          no usable point
 */
function pointPrecision({ label, country, precisePlace, originType, hasPoint = true }) {
  if (!hasPoint) return 'none';
  const l = clean(label);
  const c = clean(country);
  if (!l || (c && l.toLowerCase() === c.toLowerCase())) return 'country';
  if (originType === 'cultural_area') return 'cultural_area';
  if (originType === 'archaeological_micro_location') return 'archaeological_micro_location';
  if (clean(precisePlace)) return 'precise_place';
  return 'named_place';
}

const PRECISION_NOTE = {
  country: 'the point of the country or region named in the museum\u2019s country field; the origin is not located more precisely',
  cultural_area: 'a cultural area, not a single site',
  archaeological_micro_location: 'an archaeological micro-location',
  precise_place: 'a precise place inside the named site',
  named_place: 'the point for the place named by the museum',
  none: 'no point',
};

/** Rows whose geocode was rejected carry no coordinates. */
const pointAllowed = (row) => row.review_status !== 'rejected' && row.origin_type !== 'invalid';

function note(text) {
  return {
    type: 'LinguisticObject',
    classified_as: [DESCRIPTION],
    content: text,
  };
}

/** A Linked Art Place for one origin: label, WKT point when allowed, precision note. */
function mapOriginPlace({ label, country, lat, lon, precise_place, origin_type, geocoding_status, review_status }) {
  const point = pointAllowed({ review_status, origin_type }) ? validPoint(lat, lon) : null;
  const precision = pointPrecision({
    label, country, precisePlace: precise_place, originType: origin_type, hasPoint: Boolean(point),
  });
  const place = {
    type: 'Place',
    _label: clean(label) || clean(country) || 'Unknown',
  };
  if (point) place.defined_by = wktPoint(point);
  const parts = [`Point precision: ${precision} (${PRECISION_NOTE[precision]})`];
  if (geocoding_status && geocoding_status !== 'ok') parts.push(`geocoding status: ${geocoding_status}`);
  if (review_status === 'verified') parts.push('reviewed: verified');
  else if (review_status === 'pending') parts.push('reviewed: pending');
  place.referred_to_by = [note(parts.join('; '))];
  if (clean(country) && precision !== 'country') {
    place.part_of = [{ type: 'Place', _label: clean(country) }];
  }
  return { place, precision };
}

/** The origin places a record names: its several origins when listed, else its own place. */
function originCandidates(row, origins = []) {
  const placeLabel = clean(row.place_name_normalized) || clean(row.city_en) || clean(row.country_en);
  const list = origins.length
    ? origins.map((o) => ({
      label: o.label, country: o.country_en, lat: o.latitude, lon: o.longitude,
      precise_place: null, origin_type: row.origin_type,
      geocoding_status: row.geocoding_status, review_status: row.review_status,
    }))
    : [{
      label: placeLabel, country: row.country_en, lat: row.latitude, lon: row.longitude,
      precise_place: row.precise_place, origin_type: row.origin_type,
      geocoding_status: row.geocoding_status, review_status: row.review_status,
    }];
  return list.filter((c) => clean(c.label) || clean(c.country));
}

/** A reference to the Place where the holding institution is (the record has the point). */
function institutionPlaceRef(row) {
  const institution = clean(row.institution_name);
  return institution ? { id: uris.institutionPlace(institution), type: 'Place', _label: institution } : null;
}

/** A Move may reference only places that have an identifier: origins need a country. */
const movableCandidates = (row, origins) => originCandidates(row, origins).filter((c) => clean(c.country));

/**
 * A reference to an origin Place: a country-level origin is the country's record, any other the site's
 * record. The site's point and precision are in that record.
 */
function originPlaceRef(c) {
  const precision = pointPrecision({
    label: c.label, country: c.country, precisePlace: c.precise_place, originType: c.origin_type,
    hasPoint: Boolean(pointAllowed({ review_status: c.review_status, origin_type: c.origin_type }) && validPoint(c.lat, c.lon)),
  });
  const countryLevel = !clean(c.label) || clean(c.label).toLowerCase() === clean(c.country).toLowerCase();
  const site = countryLevel ? null : clean(c.label);
  return {
    ref: { id: uris.placeRecord(clean(c.country), site), type: 'Place', _label: site || clean(c.country) },
    precision,
  };
}

const objectLabel = (row) => {
  const inventory = clean(row.inventory_number);
  const institution = clean(row.institution_name);
  return inventory ? `${institution ? `${institution}, ` : ''}${inventory}` : `Object ${row.id}`;
};

/** Whether movementRecord can be built for this row (an origin with a country, and an institution). */
const hasMovement = (row, origins = []) => Boolean(clean(row.institution_name)) && movableCandidates(row, origins).length > 0;

/**
 * The origin → institution link as a Linked Art Move inside a Provenance Activity
 * (https://linked.art/model/provenance/movement/). It states the two places only: no date, route,
 * actor or reason. A record naming several origins gets one Move per named origin. The places are
 * references; their points are in the Place records (place-records, institution-places).
 */
function mapMovementToLinkedArt(row, origins = []) {
  if (!hasMovement(row, origins)) return null;
  const candidates = movableCandidates(row, origins);
  const to = institutionPlaceRef(row);
  const subject = { id: uris.object(row.id), type: 'HumanMadeObject', _label: objectLabel(row) };
  const text = candidates.length > 1
    ? 'The holding institution\u2019s record names several possible origins; there is one Move per named origin and none is asserted over the others. No date, route or actor is stated.'
    : 'Derived by exsitu from the origin named in the holding institution\u2019s record and the institution\u2019s location. No date, route or actor is stated.';
  return {
    '@context': LINKED_ART_CONTEXT,
    id: uris.movement(row.id),
    type: 'Activity',
    _label: `Movement of ${subject._label}`,
    classified_as: [PROVENANCE_ACTIVITY],
    referred_to_by: [note(text)],
    part: candidates.map((c) => {
      const { ref, precision } = originPlaceRef(c);
      return {
        type: 'Move',
        moved: [subject],
        moved_from: ref,
        moved_to: to,
        referred_to_by: [note(`Origin point precision: ${precision} (${PRECISION_NOTE[precision]})`)],
      };
    }),
  };
}

/** A Linked Art Place record from the first feature of a Linked Places response. */
function mapPlaceRecord(feature, { id, countryId }) {
  const coords = feature.geometry && feature.geometry.coordinates;
  const point = coords ? validPoint(coords[1], coords[0]) : null;
  const props = feature.properties || {};
  const doc = {
    '@context': LINKED_ART_CONTEXT,
    id,
    type: 'Place',
    _label: props.title,
    identified_by: [{ type: 'Name', content: props.title }],
  };
  if (point) doc.defined_by = wktPoint(point);
  const equivalent = wd.equivalents(wd.forPlace(props.country, countryId ? props.title : null));
  if (equivalent.length) doc.equivalent = equivalent;
  const parts = [];
  if (props.point_precision) parts.push(`Point precision: ${props.point_precision} (${props.point_precision_note || PRECISION_NOTE[props.point_precision] || ''})`.replace(/ \(\)$/, ''));
  if (props.object_count !== undefined) parts.push(`${props.object_count} objects in exsitu name this place`);
  if (parts.length) doc.referred_to_by = [note(parts.join('; '))];
  if (countryId && props.point_precision && props.point_precision !== 'country') {
    doc.part_of = [{ id: countryId.id, type: 'Place', _label: countryId.label }];
  }
  return doc;
}

/** A Linked Art Place record for the place where an institution is. */
function mapInstitutionPlaceRecord(feature, institution) {
  const coords = feature.geometry && feature.geometry.coordinates;
  const point = coords ? validPoint(coords[1], coords[0]) : null;
  const doc = {
    '@context': LINKED_ART_CONTEXT,
    id: uris.institutionPlace(institution),
    type: 'Place',
    _label: (feature.properties && feature.properties.title) || institution,
    identified_by: [{ type: 'Name', content: (feature.properties && feature.properties.title) || institution }],
  };
  if (point) doc.defined_by = wktPoint(point);
  const equivalent = wd.equivalents(wd.forInstitution(institution));
  if (equivalent.length) doc.equivalent = equivalent;
  doc.referred_to_by = [note(point
    ? 'Location of the holding institution, as exsitu draws it'
    : 'Location of the holding institution; no point is held')];
  return doc;
}

/**
 * Linked Art HumanMadeObject.
 * @param row     museum_objects row (point columns already COALESCE(manual, geocoded))
 * @param origins rows of museum_object_origins ({label, country_en, latitude, longitude, ordinal});
 *                when present they replace the record's own point (the record names several places)
 */
function mapObjectToLinkedArt(row, origins = []) {
  const inventory = clean(row.inventory_number);
  const institution = clean(row.institution_name);
  const label = objectLabel(row);

  const doc = {
    '@context': LINKED_ART_CONTEXT,
    id: uris.object(row.id),
    type: 'HumanMadeObject',
    _label: label,
    identified_by: inventory ? [{
      type: 'Identifier',
      classified_as: [ACCESSION_NUMBER],
      content: inventory,
    }] : [],
  };

  const candidates = originCandidates(row, origins);
  const originPlaces = candidates
    .filter((c) => clean(c.label) || clean(c.country))
    .map((c) => mapOriginPlace(c).place);
  if (originPlaces.length) {
    doc.referred_to_by = [note(`Origin in the holding institution's record: ${originPlaces.map((o) => o._label).join('; ')}`)];
  }

  if (institution) {
    const owner = {
      type: 'Group',
      id: uris.collection(institution),
      _label: institution,
    };
    const equivalent = wd.equivalents(wd.forInstitution(institution), 'Group');
    if (equivalent.length) owner.equivalent = equivalent;
    doc.current_owner = [owner];
    doc.current_location = institutionPlaceRef(row);
  }

  const link = httpUrl(row.source_link);
  if (link) {
    doc.subject_of = [{
      type: 'LinguisticObject',
      _label: 'Record in the holding institution’s catalogue',
      digitally_carried_by: [{
        type: 'DigitalObject',
        classified_as: [WEB_PAGE],
        access_point: [{ id: link, type: 'DigitalObject' }],
      }],
    }];
  }

  // Identifiers (Wikidata) are emitted only where the curated store holds a match, on the institution.
  return doc;
}

/** Adds Linked Places `links` (closeMatch to Wikidata / GeoNames) to a feature when the store has a match. */
function withLinks(feature, entry) {
  const links = wd.links(entry);
  if (links.length) feature.links = links;
  return feature;
}

/** GeoJSON Point geometry, or null. */
const geometry = (p) => (p ? { type: 'Point', coordinates: [p.lon, p.lat] } : null);

/**
 * Linked Places Format FeatureCollection for one origin place.
 * @param place  {label, country, site, point:{lat,lon}|null, objectCount, locatedCount, historicalNames[],
 *                review:{verified,pending}}
 * @param institutions page of {name, lat, lon, objectCount}
 * @param page   {page, pageSize, total}
 */
function mapPlaceToGeoJSON(place, institutions, page) {
  const point = validPoint(place.point && place.point.lat, place.point && place.point.lon);
  const precision = pointPrecision({
    label: place.site ? place.label : null, country: place.country, hasPoint: Boolean(point),
  });
  const names = [place.label, ...(place.historicalNames || [])]
    .filter((n, i, a) => clean(n) && a.indexOf(n) === i)
    .map((toponym) => ({ toponym }));
  // Built from the stored label, not the caller's spelling of the site.
  const placeId = uris.place(place.country, place.site ? place.label : null);
  const features = [{
    '@id': placeId,
    type: 'Feature',
    properties: {
      title: place.label,
      kind: 'origin_place',
      country: place.country,
      point_precision: precision,
      point_precision_note: PRECISION_NOTE[precision],
      object_count: place.objectCount,
      located_object_count: place.locatedCount,
      institution_count: page.total,
      review_status_counts: place.review,
    },
    geometry: geometry(point),
    names,
  }];
  withLinks(features[0], wd.forPlace(place.country, place.site ? place.label : null));
  for (const inst of institutions) {
    features.push(withLinks({
      '@id': uris.collection(inst.name),
      type: 'Feature',
      properties: { title: inst.name, kind: 'holding_institution', object_count: inst.objectCount },
      geometry: geometry(validPoint(inst.lat, inst.lon)),
    }, wd.forInstitution(inst.name)));
  }
  return {
    '@context': LPF_CONTEXT,
    type: 'FeatureCollection',
    '@id': placeId,
    features,
    pagination: paginationBlock(page, 'institutions'),
  };
}

/**
 * FeatureCollection for one collection: the institution point first, then a page of
 * origin places with their object counts, largest first.
 * @param institution {name, lat, lon, objectCount, locatedCount?}
 * @param origins     page of {label, country, lat, lon, objectCount}
 */
function mapCollectionToGeoJSON(institution, origins, page) {
  const features = [{
    '@id': uris.collection(institution.name),
    type: 'Feature',
    properties: {
      title: institution.name,
      kind: 'holding_institution',
      object_count: institution.objectCount,
      ...(institution.locatedCount === undefined ? {} : { located_object_count: institution.locatedCount }),
      origin_place_count: page.total,
    },
    geometry: geometry(validPoint(institution.lat, institution.lon)),
  }];
  withLinks(features[0], wd.forInstitution(institution.name));
  for (const o of origins) {
    const point = validPoint(o.lat, o.lon);
    const countryLevel = pointPrecision({ label: o.label, country: o.country, hasPoint: Boolean(point) });
    const feature = {
      type: 'Feature',
      properties: {
        title: o.label,
        kind: 'origin_place',
        country: o.country,
        point_precision: countryLevel === 'country' ? 'country' : (point ? 'named_place' : 'none'),
        object_count: o.objectCount,
      },
      geometry: geometry(point),
    };
    // No page exists for places of unknown country ("N/A"): no identifier is minted for them.
    if (o.country !== 'Unknown') {
      feature['@id'] = uris.place(o.country, countryLevel === 'country' ? null : o.label);
      withLinks(feature, wd.forPlace(o.country, countryLevel === 'country' ? null : o.label));
    }
    features.push(feature);
  }
  return {
    '@context': LPF_CONTEXT,
    type: 'FeatureCollection',
    '@id': uris.collection(institution.name),
    features,
    pagination: paginationBlock(page, 'origin places'),
  };
}

function paginationBlock({ page, pageSize, total }, of) {
  return { of, page, pageSize, pageCount: Math.ceil(total / pageSize), total };
}

module.exports = {
  originCandidates, mapMovementToLinkedArt, mapPlaceRecord, mapInstitutionPlaceRecord, hasMovement,
  LINKED_ART_CONTEXT, LPF_CONTEXT,
  validPoint, wktPoint, pointPrecision, pointAllowed,
  mapOriginPlace, mapObjectToLinkedArt, mapPlaceToGeoJSON, mapCollectionToGeoJSON,
};
