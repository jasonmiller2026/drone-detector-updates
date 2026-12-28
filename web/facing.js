/* Which way a drone faces on the map and in 3D: the way it is flying (spec/see-drones-nearby.md, see-2). Remote ID sends the
   direction of travel, not where the nose points, and at a crawl that direction wanders with the GPS (73, 202, 221 degrees within
   seconds), so a picture that simply copies it spins on the spot.
   - From 5 m/s (11 mph) the direction it sends is right within a few degrees and has no lag: face it.
   - Slower, or when it sends none: face the way it has gone over the last 10 m, once that is 5 m or more. Hovering, creeping
     about and a sidestep of a few metres turn nothing.
   - Otherwise keep the last direction.
   Jason: "The drone should only be facing the direction that it's flying, not spinning aimlessly around." */
(function () {
  'use strict';
  const FAST = 5, STILL_FAST = 4, SLOW = 1, BACK = 10, WENT = 5, DEG = 180 / Math.PI;

  /** From one direction to another the short way round: -180 to 180. */
  const short = (a, b) => (((b - a) % 360) + 540) % 360 - 180;

  /** The direction over the last 10 m of a track [[time, lat, lon, …], …], or null when it went nowhere. */
  function gone(track) {
    let x = 0, y = 0, left = BACK;
    for (let i = track ? track.length - 1 : 0; i > 0 && left > 0; i--) {
      const a = track[i - 1], b = track[i], dy = (b[1] - a[1]) * 111320, dx = (b[2] - a[2]) * 111320 * Math.cos(b[1] / DEG);
      const m = Math.hypot(dx, dy), part = m > left ? left / m : 1;
      x += dx * part; y += dy * part; left -= m;
    }
    return Math.hypot(x, y) < WENT ? null : (Math.atan2(x, y) * DEG + 360) % 360;
  }

  const known = new Map();   // drone -> { hd, fast }
  /** Where drone d faces, or null when nothing is known yet. live: it is heard now and has not landed. */
  function of(d, live) {
    const key = (d.replay ? 'rp:' : '') + d.id, k = known.get(key) || { hd: null, fast: false };
    if (live) {
      k.fast = d.speed != null && d.heading != null && d.speed >= (k.fast ? STILL_FAST : FAST);
      const hd = k.fast ? d.heading : d.speed != null && d.speed < SLOW ? null : gone(d.track);
      if (hd != null) k.hd = hd;
    }
    if (k.hd == null) k.hd = d.heading != null ? d.heading : d.lastHeading != null ? d.lastHeading : null;   // not seen flying yet
    known.set(key, k);
    return k.hd;
  }

  /** Turns a picture to an angle the short way round. CSS turns through the plain numbers: 350 to 10 would go 340 degrees back. */
  function turn(el, deg, before = '') {
    el.turned = el.turned == null ? deg : el.turned + short(el.turned, deg);
    el.style.transform = `${before}rotate(${Math.round(el.turned * 10) / 10}deg)`;
  }

  const api = { of, gone, short, turn };
  if (typeof window !== 'undefined') window.RIDfacing = api;
  if (typeof module !== 'undefined') module.exports = api;
})();
