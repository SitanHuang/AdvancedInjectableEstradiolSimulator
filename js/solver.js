/* Candidate-regimen search. Results are simulations, not medical advice. */
(function (root, factory) {
  'use strict';
  var simulation = root.IET && (root.IET.Simulation || root.IET.simulation);
  if (typeof module === 'object' && module.exports) simulation = require('./simulation.js');
  var api = factory(simulation);
  root.IET = root.IET || {};
  root.IET.solver = api;
  root.IET.Solver = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
}(typeof globalThis !== 'undefined' ? globalThis : this, function (Simulation) {
  'use strict';

  if (!Simulation) throw new Error('IET.Simulation must be loaded before IET.solver');

  var DEFAULT_WEIGHTS = Object.freeze({ undershoot: 1, overshoot: 1, totalDose: 0.12, injections: 0.08, variability: 0.25 });
  var WEIGHT_PRESETS = Object.freeze({
    balanced: DEFAULT_WEIGHTS,
    stayInRange: Object.freeze({ undershoot: 3, overshoot: 3, totalDose: 0.05, injections: 0.05, variability: 0.5 }),
    fewerInjections: Object.freeze({ undershoot: 1, overshoot: 1, totalDose: 0.08, injections: 1.5, variability: 0.2 }),
    lowerTotalDose: Object.freeze({ undershoot: 1, overshoot: 1, totalDose: 1.5, injections: 0.05, variability: 0.2 })
  });
  var DEFAULT_SETTINGS = Object.freeze({ doseStepMg: 0.05, intervalStepHours: 12, evaluationLimit: 50000, resultLimit: 5, beamWidth: 24 });

  function finite(value, min, max) { return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max; }
  function clone(value) { return JSON.parse(JSON.stringify(value)); }
  function round(value, step) { return Math.round(value / step) * step; }
  function ceilStep(value, step) { return Math.ceil((value - 1e-9) / step) * step; }
  function floorStep(value, step) { return Math.floor((value + 1e-9) / step) * step; }
  function number(input, names) {
    for (var i = 0; i < names.length; i += 1) if (input[names[i]] !== undefined) return input[names[i]];
    return undefined;
  }
  function idOf(input, prefix, index) { return typeof input.id === 'string' && input.id ? input.id : prefix + '-' + (index + 1); }

  function validateConstraint(input, index) {
    index = index || 0;
    if (!input || typeof input !== 'object') throw new TypeError('constraint must be an object');
    var start = number(input, ['startHours', 'start']);
    var end = number(input, ['endHours', 'end']);
    var minDose = number(input, ['minDoseMg', 'doseMinMg', 'doseMg']);
    var maxDose = number(input, ['maxDoseMg', 'doseMaxMg', 'doseMg']);
    var minCount = number(input, ['minInjectionCount', 'minInjections']);
    var maxCount = number(input, ['maxInjectionCount', 'maxInjections']);
    var spacing = number(input, ['minSpacingHours', 'minimumSpacingHours']);
    var snapHours = number(input, ['snapHours', 'permittedSnapHours']);
    if (!finite(start, -876000, 876000) || !finite(end, -876000, 876000) || end <= start) throw new RangeError('constraint start/end range is invalid');
    if (!finite(minDose, 0.000001, 10000) || !finite(maxDose, minDose, 10000)) throw new RangeError('constraint dose range is invalid');
    if (minCount === undefined) minCount = 1;
    if (maxCount === undefined) maxCount = minCount;
    if (!Number.isInteger(minCount) || minCount < 1 || !Number.isInteger(maxCount) || maxCount < minCount || maxCount > 1000) {
      throw new RangeError('constraint injection count range is invalid');
    }
    if (spacing === undefined) spacing = 0;
    if (!finite(spacing, 0, 876000)) throw new RangeError('constraint minimum spacing is invalid');
    if (snapHours === undefined) snapHours = 1;
    if (!finite(snapHours, 0.000001, 876000)) throw new RangeError('constraint snap is invalid');
    var trackId = input.trackId || input.targetTrackId || input.seriesId;
    if (typeof trackId !== 'string' || !trackId) throw new RangeError('constraint target track is required');
    var result = {
      id: idOf(input, 'constraint', index), type: 'constraint', enabled: input.enabled !== false,
      startHours: start, endHours: end, trackId: trackId, ester: input.ester || input.esterKey,
      minDoseMg: minDose, maxDoseMg: maxDose, minInjectionCount: minCount,
      maxInjectionCount: maxCount, minSpacingHours: spacing, snapHours: snapHours
    };
    var intervalMin = number(input, ['minIntervalHours', 'intervalMinHours']);
    var intervalMax = number(input, ['maxIntervalHours', 'intervalMaxHours']);
    if (intervalMin !== undefined) {
      if (!finite(intervalMin, 0.000001, 876000)) throw new RangeError('constraint minimum interval is invalid');
      result.minIntervalHours = intervalMin;
    }
    if (intervalMax !== undefined) {
      if (!finite(intervalMax, intervalMin || 0.000001, 876000)) throw new RangeError('constraint maximum interval is invalid');
      result.maxIntervalHours = intervalMax;
    }
    return result;
  }

  function validateTarget(input, index) {
    index = index || 0;
    if (!input || typeof input !== 'object') throw new TypeError('target must be an object');
    var start = number(input, ['startHours', 'start']);
    var end = number(input, ['endHours', 'end']);
    var min = number(input, ['minPgMl', 'minConcentration', 'minimum']);
    var max = number(input, ['maxPgMl', 'maxConcentration', 'maximum']);
    if (!finite(start, -876000, 876000) || !finite(end, -876000, 876000) || end <= start) throw new RangeError('target start/end range is invalid');
    if (!finite(min, 0, 1000000) || !finite(max, min, 1000000) || max <= min) throw new RangeError('target concentration band is invalid');
    return {
      id: idOf(input, 'target', index), type: 'target', enabled: input.enabled !== false,
      startHours: start, endHours: end, minPgMl: min, maxPgMl: max,
      hard: input.hard === true, trackId: input.trackId || input.targetTrackId || null
    };
  }

  function validateControls(controls) {
    var constraints = [];
    var targets = [];
    var list = Array.isArray(controls) ? controls :
      (controls && typeof controls === 'object' ? (controls.constraints || []).concat(controls.targets || []) : []);
    list.forEach(function (control, index) {
      if (!control || control.enabled === false) return;
      if (control.type === 'constraint') constraints.push(validateConstraint(control, index));
      else if (control.type === 'target') targets.push(validateTarget(control, index));
      else throw new RangeError('Unsupported control type');
    });
    if (!constraints.length) throw new RangeError('At least one enabled constraint is required');
    if (!targets.length) throw new RangeError('At least one enabled target is required');
    return { constraints: constraints, targets: targets };
  }

  function normalizeWeights(input) {
    input = input || DEFAULT_WEIGHTS;
    var result = {};
    Object.keys(DEFAULT_WEIGHTS).forEach(function (key) {
      var value = input[key] === undefined ? DEFAULT_WEIGHTS[key] : Number(input[key]);
      if (!finite(value, 0, 1000000)) throw new RangeError(key + ' weight must be nonnegative');
      result[key] = value;
    });
    return result;
  }

  function targetSamples(targets) {
    var samples = [];
    targets.forEach(function (target) {
      // Never less dense than hourly; long spans additionally have at least 200 intervals.
      var intervals = Math.max(1, Math.ceil(target.endHours - target.startHours), 200);
      for (var i = 0; i <= intervals; i += 1) {
        samples.push({
          timeHours: target.startHours + (target.endHours - target.startHours) * i / intervals,
          target: target,
          weightHours: (target.endHours - target.startHours) / intervals
        });
      }
    });
    return samples;
  }

  function calibrationOf(project) {
    var settings = project && project.settings || {};
    return {
      numerator: settings.calibrationNumerator === undefined ? 432 : settings.calibrationNumerator,
      denominator: settings.calibrationDenominator === undefined ? 200 : settings.calibrationDenominator
    };
  }

  function findTrack(project, trackId) {
    if (!project || !Array.isArray(project.tracks)) throw new TypeError('project.tracks must be an array');
    for (var i = 0; i < project.tracks.length; i += 1) if (project.tracks[i].id === trackId) return project.tracks[i];
    throw new RangeError('Constraint target track does not exist: ' + trackId);
  }

  function evaluateEvents(project, trackId, candidateEvents, targets, evaluationEvents) {
    var source = findTrack(project, trackId);
    var baseEvents = (source.events || []).filter(function (event) { return event.resetPrior !== true; });
    var track = {
      id: source.id, name: source.name, ester: source.ester || source.esterKey,
      esterKey: source.esterKey || source.ester, visible: true,
      events: baseEvents.concat(evaluationEvents || candidateEvents)
    };
    var compiled = Simulation.compileTrack(track);
    var calibration = calibrationOf(project);
    return targetSamples(targets).map(function (sample) {
      return Object.assign({}, sample, { concentration: Simulation.evaluateCompiledTrack(compiled, sample.timeHours, calibration) });
    });
  }

  function calculateCost(samples, candidate, weights, normalization) {
    weights = normalizeWeights(weights);
    normalization = normalization || {};
    var weightedHours = 0;
    var under = 0;
    var over = 0;
    var values = [];
    var inRangeHours = 0;
    var hardViolation = false;
    samples.forEach(function (sample) {
      var width = Math.max(1, sample.target.maxPgMl - sample.target.minPgMl);
      var w = sample.weightHours || 1;
      weightedHours += w;
      values.push(sample.concentration);
      if (sample.concentration < sample.target.minPgMl) under += (sample.target.minPgMl - sample.concentration) / width * w;
      else if (sample.concentration > sample.target.maxPgMl) over += (sample.concentration - sample.target.maxPgMl) / width * w;
      else inRangeHours += w;
      if (sample.target.hard && (sample.concentration < sample.target.minPgMl - 1e-9 || sample.concentration > sample.target.maxPgMl + 1e-9)) hardViolation = true;
    });
    var events = candidate.events || [];
    var totalDose = events.reduce(function (sum, event) { return sum + (event.type === 'injection' ? event.doseMg : 0); }, 0);
    var injectionCount = events.filter(function (event) { return event.type === 'injection'; }).length;
    var mean = values.reduce(function (sum, value) { return sum + value; }, 0) / Math.max(1, values.length);
    var variance = values.reduce(function (sum, value) { return sum + Math.pow(value - mean, 2); }, 0) / Math.max(1, values.length);
    var raw = {
      undershoot: under / Math.max(1e-12, weightedHours),
      overshoot: over / Math.max(1e-12, weightedHours),
      totalDose: totalDose / Math.max(1, normalization.totalDoseMg || totalDose || 1),
      injections: injectionCount / Math.max(1, normalization.injectionCount || injectionCount || 1),
      variability: Math.sqrt(variance) / Math.max(1, mean)
    };
    var weighted = {};
    var total = 0;
    Object.keys(raw).forEach(function (key) { weighted[key] = raw[key] * weights[key]; total += weighted[key]; });
    return {
      rejected: hardViolation, total: hardViolation ? Infinity : total,
      raw: raw, weighted: weighted, totalDoseMg: totalDose, injectionCount: injectionCount,
      minPgMl: values.length ? Math.min.apply(Math, values) : 0,
      maxPgMl: values.length ? Math.max.apply(Math, values) : 0,
      meanPgMl: mean, timeInRange: inRangeHours / Math.max(1e-12, weightedHours)
    };
  }

  function candidateKey(candidate) {
    return (candidate.events || []).filter(function (e) { return e.type === 'injection'; }).map(function (event) {
      return event.offsetHours.toFixed(6) + '@' + event.doseMg.toFixed(6) + '@' + (event.trackId || candidate.trackId || '');
    }).join('|');
  }
  function compareCandidates(a, b) { return a.cost.total - b.cost.total || candidateKey(a).localeCompare(candidateKey(b)); }
  function keepBest(list, candidate, limit) {
    if (candidate.cost.rejected || !Number.isFinite(candidate.cost.total)) return;
    var key = candidateKey(candidate);
    for (var i = 0; i < list.length; i += 1) if (candidateKey(list[i]) === key) return;
    list.push(candidate);
    list.sort(compareCandidates);
    if (list.length > limit) list.length = limit;
  }

  function normalizeInput(input) {
    input = input || {};
    var parsed;
    if (input.constraints || input.targets) {
      parsed = {
        constraints: (input.constraints || []).filter(function (c) { return c.enabled !== false; }).map(validateConstraint),
        targets: (input.targets || []).filter(function (t) { return t.enabled !== false; }).map(validateTarget)
      };
      if (!parsed.constraints.length || !parsed.targets.length) throw new RangeError('Enabled constraints and targets are required');
    } else parsed = validateControls(input.controls || input.project && input.project.controls || []);
    var persistedSolver = input.project && input.project.controls && !Array.isArray(input.project.controls) && input.project.controls.solver;
    var suppliedSettings = Object.assign({}, persistedSolver || {}, input.settings || input.solverSettings || {});
    if (suppliedSettings.evaluationLimit === undefined && suppliedSettings.maxEvaluations !== undefined) {
      suppliedSettings.evaluationLimit = suppliedSettings.maxEvaluations;
    }
    var settings = Object.assign({}, DEFAULT_SETTINGS, suppliedSettings);
    if (!finite(settings.doseStepMg, 0.000001, 10000)) throw new RangeError('doseStepMg is invalid');
    if (!finite(settings.intervalStepHours, 0.000001, 876000)) throw new RangeError('intervalStepHours is invalid');
    if (!Number.isInteger(settings.evaluationLimit) || settings.evaluationLimit < 1 || settings.evaluationLimit > 1000000) throw new RangeError('evaluationLimit is invalid');
    if (!Number.isInteger(settings.resultLimit) || settings.resultLimit < 1 || settings.resultLimit > 100) throw new RangeError('resultLimit is invalid');
    return {
      project: input.project, constraints: parsed.constraints, targets: parsed.targets,
      settings: settings, weights: normalizeWeights(input.weights || persistedSolver && persistedSolver.weights), signal: input.signal
    };
  }

  function makeInjection(trackId, time, dose, group, index) {
    return {
      id: 'solver-' + group + '-' + index, type: 'injection', offsetHours: time,
      doseMg: dose, trackId: trackId, generatedBySolver: group, generatedGroupId: group
    };
  }

  function evaluateCandidate(context, events, evaluationEvents, details) {
    if (context.evaluations >= context.settings.evaluationLimit || context.signal && context.signal.cancelled) return null;
    context.evaluations += 1;
    var constraint = context.constraints[0];
    var candidate = Object.assign({
      label: 'candidate simulation', trackId: constraint.trackId, events: events,
      model: { ester: findTrack(context.project, constraint.trackId).ester || findTrack(context.project, constraint.trackId).esterKey, calibration: calibrationOf(context.project) }
    }, details || {});
    var samples = evaluateEvents(context.project, constraint.trackId, events, context.targets, evaluationEvents);
    candidate.cost = calculateCost(samples, candidate, context.weights, {
      totalDoseMg: constraint.maxDoseMg * constraint.maxInjectionCount,
      injectionCount: constraint.maxInjectionCount
    });
    candidate.metrics = {
      minPgMl: candidate.cost.minPgMl, maxPgMl: candidate.cost.maxPgMl,
      meanPgMl: candidate.cost.meanPgMl, timeInRange: candidate.cost.timeInRange,
      totalDoseMg: candidate.cost.totalDoseMg, injectionCount: candidate.cost.injectionCount
    };
    return candidate;
  }

  function solveSteadyState(input) {
    var normalized = normalizeInput(input);
    var context = Object.assign({ evaluations: 0 }, normalized);
    var constraint = context.constraints[0];
    var targetStart = Math.min.apply(Math, context.targets.map(function (t) { return t.startHours; }));
    var targetEnd = Math.max.apply(Math, context.targets.map(function (t) { return t.endHours; }));
    var intervalStep = 12; // The specified steady-state grid is always 0.5 day.
    var intervalMin = constraint.minIntervalHours || Math.max(intervalStep, constraint.minSpacingHours || intervalStep);
    var intervalMax = constraint.maxIntervalHours || Math.max(intervalMin, constraint.endHours - constraint.startHours);
    intervalMin = ceilStep(intervalMin, intervalStep);
    intervalMax = floorStep(intervalMax, intervalStep);
    var doseMin = ceilStep(constraint.minDoseMg, context.settings.doseStepMg);
    var doseMax = floorStep(constraint.maxDoseMg, context.settings.doseStepMg);
    var best = [];
    var groupIndex = 0;
    outer: for (var interval = intervalMin; interval <= intervalMax + 1e-9; interval += intervalStep) {
      for (var dose = doseMin; dose <= doseMax + 1e-9; dose += context.settings.doseStepMg) {
        if (context.evaluations >= context.settings.evaluationLimit || context.signal && context.signal.cancelled) break outer;
        var group = 'steady-' + groupIndex;
        groupIndex += 1;
        var first = ceilStep(constraint.startHours, constraint.snapHours);
        // Store only injections; the force seed is evaluation-only and cannot silently alter a project on Apply.
        var events = [];
        for (var time = first; time <= constraint.endHours + 1e-9; time += interval) {
          events.push(makeInjection(constraint.trackId, time, dose, group, events.length));
        }
        if (events.length < constraint.minInjectionCount || events.length > constraint.maxInjectionCount || !validFiniteEvents(events, context.constraints)) continue;
        var seedAnchor = Math.min(first, targetStart);
        var seedEvent = {
          id: 'solver-' + group + '-seed', type: 'forceSteady', offsetHours: seedAnchor,
          doseMg: dose, intervalHours: interval, resetPrior: false,
          trackId: constraint.trackId, generatedBySolver: group, generatedGroupId: group
        };
        var evaluationEvents = [seedEvent].concat(events);
        // If a target starts before the placement window, repeat the virtual cycle there for scoring only.
        if (targetEnd < seedAnchor) continue;
        var candidate = evaluateCandidate(context, evaluationEvents, evaluationEvents, {
          mode: 'steadyState', intervalHours: interval, doseMg: dose,
          summary: dose.toFixed(2) + ' mg every ' + (interval / 24).toFixed(1) + ' days'
        });
        if (candidate) keepBest(best, candidate, context.settings.resultLimit);
      }
    }
    return resultEnvelope('steadyState', context, best);
  }

  function eventAllowed(event, constraints) {
    return constraints.some(function (constraint) {
      return event.trackId === constraint.trackId && event.offsetHours >= constraint.startHours - 1e-9 && event.offsetHours <= constraint.endHours + 1e-9 &&
        event.doseMg >= constraint.minDoseMg - 1e-9 && event.doseMg <= constraint.maxDoseMg + 1e-9 &&
        Math.abs(event.offsetHours / constraint.snapHours - Math.round(event.offsetHours / constraint.snapHours)) < 1e-7;
    });
  }

  function validFiniteEvents(events, constraints) {
    if (!events.every(function (event) { return eventAllowed(event, constraints); })) return false;
    var sorted = events.slice().sort(function (a, b) { return a.offsetHours - b.offsetHours; });
    for (var i = 1; i < sorted.length; i += 1) {
      var relevant = constraints.filter(function (c) { return c.trackId === sorted[i].trackId; });
      var spacing = relevant.reduce(function (max, c) { return Math.max(max, c.minSpacingHours); }, 0);
      if (sorted[i].trackId === sorted[i - 1].trackId && sorted[i].offsetHours - sorted[i - 1].offsetHours < spacing - 1e-9) return false;
    }
    return true;
  }

  function finiteSeeds(constraint, count, doseStep) {
    var first = ceilStep(constraint.startHours, constraint.snapHours);
    var last = floorStep(constraint.endHours, constraint.snapHours);
    if (last < first) return [];
    var doseValues = [constraint.minDoseMg, (constraint.minDoseMg + constraint.maxDoseMg) / 2, constraint.maxDoseMg].map(function (v) {
      return Math.max(constraint.minDoseMg, Math.min(constraint.maxDoseMg, round(v, doseStep)));
    });
    var timeSets = [];
    if (count === 1) timeSets.push([first], [round((first + last) / 2, constraint.snapHours)], [last]);
    else {
      var even = [];
      for (var i = 0; i < count; i += 1) even.push(round(first + (last - first) * i / (count - 1), constraint.snapHours));
      timeSets.push(even);
      var fromStart = [];
      var fromEnd = [];
      var spacing = Math.max(constraint.minSpacingHours, constraint.snapHours);
      for (var j = 0; j < count; j += 1) { fromStart.push(first + j * spacing); fromEnd.unshift(last - j * spacing); }
      timeSets.push(fromStart, fromEnd);
    }
    var seeds = [];
    timeSets.forEach(function (times) { doseValues.forEach(function (dose) { seeds.push({ times: times, dose: dose }); }); });
    return seeds;
  }

  function solveFinite(input) {
    var normalized = normalizeInput(input);
    var context = Object.assign({ evaluations: 0 }, normalized);
    var constraint = context.constraints[0];
    var best = [];
    var beam = [];
    var seen = Object.create(null);
    var groupIndex = 0;

    function consider(times, doses, generation) {
      if (context.evaluations >= context.settings.evaluationLimit || context.signal && context.signal.cancelled) return null;
      var group = 'finite-' + groupIndex;
      groupIndex += 1;
      var events = times.map(function (time, index) {
        return makeInjection(constraint.trackId, time, doses[index], group, index);
      }).sort(function (a, b) { return a.offsetHours - b.offsetHours; });
      var key = events.map(function (e) { return e.offsetHours.toFixed(6) + '@' + e.doseMg.toFixed(6); }).join('|');
      if (seen[key] || !validFiniteEvents(events, context.constraints)) return null;
      seen[key] = true;
      var candidate = evaluateCandidate(context, events, events, { mode: 'finite', generation: generation || 0 });
      if (candidate) keepBest(best, candidate, context.settings.resultLimit);
      return candidate;
    }

    for (var count = constraint.minInjectionCount; count <= constraint.maxInjectionCount; count += 1) {
      finiteSeeds(constraint, count, context.settings.doseStepMg).forEach(function (seed) {
        var c = consider(seed.times, seed.times.map(function () { return seed.dose; }), 0);
        if (c) beam.push(c);
      });
    }
    beam.sort(compareCandidates);
    beam.length = Math.min(beam.length, context.settings.beamWidth);

    var generation = 1;
    while (beam.length && context.evaluations < context.settings.evaluationLimit && !(context.signal && context.signal.cancelled)) {
      var next = [];
      beam.forEach(function (candidate) {
        var times = candidate.events.map(function (e) { return e.offsetHours; });
        var doses = candidate.events.map(function (e) { return e.doseMg; });
        for (var i = 0; i < times.length; i += 1) {
          [-constraint.snapHours, constraint.snapHours].forEach(function (delta) {
            var moved = times.slice(); moved[i] += delta;
            var c = consider(moved, doses, generation); if (c) next.push(c);
          });
          [-context.settings.doseStepMg, context.settings.doseStepMg].forEach(function (delta) {
            var changed = doses.slice(); changed[i] = round(changed[i] + delta, context.settings.doseStepMg);
            var c = consider(times, changed, generation); if (c) next.push(c);
          });
          if (context.evaluations >= context.settings.evaluationLimit) break;
        }
      });
      next.sort(compareCandidates);
      next.length = Math.min(next.length, context.settings.beamWidth);
      beam = next;
      generation += 1;
    }
    return resultEnvelope('finite', context, best);
  }

  function resultEnvelope(mode, context, candidates) {
    return {
      label: 'candidate simulation', mode: mode, candidates: candidates,
      evaluations: context.evaluations, evaluationLimit: context.settings.evaluationLimit,
      cancelled: !!(context.signal && context.signal.cancelled), exhausted: context.evaluations >= context.settings.evaluationLimit,
      weights: clone(context.weights), educationalUseOnly: true
    };
  }

  function createCancellationToken() {
    return { cancelled: false, cancel: function () { this.cancelled = true; } };
  }

  function createSteadyAsyncState(context) {
    var constraint = context.constraints[0];
    var intervalStep = 12;
    var intervalMin = ceilStep(constraint.minIntervalHours || Math.max(intervalStep, constraint.minSpacingHours || intervalStep), intervalStep);
    var intervalMax = floorStep(constraint.maxIntervalHours || Math.max(intervalMin, constraint.endHours - constraint.startHours), intervalStep);
    var doseMin = ceilStep(constraint.minDoseMg, context.settings.doseStepMg);
    var doseMax = floorStep(constraint.maxDoseMg, context.settings.doseStepMg);
    var tasks = [];
    for (var interval = intervalMin; interval <= intervalMax + 1e-9; interval += intervalStep) {
      for (var dose = doseMin; dose <= doseMax + 1e-9; dose += context.settings.doseStepMg) {
        tasks.push({ interval: interval, dose: dose });
      }
    }
    return { mode: 'steadyState', tasks: tasks, index: 0, best: [], groupIndex: 0, done: tasks.length === 0 };
  }

  function stepSteadyAsync(context, state, operationLimit) {
    var constraint = context.constraints[0];
    var targetStart = Math.min.apply(Math, context.targets.map(function (target) { return target.startHours; }));
    var operations = 0;
    while (state.index < state.tasks.length && operations < operationLimit && context.evaluations < context.settings.evaluationLimit) {
      operations += 1;
      var task = state.tasks[state.index++];
      var group = 'steady-' + state.groupIndex++;
      var events = [];
      var first = ceilStep(constraint.startHours, constraint.snapHours);
      for (var time = first; time <= constraint.endHours + 1e-9; time += task.interval) {
        events.push(makeInjection(constraint.trackId, time, task.dose, group, events.length));
      }
      if (events.length < constraint.minInjectionCount || events.length > constraint.maxInjectionCount || !validFiniteEvents(events, context.constraints)) continue;
      var seedEvent = {
        id: 'solver-' + group + '-seed', type: 'forceSteady',
        offsetHours: Math.min(first, targetStart), doseMg: task.dose,
        intervalHours: task.interval, resetPrior: false, trackId: constraint.trackId,
        generatedBySolver: group, generatedGroupId: group
      };
      var evaluationEvents = [seedEvent].concat(events);
      var candidate = evaluateCandidate(context, evaluationEvents, evaluationEvents, {
        mode: 'steadyState', intervalHours: task.interval, doseMg: task.dose,
        summary: task.dose.toFixed(2) + ' mg every ' + (task.interval / 24).toFixed(1) + ' days'
      });
      if (candidate) keepBest(state.best, candidate, context.settings.resultLimit);
    }
    state.done = state.index >= state.tasks.length || context.evaluations >= context.settings.evaluationLimit;
  }

  function createFiniteAsyncState(context) {
    var constraint = context.constraints[0];
    var queue = [];
    for (var count = constraint.minInjectionCount; count <= constraint.maxInjectionCount; count += 1) {
      finiteSeeds(constraint, count, context.settings.doseStepMg).forEach(function (seed) {
        queue.push({ times: seed.times, doses: seed.times.map(function () { return seed.dose; }), generation: 0 });
      });
    }
    return {
      mode: 'finite', queue: queue, queueIndex: 0, best: [], seen: Object.create(null),
      nextCandidates: [], beam: [], generation: 0, groupIndex: 0, done: queue.length === 0
    };
  }

  function evaluateFiniteTask(context, state, task) {
    var constraint = context.constraints[0];
    var group = 'finite-' + state.groupIndex++;
    var events = task.times.map(function (time, index) {
      return makeInjection(constraint.trackId, time, task.doses[index], group, index);
    }).sort(function (a, b) { return a.offsetHours - b.offsetHours; });
    var key = events.map(function (event) { return event.offsetHours.toFixed(6) + '@' + event.doseMg.toFixed(6); }).join('|');
    if (state.seen[key] || !validFiniteEvents(events, context.constraints)) return null;
    state.seen[key] = true;
    var candidate = evaluateCandidate(context, events, events, { mode: 'finite', generation: task.generation });
    if (candidate) keepBest(state.best, candidate, context.settings.resultLimit);
    return candidate;
  }

  function advanceFiniteGeneration(context, state) {
    state.nextCandidates.sort(compareCandidates);
    state.nextCandidates.length = Math.min(state.nextCandidates.length, context.settings.beamWidth);
    state.beam = state.nextCandidates;
    state.nextCandidates = [];
    if (!state.beam.length) { state.done = true; return; }
    state.generation += 1;
    var constraint = context.constraints[0];
    var queue = [];
    state.beam.forEach(function (candidate) {
      var times = candidate.events.map(function (event) { return event.offsetHours; });
      var doses = candidate.events.map(function (event) { return event.doseMg; });
      for (var i = 0; i < times.length; i += 1) {
        [-constraint.snapHours, constraint.snapHours].forEach(function (delta) {
          var moved = times.slice(); moved[i] += delta;
          queue.push({ times: moved, doses: doses, generation: state.generation });
        });
        [-context.settings.doseStepMg, context.settings.doseStepMg].forEach(function (delta) {
          var changed = doses.slice(); changed[i] = round(changed[i] + delta, context.settings.doseStepMg);
          queue.push({ times: times, doses: changed, generation: state.generation });
        });
      }
    });
    state.queue = queue;
    state.queueIndex = 0;
    if (!queue.length) state.done = true;
  }

  function stepFiniteAsync(context, state, operationLimit) {
    var operations = 0;
    while (!state.done && operations < operationLimit && context.evaluations < context.settings.evaluationLimit) {
      if (state.queueIndex >= state.queue.length) {
        advanceFiniteGeneration(context, state);
        continue;
      }
      operations += 1;
      var candidate = evaluateFiniteTask(context, state, state.queue[state.queueIndex++]);
      if (candidate) state.nextCandidates.push(candidate);
    }
    if (context.evaluations >= context.settings.evaluationLimit) state.done = true;
  }

  function solveAsync(input) {
    input = Object.assign({}, input || {});
    var signal = input.signal || createCancellationToken();
    input.signal = signal;
    return new Promise(function (resolve, reject) {
      var context;
      var state;
      var chunkSize = Number.isInteger(input.chunkSize) && input.chunkSize > 0 ? Math.min(input.chunkSize, 1000) : 50;
      try {
        context = Object.assign({ evaluations: 0, signal: signal }, normalizeInput(input));
        state = input.mode === 'steadyState' || input.mode === 'steady' ? createSteadyAsyncState(context) : createFiniteAsyncState(context);
      } catch (error) { reject(error); return; }

      function finish(cancelled) {
        var result = resultEnvelope(state.mode, context, state.best);
        result.cancelled = !!cancelled;
        if (typeof input.onProgress === 'function') {
          input.onProgress({ evaluations: result.evaluations, limit: result.evaluationLimit, done: true, cancelled: result.cancelled });
        }
        resolve(result);
      }
      function runChunk() {
        if (signal.cancelled) { finish(true); return; }
        try {
          if (state.mode === 'steadyState') stepSteadyAsync(context, state, chunkSize);
          else stepFiniteAsync(context, state, chunkSize);
          if (signal.cancelled) finish(true);
          else if (state.done) finish(false);
          else {
            if (typeof input.onProgress === 'function') {
              input.onProgress({ evaluations: context.evaluations, limit: context.settings.evaluationLimit, done: false });
            }
            setTimeout(runChunk, 0);
          }
        } catch (error) { reject(error); }
      }
      setTimeout(runChunk, 0);
    });
  }

  function candidateCommand(project, candidate, options) {
    options = options || {};
    var track = findTrack(project, candidate.trackId);
    var before = clone(track.events || []);
    var groupId = options.replaceGroupId || candidate.replaceGroupId || null;
    var kept = before.filter(function (event) {
      if (!event.generatedBySolver) return true;
      return groupId ? (event.generatedGroupId || event.generatedBySolver) !== groupId : false;
    });
    var added = clone(candidate.events).map(function (event) {
      delete event.trackId;
      if (typeof event.generatedBySolver !== 'string') {
        event.generatedBySolver = event.generatedGroupId || candidate.generatedGroupId || 'solver-candidate';
      }
      return event;
    });
    var after = kept.concat(added).sort(function (a, b) { return a.offsetHours - b.offsetHours || String(a.id).localeCompare(String(b.id)); });
    return {
      label: 'Apply candidate simulation',
      apply: function () { track.events = clone(after); },
      revert: function () { track.events = clone(before); }
    };
  }

  return {
    DEFAULT_WEIGHTS: DEFAULT_WEIGHTS, WEIGHT_PRESETS: WEIGHT_PRESETS, DEFAULT_SETTINGS: DEFAULT_SETTINGS,
    validateConstraint: validateConstraint, validateTarget: validateTarget, validateControls: validateControls,
    normalizeWeights: normalizeWeights, targetSamples: targetSamples, calculateCost: calculateCost,
    evaluateEvents: evaluateEvents, validFiniteEvents: validFiniteEvents,
    solveSteadyState: solveSteadyState, solveFinite: solveFinite, solve: function (input) {
      return input && (input.mode === 'steadyState' || input.mode === 'steady') ? solveSteadyState(input) : solveFinite(input);
    },
    createCancellationToken: createCancellationToken, solveAsync: solveAsync,
    candidateCommand: candidateCommand, applyCandidateCommand: candidateCommand
  };
}));
