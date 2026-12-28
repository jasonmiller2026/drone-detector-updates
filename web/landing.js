/* Has this drone landed, and when? Worked out from its own height and position, because the detector doesn't pass on
   the drone's own "on the ground" flag. The same rule is in DroneStore.kt and DroneStore.swift: change all four, the cloud's (cloud/src/landing.ts) among them.

   A flight is 10 s or more at 5 ft or higher above takeoff, as in Past flights. After one, the drone is down once it holds still:
   10 s within 5 ft of its takeoff height, or 60 s anywhere below 10 ft (landed on a slope). It is up again as soon as it climbs 5 ft
   or moves off like a drone. A drone that has not flown yet, or that sends no height, never counts as landed. */
(function () {
  'use strict';
  const UP = 1.5, LOW = 3, FLOWN = 10, HOLD = 10, LONG = 60, GAP = 300, LOOK = 8, WENT = 3, STILL = 5, BOB = 1, OFF = 20;

  function dist(a, b) {
    const k = Math.PI / 180, x = (b[2] - a[2]) * k * Math.cos((a[1] + b[1]) / 2 * k), y = (b[1] - a[1]) * k;
    return Math.hypot(x, y) * 6371000;
  }

  /* track: [time, lat, lon, height above takeoff, …]. over: the drone is no longer heard. known: a landing found before the
     track's first points were dropped ({at, ref, last}). Returns {at, ref}; at is null while it flies or has not flown. */
  function land(track, over, known) {
    let up = false, run = 0, ev = null, at = null, ref = 0, refT = 0, a = null, spot = null, j = 0, went = false, prev = null;
    for (let i = 0; i < track.length; i++) {
      const p = track[i], h = p[3];
      if (!prev || p[0] - prev[0] > GAP) {
        up = false; run = 0; ev = null; at = null; ref = 0; refT = p[0]; a = spot = p; j = i; went = false;
        if (!prev && known && p[0] > known.at - 60 && p[0] - known.last <= GAP) { at = known.at; ref = known.ref; }
      } else {
        while (j + 1 < i && p[0] - track[j + 1][0] >= LOOK) j++;
        const dt = p[0] - track[j][0];
        went = dt >= LOOK && dist(track[j], p) >= Math.min(100, WENT * dt);
        if (dist(a, p) > STILL || (h != null && a[3] != null && Math.abs(h - a[3]) > BOB)) a = p;
      }
      prev = p;
      const high = h != null && h >= UP;
      if (up) {
        if (h != null && h < LOW && p[0] - a[0] >= (Math.abs(h) < UP ? HOLD : LONG)) {
          if (run >= FLOWN) at = a[0];
          up = false; run = 0; ev = null; ref = h; refT = p[0]; spot = a;
        }
      } else if (went || (h != null && h - ref >= UP) || (high && dist(spot, p) >= OFF)) { up = true; run = 0; ev = null; a = p; }
      else if (p[0] - refT >= 60) { if (h != null) ref = h; refT = p[0]; }   // the height drifts while it sits
      if (up && high) { if (ev != null && p[0] - ev <= 90) run += p[0] - ev; ev = p[0]; }
    }
    // switched off right after touching down: a few still seconds at takeoff height are enough
    if (up && over && !went && prev[3] != null && Math.abs(prev[3]) < UP && prev[0] - a[0] >= 3) {
      if (run >= FLOWN) at = a[0];
      up = false; ref = prev[3];
    }
    return { at: up ? null : at, ref };
  }

  const memo = new Map();   // drone id -> its last answer
  /* When drone d landed (s), or null. Asked many times a second, so it is worked out only when the track has changed. */
  function landedAt(d, over) {
    const tr = d.track;
    if (d.demo || d.replay || !tr || tr.length < 2) return null;
    const n = tr.length, t0 = tr[0][0], t1 = tr[n - 1][0], m = memo.get(d.id);
    if (m && m.n === n && m.t0 === t0 && m.t1 === t1 && m.over === over) return m.at;
    const r = land(tr, over, m && m.at != null ? { at: m.at, ref: m.ref, last: m.t1 } : null);
    memo.set(d.id, { n, t0, t1, over, at: r.at, ref: r.ref });
    return r.at;
  }

  const api = { land, landedAt };
  if (typeof window !== 'undefined') window.RIDlanding = api;
  if (typeof module !== 'undefined') module.exports = api;
})();
