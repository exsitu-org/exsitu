'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { placeKey, placesNamed, placesNamedByWord } = require('../src/api/museum-object/services/place-aliases');

const named = (text) => placesNamed(text).map((place) => place.join('/'));

test('a place is found by its name in another language or script', () => {
  assert.ok(named('Kudüs').includes('Palestine/Jerusalem'));
  assert.ok(named('kudus').includes('Palestine/Jerusalem'));
  assert.ok(named('Halep').includes('Syria/Aleppo'));
  assert.ok(named('القاهرة').includes('Egypt/Cairo'));
  assert.ok(named('Egipto').includes('Egypt'));
});

test('capitals, accents and hyphens make no difference', () => {
  assert.equal(placeKey('İSFAHAN'), placeKey('isfahan'));
  assert.equal(placeKey('Şanlı-Urfa'), 'sanli urfa');
});

test('an unknown word names no place', () => {
  assert.deepEqual(placesNamed('majnun'), []);
  assert.deepEqual(placesNamed('constructor'), []);
  assert.deepEqual(placesNamedByWord('vase'), []);
});
