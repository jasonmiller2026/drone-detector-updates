/* Google's satellite map, drawn under ours (spec/choose-map-imagery.md).
 *
 * MapLibre keeps doing everything it did (gestures, drones, airspace, property lines) with its own photos switched off, so it is
 * see-through; Google's map sits under it and is sent the same camera on every move. Checked against each other: 0.07 px apart.
 *   - Google's zoom is MapLibre's + 1, its heading is the bearing, its tilt is the pitch.
 *   - Google looks through a 25 degree lens, so MapLibre does too while Google shows (transform.fov, MapLibre 4.7.1's own field).
 *   - Google aims at the middle of the screen, always. MapLibre's margins (padding) move the aim to the middle of the free part, which
 *     Google can't do once tilted. So no margins while Google shows: flat() turns a margin into a point to aim at instead.
 *   - Google tilts less when zoomed out (TILT), and stops at its zoom 20 in the country.
 * Google charges for each map made, not for moving it: one map per start of the app, kept while there is no signal.
 * The key comes from the app itself (mapsKey), never from these files: they are published where anyone can read them.
 */
window.RIDgoogle = function ({ key, log, changed }) {
  const testing = /^(localhost|127\.0\.0\.1)$/.test(location.hostname) && localStorage.getItem('rid.gtest') === 'true';   // a computer, no key: Google marks its map "for development"
  const LENS = 25, MAX = 19, MIN = 1.5;
  const TILT = [[10, 30], [11, 33.8], [12, 37.5], [13, 41.3], [14, 45], [15, 60], [16, 67.5]];   // Google's zoom, the most it tilts there
  const R = Math.PI / 180, EARTH = 40075016.686;
  let map = null, g = null, box = null, own = null, loaded = false, failed = false, refused = false, offline = false, was = false, busy = false, tries = 0, drawn = false, late = false, timer = 0, labels = true, up = 0, right = 0;

  const have = () => (!!key || testing) && !failed;
  const on = () => have() && !offline;

  /** The most the map can tilt at one of our zooms. */
  function maxTilt(zoom) {
    const z = zoom + 1, i = TILT.findIndex(t => t[0] >= z);
    if (i === 0) return TILT[0][1];
    if (i < 0) return TILT[TILT.length - 1][1];
    const [a, p] = TILT[i - 1], [b, q] = TILT[i];
    return p + (q - p) * (z - a) / (b - a);
  }
  /** The view, with no margins, that shows a point (z metres up) in the middle of the part the margins leave free, just as far away. */
  function flat({ c, z = 0, zoom, b, p, pad }) {
    const h = map.transform.height, f = .5 / Math.tan(LENS * R / 2) * h, world = 512 * 2 ** zoom;
    const ox = ((pad.left || 0) - (pad.right || 0)) / 2, u = ((pad.bottom || 0) - (pad.top || 0)) / 2;
    const m = maplibregl.MercatorCoordinate.fromLngLat(c), zp = z * world / (EARTH * Math.cos(maplibregl.LngLat.convert(c).lat * R));
    let out, tilt = Math.min(p, maxTilt(zoom));
    for (let i = 0; i < 4; i++) {
      const s = Math.sin(tilt * R), k = Math.cos(tilt * R), L = Math.max(f * .05, zp + f * k - u * s) / k;   // from the camera to the ground it looks at
      const ahead = -f * s - u * k + L * s, B = b * R;
      out = { zoom: Math.max(MIN, Math.min(MAX, zoom + Math.log2(f / L))), bearing: b, pitch: tilt,
        center: new maplibregl.MercatorCoordinate(m.x + (ahead * Math.sin(B) - ox * Math.cos(B)) / world, Math.max(0, Math.min(1, m.y + (-ahead * Math.cos(B) - ox * Math.sin(B)) / world))).toLngLat() };
      const lim = maxTilt(out.zoom);
      if (tilt <= lim + .01) break;
      tilt = lim;
    }
    return out;
  }
  function limit(zoom) { const t = map.transform, m = maxTilt(zoom); if (Math.abs(t.maxPitch - m) > .01) t.maxPitch = m; }

  function sync() {
    if (!on()) return;
    const t = map.transform;
    if (t.maxZoom < MAX && t.zoom < t.maxZoom - 1) t.maxZoom = MAX;
    limit(t.zoom);
    if (!g) return;
    const cam = () => ({ center: { lat: t.center.lat, lng: t.center.lng }, zoom: t.zoom + 1, heading: t.bearing, tilt: t.pitch });
    g.moveCamera(cam());
    const z = g.getZoom();
    if (z < t.zoom + .98 && z > 12) { t.maxZoom = z - 1; g.moveCamera(cam()); }   // no sharper photos here
  }

  /** Google's name and its map credits stay in view and can be tapped, under the card at the bottom (Google's rules). */
  function marks() {
    box.classList.toggle('g-side', right > 0);
    const els = [...box.querySelectorAll('a[title^="Open this area in Google Maps"], a[href*="maps.google.com/maps"]')].map(a => a.parentElement);
    for (let n of box.querySelectorAll('.gm-style-cc')) {   // the row the credits stand in
      while (n && n !== box && getComputedStyle(n).position !== 'absolute') n = n.parentElement;
      if (n && n !== box && !n.classList.contains('gm-style')) { els.push(n); if (!n.classList.contains('g-credit')) n.classList.add('g-credit'); }
    }
    for (const el of new Set(els)) {
      if (!el.classList.contains('g-mark')) el.classList.add('g-mark');
      for (const [k, v] of [['--up', up + 'px'], ['--in', right + 'px']]) if (el.style.getPropertyValue(k) !== v) el.style.setProperty(k, v);
    }
  }
  function lift(px, x = 0) { px = Math.round(px); x = Math.round(x); if (px === up && x === right) return; up = px; right = x; if (box) marks(); }

  /** The other photos take over. comesBack: Google may still make it, and shows again once its photos are drawn. */
  function fail(why, comesBack = false) {
    late = comesBack;
    if (failed) return;
    failed = true; log('GOOGLE', why + ': showing the other satellite photos'); apply();
  }
  window.gm_authFailure = () => { refused = true; fail('Google refused the key'); };

  /** Ten seconds to draw its photos, or the other photos show meanwhile. */
  function wait() {
    clearTimeout(timer);
    if (!drawn) timer = setTimeout(() => { if (!drawn && !offline && !failed) fail('Google is slow to load', true); }, 10000);
  }
  function make() {
    if (g || !loaded || offline || !(on() || late)) return;
    g = new google.maps.Map(box, {
      center: { lat: map.getCenter().lat, lng: map.getCenter().lng }, zoom: map.getZoom() + 1, heading: map.getBearing(), tilt: map.getPitch(),
      mapTypeId: labels ? 'hybrid' : 'satellite', renderingType: 'VECTOR', isFractionalZoomEnabled: true,
      disableDefaultUI: true, keyboardShortcuts: false, gestureHandling: 'none', clickableIcons: false, backgroundColor: '#0a0d12',
    });
    g.addListener('tilesloaded', () => {
      drawn = true;
      if (late) { late = failed = false; log('GOOGLE', 'Google is back'); apply(); }
    });
    g.addListener('renderingtype_changed', () => { if (g.getRenderingType() === 'RASTER') fail('this phone can only show a flat Google map'); });
    new MutationObserver(() => {
      marks();
      if (!testing && box.querySelector('.gm-err-container, .dismissButton')) fail('Google showed an error');
    }).observe(box, { childList: true, subtree: true });
    sync();
  }
  function load() {
    if (loaded || busy || offline || refused || !(key || testing)) return;
    busy = true; if (!tries) wait();
    const s = document.createElement('script');
    window.__gmap = () => { loaded = true; busy = false; apply(); };
    s.async = true;
    s.src = 'https://maps.googleapis.com/maps/api/js?v=quarterly&loading=async&callback=__gmap' + (key ? '&key=' + encodeURIComponent(key) : '');
    s.onerror = () => {
      s.remove(); busy = false;
      if (++tries === 4) fail('Google could not be reached', true);   // and keeps trying, once a minute
      setTimeout(load, tries < 4 ? 1500 * tries : 60000);
    };
    document.head.append(s);
  }

  /** Google on or off: the lens, the limits, and whose photos show. */
  function apply() {
    document.body.classList.toggle('google', have());
    if (!map) return;
    const is = on(), t = map.transform;
    if (is !== was) {
      map.stop();
      const w = t.width / 2, h = t.height / 2, c = is ? map.unproject([w, h]) : map.getCenter();
      was = is;
      t.fov = is ? LENS : own.fov;
      t.maxZoom = is ? MAX : own.maxZoom; t.minZoom = is ? MIN : own.minZoom; t.maxPitch = is ? maxTilt(t.zoom) : own.maxPitch;
      box.style.visibility = is ? '' : 'hidden';
      map.jumpTo({ center: c, padding: { top: 0, bottom: 0, left: 0, right: 0 } });
      changed();
    }
    load(); make(); sync();
  }

  return {
    get on() { return on(); },
    get have() { return have(); },
    get map() { return g; },   // for checking in a browser
    maxTilt, flat, limit, lift, sync,
    attach(m) {
      map = m;
      const t = map.transform;
      own = { fov: t.fov, maxZoom: t.maxZoom, minZoom: t.minZoom, maxPitch: t.maxPitch };
      box = document.createElement('div'); box.id = 'gmap';
      map.getContainer().prepend(box);
      map.on('move', sync); map.on('resize', sync);
      const ease = map.easeTo.bind(map);   // a move with margins: aim it instead
      map.easeTo = (o, e) => {
        if (!on() || !o || !o.padding) return ease(o, e);
        const { padding, ...rest } = o;
        if (!o.center) return ease(rest, e);
        const v = flat({ c: o.center, zoom: o.zoom ?? map.getZoom(), b: o.bearing ?? map.getBearing(), p: o.pitch ?? map.getPitch(), pad: padding });
        return ease({ ...rest, ...v }, e);
      };
      apply();
    },
    setLabels(v) { labels = !!v; if (g) g.setMapTypeId(labels ? 'hybrid' : 'satellite'); },
    setOffline(v) { if (offline !== !!v) { offline = !!v; if (!offline) wait(); apply(); } },
  };
};
