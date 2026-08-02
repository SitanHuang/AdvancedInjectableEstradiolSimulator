'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const state = require('../js/state.js');

function memoryStorage() {
  const values = new Map();
  return {
    getItem: key => values.has(key) ? values.get(key) : null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: key => values.delete(key)
  };
}

test('storage saves and restores a validated project', () => {
  global.localStorage = memoryStorage();
  delete require.cache[require.resolve('../js/storage.js')];
  const storage = require('../js/storage.js');
  const project = state.createDefaultProject();
  assert.equal(storage.save(project).ok, true);
  const loaded = storage.load();
  assert.equal(loaded.warning, null);
  assert.equal(loaded.project.tracks[0].ester, 'ev');
});

test('storage rejects invalid imported JSON without producing a project', () => {
  global.localStorage = memoryStorage();
  delete require.cache[require.resolve('../js/storage.js')];
  const storage = require('../js/storage.js');
  const parsed = storage.parse('{"version":999}');
  assert.equal(parsed.valid, false);
  assert.equal(parsed.project, null);
});

test('storage reports an unavailable localStorage implementation', () => {
  global.localStorage = {
    setItem() { throw new Error('disabled'); },
    getItem() { throw new Error('disabled'); },
    removeItem() {}
  };
  delete require.cache[require.resolve('../js/storage.js')];
  const storage = require('../js/storage.js');
  assert.equal(storage.available(), false);
  assert.match(storage.load().warning, /unavailable/i);
});
