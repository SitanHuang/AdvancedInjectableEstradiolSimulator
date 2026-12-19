(function (root) {
  'use strict';

  var app = root.IET.app;
  var IET = app.IET;
  var State = app.State;
  var Storage = app.Storage;
  var byId = app.byId;
  var all = app.all;

  function isForceType(type) { return type === 'forceSteady' || type === 'forceInterval'; }
  function hasInterval(type) { return type !== 'injection'; }

  app.wouldDuplicateReset = function (track, event, at) {
    if (!event || !isForceType(event.type) || event.resetPrior === false) return false;
    return track.events.some(function (other) { return other.id !== event.id && isForceType(other.type) && other.resetPrior !== false && Math.abs(other.offsetHours - at) < 1e-6; });
  };
  app.updateEventFields = function () {
    var type = byId('event-type').value;
    byId('force-event-fields').hidden = !hasInterval(type);
    byId('event-cycle-count-field').hidden = type !== 'forceInterval' && type !== 'repeatInjection';
    byId('event-cycle-count-label').textContent = type === 'repeatInjection' ? 'Number of doses' : 'Previous cycles';
    byId('event-reset-prior-field').hidden = !isForceType(type);
  };
  app.updateEventTimeFields = function () {
    var calendar = byId('event-time-mode-calendar').checked;
    byId('event-calendar-time-field').hidden = !calendar;
    byId('event-offset-hours-field').hidden = calendar;
    var offset = +byId('event-offset-hours').value;
    if (Number.isFinite(offset)) byId('event-calendar-weekday').textContent = IET.chart.formatTime(app.project.settings, offset, true) + ' · ' + app.project.settings.timezone;
  };
  app.updateEventDoseNote = function () {
    var track = app.findTrack(byId('event-track').value);
    var ester = track && IET.EsterData.getEster(track.ester);
    byId('default-regimen-note').textContent = ester ? 'Doses are in ' + ester.shortName + ' (' + ester.name.toLowerCase() + ').' : 'Doses use the series ester.';
  };
  app.openEventPopover = function (trackId, offsetHours, eventId, pointer, requestedType) {
    app.populateTrackSelects();
    var found = eventId ? app.findEvent(eventId, trackId) : null;
    var source = found && found.event;
    var type = source ? source.type : requestedType || 'injection';
    var pref = app.toolState.placement[type] || app.toolState.placement.injection;
    var at = source ? source.offsetHours : offsetHours;
    app.selectedEventId = eventId || null;
    byId('event-dialog-title').textContent = source ? 'Edit event' : 'Add event';
    byId('event-id').value = source ? source.id : '';
    byId('event-track').value = found ? found.track.id : trackId;
    byId('event-type').value = type;
    byId('event-offset-hours').value = at;
    byId('event-calendar-time').value = app.calendarFromOffset(at);
    byId('event-dose').value = source ? source.doseMg : pref.doseMg || 1;
    byId('event-interval-days').value = source && source.intervalHours ? source.intervalHours / 24 : (pref.intervalHours || 84) / 24;
    byId('event-cycle-count').value = source && (source.count || source.cycles) ? (source.count || source.cycles) : pref.count || pref.cycles || 4;
    byId('event-reset-prior').checked = source ? source.resetPrior !== false : pref.resetPrior !== false;
    byId('delete-event-button').hidden = !source;
    byId('event-time-mode-calendar').checked = app.project.settings.timeMode === 'calendar';
    byId('event-time-mode-relative').checked = app.project.settings.timeMode !== 'calendar';
    app.updateEventDoseNote(); app.updateEventFields(); app.updateEventTimeFields();
    app.positionPopover(byId('event-dialog'), pointer || app.pointerFromEventId(eventId));
    byId('event-dose').focus();
  };

  byId('event-type').addEventListener('change', app.updateEventFields);
  byId('event-track').addEventListener('change', app.updateEventDoseNote);
  all('input[name="eventTimeInputMode"]').forEach(function (input) { input.addEventListener('change', app.updateEventTimeFields); });
  byId('event-offset-hours').addEventListener('input', function () { var at = +this.value; if (Number.isFinite(at)) byId('event-calendar-time').value = app.calendarFromOffset(at); app.updateEventTimeFields(); });
  byId('event-calendar-time').addEventListener('change', function () { try { byId('event-offset-hours').value = app.offsetFromCalendar(this.value); app.updateEventTimeFields(); } catch (error) { app.toast(error.message, 'error'); } });
  ['event-close-button', 'cancel-event-button'].forEach(function (id) { byId(id).addEventListener('click', function () { app.closePopover('event-dialog'); }); });
  byId('event-form').addEventListener('submit', function (submitEvent) {
    submitEvent.preventDefault();
    try {
      if (byId('event-time-mode-calendar').checked) byId('event-offset-hours').value = app.offsetFromCalendar(byId('event-calendar-time').value);
      var id = byId('event-id').value;
      var existing = id ? app.findEvent(id) : null;
      if (submitEvent.submitter && submitEvent.submitter.value === 'delete') {
        app.record('Delete event', function (next) { var found = app.findEvent(id, null, next); found.track.events = found.track.events.filter(function (item) { return item.id !== id; }); }, 'Event deleted.');
        app.selectedEventId = null; app.closePopover('event-dialog'); return;
      }
      var type = byId('event-type').value;
      var event = { id: id || State.makeId('event'), type: type, offsetHours: +byId('event-offset-hours').value, doseMg: +byId('event-dose').value };
      if (!Number.isFinite(event.offsetHours) || !(event.doseMg > 0)) throw new Error('Enter a valid time and dose.');
      if (hasInterval(type)) {
        event.intervalHours = +byId('event-interval-days').value * 24;
        if (!(event.intervalHours > 0)) throw new Error('Interval must be greater than zero.');
        if (isForceType(type)) event.resetPrior = byId('event-reset-prior').checked;
        if (type === 'forceInterval') { event.cycles = +byId('event-cycle-count').value; if (!Number.isInteger(event.cycles) || event.cycles < 1) throw new Error('Cycles must be a positive integer.'); }
        if (type === 'repeatInjection') { event.count = +byId('event-cycle-count').value; if (!Number.isInteger(event.count) || event.count < 1) throw new Error('Number of doses must be a positive integer.'); }
      }
      var targetTrackId = byId('event-track').value;
      var targetTrack = app.findTrack(targetTrackId);
      if (app.wouldDuplicateReset(targetTrack, event, event.offsetHours)) throw new Error('Only one resetting force event can occupy this time.');
      app.record(existing ? 'Edit event' : 'Add event', function (next) {
        if (existing) { var old = app.findEvent(id, null, next); old.track.events = old.track.events.filter(function (item) { return item.id !== id; }); }
        app.findTrack(targetTrackId, next).events.push(event);
      }, existing ? 'Event updated.' : 'Event added.');
      app.toolbox.updatePlacement(type, { doseMg: event.doseMg, intervalHours: event.intervalHours, cycles: event.cycles, count: event.count, resetPrior: event.resetPrior });
      app.selectedEventId = event.id; app.closePopover('event-dialog');
    } catch (error) { app.toast(error.message, 'error'); }
  });

  byId('selected-event-inspector').addEventListener('change', function () {
    if (!app.selectedEventId) return;
    try {
      var old = app.findEvent(app.selectedEventId);
      var nextEvent = app.clone(old.event);
      nextEvent.type = byId('inspector-event-type').value;
      nextEvent.offsetHours = +byId('inspector-event-time').value;
      nextEvent.doseMg = +byId('inspector-event-dose').value;
      if (hasInterval(nextEvent.type)) {
        nextEvent.intervalHours = +byId('inspector-event-interval').value * 24;
        if (isForceType(nextEvent.type)) nextEvent.resetPrior = byId('inspector-event-reset').checked;
        else delete nextEvent.resetPrior;
      }
      else { delete nextEvent.intervalHours; delete nextEvent.cycles; delete nextEvent.resetPrior; }
      if (nextEvent.type === 'forceInterval') nextEvent.cycles = +byId('inspector-event-cycles').value;
      else delete nextEvent.cycles;
      if (nextEvent.type === 'repeatInjection') nextEvent.count = +byId('inspector-event-cycles').value;
      else delete nextEvent.count;
      var targetTrackId = byId('inspector-event-track').value;
      app.record('Edit event', function (next) {
        var found = app.findEvent(app.selectedEventId, null, next); found.track.events = found.track.events.filter(function (item) { return item.id !== app.selectedEventId; });
        app.findTrack(targetTrackId, next).events.push(nextEvent);
      });
    } catch (error) { app.toast(error.message, 'error'); }
  });
  app.dismissSelectedEvent = function () {
    app.closePopover('event-dialog');
    if (!app.selectedEventId) return;
    app.selectedEventId = null;
    app.renderAll();
  };
  byId('inspector-event-close').addEventListener('click', app.dismissSelectedEvent);
  byId('inspector-event-edit').addEventListener('click', function () { var found = app.findEvent(app.selectedEventId); if (found) app.openEventPopover(found.track.id, null, found.event.id); });
  byId('inspector-event-duplicate').addEventListener('click', function () {
    var found = app.findEvent(app.selectedEventId); if (!found) return;
    var copy = app.clone(found.event); copy.id = State.makeId('event'); copy.offsetHours += app.currentSnap();
    app.record('Duplicate event', function (next) { app.findTrack(found.track.id, next).events.push(copy); }); app.selectedEventId = copy.id; app.renderAll();
  });
  byId('inspector-event-delete').addEventListener('click', function () {
    var id = app.selectedEventId; if (!id) return;
    app.record('Delete event', function (next) { var found = app.findEvent(id, null, next); found.track.events = found.track.events.filter(function (item) { return item.id !== id; }); }); app.selectedEventId = null; app.renderAll();
  });

  app.openTrackDialog = function (trackId) {
    var track = trackId && app.findTrack(trackId);
    byId('track-dialog-title').textContent = track ? 'Edit series' : 'Add series';
    byId('track-id').value = track ? track.id : '';
    byId('track-name').value = track ? track.name : 'EV 1 mg / 3.5 days';
    byId('track-ester').value = track ? track.ester : 'ev';
    byId('track-color').value = track ? track.color : State.nextColor(app.project.tracks.length);
    byId('track-visible').checked = track ? track.visible : true;
    byId('delete-track-button').hidden = !track;
    byId('track-dialog').showModal();
  };
  byId('track-form').addEventListener('submit', function (event) {
    event.preventDefault(); var action = event.submitter && event.submitter.value; if (action === 'cancel') return byId('track-dialog').close();
    var id = byId('track-id').value;
    try {
      if (action === 'delete') {
        if (app.project.tracks.length === 1) throw new Error('A project must keep at least one series.');
        app.record('Delete series', function (next) { next.tracks = next.tracks.filter(function (track) { return track.id !== id; }); next.controls.constraints = next.controls.constraints.filter(function (span) { return span.trackId !== id; }); });
      } else {
        var data = { name: byId('track-name').value.trim(), ester: byId('track-ester').value, color: byId('track-color').value, visible: byId('track-visible').checked };
        if (!data.name) throw new Error('Series name is required.');
        app.record(id ? 'Edit series' : 'Add series', function (next) { if (id) Object.assign(app.findTrack(id, next), data); else next.tracks.push(Object.assign({ id: State.makeId('track'), events: [] }, data)); });
      }
      byId('track-dialog').close();
    } catch (error) { app.toast(error.message, 'error'); }
  });

  all('[data-tool]', byId('toolbox-tools')).forEach(function (button) { button.addEventListener('click', function () { app.toolbox.setTool(app.canonicalTool(button.dataset.tool)); }); });
  byId('toolbox-undo').addEventListener('click', app.toolbox.undo); byId('toolbox-redo').addEventListener('click', app.toolbox.redo);
  byId('timeline-snap-select').addEventListener('change', function () { app.toolbox.setSnapOverride(this.value === 'auto' ? 'auto' : +this.value); });

  app.openSpanPopover = function (type, start, end, pointer) {
    app.populateTrackSelects(); byId('span-popover-id').value = ''; byId('span-popover-type').value = type;
    byId('span-popover-title').textContent = 'Add ' + type + ' span';
    byId('span-popover-time').dataset.start = start; byId('span-popover-time').dataset.end = end;
    byId('span-popover-time').textContent = IET.chart.formatTime(app.project.settings, start, true) + ' – ' + IET.chart.formatTime(app.project.settings, end, true);
    byId('span-popover-constraint-fields').hidden = type !== 'constraint'; byId('span-popover-target-fields').hidden = type !== 'target';
    var placement = app.toolState.placement[type];
    if (type === 'constraint') { byId('span-popover-min-dose').value = placement.doseMg || 1; byId('span-popover-max-dose').value = placement.doseMg || 1; byId('span-popover-spacing').value = (placement.intervalHours || 84) / 24; }
    else { byId('span-popover-target-min').value = placement.minPgMl; byId('span-popover-target-max').value = placement.maxPgMl; byId('span-popover-hard').checked = placement.hard; }
    app.positionPopover(byId('span-popover'), pointer);
  };
  ['span-popover-close', 'cancel-span-button'].forEach(function (id) { byId(id).addEventListener('click', function () { app.closePopover('span-popover'); }); });
  byId('span-form').addEventListener('submit', function (event) {
    event.preventDefault();
    try {
      var type = byId('span-popover-type').value; var start = +byId('span-popover-time').dataset.start; var end = +byId('span-popover-time').dataset.end;
      var span = { id: State.makeId(type), type: type, startHours: start, endHours: end, enabled: true };
      if (type === 'constraint') Object.assign(span, { trackId: byId('span-popover-track').value, minDoseMg: +byId('span-popover-min-dose').value, maxDoseMg: +byId('span-popover-max-dose').value, minInjections: +byId('span-popover-min-count').value, maxInjections: +byId('span-popover-max-count').value, minSpacingHours: +byId('span-popover-spacing').value * 24, snapHours: +byId('span-popover-snap').value });
      else Object.assign(span, { minPgMl: +byId('span-popover-target-min').value, maxPgMl: +byId('span-popover-target-max').value, hard: byId('span-popover-hard').checked });
      app.record('Add ' + type + ' span', function (next) { next.controls[type === 'constraint' ? 'constraints' : 'targets'].push(span); });
      app.selectedControlId = span.id; app.toolbox.updatePlacement(type, type === 'constraint' ? { doseMg: span.minDoseMg, intervalHours: span.minSpacingHours } : { minPgMl: span.minPgMl, maxPgMl: span.maxPgMl, hard: span.hard });
      app.closePopover('span-popover'); app.showTab('controls-tab');
    } catch (error) { app.toast(error.message, 'error'); }
  });

  byId('span-inspector').addEventListener('submit', function (event) { event.preventDefault(); var found = app.findControl(app.selectedControlId); if (!found) return; try { var value = app.spanFromInspector(found.item); app.record('Edit control span', function (next) { Object.assign(app.findControl(value.id, next).item, value); }); } catch (error) { app.toast(error.message, 'error'); } });
  byId('duplicate-span-button').addEventListener('click', function () { var found = app.findControl(app.selectedControlId); if (!found) return; var copy = app.clone(found.item); copy.id = State.makeId(copy.type); copy.startHours += app.currentSnap(); copy.endHours += app.currentSnap(); app.record('Duplicate control span', function (next) { next.controls[copy.type === 'constraint' ? 'constraints' : 'targets'].push(copy); }); app.selectedControlId = copy.id; app.renderAll(); });
  byId('delete-span-button').addEventListener('click', function () { var id = app.selectedControlId; if (!id) return; app.record('Delete control span', function (next) { next.controls.constraints = next.controls.constraints.filter(function (span) { return span.id !== id; }); next.controls.targets = next.controls.targets.filter(function (span) { return span.id !== id; }); }); app.selectedControlId = null; app.renderAll(); });

  var presetMap = { balanced: IET.solver.WEIGHT_PRESETS.balanced, range: IET.solver.WEIGHT_PRESETS.stayInRange, count: IET.solver.WEIGHT_PRESETS.fewerInjections, dose: IET.solver.WEIGHT_PRESETS.lowerTotalDose };
  function readWeights() { return { undershoot: +byId('solver-weight-undershoot').value, overshoot: +byId('solver-weight-overshoot').value, totalDose: +byId('solver-weight-dose').value, injections: +byId('solver-weight-count').value, variability: +byId('solver-weight-variability').value }; }
  function applySolverPreset(presetName) {
    var weights = app.clone(presetMap[presetName] || presetMap.balanced); app.setWeightInputs(weights);
    app.record('Change cost preset', function (next) { next.controls.solver.preset = presetName; next.controls.solver.weights = weights; });
  }
  byId('solver-preset').addEventListener('change', function () { applySolverPreset(this.value); });
  byId('solver-form').addEventListener('submit', function (event) {
    event.preventDefault();
    if (app.solverToken) return;
    var mode = byId('solver-mode-steady').checked ? 'steady' : 'finite'; var weights = readWeights(); var cap = +byId('solver-evaluation-cap').value; var step = +byId('solver-dose-step').value;
    try { app.record('Change solver settings', function (next) { next.controls.solver = { mode: mode, preset: byId('solver-preset').value, doseStepMg: step, maxEvaluations: cap, weights: weights }; }); }
    catch (error) { return app.toast(error.message, 'error'); }
    app.solverToken = IET.solver.createCancellationToken(); byId('cancel-solve-button').hidden = false; byId('solver-progress-wrap').hidden = false; byId('solve-button').disabled = true;
    IET.solver.solveAsync({ project: app.project, mode: mode, settings: { doseStepMg: step, evaluationLimit: cap, resultLimit: 5, beamWidth: 24 }, weights: weights, signal: app.solverToken, onProgress: function (progress) { byId('solver-progress').max = progress.limit; byId('solver-progress').value = progress.evaluations; byId('solver-progress-label').textContent = progress.evaluations.toLocaleString() + ' / ' + progress.limit.toLocaleString() + ' schedules'; } }).then(function (result) {
      app.solverToken = null; app.solverResult = result; app.selectedCandidate = result.candidates[0] || null; byId('cancel-solve-button').hidden = true; byId('solver-progress-wrap').hidden = true; byId('solver-review-sheet').hidden = false; app.renderAll();
      if (!result.candidates.length) app.toast(result.cancelled ? 'Search cancelled.' : 'No candidate met the active hard constraints.', 'warning');
    }).catch(function (error) { app.solverToken = null; byId('cancel-solve-button').hidden = true; app.toast(error.message, 'error'); app.renderAll(); });
  });
  byId('cancel-solve-button').addEventListener('click', function () { if (app.solverToken) app.solverToken.cancel(); });
  byId('apply-solver-candidate').addEventListener('click', function () {
    if (!app.selectedCandidate) return;
    var candidate = app.clone(app.selectedCandidate);
    app.record('Apply candidate simulation', function (next) {
      var track = app.findTrack(candidate.trackId, next);
      track.events = track.events.filter(function (event) { return !event.generatedBySolver; });
      candidate.events.forEach(function (event) { var copy = app.clone(event); delete copy.trackId; copy.id = State.makeId('event'); track.events.push(copy); });
    }, 'Candidate simulation applied.');
    app.selectedCandidate = null; app.solverResult = null; byId('solver-review-sheet').hidden = true; app.renderAll();
  });
  byId('close-solver-review').addEventListener('click', function () { app.selectedCandidate = null; byId('solver-review-sheet').hidden = true; app.renderAll(); });

  byId('settings-form').addEventListener('change', function (event) {
    try {
      app.record('Change settings', function (next) {
        var settings = next.settings;
        if (event.target.id === 'calibration-numerator' || event.target.id === 'calibration-denominator') { settings.calibrationNumerator = +byId('calibration-numerator').value; settings.calibrationDenominator = +byId('calibration-denominator').value; }
        else if (event.target.id === 'display-timezone') { if (!IET.time.isValidTimeZone(event.target.value)) throw new Error('Enter a valid IANA timezone.'); settings.timezone = event.target.value; }
        else if (event.target.id === 'project-epoch') settings.epoch = app.inputValueToInstant(event.target.value, settings.timezone).toISOString();
        else if (event.target.name === 'timeLabelMode') settings.timeMode = event.target.value;
        else if (event.target.id.indexOf('target-zone-') === 0) settings.targetRange = { enabled: byId('target-zone-enabled').checked, min: +byId('target-zone-min').value, max: +byId('target-zone-max').value };
        else if (event.target.id === 'y-axis-auto' || event.target.id === 'y-axis-max') settings.yAxisMax = byId('y-axis-auto').checked ? null : +byId('y-axis-max').value;
      });
    } catch (error) { app.toast(error.message, 'error'); app.renderAll(); }
  });
  app.showTab = function (id) { all('.sidebar-tab').forEach(function (tab) { var active = tab.id === id; tab.setAttribute('aria-selected', active); tab.tabIndex = active ? 0 : -1; byId(tab.getAttribute('aria-controls')).hidden = !active; }); };
  all('.sidebar-tab').forEach(function (tab, index, tabs) { tab.addEventListener('click', function () { app.showTab(tab.id); }); tab.addEventListener('keydown', function (event) { if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return; var next = (index + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length; app.showTab(tabs[next].id); tabs[next].focus(); }); });
  [byId('add-track-button'), byId('sidebar-add-track-button')].forEach(function (button) { button.addEventListener('click', function () { app.openTrackDialog(); }); });
  byId('event-search').addEventListener('input', app.renderEventList);
  byId('timeline-zoom-in').addEventListener('click', app.timeline.zoomIn); byId('timeline-zoom-out').addEventListener('click', app.timeline.zoomOut); byId('timeline-fit').addEventListener('click', app.resetView);
  byId('viewport-pan-back').addEventListener('click', function () { app.timeline.pan(-0.5); }); byId('viewport-pan-forward').addEventListener('click', function () { app.timeline.pan(0.5); });
  byId('viewport-day-zero').addEventListener('click', function () { var span = app.project.settings.viewEndHours - app.project.settings.viewStartHours; app.setView(0, span, 'Go to Day 0'); });

  byId('history-import-form').addEventListener('submit', function (event) { event.preventDefault(); var track = app.findTrack(byId('history-import-track').value); var timezone = byId('history-import-timezone').value.trim(); app.pendingImport = IET.importer.parsePastedLog(byId('history-import-text').value, { timeZone: timezone, projectEpoch: app.project.settings.epoch, existingEvents: track.events, targetTrackId: track.id }); app.pendingImport.trackId = track.id; app.renderImportPreview(); });
  byId('confirm-history-import').addEventListener('click', function () { if (!app.pendingImport) return; var imported = app.clone(app.pendingImport); app.record('Import injection history', function (next) { var track = app.findTrack(imported.trackId, next); imported.events.forEach(function (event) { event.id = State.makeId('event'); track.events.push(event); }); next.settings.importTimezone = byId('history-import-timezone').value; }, imported.events.length + ' injections imported.'); app.pendingImport = null; byId('history-import-preview').hidden = true; byId('history-import-text').value = ''; app.resetView(); });

  byId('export-project-button').addEventListener('click', function () { var blob = new Blob([Storage.serialize(app.project)], { type: 'application/json' }); var url = URL.createObjectURL(blob); var link = document.createElement('a'); link.href = url; link.download = 'estradiol-project-' + new Date().toISOString().slice(0, 10) + '.json'; link.click(); setTimeout(function () { URL.revokeObjectURL(url); }); });
  byId('import-project-button').addEventListener('click', function () { byId('project-file-input').click(); });
  byId('project-file-input').addEventListener('change', async function () { var file = this.files && this.files[0]; if (!file) return; var parsed = Storage.parse(await file.text()); this.value = ''; if (!parsed.valid) return app.toast(parsed.errors.join(' '), 'error'); app.replaceProject(parsed.project, 'Project imported.'); });
  byId('reset-project-button').addEventListener('click', function () { byId('reset-dialog').showModal(); });
  byId('reset-form').addEventListener('submit', function (event) { event.preventDefault(); var confirm = event.submitter && event.submitter.value === 'confirm'; byId('reset-dialog').close(); if (confirm) { Storage.clear(); app.replaceProject(State.createDefaultProject(), 'Illustrative project restored.'); } });
  document.addEventListener('pointerdown', function (event) { ['event-dialog', 'span-popover'].forEach(function (id) { var popover = byId(id); if (!popover.hidden && !popover.contains(event.target) && !event.target.closest('.timeline-event, .timeline-control-span')) popover.hidden = true; }); });
  if (typeof Intl.supportedValuesOf === 'function') Intl.supportedValuesOf('timeZone').forEach(function (zone) { var option = document.createElement('option'); option.value = zone; byId('timezone-options').appendChild(option); });
  window.addEventListener('keydown', function (event) { if (event.key === 'Escape') { app.dismissSelectedEvent(); app.closePopover('span-popover'); } app.toolbox.handleKeyDown(event); });
  window.addEventListener('keyup', app.toolbox.handleKeyUp);
  window.addEventListener('resize', function () { clearTimeout(app.resizeTimer); app.resizeTimer = setTimeout(app.renderAll, 100); });
}(typeof globalThis !== 'undefined' ? globalThis : this));
