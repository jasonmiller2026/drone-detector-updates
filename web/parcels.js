/* Drone Detector - property lines and owner names (Settings > Shown on the map > Property lines).
   Ohio only: the state's free "Statewide Parcels" layer (Ohio Department of Natural Resources), which carries each county
   auditor's owner name, acres and the month the county's records were copied. No key, and it answers web pages directly.
   Loaded as zoom-15 map squares (about 0.6 mi, 45-100 KB each as sent), only when zoomed in, and kept on the phone.
   app.js makes one of these and calls layers(), refresh(), lines() and at(). */
'use strict';
window.RIDparcels = function ({ map, store, esc, log, toast, haptic, pip }) {
  const SRC = 'https://gis.ohiodnr.gov/arcgis/rest/services/OIT_Services/odnr_landbase_v2/MapServer/4/query';
  const Z = 15, MINZ = 14, PAGE = 1000, RUN = 3, MEM = 80, KEPT = 150, FRESH_MS = 28 * 86400e3, KEEP_MS = 180 * 86400e3;
  const OHIO = [-84.83, 38.40, -80.51, 41.98];
  const inOhio = (lat, lon) => lon >= OHIO[0] && lon <= OHIO[2] && lat >= OHIO[1] && lat <= OHIO[3];
  const EMPTY = { type: 'FeatureCollection', features: [] };
  const P = { on: store.get('parcels') !== false, ready: false };
  const tiles = new Map();    // 'x/y' -> { p: [parcel], used } once loaded
  const asked = new Map();    // 'x/y' -> wanted, not loaded yet
  let running = 0, fails = 0, waitUntil = 0, again = 0, tapped = null, drone = null, drawn = '', hiSig = '';

  // ------------------------------------------------------------------ map squares
  const N = 2 ** Z;
  const col = lon => (lon + 180) / 360 * N;
  const row = lat => { const r = lat * Math.PI / 180; return (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * N; };
  const lonOf = x => x / N * 360 - 180;
  const latOf = y => Math.atan(Math.sinh(Math.PI * (1 - 2 * y / N))) * 180 / Math.PI;
  const keyAt = (lat, lon) => Math.floor(col(lon)) + '/' + Math.floor(row(lat));

  // ------------------------------------------------------------------ the phone's copy: the newest 150 squares
  let dbP = null;
  function db() {
    if (!dbP) dbP = new Promise(res => {
      try {
        const r = indexedDB.open('parcels', 1);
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
  async function keep(key, p) {
    const d = await db(); if (!d) return;
    try {
      const st = d.transaction('tiles', 'readwrite').objectStore('tiles');
      st.put({ t: Date.now(), p }, key);
      const n = st.count();
      n.onsuccess = () => {
        let over = n.result - KEPT; if (over <= 0) return;
        const c = st.index('t').openCursor();   // oldest first
        c.onsuccess = () => { if (c.result && over-- > 0) { c.result.delete(); c.result.continue(); } };
      };
    } catch (e) { log('PARCELS', 'could not keep a copy on the phone: ' + e); }
  }

  // ------------------------------------------------------------------ one parcel, as the app uses it
  const ringsOf = g => !g ? [] : g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
  function ownerOf(a) {
    const clean = s => String(s || '').replace(/\s+/g, ' ').trim();
    const one = clean(a.OWNER1), two = clean(a.OWNER2);
    const all = (two && two !== one ? one.replace(/\s*&$/, '') + ' & ' + two.replace(/^&\s*/, '') : one).replace(/^[\s&]+|[\s&]+$/g, '');
    return /[A-Za-z]/.test(all) ? all : '';
  }
  /** Where the name goes: the middle of the widest stretch inside the parcel, level with its middle, so it is never outside it. */
  function labelAt(polys) {
    let best = null;
    for (const poly of polys) {
      const ring = poly[0]; if (!ring || ring.length < 4) continue;
      let s = 90, n = -90; for (const c of ring) { s = Math.min(s, c[1]); n = Math.max(n, c[1]); }
      for (const f of [0.5, 0.35, 0.65]) {
        const y = s + (n - s) * f, xs = [];
        for (const r of poly) for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
          const a = r[i], b = r[j];
          if ((a[1] > y) !== (b[1] > y)) xs.push(a[0] + (y - a[1]) / (b[1] - a[1]) * (b[0] - a[0]));
        }
        xs.sort((a, b) => a - b);
        for (let i = 0; i + 1 < xs.length; i += 2) { const w = xs[i + 1] - xs[i]; if (!best || w > best.w * 1.15) best = { w, at: [(xs[i] + xs[i + 1]) / 2, y] }; }
      }
    }
    return best && best.at;
  }
  function parcelOf(f) {
    const a = f.properties || {}, polys = ringsOf(f.geometry); if (!polys.length) return null;
    const b = [180, 90, -180, -90];
    for (const poly of polys) for (const c of poly[0]) { b[0] = Math.min(b[0], c[0]); b[1] = Math.min(b[1], c[1]); b[2] = Math.max(b[2], c[0]); b[3] = Math.max(b[3], c[1]); }
    return { id: a.OBJECTID, o: ownerOf(a), ac: +a.CALC_ACRES || 0, co: String(a.COUNTY || '').trim(), d: a.CurrentTo || 0, b, at: labelAt(polys), g: f.geometry };
  }

  // ------------------------------------------------------------------ loading
  async function ask(key) {
    const [x, y] = key.split('/').map(Number), got = [];
    const q = new URLSearchParams({ where: '1=1', geometry: [lonOf(x), latOf(y + 1), lonOf(x + 1), latOf(y)].map(v => v.toFixed(6)).join(','),
      geometryType: 'esriGeometryEnvelope', inSR: 4326, outSR: 4326, spatialRel: 'esriSpatialRelIntersects', outFields: 'OBJECTID,OWNER1,OWNER2,COUNTY,CALC_ACRES,CurrentTo',
      geometryPrecision: 6, maxAllowableOffset: 0.00001, orderByFields: 'OBJECTID', resultRecordCount: PAGE, f: 'geojson' });
    for (let off = 0; off < 6 * PAGE; off += PAGE) {   // the busiest squares in Columbus and Cincinnati take 2 pages
      q.set('resultOffset', off);
      const r = await fetch(SRC + '?' + q, { signal: AbortSignal.timeout ? AbortSignal.timeout(25000) : undefined });
      const j = await r.json().catch(() => null);
      if (!j || !Array.isArray(j.features)) throw new Error(JSON.stringify((j && j.error) || r.status).slice(0, 200));
      got.push(...j.features);
      if (!(j.exceededTransferLimit || (j.properties && j.properties.exceededTransferLimit))) break;
    }
    return got.map(parcelOf).filter(Boolean);
  }
  function have(key, p) {
    tiles.set(key, { p, used: Date.now() });
    if (tiles.size > MEM) for (const [k] of [...tiles].sort((a, b) => a[1].used - b[1].used).slice(0, tiles.size - MEM)) tiles.delete(k);
    asked.delete(key);
    draw();
  }
  async function load(key) {
    running++;
    let old = null;
    try {
      old = await kept(key);
      if (old && Date.now() - old.t > KEEP_MS) old = null;
      if (old) have(key, old.p);                                  // the phone's copy shows at once
      if (!old || Date.now() - old.t > FRESH_MS) { const p = await ask(key); fails = 0; have(key, p); keep(key, p); }
    } catch (e) {
      log('PARCELS', 'load failed: ' + e);
      // squares that fail together count once: tried again after 15 s, then 30, 60 and at most 120 s
      if (Date.now() >= waitUntil) { fails++; waitUntil = Date.now() + Math.min(120e3, 15e3 * 2 ** (fails - 1)); }
      if (old) asked.delete(key); else if (asked.has(key)) asked.set(key, {});   // tried again when the wait is over
    }
    running--; next();
  }
  function next() {
    clearTimeout(again);
    const wait = waitUntil - Date.now(), todo = [...asked].filter(([, v]) => !v.busy);
    if (!todo.length) return;
    if (wait > 0) { again = setTimeout(next, wait + 50); return; }
    for (const [key] of todo) { if (running >= RUN) return; asked.set(key, { busy: true }); load(key); }
  }
  function want(keys) { for (const k of keys) { const t = tiles.get(k); if (t) t.used = Date.now(); else if (!asked.has(k)) asked.set(k, {}); } next(); }

  // ------------------------------------------------------------------ drawing
  const zoomedIn = () => map.getZoom() >= MINZ;
  function inView() {   // the squares on screen, nearest the middle first; a tilted 3D view is cut off at 24
    const b = map.getBounds(), c = map.getCenter(), cx = col(c.lng), cy = row(c.lat), out = [];
    for (let x = Math.floor(col(b.getWest())); x <= col(b.getEast()); x++) for (let y = Math.floor(row(b.getNorth())); y <= row(b.getSouth()); y++) {
      if (lonOf(x + 1) < OHIO[0] || lonOf(x) > OHIO[2] || latOf(y) < OHIO[1] || latOf(y + 1) > OHIO[3]) continue;
      out.push([Math.hypot(x + 0.5 - cx, y + 0.5 - cy), x + '/' + y]);
    }
    return out.sort((a, b) => a[0] - b[0]).slice(0, 24).map(v => v[1]);
  }
  function layers() {   // called first, so the lines lie under the airspace, flight paths and drones
    for (const id of ['parcel', 'parcelname', 'parcelhi']) map.addSource(id, { type: 'geojson', data: EMPTY });
    const W = (a, b) => ['interpolate', ['linear'], ['zoom'], 14, a, 18, b];
    map.addLayer({ id: 'parcel-case', type: 'line', source: 'parcel', minzoom: MINZ, layout: { 'line-join': 'round' }, paint: { 'line-color': '#05080c', 'line-opacity': 0.45, 'line-width': W(2, 4) } });
    map.addLayer({ id: 'parcel-line', type: 'line', source: 'parcel', minzoom: MINZ, layout: { 'line-join': 'round' }, paint: { 'line-color': '#ffe9a8', 'line-opacity': 0.9, 'line-width': W(0.8, 1.8) } });
    map.addLayer({ id: 'parcel-hi-fill', type: 'fill', source: 'parcelhi', minzoom: MINZ, paint: { 'fill-color': '#ffe08a', 'fill-opacity': 0.16 } });
    map.addLayer({ id: 'parcel-hi', type: 'line', source: 'parcelhi', minzoom: MINZ, layout: { 'line-join': 'round' }, paint: { 'line-color': '#ffd24a', 'line-width': W(2.2, 3.6) } });
    // a name shows once its parcel is big enough on screen to hold it: 15 acres at zoom 14 down to house lots at zoom 17
    map.addLayer({ id: 'parcel-name', type: 'symbol', source: 'parcelname', minzoom: MINZ,
      filter: ['>=', ['get', 'ac'], ['step', ['zoom'], 15, 15, 3, 16, 0.6, 17, 0]],
      layout: { 'text-field': ['get', 'o'], 'text-font': ['Open Sans Bold'], 'text-size': ['interpolate', ['linear'], ['zoom'], 14, 9.5, 18, 12.5], 'text-max-width': 8,
        'text-line-height': 1.1, 'text-padding': 4, 'symbol-sort-key': ['-', 0, ['get', 'ac']] },
      paint: { 'text-color': '#fff3cf', 'text-halo-color': 'rgba(5,8,12,.9)', 'text-halo-width': 1.5 } });
    P.ready = true; show();
  }
  function show() { for (const id of ['parcel-case', 'parcel-line', 'parcel-hi-fill', 'parcel-hi', 'parcel-name']) map.setLayoutProperty(id, 'visibility', P.on ? 'visible' : 'none'); }
  let drawT = 0;
  function draw() { if (!drawT) drawT = setTimeout(() => { drawT = 0; drawNow(); }, 120); }
  function drawNow() {
    if (!P.ready || !P.on || !zoomedIn()) return;
    const keys = inView().filter(k => tiles.has(k)), sig = keys.map(k => k + ':' + tiles.get(k).p.length).sort().join(' ');
    highlight();
    if (sig === drawn) return;
    drawn = sig;
    const seen = new Set(), lines = [], names = [];
    for (const k of keys) for (const p of tiles.get(k).p) {
      if (seen.has(p.id)) continue; seen.add(p.id);             // a parcel on the edge of a square comes with both
      lines.push({ type: 'Feature', properties: {}, geometry: p.g });
      if (p.o && p.at) names.push({ type: 'Feature', properties: { o: p.o.length > 42 ? p.o.slice(0, 40).trim() + '…' : p.o, ac: p.ac }, geometry: { type: 'Point', coordinates: p.at } });
    }
    map.getSource('parcel').setData({ type: 'FeatureCollection', features: lines });
    map.getSource('parcelname').setData({ type: 'FeatureCollection', features: names });
  }
  function highlight() {   // the parcel under the open drone, else the one tapped
    if (!P.ready) return;
    const h = drone || tapped, sig = h ? String(h.id) : '';
    if (sig === hiSig) return;
    hiSig = sig;
    map.getSource('parcelhi').setData(h ? { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: h.g }] } : EMPTY);
  }
  function refresh() {
    if (!P.ready || !P.on) return;
    for (const [k, v] of asked) if (!v.busy) asked.delete(k);   // squares no longer on screen are not fetched
    if (!zoomedIn()) return;
    want(inView()); draw();
  }
  let moveT = 0;
  map.on('moveend', () => { clearTimeout(moveT); moveT = setTimeout(refresh, 300); });

  addEventListener('online', () => { waitUntil = 0; next(); });   // signal is back: no need to sit out the wait

  // ------------------------------------------------------------------ whose land is this spot
  function find(lat, lon) {
    const t = tiles.get(keyAt(lat, lon)); if (!t) return null;
    t.used = Date.now();
    return t.p.filter(p => lon >= p.b[0] && lon <= p.b[2] && lat >= p.b[1] && lat <= p.b[3] &&
      ringsOf(p.g).some(r => pip(lon, lat, r[0]) && !r.slice(1).some(h => pip(lon, lat, h)))).sort((a, b) => (!a.o - !b.o) || a.ac - b.ac);
  }
  const acres = p => p.ac >= 10 ? Math.round(p.ac).toLocaleString('en-US') + ' acres' : p.ac >= 0.05 ? p.ac.toFixed(1) + ' acres' : '';
  const when = p => p.d ? 'records from ' + new Date(p.d).toLocaleDateString('en-US', { month: 'short', year: 'numeric' }) : 'record date not listed';
  const names = hits => { const o = [...new Set(hits.map(p => p.o).filter(Boolean))]; return o.length ? o.slice(0, 2).join(' / ') + (o.length > 2 ? ` and ${o.length - 2} more` : '') : ''; };
  /** For the drone's card: { v, sub } in plain text, or null when there is nothing to show (switch off, no position, outside
   *  Ohio). Also lights up that parcel on the map. */
  function at(lat, lon) {
    const say = (v, sub, p) => { drone = p || null; highlight(); return { v, sub: sub || '' }; };
    if (!P.on || lat == null || lon == null || !inOhio(lat, lon)) { leave(); return null; }
    const hits = find(lat, lon), key = keyAt(lat, lon);
    if (!hits) { if (!asked.has(key)) want([key]); return say(fails ? 'Could not load the property records, trying again shortly' : 'Loading property records…'); }
    if (!hits.length) return say('No property record here', 'A road, water, or outside Ohio');
    const p = hits[0];
    return say(names(hits) || 'Owner not listed', [acres(p), p.co && p.co + ' County', when(p)].filter(Boolean).join(' · '), p);
  }
  const leave = () => { if (drone) { drone = null; highlight(); } };   // the drone's card closed
  /** For the card that opens when the map is tapped: the owner line, or nothing. */
  function lines(ll) {
    const hits = P.on && P.ready && zoomedIn() ? find(ll.lat, ll.lng) : null;
    tapped = hits && hits[0] || null; highlight();
    if (!tapped) return [];
    return [`<i style="background:#ffd24a"></i><b>${esc(names(hits) || 'Owner not listed')}</b><br>${esc([acres(tapped), tapped.co && tapped.co + ' County', when(tapped)].filter(Boolean).join(' · '))}`];
  }
  const untap = () => { if (tapped) { tapped = null; highlight(); } };

  // ------------------------------------------------------------------ the switch
  const sw = document.querySelector('#parcel-toggle');
  if (sw) {
    sw.checked = P.on;
    sw.addEventListener('change', () => {
      P.on = sw.checked; store.set('parcels', P.on); haptic();
      if (!P.ready) return;
      show(); refresh();
      const c = map.getCenter();
      if (P.on && !inOhio(c.lat, c.lng)) toast('Property lines cover Ohio only for now', 3500);
      else if (P.on && !zoomedIn()) toast('Zoom in to see property lines and owner names', 3500);
    });
  }
  return { layers, refresh, lines, untap, at, leave, state: () => ({ on: P.on, tiles: tiles.size, asked: [...asked], running, fails }), _test: { ownerOf, labelAt, find } };
};
