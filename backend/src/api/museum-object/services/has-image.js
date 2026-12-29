'use strict';

/**
 * What a record's picture may be used for, for the "Image" filter: the same for the lists,
 * the counts and the map's views, so that they agree. It follows the credit the site shows
 * (frontend/lib/image-rights.ts):
 *
 *   open    CC0, public domain, CC BY, CC BY-SA
 *   nc      Creative Commons with "non-commercial"
 *   museum  the museum's own terms, or no licence stored with the record
 *   none    no picture; the card shows the inventory number
 */
const IMAGE_USES = ['open', 'nc', 'museum', 'none'];
const WITH_IMAGE = ['open', 'nc', 'museum'];

const HAS_IMAGE = `NULLIF(BTRIM(img_url), '') IS NOT NULL`;

// Museums whose licence is stated for the collection, not stored with each record.
const NC_MUSEUMS = [
  'Ethnologisches Museum', 'Antikensammlung', 'Museum für Islamische Kunst', 'Vorderasiatisches Museum',
  'Ägyptisches Museum und Papyrussammlung', 'Museum für Asiatische Kunst',
];
const OPEN_MUSEUMS = ['The Metropolitan Museum of Art', 'The Walters Art Museum'];
const list = (names) => names.map((n) => `'${n}'`).join(', ');

const IMAGE_USE = `CASE
      WHEN NOT (${HAS_IMAGE}) THEN 'none'
      WHEN image_rights ~* '(licenses/|^CC )by-nc' THEN 'nc'
      WHEN image_rights ~* 'publicdomain/(zero|mark)|^CC0|^Public Domain Mark|licenses/(by|by-sa)/|^CC (BY|BY-SA) ' THEN 'open'
      WHEN institution_name IN (${list(NC_MUSEUMS)}) THEN 'nc'
      WHEN institution_name IN (${list(OPEN_MUSEUMS)}) THEN 'open'
      ELSE 'museum' END`;

/** The uses asked for, in fixed order; null for all of them. */
function imageUses(filters) {
  const wanted = filters && filters.images ? filters.images : filters && filters.onlyWithImages ? WITH_IMAGE : null;
  if (!wanted) return null;
  const uses = IMAGE_USES.filter((u) => wanted.includes(u));
  return uses.length === 0 || uses.length === IMAGE_USES.length ? null : uses;
}

const same = (a, b) => a.length === b.length && a.every((x) => b.includes(x));

/** The filter as a clause to append to a WHERE; empty when every use is asked for. */
function imageFilter(filters) {
  const uses = imageUses(filters);
  if (!uses) return '';
  if (same(uses, WITH_IMAGE)) return `AND ${HAS_IMAGE} `;
  if (same(uses, ['none'])) return `AND NOT (${HAS_IMAGE}) `;
  return `AND ${IMAGE_USE} IN (${list(uses)}) `;
}

/** The same filter on the views grouped by use (src/map-views.js). */
function groupImageFilter(filters) {
  const uses = imageUses(filters);
  return uses ? `AND image_use IN (${list(uses)})` : '';
}

/** The views' counts to read, leaving out the arcs and sites that have none of the uses asked for. */
function viewCounts(filters) {
  const uses = imageUses(filters);
  if (!uses) return { all: 'object_count', primary: 'primary_count', clause: '' };
  if (same(uses, WITH_IMAGE)) return { all: 'image_count', primary: 'primary_image_count', clause: 'AND image_count > 0' };
  const all = `(${uses.map((u) => `${u}_count`).join(' + ')})`;
  return { all, primary: `(${uses.map((u) => `primary_${u}_count`).join(' + ')})`, clause: `AND ${all} > 0` };
}

module.exports = { HAS_IMAGE, IMAGE_USE, IMAGE_USES, imageUses, imageFilter, groupImageFilter, viewCounts };
