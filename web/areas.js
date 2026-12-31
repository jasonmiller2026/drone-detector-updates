/* Drone Detector Pro - the areas people draw on the map by dropping points around them (spec draw-an-area.md): their list, the drawing
   screen, their outlines on the map, and when a flight was over one. The account shares them (kept.js). app.js calls init(). */
'use strict';
window.RIDareas = (function () {
  const MIN = 3, MAX = 50, NAME = 40, GAP = 15, COLOR = '#b9a3ff', EMPTY = { type: 'FeatureCollection', features: [] };
  let then = () => { }, app = null, ready = false, on = true, D = null;   // app: what app.js lends; D: the area being drawn
  const $ = q => document.querySelector(q);
  const kept = window.RIDkept({
    key: 'rid.areas', field: 'areas',
    async get(ask) { const r = await ask('areas.list'); return { version: r.version, items: Object.fromEntries(r.areas.map(a => [a.id, { name: a.name, points: a.points }])) }; },
    put: (tell, id, a) => a ? tell('areas.save', { id, ...a }) : tell('areas.remove', { id }),
    refused: e => e.type === 'CONFLICT' ? 'That area wasn’t saved: ' + e.message : 'That area wasn’t saved. Only an owner or admin of this account can change areas.',
    changed() { draw(); list(); then(); },
  });
  const all = () => kept.keys().map(id => ({ id, ...kept.of(id) })).sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }));

  // ---------- geometry: an area is [[lat, lon], ...], a path [[seconds, lat, lon, height or null], ...], oldest first
  function inside(ring, lat, lon) {
    let is = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [y1, x1] = ring[i], [y2, x2] = ring[j];
      if ((y1 > lat) !== (y2 > lat) && lon < (x2 - x1) * (lat - y1) / (y2 - y1) + x1) is = !is;
    }
    return is;
  }
  /** Where the line a-b crosses c-d, as a part of a-b (0 to 1); null: it doesn't. */
  function cross(a, b, c, d) {
    const rx = b[1] - a[1], ry = b[0] - a[0], sx = d[1] - c[1], sy = d[0] - c[0], n = rx * sy - ry * sx;
    if (!n) return null;
    const qx = c[1] - a[1], qy = c[0] - a[0], t = (qx * sy - qy * sx) / n, u = (qx * ry - qy * rx) / n;
    return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? t : null;
  }
  const box = ring => ring.reduce((b, [y, x]) => [Math.min(b[0], y), Math.min(b[1], x), Math.max(b[2], y), Math.max(b[3], x)], [90, 180, -90, -180]);
  /** When a flight was over an area: { from, to, secs, low }, or null for never. Between two positions the drone flew straight; more than
   *  15 s apart nobody knows, so there only the positions themselves count. */
  function over(ring, path) {
    const [s, w, n, e] = box(ring);
    let r = null;
    const at = (t, h, secs) => {
      if (!r) r = { from: t, to: t, secs: 0, low: null };
      r.to = Math.max(r.to, t); r.secs += secs;
      if (h != null && (r.low == null || h < r.low)) r.low = h;
    };
    for (let i = 0; i < path.length; i++) {
      const [t, lat, lon, h] = path[i], q = path[i + 1];
      if (inside(ring, lat, lon)) at(t, h, 0);
      if (!q || q[0] - t > GAP || Math.max(lat, q[1]) < s || Math.min(lat, q[1]) > n || Math.max(lon, q[2]) < w || Math.min(lon, q[2]) > e) continue;
      const cuts = [0, 1];
      for (let k = 0, j = ring.length - 1; k < ring.length; j = k++) { const c = cross([lat, lon], [q[1], q[2]], ring[j], ring[k]); if (c != null) cuts.push(c); }
      cuts.sort((a, b) => a - b);
      const h2 = q[3], high = c => h == null || h2 == null ? (c ? h2 : h) : h + (h2 - h) * c;
      for (let k = 1; k < cuts.length; k++) {
        const a = cuts[k - 1], b = cuts[k], m = (a + b) / 2;
        if (b === a || !inside(ring, lat + (q[1] - lat) * m, lon + (q[2] - lon) * m)) continue;
        at(t + (q[0] - t) * a, high(a), 0); at(t + (q[0] - t) * b, high(b), (q[0] - t) * (b - a));
      }
    }
    return r;
  }
  function acres(ring) {
    const k = 111320, c = Math.cos(ring[0][0] * Math.PI / 180);
    let sum = 0;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) sum += (ring[j][1] - ring[0][1]) * (ring[i][0] - ring[0][0]) - (ring[i][1] - ring[0][1]) * (ring[j][0] - ring[0][0]);
    return Math.abs(sum / 2) * k * k * c / 4046.856;
  }
  const size = ring => { const a = acres(ring); return `${a < 10 ? a.toFixed(1) : Math.round(a).toLocaleString('en-US')} acre${a.toFixed(1) === '1.0' ? '' : 's'}`; };
  /** Do two of its sides cross? Such a shape has no clear inside. */
  function tangled(ring) {
    const n = ring.length;
    for (let i = 0; i < n; i++) for (let j = i + 2; j < n; j++) if (!(i === 0 && j === n - 1) && cross(ring[i], ring[i + 1], ring[j], ring[(j + 1) % n]) != null) return true;
    return false;
  }

  // ---------- on the map
  const loop = ring => [...ring, ring[0]].map(([y, x]) => [x, y]);
  function layers() {   // over the property lines, under the flights and drones
    const W = (a, b) => ['interpolate', ['linear'], ['zoom'], 10, a, 17, b], map = app.map;
    for (const id of ['myareas', 'areadraw']) map.addSource(id, { type: 'geojson', data: EMPTY });
    map.addLayer({ id: 'myareas-fill', type: 'fill', source: 'myareas', filter: ['==', ['get', 'k'], 'area'], paint: { 'fill-color': COLOR, 'fill-opacity': 0.1 } });
    map.addLayer({ id: 'myareas-case', type: 'line', source: 'myareas', filter: ['==', ['get', 'k'], 'area'], layout: { 'line-join': 'round' }, paint: { 'line-color': '#05080c', 'line-opacity': 0.55, 'line-width': W(3, 5) } });
    map.addLayer({ id: 'myareas-line', type: 'line', source: 'myareas', filter: ['==', ['get', 'k'], 'area'], layout: { 'line-join': 'round' }, paint: { 'line-color': COLOR, 'line-width': W(1.4, 2.6) } });
    map.addLayer({ id: 'myareas-name', type: 'symbol', source: 'myareas', filter: ['==', ['get', 'k'], 'name'], minzoom: 11,
      layout: { 'text-field': ['get', 'name'], 'text-font': ['Open Sans Bold'], 'text-size': ['interpolate', ['linear'], ['zoom'], 11, 10.5, 17, 14], 'text-max-width': 9, 'text-padding': 4 },
      paint: { 'text-color': '#ece6ff', 'text-halo-color': 'rgba(5,8,12,.9)', 'text-halo-width': 1.6 } });
  }
  /** The one being drawn lies over everything else. */
  function topLayers() {
    const map = app.map, is = k => ['==', ['get', 'k'], k];
    map.addLayer({ id: 'areadraw-fill', type: 'fill', source: 'areadraw', filter: is('area'), paint: { 'fill-color': COLOR, 'fill-opacity': 0.22 } });
    map.addLayer({ id: 'areadraw-case', type: 'line', source: 'areadraw', filter: is('line'), layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': '#05080c', 'line-opacity': 0.6, 'line-width': 6 } });
    map.addLayer({ id: 'areadraw-line', type: 'line', source: 'areadraw', filter: is('line'), layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': COLOR, 'line-width': 3 } });
    map.addLayer({ id: 'areadraw-close', type: 'line', source: 'areadraw', filter: is('close'), paint: { 'line-color': COLOR, 'line-width': 2.4, 'line-dasharray': [1.6, 1.6] } });
    map.addLayer({ id: 'areadraw-dot', type: 'circle', source: 'areadraw', filter: is('dot'), paint: { 'circle-radius': ['case', ['get', 'held'], 14, 9], 'circle-color': '#fff', 'circle-stroke-width': 3.5, 'circle-stroke-color': '#7048e8' } });
    ready = true; draw(); shape();
  }
  function middle(ring) {   // for its name: the widest stretch inside, half way up
    const [s, w, n, e] = box(ring), y = (s + n) / 2, xs = [];
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const c = cross([y, w - 1], [y, e + 1], ring[j], ring[i]); if (c != null) xs.push(w - 1 + c * (e - w + 2)); }
    xs.sort((a, b) => a - b);
    let best = [(w + e) / 2, 0];
    for (let i = 1; i < xs.length; i += 2) if (xs[i] - xs[i - 1] > best[1]) best = [(xs[i] + xs[i - 1]) / 2, xs[i] - xs[i - 1]];
    return [best[0], y];
  }
  function draw() {
    if (!ready) return;
    const F = [];
    if (on || D) for (const a of all()) {
      if (D && D.id === a.id) continue;
      F.push({ type: 'Feature', properties: { k: 'area', id: a.id }, geometry: { type: 'Polygon', coordinates: [loop(a.points)] } });
      F.push({ type: 'Feature', properties: { k: 'name', name: a.name }, geometry: { type: 'Point', coordinates: middle(a.points) } });
    }
    app.map.getSource('myareas').setData({ type: 'FeatureCollection', features: F });
  }

  // ---------- the drawing screen: a tap drops a point, a finger on a point moves it, two quick taps on it take it away
  function start({ id = null, then: next = () => { } } = {}) {
    const was = id && kept.of(id);
    if (!ready || D) return;
    D = { id, name: was ? was.name : '', points: was ? was.points.map(p => [...p]) : [], steps: [], held: -1, next };
    app.map.touchPitch.disable(); app.map.doubleClickZoom.disable();
    app.drawing(true, was && box(was.points));
    draw(); shape();
  }
  function stop() { end(() => { }); }
  function end(next, saved = null) {
    if (!D) return;
    D = null;
    app.map.touchPitch.enable(); app.map.doubleClickZoom.enable();
    app.drawing(false);
    draw(); shape(); next(saved);
  }
  /** Cancel, or the phone's Back. stop() is for an alert that was tapped: it opens something else. */
  function leave() { if (D && (!D.steps.length || confirm('Leave without saving this area?'))) end(D.next); }
  function shape() {
    if (!ready) return;
    const F = [], P = D ? D.points : [], add = (k, type, coordinates, more) => F.push({ type: 'Feature', properties: { k, ...more }, geometry: { type, coordinates } });
    if (P.length >= MIN) add('area', 'Polygon', [loop(P)]);
    if (P.length > 1) add('line', 'LineString', (D.id ? loop(P) : P.map(([y, x]) => [x, y])));
    if (P.length >= MIN && !D.id) add('close', 'LineString', [P[P.length - 1], P[0]].map(([y, x]) => [x, y]));
    P.forEach(([y, x], i) => add('dot', 'Point', [x, y], { held: i === D.held }));
    app.map.getSource('areadraw').setData({ type: 'FeatureCollection', features: F });
    if (!D) return;
    const n = P.length, bad = n >= MIN && tangled(P);
    $('#draw-t').textContent = !n ? 'Tap the map to drop points' : bad ? 'The lines cross each other' : n < MIN ? `${n} point${n === 1 ? '' : 's'}` : `${n} points · ${size(P)}`;
    $('#draw-s').textContent = !n ? 'Go around the edge of the area, one corner at a time.' : bad ? 'Move or remove a point so that they don’t.' : n < MIN ? `At least ${MIN} make an area.` : n >= MAX ? `${MAX} is the most.` : 'Drag a point to move it, double-tap to remove it.';
    $('#draw-bar [data-draw="undo"]').disabled = !D.steps.length;
    $('#draw-bar [data-draw="done"]').disabled = n < MIN || bad;
  }
  /** Two taps on a point take it away when each is shorter than this, and the time between them too. */
  const TAP_MS = 400;
  const step = () => { D.steps.push(D.points.map(p => [...p])); };
  /** The point under a finger, at most 26 px away. */
  function under(at) {
    let best = -1, most = 26;
    D.points.forEach(([y, x], i) => { const p = app.map.project([x, y]), d = Math.hypot(p.x - at.x, p.y - at.y); if (d < most) { most = d; best = i; } });
    return best;
  }
  const round = ({ lat, lng }) => [+lat.toFixed(6), +lng.toFixed(6)];
  /** A tap on the map while drawing. True: it was for this screen. */
  function tap(e) {
    if (!D) return false;
    if (performance.now() - (D.let || -1e4) < 350) return true;   // the end of a move
    if (under(e.point) >= 0) return true;
    if (D.points.length >= MAX) { app.toast(`An area has ${MAX} points at most.`, 3000); return true; }
    step(); app.haptic();
    const p = round(e.lngLat);
    let at = D.points.length;
    if (D.id) {   // a finished shape: the new point goes into the side it is nearest to
      const xy = D.points.map(([y, x]) => app.map.project([x, y])), n = xy.length;
      let most = Infinity;
      for (let i = 0; i < n; i++) {
        const a = xy[i], b = xy[(i + 1) % n], dx = b.x - a.x, dy = b.y - a.y, t = Math.max(0, Math.min(1, ((e.point.x - a.x) * dx + (e.point.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
        const d = Math.hypot(a.x + t * dx - e.point.x, a.y + t * dy - e.point.y);
        if (d < most) { most = d; at = i + 1; }
      }
    }
    D.points.splice(at, 0, p); shape();
    return true;
  }
  function hold(e) {
    if (!D || e.points && e.points.length > 1) return;
    const i = under(e.point), touch = e.type === 'touchstart'; if (i < 0) return;
    e.preventDefault();   // the map stays where it is
    if (!touch && performance.now() - D.finger < 1000) return;   // a phone sends each tap once more as a mouse: not a second tap
    const map = app.map, kinds = touch ? ['touchmove', 'touchend', 'touchcancel'] : ['mousemove', 'mouseup'];
    const [y, x] = D.points[i], p = map.project([x, y]), dx = p.x - e.point.x, dy = p.y - e.point.y;   // the point keeps its place under the finger
    const down = performance.now(), twice = D.tapped && D.tapped.p === D.points[i] && down - D.tapped.at < TAP_MS;
    let moved = false;
    D.held = i; app.haptic(); shape();
    const move = m => {
      if (!D) return done();
      if (!moved) { if (Math.hypot(m.point.x - e.point.x, m.point.y - e.point.y) < (touch ? 8 : 4)) return; step(); moved = true; }
      D.points[i] = round(map.unproject([m.point.x + dx, m.point.y + dy])); shape();
    };
    const done = u => {
      map.off(kinds[0], move); for (const k of kinds.slice(1)) map.off(k, done);
      if (!D) return;
      const now = performance.now(), tapped = !moved && now - down < TAP_MS && u && u.type !== 'touchcancel';
      D.held = -1; D.let = now; D.tapped = null; if (touch) D.finger = now;
      if (tapped && twice) { step(); D.points.splice(i, 1); } else if (tapped) D.tapped = { p: D.points[i], at: now };
      shape();
    };
    map.on(kinds[0], move); for (const k of kinds.slice(1)) map.on(k, done);
  }
  function finish() {
    const name = named(D.id ? D.name : null); if (name == null) return;
    const id = D.id || crypto.randomUUID(), isNew = !D.id;
    kept.set(id, { name, points: D.points });
    if (isNew) window.RIDalerts.area(id, true);   // whoever draws it wants to know (alert-31)
    end(D.next, id);
  }
  /** Asks for a name; one that is known already stays. Null: the user took it back. */
  function named(was) {
    if (was) return was;
    const free = () => { const used = new Set(all().map(a => a.name)); let n = 1; while (used.has('Area ' + n)) n++; return 'Area ' + n; };
    const typed = prompt('Name this area', '');
    return typed == null ? null : window.RIDkept.tidy(typed, NAME) || free();
  }

  // ---------- "My areas" under Reports, and one area's page
  let shown = '';
  const CHEV = '<svg class="chev" viewBox="0 0 24 24"><path d="M9 5l7 7-7 7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const thumb = ring => {   // its shape, small
    const [s, w, n, e] = box(ring), c = Math.cos(s * Math.PI / 180), W = (e - w) * c || 1e-9, H = n - s || 1e-9, k = 24 / Math.max(W, H);
    return `<svg class="ar-ico" viewBox="0 0 32 32"><polygon points="${ring.map(([y, x]) => `${(16 + ((x - w) * c - W / 2) * k).toFixed(1)},${(16 - (y - s - H / 2) * k).toFixed(1)}`).join(' ')}"/></svg>`;
  };
  function list() {
    const box = $('#my-areas'); if (!box || !app) return;
    const rows = all(), may = kept.may(), { esc } = app;
    box.innerHTML = rows.map(a => `<button class="set go" data-area="${esc(a.id)}">${thumb(a.points)}<div><div class="set-name">${esc(a.name)}</div><div class="set-sub">${size(a.points)}</div></div>${CHEV}</button>`).join('')
      + (rows.length || !may ? '' : '<div class="set-sub ar-none">Drop points around your farm, a field or a yard, and see every drone that flew over it.</div>')
      + (may ? `<div class="set-buttons"><button class="btn${rows.length ? '' : ' primary'}" data-area-new>Draw an area</button></div>`
        : `<div class="set-sub ar-none">${rows.length ? '' : 'No areas yet. '}Only an owner or admin of this account can draw areas.</div>`);
    const a = shown && kept.of(shown), page = $('#area-page');
    if (!a) { if (shown && window.RIDset && RIDset.page() === 'place') RIDset.back(); shown = ''; page.innerHTML = ''; return; }
    if (window.RIDset && RIDset.page() === 'place') RIDset.title(a.name);
    page.innerHTML = `<div class="set-card"><div class="set set-static">${thumb(a.points)}<div><div class="set-name">${esc(a.name)}</div><div class="set-sub">${size(a.points)} · ${a.points.length} points</div></div></div>
        <button class="set go" data-area-do="report"><div><div class="set-name">Flights over this area</div></div>${CHEV}</button>
        <button class="set go" data-area-do="map"><div><div class="set-name">Show on map</div></div>${CHEV}</button>
        <label class="set"><div><div class="set-name">Alert this phone</div><div class="set-sub">When a drone flies over this area</div></div><input type="checkbox" data-alert-area="${esc(shown)}"${window.RIDalerts.has(shown) ? ' checked' : ''}><span class="sw"></span></label></div>`
      + (may ? `<div class="set-card"><div class="set-buttons"><button class="btn" data-area-do="shape">Change shape</button><button class="btn" data-area-do="name">Rename</button></div>
        <div class="set-buttons"><button class="btn danger" data-area-do="delete">Delete area</button></div></div>` : '');
  }
  function open(id) { shown = id; RIDset.open('place'); list(); }
  function press(what) {
    const id = shown, a = kept.of(id); if (!a) return;
    if (what === 'report') app.report(id);
    if (what === 'map') { RIDset.hide(); app.show(box(a.points)); }
    if (what === 'shape') { RIDset.hide(); start({ id, then: () => RIDset.show() }); }
    if (what === 'name') {
      const typed = prompt('Rename this area', a.name), name = typed == null ? '' : window.RIDkept.tidy(typed, NAME);
      if (name && name !== a.name) kept.set(id, { ...a, name });
    }
    if (what === 'delete' && confirm(`Delete “${a.name}”?${kept.shared() ? ' Everyone in this account stops seeing it.' : ''} Flights stay.`)) kept.set(id, null);
  }

  return {
    MIN, MAX, over, inside, acres, size, thumb, box, tangled, all, of: kept.of, may: kept.may, sync: kept.sync, forget: kept.forget,
    /** app.js: what to draw again when an area changes. */
    onChange(f) { then = f; },
    /** map: the map. drawing(on, box): the screen makes room for drawing, over the area that is changed. show(box): the map goes there.
     *  report(id): the flights over an area. */
    init(o) {
      app = o; on = o.store.get('myareas') !== false;
      const sw = $('#myareas-toggle');
      sw.checked = on;
      sw.addEventListener('change', () => { on = sw.checked; o.store.set('myareas', on); o.haptic(); draw(); });
      o.map.on('touchstart', hold); o.map.on('mousedown', hold);
      $('#draw-bar').addEventListener('click', e => {
        const b = e.target.closest('[data-draw]'); if (!b || !D) return;
        o.haptic();
        if (b.dataset.draw === 'undo') { D.points = D.steps.pop(); shape(); } else if (b.dataset.draw === 'done') finish(); else leave();
      });
      $('#settings').addEventListener('click', e => {
        const b = e.target.closest('[data-area], [data-area-new], [data-area-do]'); if (!b) return;
        o.haptic();
        if (b.dataset.area) open(b.dataset.area); else if (b.dataset.areaDo) press(b.dataset.areaDo);
        else { RIDset.hide(); start({ then: id => { RIDset.show(); if (id) open(id); } }); }
      });
      list();
    },
    layers, topLayers, tap, start, leave, stop, drawing: () => !!D,
  };
})();
