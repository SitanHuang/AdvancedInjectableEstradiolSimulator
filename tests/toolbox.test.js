'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Toolbox = require('../js/toolbox.js');

test('tool shortcuts, editable suppression and temporary Pan resolve predictably', () => {
  assert.deepEqual(Toolbox.resolveShortcut({ key: 'I', target: {} }), { action: 'tool', tool: 'injection' });
  assert.deepEqual(Toolbox.resolveShortcut({ key: 'R', target: {} }), { action: 'tool', tool: 'repeatInjection' });
  assert.deepEqual(Toolbox.resolveShortcut({ key: 'z', ctrlKey: true, shiftKey: true, target: {} }), { action: 'redo' });
  assert.equal(Toolbox.resolveShortcut({ key: 'i', target: { tagName: 'INPUT' } }), null);
  const controller = Toolbox.createController({ storage: null });
  controller.setTool('target');
  controller.handleKeyDown({ key: ' ', target: {}, preventDefault() {} });
  assert.equal(controller.getState().activeTool, 'pan');
  assert.equal(controller.getState().selectedTool, 'target');
  controller.handleKeyUp({ key: ' ', target: {}, preventDefault() {} });
  assert.equal(controller.getState().activeTool, 'target');
  controller.handleKeyDown({ key: 'Escape', target: {}, preventDefault() {} });
  assert.equal(controller.getState().activeTool, 'select');
});

test('manual/automatic snapping and placement preference fallback', () => {
  assert.equal(Toolbox.effectiveSnap('auto', 6), 6);
  assert.equal(Toolbox.effectiveSnap(168, 1), 168);
  assert.equal(Toolbox.snap(86, 12), 84);
  const fresh = Toolbox.createController({ storage: null });
  assert.equal(fresh.getState().snapOverride, 1);
  assert.equal(fresh.getEffectiveSnap(24), 1);
  const parsed = Toolbox.parsePreferences('{"version":1,"snapOverride":6,"placement":{"forceInterval":{"doseMg":2,"intervalHours":72,"cycles":0}}}');
  assert.equal(parsed.snapOverride, 6);
  assert.equal(parsed.placement.forceInterval.doseMg, 2);
  assert.equal(parsed.placement.forceInterval.intervalHours, 72);
  assert.equal(parsed.placement.forceInterval.cycles, 4);
  assert.equal(Toolbox.parsePreferences('bad').placement.forceSteady.intervalHours, 84);
  assert.equal(Toolbox.parsePreferences('{"version":1,"snapOverride":"1"}').snapOverride, 1);
  const repeat = Toolbox.parsePreferences('{"version":1,"placement":{"repeatInjection":{"doseMg":1.5,"intervalHours":48,"count":6}}}').placement.repeatInjection;
  assert.deepEqual(repeat, { doseMg: 1.5, intervalHours: 48, count: 6 });
});

test('history applies/reverts, caps undo, invalidates redo and preserves atomicity', () => {
  let value = 0;
  const history = new Toolbox.CommandHistory(2);
  function delta(amount) { return { apply() { value += amount; }, revert() { value -= amount; } }; }
  history.execute(delta(1));
  history.execute(delta(2));
  history.execute(delta(4));
  assert.equal(value, 7);
  history.undo(); history.undo();
  assert.equal(value, 1, 'oldest command falls outside the two-command cap');
  history.redo();
  history.execute(delta(8));
  assert.equal(history.canRedo(), false);

  const imported = Toolbox.atomicCommand([delta(10), delta(20)], 'Import rows');
  history.execute(imported);
  assert.equal(value, 41);
  history.undo();
  assert.equal(value, 11, 'one undo reverts an entire import');
});

test('classic script exposes IET.toolbox', () => {
  assert.equal(globalThis.IET.toolbox, Toolbox);
  assert.equal(globalThis.IET.Toolbox, Toolbox);
});
