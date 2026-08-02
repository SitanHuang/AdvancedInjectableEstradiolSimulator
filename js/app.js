// Application entrypoint. The state, rendering, and interaction layers are
// loaded separately so each can evolve without one 600-line controller file.
(function (root) {
  'use strict';
  root.IET.app.renderAll();
  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
    navigator.serviceWorker.register('./service-worker.js');
  }
}(typeof globalThis !== 'undefined' ? globalThis : this));
