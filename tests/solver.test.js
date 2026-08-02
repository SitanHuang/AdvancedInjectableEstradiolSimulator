'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Solver = require('../js/solver.js');

function fixture(calibration = 1) {
  return {
    project: {
      version: 2,
      settings: { calibrationNumerator: calibration, calibrationDenominator: 1 },
      tracks: [{ id: 'ev', name: 'EV', ester: 'ev', color: '#6750a4', visible: true, events: [] }]
    },
    constraints: [{
      id: 'c', type: 'constraint', enabled: true, startHours: 0, endHours: 336,
      trackId: 'ev', minDoseMg: 0.5, maxDoseMg: 1, minInjections: 2,
      maxInjections: 5, minSpacingHours: 24, snapHours: 12,
      minIntervalHours: 72, maxIntervalHours: 168
    }],
    targets: [{ id: 't', type: 'target', enabled: true, startHours: 0, endHours: 336, minPgMl: 25, maxPgMl: 600, hard: false }]
  };
}

test('validates canonical constraints/targets and project controls object', () => {
  const f = fixture();
  const parsed = Solver.validateControls({ constraints: f.constraints, targets: f.targets });
  assert.equal(parsed.constraints[0].minInjectionCount, 2);
  assert.equal(parsed.targets[0].maxPgMl, 600);
  assert.throws(() => Solver.validateConstraint({ ...f.constraints[0], endHours: 0 }), /range/);
  assert.throws(() => Solver.validateTarget({ ...f.targets[0], maxPgMl: 20 }), /band/);
});

test('cost components distinguish under/over, reject hard misses and include regimen costs', () => {
  const candidate = { events: [{ type: 'injection', doseMg: 1 }, { type: 'injection', doseMg: 2 }] };
  const target = { minPgMl: 100, maxPgMl: 200, hard: false };
  const cost = Solver.calculateCost([
    { concentration: 50, target, weightHours: 1 },
    { concentration: 250, target, weightHours: 1 }
  ], candidate, Solver.DEFAULT_WEIGHTS, { totalDoseMg: 6, injectionCount: 4 });
  assert.equal(cost.raw.undershoot, 0.25);
  assert.equal(cost.raw.overshoot, 0.25);
  assert.equal(cost.raw.totalDose, 0.5);
  assert.equal(cost.raw.injections, 0.5);
  const rejected = Solver.calculateCost([{ concentration: 50, target: { ...target, hard: true } }], candidate);
  assert.equal(rejected.rejected, true);
  assert.equal(rejected.total, Infinity);
});

test('steady state search enumerates deterministic half-day intervals and ranks candidates', () => {
  const f = fixture();
  const result = Solver.solveSteadyState({ ...f, settings: { doseStepMg: 0.25, evaluationLimit: 100, resultLimit: 5 } });
  assert.ok(result.evaluations > 0);
  assert.ok(result.candidates.length <= 5);
  result.candidates.forEach(candidate => {
    assert.equal(candidate.intervalHours % 12, 0);
    assert.equal(candidate.label, 'candidate simulation');
    assert.ok(Number.isFinite(candidate.metrics.meanPgMl));
  });
  const again = Solver.solveSteadyState({ ...f, settings: { doseStepMg: 0.25, evaluationLimit: 100, resultLimit: 5 } });
  assert.deepEqual(result.candidates.map(c => [c.intervalHours, c.doseMg, c.cost.total]), again.candidates.map(c => [c.intervalHours, c.doseMg, c.cost.total]));
});

test('finite search is deterministic, respects snap/spacing and enforces evaluation cap', () => {
  const f = fixture();
  const options = { ...f, settings: { doseStepMg: 0.25, evaluationLimit: 80, resultLimit: 5, beamWidth: 8 } };
  const first = Solver.solveFinite(options);
  const second = Solver.solveFinite(options);
  assert.equal(first.evaluations, 80);
  assert.equal(first.exhausted, true);
  assert.deepEqual(first.candidates.map(c => c.events.map(e => [e.offsetHours, e.doseMg])), second.candidates.map(c => c.events.map(e => [e.offsetHours, e.doseMg])));
  first.candidates.forEach(c => assert.equal(Solver.validFiniteEvents(c.events, Solver.validateControls({ constraints: f.constraints, targets: f.targets }).constraints), true));
});

test('evaluation uses project calibration and ignores resetting existing events', () => {
  const f1 = fixture(1);
  const f2 = fixture(2);
  const events = [{ id: 'e', type: 'injection', offsetHours: 0, doseMg: 1, trackId: 'ev' }];
  const one = Solver.evaluateEvents(f1.project, 'ev', events, f1.targets);
  const two = Solver.evaluateEvents(f2.project, 'ev', events, f2.targets);
  const index = one.findIndex(point => point.concentration > 0);
  assert.ok(index >= 0);
  assert.ok(Math.abs(two[index].concentration - one[index].concentration * 2) < 1e-8);
  f1.project.tracks[0].events.push({ id: 'reset', type: 'forceSteady', offsetHours: 0, doseMg: 99, intervalHours: 84, resetPrior: true });
  assert.deepEqual(Solver.evaluateEvents(f1.project, 'ev', events, f1.targets).map(p => p.concentration), one.map(p => p.concentration));
});

test('cancellation and atomic candidate application are reversible', async () => {
  const f = fixture();
  const signal = Solver.createCancellationToken();
  signal.cancel();
  const cancelled = await Solver.solveAsync({ ...f, mode: 'finite', signal });
  assert.equal(cancelled.cancelled, true);
  assert.equal(cancelled.evaluations, 0);

  const track = f.project.tracks[0];
  track.events = [{ id: 'user', type: 'injection', offsetHours: -24, doseMg: 1 }];
  const candidate = {
    trackId: 'ev', events: [{ id: 'generated', type: 'injection', offsetHours: 24, doseMg: 0.5, trackId: 'ev', generatedBySolver: true, generatedGroupId: 'g' }]
  };
  const command = Solver.candidateCommand(f.project, candidate);
  command.apply();
  assert.deepEqual(track.events.map(e => e.id), ['user', 'generated']);
  assert.equal(track.events[1].trackId, undefined);
  command.revert();
  assert.deepEqual(track.events.map(e => e.id), ['user']);
});

test('async search yields progress and can be cancelled between chunks', async () => {
  const f = fixture();
  const signal = Solver.createCancellationToken();
  let progressCalls = 0;
  const result = await Solver.solveAsync({
    ...f,
    mode: 'finite',
    signal,
    chunkSize: 1,
    settings: { doseStepMg: 0.05, evaluationLimit: 500, resultLimit: 5, beamWidth: 12 },
    onProgress(progress) {
      progressCalls += 1;
      if (!progress.done && progress.evaluations >= 3) signal.cancel();
    }
  });
  assert.equal(result.cancelled, true);
  assert.ok(result.evaluations >= 3 && result.evaluations < 500);
  assert.ok(progressCalls >= 2);
});

test('classic script exposes IET.solver', () => {
  assert.equal(globalThis.IET.solver, Solver);
  assert.equal(globalThis.IET.Solver, Solver);
});
