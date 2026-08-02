(function (root, factory) {
  var api = factory(root.IET && root.IET.state);
  root.IET = root.IET || {};
  root.IET.storage = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (state) {
  'use strict';

  var STORAGE_KEY = 'injectable-estradiol-tools.project.v2';
  var LEGACY_STORAGE_KEY = 'injectable-estradiol-tools.project.v1';

  function storageAvailable() {
    try {
      var key = STORAGE_KEY + '.probe';
      localStorage.setItem(key, '1');
      localStorage.removeItem(key);
      return true;
    } catch (_) { return false; }
  }

  function load() {
    if (!storageAvailable()) return { project: null, warning: 'Local autosave is unavailable in this browser context.' };
    try {
      var raw = localStorage.getItem(STORAGE_KEY) || localStorage.getItem(LEGACY_STORAGE_KEY);
      if (!raw) return { project: null, warning: null };
      var checked = state.validateProject(JSON.parse(raw));
      if (!checked.valid) return { project: null, warning: 'Saved project was invalid and was not loaded.' };
      return { project: checked.project, warning: null };
    } catch (_) {
      return { project: null, warning: 'Saved project could not be read and was not loaded.' };
    }
  }

  function save(project) {
    if (!storageAvailable()) return { ok: false, warning: 'Changes are active, but local autosave is unavailable.' };
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(project));
      localStorage.removeItem(LEGACY_STORAGE_KEY);
      return { ok: true, warning: null };
    } catch (_) { return { ok: false, warning: 'Autosave failed. Export JSON to preserve this project.' }; }
  }

  function clear() {
    try { localStorage.removeItem(STORAGE_KEY); localStorage.removeItem(LEGACY_STORAGE_KEY); return true; }
    catch (_) { return false; }
  }

  function serialize(project) { return JSON.stringify(project, null, 2); }

  function parse(text) {
    try { return state.validateProject(JSON.parse(text)); }
    catch (_) { return { valid: false, errors: ['The selected file is not valid JSON.'], project: null }; }
  }

  return { STORAGE_KEY: STORAGE_KEY, LEGACY_STORAGE_KEY: LEGACY_STORAGE_KEY, available: storageAvailable, load: load, save: save, clear: clear, serialize: serialize, parse: parse };
});
