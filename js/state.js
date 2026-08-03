(function (root, factory) {
  var api = factory();
  root.IET = root.IET || {};
  root.IET.state = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var PROJECT_VERSION = 2;
  var EVENT_TYPES = ['injection', 'repeatInjection', 'forceSteady', 'forceInterval'];
  var DEFAULT_COLORS = ['#6750a4', '#006c4c', '#9c4146', '#00639a', '#755b00', '#815500'];

  function makeId(prefix) {
    if (typeof crypto !== 'undefined' && crypto.randomUUID) return prefix + '-' + crypto.randomUUID();
    return prefix + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 9);
  }

  function localMidnightIso() {
    var d = new Date();
    d.setHours(0, 0, 0, 0);
    return d.toISOString();
  }

  function browserTimeZone() {
    try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/Los_Angeles'; }
    catch (_) { return 'America/Los_Angeles'; }
  }

  function defaultEvents() {
    return [
      { id: 'example-steady', type: 'forceSteady', offsetHours: 0, doseMg: 1, intervalHours: 84, resetPrior: true },
      { id: 'example-dose-0', type: 'injection', offsetHours: 0, doseMg: 1 },
      { id: 'example-dose-1', type: 'injection', offsetHours: 84, doseMg: 1 },
      { id: 'example-dose-2', type: 'injection', offsetHours: 168, doseMg: 1 },
      { id: 'example-dose-3', type: 'injection', offsetHours: 252, doseMg: 1 }
    ];
  }

  function defaultControls() {
    return {
      constraints: [],
      targets: [],
      solver: {
        mode: 'finite',
        preset: 'balanced',
        doseStepMg: 0.05,
        maxEvaluations: 50000,
        weights: { undershoot: 1, overshoot: 1, totalDose: 0.12, injections: 0.08, variability: 0.25 }
      }
    };
  }

  function createDefaultProject() {
    return {
      version: PROJECT_VERSION,
      settings: {
        calibrationNumerator: 100,
        calibrationDenominator: 100,
        epoch: localMidnightIso(),
        timezone: browserTimeZone(),
        importTimezone: 'America/Los_Angeles',
        timeMode: 'calendar',
        viewStartHours: 0,
        viewEndHours: 336,
        yAxisMax: null,
        targetRange: { enabled: false, min: 100, max: 300 }
      },
      tracks: [{
        id: 'example-ev',
        name: 'Example EV — edit me',
        ester: 'ev',
        color: DEFAULT_COLORS[0],
        visible: true,
        events: defaultEvents()
      }],
      controls: defaultControls()
    };
  }

  function finite(value, min, max) {
    return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
  }

  function cleanEvent(input, index, errors) {
    var path = 'events[' + index + ']';
    if (!input || typeof input !== 'object' || EVENT_TYPES.indexOf(input.type) < 0) {
      errors.push(path + ' has an unsupported type.');
      return null;
    }
    if (!finite(input.offsetHours, -876000, 876000)) errors.push(path + '.offsetHours is invalid.');
    if (!finite(input.doseMg, 0.000001, 10000)) errors.push(path + '.doseMg is invalid.');
    var event = {
      id: typeof input.id === 'string' && input.id ? input.id : makeId('event'),
      type: input.type,
      offsetHours: input.offsetHours,
      doseMg: input.doseMg
    };
    if ((typeof input.generatedBySolver === 'string' && input.generatedBySolver) || input.generatedBySolver === true) event.generatedBySolver = input.generatedBySolver;
    if (typeof input.generatedGroupId === 'string' && input.generatedGroupId) event.generatedGroupId = input.generatedGroupId;
    if (input.type !== 'injection') {
      if (!finite(input.intervalHours, 0.01, 87600)) errors.push(path + '.intervalHours is invalid.');
      event.intervalHours = input.intervalHours;
      if (input.type !== 'repeatInjection') event.resetPrior = input.resetPrior !== false;
    }
    if (input.type === 'forceInterval') {
      if (!Number.isInteger(input.cycles) || input.cycles < 1 || input.cycles > 1000) errors.push(path + '.cycles must be an integer from 1 to 1000.');
      event.cycles = input.cycles;
    }
    if (input.type === 'repeatInjection') {
      if (!Number.isInteger(input.count) || input.count < 1 || input.count > 1000) errors.push(path + '.count must be an integer from 1 to 1000.');
      event.count = input.count;
    }
    return event;
  }

  function migrateProject(input) {
    if (!input || typeof input !== 'object') return input;
    if (input.version !== 1) return input;
    var migrated = JSON.parse(JSON.stringify(input));
    migrated.version = PROJECT_VERSION;
    migrated.controls = defaultControls();
    return migrated;
  }

  function cleanControls(input, tracks, errors) {
    var controls = input && typeof input === 'object' ? input : defaultControls();
    var trackIds = Object.create(null);
    tracks.forEach(function (track) { trackIds[track.id] = true; });
    var seen = Object.create(null);

    function baseSpan(span, path, type) {
      if (!span || typeof span !== 'object') { errors.push(path + ' is invalid.'); return null; }
      var id = typeof span.id === 'string' && span.id ? span.id : makeId(type);
      if (seen[id]) errors.push('Control span IDs must be unique.');
      seen[id] = true;
      if (!finite(span.startHours, -876000, 876000) || !finite(span.endHours, -876000, 876000) || span.endHours <= span.startHours) {
        errors.push(path + ' needs a valid start before its end.');
      }
      return { id: id, type: type, startHours: span.startHours, endHours: span.endHours, enabled: span.enabled !== false };
    }

    var constraints = Array.isArray(controls.constraints) ? controls.constraints.map(function (span, index) {
      var path = 'controls.constraints[' + index + ']';
      var result = baseSpan(span, path, 'constraint');
      if (!result) return null;
      if (!trackIds[span.trackId]) errors.push(path + '.trackId does not reference a project track.');
      if (!finite(span.minDoseMg, 0.000001, 10000) || !finite(span.maxDoseMg, 0.000001, 10000) || span.maxDoseMg < span.minDoseMg) errors.push(path + ' has an invalid dose range.');
      if (!Number.isInteger(span.minInjections) || !Number.isInteger(span.maxInjections) || span.minInjections < 1 || span.maxInjections < span.minInjections || span.maxInjections > 100) errors.push(path + ' has an invalid injection-count range.');
      if (!finite(span.minSpacingHours, 0, 87600)) errors.push(path + '.minSpacingHours is invalid.');
      if ([1, 6, 12, 24, 168].indexOf(span.snapHours) < 0) errors.push(path + '.snapHours is invalid.');
      result.trackId = span.trackId;
      result.minDoseMg = span.minDoseMg;
      result.maxDoseMg = span.maxDoseMg;
      result.minInjections = span.minInjections;
      result.maxInjections = span.maxInjections;
      result.minSpacingHours = span.minSpacingHours;
      result.snapHours = span.snapHours;
      return result;
    }).filter(Boolean) : [];
    if (!Array.isArray(controls.constraints)) errors.push('controls.constraints must be an array.');

    var targets = Array.isArray(controls.targets) ? controls.targets.map(function (span, index) {
      var path = 'controls.targets[' + index + ']';
      var result = baseSpan(span, path, 'target');
      if (!result) return null;
      if (!finite(span.minPgMl, 0, 1000000) || !finite(span.maxPgMl, 0, 1000000) || span.maxPgMl <= span.minPgMl) errors.push(path + ' has an invalid concentration band.');
      result.minPgMl = span.minPgMl;
      result.maxPgMl = span.maxPgMl;
      result.hard = !!span.hard;
      return result;
    }).filter(Boolean) : [];
    if (!Array.isArray(controls.targets)) errors.push('controls.targets must be an array.');

    var solver = controls.solver || {};
    var weights = solver.weights || {};
    if (solver.mode !== 'steady' && solver.mode !== 'finite') errors.push('Solver mode is invalid.');
    if (!finite(solver.doseStepMg, 0.001, 1000)) errors.push('Solver dose step is invalid.');
    if (!Number.isInteger(solver.maxEvaluations) || solver.maxEvaluations < 10 || solver.maxEvaluations > 1000000) errors.push('Solver evaluation cap is invalid.');
    ['undershoot', 'overshoot', 'totalDose', 'injections', 'variability'].forEach(function (key) {
      if (!finite(weights[key], 0, 1000000)) errors.push('Solver weight ' + key + ' is invalid.');
    });
    return {
      constraints: constraints,
      targets: targets,
      solver: {
        mode: solver.mode,
        preset: typeof solver.preset === 'string' ? solver.preset : 'custom',
        doseStepMg: solver.doseStepMg,
        maxEvaluations: solver.maxEvaluations,
        weights: {
          undershoot: weights.undershoot, overshoot: weights.overshoot,
          totalDose: weights.totalDose, injections: weights.injections,
          variability: weights.variability
        }
      }
    };
  }

  function validateProject(input) {
    var errors = [];
    if (!input || typeof input !== 'object') return { valid: false, errors: ['Project must be a JSON object.'], project: null };
    input = migrateProject(input);
    if (input.version !== PROJECT_VERSION) errors.push('Unsupported project version.');
    var s = input.settings || {};
    if (!finite(s.calibrationNumerator, 0.000001, 1000000)) errors.push('Calibration numerator is invalid.');
    if (!finite(s.calibrationDenominator, 0.000001, 1000000)) errors.push('Calibration denominator is invalid.');
    if (!Number.isFinite(Date.parse(s.epoch))) errors.push('Project epoch is invalid.');
    if (s.timeMode !== 'relative' && s.timeMode !== 'calendar') errors.push('Time mode is invalid.');
    if (!finite(s.viewStartHours, -876000, 876000) || !finite(s.viewEndHours, -876000, 876000) || s.viewEndHours <= s.viewStartHours) {
      errors.push('Visible timeline range is invalid.');
    }
    if (s.yAxisMax !== null && !finite(s.yAxisMax, 1, 1000000)) errors.push('Y-axis maximum is invalid.');
    var target = s.targetRange || {};
    if (target.enabled && (!finite(target.min, 0, 1000000) || !finite(target.max, 0, 1000000) || target.max <= target.min)) {
      errors.push('Enabled target range needs a valid minimum below its maximum.');
    }

    if (!Array.isArray(input.tracks) || input.tracks.length < 1 || input.tracks.length > 30) errors.push('Project must contain 1–30 tracks.');
    var seenIds = Object.create(null);
    var tracks = Array.isArray(input.tracks) ? input.tracks.map(function (track, trackIndex) {
      var path = 'tracks[' + trackIndex + ']';
      if (!track || typeof track !== 'object') { errors.push(path + ' is invalid.'); return null; }
      var id = typeof track.id === 'string' && track.id ? track.id : makeId('track');
      if (seenIds[id]) errors.push('Track IDs must be unique.');
      seenIds[id] = true;
      if (typeof track.name !== 'string' || !track.name.trim() || track.name.length > 80) errors.push(path + '.name is invalid.');
      if (['eb', 'ev', 'ec_o', 'ec_s', 'een', 'eu', 'pep'].indexOf(track.ester) < 0) errors.push(path + '.ester is invalid.');
      if (typeof track.color !== 'string' || !/^#[0-9a-f]{6}$/i.test(track.color)) errors.push(path + '.color is invalid.');
      if (!Array.isArray(track.events) || track.events.length > 5000) errors.push(path + '.events is invalid.');
      var events = Array.isArray(track.events) ? track.events.map(function (event, i) { return cleanEvent(event, i, errors); }).filter(Boolean) : [];
      var resetAt = Object.create(null);
      events.forEach(function (event) {
        if ((event.type === 'forceSteady' || event.type === 'forceInterval') && event.resetPrior) {
          var key = event.offsetHours.toFixed(6);
          if (resetAt[key]) errors.push(path + ' has multiple resetting force events at the same time.');
          resetAt[key] = true;
        }
      });
      events.sort(function (a, b) { return a.offsetHours - b.offsetHours || a.id.localeCompare(b.id); });
      return {
        id: id,
        name: track.name.trim(),
        ester: track.ester,
        color: track.color,
        visible: track.visible !== false,
        events: events
      };
    }).filter(Boolean) : [];

    var cleanedControls = cleanControls(input.controls, tracks, errors);
    var project = {
      version: PROJECT_VERSION,
      settings: {
        calibrationNumerator: s.calibrationNumerator,
        calibrationDenominator: s.calibrationDenominator,
        epoch: s.epoch,
        timezone: typeof s.timezone === 'string' && s.timezone ? s.timezone : browserTimeZone(),
        importTimezone: typeof s.importTimezone === 'string' && s.importTimezone ? s.importTimezone : 'America/Los_Angeles',
        timeMode: s.timeMode,
        viewStartHours: s.viewStartHours,
        viewEndHours: s.viewEndHours,
        yAxisMax: s.yAxisMax === null ? null : s.yAxisMax,
        targetRange: { enabled: !!target.enabled, min: target.min == null ? null : target.min, max: target.max == null ? null : target.max }
      },
      tracks: tracks,
      controls: cleanedControls
    };
    return { valid: errors.length === 0, errors: errors, project: errors.length ? null : project };
  }

  function clone(project) { return JSON.parse(JSON.stringify(project)); }
  function nextColor(index) { return DEFAULT_COLORS[index % DEFAULT_COLORS.length]; }

  return {
    PROJECT_VERSION: PROJECT_VERSION,
    EVENT_TYPES: EVENT_TYPES.slice(),
    createDefaultProject: createDefaultProject,
    defaultControls: defaultControls,
    migrateProject: migrateProject,
    validateProject: validateProject,
    makeId: makeId,
    clone: clone,
    nextColor: nextColor
  };
});
