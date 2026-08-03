'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const state = require('../js/state.js');

test('default project uses EV and the requested 1 mg / 3.5 day regimen', () => {
  const project = state.createDefaultProject();
  assert.equal(project.version, 2);
  assert.equal(project.settings.timeMode, 'calendar');
  assert.equal(project.tracks[0].ester, 'ev');
  assert.equal(project.controls.solver.mode, 'finite');
  const seed = project.tracks[0].events.find(event => event.type === 'forceSteady');
  assert.equal(seed.doseMg, 1);
  assert.equal(seed.intervalHours, 84);
  assert.equal(project.settings.calibrationNumerator / project.settings.calibrationDenominator, 432 / 200);
});

test('v1 projects migrate to v2 with empty solver controls', () => {
  const legacy = state.createDefaultProject();
  legacy.version = 1;
  delete legacy.controls;
  legacy.settings.timeMode = 'relative';
  const checked = state.validateProject(legacy);
  assert.equal(checked.valid, true, checked.errors.join('\n'));
  assert.equal(checked.project.version, 2);
  assert.deepEqual(checked.project.controls.constraints, []);
  assert.equal(checked.project.settings.timeMode, 'relative');
});

test('project validation round-trips a valid project', () => {
  const checked = state.validateProject(state.createDefaultProject());
  assert.equal(checked.valid, true, checked.errors.join('\n'));
  assert.equal(checked.project.tracks[0].events.length, 5);
});

test('project validation preserves repeated injection schedules', () => {
  const project = state.createDefaultProject();
  project.tracks[0].events.push({
    id: 'repeat', type: 'repeatInjection', offsetHours: 24, doseMg: 1.2,
    intervalHours: 72, count: 5
  });
  const checked = state.validateProject(project);
  assert.equal(checked.valid, true, checked.errors.join('\n'));
  const repeat = checked.project.tracks[0].events.find(event => event.id === 'repeat');
  assert.deepEqual(repeat, {
    id: 'repeat', type: 'repeatInjection', offsetHours: 24, doseMg: 1.2,
    intervalHours: 72, count: 5
  });
});

test('project validation rejects invalid ranges and duplicate resets', () => {
  const project = state.createDefaultProject();
  project.settings.viewEndHours = project.settings.viewStartHours;
  project.tracks[0].events.push({
    id: 'second-reset', type: 'forceInterval', offsetHours: 0, doseMg: 1,
    intervalHours: 84, cycles: 3, resetPrior: true
  });
  const checked = state.validateProject(project);
  assert.equal(checked.valid, false);
  assert.match(checked.errors.join(' '), /range|multiple resetting/i);
});

test('project validation preserves valid constraint and target spans', () => {
  const project = state.createDefaultProject();
  project.controls.constraints.push({
    id: 'window', type: 'constraint', startHours: 0, endHours: 168,
    trackId: 'example-ev', minDoseMg: 0.5, maxDoseMg: 2,
    minInjections: 1, maxInjections: 4, minSpacingHours: 24,
    snapHours: 1, enabled: true
  });
  project.controls.targets.push({
    id: 'target', type: 'target', startHours: 24, endHours: 144,
    minPgMl: 100, maxPgMl: 300, hard: false, enabled: true
  });
  const checked = state.validateProject(project);
  assert.equal(checked.valid, true, checked.errors.join('\n'));
  assert.equal(checked.project.controls.constraints[0].trackId, 'example-ev');
  assert.equal(checked.project.controls.targets[0].minPgMl, 100);
});
