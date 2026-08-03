'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const EsterData = require('../js/ester-data.js');
const Simulation = require('../js/simulation.js');

function closeTo(actual, expected, relativeTolerance = 1e-10) {
  const scale = Math.max(1, Math.abs(expected));
  assert.ok(
    Math.abs(actual - expected) <= relativeTolerance * scale,
    `${actual} is not within ${relativeTolerance} relative tolerance of ${expected}`
  );
}

function injection(id, offsetHours, doseMg) {
  return { id, type: 'injection', offsetHours, doseMg };
}

function finiteForce(id, offsetHours, doseMg, intervalHours, cycles, resetPrior) {
  return { id, type: 'forceInterval', offsetHours, doseMg, intervalHours, cycles, resetPrior };
}

function repeatInjection(id, offsetHours, doseMg, intervalHours, count) {
  return { id, type: 'repeatInjection', offsetHours, doseMg, intervalHours, count };
}

function track(events) {
  return { id: 'track', name: 'EV', ester: 'ev', visible: true, events };
}

test('exports the append-only supported ester set and excludes disabled EDP', () => {
  assert.deepEqual(
    EsterData.PERSISTENT_ESTER_LIST,
    ['eb', 'ev', 'ec_o', 'ec_s', 'een', 'eu', 'pep']
  );
  assert.equal(EsterData.ESTERS.edp, undefined);
  assert.throws(() => EsterData.getEster('edp'), /Unsupported ester/);
});

test('representative one-day 5 mg curve values match the supplied v3c coefficients', () => {
  const expected = {
    eb: 894.6554669901549,
    ev: 210.0715089540382,
    ec_o: 48.21649272918434,
    ec_s: 238.46773657410233,
    een: 22.007184235208673,
    eu: 16.638063834473307,
    pep: 0.7933398078641398
  };

  Object.entries(expected).forEach(([esterKey, concentration]) => {
    closeTo(Simulation.impulseAtHours(esterKey, 24, 5), concentration);
    assert.equal(Simulation.impulseAtHours(esterKey, -1, 5), 0);
  });
});

test('single-dose response is dose-linear and calibration is concentration-only', () => {
  const rawOneMg = Simulation.impulseAtHours('ev', 36, 1);
  closeTo(Simulation.impulseAtHours('ev', 36, 3.75), rawOneMg * 3.75);

  const dose = injection('dose', 0, 3.75);
  const uncalibrated = Simulation.evaluateTrack(track([dose]), 36, 1);
  const calibrated = Simulation.evaluateTrack(track([dose]), 36, { numerator: 432, denominator: 200 });
  closeTo(uncalibrated, rawOneMg * 3.75);
  closeTo(calibrated, uncalibrated * 432 / 200);
  assert.equal(dose.doseMg, 3.75, 'evaluation must not flatten or mutate the displayed dose');
});

test('steady-state seed converges by relative trough change and respects its cap', () => {
  const result = Simulation.calculateSteadyStateDoseCount('ev', 84);
  assert.deepEqual(
    { doseCount: result.doseCount, converged: result.converged },
    { doseCount: 12, converged: true }
  );
  assert.ok(result.relativeChange < 0.0001);

  const capped = Simulation.calculateSteadyStateDoseCount('eu', 84, { maxDoses: 3 });
  assert.equal(capped.doseCount, 3);
  assert.equal(capped.converged, false);
});

test('steady-state force seeds historical doses but does not inject at its anchor', () => {
  const event = {
    id: 'steady',
    type: 'forceSteady',
    offsetHours: 100,
    doseMg: 1,
    intervalHours: 84,
    resetPrior: true
  };
  const compiled = Simulation.compileTrack(track([event]));
  const count = Simulation.calculateSteadyStateDoseCount('ev', 84).doseCount;
  assert.equal(compiled.events[0].doseTimes.length, count);
  assert.equal(compiled.events[0].doseTimes.at(-1), 100 - 84 * count);

  let expectedAtAnchor = 0;
  for (let i = 1; i <= count; i += 1) {
    expectedAtAnchor += Simulation.impulseAtHours('ev', 84 * i, 1);
  }
  closeTo(Simulation.evaluateTrack(track([event]), 100, 1), expectedAtAnchor);
});

