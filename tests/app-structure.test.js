'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const chart = require('../js/chart.js');
const timeline = require('../js/timeline.js');

test('offline entrypoint loads classic scripts in dependency order', () => {
  const html = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');
  const expected = [
    'ester-data.js', 'time.js', 'importer.js', 'simulation.js', 'state.js',
    'storage.js', 'chart.js', 'timeline.js', 'app.js'
  ];
  let previous = -1;
  expected.forEach(file => {
    const index = html.indexOf('js/' + file);
    assert.ok(index > previous, file + ' is missing or out of order');
    previous = index;
  });
  assert.doesNotMatch(html, /https?:\/\//, 'entrypoint should not request network assets');
});

test('workspace uses integrated project controls and tabular series data', () => {
  const html = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');
  assert.doesNotMatch(html, /<header class="app-header">/, 'obsolete site header should not be rendered');
  assert.match(html, /class="panel-header chart-headerbar"[\s\S]*id="import-project-button"/, 'project controls should live in the graph header bar');
  assert.match(html, /<table class="data-table" aria-label="Simulation series">/, 'series should use a data table');
  assert.match(html, /<table class="data-table" aria-label="Scheduled events">/, 'events should use a data table');
});

test('event deletion bypasses validation of hidden editor fields', () => {
  const html = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');
  assert.match(html, /id="event-offset-hours"[^>]*step="any"/, 'fractional event offsets should remain valid');
  assert.match(html, /id="delete-event-button"[^>]*formnovalidate/, 'Delete should not validate unrelated event fields');
});

test('timeline snapping reaches hours and follows semantic levels', () => {
  assert.equal(timeline.snapHours(48), 1);
  assert.equal(timeline.snapHours(336), 24);
  assert.equal(timeline.snapHours(720), 168);
  assert.equal(timeline.snapHours(2160), 168);
  assert.equal(timeline.snapHours(5000), 168);
});

test('chart interpolation handles sampled series', () => {
  const points = [{ x: 0, y: 100 }, { x: 10, y: 200 }];
  assert.equal(chart.interpolate(points, 5), 150);
  assert.equal(chart.interpolate(points, -1), null);
});
