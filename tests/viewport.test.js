'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const timeline = require('../js/timeline.js');
const chart = require('../js/chart.js');

const settings = {
  epoch: '2026-08-02T07:00:00.000Z', // Sunday midnight in Los Angeles
  timezone: 'America/Los_Angeles',
  timeMode: 'calendar'
};

test('semantic grid zooms only through week, day, and hour levels', () => {
  assert.equal(timeline.gridLevel(2400, 720), 'week');
  assert.equal(timeline.gridLevel(336, 720), 'day');
  assert.equal(timeline.gridLevel(48, 720), 'hour');
  assert.equal(timeline.snapHours(2400, 720), 168);
  assert.equal(timeline.snapHours(336, 720), 24);
  assert.equal(timeline.snapHours(48, 720), 1);
  assert.equal(timeline.snap(3.4, 0.25), 3); // precision never becomes finer than one hour
});

test('week ticks are calendar aligned to Monday and carry weekday labels', () => {
  const ticks = timeline.calendarTicks(settings, 0, 2400, 720);
  assert.ok(ticks.length > 4);
  assert.ok(ticks.every(tick => tick.level === 'week' && tick.major));
  assert.ok(ticks.every(tick => /^Mon\b/.test(tick.label)));
  assert.equal(ticks[0].time, 24);
  assert.equal(ticks[1].time - ticks[0].time, 168);
});

test('day ticks use weekdays and preserve local midnight across DST', () => {
  const fallBack = {
    epoch: '2026-10-31T07:00:00.000Z',
    timezone: 'America/Los_Angeles',
    timeMode: 'calendar'
  };
  const ticks = timeline.calendarTicks(fallBack, 0, 96, 320);
  assert.deepEqual(ticks.slice(0, 4).map(tick => tick.time), [0, 24, 49, 73]);
  assert.ok(ticks.every(tick => /^(Sat|Sun|Mon|Tue|Wed|Thu|Fri)\b/.test(tick.label)));
});

test('hour level draws every hour while labeling semantic six-hour marks', () => {
  const ticks = timeline.calendarTicks(settings, 0, 24, 720);
  assert.equal(ticks.length, 25);
  assert.deepEqual(ticks.slice(0, 4).map(tick => tick.time), [0, 1, 2, 3]);
  assert.ok(ticks.filter(tick => tick.major).every(tick => /^(Sun|Mon)\b/.test(tick.label)));
});

test('calendar callouts always include a weekday', () => {
  assert.match(chart.formatTime(settings, 24, false), /^Mon\b/);
  assert.match(chart.formatTime(settings, 33, true), /^Mon\b/);
});