test('EV 5 mg every 7 days reproduces the expected uncalibrated steady-state cycle', () => {
  const steadyCycle = track([
    {
      id: 'steady-history',
      type: 'forceSteady',
      offsetHours: 0,
      doseMg: 5,
      intervalHours: 168,
      resetPrior: true
    },
    injection('cycle-dose', 0, 5)
  ]);
  let trough = Infinity;
  let peak = -Infinity;
  for (let timeHours = 0; timeHours <= 168; timeHours += 0.1) {
    const concentration = Simulation.evaluateTrack(steadyCycle, timeHours, 1);
    trough = Math.min(trough, concentration);
    peak = Math.max(peak, concentration);
  }

  // Acceptance values from the supplied reference model are approximately
  // 140 pg/mL trough and 380 pg/mL peak (dense sampling gives ~142 and ~384).
  assert.ok(trough >= 130 && trough <= 150, `unexpected trough: ${trough}`);
  assert.ok(peak >= 360 && peak <= 400, `unexpected peak: ${peak}`);
  closeTo(
    Simulation.evaluateTrack(steadyCycle, 168, 1),
    Simulation.evaluateTrack(steadyCycle, 0, 1),
    0.0001
  );
});

test('finite force seeds exactly N prior cycles ending one interval before its anchor', () => {
  const event = finiteForce('finite', 240, 2, 72, 3, true);
  const compiled = Simulation.compileTrack(track([event]));
  assert.deepEqual(compiled.events[0].doseTimes, [168, 96, 24]);

  const expected = [72, 144, 216].reduce(
    (sum, age) => sum + Simulation.impulseAtHours('ev', age, 2),
    0
  );
  closeTo(Simulation.evaluateCompiledTrack(compiled, 240, 1), expected);
});

test('repeated injection applies exactly N doses starting at its anchor', () => {
  const event = repeatInjection('repeat', 24, 1.5, 72, 3);
  const compiled = Simulation.compileTrack(track([event]));
  assert.deepEqual(compiled.events[0].doseTimes, [24, 96, 168]);
  closeTo(Simulation.evaluateCompiledTrack(compiled, 120, 1),
    Simulation.impulseAtHours('ev', 96, 1.5) + Simulation.impulseAtHours('ev', 24, 1.5));
  assert.throws(() => Simulation.compileTrack(track([
    repeatInjection('bad', 0, 1, 84, 0)
  ])), /integer from 1 to 1000/);
});

test('sampling retains every repeated-injection dose time', () => {
  const sampled = Simulation.sampleTrack(track([
    repeatInjection('repeat', 7.3, 1, 31.1, 3)
  ]), 0, 100, { calibration: 1, stepHours: 24, maxPoints: 100 });
  assert.deepEqual([7.3, 38.4, 69.5].map(time => sampled.points.some(point => Math.abs(point.timeHours - time) < 1e-9)), [true, true, true]);
});

test('resetting force removes earlier contributions only from its anchor onward', () => {
  const oldDose = injection('old', 0, 2);
  const reset = finiteForce('reset', 48, 1, 84, 2, true);
  const resetTrack = track([oldDose, reset]);

  closeTo(
    Simulation.evaluateTrack(resetTrack, 47, 1),
    Simulation.impulseAtHours('ev', 47, 2)
  );
  const expectedAfter = Simulation.impulseAtHours('ev', 108, 1) +
    Simulation.impulseAtHours('ev', 192, 1);
  closeTo(Simulation.evaluateTrack(resetTrack, 72, 1), expectedAfter);
});

test('stacking force retains earlier contributions', () => {
  const events = [
    injection('old', 0, 2),
    finiteForce('stack', 48, 1, 84, 2, false)
  ];
  const expected = Simulation.impulseAtHours('ev', 72, 2) +
    Simulation.impulseAtHours('ev', 108, 1) +
    Simulation.impulseAtHours('ev', 192, 1);
  closeTo(Simulation.evaluateTrack(track(events), 72, 1), expected);
});

