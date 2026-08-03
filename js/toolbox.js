(function (root, factory) {
  'use strict';
  var api = factory();
  root.IET = root.IET || {};
  root.IET.toolbox = api;
  root.IET.Toolbox = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var PREFERENCES_VERSION = 1;
  var PREFERENCES_KEY = 'injectable-estradiol-tools.preferences.v1';
  var HISTORY_LIMIT = 100;
  var TOOLS = Object.freeze([
    'select', 'injection', 'repeatInjection', 'forceSteady', 'forceInterval', 'pan', 'constraint', 'target'
  ]);
  var SNAP_OPTIONS = Object.freeze(['auto', 1, 6, 12, 24, 168]);
  var DEFAULT_PREFERENCES = Object.freeze({
    version: PREFERENCES_VERSION,
    snapOverride: '1',
    placement: Object.freeze({
      injection: Object.freeze({ doseMg: 1 }),
      repeatInjection: Object.freeze({ doseMg: 1, intervalHours: 84, count: 4 }),
      forceSteady: Object.freeze({ doseMg: 1, intervalHours: 84, resetPrior: true }),
      forceInterval: Object.freeze({ doseMg: 1, intervalHours: 84, cycles: 4, resetPrior: true }),
      constraint: Object.freeze({ doseMg: 1, intervalHours: 84 }),
      target: Object.freeze({ minPgMl: 100, maxPgMl: 300, hard: false })
    })
  });
  var SHORTCUTS = Object.freeze({
    v: 'select', i: 'injection', r: 'repeatInjection', s: 'forceSteady', n: 'forceInterval', h: 'pan',
    c: 'constraint', t: 'target'
  });

  function clone(value) { return JSON.parse(JSON.stringify(value)); }
  function finite(value, minimum, maximum) {
    return typeof value === 'number' && Number.isFinite(value) && value >= minimum && value <= maximum;
  }
  function isTool(value) { return TOOLS.indexOf(value) >= 0; }
  function isSnap(value) { return SNAP_OPTIONS.indexOf(value) >= 0; }
  function editableTarget(target) {
    if (!target || typeof target !== 'object') return false;
    var tag = String(target.tagName || '').toLowerCase();
    return tag === 'input' || tag === 'textarea' || tag === 'select' || tag === 'button' ||
      target.isContentEditable === true || (typeof target.closest === 'function' && !!target.closest('[contenteditable="true"]'));
  }

  function cleanPlacement(source) {
    source = source || {};
    var result = clone(DEFAULT_PREFERENCES.placement);
    ['injection', 'repeatInjection', 'forceSteady', 'forceInterval'].forEach(function (type) {
      var input = source[type] || {};
      if (finite(input.doseMg, 0.000001, 10000)) result[type].doseMg = input.doseMg;
      if (type !== 'injection') {
        if (finite(input.intervalHours, 0.01, 87600)) result[type].intervalHours = input.intervalHours;
        if (type !== 'repeatInjection' && typeof input.resetPrior === 'boolean') result[type].resetPrior = input.resetPrior;
      }
      if (type === 'forceInterval' && Number.isInteger(input.cycles) && input.cycles >= 1 && input.cycles <= 1000) {
        result[type].cycles = input.cycles;
      }
      if (type === 'repeatInjection' && Number.isInteger(input.count) && input.count >= 1 && input.count <= 1000) result[type].count = input.count;
    });
    var constraint = source.constraint || {};
    if (finite(constraint.doseMg, 0.000001, 10000)) result.constraint.doseMg = constraint.doseMg;
    if (finite(constraint.intervalHours, 0.01, 87600)) result.constraint.intervalHours = constraint.intervalHours;
    var target = source.target || {};
    if (finite(target.minPgMl, 0, 1000000) && finite(target.maxPgMl, 0, 1000000) && target.maxPgMl > target.minPgMl) {
      result.target.minPgMl = target.minPgMl;
      result.target.maxPgMl = target.maxPgMl;
    }
    if (typeof target.hard === 'boolean') result.target.hard = target.hard;
    return result;
  }

  function validatePreferences(input) {
    input = input && typeof input === 'object' ? input : {};
    return {
      version: PREFERENCES_VERSION,
      snapOverride: isSnap(input.snapOverride) ? input.snapOverride : 'auto',
      placement: cleanPlacement(input.placement)
    };
  }

  function serializePreferences(preferences) {
    return JSON.stringify(validatePreferences(preferences));
  }

  function parsePreferences(text) {
    if (typeof text !== 'string' || !text) return validatePreferences(null);
    try {
      var parsed = JSON.parse(text);
      if (parsed.version !== PREFERENCES_VERSION) return validatePreferences(null);
      return validatePreferences(parsed);
    } catch (_) {
      return validatePreferences(null);
    }
  }

  function effectiveSnap(snapOverride, automaticHours) {
    if (snapOverride === 'auto' || snapOverride === undefined || snapOverride === null) {
      if (!finite(automaticHours, 0.000001, 876000)) throw new RangeError('automaticHours must be positive');
      return automaticHours;
    }
    if (!isSnap(snapOverride) || snapOverride === 'auto') throw new RangeError('Unsupported snap override');
    return snapOverride;
  }

  function snap(value, increment) {
    if (!Number.isFinite(value)) throw new TypeError('value must be finite');
    increment = effectiveSnap(increment, 1);
    return Math.round(value / increment) * increment;
  }

  function CommandHistory(limit) {
    this.limit = limit === undefined ? HISTORY_LIMIT : limit;
    if (!Number.isInteger(this.limit) || this.limit < 1) throw new RangeError('history limit must be a positive integer');
    this.undoStack = [];
    this.redoStack = [];
  }
  CommandHistory.prototype.execute = function (command) {
    assertCommand(command);
    command.apply();
    this.undoStack.push(command);
    if (this.undoStack.length > this.limit) this.undoStack.splice(0, this.undoStack.length - this.limit);
    this.redoStack.length = 0;
    return command;
  };
  CommandHistory.prototype.undo = function () {
    var command = this.undoStack.pop();
    if (!command) return false;
    command.revert();
    this.redoStack.push(command);
    return command;
  };
  CommandHistory.prototype.redo = function () {
    var command = this.redoStack.pop();
    if (!command) return false;
    command.apply();
    this.undoStack.push(command);
    return command;
  };
  CommandHistory.prototype.clear = function () { this.undoStack.length = 0; this.redoStack.length = 0; };
  CommandHistory.prototype.canUndo = function () { return this.undoStack.length > 0; };
  CommandHistory.prototype.canRedo = function () { return this.redoStack.length > 0; };

  function assertCommand(command) {
    if (!command || typeof command.apply !== 'function' || typeof command.revert !== 'function') {
      throw new TypeError('command must contain apply and revert functions');
    }
  }

  function atomicCommand(commands, label) {
    if (!Array.isArray(commands) || !commands.length) throw new TypeError('commands must be a non-empty array');
    commands.forEach(assertCommand);
    return {
      label: label || 'Atomic change',
      apply: function () {
        var completed = 0;
        try {
          for (; completed < commands.length; completed += 1) commands[completed].apply();
        } catch (error) {
          for (var i = completed - 1; i >= 0; i -= 1) commands[i].revert();
          throw error;
        }
      },
      revert: function () {
        for (var i = commands.length - 1; i >= 0; i -= 1) commands[i].revert();
      }
    };
  }

  function valueCommand(setter, before, after, label) {
    if (typeof setter !== 'function') throw new TypeError('setter must be a function');
    var previous = clone(before);
    var next = clone(after);
    return {
      label: label || 'Change value',
      apply: function () { setter(clone(next)); },
      revert: function () { setter(clone(previous)); }
    };
  }

  function resolveShortcut(event) {
    if (!event || editableTarget(event.target)) return null;
    var key = String(event.key || '').toLowerCase();
    var mod = !!(event.ctrlKey || event.metaKey);
    if (mod && key === 'z') return event.shiftKey ? { action: 'redo' } : { action: 'undo' };
    if (key === 'escape') return { action: 'tool', tool: 'select' };
    if (key === ' ' || key === 'spacebar') return { action: 'temporary-pan', active: event.type !== 'keyup' };
    if (!mod && !event.altKey && SHORTCUTS[key]) return { action: 'tool', tool: SHORTCUTS[key] };
    return null;
  }

  function createController(options) {
    options = options || {};
    var storage = options.storage || (typeof localStorage !== 'undefined' ? localStorage : null);
    var notify = typeof options.onChange === 'function' ? options.onChange : function () {};
    var preferences = validatePreferences(options.preferences || readStored(storage));
    var activeTool = 'select';
    var temporaryPan = false;
    var history = options.history || new CommandHistory(options.historyLimit);

    function readState() {
      return {
        activeTool: temporaryPan ? 'pan' : activeTool,
        selectedTool: activeTool,
        temporaryPan: temporaryPan,
        snapOverride: preferences.snapOverride,
        placement: clone(preferences.placement),
        canUndo: history.canUndo(),
        canRedo: history.canRedo()
      };
    }
    function changed(reason, persist) {
      if (persist) writeStored(storage, preferences);
      notify(readState(), reason);
    }
    function setTool(tool) {
      if (!isTool(tool)) throw new RangeError('Unsupported tool: ' + tool);
      activeTool = tool;
      temporaryPan = false;
      changed('tool');
    }
    function setTemporaryPan(active) {
      active = !!active;
      if (temporaryPan === active) return;
      temporaryPan = active;
      changed('temporary-pan');
    }
    function setSnapOverride(value) {
      if (!isSnap(value)) throw new RangeError('Unsupported snap override');
      preferences.snapOverride = value;
      changed('preferences', true);
    }
    function updatePlacement(type, values) {
      if (!Object.prototype.hasOwnProperty.call(preferences.placement, type)) throw new RangeError('Unsupported placement type');
      var candidate = clone(preferences);
      candidate.placement[type] = Object.assign(candidate.placement[type], values || {});
      preferences = validatePreferences(candidate);
      changed('preferences', true);
      return clone(preferences.placement[type]);
    }
    function execute(command) { var result = history.execute(command); changed('command'); return result; }
    function undo() { var result = history.undo(); if (result) changed('undo'); return result; }
    function redo() { var result = history.redo(); if (result) changed('redo'); return result; }
    function clearHistory() { history.clear(); changed('history-clear'); }
    function handleKey(event) {
      var resolved = resolveShortcut(event);
      if (!resolved) return false;
      if (resolved.action === 'tool') setTool(resolved.tool);
      else if (resolved.action === 'temporary-pan') setTemporaryPan(resolved.active);
      else if (resolved.action === 'undo') undo();
      else if (resolved.action === 'redo') redo();
      if (typeof event.preventDefault === 'function') event.preventDefault();
      return true;
    }
    function handleKeyUp(event) {
      if (!event || editableTarget(event.target)) return false;
      var key = String(event.key || '').toLowerCase();
      if (key !== ' ' && key !== 'spacebar') return false;
      setTemporaryPan(false);
      if (typeof event.preventDefault === 'function') event.preventDefault();
      return true;
    }
    function resetPreferences() {
      preferences = validatePreferences(null);
      writeStored(storage, preferences);
      changed('preferences');
    }

    return {
      getState: readState, setTool: setTool, setTemporaryPan: setTemporaryPan,
      setSnapOverride: setSnapOverride, getEffectiveSnap: function (auto) { return effectiveSnap(preferences.snapOverride, auto); },
      updatePlacement: updatePlacement, resetPreferences: resetPreferences,
      execute: execute, undo: undo, redo: redo, clearHistory: clearHistory,
      handleKeyDown: handleKey, handleKeyUp: handleKeyUp, history: history
    };
  }

  function readStored(storage) {
    if (!storage || typeof storage.getItem !== 'function') return null;
    try { return parsePreferences(storage.getItem(PREFERENCES_KEY)); } catch (_) { return null; }
  }
  function writeStored(storage, preferences) {
    if (!storage || typeof storage.setItem !== 'function') return false;
    try { storage.setItem(PREFERENCES_KEY, serializePreferences(preferences)); return true; } catch (_) { return false; }
  }

  return {
    PREFERENCES_VERSION: PREFERENCES_VERSION, PREFERENCES_KEY: PREFERENCES_KEY,
    HISTORY_LIMIT: HISTORY_LIMIT, TOOLS: TOOLS, SNAP_OPTIONS: SNAP_OPTIONS,
    DEFAULT_PREFERENCES: DEFAULT_PREFERENCES, validatePreferences: validatePreferences,
    serializePreferences: serializePreferences, parsePreferences: parsePreferences,
    effectiveSnap: effectiveSnap, snap: snap, editableTarget: editableTarget,
    resolveShortcut: resolveShortcut, CommandHistory: CommandHistory,
    atomicCommand: atomicCommand, valueCommand: valueCommand,
    createController: createController
  };
}));
