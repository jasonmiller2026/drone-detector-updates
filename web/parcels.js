/* Drone Detector Pro - property lines and owner names (Settings > Shown on the map > Property lines), for the whole country.
   Our cloud hands out the records as zoom-14 map squares (cloud/src/parcels.ts says where it gets them and what it leaves
   out), to anyone who is signed in. Loaded only when zoomed in, and kept on the phone.
   app.js makes one of these and calls layers(), refresh(), lines() and at(); cloud.js gives it the way to our cloud. */
'use strict';
window.RIDparcels = function ({ map, store, esc, log, toast, haptic }) {
  const Z = 14, MINZ = 14, U = 4096;   // corners are in 4096ths of a square, from its top left
  const RUN = 3, MEM = 60, KEPT = 200, DAY = 86400e3, FRESH_MS = 14 * DAY, KEEP_MS = 180 * DAY, AGAIN_MS = 90e3;
  const EMPTY = { type: 'FeatureCollection', features: [] };
  const P = { on: store.get('parcels') !== false, ready: false };
  let cloud = null;           // { signedIn(), square(x, y) } from cloud.js
  let version = store.get('parcelNames');   // which names may be shown: goes up when an owner is taken out, 0 = none at all
  const tiles = new Map();    // 'x/y' -> a square as decode() makes it
  const asked = new Map();    // 'x/y' -> wanted, not loaded yet
  let running = 0, fails = 0, waitUntil = 0, full = '', again = 0, tapped = null, drone = null, drawn = '', hiSig = '';
  const signedIn = () => !!cloud && cloud.signedIn();

  // ------------------------------------------------------------------ map squares
  const N = 2 ** Z;
  const col = lon => (lon + 180) / 360 * N;
  const row = lat => { const r = lat * Math.PI / 180; return (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * N; };
  const lonOf = x => x / N * 360 - 180;
  const latOf = y => Math.atan(Math.sinh(Math.PI * (1 - 2 * y / N))) * 180 / Math.PI;

  // ------------------------------------------------------------------ the phone's copy: the newest 200 squares
  let dbP = null;
  function db() {
    if (!dbP) dbP = new Promise(res => {
      try {
        indexedDB.deleteDatabase('parcels');   // the squares of the app's first versions, in another form
        const r = indexedDB.open('parcels14', 1);
        r.onupgradeneeded = () => r.result.createObjectStore('tiles').createIndex('t', 't');
        r.onsuccess = () => res(r.result); r.onerror = () => res(null); r.onblocked = () => res(null);
      } catch (e) { res(null); }
    });
    return dbP;
  }
  async function kept(key) {
    const d = await db(); if (!d) return null;
    return new Promise(res => {
      try { const q = d.transaction('tiles').objectStore('tiles').get(key); q.onsuccess = () => res(q.result || null); q.onerror = () => res(null); }
      catch (e) { res(null); }
    });
  }
  async function keep(key, copy) {
    const d = await db(); if (!d) return;
    try {
      const st = d.transaction('tiles', 'readwrite').objectStore('tiles');
      st.put(copy, key);
      const n = st.count();
      n.onsuccess = () => {
        let over = n.result - KEPT; if (over <= 0) return;
        const c = st.index('t').openCursor();   // oldest first
        c.onsuccess = () => { if (c.result && over-- > 0) { c.result.delete(); c.result.continue(); } };
      };
    } catch (e) { log('PARCELS', 'could not keep a copy on the phone: ' + e); }
  }

  // ------------------------------------------------------------------ one square, as the app uses it
  /** The stretches of a ring that lie on this square. A parcel comes cut a little past the edge of the square, and those cuts are
   *  no property lines; its next square brings the rest. */
  function runs(ring) {
    const out = []; let run = null;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], b = ring[(i + 1) % ring.length], d = [b[0] - a[0], b[1] - a[1]];
      let from = 0, to = 1;
      for (const k of [0, 1]) {
        if (!d[k]) { if (a[k] < 0 || a[k] > U) to = -1; continue; }
        const s = -a[k] / d[k], e = (U - a[k]) / d[k];
        from = Math.max(from, Math.min(s, e)); to = Math.min(to, Math.max(s, e));
      }
      if (from >= to) { run = null; continue; }
      const at = f => f === 0 ? a : f === 1 ? b : [a[0] + d[0] * f, a[1] + d[1] * f];
      if (!run || from > 0) out.push(run = [at(from)]);
      run.push(at(to));
      if (to < 1) run = null;
    }
    return out;
  }
  /** The part of a ring that lies on this square. */
  function cut(ring) {
    for (const [k, edge, sign] of [[0, 0, 1], [0, U, -1], [1, 0, 1], [1, U, -1]]) {
      const out = [], inside = p => (p[k] - edge) * sign >= 0;
      ring.forEach((b, i) => {
        const a = ring[(i || ring.length) - 1];
        if (inside(a) !== inside(b)) { const f = (edge - a[k]) / (b[k] - a[k]); out.push([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]); }
        if (inside(b)) out.push(b);
      });
      ring = out;
    }
    return ring;
  }
  /** Where the name goes: the middle of the widest stretch inside the parcel, level with its middle, so it is never outside it. */
  function labelAt(polys) {
    let best = null;
    for (const poly of polys) {
      if (!poly.length || poly[0].length < 3) continue;
      const ys = poly[0].map(c => c[1]), s = Math.min(...ys), n = Math.max(...ys);
      for (const f of [0.5, 0.35, 0.65]) {
        const xs = across(poly, s + (n - s) * f);
        for (let i = 0; i + 1 < xs.length; i += 2) { const w = xs[i + 1] - xs[i]; if (!best || w > best.w * 1.15) best = { w, at: [(xs[i] + xs[i + 1]) / 2, s + (n - s) * f] }; }
      }
    }
    return best;
  }
  /** Where a level line crosses an outline and its holes, from left to right. Between the 1st and 2nd is inside, and so on. */
  function across(poly, y) {
    const xs = [];
    for (const r of poly) for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const a = r[i], b = r[j];
      if ((a[1] > y) !== (b[1] > y)) xs.push(a[0] + (y - a[1]) / (b[1] - a[1]) * (b[0] - a[0]));
    }
    return xs.sort((a, b) => a - b);
  }
  /** The cloud sends each ring as its first corner and then the step to each next one. */
  function decode(key, copy) {
    const [x, y] = key.split('/').map(Number), land = c => [lonOf(x + c[0] / U), latOf(y + c[1] / U)], edges = [];
    const p = copy.parcels.map(({ i, o, a, c, g }) => {
      const polys = g.map(poly => poly.map(steps => {
        const ring = []; let px = 0, py = 0;
        for (let n = 0; n < steps.length; n += 2) ring.push([px += steps[n], py += steps[n + 1]]);
        return ring;
      }));
      const lines = polys.flatMap(poly => poly.flatMap(runs)).map(run => run.map(land)); edges.push(...lines);
      const [co, day] = c == null ? [] : copy.counties[c];
      return { id: i, o: o || '', ac: a, co: co || '', d: day || '', polys, lines, land };
    });
    return { ...copy, parcels: undefined, p, edges, used: Date.now() };
  }
  /** No name is shown under a version that is no longer the one that counts, until the square is loaded again. */
  const ownerOf = (t, p) => version == null || t.names === version ? p.o : '';
  const old = t => Date.now() - Math.max(t.at, t.t - FRESH_MS + DAY) > FRESH_MS || (version != null && t.names !== version && Date.now() - t.t > AGAIN_MS);

  // ------------------------------------------------------------------ loading
  function have(key, copy) {
    tiles.set(key, decode(key, copy));
    if (tiles.size > MEM) for (const [k] of [...tiles].sort((a, b) => a[1].used - b[1].used).slice(0, tiles.size - MEM)) tiles.delete(k);
    asked.delete(key);
    draw();
  }
  async function load(key) {
    running++;
    let copy = null;
    try {
      copy = tiles.has(key) ? null : await kept(key);
      if (copy && Date.now() - copy.t > KEEP_MS) copy = null;
      if (copy) have(key, copy);                                  // the phone's copy shows at once
      if (!copy || old(copy)) {
        const got = { ...await cloud.square(...key.split('/').map(Number)), t: Date.now() };
        fails = 0; full = '';
        if (got.names > version) names(got.names);                // the cloud took a name out since we last asked who is signed in
        have(key, got); keep(key, got);
      }
    } catch (e) {
      log('PARCELS', 'load failed: ' + e);
      full = e.type === 'FULL' ? e.message : '';
      // squares that fail together count once: tried again after 15 s, then 30, 60 and at most 120 s
      if (Date.now() >= waitUntil) { fails++; waitUntil = Date.now() + (full ? 3600e3 : Math.min(120e3, 15e3 * 2 ** (fails - 1))); }
      if (tiles.has(key)) asked.delete(key); else if (asked.has(key)) asked.set(key, {});   // tried again when the wait is over
    }
    running--; next();
  }
  function next() {
    clearTimeout(again);
    const wait = waitUntil - Date.now(), todo = [...asked].filter(([, v]) => !v.busy);
    if (!todo.length || !signedIn()) return;
    if (wait > 0) { again = setTimeout(next, wait + 50); return; }
    for (const [key] of todo) { if (running >= RUN) return; asked.set(key, { busy: true }); load(key); }
  }
  function want(keys) {
    for (const k of keys) { const t = tiles.get(k); if (t) t.used = Date.now(); if ((!t || old(t)) && !asked.has(k)) asked.set(k, {}); }
    next();
  }

  // ------------------------------------------------------------------ drawing
  const zoomedIn = () => map.getZoom() >= MINZ;
  function inView() {   // the squares on screen, nearest the middle first; a tilted 3D view is cut off at 24
    const b = map.getBounds(), c = map.getCenter(), cx = col(c.lng), cy = row(c.lat), out = [];
    for (let x = Math.floor(col(b.getWest())); x <= col(b.getEast()); x++) for (let y = Math.floor(row(b.getNorth())); y <= row(b.getSouth()); y++) {
      out.push([Math.hypot(x + 0.5 - cx, y + 0.5 - cy), x + '/' + y]);
    }
    return out.sort((a, b) => a[0] - b[0]).slice(0, 24).map(v => v[1]);
  }
  function layers() {   // called first, so the lines lie under the airspace, flight paths and drones
    for (const id of ['parcel', 'parcelname', 'parcelhi']) map.addSource(id, { type: 'geojson', data: EMPTY });
    const W = (a, b) => ['interpolate', ['linear'], ['zoom'], 14, a, 18, b], line = { 'line-join': 'round' }, edge = ['==', ['get', 'edge'], 1];
    map.addLayer({ id: 'parcel-case', type: 'line', source: 'parcel', minzoom: MINZ, layout: line, paint: { 'line-color': '#05080c', 'line-opacity': 0.45, 'line-width': W(2, 4) } });
    map.addLayer({ id: 'parcel-line', type: 'line', source: 'parcel', minzoom: MINZ, layout: line, paint: { 'line-color': '#ffe9a8', 'line-opacity': 0.9, 'line-width': W(0.8, 1.8) } });
    map.addLayer({ id: 'parcel-hi-fill', type: 'fill', source: 'parcelhi', minzoom: MINZ, filter: ['!', edge], paint: { 'fill-color': '#ffe08a', 'fill-opacity': 0.16, 'fill-antialias': false } });
    map.addLayer({ id: 'parcel-hi', type: 'line', source: 'parcelhi', minzoom: MINZ, filter: edge, layout: line, paint: { 'line-color': '#ffd24a', 'line-width': W(2.2, 3.6) } });
    // a name shows once its parcel is big enough on screen to hold it: 15 acres at zoom 14 down to house lots at zoom 17
    map.addLayer({ id: 'parcel-name', type: 'symbol', source: 'parcelname', minzoom: MINZ,
      filter: ['>=', ['get', 'ac'], ['step', ['zoom'], 15, 15, 3, 16, 0.6, 17, 0]],
      layout: { 'text-field': ['get', 'o'], 'text-font': ['Open Sans Bold'], 'text-size': ['interpolate', ['linear'], ['zoom'], 14, 9.5, 18, 12.5], 'text-max-width': 8,
        'text-line-height': 1.1, 'text-padding': 4, 'symbol-sort-key': ['-', 0, ['get', 'ac']] },
      paint: { 'text-color': '#fff3cf', 'text-halo-color': 'rgba(5,8,12,.9)', 'text-halo-width': 1.5 } });
    P.ready = true; show();
  }
  const shown = () => P.on && signedIn();
  function show() { if (P.ready) for (const id of ['parcel-case', 'parcel-line', 'parcel-hi-fill', 'parcel-hi', 'parcel-name']) map.setLayoutProperty(id, 'visibility', shown() ? 'visible' : 'none'); }
  let drawT = 0;
  function draw() { if (!drawT) drawT = setTimeout(() => { drawT = 0; drawNow(); }, 120); }
  function drawNow() {
    if (!P.ready || !shown() || !zoomedIn()) return;
    const keys = inView().filter(k => tiles.has(k)), sig = version + ' ' + keys.map(k => k + ':' + tiles.get(k).t).sort().join(' ');
    highlight();
    if (sig === drawn) return;
    drawn = sig;
    const lines = [], best = new Map();   // land that lies on several squares gets its name once, where it is widest
    for (const k of keys) {
      const t = tiles.get(k);
      lines.push({ type: 'Feature', properties: {}, geometry: { type: 'MultiLineString', coordinates: t.edges } });
      for (const p of t.p) {
        const o = ownerOf(t, p); if (!o) continue;
        if (p.label === undefined) p.label = labelAt(p.polys.map(poly => poly.map(cut)));
        if (p.label && !(best.has(p.id) && best.get(p.id).w >= p.label.w)) best.set(p.id, { w: p.label.w, o, p });
      }
    }
    map.getSource('parcel').setData({ type: 'FeatureCollection', features: lines });
    map.getSource('parcelname').setData({ type: 'FeatureCollection', features: [...best.values()].map(({ o, p }) => (
      { type: 'Feature', properties: { o: o.length > 42 ? o.slice(0, 40).trim() + '…' : o, ac: p.ac }, geometry: { type: 'Point', coordinates: p.land(p.label.at) } })) });
  }
  function highlight() {   // the parcel under the open drone, else the one tapped, on every square it lies on
    if (!P.ready) return;
    const h = drone || tapped, on = h ? [...tiles].filter(([, t]) => t.p.some(p => p.id === h.id)) : [], sig = h ? h.id + ' ' + on.map(([k, t]) => k + ':' + t.t).join(' ') : '';
    if (sig === hiSig) return;
    hiSig = sig;
    const ring = (p, r) => { const c = cut(r).map(p.land); return c.length ? [...c, c[0]] : null; };
    map.getSource('parcelhi').setData({ type: 'FeatureCollection', features: on.flatMap(([, t]) => t.p.filter(p => p.id === h.id)).flatMap(p => [
      { type: 'Feature', properties: { edge: 1 }, geometry: { type: 'MultiLineString', coordinates: p.lines } },
      { type: 'Feature', properties: {}, geometry: { type: 'MultiPolygon', coordinates: p.polys.map(poly => poly.map(r => ring(p, r)).filter(Boolean)).filter(poly => poly.length) } },
    ]) });
  }
  function refresh() {
    if (!P.ready || !shown()) return;
    for (const [k, v] of asked) if (!v.busy) asked.delete(k);   // squares no longer on screen are not fetched
    if (!zoomedIn()) return;
    want(inView()); draw();
  }
  let moveT = 0;
  map.on('moveend', () => { clearTimeout(moveT); moveT = setTimeout(refresh, 300); });

  addEventListener('online', () => { waitUntil = 0; next(); });   // signal is back: no need to sit out the wait

  // ------------------------------------------------------------------ whose land is this spot
  /** The parcels at this spot, or null while its square isn't here. Under `t` is the square itself. */
  function find(lat, lon) {
    const x = Math.floor(col(lon)), y = Math.floor(row(lat)), t = tiles.get(x + '/' + y); if (!t) return null;
    t.used = Date.now();
    const u = (col(lon) - x) * U, v = (row(lat) - y) * U;
    const hits = t.p.filter(p => p.polys.some(poly => across(poly, v).filter(at => at <= u).length % 2)).map(p => ({ ...p, o: ownerOf(t, p) }));
    return Object.assign(hits.sort((a, b) => (!a.o - !b.o) || a.ac - b.ac), { t });
  }
  const acres = p => p.ac >= 10 ? Math.round(p.ac).toLocaleString('en-US') + ' acres' : p.ac >= 0.05 ? p.ac.toFixed(1) + ' acres' : '';
  const when = p => p.d ? 'records from ' + new Date(p.d + 'T12:00').toLocaleDateString('en-US', { month: 'short', year: 'numeric' }) : 'record date not listed';
  const more = p => [acres(p), p.co, when(p)].filter(Boolean).join(' · ');
  const owners = hits => { const o = [...new Set(hits.map(p => p.o).filter(Boolean))]; return o.length ? o.slice(0, 2).join(' / ') + (o.length > 2 ? ` and ${o.length - 2} more` : '') : 'Owner not listed'; };
  /** For the drone's card: { v, sub } in plain text, or null when there is nothing to show (switch off, not signed in, no position,
   *  outside the country). Also lights up that parcel on the map. */
  function at(lat, lon) {
    const say = (v, sub, p) => { drone = p || null; highlight(); return { v, sub: sub || '' }; };
    if (!shown() || lat == null || lon == null) { leave(); return null; }
    const hits = find(lat, lon);
    want([Math.floor(col(lon)) + '/' + Math.floor(row(lat))]);
    if (!hits) return full ? say('Could not load the property records', full) : say(fails ? 'Could not load the property records, trying again shortly' : 'Loading property records…');
    if (!hits.t.covered) { leave(); return null; }
    if (!hits.length) return say('No property record here', 'A road or water');
    return say(owners(hits), more(hits[0]), hits[0]);
  }
  const leave = () => { if (drone) { drone = null; highlight(); } };   // the drone's card closed
  /** For the card that opens when the map is tapped: the owner line, or nothing. */
  function lines(ll) {
    const hits = P.ready && shown() && zoomedIn() ? find(ll.lat, ll.lng) : null;
    tapped = hits && hits[0] || null; highlight();
    return tapped ? [`<i style="background:#ffd24a"></i><b>${esc(owners(hits))}</b><br>${esc(more(tapped))}`] : [];
  }
  const untap = () => { if (tapped) { tapped = null; highlight(); } };

  // ------------------------------------------------------------------ our cloud, and the switch
  function names(v) { if (v == null || v === version) return; version = v; store.set('parcelNames', v); drawn = ''; refresh(); }
  /** Someone signed in or out, or the cloud said which names may be shown. */
  function changed(v) {
    if (v !== undefined) names(v);
    if (!signedIn()) { asked.clear(); leave(); untap(); }
    const sub = document.querySelector('#parcel-sub');
    if (sub) sub.textContent = signedIn() ? 'Parcels and owner names, zoomed in' : 'Sign in to see parcels and owner names';
    show(); refresh();
  }
  const sw = document.querySelector('#parcel-toggle');
  if (sw) {
    sw.checked = P.on;
    sw.addEventListener('change', () => {
      P.on = sw.checked; store.set('parcels', P.on); haptic();
      if (!P.ready) return;
      show(); refresh();
      if (P.on && !signedIn()) toast('Sign in to see property lines and owner names', 3500);
      else if (P.on && !zoomedIn()) toast('Zoom in to see property lines and owner names', 3500);
    });
  }
  return { layers, refresh, lines, untap, at, leave, changed, cloud(c) { cloud = c; changed(); }, state: () => ({ on: P.on, signedIn: signedIn(), names: version, tiles: tiles.size, asked: [...asked], running, fails }),
    _test: { runs, cut, labelAt, decode, find, tiles } };
};