test('same-time ordering is reset, stacking force, then injection regardless of source order', () => {
  const events = [
    injection('old', 0, 9),
    injection('same-dose', 48, 3),
    finiteForce('same-stack', 48, 2, 84, 1, false),
    finiteForce('same-reset', 48, 1, 84, 1, true)
  ];
  const compiled = Simulation.compileTrack(track(events));
  assert.deepEqual(compiled.events.map(event => event.id), [
    'old', 'same-reset', 'same-stack', 'same-dose'
  ]);

  const expected = Simulation.impulseAtHours('ev', 108, 1) +
    Simulation.impulseAtHours('ev', 108, 2) +
    Simulation.impulseAtHours('ev', 24, 3);
  closeTo(Simulation.evaluateCompiledTrack(compiled, 72, 1), expected);
});

test('multiple resetting force events at one timestamp are rejected', () => {
  assert.throws(() => Simulation.compileTrack(track([
    finiteForce('a', 0, 1, 84, 1, true),
    finiteForce('b', 0, 1, 84, 2, true)
  ])), /Only one resetting force event/);
});

test('approved dashed force type aliases remain import-compatible', () => {
  const dashed = finiteForce('alias', 0, 1, 84, 1, false);
  dashed.type = 'force-intervalled-dose';
  assert.equal(Simulation.compileTrack(track([dashed])).events[0].type, 'forceInterval');
});

test('project evaluation uses calibration settings and returns every track', () => {
  const project = {
    settings: { calibrationNumerator: 3, calibrationDenominator: 2 },
    tracks: [track([injection('a', 0, 1)]), { ...track([injection('b', 0, 2)]), id: 'other' }]
  };
  const values = Simulation.evaluateProject(project, 24);
  assert.deepEqual(values.map(value => value.trackId), ['track', 'other']);
  closeTo(values[0].concentration, Simulation.impulseAtHours('ev', 24, 1) * 1.5);
  closeTo(values[1].concentration, Simulation.impulseAtHours('ev', 24, 2) * 1.5);
});

test('adaptive sampling selects a span-appropriate step and retains event anchors', () => {
  const shortStep = Simulation.chooseSamplingStep(0, 24, { widthPixels: 1200 });
  const longStep = Simulation.chooseSamplingStep(0, 24 * 365, { widthPixels: 600 });
  assert.ok(shortStep < longStep);

  const sampled = Simulation.sampleTrack(
    track([injection('off-grid', 7.3, 1)]),
    0,
    24,
    { calibration: 1, widthPixels: 100, maxPoints: 200 }
  );
  assert.ok(sampled.points.some(point => point.timeHours === 7.3));
  assert.equal(sampled.points[0].timeHours, 0);
  assert.equal(sampled.points[0].x, sampled.points[0].timeHours);
  assert.equal(sampled.points[0].y, sampled.points[0].concentration);
  assert.equal(sampled.points.at(-1).timeHours, 24);
  assert.ok(sampled.points.length <= 200);
});

test('sampleProject emits series in the chart module interface', () => {
  const sourceTrack = track([injection('dose', 0, 1)]);
  const series = Simulation.sampleProject(
    { settings: { calibrationNumerator: 1, calibrationDenominator: 1 }, tracks: [sourceTrack] },
    0,
    24
  );
  assert.equal(series[0].track, sourceTrack);
  assert.ok(Number.isFinite(series[0].points[0].x));
  assert.ok(Number.isFinite(series[0].points[0].y));
});

test('classic scripts expose the same APIs on window.IET without a module loader', () => {
  const context = vm.createContext({});
  const esterSource = fs.readFileSync(path.join(__dirname, '../js/ester-data.js'), 'utf8');
  const simulationSource = fs.readFileSync(path.join(__dirname, '../js/simulation.js'), 'utf8');
  vm.runInContext(esterSource, context);
  vm.runInContext(simulationSource, context);
  assert.equal(typeof context.IET.EsterData.getEster, 'function');
  assert.equal(typeof context.IET.Simulation.sampleProject, 'function');
  assert.equal(context.IET.EsterData.getEster('ev').shortName, 'EV');
});
