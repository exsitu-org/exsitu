'use strict';

/**
 * "With image": the record gives the museum's picture. Without this filter an artifact
 * without one is counted and listed too (its card shows the inventory number). One test
 * for the lists, the counts and the map's views, so that they agree.
 */
const HAS_IMAGE = `NULLIF(BTRIM(img_url), '') IS NOT NULL`;

/** The filter as a clause to append to a WHERE; empty unless `onlyWithImages` is set. */
const imageFilter = (filters) => (filters?.onlyWithImages ? `AND ${HAS_IMAGE} ` : '');

module.exports = { HAS_IMAGE, imageFilter };
