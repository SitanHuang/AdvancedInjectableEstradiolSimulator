(function (root, factory) {
  var api = factory();
  root.IET = root.IET || {};
  root.IET.chart = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var NS = 'http://www.w3.org/2000/svg';
  var ZOOM_SPANS = [12, 24, 72, 168, 336, 672, 2016, 4368, 8760, 17520];

  function svgNode(name, attrs, text) {
    var node = document.createElementNS(NS, name);
    Object.keys(attrs || {}).forEach(function (key) { node.setAttribute(key, attrs[key]); });
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function formatNumber(value) {
    if (value >= 100) return Math.round(value).toLocaleString();
    if (value >= 10) return value.toFixed(1).replace(/\.0$/, '');
    return value.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
  }

  function formatTime(settings, hours, detailed) {
    if (settings.timeMode === 'calendar') {
      var date = new Date(Date.parse(settings.epoch) + hours * 3600000);
      try {
        return new Intl.DateTimeFormat(undefined, {
          timeZone: settings.timezone,
          weekday: 'short', month: 'short', day: 'numeric',
          hour: detailed ? 'numeric' : undefined,
          minute: detailed ? '2-digit' : undefined
        }).format(date);
      } catch (_) { return date.toLocaleString(); }
    }
    var sign = hours < 0 ? '−' : '+';
    var absolute = Math.abs(hours);
    if (!detailed && absolute >= 48) return 'Day ' + sign + formatNumber(absolute / 24);
    if (absolute >= 24) return 'Day ' + sign + formatNumber(absolute / 24) + (detailed ? ' (' + formatNumber(absolute) + 'h)' : '');
    return 'Hour ' + sign + formatNumber(absolute);
  }

  function pointX(point) { return point.x !== undefined ? point.x : point.offsetHours; }
  function pointY(point) { return point.y !== undefined ? point.y : point.concentration; }
  function todayOffset(settings) {
    var epoch = Date.parse(settings.epoch);
    return Number.isFinite(epoch) ? (Date.now() - epoch) / 3600000 : null;
  }

  function eventDoseTimes(event) {
    if (event.type !== 'repeatInjection') return [event.offsetHours];
    var times = [];
    for (var index = 0; index < event.count; index += 1) times.push(event.offsetHours + event.intervalHours * index);
    return times;
  }

  function interpolate(points, x) {
    if (!points.length || x < pointX(points[0]) || x > pointX(points[points.length - 1])) return null;
    var lo = 0;
    var hi = points.length - 1;
    while (hi - lo > 1) {
      var mid = Math.floor((lo + hi) / 2);
      if (pointX(points[mid]) <= x) lo = mid; else hi = mid;
    }
    var a = points[lo];
    var b = points[hi];
    if (pointX(a) === pointX(b)) return pointY(a);
    var ratio = (x - pointX(a)) / (pointX(b) - pointX(a));
    return pointY(a) + (pointY(b) - pointY(a)) * ratio;
  }

  function create(options) {
    var svg = options.svg;
    var legend = options.legend;
    var tooltip = options.tooltip;
    var onToggleTrack = options.onToggleTrack || function () {};
    var onViewChange = options.onViewChange || function () {};
    var onResetView = options.onResetView || function () {};
    var current = null;
    var layout = null;

    svg.classList.add('viewport-navigation-surface', 'chart-navigation-surface');

    function axisLeft() {
      if (typeof getComputedStyle !== 'function') return 68;
      var value = parseFloat(getComputedStyle(svg).getPropertyValue('--axis-left'));
      return Number.isFinite(value) ? value : 68;
    }

    function render(project, series) {
      current = { project: project, series: series };
      while (svg.firstChild) svg.removeChild(svg.firstChild);
      svg.appendChild(svgNode('title', {}, 'Simulated estradiol concentration over time'));
      svg.appendChild(svgNode('desc', {}, 'Move the pointer across the plot to inspect the visible series.'));
      var width = Math.max(280, svg.clientWidth || 960);
      // Match the rendered box exactly. A larger minimum viewBox introduces
      // SVG letterboxing when the viewport shell intentionally shrinks the
      // chart to keep the timeline visible.
      var height = Math.max(1, svg.clientHeight || 430);
      svg.setAttribute('viewBox', '0 0 ' + width + ' ' + height);
      var margin = { left: axisLeft(), right: 24, top: 22, bottom: 52 };
      var plotW = width - margin.left - margin.right;
      var plotH = height - margin.top - margin.bottom;
      var start = project.settings.viewStartHours;
      var end = project.settings.viewEndHours;
      var span = end - start;
      var visibleSeries = series.filter(function (item) { return item.track.visible; });
      var maxValue = 0;
      visibleSeries.forEach(function (item) {
        item.points.forEach(function (point) { var y = pointY(point); if (Number.isFinite(y)) maxValue = Math.max(maxValue, y); });
      });

      if (!visibleSeries.length) {
        svg.appendChild(svgNode('text', {
          x: margin.left + plotW / 2, y: margin.top + plotH / 2,
          'text-anchor': 'middle', class: 'chart-empty-message'
        }, 'No visible series'));
      }
      var target = project.settings.targetRange;
      if (target.enabled) maxValue = Math.max(maxValue, target.max || 0);
      var controlTargets = project.controls && Array.isArray(project.controls.targets)
        ? project.controls.targets.filter(function (item) { return item.enabled !== false; }) : [];
      controlTargets.forEach(function (item) { maxValue = Math.max(maxValue, item.maxPgMl || 0); });
      var yMax = project.settings.yAxisMax || Math.max(50, Math.ceil(maxValue * 1.12 / 25) * 25);
      var xPx = function (x) { return margin.left + (x - start) / span * plotW; };
      var yPx = function (y) { return margin.top + plotH - Math.max(0, Math.min(yMax, y)) / yMax * plotH; };
      layout = { width: width, height: height, margin: margin, plotW: plotW, plotH: plotH, start: start, end: end, xPx: xPx, yPx: yPx, yMax: yMax };

      svg.appendChild(svgNode('rect', { x: margin.left, y: margin.top, width: plotW, height: plotH, class: 'chart-background' }));
      if (target.enabled) {
        var lowY = yPx(target.min);
        var highY = yPx(target.max);
        svg.appendChild(svgNode('rect', { x: margin.left, y: margin.top, width: plotW, height: Math.max(0, highY - margin.top), class: 'range-danger' }));
        svg.appendChild(svgNode('rect', { x: margin.left, y: highY, width: plotW, height: Math.max(0, lowY - highY), class: 'range-target' }));
        svg.appendChild(svgNode('rect', { x: margin.left, y: lowY, width: plotW, height: Math.max(0, margin.top + plotH - lowY), class: 'range-danger' }));
      }
      controlTargets.forEach(function (item) {
        var zoneStart = Math.max(start, item.startHours);
        var zoneEnd = Math.min(end, item.endHours);
        if (zoneEnd <= zoneStart) return;
        var highY = yPx(item.maxPgMl);
        var lowY = yPx(item.minPgMl);
        svg.appendChild(svgNode('rect', {
          x: xPx(zoneStart), y: highY,
          width: Math.max(0, xPx(zoneEnd) - xPx(zoneStart)),
          height: Math.max(0, lowY - highY),
          class: 'control-target-zone' + (item.hard ? ' is-hard' : ''),
          'data-control-id': item.id
        }));
      });

      for (var yi = 0; yi <= 5; yi++) {
        var value = yMax * yi / 5;
        var py = yPx(value);
        svg.appendChild(svgNode('line', { x1: margin.left, y1: py, x2: width - margin.right, y2: py, class: 'chart-grid' }));
        svg.appendChild(svgNode('text', { x: margin.left - 10, y: py + 4, 'text-anchor': 'end', class: 'chart-tick' }, formatNumber(value)));
      }
      var timelineApi = typeof globalThis !== 'undefined' && globalThis.IET && globalThis.IET.timeline;
      var xTicks = timelineApi && timelineApi.calendarTicks
        ? timelineApi.calendarTicks(project.settings, start, end, plotW)
        : fallbackXTicks(project.settings, start, end, width < 560 ? 4 : 6);
      xTicks.forEach(function (tick, index) {
        var px = xPx(tick.time);
        svg.appendChild(svgNode('line', {
          x1: px, y1: margin.top, x2: px, y2: margin.top + plotH,
          class: 'chart-grid chart-grid-' + (tick.level || 'fallback') + (tick.major ? ' is-major' : ' is-minor'),
          'data-offset-hours': tick.time
        }));
        if (tick.label) {
          svg.appendChild(svgNode('text', {
            x: px, y: height - 26,
            'text-anchor': index === 0 && Math.abs(tick.time - start) < 1e-7 ? 'start' : index === xTicks.length - 1 && Math.abs(tick.time - end) < 1e-7 ? 'end' : 'middle',
            class: 'chart-tick chart-' + (tick.level || 'fallback') + '-label'
          }, tick.label));
        }
      });
      var nowHours = todayOffset(project.settings);
      if (Number.isFinite(nowHours) && nowHours >= start && nowHours <= end) {
        var todayX = xPx(nowHours);
        svg.appendChild(svgNode('line', {
          x1: todayX, y1: margin.top, x2: todayX, y2: margin.top + plotH,
          class: 'chart-today-line', 'aria-label': 'Today'
        }));
        svg.appendChild(svgNode('text', {
          x: todayX + 5, y: margin.top + 14, class: 'chart-today-label'
        }, 'Today'));
      }
      svg.appendChild(svgNode('text', { x: 18, y: margin.top + plotH / 2, transform: 'rotate(-90 18 ' + (margin.top + plotH / 2) + ')', 'text-anchor': 'middle', class: 'chart-axis-title' }, 'Estradiol (pg/mL)'));

      visibleSeries.forEach(function (item) {
        var path = '';
        item.points.forEach(function (point, index) {
          var x = pointX(point);
          var y = pointY(point);
          if (!Number.isFinite(x) || !Number.isFinite(y)) return;
          path += (index ? ' L ' : 'M ') + xPx(x).toFixed(2) + ' ' + yPx(y).toFixed(2);
        });
        svg.appendChild(svgNode('path', { d: path, fill: 'none', stroke: item.track.color, class: 'concentration-curve' }));
        item.track.events.forEach(function (event) {
          eventDoseTimes(event).forEach(function (doseTime) {
            if (doseTime < start || doseTime > end) return;
            var px = xPx(doseTime);
            svg.appendChild(svgNode('line', {
              x1: px, y1: margin.top, x2: px, y2: margin.top + plotH,
              stroke: item.track.color, 'stroke-dasharray': '4 4',
              class: 'chart-event-mark chart-event-line event-' + event.type,
              'data-event-id': event.id
            }));
          });
        });
      });

      var hover = svgNode('g', { class: 'chart-hover', hidden: 'hidden' });
      hover.appendChild(svgNode('line', { class: 'chart-crosshair', y1: margin.top, y2: margin.top + plotH }));
      svg.appendChild(hover);
      renderLegend(project);
    }

    function renderLegend(project) {
      legend.replaceChildren();
      project.tracks.forEach(function (track) {
        var button = document.createElement('button');
        button.type = 'button';
        button.className = 'legend-item' + (track.visible ? '' : ' is-hidden');
        button.setAttribute('aria-pressed', track.visible ? 'true' : 'false');
        var swatch = document.createElement('span');
        swatch.className = 'legend-swatch';
        swatch.style.background = track.color;
        var text = document.createElement('span');
        text.textContent = track.name;
        button.append(swatch, text);
        button.addEventListener('click', function () { onToggleTrack(track.id); });
        legend.appendChild(button);
      });
    }

    function pointerMove(event) {
      if (!current || !layout) return;
      var rect = svg.getBoundingClientRect();
      var localX = (event.clientX - rect.left) / rect.width * layout.width;
      if (localX < layout.margin.left || localX > layout.width - layout.margin.right) { pointerLeave(); return; }
      var time = layout.start + (localX - layout.margin.left) / layout.plotW * (layout.end - layout.start);
      var hover = svg.querySelector('.chart-hover');
      var crosshair = hover.querySelector('line');
      crosshair.setAttribute('x1', localX);
      crosshair.setAttribute('x2', localX);
      hover.removeAttribute('hidden');
      var lines = ['<strong>' + formatTime(current.project.settings, time, true) + '</strong>'];
      current.series.filter(function (item) { return item.track.visible; }).forEach(function (item) {
        var value = interpolate(item.points, time);
        if (value !== null) lines.push('<span class="tooltip-dot" style="background:' + item.track.color + '"></span>' + escapeHtml(item.track.name) + ': ' + formatNumber(value) + ' pg/mL');
      });
      var nearbyThreshold = (layout.end - layout.start) * 0.008;
      current.project.tracks.forEach(function (track) {
        track.events.forEach(function (eventItem) {
          if (eventDoseTimes(eventItem).some(function (doseTime) { return Math.abs(doseTime - time) <= nearbyThreshold; })) lines.push('<em>' + escapeHtml(eventLabel(eventItem)) + ' · ' + escapeHtml(track.name) + '</em>');
        });
      });
      tooltip.innerHTML = lines.join('<br>');
      tooltip.hidden = false;
      var hostRect = tooltip.parentElement.getBoundingClientRect();
      var left = event.clientX - hostRect.left + 14;
      if (left + tooltip.offsetWidth > hostRect.width - 8) left -= tooltip.offsetWidth + 28;
      tooltip.style.left = Math.max(8, left) + 'px';
      tooltip.style.top = Math.max(8, event.clientY - hostRect.top - tooltip.offsetHeight - 12) + 'px';
    }

    function pointerLeave() {
      var hover = svg.querySelector('.chart-hover');
      if (hover) hover.setAttribute('hidden', 'hidden');
      tooltip.hidden = true;
    }

    function changeView(factor, anchorRatio) {
      if (!current) return;
      var settings = current.project.settings;
      var start = settings.viewStartHours;
      var end = settings.viewEndHours;
      var span = end - start;
      var nextSpan = semanticZoomSpan(span, factor < 1 ? -1 : 1);
      var ratio = anchorRatio === undefined ? 0.5 : Math.max(0, Math.min(1, anchorRatio));
      var anchor = start + span * ratio;
      onViewChange(anchor - nextSpan * ratio, anchor + nextSpan * (1 - ratio));
    }

    function pan(fraction) {
      if (!current) return;
      var settings = current.project.settings;
      var delta = (settings.viewEndHours - settings.viewStartHours) * fraction;
      onViewChange(settings.viewStartHours + delta, settings.viewEndHours + delta);
    }

    // Normalise wheel deltas to pixels so mice (coarse notches) and trackpads
    // (many tiny events) move the view in proportion to how far they scroll.
    function wheelPixels(event, delta) {
      if (event.deltaMode === 1) return delta * 16;
      if (event.deltaMode === 2) return delta * 400;
      return delta;
    }

    function wheel(event) {
      if (!current || !layout) return;
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault();
        var rect = svg.getBoundingClientRect();
        var localX = (event.clientX - rect.left) / Math.max(1, rect.width) * layout.width;
        var ratio = (localX - layout.margin.left) / Math.max(1, layout.plotW);
        changeView(Math.exp(Math.max(-100, Math.min(100, wheelPixels(event, event.deltaY))) * 0.0025), ratio);
      } else {
        event.preventDefault();
        var pixels = wheelPixels(event, event.deltaX || event.deltaY);
        pan(Math.max(-0.06, Math.min(0.06, pixels / Math.max(1, layout.plotW) * 0.35)));
      }
    }

    function resetView(event) {
      event.preventDefault();
      onResetView();
    }

    svg.addEventListener('pointermove', pointerMove);
    svg.addEventListener('pointerleave', pointerLeave);
    svg.addEventListener('wheel', wheel, { passive: false });
    svg.addEventListener('dblclick', resetView);
    return {
      render: render,
      zoomIn: function () { changeView(0.7); },
      zoomOut: function () { changeView(1.4); },
      pan: pan,
      resetView: onResetView,
      destroy: function () {
        svg.removeEventListener('pointermove', pointerMove);
        svg.removeEventListener('pointerleave', pointerLeave);
        svg.removeEventListener('wheel', wheel);
        svg.removeEventListener('dblclick', resetView);
      }
    };
  }

  function fallbackXTicks(settings, start, end, divisions) {
    var ticks = [];
    for (var index = 0; index <= divisions; index += 1) {
      var time = start + (end - start) * index / divisions;
      ticks.push({ time: time, level: 'fallback', major: true, label: formatTime(settings, time, false) });
    }
    return ticks;
  }

  function eventLabel(event) {
    if (event.type === 'injection') return event.doseMg + ' mg injection';
    if (event.type === 'repeatInjection') return event.count + ' repeated ' + event.doseMg + ' mg injections';
    if (event.type === 'forceSteady') return 'Steady-state seed';
    return event.cycles + '-cycle seed';
  }

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, function (char) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]; });
  }

  function semanticZoomSpan(current, direction) {
    if (direction < 0) {
      for (var i = ZOOM_SPANS.length - 1; i >= 0; i -= 1) if (ZOOM_SPANS[i] < current - 0.01) return ZOOM_SPANS[i];
      return ZOOM_SPANS[0];
    }
    for (var j = 0; j < ZOOM_SPANS.length; j += 1) if (ZOOM_SPANS[j] > current + 0.01) return ZOOM_SPANS[j];
    return ZOOM_SPANS[ZOOM_SPANS.length - 1];
  }

  return { create: create, formatTime: formatTime, interpolate: interpolate, fallbackXTicks: fallbackXTicks };
});
