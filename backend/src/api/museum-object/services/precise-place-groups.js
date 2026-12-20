'use strict';

const key = (name) => String(name || '').trim().toLowerCase();
const groupsBySite = new Map([
  ['egypt/abusir', [
    // The courtyard is part of the temple. The causeway remains its own findspot.
    ['Mortuary Temple of Sahure', [
      'Mortuary Temple of Sahure (Abusir)',
      'Totentempel des Sahure',
      'Mortuary Temple of Sahure, North Side of Columned Courtyard, Abusir',
      'Columned Courtyard of Mortuary Temple of Sahure',
    ]],
  ]],
  ['egypt/luxor', [
    // https://egyptartefacts.griffith.ox.ac.uk/node/1074/
    ['Deir el-Bahri', ['Deir el-Bahari']],
    // https://ojs.unica.it/index.php/layers/article/view/5309
    ['Asasif', ['Assasif', 'Assassif']],
    // https://paths-erc.eu/sacri-lapides-aegypti/thebes/
    ['Malkata', ['Malqata']],
    ['Karnak Temple Complex', ['Karnak']],
  ]],
  ['egypt/amarna', [
    // Room references retain their building numbers in the excavation catalogue.
    // https://www.amarnaproject.com/resources/small-finds-database/
    ['P 47.02', ['Raum 18, P 47.02']],
    ['N 48.15', ['N 48.15 (Häuser)', 'Raum 11, N 48.15 (Häuser)']],
  ]],
]);
const FINDSPOT = 'BTRIM(precise_place)';

function groupsAt(country, site) {
  return groupsBySite.get(`${key(country)}/${key(site).replace(/\s*\?+$/, '')}`) || [];
}

function groupLabels(country, site) {
  const bindings = {};
  const labels = groupsAt(country, site).map(([name, aliases], index) => {
    bindings[`group_name_${index}`] = name;
    bindings[`group_aliases_${index}`] = [name, ...aliases].map(key);
    return `WHEN LOWER(${FINDSPOT}) = ANY(CAST(:group_aliases_${index} AS text[])) THEN :group_name_${index}`;
  });
  return labels.length
    ? { expression: `CASE ${labels.join(' ')} ELSE ${FINDSPOT} END`, bindings }
    : { expression: FINDSPOT, bindings };
}

function precisePlaceFilter(country, site, precise) {
  if (!precise) return { clause: '', bindings: {} };
  const group = groupsAt(country, site).find(([name]) => key(name) === key(precise));
  if (!group) return {
    clause: `AND LOWER(${FINDSPOT}) = LOWER(BTRIM(:precise_name))`,
    bindings: { precise_name: precise },
  };
  return {
    clause: `AND LOWER(${FINDSPOT}) = ANY(CAST(:precise_names AS text[]))`,
    bindings: { precise_names: [group[0], ...group[1]].map(key) },
  };
}

/** The name a precise place is listed under: its reviewed group's, or its own. */
function groupName(country, site, name) {
  const group = groupsAt(country, site).find(([label, aliases]) => [label, ...aliases].some((n) => key(n) === key(name)));
  return group ? group[0] : name;
}

function isReviewedGroup(country, site, name) {
  return groupsAt(country, site).some(([label]) => label === name);
}

module.exports = { groupLabels, groupName, precisePlaceFilter, isReviewedGroup };
