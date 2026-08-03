/*
 * Pharmacokinetic model adapted from the supplied Injectable Estradiol
 * Simulator Advanced calc-curve.js by Blahaj Luna and Aly at Transfeminine
 * Science (transfemscience.org). Copyright Transfeminine Science.
 */
(function (root, factory) {
  'use strict';

  var esterData = root.IET && root.IET.EsterData;
  if (typeof module === 'object' && module.exports) {
    esterData = require('./ester-data.js');
  }

  var api = factory(esterData);
  root.IET = root.IET || {};
  root.IET.Simulation = api;
  root.IET.simulation = api;

  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
}(typeof globalThis !== 'undefined' ? globalThis : this, function (EsterData) {
  'use strict';

  if (!EsterData) {
    throw new Error('IET.EsterData must be loaded before IET.Simulation');
  }

  var HOURS_PER_DAY = 24;
  var DEFAULT_CALIBRATION = Object.freeze({ numerator: 432, denominator: 200 });
  var EVENT_TYPES = Object.freeze({
    INJECTION: 'injection',
    REPEAT_INJECTION: 'repeatInjection',
    FORCE_STEADY_STATE: 'forceSteady',
    FORCE_INTERVALLED_DOSE: 'forceInterval'
  });
  var EVENT_PRIORITY = Object.freeze({
    'forceSteady-reset': 0,
    'forceInterval-reset': 0,
    forceSteady: 1,
    forceInterval: 1,
    injection: 2,
    repeatInjection: 2
  });

  function canonicalEventType(type) {
    if (type === 'force-steady-state') return EVENT_TYPES.FORCE_STEADY_STATE;
    if (type === 'force-intervalled-dose') return EVENT_TYPES.FORCE_INTERVALLED_DOSE;
    return type;
  }

  function assertFiniteNumber(value, label) {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new TypeError(label + ' must be a finite number');
    }
    return value;
  }

  function assertPositive(value, label) {
    assertFiniteNumber(value, label);
    if (value <= 0) throw new RangeError(label + ' must be greater than zero');
    return value;
  }

  function modelV3c(days, params) {
    if (days < 0) return 0;

    var D = params.D;
    var k1 = params.k1;
    var k2 = params.k2;
    var k3 = params.k3;
    var value = D * k1 * k2 * (
      Math.exp(-days * k1) / ((k1 - k2) * (k1 - k3)) +
      Math.exp(-days * k3) / ((k1 - k3) * (k2 - k3)) +
      (Math.exp(-days * k2) * (k3 - k1)) /
        ((k1 - k2) * (k1 - k3) * (k2 - k3))
    );

    // The analytical result is zero at t=0, but cancellation can leave a tiny
    // negative floating-point residue for coefficients with very large k3.
    return value < 0 && value > -1e-7 ? 0 : value;
  }

  /** Concentration in pg/mL produced by one injection. */
  function impulseAtHours(esterKey, elapsedHours, doseMg) {
    assertFiniteNumber(elapsedHours, 'elapsedHours');
    assertPositive(doseMg, 'doseMg');
    if (elapsedHours < 0) return 0;

    var ester = EsterData.getEster(esterKey);
    return modelV3c(elapsedHours / HOURS_PER_DAY, ester.params) *
      (doseMg / ester.params.fitDoseMg);
  }

  function normalizeCalibration(calibration) {
    if (calibration === undefined || calibration === null) {
      return DEFAULT_CALIBRATION.numerator / DEFAULT_CALIBRATION.denominator;
    }
    if (typeof calibration === 'number') {
      assertPositive(calibration, 'calibration');
      return calibration;
    }

    var numerator = calibration.numerator;
    var denominator = calibration.denominator;
    // Accept the names used by project settings without making the simulator
    // depend on the persistence module.
    if (numerator === undefined) numerator = calibration.calibrationNumerator;
    if (denominator === undefined) denominator = calibration.calibrationDenominator;
    assertPositive(numerator, 'calibration numerator');
    assertPositive(denominator, 'calibration denominator');
    return numerator / denominator;
  }

  function calculateSteadyStateDoseCount(esterKey, intervalHours, options) {
    assertPositive(intervalHours, 'intervalHours');
    EsterData.getEster(esterKey);
    options = options || {};
    var tolerance = options.tolerance === undefined ? 0.0001 : options.tolerance;
    var maxDoses = options.maxDoses === undefined ? 1000 : options.maxDoses;
    assertPositive(tolerance, 'tolerance');
    if (!Number.isInteger(maxDoses) || maxDoses < 1) {
      throw new RangeError('maxDoses must be a positive integer');
    }

    var trough = 0;
    var relativeChange = Infinity;
    for (var doseNumber = 1; doseNumber <= maxDoses; doseNumber += 1) {
      var increment = impulseAtHours(esterKey, intervalHours * doseNumber, 1);
      var nextTrough = trough + increment;
      relativeChange = trough === 0 ? Infinity : increment / trough;
      if (relativeChange < tolerance) {
        return Object.freeze({
          doseCount: doseNumber,
          converged: true,
          relativeChange: relativeChange,
          troughPerMg: nextTrough
        });
      }
      trough = nextTrough;
    }

    return Object.freeze({
      doseCount: maxDoses,
      converged: false,
      relativeChange: relativeChange,
      troughPerMg: trough
    });
  }

  function eventOffset(event) {
    var value = event.offsetHours;
    assertFiniteNumber(value, 'event.offsetHours');
    return value;
  }

  function compareEvents(a, b) {
    if (a.offsetHours !== b.offsetHours) return a.offsetHours - b.offsetHours;
    if (a.priority !== b.priority) return a.priority - b.priority;
    return a.originalIndex - b.originalIndex;
  }

  function compileEvent(event, originalIndex, esterKey, steadyOptions) {
    if (!event || typeof event !== 'object') throw new TypeError('event must be an object');
    var type = canonicalEventType(event.type);
    if (!Object.values(EVENT_TYPES).includes(type)) {
      throw new RangeError('Unsupported event type: ' + String(event.type));
    }

    var offsetHours = eventOffset(event);
    var doseMg = assertPositive(event.doseMg, 'event.doseMg');
    var isForce = type === EVENT_TYPES.FORCE_STEADY_STATE || type === EVENT_TYPES.FORCE_INTERVALLED_DOSE;
    if (!isForce && event.resetPrior === true) {
      throw new RangeError('Only force events may reset prior contributions');
    }

    var doseTimes;
    var steadyState;
    if (type === EVENT_TYPES.INJECTION) {
      doseTimes = [offsetHours];
    } else if (type === EVENT_TYPES.REPEAT_INJECTION) {
      var repeatIntervalHours = assertPositive(event.intervalHours, 'event.intervalHours');
      if (!Number.isInteger(event.count) || event.count < 1 || event.count > 1000) {
        throw new RangeError('event.count must be an integer from 1 to 1000');
      }
      doseTimes = [];
      for (var repeatIndex = 0; repeatIndex < event.count; repeatIndex += 1) {
        doseTimes.push(offsetHours + repeatIntervalHours * repeatIndex);
      }
    } else {
      var intervalHours = assertPositive(event.intervalHours, 'event.intervalHours');
      var doseCount;
      if (type === EVENT_TYPES.FORCE_INTERVALLED_DOSE) {
        if (!Number.isInteger(event.cycles) || event.cycles < 1) {
          throw new RangeError('event.cycles must be a positive integer');
        }
        doseCount = event.cycles;
      } else {
        steadyState = calculateSteadyStateDoseCount(esterKey, intervalHours, steadyOptions);
        doseCount = steadyState.doseCount;
      }
      doseTimes = [];
      for (var i = 1; i <= doseCount; i += 1) {
        doseTimes.push(offsetHours - intervalHours * i);
      }
    }

    return {
      id: event.id,
      type: type,
      offsetHours: offsetHours,
      doseMg: doseMg,
      intervalHours: event.intervalHours,
      cycles: event.cycles,
      count: event.count,
      resetPrior: isForce && event.resetPrior !== false,
      originalIndex: originalIndex,
      priority: EVENT_PRIORITY[type + (isForce && event.resetPrior !== false ? '-reset' : '')],
      doseTimes: doseTimes,
      steadyState: steadyState
    };
  }

  function compileTrack(track, options) {
    if (!track || typeof track !== 'object') throw new TypeError('track must be an object');
    var esterKey = track.esterKey === undefined ? track.ester : track.esterKey;
    EsterData.getEster(esterKey);
    var sourceEvents = track.events === undefined ? [] : track.events;
    if (!Array.isArray(sourceEvents)) throw new TypeError('track.events must be an array');
    options = options || {};

    var events = sourceEvents.map(function (event, index) {
      return compileEvent(event, index, esterKey, options.steadyState);
    }).sort(compareEvents);

    var resetAt = null;
    events.forEach(function (event) {
      if (event.resetPrior) {
        if (resetAt === event.offsetHours) {
          throw new RangeError('Only one resetting force event is allowed at a timestamp');
        }
        resetAt = event.offsetHours;
      }
    });

    return Object.freeze({
      id: track.id,
      name: track.name,
      color: track.color,
      visible: track.visible !== false,
      esterKey: esterKey,
      events: events
    });
  }

  function evaluateCompiledTrack(compiledTrack, timeHours, calibration) {
    assertFiniteNumber(timeHours, 'timeHours');
    var multiplier = normalizeCalibration(calibration);
    var events = compiledTrack.events;
    var firstIncluded = 0;

    // A reset takes effect at its anchor. Since resets sort before all other
    // same-time events, injections and stacking force events at that timestamp
    // remain included.
    for (var i = 0; i < events.length; i += 1) {
      if (events[i].offsetHours > timeHours) break;
      if (events[i].resetPrior) firstIncluded = i;
    }

    var concentration = 0;
    for (var eventIndex = firstIncluded; eventIndex < events.length; eventIndex += 1) {
      var event = events[eventIndex];
      if (event.offsetHours > timeHours) break;
      for (var doseIndex = 0; doseIndex < event.doseTimes.length; doseIndex += 1) {
        concentration += impulseAtHours(
          compiledTrack.esterKey,
          timeHours - event.doseTimes[doseIndex],
          event.doseMg
        );
      }
    }
    return concentration * multiplier;
  }

  function evaluateTrack(track, timeHours, calibration, options) {
    return evaluateCompiledTrack(compileTrack(track, options), timeHours, calibration);
  }

  function projectCalibration(project) {
    if (!project || !project.settings) return undefined;
    return project.settings.calibration === undefined ? project.settings : project.settings.calibration;
  }

  function evaluateProject(project, timeHours, options) {
    if (!project || !Array.isArray(project.tracks)) {
      throw new TypeError('project.tracks must be an array');
    }
    options = options || {};
    var calibration = options.calibration === undefined ? projectCalibration(project) : options.calibration;
    return project.tracks.map(function (track) {
      var compiled = compileTrack(track, options);
      return {
        trackId: track.id,
        concentration: evaluateCompiledTrack(compiled, timeHours, calibration)
      };
    });
  }

  var NICE_STEPS_HOURS = Object.freeze([
    0.25, 0.5, 1, 2, 3, 6, 12, 24, 48, 72, 168, 336, 672, 1344, 2688, 5376
  ]);

  function chooseSamplingStep(startHours, endHours, options) {
    assertFiniteNumber(startHours, 'startHours');
    assertFiniteNumber(endHours, 'endHours');
    if (endHours <= startHours) throw new RangeError('endHours must be greater than startHours');
    options = options || {};
    var widthPixels = options.widthPixels === undefined ? 900 : options.widthPixels;
    var maxPoints = options.maxPoints === undefined ? 2400 : options.maxPoints;
    assertPositive(widthPixels, 'widthPixels');
    if (!Number.isInteger(maxPoints) || maxPoints < 2) {
      throw new RangeError('maxPoints must be an integer of at least 2');
    }
    var targetPoints = Math.min(maxPoints, Math.max(64, Math.round(widthPixels * 1.25)));
    var required = (endHours - startHours) / (targetPoints - 1);
    for (var i = 0; i < NICE_STEPS_HOURS.length; i += 1) {
      if (NICE_STEPS_HOURS[i] >= required) return NICE_STEPS_HOURS[i];
    }
    return required;
  }

  function makeSampleTimes(compiledTrack, startHours, endHours, stepHours, maxPoints) {
    var values = [startHours, endHours];
    var firstGrid = Math.ceil(startHours / stepHours) * stepHours;
    for (var t = firstGrid; t < endHours; t += stepHours) values.push(t);
    compiledTrack.events.forEach(function (event) {
      event.doseTimes.forEach(function (doseTime) {
        if (doseTime >= startHours && doseTime <= endHours) values.push(doseTime);
      });
      if (event.offsetHours >= startHours && event.offsetHours <= endHours) values.push(event.offsetHours);
    });
    values.sort(function (a, b) { return a - b; });

    var unique = [];
    values.forEach(function (value) {
      if (unique.length === 0 || Math.abs(value - unique[unique.length - 1]) > 1e-9) {
        unique.push(value);
      }
    });

    // Exact event anchors are valuable and normally add very few points. If an
    // unusually dense event set crosses the cap, retain endpoints plus a stable
    // evenly distributed subset.
    if (unique.length <= maxPoints) return unique;
    var reduced = [];
    for (var i = 0; i < maxPoints; i += 1) {
      reduced.push(unique[Math.round(i * (unique.length - 1) / (maxPoints - 1))]);
    }
    return reduced.filter(function (value, index) {
      return index === 0 || value !== reduced[index - 1];
    });
  }

  function sampleCompiledTrack(compiledTrack, startHours, endHours, calibration, options) {
    options = options || {};
    var maxPoints = options.maxPoints === undefined ? 2400 : options.maxPoints;
    var stepHours = options.stepHours === undefined ?
      chooseSamplingStep(startHours, endHours, options) : options.stepHours;
    assertPositive(stepHours, 'stepHours');
    var times = makeSampleTimes(compiledTrack, startHours, endHours, stepHours, maxPoints);
    return {
      stepHours: stepHours,
      points: times.map(function (timeHours) {
        var concentration = evaluateCompiledTrack(compiledTrack, timeHours, calibration);
        return {
          x: timeHours,
          y: concentration,
          timeHours: timeHours,
          concentration: concentration
        };
      })
    };
  }

  function sampleTrack(track, startHours, endHours, options) {
    options = options || {};
    var compiled = compileTrack(track, options);
    var result = sampleCompiledTrack(compiled, startHours, endHours, options.calibration, options);
    result.trackId = track.id;
    result.esterKey = compiled.esterKey;
    return result;
  }

  function sampleProject(project, startHours, endHours, options) {
    if (!project || !Array.isArray(project.tracks)) {
      throw new TypeError('project.tracks must be an array');
    }
    options = options || {};
    var calibration = options.calibration === undefined ? projectCalibration(project) : options.calibration;
    var series = [];
    project.tracks.forEach(function (track) {
      if (track.visible === false && options.includeHidden !== true) return;
      var compiled = compileTrack(track, options);
      var sampled = sampleCompiledTrack(compiled, startHours, endHours, calibration, options);
      series.push({
        track: track,
        trackId: track.id,
        name: track.name,
        color: track.color,
        esterKey: compiled.esterKey,
        stepHours: sampled.stepHours,
        points: sampled.points
      });
    });
    return series;
  }

  return Object.freeze({
    HOURS_PER_DAY: HOURS_PER_DAY,
    DEFAULT_CALIBRATION: DEFAULT_CALIBRATION,
    EVENT_TYPES: EVENT_TYPES,
    modelV3c: modelV3c,
    impulseAtHours: impulseAtHours,
    normalizeCalibration: normalizeCalibration,
    calculateSteadyStateDoseCount: calculateSteadyStateDoseCount,
    compileTrack: compileTrack,
    evaluateCompiledTrack: evaluateCompiledTrack,
    evaluateTrack: evaluateTrack,
    evaluateProject: evaluateProject,
    chooseSamplingStep: chooseSamplingStep,
    sampleTrack: sampleTrack,
    sampleProject: sampleProject
  });
}));
