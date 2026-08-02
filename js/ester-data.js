/*
 * Injectable Estradiol Simulator Advanced data by Blahaj Luna and Aly at
 * Transfeminine Science (transfemscience.org). Copyright Transfeminine Science.
 */
(function (root, factory) {
  'use strict';

  var api = factory();
  root.IET = root.IET || {};
  root.IET.EsterData = api;
  root.IET.esterData = api;

  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var ACTIVE_FORMS = Object.freeze({
    e2: Object.freeze({
      name: 'Estradiol',
      shortName: 'E2',
      molecularWeight: 272.38
    })
  });

  function ester(name, shortName, doseForm, D, k1, k2, k3) {
    return Object.freeze({
      name: name,
      shortName: shortName,
      doseForm: doseForm,
      activeForm: 'e2',
      model: 'v3c',
      params: Object.freeze({
        fitDoseMg: 5,
        D: D,
        k1: k1,
        k2: k2,
        k3: k3
      })
    });
  }

  var ESTERS = Object.freeze({
    eb: ester('Estradiol benzoate', 'EB', 'oil', 1.7050e+08, 3.22397192, 0.58870148, 70721.4018),
    ev: ester('Estradiol valerate', 'EV', 'oil', 2596.05956, 2.38229125, 0.23345814, 1.37642769),
    ec_o: ester('Estradiol cypionate', 'EC oil', 'oil', 1920.89671, 0.10321089, 0.89854779, 0.89359759),
    ec_s: ester('Estradiol cypionate', 'EC susp.', 'susp.', 1.5669e+08, 0.13586726, 2.51772731, 74768.1493),
    een: ester('Estradiol enanthate', 'EEn', 'oil', 333.874181, 0.42412968, 0.43452980, 0.15291485),
    eu: ester('Estradiol undecylate', 'EU', 'oil', 65.9493374, 0.29634323, 4799337.57, 0.03141554),
    pep: ester('Polyestradiol phosphate', 'PEP', '', 34.46836875, 0.02456035, 135643.711, 0.10582368)
  });

  // Append-only ordering used by persisted/shareable project data.
  var PERSISTENT_ESTER_LIST = Object.freeze(['eb', 'ev', 'ec_o', 'ec_s', 'een', 'eu', 'pep']);

  function getEster(key) {
    if (typeof key !== 'string' || !Object.prototype.hasOwnProperty.call(ESTERS, key)) {
      throw new RangeError('Unsupported ester: ' + String(key));
    }
    return ESTERS[key];
  }

  return Object.freeze({
    ACTIVE_FORMS: ACTIVE_FORMS,
    ESTERS: ESTERS,
    PERSISTENT_ESTER_LIST: PERSISTENT_ESTER_LIST,
    getEster: getEster
  });
}));
