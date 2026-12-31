/* Drone Detector Pro - who a drone is registered to, from the FAA's public registry of aircraft (spec check-a-drone.md, drone-12).
   Our cloud has the copy (cloud/src/registry.ts) and answers for one drone at a time, by the serial number the drone sends, to anyone
   who is signed in. cloud.js gives the way to ask; app.js calls card() while it draws a drone's page. */
'use strict';
window.RIDowners = (function () {
  const KEY = 'rid.owners', DAY = 86400e3, FRESH_MS = DAY, KEEP_MS = 7 * DAY, KEPT = 100, AGAIN_MS = 60e3;
  const KIND = { person: 'Person', people: 'More than one person', company: 'Company', partnership: 'Partnership', government: 'Government' };
  let ask = null, then = () => { }, all = {}, turn = 0;
  const asked = new Map();   // drone -> when the cloud was last asked about it
  try { all = JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { }

  function keep() {
    all = Object.fromEntries(Object.entries(all).sort((a, b) => b[1].t - a[1].t).slice(0, KEPT));
    try { localStorage.setItem(KEY, JSON.stringify(all)); } catch (e) { console.error('owners: ' + e.message); }
  }
  async function look(drone) {
    asked.set(drone, Date.now());
    const mine = turn;
    try {
      const is = await ask('drones.registration', { id: drone });
      if (mine !== turn) return;   // signed out in between
      if (is.asOf) all[drone] = { t: Date.now(), is }; else delete all[drone];   // no asOf: the cloud shows no owners right now
      keep(); then();
    } catch (e) { console.error('owners: ' + e.message); }   // no signal: asked again in a minute
  }
  const day = iso => new Date(iso + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

  return {
    sync(way) { ask = way; },
    forget() { ask = null; all = {}; turn++; asked.clear(); try { localStorage.removeItem(KEY); } catch (e) { } },
    /** app.js: what to draw again when an answer came. */
    onChange(f) { then = f; },
    /** What to say about this drone's registration, or null: nothing is known yet, or nobody is signed in. `drone`: the serial number it sends. */
    card(drone) {
      if (!drone) return ask && { v: 'Owner not found', sub: 'This drone hasn’t sent its serial number, so we can’t look up its owner.' };
      const k = all[drone], age = k ? Date.now() - k.t : Infinity;
      if (ask && age > FRESH_MS && !(Date.now() - asked.get(drone) < AGAIN_MS)) look(drone);
      if (age > KEEP_MS) return null;
      const { asOf, drone: d } = k.is, from = 'FAA registry, ' + day(asOf);
      if (!d) return { v: 'Owner not found', sub: 'This drone isn’t registered with an N\u2011number, or it was registered under another serial number. Drones under 55 lb don’t need an N\u2011number, and the FAA doesn’t publish who owns them.' };
      return {
        v: d.owner || 'Owner not shown',
        sub: [d.owner && KIND[d.kind], d.n, [d.maker, d.model].filter(Boolean).join(' '), from].filter(Boolean).join(' · ')
          + (d.valid ? '' : '. The FAA doesn’t list this registration as valid.'),
        // What "Search Google" looks for. Never a person: such a search leads to home addresses (spec drone-23).
        ...(d.owner && ['company', 'partnership', 'government'].includes(d.kind) && { search: d.owner }),
      };
    },
  };
})();
