/* Drone Detector Pro - the names people give the drones they hear ("Neighbor’s drone"), by the serial number the drone sends (spec name-a-drone.md).
   The account shares them (kept.js). */
'use strict';
window.RIDnames = (function () {
  const MAX = 40, A = window.Android;
  let told = null, then = () => { };
  const kept = window.RIDkept({
    key: 'rid.names', field: 'names',
    async get(ask) { const r = await ask('drones.names'); return { version: r.version, items: Object.fromEntries(r.names.map(n => [n.drone, n.name])) }; },
    put: (tell, drone, name) => tell('drones.rename', { drone, name }),
    refused: e => e.type === 'CONFLICT' ? 'That name wasn’t saved: ' + e.message : 'That name wasn’t saved. Only an owner or admin of this account can name drones.',
    changed() { tell(); then(); },
  });
  const of = drone => drone && kept.of(drone) || '';
  /** The phone app has its own copy: for alerts, "Find in sky" and the Live Activity. An older one doesn't take it. */
  function tell() {
    const json = JSON.stringify(Object.fromEntries(kept.keys().map(drone => [drone, of(drone)])));
    if (json === told) return;
    told = json;
    try { if (A && A.setNames) A.setNames(json); } catch (e) { console.error('setNames: ' + e.message); }
  }
  tell();   // the phone app follows this list, also after the page's storage was cleared
  return {
    MAX, of, all: () => kept.keys().map(drone => ({ drone, name: of(drone) })).filter(n => n.name), may: kept.may, sync: kept.sync, forget: kept.forget,
    /** app.js: what to draw again when a name changes. */
    onChange(f) { then = f; },
    /** Asks for the name of this drone. An empty one takes the name off. */
    ask(drone) {
      const was = of(drone), typed = prompt(was ? 'Rename this drone (empty takes the name off)' : 'Name this drone', was);
      if (typed == null) return;
      const name = window.RIDkept.tidy(typed, MAX);
      if (name !== was) kept.set(drone, name);
    },
  };
})();
