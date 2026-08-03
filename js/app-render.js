(function (root) {
  'use strict';

  var app = root.IET.app;
  var IET = app.IET;
  var byId = app.byId;
  var all = app.all;

  app.renderAll = function () {
    var plotProject = app.chartProject();
    var snapOverride = app.toolState.snapOverride === 'auto' ? null : Number(app.toolState.snapOverride);
    app.timeline.render(app.project, app.selectedEventId, { activeTool: app.toolState.activeTool, snapOverrideHours: snapOverride, selectedControlId: app.selectedControlId });
    byId('timeline-content').dataset.activeTool = app.uiToolName(app.toolState.activeTool);

    // Keep the chart and timeline plot origins aligned when the timeline has a scrollbar.
    var timelineViewport = byId('timeline-viewport');
    var timelineScrollbarWidth = Math.max(0, timelineViewport.offsetWidth - timelineViewport.clientWidth);
    byId('chart-frame').style.paddingRight = timelineScrollbarWidth + 'px';

    var series = [];
    try {
      series = app.Simulation.sampleProject(plotProject, app.project.settings.viewStartHours, app.project.settings.viewEndHours, {
        widthPixels: byId('concentration-chart').clientWidth || 960, maxPoints: 2400
      });
    } catch (error) { app.toast('Curve calculation failed: ' + error.message, 'error'); }
    app.chart.render(plotProject, series);
    app.renderSettings();
    app.renderSeries();
    app.renderEventList();
    app.populateTrackSelects();
    app.renderWindowSummary();
    app.renderToolbox();
    app.renderEventInspector();
    app.renderControls();
  };

  app.renderWindowSummary = function () {
    byId('chart-window-summary').textContent = IET.chart.formatTime(app.project.settings, app.project.settings.viewStartHours, false) + ' – ' + IET.chart.formatTime(app.project.settings, app.project.settings.viewEndHours, false);
  };
  app.renderSettings = function () {
    var settings = app.project.settings;
    byId('calibration-numerator').value = settings.calibrationNumerator;
    byId('calibration-denominator').value = settings.calibrationDenominator;
    byId('display-timezone').value = settings.timezone;
    byId('history-import-timezone').value = settings.importTimezone;
    all('input[name="timeLabelMode"]').forEach(function (radio) { radio.checked = radio.value === settings.timeMode; });
    byId('project-epoch').value = app.instantInputValue(Date.parse(settings.epoch), settings.timezone);
    byId('target-zone-enabled').checked = settings.targetRange.enabled;
    byId('target-zone-min').value = settings.targetRange.min == null ? '' : settings.targetRange.min;
    byId('target-zone-max').value = settings.targetRange.max == null ? '' : settings.targetRange.max;
    byId('target-zone-min').disabled = !settings.targetRange.enabled;
    byId('target-zone-max').disabled = !settings.targetRange.enabled;
    byId('y-axis-auto').checked = settings.yAxisMax == null;
    byId('y-axis-max').disabled = settings.yAxisMax == null;
    if (settings.yAxisMax != null) byId('y-axis-max').value = settings.yAxisMax;
  };
  app.renderSeries = function () {
    var host = byId('series-list'); host.replaceChildren();
    app.project.tracks.forEach(function (track, index) {
      var row = document.createElement('tr'); row.className = 'series-card series-row';
      var nameCell = document.createElement('td');
      var main = document.createElement('button'); main.type = 'button'; main.className = 'data-cell-button';
      main.innerHTML = '<span class="track-color"></span><span></span>';
      main.querySelector('.track-color').style.background = track.color;
      main.querySelector('span:last-child').textContent = track.name;
      main.title = track.name;
      main.addEventListener('click', function () { app.openTrackDialog(track.id); });
      nameCell.appendChild(main);
      var esterCell = document.createElement('td');
      var esterName = IET.EsterData.getEster(track.ester).name;
      esterCell.textContent = esterName.replace(/^Estradiol\s+/i, ''); esterCell.title = esterName;
      var countCell = document.createElement('td'); countCell.className = 'numeric-column'; countCell.textContent = track.events.length;
      var actionsCell = document.createElement('td'); actionsCell.className = 'actions-column row-actions';
      var actionButtons = document.createElement('div'); actionButtons.className = 'row-action-buttons';
      var up = app.iconButton('↑', 'Move series up', index === 0, function () { app.record('Reorder series', function (next) { next.tracks.splice(index - 1, 0, next.tracks.splice(index, 1)[0]); }); });
      var down = app.iconButton('↓', 'Move series down', index === app.project.tracks.length - 1, function () { app.record('Reorder series', function (next) { next.tracks.splice(index + 1, 0, next.tracks.splice(index, 1)[0]); }); });
      var visible = app.iconButton(track.visible ? '◉' : '○', track.visible ? 'Hide series' : 'Show series', false, function () { app.record('Toggle series', function (next) { app.findTrack(track.id, next).visible = !track.visible; }); });
      actionButtons.append(up, down, visible); actionsCell.appendChild(actionButtons); row.append(nameCell, esterCell, countCell, actionsCell); host.appendChild(row);
    });
  };
  app.buttonCard = function (title, subtitle, color) {
    var button = document.createElement('button'); button.type = 'button'; button.className = 'card-main';
    button.innerHTML = '<span class="track-color"></span><span class="card-copy"><strong></strong><small></small></span>';
    button.querySelector('.track-color').style.background = color;
    button.querySelector('strong').textContent = title;
    button.querySelector('small').textContent = subtitle;
    return button;
  };
  app.iconButton = function (text, label, disabled, handler) {
    var button = document.createElement('button'); button.type = 'button'; button.className = 'icon-button card-action';
    button.textContent = text; button.title = label; button.setAttribute('aria-label', label); button.disabled = disabled;
    button.addEventListener('click', handler); return button;
  };
  app.renderEventList = function () {
    var host = byId('event-list'); host.replaceChildren();
    var query = byId('event-search').value.trim().toLowerCase();
    var rows = [];
    app.project.tracks.forEach(function (track) { track.events.forEach(function (event) { rows.push({ track: track, event: event }); }); });
    rows.sort(function (a, b) { return a.event.offsetHours - b.event.offsetHours; });
    byId('event-count').textContent = rows.length + ' scheduled';
    rows.filter(function (row) { return !query || (row.track.name + app.eventLabel(row.event)).toLowerCase().includes(query); }).forEach(function (row) {
      var tableRow = document.createElement('tr'); tableRow.className = 'event-card event-row';
      var eventCell = document.createElement('td');
      var button = document.createElement('button'); button.type = 'button'; button.className = 'data-cell-button';
      button.innerHTML = '<span class="track-color"></span><span></span>';
      button.querySelector('.track-color').style.background = row.track.color;
      button.querySelector('span:last-child').textContent = app.eventLabel(row.event);
      button.title = app.eventLabel(row.event);
      button.addEventListener('click', function (event) { app.openEventPopover(row.track.id, null, row.event.id, app.pointerFromElement(event.currentTarget)); });
      eventCell.appendChild(button);
      var trackCell = document.createElement('td'); trackCell.textContent = row.track.name;
      var timeCell = document.createElement('td'); timeCell.textContent = IET.chart.formatTime(app.project.settings, row.event.offsetHours, true);
      tableRow.append(eventCell, trackCell, timeCell); host.appendChild(tableRow);
    });
  };
  app.populateTrackSelects = function () {
    ['event-track', 'history-import-track', 'inspector-event-track', 'span-target-track', 'span-popover-track'].forEach(function (id) {
      var select = byId(id); if (!select) return;
      var value = select.value; select.replaceChildren();
      app.project.tracks.forEach(function (track) { var option = document.createElement('option'); option.value = track.id; option.textContent = track.name; select.appendChild(option); });
      if (app.findTrack(value)) select.value = value;
    });
  };

  app.pointerFromElement = function (element) { var rect = element.getBoundingClientRect(); return { clientX: rect.right, clientY: rect.top }; };
  app.positionPopover = function (element, pointer) {
    element.hidden = false;
    element.style.left = '0px'; element.style.top = '0px';
    var x = pointer && Number.isFinite(pointer.clientX) ? pointer.clientX + 12 : innerWidth / 2;
    var y = pointer && Number.isFinite(pointer.clientY) ? pointer.clientY + 10 : innerHeight / 3;
    var rect = element.getBoundingClientRect();
    element.style.left = Math.max(8, Math.min(innerWidth - rect.width - 8, x)) + 'px';
    element.style.top = Math.max(8, Math.min(innerHeight - rect.height - 8, y)) + 'px';
  };
  app.closePopover = function (id) { byId(id).hidden = true; };
  app.pointerFromEventId = function (id) { var element = id && document.querySelector('[data-event-id="' + CSS.escape(id) + '"]'); return element ? app.pointerFromElement(element) : null; };
  app.renderEventInspector = function () {
    var host = byId('selected-event-inspector');
    var found = app.selectedEventId && app.findEvent(app.selectedEventId);
    host.hidden = !found;
    if (!found) return;
    byId('inspector-event-track').value = found.track.id;
    byId('inspector-event-type').value = found.event.type;
    byId('inspector-event-time').value = found.event.offsetHours;
    byId('inspector-event-dose').value = found.event.doseMg;
    byId('inspector-event-interval').value = found.event.intervalHours ? found.event.intervalHours / 24 : 3.5;
    byId('inspector-event-cycles').value = found.event.cycles || 4;
    if (found.event.type === 'repeatInjection') byId('inspector-event-cycles').value = found.event.count || 4;
    byId('inspector-event-reset').checked = found.event.resetPrior !== false;
    byId('inspector-event-interval-field').hidden = found.event.type === 'injection';
    byId('inspector-event-cycles-field').hidden = found.event.type !== 'forceInterval' && found.event.type !== 'repeatInjection';
    byId('inspector-event-cycles-label').textContent = found.event.type === 'repeatInjection' ? 'Doses' : 'Cycles';
    byId('inspector-event-reset-field').hidden = found.event.type === 'injection' || found.event.type === 'repeatInjection';
  };

  app.uiToolName = function (tool) { return tool === 'repeatInjection' ? 'repeat' : tool === 'forceSteady' ? 'steady' : tool === 'forceInterval' ? 'finite' : tool; };
  app.canonicalTool = function (name) { return name === 'repeat' ? 'repeatInjection' : name === 'steady' ? 'forceSteady' : name === 'finite' ? 'forceInterval' : name; };
  app.currentSnap = function () {
    var width = Math.max(80, byId('timeline-content').clientWidth - parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--axis-left')) - 24);
    var automatic = IET.timeline.snapHours(app.project.settings.viewEndHours - app.project.settings.viewStartHours, width);
    return app.toolbox.getEffectiveSnap(automatic);
  };
  app.renderToolbox = function () {
    all('[data-tool]', byId('toolbox-tools')).forEach(function (button) {
      var active = app.canonicalTool(button.dataset.tool) === app.toolState.selectedTool;
      button.classList.toggle('is-active', active); button.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    byId('toolbox-undo').disabled = !app.toolState.canUndo; byId('toolbox-redo').disabled = !app.toolState.canRedo;
    byId('timeline-snap-select').value = String(app.toolState.snapOverride);
    var snap = app.currentSnap();
    byId('effective-snap-label').textContent = 'Effective: ' + app.formatDuration(snap);
    byId('timeline-snap-label').textContent = 'Snap: ' + app.formatDuration(snap);
    byId('timeline-viewport').classList.toggle('is-pan-mode', app.toolState.activeTool === 'pan');
  };

  app.renderControls = function () {
    var found = app.selectedControlId && app.findControl(app.selectedControlId);
    byId('control-span-empty').hidden = !!found; byId('span-inspector').hidden = !found;
    if (found) app.fillSpanInspector(found.item);
    var list = byId('control-span-list'); list.replaceChildren();
    var spans = app.project.controls.constraints.concat(app.project.controls.targets);
    byId('control-span-count').textContent = spans.filter(function (span) { return span.enabled; }).length + ' active';
    spans.forEach(function (span) {
      var button = document.createElement('button'); button.type = 'button'; button.className = 'event-card card-main';
      button.textContent = (span.type === 'constraint' ? 'Constraint' : 'Target ' + span.minPgMl + '–' + span.maxPgMl + ' pg/mL') + ' · ' + IET.chart.formatTime(app.project.settings, span.startHours, true) + ' – ' + IET.chart.formatTime(app.project.settings, span.endHours, true);
      button.addEventListener('click', function () { app.selectedControlId = span.id; app.renderAll(); }); list.appendChild(button);
    });
    var solver = app.project.controls.solver;
    byId('solver-mode-steady').checked = solver.mode === 'steady'; byId('solver-mode-finite').checked = solver.mode === 'finite';
    byId('solver-preset').value = solver.preset === 'stayInRange' ? 'range' : solver.preset === 'fewerInjections' ? 'count' : solver.preset === 'lowerTotalDose' ? 'dose' : solver.preset;
    byId('solver-dose-step').value = solver.doseStepMg; byId('solver-evaluation-cap').value = solver.maxEvaluations;
    app.setWeightInputs(solver.weights);
    var ready = app.project.controls.constraints.some(function (span) { return span.enabled; }) && app.project.controls.targets.some(function (span) { return span.enabled; });
    byId('solve-button').disabled = !ready; byId('solver-readiness').textContent = ready ? 'Ready to compare candidate simulations.' : 'Add and enable a constraint and a target to solve.';
    app.renderSolverModelSummary();
    app.renderSolverCandidates();
  };
  app.renderSolverModelSummary = function () {
    var constraint = app.project.controls.constraints.find(function (span) { return span.enabled; });
    var track = constraint && app.findTrack(constraint.trackId) || app.project.tracks[0];
    var ester = track && IET.EsterData.getEster(track.ester);
    var settings = app.project.settings;
    byId('solver-model-summary').textContent = 'Candidate simulation using ' + (ester ? ester.name : 'the current ester model') + ', calibration ' + settings.calibrationNumerator + ' / ' + settings.calibrationDenominator + ' (' + (settings.calibrationNumerator / settings.calibrationDenominator).toFixed(3).replace(/0+$/, '').replace(/\.$/, '') + '×), the project epoch, and existing non-reset events.';
  };
  app.fillSpanInspector = function (span) {
    byId('span-id').value = span.id; byId('span-enabled').checked = span.enabled; byId('span-start-hours').value = span.startHours; byId('span-end-hours').value = span.endHours;
    byId('span-inspector-title').textContent = span.type === 'constraint' ? 'Constraint span' : 'Target span';
    byId('span-calendar-summary').textContent = IET.chart.formatTime(app.project.settings, span.startHours, true) + ' – ' + IET.chart.formatTime(app.project.settings, span.endHours, true);
    byId('constraint-span-fields').hidden = span.type !== 'constraint'; byId('target-span-fields').hidden = span.type !== 'target';
    if (span.type === 'constraint') { byId('span-target-track').value = span.trackId; byId('span-min-dose').value = span.minDoseMg; byId('span-max-dose').value = span.maxDoseMg; byId('span-min-count').value = span.minInjections; byId('span-max-count').value = span.maxInjections; byId('span-min-spacing').value = span.minSpacingHours / 24; byId('span-permitted-snap').value = span.snapHours; }
    else { byId('span-target-min').value = span.minPgMl; byId('span-target-max').value = span.maxPgMl; byId('span-target-hard').checked = span.hard; }
  };
  app.spanFromInspector = function (original) {
    var span = app.clone(original); span.enabled = byId('span-enabled').checked; span.startHours = +byId('span-start-hours').value; span.endHours = +byId('span-end-hours').value;
    if (span.type === 'constraint') Object.assign(span, { trackId: byId('span-target-track').value, minDoseMg: +byId('span-min-dose').value, maxDoseMg: +byId('span-max-dose').value, minInjections: +byId('span-min-count').value, maxInjections: +byId('span-max-count').value, minSpacingHours: +byId('span-min-spacing').value * 24, snapHours: +byId('span-permitted-snap').value });
    else Object.assign(span, { minPgMl: +byId('span-target-min').value, maxPgMl: +byId('span-target-max').value, hard: byId('span-target-hard').checked });
    return span;
  };
  app.setWeightInputs = function (weights) { byId('solver-weight-undershoot').value = weights.undershoot; byId('solver-weight-overshoot').value = weights.overshoot; byId('solver-weight-dose').value = weights.totalDose; byId('solver-weight-count').value = weights.injections; byId('solver-weight-variability').value = weights.variability; };
  app.renderSolverCandidates = function () {
    var host = byId('solver-candidate-list'); host.replaceChildren();
    if (!app.solverResult) return;
    app.solverResult.candidates.forEach(function (candidate, index) {
      var button = document.createElement('button'); button.type = 'button'; button.className = 'solver-candidate' + (candidate === app.selectedCandidate ? ' is-selected' : '');
      button.setAttribute('aria-selected', candidate === app.selectedCandidate ? 'true' : 'false');
      var injections = candidate.events.filter(function (event) { return event.type === 'injection'; });
      button.innerHTML = '<strong></strong><span class="candidate-metrics"></span><small class="candidate-schedule"></small><small class="candidate-cost"></small>';
      button.querySelector('strong').textContent = 'Candidate simulation ' + (index + 1) + ' · ' + (candidate.summary || candidate.metrics.injectionCount + ' injections');
      button.querySelector('.candidate-metrics').textContent = Math.round(candidate.metrics.timeInRange * 100) + '% in range · ' + candidate.metrics.minPgMl.toFixed(0) + '–' + candidate.metrics.maxPgMl.toFixed(0) + ' pg/mL · mean ' + candidate.metrics.meanPgMl.toFixed(0) + ' · ' + candidate.metrics.totalDoseMg.toFixed(2) + ' mg total · ' + candidate.metrics.injectionCount + ' injection' + (candidate.metrics.injectionCount === 1 ? '' : 's');
      button.querySelector('.candidate-schedule').textContent = injections.map(function (event) { return IET.chart.formatTime(app.project.settings, event.offsetHours, true) + ' · ' + event.doseMg.toFixed(2) + ' mg'; }).join(' | ');
      var weighted = candidate.cost.weighted;
      button.querySelector('.candidate-cost').textContent = 'Cost ' + candidate.cost.total.toFixed(4) + ' · under ' + weighted.undershoot.toFixed(3) + ' · over ' + weighted.overshoot.toFixed(3) + ' · dose ' + weighted.totalDose.toFixed(3) + ' · count ' + weighted.injections.toFixed(3) + ' · variability ' + weighted.variability.toFixed(3);
      button.addEventListener('click', function () { app.selectedCandidate = candidate; app.renderAll(); }); host.appendChild(button);
    });
    byId('apply-solver-candidate').disabled = !app.selectedCandidate;
  };
  app.renderImportPreview = function () {
    byId('history-import-preview').hidden = false;
    byId('import-preview-summary').textContent = app.pendingImport.importableRows.length + ' ready · ' + app.pendingImport.duplicates.length + ' duplicates · ' + app.pendingImport.errors.length + ' errors';
    byId('import-preview-errors').hidden = !app.pendingImport.errors.length;
    byId('import-preview-errors').textContent = app.pendingImport.errors.map(function (error) { return error.reason; }).join(' ');
    var host = byId('import-preview-rows'); host.replaceChildren();
    app.pendingImport.rows.forEach(function (row) { var item = document.createElement('div'); item.className = 'preview-row'; item.textContent = row.doseMg + ' mg · ' + row.timestampText + ' · ' + IET.chart.formatTime(app.project.settings, row.offsetHours, true); host.appendChild(item); });
    byId('confirm-history-import').disabled = !app.pendingImport.events.length;
  };
  app.toast = function (message, type) {
    if (!message) return;
    var item = document.createElement('div'); item.className = 'toast' + (type ? ' toast-' + type : ''); item.textContent = message;
    byId('toast-region').appendChild(item); setTimeout(function () { item.remove(); }, 4200);
  };
}(typeof globalThis !== 'undefined' ? globalThis : this));
