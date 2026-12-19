(function (root, factory) {
  var api = factory();
  root.IET = root.IET || {};
  root.IET.timeline = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var HOUR_MS = 3600000;
  var DAY_HOURS = 24;
  var WEEK_HOURS = 168;
  var ZOOM_SPANS = [12, 24, 72, 168, 336, 672, 2016, 4368, 8760, 17520];

  function gridLevel(spanHours, widthPixels) {
    var width = Math.max(320, Number(widthPixels) || 720);
    if (spanHours <= width / 5) return 'hour';
    if (spanHours <= width * DAY_HOURS / 34) return 'day';
    return 'week';
  }

  function snapHours(spanHours, widthPixels) {
    var level = gridLevel(spanHours, widthPixels);
    return level === 'hour' ? 1 : level === 'day' ? DAY_HOURS : WEEK_HOURS;
  }

  // Retained for compatibility with the first timeline API. Grid generation no
  // longer uses arbitrary hour multiples; calendarTicks is the source of truth.
  function majorHours(spanHours, widthPixels) {
    var level = gridLevel(spanHours, widthPixels);
    return level === 'hour' ? 6 : level === 'day' ? DAY_HOURS : WEEK_HOURS;
  }

  function snap(value, increment) {
    var safeIncrement = Math.max(1, Number(increment) || 1);
    return Math.round(value / safeIncrement) * safeIncrement;
  }

  function eventLabel(event) {
    if (event.type === 'injection') return event.doseMg + ' mg injection';
    if (event.type === 'repeatInjection') return event.count + ' doses · ' + event.doseMg + ' mg/' + (event.intervalHours / 24) + 'd';
    if (event.type === 'forceSteady' || event.type === 'force-steady-state') return 'Steady state · ' + event.doseMg + ' mg/' + (event.intervalHours / 24) + 'd';
    return event.cycles + ' cycles · ' + event.doseMg + ' mg/' + (event.intervalHours / 24) + 'd';
  }

  function formatTime(settings, hours, detailed) {
    if (typeof globalThis !== 'undefined' && globalThis.IET && globalThis.IET.chart) {
      return globalThis.IET.chart.formatTime(settings, hours, detailed);
    }
    return 'Hour ' + (hours < 0 ? '−' : '+') + Math.abs(hours);
  }

  function formatter(timeZone) {
    return new Intl.DateTimeFormat('en-US-u-ca-gregory-nu-latn', {
      timeZone: timeZone,
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
    });
  }

  function zonedParts(instantMs, timeZone) {
    var values = {};
    formatter(timeZone).formatToParts(new Date(instantMs)).forEach(function (part) {
      if (/^(year|month|day|hour|minute|second)$/.test(part.type)) values[part.type] = Number(part.value);
    });
    return values;
  }

  function zoneOffsetMs(instantMs, timeZone) {
    var parts = zonedParts(instantMs, timeZone);
    return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second) - Math.floor(instantMs / 1000) * 1000;
  }

  function wallMidnightMs(parts, timeZone) {
    var wall = Date.UTC(parts.year, parts.month - 1, parts.day);
    var candidate = wall;
    for (var i = 0; i < 4; i += 1) candidate = wall - zoneOffsetMs(candidate, timeZone);
    return candidate;
  }

  function shiftDate(parts, days) {
    var date = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + days));
    return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() };
  }

  function weekday(parts) {
    return new Date(Date.UTC(parts.year, parts.month - 1, parts.day)).getUTCDay();
  }

  function calendarLabel(settings, time, level) {
    var instant = new Date(Date.parse(settings.epoch) + time * HOUR_MS);
    if (settings.timeMode !== 'calendar') return formatTime(settings, time, false);
    if (level === 'day') {
      try {
        var weekdayText = new Intl.DateTimeFormat(undefined, { timeZone: settings.timezone, weekday: 'short' }).format(instant);
        var dayText = new Intl.DateTimeFormat(undefined, { timeZone: settings.timezone, day: 'numeric' }).format(instant);
        return weekdayText + ' ' + dayText;
      } catch (_) { return formatTime(settings, time, false); }
    }
    var options = { timeZone: settings.timezone, weekday: 'short' };
    if (level === 'hour') {
      options.hour = 'numeric';
    } else if (level === 'week') {
      options.month = 'short';
      options.day = 'numeric';
    }
    try { return new Intl.DateTimeFormat(undefined, options).format(instant); }
    catch (_) { return formatTime(settings, time, false); }
  }

  function calendarTicks(settings, start, end, widthPixels) {
    var span = end - start;
    var level = gridLevel(span, widthPixels);
    var epochMs = Date.parse(settings.epoch);
    var zone = settings.timezone || 'UTC';
    var ticks = [];
    if (!Number.isFinite(epochMs) || !Number.isFinite(start) || !Number.isFinite(end) || end <= start) return ticks;

    if (level === 'hour') {
      var firstHour = Math.ceil(start - 1e-9) || 0;
      for (var hour = firstHour; hour <= end + 1e-9; hour += 1) {
        var parts = zonedParts(epochMs + hour * HOUR_MS, zone);
        var major = parts.minute === 0 && parts.hour % 6 === 0;
        ticks.push({ time: hour, level: level, major: major, label: major ? calendarLabel(settings, hour, level) : '' });
      }
      return ticks;
    }

    var localDate = zonedParts(epochMs + start * HOUR_MS, zone);
    var cursor = { year: localDate.year, month: localDate.month, day: localDate.day };
    if (level === 'week') {
      var sinceMonday = (weekday(cursor) + 6) % 7;
      cursor = shiftDate(cursor, -sinceMonday);
    }
    var stepDays = level === 'week' ? 7 : 1;
    for (var guard = 0; guard < 20000; guard += 1) {
      var time = (wallMidnightMs(cursor, zone) - epochMs) / HOUR_MS;
      if (time > end + 1e-7) break;
      if (time >= start - 1e-7) {
        ticks.push({
          time: time,
          level: level,
          major: level === 'week' || weekday(cursor) === 1,
          label: calendarLabel(settings, time, level)
        });
      }
      cursor = shiftDate(cursor, stepDays);
    }
    return ticks;
  }

  function pointerPayload(event) {
    return { clientX: event.clientX, clientY: event.clientY };
  }

  function create(options) {
    var host = options.root;
    var onCreate = options.onCreate || function () {};
    var onSelect = options.onSelect || function () {};
    var onMove = options.onMove || function () {};
    var onViewChange = options.onViewChange || function () {};
    var onResetView = options.onResetView || function () {};
    var onCreateSpan = options.onCreateSpan || function () {};
    var onSelectControl = options.onSelectControl || function () {};
    var onChangeControl = options.onChangeControl || function () {};
    var selectedId = null;
    var currentProject = null;
    var currentUiState = {};
    var axisLeft = 68;
    var rightInset = 24;

    host.classList.add('viewport-navigation-surface', 'timeline-navigation-surface');
    host.style.setProperty('--track-label-width', 'var(--axis-left, 68px)');

    function readAxisLeft() {
      if (typeof getComputedStyle !== 'function') return 68;
      var value = parseFloat(getComputedStyle(host).getPropertyValue('--axis-left'));
      return Number.isFinite(value) ? value : 68;
    }

    function activeTool() { return currentUiState.activeTool || 'select'; }
    function isSpanTool() { return activeTool() === 'constraint' || activeTool() === 'target'; }
    function effectiveSnap(span, width) {
      var override = Number(currentUiState.snapOverrideHours);
      return Number.isFinite(override) && override > 0 ? Math.max(1, override) : snapHours(span, width);
    }

    function render(project, selectedEventId, uiState) {
      currentProject = project;
      currentUiState = uiState || {};
      selectedId = selectedEventId || null;
      host.replaceChildren();
      axisLeft = readAxisLeft();
      var start = project.settings.viewStartHours;
      var end = project.settings.viewEndHours;
      var span = end - start;
      var width = Math.max(axisLeft + rightInset + 80, host.clientWidth || 900);
      var plotWidth = Math.max(80, width - axisLeft - rightInset);
      var increment = effectiveSnap(span, plotWidth);
      var ticks = calendarTicks(project.settings, start, end, plotWidth);

      var ruler = document.createElement('div');
      ruler.className = 'timeline-ruler';
      var spacer = document.createElement('div');
      spacer.className = 'timeline-ruler-label';
      spacer.textContent = 'Series';
      ruler.appendChild(spacer);
      var rulerGrid = document.createElement('div');
      rulerGrid.className = 'timeline-ruler-grid';
      rulerGrid.style.marginRight = rightInset + 'px';
      addGrid(rulerGrid, project.settings, start, end, ticks, true);
      ruler.appendChild(rulerGrid);
      host.appendChild(ruler);

      if (project.controls) renderControlRow(project, start, end, span, plotWidth, increment, ticks);
      project.tracks.forEach(function (track) {
        renderTrackRow(project, track, start, end, span, plotWidth, increment, ticks);
      });
    }

    function baseRow(labelText, className) {
      var row = document.createElement('div');
      row.className = 'timeline-row ' + (className || '');
      var label = document.createElement('button');
      label.type = 'button';
      label.className = 'timeline-track-label';
      label.textContent = labelText;
      row.appendChild(label);
      var grid = document.createElement('div');
      grid.className = 'timeline-row-grid';
      grid.style.marginRight = rightInset + 'px';
      row.appendChild(grid);
      return { row: row, label: label, grid: grid };
    }

    function renderControlRow(project, start, end, span, plotWidth, increment, ticks) {
      var parts = baseRow('Control', 'timeline-control-row');
      parts.label.classList.add('timeline-control-label');
      parts.label.disabled = true;
      parts.grid.classList.add('timeline-control-grid');
      parts.grid.setAttribute('aria-label', 'Constraint and concentration target spans');
      addGrid(parts.grid, project.settings, start, end, ticks, false);
      attachHover(parts.grid, project.settings, start, end, increment, true);
      parts.grid.addEventListener('pointerdown', function (event) {
        if (!isSpanTool() || event.button !== 0 || event.target.closest('.timeline-control-span')) return;
        beginSpanCreate(event, parts.grid, activeTool(), start, span, increment);
      });
      var controls = (project.controls.constraints || []).concat(project.controls.targets || []);
      controls.forEach(function (control) {
        if (control.endHours < start || control.startHours > end) return;
        renderControl(parts.grid, project.settings, control, start, span, increment);
      });
      parts.grid.style.minHeight = '58px';
      host.appendChild(parts.row);
    }

    function renderControl(grid, settings, control, start, span, increment) {
      var leftTime = Math.max(start, control.startHours);
      var rightTime = Math.min(start + span, control.endHours);
      var block = document.createElement('div');
      block.className = 'timeline-control-span control-' + control.type + (currentUiState.selectedControlId === control.id ? ' is-selected' : '') + (control.enabled === false ? ' is-disabled' : '');
      block.dataset.controlId = control.id;
      block.dataset.controlType = control.type;
      block.tabIndex = 0;
      block.style.left = ((leftTime - start) / span * 100) + '%';
      block.style.width = Math.max(0.35, (rightTime - leftTime) / span * 100) + '%';
      block.setAttribute('role', 'button');
      block.setAttribute('aria-label', controlLabel(control) + ' from ' + formatTime(settings, control.startHours, true) + ' to ' + formatTime(settings, control.endHours, true));
      var startHandle = document.createElement('span');
      startHandle.className = 'timeline-control-handle is-start';
      startHandle.dataset.edge = 'start';
      var body = document.createElement('span');
      body.className = 'timeline-control-body';
      body.textContent = controlLabel(control);
      var endHandle = document.createElement('span');
      endHandle.className = 'timeline-control-handle is-end';
      endHandle.dataset.edge = 'end';
      block.append(startHandle, body, endHandle);
      block.addEventListener('click', function (event) {
        event.stopPropagation();
        onSelectControl(control.id, control.type);
      });
      block.addEventListener('pointerdown', function (event) {
        if (event.button !== 0) return;
        var mode = event.target.dataset.edge || 'body';
        beginControlDrag(event, grid, control, start, span, increment, block, mode);
      });
      block.addEventListener('keydown', function (event) {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onSelectControl(control.id, control.type);
        } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
          event.preventDefault();
          var delta = event.key === 'ArrowLeft' ? -increment : increment;
          onChangeControl(control.id, { startHours: control.startHours + delta, endHours: control.endHours + delta }, 'body');
        }
      });
      grid.appendChild(block);
    }

    function controlLabel(control) {
      if (control.type === 'constraint') return 'Constraint';
      var band = control.minPgMl != null && control.maxPgMl != null ? ' · ' + control.minPgMl + '–' + control.maxPgMl + ' pg/mL' : '';
      return 'Target' + band;
    }

    function renderTrackRow(project, track, start, end, span, plotWidth, increment, ticks) {
      var parts = baseRow('', 'timeline-series-row');
      parts.row.dataset.trackId = track.id;
      parts.label.innerHTML = '<span class="track-color" style="background:' + track.color + '"></span><span></span>';
      parts.label.lastElementChild.textContent = track.name;
      parts.label.addEventListener('click', function () { onSelect(null, track.id); });
      parts.grid.setAttribute('role', 'gridcell');
      parts.grid.setAttribute('aria-label', 'Events for ' + track.name + '. Click to add an event.');
      addGrid(parts.grid, project.settings, start, end, ticks, false);
      attachHover(parts.grid, project.settings, start, end, increment, false);
      parts.grid.addEventListener('click', function (event) {
        if (activeTool() === 'pan' || isSpanTool() || event.target.closest('.timeline-event')) return;
        var rect = parts.grid.getBoundingClientRect();
        var raw = start + (event.clientX - rect.left) / rect.width * span;
        onCreate(track.id, snap(raw, increment), pointerPayload(event), activeTool());
      });

      var lanes = [];
      track.events.filter(function (event) {
        var eventEnd = event.type === 'repeatInjection' ? event.offsetHours + event.intervalHours * (event.count - 1) : event.offsetHours;
        return eventEnd >= start && event.offsetHours <= end;
      }).forEach(function (event) {
        var left = (event.offsetHours - start) / span * 100;
        var pixel = (event.offsetHours - start) / span * plotWidth;
        var lane = 0;
        while (lanes[lane] !== undefined && pixel - lanes[lane] < 104) lane += 1;
        lanes[lane] = pixel;
        if (event.type === 'injection' || event.type === 'repeatInjection') {
          var doseCount = event.type === 'repeatInjection' ? event.count : 1;
          for (var doseIndex = 0; doseIndex < doseCount; doseIndex += 1) {
            var doseTime = event.offsetHours + (event.type === 'repeatInjection' ? event.intervalHours * doseIndex : 0);
            if (doseTime < start || doseTime > end) continue;
            var exactLine = document.createElement('span');
            exactLine.className = 'timeline-event-line timeline-injection-line';
            exactLine.dataset.eventId = event.id;
            exactLine.style.left = ((doseTime - start) / span * 100) + '%';
            exactLine.style.setProperty('--event-color', track.color);
            parts.grid.appendChild(exactLine);
          }
        }
        var block = document.createElement('button');
        block.type = 'button';
        block.className = 'timeline-event timeline-event-chip event-' + event.type + (event.id === selectedId ? ' is-selected' : '');
        block.dataset.eventId = event.id;
        block.style.left = left + '%';
        block.style.top = (7 + lane * 29) + 'px';
        block.style.borderColor = track.color;
        block.style.setProperty('--event-color', track.color);
        block.setAttribute('aria-selected', event.id === selectedId ? 'true' : 'false');
        block.textContent = eventLabel(event);
        block.title = eventLabel(event) + ' at ' + formatTime(project.settings, event.offsetHours, true) + '. Drag to move.';
        block.addEventListener('keydown', function (keyEvent) {
          if (keyEvent.key === 'ArrowLeft' || keyEvent.key === 'ArrowRight') {
            keyEvent.preventDefault();
            onMove(track.id, event.id, event.offsetHours + (keyEvent.key === 'ArrowLeft' ? -increment : increment));
          } else if (keyEvent.key === 'Enter' || keyEvent.key === ' ') {
            keyEvent.preventDefault();
            onSelect(event.id, track.id);
          }
        });
        block.addEventListener('pointerdown', function (pointerEvent) {
          beginEventDrag(pointerEvent, parts.grid, track.id, event, start, span, increment, block);
        });
        parts.grid.appendChild(block);
      });
      parts.grid.style.minHeight = Math.max(62, 14 + Math.max(1, lanes.length) * 29) + 'px';
      host.appendChild(parts.row);
    }

    function addGrid(gridHost, settings, start, end, ticks, labels) {
      ticks.forEach(function (tick) {
        var line = document.createElement('span');
        line.className = 'timeline-grid-line ' + (tick.major ? 'is-major' : 'is-minor') + ' grid-' + tick.level;
        line.style.left = ((tick.time - start) / (end - start) * 100) + '%';
        line.dataset.offsetHours = tick.time;
        if (labels && tick.label) {
          var text = document.createElement('span');
          text.className = 'timeline-ruler-text timeline-' + tick.level + '-label';
          text.textContent = tick.label;
          line.appendChild(text);
        }
        gridHost.appendChild(line);
      });
      var epoch = Date.parse(settings.epoch);
      var nowHours = Number.isFinite(epoch) ? (Date.now() - epoch) / 3600000 : null;
      if (Number.isFinite(nowHours) && nowHours >= start && nowHours <= end) {
        var today = document.createElement('span');
        today.className = 'timeline-today-line';
        today.style.left = ((nowHours - start) / (end - start) * 100) + '%';
        if (labels) {
          var todayLabel = document.createElement('span');
          todayLabel.className = 'timeline-today-label';
          todayLabel.textContent = 'Today';
          today.appendChild(todayLabel);
        }
        gridHost.appendChild(today);
      }
    }

    function attachHover(grid, settings, start, end, increment, controlsOnly) {
      var cell = document.createElement('span');
      cell.className = 'timeline-hover-cell';
      cell.hidden = true;
      var overlay = document.createElement('span');
      overlay.className = 'timeline-hover-time';
      overlay.hidden = true;
      grid.append(cell, overlay);
      grid.addEventListener('pointermove', function (event) {
        if (activeTool() === 'pan' || (controlsOnly && !isSpanTool()) || (!controlsOnly && isSpanTool()) || event.target.closest('.timeline-event, .timeline-control-span')) {
          cell.hidden = true;
          overlay.hidden = true;
          return;
        }
        var rect = grid.getBoundingClientRect();
        var raw = start + (event.clientX - rect.left) / Math.max(1, rect.width) * (end - start);
        var time = snap(raw, increment);
        var cellStart = time - increment / 2;
        cell.style.left = ((cellStart - start) / (end - start) * 100) + '%';
        cell.style.width = (increment / (end - start) * 100) + '%';
        cell.hidden = false;
        overlay.textContent = formatTime(settings, time, true);
        overlay.style.left = ((time - start) / (end - start) * 100) + '%';
        overlay.hidden = false;
      });
      grid.addEventListener('pointerleave', function () { cell.hidden = true; overlay.hidden = true; });
    }

    function beginSpanCreate(pointerEvent, grid, type, start, span, increment) {
      pointerEvent.preventDefault();
      var rect = grid.getBoundingClientRect();
      var origin = snap(start + (pointerEvent.clientX - rect.left) / rect.width * span, increment);
      var current = origin;
      var preview = document.createElement('span');
      preview.className = 'timeline-control-span is-preview control-' + type;
      grid.appendChild(preview);
      function paint() {
        var low = Math.min(origin, current);
        var high = Math.max(origin, current);
        if (high === low) high += increment;
        preview.style.left = ((low - start) / span * 100) + '%';
        preview.style.width = ((high - low) / span * 100) + '%';
      }
      function move(event) {
        current = snap(start + (event.clientX - rect.left) / rect.width * span, increment);
        paint();
      }
      function up(event) {
        document.removeEventListener('pointermove', move);
        document.removeEventListener('pointerup', up);
        preview.remove();
        var low = Math.min(origin, current);
        var high = Math.max(origin, current);
        if (high === low) high += increment;
        onCreateSpan(type, low, high, pointerPayload(event));
      }
      paint();
      document.addEventListener('pointermove', move);
      document.addEventListener('pointerup', up, { once: true });
    }

    function beginControlDrag(pointerEvent, grid, control, viewStart, viewSpan, increment, block, mode) {
      pointerEvent.preventDefault();
      pointerEvent.stopPropagation();
      var originX = pointerEvent.clientX;
      var originStart = control.startHours;
      var originEnd = control.endHours;
      var nextStart = originStart;
      var nextEnd = originEnd;
      var moved = false;
      block.classList.add('is-dragging');
      function move(event) {
        var delta = snap((event.clientX - originX) / grid.getBoundingClientRect().width * viewSpan, increment);
        moved = moved || delta !== 0;
        if (mode === 'start') nextStart = Math.min(originEnd - increment, originStart + delta);
        else if (mode === 'end') nextEnd = Math.max(originStart + increment, originEnd + delta);
        else { nextStart = originStart + delta; nextEnd = originEnd + delta; }
        block.style.left = ((nextStart - viewStart) / viewSpan * 100) + '%';
        block.style.width = ((nextEnd - nextStart) / viewSpan * 100) + '%';
      }
      function up() {
        document.removeEventListener('pointermove', move);
        document.removeEventListener('pointerup', up);
        block.classList.remove('is-dragging');
        if (moved) onChangeControl(control.id, { startHours: nextStart, endHours: nextEnd }, mode);
        else onSelectControl(control.id, control.type);
      }
      document.addEventListener('pointermove', move);
      document.addEventListener('pointerup', up, { once: true });
    }

    function beginEventDrag(pointerEvent, grid, trackId, event, start, span, increment, block) {
      if (pointerEvent.button !== 0) return;
      pointerEvent.preventDefault();
      pointerEvent.stopPropagation();
      var originX = pointerEvent.clientX;
      var originTime = event.offsetHours;
      var nextTime = originTime;
      block.classList.add('is-dragging');
      function move(moveEvent) {
        var delta = (moveEvent.clientX - originX) / grid.getBoundingClientRect().width * span;
        nextTime = snap(originTime + delta, increment);
        block.style.left = ((nextTime - start) / span * 100) + '%';
      }
      function up() {
        document.removeEventListener('pointermove', move);
        document.removeEventListener('pointerup', up);
        block.classList.remove('is-dragging');
        if (nextTime !== originTime) onMove(trackId, event.id, nextTime);
        else onSelect(event.id, trackId);
      }
      document.addEventListener('pointermove', move);
      document.addEventListener('pointerup', up, { once: true });
    }

    function changeView(factor, anchorRatio) {
      if (!currentProject) return;
      var start = currentProject.settings.viewStartHours;
      var end = currentProject.settings.viewEndHours;
      var span = end - start;
      var nextSpan = semanticZoomSpan(span, factor < 1 ? -1 : 1);
      var ratio = anchorRatio === undefined ? 0.5 : Math.max(0, Math.min(1, anchorRatio));
      var anchor = start + span * ratio;
      onViewChange(anchor - nextSpan * ratio, anchor + nextSpan * (1 - ratio));
    }

    function pan(fraction) {
      if (!currentProject) return;
      var start = currentProject.settings.viewStartHours;
      var end = currentProject.settings.viewEndHours;
      var delta = (end - start) * fraction;
      onViewChange(start + delta, end + delta);
    }

    function fit() {
      if (!currentProject) return;
      var times = [];
      currentProject.tracks.forEach(function (track) {
        track.events.forEach(function (event) {
          times.push(event.offsetHours);
          if (event.type === 'repeatInjection') times.push(event.offsetHours + event.intervalHours * (event.count - 1));
        });
      });
      if (currentProject.controls) {
        (currentProject.controls.constraints || []).concat(currentProject.controls.targets || []).forEach(function (control) {
          times.push(control.startHours, control.endHours);
        });
      }
      if (!times.length) return onViewChange(0, 336);
      var min = Math.min.apply(Math, times);
      var max = Math.max.apply(Math, times);
      var padding = Math.max(24, (max - min) * 0.12);
      onViewChange(min - padding, max + padding);
    }

    function resetView() {
      onResetView();
    }

    // Normalise wheel deltas to pixels so mice (coarse notches) and trackpads
    // (many tiny events) move the view in proportion to how far they scroll.
    function wheelPixels(event, delta) {
      if (event.deltaMode === 1) return delta * 16;
      if (event.deltaMode === 2) return delta * 400;
      return delta;
    }

    function wheel(event) {
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault();
        var rect = host.getBoundingClientRect();
        var usable = Math.max(1, rect.width - axisLeft - rightInset);
        var ratio = (event.clientX - rect.left - axisLeft) / usable;
        changeView(Math.exp(Math.max(-100, Math.min(100, wheelPixels(event, event.deltaY))) * 0.0025), ratio);
      } else {
        // Vertical wheel scrolls the series rows when they overflow the panel;
        // horizontal wheel / Shift+wheel (deltaX) always pans time.
        var scroller = host.closest('.timeline-viewport');
        if (scroller && !event.shiftKey && Math.abs(event.deltaY) > Math.abs(event.deltaX) &&
            scroller.scrollHeight > scroller.clientHeight + 1) return;
        event.preventDefault();
        var pixels = wheelPixels(event, event.deltaX || event.deltaY);
        pan(Math.max(-0.06, Math.min(0.06, pixels / Math.max(1, host.clientWidth - axisLeft - rightInset) * 0.35)));
      }
    }

    function doubleClick(event) {
      if (event.target.closest('.timeline-event, .timeline-control-span')) return;
      event.preventDefault();
      resetView();
    }

    host.addEventListener('wheel', wheel, { passive: false });
    host.addEventListener('dblclick', doubleClick);

    return {
      render: render,
      zoomIn: function () { changeView(0.7); },
      zoomOut: function () { changeView(1.4); },
      pan: pan,
      fit: fit,
      resetView: resetView,
      destroy: function () {
        host.removeEventListener('wheel', wheel);
        host.removeEventListener('dblclick', doubleClick);
      }
    };
  }

  function semanticZoomSpan(current, direction) {
    if (direction < 0) {
      for (var i = ZOOM_SPANS.length - 1; i >= 0; i -= 1) if (ZOOM_SPANS[i] < current - 0.01) return ZOOM_SPANS[i];
      return ZOOM_SPANS[0];
    }
    for (var j = 0; j < ZOOM_SPANS.length; j += 1) if (ZOOM_SPANS[j] > current + 0.01) return ZOOM_SPANS[j];
    return ZOOM_SPANS[ZOOM_SPANS.length - 1];
  }

  return {
    create: create,
    gridLevel: gridLevel,
    calendarTicks: calendarTicks,
    snapHours: snapHours,
    majorHours: majorHours,
    snap: snap
  };
});
