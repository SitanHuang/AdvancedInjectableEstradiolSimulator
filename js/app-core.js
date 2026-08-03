(function (root) {
  'use strict';

  var IET = root.IET;
  var State = IET.state;
  var Storage = IET.storage;
  var Simulation = IET.Simulation;
  var app = {
    IET: IET,
    State: State,
    Storage: Storage,
    Simulation: Simulation,
    project: Storage.load().project || State.createDefaultProject(),
    selectedEventId: null,
    selectedControlId: null,
    pendingImport: null,
    solverResult: null,
    selectedCandidate: null,
    solverToken: null,
    saveTimer: null,
    resizeTimer: null,
    toolState: null
  };

  app.byId = function (id) { return document.getElementById(id); };
  app.all = function (selector, host) { return Array.prototype.slice.call((host || document).querySelectorAll(selector)); };
  app.clone = function (value) { return JSON.parse(JSON.stringify(value)); };
  app.pad = function (value) { return String(value).padStart(2, '0'); };
  app.findTrack = function (id, source) { return (source || app.project).tracks.find(function (track) { return track.id === id; }); };
  app.findEvent = function (id, trackId, source) {
    var project = source || app.project;
    var tracks = trackId ? [app.findTrack(trackId, project)] : project.tracks;
    for (var i = 0; i < tracks.length; i += 1) {
      if (!tracks[i]) continue;
      var event = tracks[i].events.find(function (item) { return item.id === id; });
      if (event) return { track: tracks[i], event: event };
    }
    return null;
  };
  app.findControl = function (id, source) {
    var controls = (source || app.project).controls;
    var constraint = controls.constraints.find(function (item) { return item.id === id; });
    if (constraint) return { item: constraint, list: controls.constraints };
    var target = controls.targets.find(function (item) { return item.id === id; });
    return target ? { item: target, list: controls.targets } : null;
  };

  app.eventLabel = function (event) {
    if (event.type === 'injection') return event.doseMg + ' mg injection';
    if (event.type === 'repeatInjection') return event.count + ' injections · ' + event.doseMg + ' mg/' + app.formatDuration(event.intervalHours);
    if (event.type === 'forceSteady') return 'Steady-state seed · ' + event.doseMg + ' mg/' + app.formatDuration(event.intervalHours);
    return event.cycles + '-cycle seed · ' + event.doseMg + ' mg/' + app.formatDuration(event.intervalHours);
  };
  app.formatDuration = function (hours) { return hours < 24 ? hours + ' hour' + (hours === 1 ? '' : 's') : (hours / 24) + ' day' + (hours === 24 ? '' : 's'); };
  app.instantInputValue = function (ms, timezone) {
    try { var p = IET.time.zonedParts(ms, timezone); return p.year + '-' + app.pad(p.month) + '-' + app.pad(p.day) + 'T' + app.pad(p.hour) + ':' + app.pad(p.minute); }
    catch (_) { return ''; }
  };
  app.inputValueToInstant = function (value, timezone) {
    var match = String(value).match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/);
    if (!match) throw new Error('Choose a valid calendar date and time.');
    return IET.time.zonedDateTimeToInstant({ year: +match[1], month: +match[2], day: +match[3], hour: +match[4], minute: +match[5], second: 0 }, timezone);
  };
  app.offsetFromCalendar = function (value) { return (app.inputValueToInstant(value, app.project.settings.timezone).getTime() - Date.parse(app.project.settings.epoch)) / 3600000; };
  app.calendarFromOffset = function (hours) { return app.instantInputValue(Date.parse(app.project.settings.epoch) + hours * 3600000, app.project.settings.timezone); };

  app.setProject = function (value) { app.project = app.clone(value); };
  app.record = function (label, mutator, message) {
    var before = app.clone(app.project);
    var after = app.clone(app.project);
    mutator(after);
    var checked = State.validateProject(after);
    if (!checked.valid) throw new Error(checked.errors.join(' '));
    app.toolbox.execute(IET.toolbox.valueCommand(app.setProject, before, checked.project, label));
    if (message) app.toast(message);
  };
  app.replaceProject = function (next, message) {
    var checked = State.validateProject(next);
    if (!checked.valid) throw new Error(checked.errors.join(' '));
    app.project = checked.project;
    app.selectedEventId = null;
    app.selectedControlId = null;
    app.selectedCandidate = null;
    app.toolbox.clearHistory();
    app.renderAll();
    app.scheduleSave();
    if (message) app.toast(message);
  };
  app.scheduleSave = function () {
    app.byId('save-status').lastChild.textContent = ' Saving…';
    clearTimeout(app.saveTimer);
    app.saveTimer = setTimeout(function () {
      var result = Storage.save(app.project);
      app.byId('save-status').lastChild.textContent = result.ok ? ' Data saved locally to browser' : ' Not saved';
      app.byId('save-status').classList.toggle('has-warning', !result.ok);
      if (result.warning) app.toast(result.warning, 'warning');
    }, 250);
  };
  app.fitRange = function () {
    var times = [];
    app.project.tracks.forEach(function (track) { track.events.forEach(function (event) {
      times.push(event.offsetHours);
      if (event.type === 'repeatInjection') times.push(event.offsetHours + event.intervalHours * (event.count - 1));
    }); });
    app.project.controls.constraints.concat(app.project.controls.targets).forEach(function (span) { times.push(span.startHours, span.endHours); });
    if (!times.length) return [0, 336];
    var min = Math.min.apply(Math, times);
    var max = Math.max.apply(Math, times);
    var padding = Math.max(24, (max - min) * 0.12);
    return [min - padding, max + padding];
  };
  app.setView = function (start, end, label) {
    app.record(label || 'Change viewport', function (next) {
      next.settings.viewStartHours = start;
      next.settings.viewEndHours = end;
    });
  };
  app.resetView = function () { var range = app.fitRange(); app.setView(range[0], range[1], 'Reset viewport'); };

  app.toolbox = IET.toolbox.createController({
    onChange: function (state, reason) {
      app.toolState = state;
      app.renderAll();
      if (reason === 'command' || reason === 'undo' || reason === 'redo') app.scheduleSave();
    }
  });
  app.toolState = app.toolbox.getState();

  app.chart = IET.chart.create({
    svg: app.byId('concentration-chart'), legend: app.byId('chart-legend'), tooltip: app.byId('chart-tooltip'),
    onToggleTrack: function (trackId) {
      app.record('Toggle series', function (next) { var track = app.findTrack(trackId, next); track.visible = !track.visible; });
    },
    onViewChange: function (start, end) { app.setView(start, end); },
    onResetView: app.resetView
  });

  app.timeline = IET.timeline.create({
    root: app.byId('timeline-content'),
    onCreate: function (trackId, offsetHours, pointer, activeTool) {
      var type = activeTool === 'repeatInjection' || activeTool === 'forceSteady' || activeTool === 'forceInterval' ? activeTool : 'injection';
      app.openEventPopover(trackId, offsetHours, null, pointer, type);
    },
    onSelect: function (eventId, trackId) {
      if (!eventId) return app.openTrackDialog(trackId);
      app.selectedEventId = eventId;
      app.selectedControlId = null;
      app.renderAll();
      app.openEventPopover(trackId, null, eventId, null);
    },
    onMove: function (trackId, eventId, offsetHours) {
      var found = app.findEvent(eventId, trackId);
      if (!found) return;
      if (app.wouldDuplicateReset(found.track, found.event, offsetHours)) return app.toast('Only one resetting force event can occupy this time.', 'error');
      app.record('Move event', function (next) { app.findEvent(eventId, trackId, next).event.offsetHours = offsetHours; });
      app.selectedEventId = eventId;
      app.renderAll();
    },
    onViewChange: function (start, end) { app.setView(start, end); },
    onResetView: app.resetView,
    onCreateSpan: function (type, start, end, pointer) { app.openSpanPopover(type, start, end, pointer); },
    onSelectControl: function (id) { app.selectedControlId = id; app.selectedEventId = null; app.showTab('controls-tab'); app.renderAll(); },
    onChangeControl: function (id, values) {
      app.record('Move control span', function (next) { Object.assign(app.findControl(id, next).item, values); });
      app.selectedControlId = id;
      app.renderAll();
    }
  });

  app.chartProject = function () {
    if (!app.selectedCandidate) return app.project;
    var preview = app.clone(app.project);
    var source = app.findTrack(app.selectedCandidate.trackId, preview);
    if (!source) return preview;
    var previewTrack = app.clone(source);
    previewTrack.id = '__candidate-preview';
    previewTrack.name = 'Candidate simulation';
    previewTrack.color = '#d97706';
    previewTrack.events = source.events.filter(function (event) { return !event.generatedBySolver; }).concat(app.clone(app.selectedCandidate.events).map(function (event) {
      delete event.trackId;
      return event;
    }));
    preview.tracks.push(previewTrack);
    return preview;
  };

  root.IET.app = app;
}(typeof globalThis !== 'undefined' ? globalThis : this));
