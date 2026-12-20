'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { groupLabels, groupName, precisePlaceFilter, isReviewedGroup } = require('../src/api/museum-object/services/precise-place-groups');

test('Sahure groups its temple and courtyard but keeps the causeway separate', () => {
  const name = 'Mortuary Temple of Sahure';
  const labels = groupLabels('Egypt', 'Abusir');
  const filter = precisePlaceFilter('Egypt', 'Abusir', name);
  assert.deepEqual(filter.bindings.precise_names, labels.bindings.group_aliases_0);
  assert.equal(filter.bindings.precise_names.length, 5);
  assert.ok(filter.bindings.precise_names.includes('totentempel des sahure'));
  assert.ok(filter.bindings.precise_names.includes('columned courtyard of mortuary temple of sahure'));
  assert.deepEqual(precisePlaceFilter('Egypt', 'Abusir', 'Aufweg zum Totentempel des Sahure').bindings.precise_name, 'Aufweg zum Totentempel des Sahure');
  assert.ok(isReviewedGroup('Egypt', 'Abusir', name));
  assert.equal(isReviewedGroup('Egypt', 'Abusir el-Malaq', name), false);
});

test('Luxor variants and Amarna room groups are scoped to their site', () => {
  assert.deepEqual(precisePlaceFilter('Egypt', 'Luxor?', 'Deir el-Bahri').bindings.precise_names, ['deir el-bahri', 'deir el-bahari']);
  assert.deepEqual(precisePlaceFilter('Egypt', 'Amarna', 'P 47.02').bindings.precise_names, ['p 47.02', 'raum 18, p 47.02']);
  assert.deepEqual(precisePlaceFilter('Egypt', 'Amarna', 'P 47.02-03').bindings.precise_name, 'P 47.02-03');
  assert.deepEqual(groupLabels('Turkey', 'Istanbul').bindings, {});
});

test('the list of all spots names a reviewed spelling by its group', () => {
  assert.equal(groupName('Egypt', 'Amarna', 'Raum 18, P 47.02'), 'P 47.02');
  assert.equal(groupName('Egypt', 'Luxor', 'Deir el-Bahari'), 'Deir el-Bahri');
  assert.equal(groupName('Egypt', 'Amarna', 'P 47.01'), 'P 47.01');
  assert.equal(groupName('Turkey', 'Istanbul', 'Tekfur Palace'), 'Tekfur Palace');
});
