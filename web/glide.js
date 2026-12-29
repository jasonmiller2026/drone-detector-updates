/** The drone detectors slide over the map from one place to the next, instead of jumping every time they say where they are (manage-13).
 *  Each is shown on its way from where it was to the newest place it gave, never ahead of that, in the time that went by between the last two. */
window.RIDglide = function (now = () => performance.now()) {
  const LEAST_MS = 300, MOST_MS = 6000, GAP_MS = 45000, JUMP_M = 2000, M = 111195;
  const all = new Map();   // by serial number: { from, to, t, ms, at }
  const spot = (g, t) => {
    const k = g.ms ? Math.min(1, (t - g.t) / g.ms) : 1;
    return { lat: g.from.lat + (g.to.lat - g.from.lat) * k, lon: g.from.lon + (g.to.lon - g.from.lon) * k };
  };
  const metres = (a, b) => Math.hypot(b.lat - a.lat, (b.lon - a.lon) * Math.cos(a.lat * Math.PI / 180)) * M;
  return {
    /** Where it says it is now, and when that was (`at`, ms). After a long silence or from far away it is there at once. */
    to(serial, p) {
      const g = all.get(serial), t = now(), to = { lat: p.lat, lon: p.lon };
      if (g && g.to.lat === to.lat && g.to.lon === to.lon) { g.at = p.at; return; }
      const from = g ? spot(g, t) : to, gap = g ? p.at - g.at : 0;
      const jump = !g || !(gap > 0 && gap < GAP_MS) || metres(from, to) > JUMP_M;
      all.set(serial, { from: jump ? to : from, to, t, at: p.at, ms: jump ? 0 : Math.max(LEAST_MS, Math.min(MOST_MS, gap * 1.2)) });   // a little longer: the next place comes before it stands still
    },
    /** Where it shows right now. */
    at(serial) { const g = all.get(serial); return g ? spot(g, now()) : null; },
    /** How long (ms) until the last of these is there: 0 when none is on its way. */
    left(serials = [...all.keys()]) { const t = now(); return Math.max(0, ...serials.map(s => { const g = all.get(s); return g ? g.t + g.ms - t : 0; })); },
    keep(serials) { for (const s of all.keys()) if (!serials.has(s)) all.delete(s); },
  };
};
