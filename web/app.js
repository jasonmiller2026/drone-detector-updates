/* Drone Detector - map screen. The Android app pushes the full picture once a second via RID.onState(). */
'use strict';
(function () {
  const FT = 3.28084, MPH = 2.23694, MI = 1609.344, LIVE_S = 15, SHOW_S = 300, M_LAT = 110540;
  const A = window.Android || null;
  const $ = (s, el) => (el || document).querySelector(s);
  const S = {
    st: null, t: 0, sel: null, kind: null, follow: false, mode3d: false, sheet: 'peek', fitted: false, view: '',
    settings: { labels: true, trail3d: true, aircraft: true, demo: false, alertSound: true, keepScreenOn: true, airspace: true, wind: true },
    mapReady: false, safeTop: 0, safeBottom: 0,
  };
  const mk = { drone: new Map(), pilot: new Map(), ac: new Map(), det: new Map(), me: null };

  // ------------------------------------------------------------------ helpers
  const rad = x => x * Math.PI / 180;
  function dist(a1, o1, a2, o2) {
    const p1 = rad(a1), p2 = rad(a2), dp = p2 - p1, dl = rad(o2 - o1);
    const h = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
    return 2 * 6371000 * Math.asin(Math.min(1, Math.sqrt(h)));
  }
  function bearing(a1, o1, a2, o2) {
    const p1 = rad(a1), p2 = rad(a2), dl = rad(o2 - o1);
    const y = Math.sin(dl) * Math.cos(p2), x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
    return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
  }
  const MAPS = A && A.platform === 'ios' ? 'Apple Maps' : 'Google Maps';   // what the phone app opens
  const compass = b => ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(b / 45) % 8];
  const ft = m => m == null || !isFinite(m) ? '—' : Math.round(m * FT).toLocaleString('en-US');
  const fmtDist = m => m == null ? '—' : (m * FT < 1000 ? Math.round(m * FT) + ' ft' : (m / MI).toFixed(m / MI < 10 ? 2 : m / MI < 99.95 ? 1 : 0) + ' mi');
  const mph = v => v == null ? '—' : String(Math.round(v * MPH));
  const ago = s => s < 3 ? 'now' : s < 60 ? Math.round(s) + ' s ago' : s < 3600 ? Math.round(s / 60) + ' min ago' : Math.round(s / 3600) + ' h ago';
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const clock = t => new Date(t * 1000).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  // serial-number prefix -> model, from FAA Remote ID declarations (models.json, updated over the air)
  let MODELS = { '1581F8HG': 'DJI Matrice 4TD', '1581F5FH': 'DJI Mavic 3E' }, MAKERS = { '1581': 'DJI' };
  fetch('models.json').then(r => r.json()).then(j => { MODELS = j.models || MODELS; MAKERS = j.makers || MAKERS; }).catch(() => { });
  function modelOf(d) {
    if (d.model) return d.model;
    const s = String(d.serial || '').toUpperCase();
    for (let n = Math.min(s.length, 16); n >= 5; n--) { const m = MODELS[s.slice(0, n)]; if (m) return m; }
    const mk = MAKERS[s.slice(0, 4)];
    return mk ? mk + ' drone' : 'Unknown drone';
  }
  const shortModel = d => modelOf(d).replace(/^DJI\s+/, '');
  // the name people gave this drone (names.js), else its model: wherever a drone shows, its name comes first
  const named = d => d.demo || d.day === 'demo' ? '' : RIDnames.of(d.serial);
  const nameOf = d => named(d) || modelOf(d);
  const shortName = d => { const n = named(d); return !n ? shortModel(d) : n.length > 18 ? n.slice(0, 17).trim() + '…' : n; };   // for the map's tags
  const heard = d => S.t - d.lastSeen < (d.liveS || LIVE_S);   // a drone from the cloud comes in bursts (cloud.js)
  const landedAt = d => RIDlanding.landedAt(d, !heard(d));     // when it came down after a flight, or null (landing.js)
  const isLive = d => heard(d) && landedAt(d) == null;         // a landed drone that is still switched on is not live
  const since = d => { const l = landedAt(d); return l != null ? l : d.lastSeen; };
  // 5 min after it landed or was last heard, a drone leaves the map and the list. The one whose page is open stays: someone may be driving to its pilot
  const gone = d => !d.replay && S.t - since(d) > SHOW_S && !(S.kind === 'drone' && S.sel === d.id);
  const pillOf = d => d.demo ? ['demo', 'DEMO'] : isLive(d) ? ['live', 'LIVE'] : ['lost', landedAt(d) != null ? 'LANDED' : 'LOST'];
  // Each drone keeps one color for the session, shared by its icon, pilot, connecting line and path.
  // Order (Jason): green, blue, red, orange, yellow, then purple and the rest.
  // drone colours in the order drones show up. First is aqua (2026-11-11: lime blended into green fields; Jason: "a different color");
  // blue and magenta come late because the airspace lines use them
  const PAL = ['#22d3ee', '#facc15', '#f97316', '#9fc928', '#ef4444', '#a855f7', '#14b8a6', '#ec4899', '#3b82f6', '#84cc16'];
  const CMAP = {};
  let cNext = 0;
  // every flight of one drone on the map at once (allSet and on, by "Past flights"): the newest flights have a colour each and full strength
  const ALL = { on: false, pick: '', busy: false, err: '', moved: false, box: '', turn: 0, flown: [] };
  const ALL_COL = ['#22d3ee', '#f97316', '#ec4899', '#a3e635', '#facc15', '#c084fc', '#ef4444', '#3b82f6', '#d6a06c'];
  function assignColors(drones) {
    for (const d of [...drones].sort((a, b) => a.firstSeen - b.firstSeen)) if (CMAP[d.id] == null) CMAP[d.id] = cNext++ % PAL.length;
  }
  const ci = d => CMAP[d.id] == null ? 0 : CMAP[d.id];
  const dcol = d => PAL[ci(d)];
  function lighten(hex, f) {   // mix toward white
    const n = parseInt(hex.slice(1), 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255, m = v => Math.round(v + (255 - v) * f);
    return `rgb(${m(r)},${m(g)},${m(b)})`;
  }
  function shade2hex(hex, f) {   // darken, returned as #rrggbb
    const n = parseInt(hex.slice(1), 16), c = v => Math.round(v * f).toString(16).padStart(2, '0');
    return '#' + c(n >> 16) + c((n >> 8) & 255) + c(n & 255);
  }
  function shade(hex, f) {   // f < 1 darkens toward black
    const n = parseInt(hex.slice(1), 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255;
    return `rgb(${Math.round(r * f)},${Math.round(g * f)},${Math.round(b * f)})`;
  }
  const hdgOf = d => d.heading != null ? d.heading : d.lastHeading;
  const hasPos = d => d.lat != null && d.lon != null;
  const hasPilot = d => d.pilotLat != null && d.pilotLon != null;
  function sigBars(rssi) {
    const n = rssi == null ? 0 : rssi > -70 ? 4 : rssi > -80 ? 3 : rssi > -88 ? 2 : rssi > -96 ? 1 : 0;
    return `<span class="bars b${n}"><i></i><i></i><i></i><i></i></span>`;
  }
  const me = () => (S.st && S.st.me) || null;
  function setF(root, f, html) { const el = root.querySelector(`[data-f="${f}"]`); if (el && el.innerHTML !== html) el.innerHTML = html; return el; }
  function haptic() { try { A && A.haptic(); } catch (e) { } }

  const ICON = {
    search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.7"/><path d="M15.5 15.5 20.7 20.7"/></svg>',
    out: '<svg class="out" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 17 17 7M9 7h8v8"/></svg>',
    bellOff: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8.7 4.200A6 6 0 0 1 18 9c0 3.200.7 5.200 1.500 6.500M6.300 7.500C6.100 8 6 8.500 6 9c0 5-1.800 6.700-2.500 8H17M10 20.500a2.300 2.300 0 0 0 4 0M3.500 3.500l17 17"/></svg>',
    person: '<svg viewBox="0 0 24 24" fill="#fff"><circle cx="12" cy="7.3" r="3.7"/><path d="M4.3 20.6c.7-4.3 3.7-6.8 7.7-6.8s7 2.5 7.7 6.8z"/></svg>',
    // map pilot: a standing person holding a controller, in the drone's colour (Jason: "just a human icon, not a big round blob")
    pilotFig: '<svg viewBox="0 0 30 44" aria-hidden="true">' +
      '<path d="M10.2 25.5 11 39.6h3.3l.7-10.4.7 10.4h3.3l.8-14.1z" fill="color-mix(in srgb, currentColor 55%, #111)"/>' +
      '<path d="M9.4 13.6c1.6-1.3 3.6-1.9 5.6-1.9s4 .6 5.6 1.9l.9 12.3c-2.1.8-4.3 1.2-6.5 1.2s-4.4-.4-6.5-1.2z" fill="currentColor"/>' +
      '<path d="M10 14.6 8.2 20.6l3.3 1.3M20 14.6l1.8 6-3.3 1.3" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>' +
      '<path d="M11.4 19.4 10.6 16.2M18.6 19.4l.8-3.2" stroke="#e5e7eb" stroke-width="1" stroke-linecap="round"/>' +
      '<rect x="10.4" y="19.2" width="9.2" height="4.4" rx="1.3" fill="#1f2937" stroke="#f1f5f9" stroke-width=".9"/>' +
      '<circle cx="15" cy="6.4" r="4.4" fill="currentColor"/><path d="M11 5.6c.6-2.4 2.2-3.6 4-3.6s3.4 1.2 4 3.6" fill="none" stroke="rgba(255,255,255,.45)" stroke-width="1"/></svg>',
    back: '<svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    arrow: '<svg viewBox="0 0 24 24"><path d="M12 2.3l6.8 18-6.8-3.8-6.8 3.8z" fill="#60a5fa"/></svg>',
    hdg: '<svg viewBox="0 0 24 24"><path d="M12 3l6 16-6-3.4L6 19z" fill="#ffb37a"/></svg>',
    nav: '<svg viewBox="0 0 24 24"><path d="M3.5 11.2 20.5 3.5l-7.7 17-2.1-7.2z" fill="currentColor"/></svg>',
    pin: '<svg viewBox="0 0 24 24"><path d="M12 21.5s-6.5-6.2-6.5-11.4a6.5 6.5 0 0 1 13 0c0 5.2-6.5 11.4-6.5 11.4Z" fill="none" stroke="currentColor" stroke-width="1.9"/><circle cx="12" cy="10" r="2.4" fill="currentColor"/></svg>',
    follow: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="7" fill="none" stroke="currentColor" stroke-width="1.9"/><circle cx="12" cy="12" r="2.6" fill="currentColor"/><path d="M12 1.8v3.4M12 18.8v3.4M1.8 12h3.4M18.8 12h3.4" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/></svg>',
    sky: '<svg viewBox="0 0 24 24"><path d="M4 8V5.5A1.5 1.5 0 0 1 5.5 4H8M16 4h2.5A1.5 1.5 0 0 1 20 5.5V8M20 16v2.5a1.5 1.5 0 0 1-1.5 1.5H16M8 20H5.5A1.5 1.5 0 0 1 4 18.5V16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><circle cx="12" cy="12" r="4.2" fill="none" stroke="currentColor" stroke-width="1.8"/><circle cx="12" cy="12" r="1.4" fill="currentColor"/></svg>',
    cube: '<svg viewBox="0 0 24 24"><path d="M12 2.8 20 7.2v9.6L12 21.2 4 16.8V7.2Z M4 7.2l8 4.4 8-4.4 M12 11.6v9.6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>',
    fit: '<svg viewBox="0 0 24 24"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    hist: '<svg viewBox="0 0 24 24"><path d="M4.6 12.4A7.5 7.5 0 1 0 6.8 6.6" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/><path d="M5.6 3.6v3.8h3.8" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/><path d="M12 8v4.4l2.9 1.8" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    play: '<svg viewBox="0 0 24 24"><path d="M8 5.2v13.6L19 12z" fill="currentColor"/></svg>',
    pdf: '<svg viewBox="0 0 24 24"><path d="M12 14.5V3.6M7.8 7.4 12 3.2l4.2 4.2M6 11v8a1.5 1.5 0 0 0 1.5 1.5h9A1.5 1.5 0 0 0 18 19v-8" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    check: '<svg viewBox="0 0 24 24"><path d="M6 12.6l4 4 8-9" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    pen: '<svg viewBox="0 0 24 24"><path d="M4.5 19.5l.9-3.9L16.2 4.8a1.9 1.9 0 0 1 2.7 0l.3.3a1.9 1.9 0 0 1 0 2.7L8.4 18.6z" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"/></svg>',
    pause: '<svg viewBox="0 0 24 24"><path d="M6.8 5h3.7v14H6.8zM13.5 5h3.7v14h-3.7z" fill="currentColor"/></svg>',
  };

  // ------------------------------------------------------------------ detailed drone icon (top view, nose up)
  // Gradients live in index.html (#g-*). Props spin while the drone is live; front lights red, rear green.
  const MOT = [[44, 44, 'r'], [156, 44, 'l'], [44, 156, 'l'], [156, 156, 'r']];
  function droneSvg() {
    let s = '<svg class="dsvg" viewBox="0 0 200 200" aria-hidden="true">';
    for (const [x, y] of MOT) {   // carbon arms with a lit edge
      const bx = x < 100 ? 84 : 116, by = y < 100 ? 82 : 118;
      s += `<path d="M${bx} ${by}L${x} ${y}" stroke="url(#g-arm)" stroke-width="12.5" stroke-linecap="round"/>` +
           `<path d="M${bx} ${by}L${x} ${y}" stroke="#a7b0bb" stroke-width="1.3" stroke-linecap="round" opacity=".5" transform="translate(-2.2 -2.2)"/>`;
    }
    for (const [x, y] of MOT) {   // motor bells
      s += `<circle cx="${x}" cy="${y}" r="15.5" fill="url(#g-shell)"/><circle cx="${x}" cy="${y}" r="11.5" fill="url(#g-motor)"/>` +
           `<circle cx="${x}" cy="${y}" r="7" fill="none" stroke="#2b3139" stroke-width="1.2" opacity=".7"/>`;
    }
    // gimbal camera out front, then the airframe over it
    s += '<rect x="85" y="29" width="30" height="25" rx="9" fill="url(#g-shell)"/><rect x="88.5" y="32.5" width="23" height="18" rx="7" fill="#232931"/>' +
         '<circle cx="100" cy="41.5" r="7.6" fill="url(#g-lens)"/><circle cx="97.3" cy="38.8" r="2.1" fill="#fff" opacity=".85"/>' +
         '<path d="M100 50C117 50 127 61 129 76L131 124C131 141 118 152 100 152C82 152 69 141 69 124L71 76C73 61 83 50 100 50Z" fill="url(#g-shell)"/>' +
         '<path d="M100 57C113 57 121 66 122.5 78L124 120C124 134 114 144 100 144C86 144 76 134 76 120L77.5 78C79 66 87 57 100 57Z" fill="url(#g-body)"/>' +
         '<path d="M86 71Q100 63.5 114 71" stroke="var(--acc)" stroke-width="3.4" fill="none" stroke-linecap="round"/>' +
         '<g fill="#5d6671" opacity=".75"><rect x="83" y="79" width="3.2" height="13" rx="1.6"/><rect x="113.8" y="79" width="3.2" height="13" rx="1.6"/></g>' +
         '<path d="M79.5 97H120.5M81.5 125H118.5" stroke="#76808c" stroke-width="1.3" opacity=".7"/>' +
         '<rect x="87.5" y="103" width="25" height="15" rx="4.5" fill="#1f242b" opacity=".9"/><rect x="91" y="106.5" width="18" height="2.4" rx="1.2" fill="var(--acc)"/>' +
         '<rect x="91" y="111" width="11" height="2" rx="1" fill="#6b7480"/>' +
         '<circle cx="100" cy="134" r="6.4" fill="#262b33"/><circle cx="100" cy="134" r="3.6" fill="#5b646f"/><circle cx="98.8" cy="132.8" r="1.2" fill="#c5ccd4"/>';
    for (const [x, y, dir] of MOT) {   // two-blade props with a blur disc
      s += `<g class="prop ${dir}" style="transform-origin:${x}px ${y}px"><circle cx="${x}" cy="${y}" r="37" fill="url(#g-disc)"/>` +
           `<path class="blade" d="M${x - 35} ${y}C${x - 20} ${y - 6} ${x - 6} ${y - 4.5} ${x} ${y}C${x + 6} ${y + 4.5} ${x + 20} ${y + 6} ${x + 35} ${y}` +
           `C${x + 20} ${y + 2} ${x + 6} ${y + 1.2} ${x} ${y}C${x - 6} ${y - 1.2} ${x - 20} ${y - 2} ${x - 35} ${y}Z" fill="#e3e8ee"/></g>` +
           `<circle cx="${x}" cy="${y}" r="4.2" fill="#1a1e24"/><circle cx="${x - 1}" cy="${y - 1}" r="1.4" fill="#9aa3ad"/>`;
    }
    for (const [x, y] of MOT) {   // navigation lights at the arm tips
      const lx = x < 100 ? x - 16 : x + 16, ly = y < 100 ? y - 16 : y + 16, red = y < 100;
      s += `<circle class="led" cx="${lx}" cy="${ly}" r="9.5" fill="url(#g-${red ? 'red' : 'green'})"/>` +
           `<circle cx="${lx}" cy="${ly}" r="2.4" fill="${red ? '#ffc2c2' : '#c4ffda'}"/>`;
    }
    return s + '</svg>';
  }
  const DRONE_SVG = droneSvg();

  // ---------- spray and cargo drones, recognisable at a glance (Jason 2026-11-11: "use more realistic drone icons ... so that you
  // could look at it and tell, oh, that's a T50, or oh, that's a T70, or oh, that's a T100"). From DJI's spec pages: three
  // outlines (six arms; four single rotors; four arms with stacked twin rotors), scaled by the real size, with the model number on
  // a plate, since within a family the real top views are too alike to tell apart (T40 vs T50 differ only in sensors).
  //   n arms, coax = stacked rotor pairs, k = rotor radius / arm length, s = size (T70P, 3.5 m, = 1)
  const AG = {
    T10: { n: 4, coax: false, k: 0.57, s: 0.56 }, T16: { n: 6, coax: false, k: 0.45, s: 0.71 }, T20: { n: 6, coax: false, k: 0.45, s: 0.71 },
    T30: { n: 6, coax: false, k: 0.45, s: 0.81 }, T20P: { n: 4, coax: false, k: 0.63, s: 0.89 }, T40: { n: 4, coax: true, k: 0.62, s: 0.89 },
    T25: { n: 4, coax: false, k: 0.66, s: 0.76 }, T25P: { n: 4, coax: false, k: 0.66, s: 0.77 }, T50: { n: 4, coax: true, k: 0.62, s: 0.88 },
    T70P: { n: 4, coax: false, k: 0.645, s: 1 }, T100: { n: 4, coax: true, k: 0.675, s: 0.92, lidar: true },
    FC30: { n: 4, coax: true, k: 0.62, s: 0.88, cargo: true }, FC100: { n: 4, coax: true, k: 0.675, s: 0.92, cargo: true },
  };
  function agSvg(plate, sp) {
    const c = 100, F = 196 * (0.78 + 0.22 * sp.s);
    const angs = sp.n === 6 ? [30, 90, 150, 210, 270, 330] : [45, 135, 225, 315];
    const L = F / 2 / ((sp.n === 6 ? 1 : 0.7071) + sp.k), R = sp.k * L;
    const M = angs.map(a => [c + L * Math.sin(rad(a)), c - L * Math.cos(rad(a)), a]);
    const bw = L * (sp.n === 6 ? 0.66 : 0.6), bl = L * (sp.n === 6 ? 0.92 : 1.02), f1 = v => v.toFixed(1);
    const blade = (x, y, r, rot) => `<path class="blade" transform="rotate(${rot} ${f1(x)} ${f1(y)})" d="M${f1(x - r)} ${f1(y)}C${f1(x - r * .57)} ${f1(y - 6)} ${f1(x - 6)} ${f1(y - 4.5)} ${f1(x)} ${f1(y)}` +
      `C${f1(x + 6)} ${f1(y + 4.5)} ${f1(x + r * .57)} ${f1(y + 6)} ${f1(x + r)} ${f1(y)}C${f1(x + r * .57)} ${f1(y + 2)} ${f1(x + 6)} ${f1(y + 1.2)} ${f1(x)} ${f1(y)}` +
      `C${f1(x - 6)} ${f1(y - 1.2)} ${f1(x - r * .57)} ${f1(y - 2)} ${f1(x - r)} ${f1(y)}Z" fill="${rot ? '#aab3bf' : '#e3e8ee'}"/>`;
    let s = '<svg class="dsvg ag" viewBox="0 0 200 200" aria-hidden="true">';
    for (const [x, y] of M) s += `<path d="M${c} ${c}L${f1(x)} ${f1(y)}" stroke="url(#g-arm)" stroke-width="${sp.n === 6 ? 9 : 11}" stroke-linecap="round"/>`;
    // airframe: dark chassis, white spray tank (or a cargo bay) in front, battery behind, radar at both ends
    s += `<rect x="${f1(c - bw / 2)}" y="${f1(c - bl / 2)}" width="${f1(bw)}" height="${f1(bl)}" rx="${f1(bw * .3)}" fill="url(#g-shell)"/>`;
    s += sp.cargo ? `<rect x="${f1(c - bw * .38)}" y="${f1(c - bl * .38)}" width="${f1(bw * .76)}" height="${f1(bl * .5)}" rx="4" fill="#3a3326" stroke="#e0a83a" stroke-width="2"/>`
      : `<rect x="${f1(c - bw * .37)}" y="${f1(c - bl * .38)}" width="${f1(bw * .74)}" height="${f1(bl * .52)}" rx="${f1(bw * .2)}" fill="url(#g-body)"/>`;
    s += `<rect x="${f1(c - bw * .34)}" y="${f1(c + bl * .2)}" width="${f1(bw * .68)}" height="${f1(bl * .2)}" rx="3" fill="#1b2027"/><rect x="${f1(c - bw * .24)}" y="${f1(c + bl * .27)}" width="${f1(bw * .48)}" height="2.6" rx="1.3" fill="var(--acc)"/>`;
    s += `<rect x="${f1(c - bw * .24)}" y="${f1(c - bl / 2 - 5)}" width="${f1(bw * .48)}" height="9" rx="4" fill="#262c35"/><rect x="${f1(c - bw * .2)}" y="${f1(c + bl / 2 - 4)}" width="${f1(bw * .4)}" height="8" rx="4" fill="#262c35"/>`;
    if (sp.lidar) s += `<circle cx="${c}" cy="${f1(c - bl / 2 - 1)}" r="5.2" fill="url(#g-lens)"/>`;
    for (const [x, y] of M) s += `<circle cx="${f1(x)}" cy="${f1(y)}" r="${sp.coax ? 11 : 9}" fill="url(#g-shell)"/><circle cx="${f1(x)}" cy="${f1(y)}" r="${sp.coax ? 7.5 : 6.5}" fill="url(#g-motor)"/>` +
      (sp.coax ? `<circle cx="${f1(x)}" cy="${f1(y)}" r="${f1(R * .5)}" fill="none" stroke="#c9d1db" stroke-width="1.6" opacity=".55"/>` : '');
    M.forEach(([x, y, a], i) => {   // rotor discs and blades; stacked pairs show a second, darker blade set turning the other way
      const cw = i % 2 === 0;
      if (sp.coax) s += `<g class="prop ${cw ? 'l' : 'r'}" style="transform-origin:${f1(x)}px ${f1(y)}px">${blade(x, y, R * .96, 90)}</g>`;
      s += `<g class="prop ${cw ? 'r' : 'l'}" style="transform-origin:${f1(x)}px ${f1(y)}px"><circle cx="${f1(x)}" cy="${f1(y)}" r="${f1(R)}" fill="url(#g-disc)"/>${blade(x, y, R, 0)}</g>` +
        `<circle cx="${f1(x)}" cy="${f1(y)}" r="3.6" fill="#1a1e24"/>`;
    });
    M.forEach(([x, y]) => {   // nav lights: red at the front, green at the back
      const red = y < c, lx = x + (x < c ? -1 : 1) * R * .3, ly = y + (red ? -1 : 1) * R * .3;
      s += `<circle class="led" cx="${f1(lx)}" cy="${f1(ly)}" r="8" fill="url(#g-${red ? 'red' : 'green'})"/>`;
    });
    s += RIDpics.plate(plate);
    return s + '</svg>';
  }
  /** Icon family from the model name: 'ag:T50/T25' (DJI declares some serial ranges for two models), 'ag:FC30', or 'cam'. */
  function famOf(d) {
    const m = modelOf(d);
    let g = /Agras\s+(T\d+P?)(?:\s+or\s+Agras\s+(T\d+P?))?/i.exec(m);
    if (g) return 'ag:' + g[1].toUpperCase() + (g[2] ? '/' + g[2].toUpperCase() : '');
    g = /FlyCart\s*(\d+)/i.exec(m);
    return g ? 'ag:FC' + g[1] : 'cam';
  }
  /** The picture for a drone: its own drawing if there is one for its model (drone-pictures.js), 'pic:t25|T25P', else its family's. */
  function iconOf(d) {
    const key = RIDpics.keyOf(modelOf(d)), fam = famOf(d);
    return key ? 'pic:' + key + (fam.startsWith('ag:') ? '|' + fam.slice(3) : '') : fam;
  }
  const isBig = icon => /^(ag:|pic:.*\||pic:(hylio|xag)$)/.test(icon);   // spray and cargo drones
  const ICONS = new Map();
  function iconSvg(fam) {
    let s = ICONS.get(fam);
    if (!s) {
      if (fam.startsWith('pic:')) s = RIDpics.html(...fam.slice(4).split('|'));
      else if (fam.startsWith('ag:')) {
        const nm = fam.slice(3).split('/');
        s = agSvg(nm.length > 1 ? nm[0] + '/' + nm[1].replace(/^T/, '') : nm[0], AG[nm[0]] || AG.T50);
      } else s = DRONE_SVG;
      ICONS.set(fam, s);
    }
    return s;
  }
  function setIcon(el, d, cls) {   // put the right drone picture in el, only when the model changes
    const icon = iconOf(d);
    if (el.dataset.fam === icon) return;
    el.dataset.fam = icon; el.innerHTML = iconSvg(icon);
    if (cls) cls.classList.toggle('ag', isBig(icon));
  }
  document.addEventListener('error', e => {   // a drawing that can't be loaded: the family's picture instead
    const pic = e.target.closest && e.target.closest('.dpic');
    if (!pic) return;
    RIDpics.drop(pic.dataset.pic);
    pic.outerHTML = iconSvg(pic.dataset.num ? 'ag:' + pic.dataset.num : 'cam');
  }, true);
  window.RIDicons = { iconSvg, famOf, iconOf };   // for checking the icons in a browser
  document.querySelector('.banner-icon').innerHTML = DRONE_SVG;

  // ------------------------------------------------------------------ map
  const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services/';
  const mapUrl = window.mapUrl || (u => u);   // iPhone: the files a saved area can hold are asked for through the app (ios-app/Web/shim.js)
  const IMG = {
    latest: ESRI + 'World_Imagery/MapServer/tile/{z}/{y}/{x}',
    ohio: 'https://maps.ohio.gov/image/rest/services/osip_3_cache/MapServer/tile/{z}/{y}/{x}',   // OSIP III leaf-off, 3-6 in
    usgs: mapUrl('https://basemap.nationalmap.gov/arcgis/rest/services/USGSTopo/MapServer/tile/{z}/{y}/{x}'),   // USGS topo, public domain
    wbCfg: 'https://s3-us-west-2.amazonaws.com/config.maptiles.arcgis.com/waybackconfig.json',
    wbMap: 'https://wayback.maptiles.arcgis.com/arcgis/rest/services/World_Imagery/MapServer/tilemap/',
  };
  const OHIO = [-84.83, 38.40, -80.51, 41.98];
  const store = {
    get(k) { try { return JSON.parse(localStorage.getItem('rid.' + k)); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem('rid.' + k, JSON.stringify(v)); } catch (e) { } },
  };
  S.base = store.get('base') || 'latest'; if (S.base === 'google') S.base = 'latest';
  try { localStorage.removeItem('rid.gkey'); localStorage.removeItem('rid.gsession'); } catch (e) { }   // a key someone once pasted here
  S.hist = store.get('hist');
  S.histList = [];
  // Google's satellite map under this one (google.js), when the app carries a key for it; else the photos below
  const GM = window.RIDgoogle({ key: (A && typeof A.mapsKey === 'function' && A.mapsKey()) || '', log, changed: () => { setTimeout(() => setSheet(S.sheet)); if (!S.mapReady) return; applyBase(); apply3d(); if (S.st) renderMap(); } });
  const under = { visibility: GM.on ? 'none' : 'visible' };
  const map = new maplibregl.Map({
    container: 'map',
    style: {
      version: 8,
      sources: {
        sat: { type: 'raster', tiles: [IMG.latest], tileSize: 256, maxzoom: 19,
          attribution: 'Imagery © Esri, Maxar, Earthstar Geographics' },
        osip: { type: 'raster', tiles: [IMG.ohio], tileSize: 256, minzoom: 7, maxzoom: 21, bounds: OHIO,
          attribution: 'Ohio leaf-off imagery: OGRIP OSIP III' },
        roads: { type: 'raster', tiles: [ESRI + 'Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}'], tileSize: 256, maxzoom: 19 },
        places: { type: 'raster', tiles: [ESRI + 'Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}'], tileSize: 256, maxzoom: 19 },
        dem: { type: 'raster-dem', tiles: [mapUrl('https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png')], tileSize: 256, maxzoom: 15,
          encoding: 'terrarium', attribution: 'Terrain: Mapzen, AWS Open Data' },
        // USGS topo map for the 3D "Topo map" look (public domain, US only, sharp to zoom 16)
        usgs: { type: 'raster', tiles: [IMG.usgs], tileSize: 256, maxzoom: 16, attribution: 'Topo: USGS The National Map' },
      },
      glyphs: mapUrl('https://fonts.openmaptiles.org/{fontstack}/{range}.pbf'),
      layers: [
        { id: 'bg', type: 'background', layout: { ...under }, paint: { 'background-color': '#0a0d12' } },
        { id: 'sat', type: 'raster', source: 'sat', layout: { ...under }, paint: { 'raster-fade-duration': 150 } },
        { id: 'osip', type: 'raster', source: 'osip', layout: { visibility: 'none' }, paint: { 'raster-fade-duration': 150 } },
        { id: 'usgs', type: 'raster', source: 'usgs', layout: { visibility: 'none' }, paint: { 'raster-fade-duration': 150 } },   // 3D topo look (applyLook)
        { id: 'roads', type: 'raster', source: 'roads', layout: { ...under }, paint: { 'raster-opacity': 0.85 } },
        { id: 'places', type: 'raster', source: 'places', layout: { ...under } },
      ],
    },
    center: [-81.12, 40.44], zoom: 11,   // the demo flight's area, until the user's own location comes in
    maxZoom: 21, maxPitch: 80, attributionControl: false, fadeDuration: 120,
  });
  map.addControl(new maplibregl.AttributionControl({ compact: true }), 'top-right');
  // Safety net: if MapLibre throws inside an animation frame, its task queue stays marked "running" and every later frame fails,
  // so the map freezes. Unstick it, end the broken glide, and keep going.
  (() => {
    const q = map._renderTaskQueue; if (!q || typeof q.run !== 'function') return;
    const run = q.run.bind(q); let told = 0;
    q.run = function (t) {
      try { return run(t); } catch (e) {
        this._currentlyRunning = false;
        setTimeout(() => { try { map.stop(); map.triggerRepaint(); } catch (x) { } }, 0);
        if (Date.now() - told > 60000) { told = Date.now(); log('JS', 'map frame error (recovered): ' + (e && e.message)); }
      }
    };
  })();
  function placeAttrib() { const c = $('#controls'), el = document.querySelector('.maplibregl-ctrl-top-right'); if (c && el) el.style.top = (c.getBoundingClientRect().bottom + 6) + 'px'; }
  window.addEventListener('resize', placeAttrib); setTimeout(placeAttrib, 0);
  // The map takes its size when it is made. The iPhone can start the page before it has a size; MapLibre then draws 400 x 300
  // and skips the first size it is told, so everything outside that corner stayed black. Match the map to its box ourselves.
  const mapBox = map.getContainer();
  const fitMap = () => {
    const c = map.getCanvas(), w = mapBox.clientWidth, h = mapBox.clientHeight;
    if (w && h && (c.clientWidth !== w || c.clientHeight !== h)) map.resize();
  };
  new ResizeObserver(fitMap).observe(mapBox);
  window.RIDmap = map;   // for debugging over USB (chrome://inspect)
  window.RIDgm = GM;
  GM.attach(map);
  // property lines and owner names (parcels.js); toast is a function declaration further down
  const PARCELS = window.RIDparcels({ map, store, esc, log, toast, haptic });
  RIDreports.set({ toast, log });
  window.RIDland = PARCELS;   // cloud.js gives it the way to our cloud
  const EMPTY = { type: 'FeatureCollection', features: [] };
  const fc = features => ({ type: 'FeatureCollection', features });

  map.on('load', () => {
    // Terrain is switched on only in 3D view (apply3d). In 2D it made the drone and pilot icons
    // jump around while zooming, as coarser or finer elevation tiles loaded under them.
    const src = (id, extra) => map.addSource(id, Object.assign({ type: 'geojson', data: EMPTY }, extra || {}));
    ['sua', 'nofly', 'stadium', 'laanc', 'topilot', 'reach', 'meacc', 'airtrails', 'trailold', 'links', 'shadow', 'stalk', 'trail3d', 'drone3d', 'airspace', 'airports', 'allfl', 'rpghost'].forEach(id => src(id));
    src('trail', { lineMetrics: true });
    PARCELS.layers();   // property lines and owner names (parcels.js), under everything else
    RIDareas.layers();
    addAviationLayers();
    map.addLayer({ id: 'reach', type: 'line', source: 'reach', paint: { 'line-color': '#4ade80', 'line-width': 1.6, 'line-opacity': ['case', ['get', 'on'], 0.85, 0.4] } });   // how far a drone detector hears
    map.addLayer({ id: 'meacc', type: 'fill', source: 'meacc', paint: { 'fill-color': '#3b82f6', 'fill-opacity': 0.13 } });
    // straight dashed line from you to the pilot (as the crow flies, not a road route), in that drone's colour on a dark casing
    map.addLayer({ id: 'topilot-case', type: 'line', source: 'topilot', layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#05080c', 'line-opacity': 0.55, 'line-width': ['interpolate', ['linear'], ['zoom'], 8, 4, 16, 6] } });
    map.addLayer({ id: 'topilot', type: 'line', source: 'topilot', layout: { 'line-join': 'round' },
      paint: { 'line-color': ['get', 'color'], 'line-width': ['interpolate', ['linear'], ['zoom'], 8, 2.2, 16, 3.2], 'line-dasharray': [2, 1.6] } });
    map.addLayer({ id: 'airtrails', type: 'line', source: 'airtrails', paint: { 'line-color': ['get', 'color'], 'line-width': 2, 'line-opacity': 0.6, 'line-dasharray': [1.5, 1.5] } });
    // Flight paths: one opaque line per drone on a dark casing, so crossings never stack into blotches.
    const lineLayout = { 'line-cap': 'round', 'line-join': 'round' };
    // paths of drones that are no longer heard: the drone's colour, dimmed and a bit thinner, on the same dark edge, no glow
    // (they were a thin light grey that disappeared on the satellite map)
    map.addLayer({ id: 'trailold-case', type: 'line', source: 'trailold', layout: lineLayout,
      paint: { 'line-color': '#05080c', 'line-opacity': 0.5, 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 3, 14, 3.8, 17, 4.8] } });
    map.addLayer({ id: 'trailold', type: 'line', source: 'trailold', layout: lineLayout,
      paint: { 'line-color': ['get', 'dim'], 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 1.5, 14, 2, 17, 2.8] } });
    // Live flight path, a glass tube (Jason 2026-11-11, flying: "needs to be bold ... a different color ... a little play on the
    // liquid glass"): a soft glow in the drone's colour, a dark edge so it stands out on fields, roads and trees, a thick opaque core
    // that brightens toward the drone, and a thin white highlight along it. The core stays opaque so crossings never stack into blotches.
    const TW = (a, b, c) => ['interpolate', ['linear'], ['zoom'], 10, a, 14, b, 17, c];
    // all flights of one drone (allDraw): c colour, o strength, w width, z order; a dot where each starts, a ring where it ends
    const ALLW = (a, b, c) => ['interpolate', ['linear'], ['zoom'], 10, ['*', a, ['get', 'w']], 14, ['*', b, ['get', 'w']], 17, ['*', c, ['get', 'w']]];
    const isLine = ['==', ['get', 'k'], 'line'], isEnd = ['==', ['get', 'k'], 'end'], allLay = { ...lineLayout, 'line-sort-key': ['get', 'z'] };
    map.addLayer({ id: 'allfl-case', type: 'line', source: 'allfl', filter: isLine, layout: allLay,
      paint: { 'line-color': '#05080c', 'line-opacity': ['*', 0.6, ['get', 'o']], 'line-width': ALLW(3.6, 4.8, 6) } });
    map.addLayer({ id: 'allfl-line', type: 'line', source: 'allfl', filter: isLine, layout: allLay,
      paint: { 'line-color': ['get', 'c'], 'line-opacity': ['get', 'o'], 'line-width': ALLW(2, 2.8, 3.6) } });
    map.addLayer({ id: 'allfl-dot', type: 'circle', source: 'allfl', filter: ['!', isLine], layout: { 'circle-sort-key': ['get', 'z'] },
      paint: { 'circle-radius': ['*', 5, ['get', 'w']], 'circle-color': ['case', isEnd, '#05080c', ['get', 'c']], 'circle-opacity': ['get', 'o'],
        'circle-stroke-width': ['case', isEnd, 2.4, 1.4], 'circle-stroke-color': ['case', isEnd, ['get', 'c'], '#05080c'], 'circle-stroke-opacity': ['get', 'o'] } });
    // flight replay: the whole flight, faint and dashed, under the part already flown
    map.addLayer({ id: 'rpghost', type: 'line', source: 'rpghost', layout: lineLayout,
      paint: { 'line-color': '#ffffff', 'line-opacity': 0.5, 'line-width': TW(1.2, 1.6, 2.2), 'line-dasharray': [1.6, 2.2] } });
    map.addLayer({ id: 'trail-glow', type: 'line', source: 'trail', layout: lineLayout,
      paint: { 'line-color': ['get', 'glow'], 'line-opacity': 0.32, 'line-blur': TW(3, 4, 5.5), 'line-width': TW(6, 8, 11) } });
    map.addLayer({ id: 'trail-case', type: 'line', source: 'trail', layout: lineLayout,
      paint: { 'line-color': '#05080c', 'line-opacity': 0.6, 'line-width': TW(3.8, 4.8, 6.2) } });
    // one core layer per drone colour (a gradient can't vary per feature): deeper at the old end, bright at the drone
    PAL.forEach((c, i) => map.addLayer({ id: 'trail-' + i, type: 'line', source: 'trail', filter: ['==', ['get', 'ci'], i], layout: lineLayout,
      paint: {
        'line-width': TW(2, 2.8, 3.8),
        'line-gradient': ['interpolate', ['linear'], ['line-progress'], 0, shade(c, 0.6), 0.65, c, 1, lighten(c, 0.25)],
      } }));
    map.addLayer({ id: 'trail-hi', type: 'line', source: 'trail', layout: lineLayout,
      paint: { 'line-width': TW(0.6, 0.8, 1.1), 'line-offset': TW(-0.3, -0.5, -0.7), 'line-blur': 0.25,
        'line-gradient': ['interpolate', ['linear'], ['line-progress'], 0, 'rgba(255,255,255,0)', 0.45, 'rgba(255,255,255,.3)', 1, 'rgba(255,255,255,.85)'] } });
    map.addLayer({ id: 'links', type: 'line', source: 'links', paint: { 'line-color': ['get', 'color'], 'line-width': 2.4, 'line-dasharray': [1.2, 1.4], 'line-opacity': 0.95 } });
    map.addLayer({ id: 'shadow', type: 'fill', source: 'shadow', paint: { 'fill-color': '#000', 'fill-opacity': 0.38 } });
    for (const id of ['stalk', 'trail3d', 'drone3d']) {
      map.addLayer({ id, type: 'fill-extrusion', source: id, paint: {
        'fill-extrusion-color': ['get', 'color'], 'fill-extrusion-height': ['get', 'top'], 'fill-extrusion-base': ['get', 'base'],
        'fill-extrusion-opacity': id === 'stalk' ? 0.45 : 0.95, 'fill-extrusion-vertical-gradient': false,
      } });
    }
    try { map.addLayer(PATHS3D); map.addLayer(PATH3D); } catch (e) { log('JS', 'path3d layer: ' + e); }
    map.on('sourcedata', e => { if (e.sourceId === 'dem' && e.tile) ALL.key3d = ''; });   // finer ground: the paths over it move with it
    try { map.addLayer(DRONES3D); } catch (e) { log('JS', 'drones3d layer: ' + e); }
    RIDareas.topLayers();
    S.mapReady = true;
    const attr = document.querySelector('.maplibregl-ctrl-attrib');
    if (attr) attr.classList.remove('maplibregl-compact-show');
    applyLabels();
    applyBase();
    apply3d();
    PARCELS.refresh();
    if (S.st) renderMap();
  });
  map.on('click', e => {
    if (RIDareas.tap(e) || allTap(e.point)) return;
    const lay = ids => ids.filter(id => map.getLayer(id) && map.getLayoutProperty(id, 'visibility') !== 'none');
    const ap = map.queryRenderedFeatures(e.point, { layers: lay(['ap-dot', 'hp-dot']) });
    if (ap.length) { S.apt = ap[0].properties; S.aptLL = ap[0].geometry.coordinates; select('apt', S.apt.code || S.apt.IDENT, false); return; }
    const lines = PARCELS.lines(e.lngLat).concat((S.settings.airspace !== false ? avLines(e.point) : []).slice(0, 5));
    if (lines.length) spotCard(e.lngLat, lines); else if (spotPop) { spotPop.remove(); spotPop = null; }
    if (ALL.on && S.kind === 'flights') { if (ALL.pick) { ALL.pick = ''; pastDirty(); } else setSheet('mini'); }   // the list stays
    else if (S.sel && !S.rp && !camLocked()) { RPF.back = RPF.up = null; deselect(); } else if (sheetOpen()) setSheet('peek');
  });
  // a one-finger drag takes over from Follow; two fingers (turn, tilt, pinch) keep following
  map.on('dragstart', e => {
    const t = e.originalEvent && e.originalEvent.touches;
    if (t && t.length > 1) return;
    if (S.follow) { S.follow = false; S.view = ''; renderSheet(); }
  });
  const cv = map.getCanvasContainer();
  cv.addEventListener('touchstart', () => { S.touching = true; }, { passive: true });
  cv.addEventListener('touchend', e => { if (!e.touches.length) S.touching = false; }, { passive: true });
  cv.addEventListener('touchcancel', () => { S.touching = false; }, { passive: true });
  map.on('rotate', rotateMarkers);
  map.on('pitch', rotateMarkers);
  // Switch 3D on/off only when a tilt has finished: changing terrain mid-animation cancelled the tilt
  // and left the map stuck nearly flat in "3D" (seen on the S24 screen recording).
  map.on('pitchend', () => { if (CAM.glide) return; const on = map.getPitch() > 15; if (on !== S.mode3d) { S.mode3d = on; apply3d(); if (S.st) renderMap(); setCam(on ? (camTarget() ? 'orbit' : 'free') : null, true); } });
  function go3d(opts) {   // terrain first, wait until its heights have loaded, then tilt (else the scene sits too high)
    const o = Object.assign({ pitch: 62, duration: 1200 }, opts), was = S.mode3d;
    if (!was) { S.mode3d = true; apply3d(); }
    setCam(camTarget() ? 'orbit' : 'free', true);
    const tilt = () => {
      CAM.easeUntil = 0;
      if (!S.mode3d) return;   // back to 2D meanwhile
      if (!camLocked()) return map.easeTo(o);
      CAM.zoom = o.zoom; CAM.glide = { ms: o.duration, to: { pitch: o.pitch, bearing: o.bearing } };
    };
    if (was || GM.on) return tilt();   // Google's ground is flat: nothing to wait for
    CAM.easeUntil = Infinity;
    let done = false;
    const go = () => { if (!done) { done = true; tilt(); } };
    map.once('idle', go);
    setTimeout(go, 1800);
  }
  // MapLibre 4.7.1 leaves its "elevation freeze" on after any camera move made without freezeElevation, and while it is
  // on it ignores ground-height tiles that arrive later. Tilting into 3D before they had loaded (the 1.8 s fallback above,
  // a slow phone or weak signal) left the camera at sea level, inside the hill: a blurry close-up of trees, no drone.
  // So when the camera's ground height is more than 30 m off the ground under the map's centre, and no animated move is
  // under way, lift the freeze: that frame MapLibre itself re-reads the ground (what it does after a drag). The 30 m
  // keeps the camera from bobbing over small bumps. _elevationFreeze is MapLibre's own field: recheck it if MapLibre is
  // updated. A camera locked on a drone is left alone: it is frozen on purpose, at the drone's height (camPut).
  function liftFreeze() {
    if (CAM.held || !S.mode3d || !map.terrain || !map._elevationFreeze || map.isEasing()) return;
    let off = 0;
    try { off = Math.abs(map.terrain.getElevationForLngLatZoom(map.getCenter(), map.transform.tileZoom) - map.transform.elevation); } catch (e) { return; }
    if (off > 30) { map._elevationFreeze = false; map.triggerRepaint(); }
  }
  // and each time a ground-height tile lands in 3D (the camera may be standing still, so camFrame isn't moving it)
  let demSync = 0;
  const syncGround = () => {
    demSync = 0;
    if (!S.mode3d || !map.getTerrain()) return;
    if (map.isMoving() || S.touching) { demSync = setTimeout(syncGround, 400); return; }   // after the move or gesture
    liftFreeze();
  };
  map.on('data', e => { if (e.sourceId === 'dem' && e.tile && S.mode3d && !demSync) demSync = setTimeout(syncGround, 60); });
  map.on('zoomend', () => { if (S.st && S.mode3d && !CAM.glide) render3d(); });
  // In 3D, lift each drone's tag up to the drone's real height so it sits on the floating model and path
  // (it used to stay on the ground underneath, making the path look like it ran beside the drone).
  function float3dMarkers() {
    const t = map.transform;
    for (const [id, m] of mk.drone) {
      const d = S.st && S.st.drones.find(x => x.id === id);
      if (!S.mode3d || !(map.terrain || GM.on) || !d || !hasPos(d) || typeof t.coordinatePoint !== 'function') {
        if (m.lifted) { m.marker.setOffset([0, 0]); m.lifted = false; }
        continue;
      }
      try {
        const ll = maplibregl.LngLat.convert([d.lon, d.lat]), mc = maplibregl.MercatorCoordinate.fromLngLat(ll);
        const ground = GM.on ? 0 : map.terrain.getElevationForLngLatZoom(ll, t.tileZoom) || 0, tg = GM.on ? 0 : takeoffGround(d);
        const top = Math.max(ground + 1, tg != null ? tg + Math.max(0, d.height || 0) : ground + Math.max(1, d.height || 0));   // height is above takeoff
        const p0 = t.coordinatePoint(mc, ground, t.pixelMatrix3D), p1 = t.coordinatePoint(mc, top, t.pixelMatrix3D);
        m.marker.setOffset([p1.x - p0.x, p1.y - p0.y]);
        m.lifted = true;
      } catch (e) { }
    }
  }
  map.on('render', float3dMarkers);
  /** Zoomed out, the icons shrink with the map: full size from zoom 12, half of it from zoom 5 (see-30). */
  const iconSize = () => Math.max(.5, Math.min(1, .5 + (map.getZoom() - 5) / 14));
  const sizeIcons = () => { const c = map.getContainer(); c.style.setProperty('--zs', iconSize().toFixed(3)); c.classList.toggle('far', map.getZoom() < 11.5); };   // far: no name tags
  map.on('zoom', sizeIcons); sizeIcons();

  /** Ground elevation above sea level (m) at a point, read straight from a terrain tile (z13, ~15 m pixels).
   *  Returns null until that tile has downloaded; the drone card refreshes every second. */
  const DEM = new Map();
  function groundAt(lat, lon) {
    const z = 13, n = 2 ** z;
    const xf = (lon + 180) / 360 * n, yf = (1 - Math.log(Math.tan(rad(lat)) + 1 / Math.cos(rad(lat))) / Math.PI) / 2 * n;
    const x = Math.floor(xf), y = Math.floor(yf), key = `${z}/${x}/${y}`, t = DEM.get(key);
    if (!t) {
      DEM.set(key, 'loading');
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        try {
          const c = document.createElement('canvas'); c.width = c.height = 256;
          const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0);
          DEM.set(key, g.getImageData(0, 0, 256, 256).data);
        } catch (e) { DEM.set(key, 'err'); }
      };
      img.onerror = () => DEM.set(key, 'err');
      img.src = mapUrl(`https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${key}.png`);
      return null;
    }
    if (typeof t === 'string') return null;
    const px = Math.min(255, Math.floor((xf - x) * 256)), py = Math.min(255, Math.floor((yf - y) * 256)), i = (py * 256 + px) * 4;
    return t[i] * 256 + t[i + 1] + t[i + 2] / 256 - 32768;   // Terrarium encoding
  }

  function pad() {
    if (RIDareas.drawing()) return { top: S.safeTop + 60, bottom: $('#draw-bar').offsetHeight + cardLow() + 40, left: 44, right: 80 };
    const vis = Math.max(56, sheet.offsetHeight - stops()[S.sheet]) + cardLow();   // where the sheet is going, not mid-slide
    const all = ALL.on && !S.rp;   // all flights: between its bar and the half-open list, where there is little room
    return { top: all ? $('#all-bar').getBoundingClientRect().bottom + 14 : S.safeTop + 90, bottom: Math.min(vis + (all ? 20 : 56), window.innerHeight * 0.66), left: 44, right: 80 };
  }

  // ------------------------------------------------------------------ 3D geometry (floating drone + trail)
  function off(lat, lon, dx, dy) { return [lon + dx / (111320 * Math.cos(rad(lat))), lat + dy / M_LAT]; }
  function ring(lat, lon, r, n) { const c = []; for (let i = 0; i <= n; i++) { const a = i / n * 2 * Math.PI; c.push(off(lat, lon, r * Math.sin(a), r * Math.cos(a))); } return c; }
  function box(lat, lon, len, wid, deg) {
    const a = rad(deg), ux = Math.sin(a), uy = Math.cos(a), vx = Math.cos(a), vy = -Math.sin(a);
    return [[1, 1], [1, -1], [-1, -1], [-1, 1], [1, 1]].map(([p, q]) => off(lat, lon, ux * len / 2 * p + vx * wid / 2 * q, uy * len / 2 * p + vy * wid / 2 * q));
  }
  const poly = (coords, props) => ({ type: 'Feature', properties: props, geometry: { type: 'Polygon', coordinates: [coords] } });
  function mpp() { const c = map.getCenter(); return 40075016.686 * Math.cos(rad(c.lat)) / (512 * Math.pow(2, map.getZoom())); }

  function droneModel(d, h, s, live) {
    const f = [], hd = iconHeading(d) || 0, body = live ? dcol(d) : '#94a3b8', arm = '#1d232c';
    const base = Math.max(h, 1), top = base + s * 0.1;
    f.push(poly(box(d.lat, d.lon, s * 1.3, s * 0.11, hd + 45), { base, top, color: arm }));
    f.push(poly(box(d.lat, d.lon, s * 1.3, s * 0.11, hd - 45), { base, top, color: arm }));
    f.push(poly(box(d.lat, d.lon, s * 0.44, s * 0.28, hd), { base: base - s * 0.05, top: top + s * 0.07, color: body }));
    for (const k of [45, 135, 225, 315]) {
      const a = rad(hd + k), [lo, la] = off(d.lat, d.lon, Math.sin(a) * s * 0.62, Math.cos(a) * s * 0.62);
      f.push(poly(ring(la, lo, s * 0.27, 20), { base: top, top: top + s * 0.03, color: live ? '#ffd2b0' : '#cbd5e1' }));
    }
    const [nlo, nla] = off(d.lat, d.lon, Math.sin(rad(hd)) * s * 0.3, Math.cos(rad(hd)) * s * 0.3);
    f.push(poly(box(nla, nlo, s * 0.12, s * 0.16, hd), { base, top: top + s * 0.08, color: '#ffffff' }));
    return f;
  }
  function trailColor(f) {
    const a = [110, 82, 18], b = [255, 214, 10], m = Math.pow(f, 0.7);
    return `rgb(${a.map((x, j) => Math.round(x + (b[j] - x) * m)).join(',')})`;
  }
  // ---------- smooth flight paths: drop hover jitter and bad fixes, simplify, then round the corners
  function cleanTrack(tr) {
    const out = [];
    for (const p of tr) {
      const q = out[out.length - 1];
      if (q) {
        const dm = dist(q[1], q[2], p[1], p[2]), dt = Math.max(0.5, p[0] - q[0]);
        if (dm < 1.5 && Math.abs((p[3] || 0) - (q[3] || 0)) < 2) continue;   // hovering: GPS wander
        if (dm / dt > 45) continue;                                           // > 100 mph jump = bad fix
      }
      out.push(p);
    }
    const last = tr[tr.length - 1], end = out[out.length - 1];
    if (last && end !== last && dist(end[1], end[2], last[1], last[2]) < 1.5) out[out.length - 1] = last;   // end exactly at the drone
    return out;
  }
  function simplify(P, tol) {   // Douglas-Peucker in local metres (x, y, height)
    if (P.length < 3) return P;
    const keep = new Uint8Array(P.length), stack = [[0, P.length - 1]];
    keep[0] = keep[P.length - 1] = 1;
    while (stack.length) {
      const [a, b] = stack.pop(), A = P[a], B = P[b];
      const dx = B[0] - A[0], dy = B[1] - A[1], dz = B[2] - A[2], L2 = dx * dx + dy * dy + dz * dz || 1e-9;
      let md = 0, mi = -1;
      for (let i = a + 1; i < b; i++) {
        const p = P[i];
        let t = ((p[0] - A[0]) * dx + (p[1] - A[1]) * dy + (p[2] - A[2]) * dz) / L2;
        t = Math.max(0, Math.min(1, t));
        const ex = A[0] + t * dx - p[0], ey = A[1] + t * dy - p[1], ez = A[2] + t * dz - p[2], dd = ex * ex + ey * ey + ez * ez;
        if (dd > md) { md = dd; mi = i; }
      }
      if (mi >= 0 && md > tol * tol) { keep[mi] = 1; stack.push([a, mi], [mi, b]); }
    }
    return P.filter((_, i) => keep[i]);
  }
  // Corner rounding (Chaikin), with each cut capped at 3 m: plain Chaikin cuts a quarter of every segment, so a 240 m spray row
  // next to a 9 m turn lost 60 m to the curve and the rows looked pinched into hairpins (Jason: "Shouldn't be any zigzagging")
  function chaikin(P, iters, cap = 3) {
    let Q = P;
    for (let k = 0; k < iters && Q.length > 2; k++) {
      const R = [Q[0]];
      for (let i = 0; i < Q.length - 1; i++) {
        const a = Q[i], b = Q[i + 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, f = Math.min(0.25, cap / L);
        R.push([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f],
               [b[0] + (a[0] - b[0]) * f, b[1] + (a[1] - b[1]) * f, b[2] + (a[2] - b[2]) * f]);
      }
      R.push(Q[Q.length - 1]);
      Q = R;
    }
    return Q;
  }
  const smoothCache = new Map();
  function smoothPath(d) {
    const tr = d.track;
    if (!tr || tr.length < 2) return null;
    const key = tr.length + ':' + tr[tr.length - 1][0] + ':' + tr[0][0];
    const c = smoothCache.get(d.id);
    if (c && c.key === key) return c;
    const clean = cleanTrack(tr);
    if (clean.length < 2) return null;
    const r = { key, ...rounded(clean, 0.8, 3) };
    smoothCache.set(d.id, r);
    return r;
  }
  function rounded(clean, tol, iters) {
    const lat0 = clean[0][1], lon0 = clean[0][2], kx = 111320 * Math.cos(rad(lat0));
    const P = chaikin(simplify(clean.map(p => [(p[2] - lon0) * kx, (p[1] - lat0) * M_LAT, p[3] == null ? 0 : p[3]]), tol), iters);
    return { lat0, lon0, kx, P, coords: P.map(p => [lon0 + p[0] / kx, lat0 + p[1] / M_LAT]) };
  }
  /** Nose direction for the icon, the 3D model and the camera behind it: the red front lights always lead (facing.js). */
  const iconHeading = d => RIDfacing.of(d, isLive(d));

  // ---------- 3D flight path drawn on the GPU: a thin, smooth line at the drone's real height,
  // constant width in screen pixels, darker in the middle with a lighter edge, fading with age.
  const PATH3D = {
    id: 'path3d', type: 'custom', renderingMode: '3d', count: 0,
    onAdd(m, gl) {
      const vs = `
        uniform mat4 u_matrix; uniform vec2 u_half; uniform float u_width; uniform float u_zoff;
        attribute vec3 a_pos; attribute vec3 a_prev; attribute vec3 a_next; attribute float a_side; attribute float a_t; attribute vec3 a_col; attribute float a_w;
        varying float v_side; varying float v_t; varying vec3 v_col;
        vec2 scr(vec4 c) { return c.xy / c.w * u_half; }
        void main() {
          vec3 z = vec3(0.0, 0.0, u_zoff);
          vec4 c = u_matrix * vec4(a_pos - z, 1.0);
          vec2 cs = scr(c), ps = scr(u_matrix * vec4(a_prev - z, 1.0)), ns = scr(u_matrix * vec4(a_next - z, 1.0));
          vec2 d1 = cs - ps, d2 = ns - cs;
          d1 = length(d1) < 1e-4 ? d2 : normalize(d1);
          d2 = length(d2) < 1e-4 ? d1 : normalize(d2);
          vec2 dir = d1 + d2; dir = length(dir) < 1e-4 ? d1 : normalize(dir);
          vec2 nrm = vec2(-dir.y, dir.x);
          float miter = 1.0 / max(dot(nrm, vec2(-d1.y, d1.x)), 0.6);
          vec2 off = nrm * a_side * u_width * a_w * 0.5 * miter;
          gl_Position = c + vec4(off / u_half * c.w, 0.0, 0.0);
          v_side = a_side; v_t = a_t; v_col = a_col;
        }`;
      const fs = `
        precision mediump float;
        varying float v_side; varying float v_t; varying vec3 v_col;
        void main() {
          float e = abs(v_side);
          vec3 core = v_col * 0.55, edge = mix(v_col * 0.85, vec3(1.0), 0.12);
          vec3 col = mix(core, edge, smoothstep(0.35, 0.8, e));
          float a = (1.0 - smoothstep(0.78, 1.0, e)) * mix(0.3, 0.92, v_t);
          gl_FragColor = vec4(col * a, a);
        }`;
      const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) log('JS', 'path3d shader: ' + gl.getShaderInfoLog(s)); return s; };
      const p = this.prog = gl.createProgram();
      gl.attachShader(p, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(p);
      this.loc = {};
      for (const a of ['a_pos', 'a_prev', 'a_next', 'a_side', 'a_t', 'a_col', 'a_w']) this.loc[a] = gl.getAttribLocation(p, a);
      for (const u of ['u_matrix', 'u_half', 'u_width', 'u_zoff']) this.loc[u] = gl.getUniformLocation(p, u);
      this.vbo = gl.createBuffer(); this.ibo = gl.createBuffer();
      // the curtain: a see-through wall from the path down to the ground, so height reads at any angle (like Google Earth's
      // "extend path to ground"); the drone's colour, fading toward the ground
      const cvs = `uniform mat4 u_matrix; uniform float u_zoff; attribute vec3 a_pos; attribute vec4 a_col; varying vec4 v_col;
        void main() { gl_Position = u_matrix * vec4(a_pos - vec3(0.0, 0.0, u_zoff), 1.0); v_col = a_col; }`;
      const cfs = `precision mediump float; varying vec4 v_col; void main() { gl_FragColor = vec4(v_col.rgb * v_col.a, v_col.a); }`;
      const q = this.cprog = gl.createProgram();
      gl.attachShader(q, sh(gl.VERTEX_SHADER, cvs)); gl.attachShader(q, sh(gl.FRAGMENT_SHADER, cfs)); gl.linkProgram(q);
      this.cloc = { a_pos: gl.getAttribLocation(q, 'a_pos'), a_col: gl.getAttribLocation(q, 'a_col'), u_matrix: gl.getUniformLocation(q, 'u_matrix'), u_zoff: gl.getUniformLocation(q, 'u_zoff') };
      this.cvbo = gl.createBuffer(); this.cibo = gl.createBuffer(); this.ccount = 0;
    },
    upload(gl, verts, idx) {
      gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo); gl.bufferData(gl.ARRAY_BUFFER, verts, gl.DYNAMIC_DRAW);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.ibo); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.DYNAMIC_DRAW);
      this.count = idx.length;
    },
    render(gl, matrix) {
      if (!S.mode3d || !this.count) return;
      if (this.pending) {
        this.upload(gl, this.pending.v, this.pending.i);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.cvbo); gl.bufferData(gl.ARRAY_BUFFER, this.pending.cv, gl.DYNAMIC_DRAW);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.cibo); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, this.pending.ci, gl.DYNAMIC_DRAW);
        this.ccount = this.pending.ci.length;
        this.pending = null;
      }
      const zoff = maplibregl.MercatorCoordinate.fromLngLat(map.getCenter(), map.transform.elevation || 0).z;
      this.seen = { m: matrix, zoff };   // where a tap looks for a path (allTap)
      if (gl.bindVertexArray) gl.bindVertexArray(null);
      if (this.ccount && S.settings.curtain !== false) {
        const C = this.cloc;
        gl.useProgram(this.cprog);
        gl.uniformMatrix4fv(C.u_matrix, false, matrix); gl.uniform1f(C.u_zoff, zoff);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.cvbo); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.cibo);
        gl.enableVertexAttribArray(C.a_pos); gl.vertexAttribPointer(C.a_pos, 3, gl.FLOAT, false, 28, 0);
        gl.enableVertexAttribArray(C.a_col); gl.vertexAttribPointer(C.a_col, 4, gl.FLOAT, false, 28, 12);
        gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.depthMask(false);
        gl.drawElements(gl.TRIANGLES, this.ccount, gl.UNSIGNED_SHORT, 0);
        gl.disableVertexAttribArray(C.a_pos); gl.disableVertexAttribArray(C.a_col);
      }
      const L = this.loc, F = 4, stride = 15 * F;
      if (gl.bindVertexArray) gl.bindVertexArray(null);   // never touch the map's own vertex arrays
      gl.useProgram(this.prog);
      gl.uniformMatrix4fv(L.u_matrix, false, matrix);
      gl.uniform2f(L.u_half, gl.drawingBufferWidth / 2, gl.drawingBufferHeight / 2);
      gl.uniform1f(L.u_width, 2.6 * (window.devicePixelRatio || 1));
      gl.uniform1f(L.u_zoff, zoff);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.ibo);
      const attr = (n, size, off) => { gl.enableVertexAttribArray(L[n]); gl.vertexAttribPointer(L[n], size, gl.FLOAT, false, stride, off * F); };
      attr('a_pos', 3, 0); attr('a_prev', 3, 3); attr('a_next', 3, 6); attr('a_side', 1, 9); attr('a_t', 1, 10); attr('a_col', 3, 11); attr('a_w', 1, 14);
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.depthMask(false);
      gl.drawElements(gl.TRIANGLES, this.count, gl.UNSIGNED_SHORT, 0);
      gl.depthMask(true);
      for (const n of ['a_pos', 'a_prev', 'a_next', 'a_side', 'a_t', 'a_col', 'a_w']) gl.disableVertexAttribArray(L[n]);
    },
  };
  const PATHS3D = { ...PATH3D, id: 'paths3d' };   // the same for all flights of one drone (allDraw3d)
  const rgb = h => { const n = parseInt(h.slice(1), 16); return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]; };
  function ground3d(lon, lat) {   // null: not loaded yet
    if (GM.on) return 0;
    let g = null;
    try { if (map.terrain) g = map.terrain.getElevationForLngLatZoom(maplibregl.LngLat.convert([lon, lat]), map.transform.tileZoom); } catch (e) { }
    return g == null || g === 0 ? groundAt(lat, lon) : g;
  }
  const thinned = (P, max) => { if (P.length <= max) return P; const st = Math.ceil(P.length / max), Q = P.filter((_, i) => i % st === 0); if (Q[Q.length - 1] !== P[P.length - 1]) Q.push(P[P.length - 1]); return Q; };
  /** A smoothed path in the scene: each corner at its height above takeoff, and the ground under it. g0 where the ground isn't loaded. */
  function scene3d(r, P, g0, takeoff) {
    const lows = [], pts = P.map(p => {
      const lon = r.lon0 + p[0] / r.kx, lat = r.lat0 + p[1] / M_LAT, g = ground3d(lon, lat), gz = g == null ? g0 : g;
      const mc = maplibregl.MercatorCoordinate.fromLngLat([lon, lat], Math.max(gz + 1, (takeoff != null ? takeoff : gz) + Math.max(0, p[2])));
      lows.push(maplibregl.MercatorCoordinate.fromLngLat([lon, lat], gz).z);
      return [mc.x, mc.y, mc.z];
    });
    return { pts, lows };
  }
  const bufs3d = () => ({ V: [], I: [], CV: [], CI: [] });
  /** One path with its wall down to the ground. age: how strong the line is at each corner, 0 to 1. False: the buffers are full. */
  function push3d({ V, I, CV, CI }, { pts, lows }, col, { wall, foot = 0.03, age, w = 1 }) {
    const n = pts.length, base = V.length / 15, cb = CV.length / 7;
    if (base + n * 2 > 65000) return false;
    if (cb + n * 2 < 65000 && wall) for (let i = 0; i < n; i++) {
      const c = pts[i];
      CV.push(c[0], c[1], c[2], col[0], col[1], col[2], wall, c[0], c[1], lows[i], col[0], col[1], col[2], foot);
      if (i < n - 1) { const a = cb + i * 2; CI.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    }
    for (let i = 0; i < n; i++) {
      const c = pts[i], pv = pts[Math.max(0, i - 1)], nx = pts[Math.min(n - 1, i + 1)], t = age(i / (n - 1));
      for (const side of [-1, 1]) V.push(c[0], c[1], c[2], pv[0], pv[1], pv[2], nx[0], nx[1], nx[2], side, t, col[0], col[1], col[2], w);
      if (i < n - 1) { const a = base + i * 2; I.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    }
    return true;
  }
  function load3d(layer, B) {
    layer.pending = B && { v: new Float32Array(B.V), i: new Uint16Array(B.I), cv: new Float32Array(B.CV), ci: new Uint16Array(B.CI) };
    layer.count = B ? B.I.length : 0;
    if (S.mapReady) map.triggerRepaint();
  }
  /** Rebuild the GPU path buffers from every drone's smoothed path (called once a second). */
  function updatePath3d() {
    if (!S.mode3d || !map.getLayer('path3d') || !S.st) { PATH3D.count = 0; PATH3D.pending = null; return; }
    const B = bufs3d();
    for (const d of S.st.drones) {
      if (!hasPos(d) || gone(d)) continue;
      const r = smoothPath(d);
      if (!r || r.P.length < 2) continue;
      const g0 = ground3d(d.lon, d.lat), live = isLive(d);
      if (g0 == null) continue;   // terrain not loaded yet: wait rather than draw the path at sea level
      if (!push3d(B, scene3d(r, thinned(r.P, 1500), g0, GM.on ? 0 : takeoffGround(d)), live ? rgb(dcol(d)) : [0.58, 0.64, 0.72], { wall: live ? 0.3 : 0.16, age: t => t })) break;
    }
    load3d(PATH3D, B);
  }

  // ---------- real 3D drone models (Jason 2026-11-12: "is there a better way to display the 3d model" ... "Yes, build them").
  // Before this, 3D showed the flat 2D icon tilted to lie level, which looked paper-thin from low angles. Low-poly models are built
  // here in code (no model files, no library) and drawn on the GPU like PATH3D: a four-arm camera quad (Mavic, Matrice, anything not
  // known) or the DJI spray / cargo outlines from AG (six arms, four arms, four arms with stacked twin rotors, tank or cargo box).
  // True size close up, never smaller than MODEL_MIN_PX across when far (like Flightradar24's 3D). Nose along the 2D icon's heading
  // (the direction of travel, held while hovering), nose down with speed, banked in turns, rotors spinning while the drone is live,
  // red front / green rear nav lights, a stripe in the drone's own colour. The HTML icon stays as an invisible tap target + name tag.
  const MODEL_MIN_PX = 76;   // rotor tip to rotor tip, CSS pixels (58 read as a speck in the preview)
  const C3 = {   // r, g, b, a
    shell: [0.42, 0.46, 0.51, 1], shellTop: [0.63, 0.67, 0.72, 1], arm: [0.16, 0.18, 0.21, 1], motor: [0.11, 0.12, 0.14, 1],
    blade: [0.86, 0.89, 0.93, 1], disc: [0.86, 0.9, 0.95, 0.17], dark: [0.13, 0.15, 0.18, 1], lens: [0.05, 0.09, 0.16, 1],
    tank: [0.93, 0.94, 0.95, 1], cargo: [0.36, 0.29, 0.18, 1], amber: [0.88, 0.66, 0.23, 1], acc: [-1, 0, 0, 1],
    red: [1, 0.16, 0.16, 1], green: [0.2, 1, 0.45, 1],
  };
  const EMIT = [0, 0, 0, 1];   // a_spin.w = 1: a light, not shaded
  /** Mesh builder. Vertex = position (3), normal (3), colour (4), spin (3: rotor centre x, y and turn direction; 4th = light). */
  function MeshB(k) { this.k = k || 1; this.v = []; this.io = []; this.it = []; }
  MeshB.prototype.vert = function (p, n, c, sp) {
    const k = this.k;
    this.v.push(p[0] * k, p[1] * k, p[2] * k, n[0], n[1], n[2], c[0], c[1], c[2], c[3], sp ? sp[0] * k : 0, sp ? sp[1] * k : 0, sp ? sp[2] : 0, sp ? sp[3] : 0);
    return this.v.length / 14 - 1;
  };
  MeshB.prototype.quad = function (a, b, c, d, n, col, sp, trans) {   // a == b makes a triangle
    const i = [a, b, c, d].map(p => this.vert(p, n, col, sp));
    (trans ? this.it : this.io).push(i[0], i[1], i[2], i[0], i[2], i[3]);
  };
  /** box centred at c, size s (x across, y along the nose, z up), turned rz radians about the upright through c */
  MeshB.prototype.box = function (c, s, rz, col, sp) {
    const co = Math.cos(rz || 0), si = Math.sin(rz || 0), hx = s[0] / 2, hy = s[1] / 2, hz = s[2] / 2;
    const P = (x, y, z) => [c[0] + x * co - y * si, c[1] + x * si + y * co, c[2] + z], N = (x, y, z) => [x * co - y * si, x * si + y * co, z];
    this.quad(P(-hx, -hy, hz), P(hx, -hy, hz), P(hx, hy, hz), P(-hx, hy, hz), N(0, 0, 1), col, sp);
    this.quad(P(-hx, hy, -hz), P(hx, hy, -hz), P(hx, -hy, -hz), P(-hx, -hy, -hz), N(0, 0, -1), col, sp);
    this.quad(P(-hx, hy, -hz), P(-hx, hy, hz), P(hx, hy, hz), P(hx, hy, -hz), N(0, 1, 0), col, sp);
    this.quad(P(hx, -hy, -hz), P(hx, -hy, hz), P(-hx, -hy, hz), P(-hx, -hy, -hz), N(0, -1, 0), col, sp);
    this.quad(P(hx, hy, -hz), P(hx, hy, hz), P(hx, -hy, hz), P(hx, -hy, -hz), N(1, 0, 0), col, sp);
    this.quad(P(-hx, -hy, -hz), P(-hx, -hy, hz), P(-hx, hy, hz), P(-hx, hy, -hz), N(-1, 0, 0), col, sp);
  };
  /** a bar in plan from a to b at height z, width w, thickness t */
  MeshB.prototype.bar = function (a, b, z, w, t, col) {
    const dx = b[0] - a[0], dy = b[1] - a[1];
    this.box([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, z], [Math.hypot(dx, dy), w, t], Math.atan2(dy, dx), col);
  };
  /** upright cylinder standing on c, radius r, height h */
  MeshB.prototype.cyl = function (c, r, h, col, seg) {
    seg = seg || 10;
    const p = (a, z) => [c[0] + r * Math.cos(a), c[1] + r * Math.sin(a), c[2] + z], top = [c[0], c[1], c[2] + h];
    for (let i = 0; i < seg; i++) {
      const a0 = i / seg * 2 * Math.PI, a1 = (i + 1) / seg * 2 * Math.PI, am = (a0 + a1) / 2;
      this.quad(p(a0, 0), p(a1, 0), p(a1, h), p(a0, h), [Math.cos(am), Math.sin(am), 0], col);
      this.quad(top, top, p(a0, h), p(a1, h), [0, 0, 1], col);
      this.quad(c, c, p(a1, 0), p(a0, 0), [0, 0, -1], col);
    }
  };
  /** a rotor at m (plan) and height z: see-through blur disc, a two-blade prop that spins (dir +1 / -1), and a hub */
  MeshB.prototype.rotor = function (m, R, z, dir) {
    const c = [m[0], m[1], z], seg = 22;
    for (let i = 0; i < seg; i++) {
      const a0 = i / seg * 2 * Math.PI, a1 = (i + 1) / seg * 2 * Math.PI;
      this.quad(c, c, [m[0] + R * Math.cos(a0), m[1] + R * Math.sin(a0), z], [m[0] + R * Math.cos(a1), m[1] + R * Math.sin(a1), z], [0, 0, 1], C3.disc, null, true);
    }
    this.box([m[0], m[1], z + R * 0.012], [2 * R * 0.97, R * 0.11, R * 0.018], Math.random() * Math.PI, C3.blade, [m[0], m[1], dir, 0]);
    this.cyl([m[0], m[1], z - R * 0.02], R * 0.07, R * 0.05, C3.motor, 8);
  };
  function finishMesh(B) {
    let r = 0, zmin = 0;
    for (let i = 0; i < B.v.length; i += 14) { r = Math.max(r, Math.hypot(B.v[i], B.v[i + 1])); zmin = Math.min(zmin, B.v[i + 2]); }
    return { v: new Float32Array(B.v), i: new Uint16Array(B.io.concat(B.it)), nO: B.io.length, nT: B.it.length, ext: 2 * r, zmin };
  }
  /** camera quad; W = motor-to-motor diagonal in metres (the model is drawn for W = 1, then scaled) */
  function buildCam(W) {
    const B = new MeshB(W), a = 0.3536, R = 0.31;
    B.box([0, 0.02, 0], [0.24, 0.46, 0.1], 0, C3.shell);                // fuselage
    B.box([0, 0, 0.065], [0.19, 0.36, 0.035], 0, C3.shellTop);          // top shell
    B.box([0, 0.03, 0.085], [0.035, 0.3, 0.008], 0, C3.acc);           // stripe in the drone's colour
    B.box([0, -0.13, 0.095], [0.13, 0.12, 0.03], 0, C3.dark);           // battery
    B.box([0, 0.27, -0.04], [0.1, 0.075, 0.08], 0, C3.dark);            // gimbal camera, nose
    B.box([0, 0.31, -0.04], [0.06, 0.008, 0.05], 0, C3.lens);
    for (const [sx, sy] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) {
      const m = [sx * a, sy * a];
      B.bar([sx * 0.09, sy * 0.12], m, 0.01, 0.045, 0.03, C3.arm);
      B.cyl([m[0], m[1], -0.005], 0.042, 0.055, C3.motor);
      B.rotor(m, R, 0.07, sx * sy > 0 ? 1 : -1);                         // diagonal pairs turn the same way
      B.box([m[0] + sx * 0.04, m[1] + sy * 0.04, -0.012], [0.03, 0.03, 0.022], 0, sy > 0 ? C3.red : C3.green, EMIT);
    }
    for (const sx of [1, -1]) {                                          // landing gear
      B.box([sx * 0.11, 0.02, -0.15], [0.02, 0.34, 0.016], 0, C3.arm);
      for (const sy of [0.12, -0.08]) B.box([sx * 0.11, sy, -0.1], [0.016, 0.016, 0.1], 0, C3.arm);
    }
    return B;
  }
  /** DJI spray / cargo drone in metres, from its AG entry (same outline rules as the 2D icon) */
  function buildAg(sp) {
    const F = sp.s * 3.5, n = sp.n, L = (F / 2) / ((n === 6 ? 1 : 0.7071) + sp.k), R = sp.k * L, B = new MeshB(1);
    const bw = L * (n === 6 ? 0.66 : 0.6), bl = L * (n === 6 ? 0.92 : 1.02), h = L * 0.22, za = h * 0.2;
    B.box([0, 0, 0], [bw, bl, h], 0, C3.shell);                                      // chassis
    if (sp.cargo) { B.box([0, 0, -h * 1.4], [bw * 0.9, bl * 0.8, h * 1.6], 0, C3.cargo); B.box([0, 0, -h * 0.58], [bw * 0.92, bl * 0.82, h * 0.08], 0, C3.amber); }
    else B.box([0, bl * 0.08, -h * 0.95], [bw * 0.74, bl * 0.56, h * 1.5], 0, C3.tank);   // spray tank under the front
    B.box([0, -bl * 0.3, h * 0.75], [bw * 0.62, bl * 0.26, h * 0.5], 0, C3.dark);     // battery
    B.box([0, 0, h * 0.53], [bw * 0.12, bl * 0.7, h * 0.06], 0, C3.acc);              // stripe in the drone's colour
    B.box([0, bl / 2 + L * 0.02, 0], [bw * 0.4, L * 0.04, h * 0.5], 0, C3.dark);      // front radar
    if (sp.lidar) B.cyl([0, bl / 2 + L * 0.06, -h * 0.25], L * 0.045, L * 0.08, C3.lens);
    (n === 6 ? [30, 90, 150, 210, 270, 330] : [45, 135, 225, 315]).forEach((ang, i) => {
      const x = L * Math.sin(rad(ang)), y = L * Math.cos(rad(ang)), dir = i % 2 ? 1 : -1;
      B.bar([0, 0], [x, y], za, L * 0.075, L * 0.07, C3.arm);
      B.cyl([x, y, za - L * 0.05], L * 0.065, L * 0.12, C3.motor);
      B.rotor([x, y], R, za + L * 0.09, dir);
      if (sp.coax) { B.cyl([x, y, za - L * 0.13], L * 0.06, L * 0.08, C3.motor); B.rotor([x, y], R * 0.97, za - L * 0.13, -dir); }
      else B.cyl([x, y, za - L * 0.16], L * 0.025, L * 0.1, C3.dark, 8);            // spray nozzle under the motor
      B.box([x * 1.08, y * 1.08, za - L * 0.02], [L * 0.05, L * 0.05, L * 0.04], 0, y > 0 ? C3.red : C3.green, EMIT);
    });
    for (const sx of [1, -1]) {                                                       // landing gear: two skids
      const gx = sx * bw * 0.55, gz = -h * 2.4;
      B.box([gx, 0, gz], [L * 0.04, bl * 0.95, L * 0.04], 0, C3.arm);
      for (const sy of [1, -1]) B.box([gx * 0.9, sy * bl * 0.3, gz / 2], [L * 0.035, L * 0.035, -gz], 0, C3.arm);
    }
    return B;
  }
  function camSpan(d) {   // camera drones' motor-to-motor diagonal (m), roughly by family
    const m = modelOf(d);
    if (/Mavic|Mini|\bAir\b|Avata|Neo|Flip|Spark/i.test(m)) return 0.38;
    if (/Matrice\s*(300|350|400)|\bM3[05]0\b|\bM400\b/i.test(m)) return 0.9;
    if (/Matrice|\bM30|Inspire/i.test(m)) return 0.67;
    return 0.5;
  }
  const MESH3D = new Map();
  function meshFor(d) {
    const fam = famOf(d), key = fam.startsWith('ag:') ? fam.split('/')[0] : 'cam:' + camSpan(d);
    let m = MESH3D.get(key);
    if (!m) { m = finishMesh(key.startsWith('ag:') ? buildAg(AG[key.slice(3)] || AG.T50) : buildCam(+key.slice(4))); MESH3D.set(key, m); }
    return m;
  }
  const mul4 = (a, b) => { const o = new Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) { let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k]; o[c * 4 + r] = s; } return o; };
  const hexRgb = h => { const n = parseInt(h.slice(1), 16); return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]; };
  const DRONES3D = {
    id: 'drones3d', type: 'custom', renderingMode: '3d', ok: false, pose: new Map(), last: 0, timer: 0,
    onAdd(m, gl) {
      const vs = `uniform mat4 u_mvp; uniform mat3 u_rot; uniform float u_ang; uniform vec3 u_acc; uniform float u_blink;
        attribute vec3 a_pos; attribute vec3 a_nrm; attribute vec4 a_col; attribute vec4 a_spin;
        varying vec4 v_col;
        void main() {
          vec3 p = a_pos; vec3 n = a_nrm;
          if (a_spin.z != 0.0) {                       // a prop: turn it about its rotor centre
            float an = u_ang * a_spin.z; float c = cos(an); float s = sin(an);
            vec2 q = p.xy - a_spin.xy;
            p.xy = a_spin.xy + vec2(c * q.x - s * q.y, s * q.x + c * q.y);
            n.xy = vec2(c * n.x - s * n.y, s * n.x + c * n.y);
          }
          gl_Position = u_mvp * vec4(p, 1.0);
          vec3 wn = normalize(u_rot * n);              // east, north, up: sun from the south-west, a soft fill from the north-east
          float lit = 0.42 + 0.58 * max(dot(wn, normalize(vec3(-0.35, -0.4, 0.85))), 0.0) + 0.12 * max(dot(wn, normalize(vec3(0.5, 0.6, 0.2))), 0.0);
          vec3 col = a_col.r < 0.0 ? u_acc : a_col.rgb;
          v_col = vec4(a_spin.w > 0.5 ? col * u_blink : col * lit, a_col.a);
        }`;
      const fs = `precision mediump float; varying vec4 v_col; void main() { gl_FragColor = vec4(v_col.rgb * v_col.a, v_col.a); }`;
      const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) log('JS', 'drones3d shader: ' + gl.getShaderInfoLog(s)); return s; };
      const p = this.prog = gl.createProgram();
      gl.attachShader(p, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) { log('JS', 'drones3d link: ' + gl.getProgramInfoLog(p)); return; }
      this.loc = {};
      for (const a of ['a_pos', 'a_nrm', 'a_col', 'a_spin']) this.loc[a] = gl.getAttribLocation(p, a);
      for (const u of ['u_mvp', 'u_rot', 'u_ang', 'u_acc', 'u_blink']) this.loc[u] = gl.getUniformLocation(p, u);
      this.gl = gl; this.ok = true;
      if (S.mapReady) renderMap();   // swap the tilted icons for the models
    },
    /** heading, nose-down pitch and bank for one drone, eased so the model turns smoothly between the once-a-second updates */
    posed(d, live, dt) {
      const m = mk.drone.get(d.id), hd = m && m.hd != null ? m.hd : (iconHeading(d) || 0);
      let p = this.pose.get(d.id);
      if (!p) { p = { hd, pitch: 0, roll: 0, sHd: hd, sT: S.t, rate: 0 }; this.pose.set(d.id, p); }
      if (S.t - p.sT > 0.3) { p.rate = clampN(angDiff(p.sHd, hd) / (S.t - p.sT), -60, 60); p.sHd = hd; p.sT = S.t; }
      const spd = live ? Math.max(0, d.speed || 0) : 0;
      const tPitch = Math.min(28, spd * 1.7);                                              // multirotors lean into the wind of their speed
      const tRoll = live ? clampN(Math.atan(spd * rad(p.rate) / 9.81) * 180 / Math.PI, -25, 25) : 0;   // coordinated-turn bank
      const k = 1 - Math.exp(-dt * 4);
      p.hd += angDiff(p.hd, hd) * k; p.pitch += (tPitch - p.pitch) * k; p.roll += (tRoll - p.roll) * k;
      return p;
    },
    /** screen pixels per metre at the drone (the largest of 1 m east, north and up), for the minimum on-screen size */
    pxPerM(d, z) {
      const t = map.transform;
      try {
        if (typeof t.coordinatePoint !== 'function' || !t.pixelMatrix3D) throw 0;
        const at = (lon, lat, e) => t.coordinatePoint(maplibregl.MercatorCoordinate.fromLngLat([lon, lat]), e, t.pixelMatrix3D);
        const p0 = at(d.lon, d.lat, z), e1 = off(d.lat, d.lon, 1, 0), n1 = off(d.lat, d.lon, 0, 1);
        const pe = at(e1[0], e1[1], z), pn = at(n1[0], n1[1], z), pu = at(d.lon, d.lat, z + 1);
        const v = Math.max(Math.hypot(pe.x - p0.x, pe.y - p0.y), Math.hypot(pn.x - p0.x, pn.y - p0.y), Math.hypot(pu.x - p0.x, pu.y - p0.y));
        if (isFinite(v) && v > 0) return v;
      } catch (e) { }
      return 1 / Math.max(1e-6, mpp());
    },
    bind(gl, ms) {
      if (ms.gl !== gl) {
        ms.gl = gl; ms.vbo = gl.createBuffer(); ms.ibo = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, ms.vbo); gl.bufferData(gl.ARRAY_BUFFER, ms.v, gl.STATIC_DRAW);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ms.ibo); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, ms.i, gl.STATIC_DRAW);
      }
      const L = this.loc, F = 4, st = 14 * F;
      gl.bindBuffer(gl.ARRAY_BUFFER, ms.vbo); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ms.ibo);
      const attr = (n, size, o) => { gl.enableVertexAttribArray(L[n]); gl.vertexAttribPointer(L[n], size, gl.FLOAT, false, st, o * F); };
      attr('a_pos', 3, 0); attr('a_nrm', 3, 3); attr('a_col', 4, 6); attr('a_spin', 4, 10);
    },
    render(gl, matrix) {
      if (!S.mode3d || !this.ok || !S.st) return;
      const now = performance.now() / 1000, dt = Math.min(0.25, Math.max(0, now - (this.last || now)));
      this.last = now;
      const zoff = maplibregl.MercatorCoordinate.fromLngLat(map.getCenter(), map.transform.elevation || 0).z;
      const items = [];
      for (const d of S.st.drones) {
        if (!hasPos(d) || gone(d)) continue;
        const Z = droneZ(d, d.lat, d.lon, d.height);
        if (Z.z == null) continue;
        const mesh = meshFor(d), live = isLive(d), P = this.posed(d, live, dt);
        const sc = Math.max(1, (this.minPx || MODEL_MIN_PX) / (mesh.ext * this.pxPerM(d, Z.z)));   // true size close up, never a speck far away
        const lift = Math.max(0, -mesh.zmin * sc - Z.above);                           // a scaled-up model must not sink into the ground
        const mc = maplibregl.MercatorCoordinate.fromLngLat([d.lon, d.lat], Z.z + lift), u = mc.meterInMercatorCoordinateUnits() * sc;
        // R = heading (clockwise from north) x nose-down pitch x bank (right side down when turning right); nose = +y, up = +z
        const h = -rad(P.hd), pa = -rad(P.pitch), ro = rad(P.roll);
        const ch = Math.cos(h), sh = Math.sin(h), cp = Math.cos(pa), sp = Math.sin(pa), cr = Math.cos(ro), sr = Math.sin(ro);
        const Rz = [[ch, -sh, 0], [sh, ch, 0], [0, 0, 1]], Rx = [[1, 0, 0], [0, cp, -sp], [0, sp, cp]], Ry = [[cr, 0, sr], [0, 1, 0], [-sr, 0, cr]];
        const m3 = (A, B) => A.map((row, i) => [0, 1, 2].map(j => row[0] * B[0][j] + row[1] * B[1][j] + row[2] * B[2][j]));
        const R = m3(m3(Rz, Rx), Ry), sy = [u, -u, u];                                  // mercator y runs south
        const M = [R[0][0] * sy[0], R[1][0] * sy[1], R[2][0] * sy[2], 0, R[0][1] * sy[0], R[1][1] * sy[1], R[2][1] * sy[2], 0,
          R[0][2] * sy[0], R[1][2] * sy[1], R[2][2] * sy[2], 0, mc.x, mc.y, mc.z - zoff, 1];
        items.push({ mesh, live, mvp: new Float32Array(mul4(matrix, M)), rot: new Float32Array([R[0][0], R[1][0], R[2][0], R[0][1], R[1][1], R[2][1], R[0][2], R[1][2], R[2][2]]),
          acc: live ? hexRgb(dcol(d)) : [0.58, 0.64, 0.72] });
      }
      if (!items.length) return;
      const L = this.loc, ang = (now * 9) % (2 * Math.PI), blink = 0.6 + 0.4 * Math.sin(now * 4.5);
      if (gl.bindVertexArray) gl.bindVertexArray(null);   // never touch the map's own vertex arrays
      gl.useProgram(this.prog);
      gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.disable(gl.CULL_FACE);
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      for (const pass of [0, 1]) {   // solid parts, then the see-through rotor discs of live drones
        gl.depthMask(pass === 0);
        for (const it of items) {
          const ms = it.mesh, n = pass ? ms.nT : ms.nO;
          if (!n || (pass && !it.live)) continue;
          this.bind(gl, ms);
          gl.uniformMatrix4fv(L.u_mvp, false, it.mvp); gl.uniformMatrix3fv(L.u_rot, false, it.rot);
          gl.uniform1f(L.u_ang, it.live ? ang : 0); gl.uniform3fv(L.u_acc, it.acc); gl.uniform1f(L.u_blink, it.live ? blink : 0.35);
          gl.drawElements(gl.TRIANGLES, n, gl.UNSIGNED_SHORT, pass ? ms.nO * 2 : 0);
        }
      }
      gl.depthMask(true);
      for (const a of ['a_pos', 'a_nrm', 'a_col', 'a_spin']) gl.disableVertexAttribArray(L[a]);
      // keep the rotors turning (about 30 frames a second) while a live drone is in 3D
      if (items.some(x => x.live) && !this.timer) this.timer = setTimeout(() => { this.timer = 0; if (S.mode3d) map.triggerRepaint(); }, 33);
    },
  };
  window.RIDmodels = { meshFor, MESH3D, DRONES3D };   // for checking over USB

  /** 3D path (old block version, no longer drawn): one continuous ribbon at the drone's height, sharing edges between pieces (no gaps, no overlaps). */
  function ribbon3d(d, w, live) {
    const r = smoothPath(d);
    if (!r || r.P.length < 2) return [];
    let P = r.P;
    if (P.length > 900) { const st = Math.ceil(P.length / 900), Q = []; for (let i = 0; i < P.length; i += st) Q.push(P[i]); if (Q[Q.length - 1] !== P[P.length - 1]) Q.push(P[P.length - 1]); P = Q; }
    const m = P.length, Lf = [], Rt = [], t = Math.max(0.35, w * 0.4);
    for (let i = 0; i < m; i++) {
      const a = P[Math.max(0, i - 1)], b = P[Math.min(m - 1, i + 1)];
      let dx = b[0] - a[0], dy = b[1] - a[1];
      const len = Math.hypot(dx, dy) || 1; dx /= len; dy /= len;
      Lf.push([P[i][0] - dy * w / 2, P[i][1] + dx * w / 2]);
      Rt.push([P[i][0] + dy * w / 2, P[i][1] - dx * w / 2]);
    }
    const ll = q => [r.lon0 + q[0] / r.kx, r.lat0 + q[1] / M_LAT], out = [];
    for (let i = 0; i < m - 1; i++) {
      const h = Math.max(1, (P[i][2] + P[i + 1][2]) / 2);
      out.push(poly([Lf[i], Lf[i + 1], Rt[i + 1], Rt[i], Lf[i]].map(ll), { base: h - t, top: h + t,
        color: live ? shade(dcol(d), 0.38 + 0.62 * Math.pow(i / Math.max(1, m - 2), 0.7)) : '#8792a3' }));
    }
    return out;
  }

  function render3d() {
    if (!S.mapReady || !S.st) return;
    const set = (id, f) => { const s = map.getSource(id); if (s) s.setData(fc(f)); };
    if (!S.mode3d) { ['shadow', 'stalk', 'trail3d', 'drone3d'].forEach(id => set(id, [])); return allDraw3d(); }
    const m = mpp(), s = Math.min(120, Math.max(3, m * 34)), w = Math.min(10, Math.max(0.6, m * 3.2));
    const drones = [], trail = [], stalk = [], shadow = [];
    for (const d of S.st.drones) {
      if (!hasPos(d) || gone(d)) continue;
      const live = isLive(d), h = droneZ(d, d.lat, d.lon, d.height).above;   // stalk: from the ground under it up to the drone
      // (the block model from droneModel() is no longer drawn: the detailed icon floats at the drone's height instead)
      // (the floating path is now drawn by PATH3D)
      if (h > 2) stalk.push(poly(box(d.lat, d.lon, w * 0.4, w * 0.4, 0), { base: 0, top: Math.max(h, 1), color: live ? '#ffb37a' : '#94a3b8' }));
      shadow.push(poly(ring(d.lat, d.lon, s * 0.55, 28), {}));
    }
    set('drone3d', drones); set('trail3d', trail); set('stalk', stalk); set('shadow', shadow);
    if (S.settings.trail3d) updatePath3d(); else { PATH3D.count = 0; PATH3D.pending = null; }
    allDraw3d();
  }

  function apply3d() {
    $('#btn-3d').classList.toggle('on', S.mode3d);
    $('#btn-3d span').textContent = S.mode3d ? '2D' : '3D';
    for (const m of mk.drone.values()) { m.el.classList.toggle('flat', S.mode3d); m.el.classList.toggle('model3d', S.mode3d && DRONES3D.ok); }
    if (!S.mapReady) return;
    try {
      // stop any camera glide first: turning terrain on mid-glide made MapLibre 4.7.1 throw in the next animation frame
      // (no elevation centre for that glide) and the whole map froze half-tilted (tap a drone, then 3D view straight away)
      const hills = S.mode3d && !GM.on;   // Google's photos lie flat
      if (hills !== !!map.getTerrain()) { map.stop(); map.setTerrain(hills ? { source: 'dem', exaggeration: 1 } : null); }
    } catch (e) { log('JS', 'terrain: ' + e); }
    for (const id of ['shadow', 'stalk', 'trail3d', 'drone3d']) map.setLayoutProperty(id, 'visibility', S.mode3d ? 'visible' : 'none');
    // in 3D only the floating path shows (no second copy on the ground)
    for (const id of [...PAL.map((_, i) => 'trail-' + i), 'trail-glow', 'trail-case', 'trail-hi', 'trailold', 'trailold-case']) map.setLayoutProperty(id, 'visibility', S.mode3d ? 'none' : 'visible');
    applyLook();
    render3d();
  }

  // ---------- 3D map look. Nick (2026-11-12): a photo draped over the hills looks like "an awkward 2D/3D in-between" in the
  // country. A shaded dark/light terrain was tried and dropped (Jason: "im not sure that this is actually any better"; it hid woods
  // vs fields). Jason chose "Satellite + topo option": 3D keeps the satellite photo by default, with the USGS topo map (green woods,
  // contours, water, road names) as an option. 2D always shows the photo. Saved on this phone as rid.look3d.
  S.look3d = store.get('look3d') === 'topo' ? 'topo' : 'sat';
  const topoOn = () => (S.mode3d && S.look3d === 'topo' && !GM.on) || S.offline;   // no data: the saved topo map, flat or 3D (offline-4)
  function applyLook() {
    if (!S.mapReady) return;
    try {
      map.setLayoutProperty('usgs', 'visibility', topoOn() ? 'visible' : 'none');
      applyLabels();   // the topo map has its own road and place names
      map.setSky({ 'sky-color': '#6f9fd8', 'horizon-color': '#d7e4f2', 'fog-color': '#d7e4f2', 'sky-horizon-blend': 0.5, 'horizon-fog-blend': 0.6, 'fog-ground-blend': 0.75, 'atmosphere-blend': 0.6 });
    } catch (e) { log('JS', 'map look: ' + e); }
  }
  function applyLabels() {
    if (!S.mapReady) return;
    for (const id of ['roads', 'places']) map.setLayoutProperty(id, 'visibility', S.settings.labels && !topoOn() && !GM.on ? 'visible' : 'none');
    GM.setLabels(S.settings.labels);
  }

  // ------------------------------------------------------------------ imagery: latest, Ohio leaf-off, history by date
  function tileXY(lat, lon, z) {
    const n = 2 ** z, x = Math.floor((lon + 180) / 360 * n);
    const y = Math.floor((1 - Math.log(Math.tan(rad(lat)) + 1 / Math.cos(rad(lat))) / Math.PI) / 2 * n);
    return [x, y];
  }
  const tileUrl = (tpl, z, x, y) => tpl.replace('{z}', z).replace('{y}', y).replace('{x}', x);
  const inOhio = (lat, lon) => lon >= OHIO[0] && lon <= OHIO[2] && lat >= OHIO[1] && lat <= OHIO[3];

  function setHist(h) {
    if (map.getLayer('hist')) map.removeLayer('hist');
    if (map.getSource('hist')) map.removeSource('hist');
    map.addSource('hist', { type: 'raster', tiles: [h.url], tileSize: 256, maxzoom: 19,
      attribution: 'Imagery © Esri World Imagery Wayback' + (h.provider ? ', ' + h.provider : '') });
    map.addLayer({ id: 'hist', type: 'raster', source: 'hist' }, 'usgs');
    applyLook();
  }
  function applyBase() {
    if (!S.mapReady) return;
    if (S.base === 'hist' && !S.hist) S.base = 'latest';
    const show = (id, on) => map.setLayoutProperty(id, 'visibility', on && !GM.on ? 'visible' : 'none');   // Google's rules: no other map with it
    show('bg', true); show('sat', true); show('osip', S.base === 'ohio');
    if (S.base === 'hist' && !GM.on) { if (!map.getLayer('hist') || S.histShown !== S.hist.url) { setHist(S.hist); S.histShown = S.hist.url; } }
    else if (map.getLayer('hist')) { map.removeLayer('hist'); map.removeSource('hist'); S.histShown = null; }
    markImagery();
  }
  function markImagery() {
    for (const b of document.querySelectorAll('#imagery [data-base]')) b.classList.toggle('on', S.base === b.dataset.base);
    for (const b of document.querySelectorAll('#imagery [data-num]')) b.classList.toggle('on', S.base === 'hist' && !!S.hist && S.hist.num === +b.dataset.num);
    for (const b of document.querySelectorAll('#imagery [data-look]')) b.classList.toggle('on', S.look3d === b.dataset.look);
  }

  let WB = null;
  async function wayback() {
    if (WB) return WB;
    const cfg = await (await fetch(IMG.wbCfg)).json();
    WB = Object.entries(cfg).map(([k, v]) => ({
      num: +k, rel: (v.itemTitle.match(/\d{4}-\d{2}-\d{2}/) || [''])[0], meta: v.metadataLayerUrl,
      url: v.itemURL.replace('{level}', '{z}').replace('{row}', '{y}').replace('{col}', '{x}'),
    })).filter(r => r.rel).sort((a, b) => b.rel.localeCompare(a.rel));
    return WB;
  }
  /** Capture date, resolution and provider of the photo under a point, from Esri's imagery metadata. */
  async function captureInfo(r, lat, lon, z) {
    // Metadata layer n covers map scales 106*2^(n-1) .. 106*2^n (layer 0 = 1.9 cm ... layer 6 = 1.2 m);
    // pick the one matching zoom z, then its neighbours.
    const scale = 591657527.59 / Math.pow(2, z);
    const L0 = Math.max(0, Math.min(13, Math.ceil(Math.log2(scale / 106))));
    for (const L of [L0, L0 - 1, L0 + 1].filter(n => n >= 0 && n <= 13)) {
      try {
        const u = `${r.meta}/${L}/query?geometry=${lon.toFixed(6)},${lat.toFixed(6)}&geometryType=esriGeometryPoint&inSR=4326` +
          '&spatialRel=esriSpatialRelIntersects&outFields=SRC_DATE2,SRC_RES,NICE_NAME,NICE_DESC&returnGeometry=false&f=json';
        const d = await (await fetch(u)).json();
        const a = d.features && d.features[0] && d.features[0].attributes;
        if (a) return { date: a.SRC_DATE2, res: a.SRC_RES, name: a.NICE_NAME, provider: a.NICE_DESC };
      } catch (e) { }
    }
    return {};
  }
  function describe(h) {
    const d = h.date ? new Date(h.date) : null, m = d ? d.getUTCMonth() + 1 : null;
    return {
      title: d ? d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : 'Published ' + h.rel,
      sub: [h.provider, h.name, h.res ? Math.round(h.res * 100) + ' cm' : null].filter(Boolean).join(' · '),
      leafOff: !!m && (m >= 11 || m <= 4),
    };
  }
  let histToken = 0;
  async function loadImagery() {
    const c = map.getCenter(), tok = ++histToken;
    const [tx, ty] = tileXY(c.lat, c.lng, 16);
    $('#imagery [data-thumb="latest"]').src = tileUrl(IMG.latest, 16, tx, ty);
    const [lx, ly] = tileXY(c.lat, c.lng, 15);
    $('#imagery [data-thumb="look-sat"]').src = tileUrl(IMG.latest, 15, lx, ly);
    $('#imagery [data-thumb="look-topo"]').src = tileUrl(IMG.usgs, 15, lx, ly);
    const oh = inOhio(c.lat, c.lng);
    const ohT = $('#imagery [data-thumb="ohio"]');
    ohT.style.visibility = oh ? '' : 'hidden';
    if (oh) ohT.src = tileUrl(IMG.ohio, 16, tx, ty);
    $('#cap-ohio').textContent = oh ? 'Statewide aerial photos (OSIP III, 2017–2024). Sharpest close-up; Ohio only.' : 'Only covers Ohio. Outside Ohio the latest satellite shows instead.';
    const box = $('#hist-list');
    box.innerHTML = '<div class="set-sub">Finding the photo dates for this spot…</div>';
    try {
      const rel = await wayback();
      const z = 17, [x, y] = tileXY(c.lat, c.lng, z), found = [];
      let i = 0, guard = 0;
      while (i < rel.length && found.length < 8 && guard++ < 20) {
        const tm = await (await fetch(`${IMG.wbMap}${rel[i].num}/${z}/${y}/${x}`)).json();
        if (tok !== histToken) return;
        if (!tm.data || tm.data[0] !== 1) break;
        const k = rel.findIndex(r => r.num === ((tm.select && tm.select[0]) || rel[i].num));
        const r = k >= 0 ? rel[k] : rel[i];
        if (!found.includes(r)) found.push(r);
        box.innerHTML = `<div class="set-sub">Finding the photo dates for this spot… ${found.length} found</div>`;
        i = (k >= 0 ? k : i) + 1;
      }
      const metas = await Promise.all(found.map(r => captureInfo(r, c.lat, c.lng, z)));
      if (tok !== histToken) return;
      // one row per real photo: drop releases that only re-published the same capture
      S.histList = [];
      found.forEach((r, j) => {
        const h = Object.assign({}, r, metas[j]), prev = S.histList[S.histList.length - 1];
        if (prev && h.date && prev.date === h.date) return;   // same capture (Maxar was renamed Vantor)
        S.histList.push(h);
      });
      if (S.histList[0]) {
        const t = describe(S.histList[0]);
        $('#cap-latest').innerHTML = `Taken ${esc(t.title)}${t.sub ? ' · ' + esc(t.sub) : ''} ${t.leafOff ? '<span class="pill leaf">LEAF-OFF</span>' : ''}`;
      }
      box.innerHTML = S.histList.length ? S.histList.map((h, j) => {
        const t = describe(h);
        return `<button class="img-opt" data-num="${h.num}"><img class="thumb" src="${tileUrl(h.url, 16, tx, ty)}" alt="">
          <div class="img-txt"><div class="set-name">${esc(t.title)}${j === 0 ? ' <span class="pill now">NEWEST</span>' : ''}${t.leafOff ? ' <span class="pill leaf">LEAF-OFF</span>' : ''}</div>
          <div class="set-sub">${esc(t.sub || 'Esri World Imagery')}</div></div><span class="radio"></span></button>`;
      }).join('') : '<div class="set-sub">No older imagery for this spot.</div>';
      markImagery();
    } catch (e) {
      if (tok === histToken) box.innerHTML = '<div class="set-sub">Could not load the imagery history (no internet?).</div>';
    }
  }

  // "Go to": every place of ours on the map, one tap away
  const goModal = $('#places');
  $('#btn-goto').addEventListener('click', () => {
    haptic();
    const pin = '<svg class="go-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="2"/><path d="M8.500 15.500a5 5 0 0 1 0-7M15.500 8.500a5 5 0 0 1 0 7M5.500 18.500a9.200 9.200 0 0 1 0-13M18.500 5.500a9.200 9.200 0 0 1 0 13"/></svg>';
    const row = (key, icon, name, sub) => `<button class="set go" ${key}>${icon}<div><div class="set-name">${esc(name)}</div>${sub ? `<div class="set-sub">${sub}</div>` : ''}</div></button>`;
    const part = (title, rows) => rows.length ? `<section class="set-card grp"><h3 class="grp-h">${title}</h3>${rows.join('')}</section>` : '';
    $('#places-list').innerHTML = part('My drone detectors', RIDmine.places().map(p => row(`data-goto="${esc(p.serial)}"`, pin, p.name, p.old ? `Last known place, ${p.old}` : '')))
      + part('My areas', RIDareas.all().map(a => row(`data-goto-area="${esc(a.id)}"`, RIDareas.thumb(a.points), a.name, RIDareas.size(a.points))))
      || '<div class="set-card"><p class="ar-none">Your drone detectors and areas are listed here once they are on the map.</p></div>';
    goModal.classList.remove('hidden'); $('#places-list').scrollTop = 0;
  });
  goModal.addEventListener('click', e => {
    const p = e.target.closest('[data-goto]'), a = e.target.closest('[data-goto-area]');
    if (!p && !a && e.target !== goModal && !e.target.closest('[data-close]')) return;
    goModal.classList.add('hidden'); if (!p && !a) return;
    haptic();
    const area = a && RIDareas.all().find(x => x.id === a.dataset.gotoArea);
    if (area) return toArea(RIDareas.box(area.points));
    if (!p) return;
    const at = RIDmine.places().find(x => x.serial === p.dataset.goto); if (!at) return;
    leaveHere(); around([at], 1.1 * MI, 900, false);   // and along with it when it drives
  });
  /** The map goes somewhere else: it follows nothing any more, and a card over it makes room. */
  function leaveHere() { S.homeDue = S.follow = false; S.fitted = true; home = null; if (camLocked()) setCam('free', true); if (S.sel || sheetOpen()) setSheet('mini'); }
  function toArea(b) { leaveHere(); map.easeTo({ ...viewOf([b[1], b[0], b[3], b[2]], 18), duration: 900 }); }

  const imgModal = $('#imagery');
  $('#btn-layers').addEventListener('click', () => { haptic(); markImagery(); imgModal.classList.remove('hidden'); imgModal.querySelector('.modal-body').scrollTop = 0; if (!GM.have) loadImagery(); });
  imgModal.addEventListener('click', e => {
    if (e.target === imgModal || e.target.closest('[data-close]')) { imgModal.classList.add('hidden'); return; }
    const lk = e.target.closest('[data-look]');
    if (lk) {
      S.look3d = lk.dataset.look; store.set('look3d', S.look3d); haptic(); markImagery(); applyLook();
      if (!S.mode3d) toast('Shows in 3D view (tap 3D)');
      return;
    }
    const b = e.target.closest('[data-base]'), h = e.target.closest('[data-num]');
    if (b) { S.base = b.dataset.base; }
    else if (h) {
      const it = S.histList.find(x => x.num === +h.dataset.num);
      if (!it) return;
      S.hist = { num: it.num, url: it.url, provider: it.provider || '' };
      S.base = 'hist';
      store.set('hist', S.hist);
    } else return;
    store.set('base', S.base);
    haptic();
    applyBase();
  });

  // ------------------------------------------------------------------ airspace (B/C/D/E) + airports, FAA open data
  const FAA = 'https://services6.arcgis.com/ssFJjBXIUyZDrSYZ/arcgis/rest/services/';
  const AV = { box: null, busy: false, airspace: [], airports: [] };
  const AV_LAYERS = ['sua-hatch', 'sua-line', 'sua-label', 'nofly-fill', 'nofly-line', 'nofly-label', 'stad-fill', 'stad-line', 'stad-label',
    'as-fill', 'as-E5', 'as-E', 'as-D', 'as-C', 'as-B', 'as-label', 'as-alt', 'ap-dot', 'hp-dot', 'ap-label', 'ap-label2'];
  const LAANC_LAYERS = ['laanc-fill', 'laanc-line', 'laanc-label'];
  const AS_COL = { B: '#3b82f6', C: '#d946ef', D: '#60a5fa', E: '#e879f9', E5: '#e879f9' };
  const SUA_NAME = { R: 'Restricted', P: 'Prohibited', W: 'Warning area', A: 'Alert area', MOA: 'MOA', D: 'Danger area' };
  const AVX = { laanc: store.get('laanc') !== false, stadiums: store.get('stadiums') !== false };
  function hatch(col) {   // diagonal hatching like a sectional chart
    const c = document.createElement('canvas'); c.width = c.height = 16;
    const g = c.getContext('2d'); g.strokeStyle = col; g.lineWidth = 2.2; g.beginPath();
    g.moveTo(-4, 20); g.lineTo(20, -4); g.moveTo(-4, 4); g.lineTo(4, -4); g.moveTo(12, 20); g.lineTo(20, 12); g.stroke();
    return g.getImageData(0, 0, 16, 16);
  }
  function addAviationLayers() {
    const f = k => ['==', ['get', 'k'], k];
    map.addImage('hatch-red', hatch('rgba(248,113,113,.75)'));
    map.addImage('hatch-org', hatch('rgba(251,146,60,.7)'));
    map.addImage('hatch-mag', hatch('rgba(232,121,249,.6)'));
    const halo = { 'text-halo-color': '#0a0d12', 'text-halo-width': 1.8 };
    // LAANC grid: the most a drone can be approved for in each square near an airport (FAA UAS facility maps)
    map.addLayer({ id: 'laanc-fill', type: 'fill', source: 'laanc', minzoom: 11, paint: {
      'fill-color': ['step', ['get', 'CEILING'], '#ef4444', 1, '#f97316', 101, '#eab308', 201, '#a3e635', 301, '#22c55e'],
      'fill-opacity': ['interpolate', ['linear'], ['zoom'], 11, 0.13, 15, 0.2] } });
    map.addLayer({ id: 'laanc-line', type: 'line', source: 'laanc', minzoom: 11, paint: { 'line-color': 'rgba(255,255,255,.4)', 'line-width': 0.7 } });
    map.addLayer({ id: 'laanc-label', type: 'symbol', source: 'laanc', minzoom: 11.5, layout: { 'text-field': ['to-string', ['get', 'CEILING']],
      'text-font': ['Open Sans Bold'], 'text-size': ['interpolate', ['linear'], ['zoom'], 11.5, 10, 15, 15] },
      paint: { 'text-color': '#ffffff', 'text-halo-color': 'rgba(0,0,0,.8)', 'text-halo-width': 1.5 } });
    // special use airspace: restricted / prohibited red hatch, warning / danger orange, MOA / alert magenta
    const red = ['match', ['get', 'TYPE_CODE'], ['P', 'R'], 1, 0];
    map.addLayer({ id: 'sua-hatch', type: 'fill', source: 'sua', paint: {
      'fill-pattern': ['match', ['get', 'TYPE_CODE'], ['P', 'R'], 'hatch-red', ['W', 'D'], 'hatch-org', 'hatch-mag'],
      'fill-opacity': ['interpolate', ['linear'], ['zoom'], 6, 0.35, 11, ['match', ['get', 'TYPE_CODE'], ['P', 'R'], 0.55, 0.3]] } });
    map.addLayer({ id: 'sua-line', type: 'line', source: 'sua', paint: {
      'line-color': ['match', ['get', 'TYPE_CODE'], ['P', 'R'], '#f87171', ['W', 'D'], '#fb923c', '#e879f9'],
      'line-width': ['case', ['==', red, 1], 2.6, 1.8] } });
    map.addLayer({ id: 'sua-label', type: 'symbol', source: 'sua', minzoom: 7.5, layout: { 'text-field': ['get', 'label'],
      'text-font': ['Open Sans Bold'], 'text-size': 11.5, 'text-max-width': 11 },
      paint: Object.assign({ 'text-color': ['match', ['get', 'TYPE_CODE'], ['P', 'R'], '#fecaca', ['W', 'D'], '#fed7aa', '#f5d0fe'] }, halo) });
    // drone no-fly: national security UAS restrictions (full and part time), prohibited areas, national defense TFRs
    map.addLayer({ id: 'nofly-fill', type: 'fill', source: 'nofly', filter: ['==', ['geometry-type'], 'Polygon'], paint: {
      'fill-color': ['match', ['get', 'kind'], 'nsufr-pt', '#f97316', '#ef4444'], 'fill-opacity': 0.2 } });
    map.addLayer({ id: 'nofly-line', type: 'line', source: 'nofly', paint: {
      'line-color': ['match', ['get', 'kind'], 'nsufr-pt', '#fb923c', '#f87171'], 'line-width': 2.2 } });
    map.addLayer({ id: 'nofly-label', type: 'symbol', source: 'nofly', minzoom: 9.5, layout: { 'text-field': ['get', 'label'],
      'text-font': ['Open Sans Bold'], 'text-size': 11, 'text-max-width': 10 },
      paint: Object.assign({ 'text-color': ['match', ['get', 'kind'], 'nsufr-pt', '#fed7aa', '#fecaca'] }, halo) });
    // stadiums: 3 NM / 3,000 ft no-drone ring during events
    map.addLayer({ id: 'stad-fill', type: 'fill', source: 'stadium', minzoom: 8, paint: { 'fill-color': '#f59e0b', 'fill-opacity': 0.06 } });
    map.addLayer({ id: 'stad-line', type: 'line', source: 'stadium', minzoom: 8, paint: { 'line-color': '#fbbf24', 'line-width': 1.6, 'line-dasharray': [2, 2] } });
    map.addLayer({ id: 'stad-label', type: 'symbol', source: 'stadium', minzoom: 10, layout: { 'text-field': ['get', 'label'],
      'text-font': ['Open Sans Bold'], 'text-size': 11, 'text-max-width': 10 }, paint: Object.assign({ 'text-color': '#fde68a' }, halo) });
    map.addLayer({ id: 'as-fill', type: 'fill', source: 'airspace', paint: {
      'fill-color': ['match', ['get', 'k'], 'B', '#2563eb', 'C', '#c026d3', 'D', '#2563eb', '#c026d3'],
      'fill-opacity': ['match', ['get', 'k'], 'B', 0.07, 'C', 0.07, 'D', 0.06, 'E', 0.04, 0] } });
    map.addLayer({ id: 'as-E5', type: 'line', source: 'airspace', filter: f('E5'), minzoom: 9, paint: { 'line-color': AS_COL.E5, 'line-width': 1, 'line-opacity': 0.35, 'line-dasharray': [1, 2] } });
    map.addLayer({ id: 'as-E', type: 'line', source: 'airspace', filter: f('E'), paint: { 'line-color': AS_COL.E, 'line-width': 1.6, 'line-opacity': 0.9, 'line-dasharray': [3, 2] } });
    map.addLayer({ id: 'as-D', type: 'line', source: 'airspace', filter: f('D'), paint: { 'line-color': AS_COL.D, 'line-width': 2, 'line-dasharray': [3, 2] } });
    map.addLayer({ id: 'as-C', type: 'line', source: 'airspace', filter: f('C'), paint: { 'line-color': AS_COL.C, 'line-width': 2.6 } });
    map.addLayer({ id: 'as-B', type: 'line', source: 'airspace', filter: f('B'), paint: { 'line-color': AS_COL.B, 'line-width': 2.6 } });
    map.addLayer({ id: 'as-label', type: 'symbol', source: 'airspace', filter: ['!=', ['get', 'k'], 'E5'], minzoom: 8.5,
      layout: { 'symbol-placement': 'line', 'symbol-spacing': 420, 'text-field': ['get', 'label'], 'text-font': ['Open Sans Bold'], 'text-size': 11.5, 'text-max-angle': 30 },
      paint: { 'text-color': ['match', ['get', 'k'], 'B', '#93c5fd', 'D', '#bfdbfe', '#f5d0fe'], 'text-halo-color': '#0a0d12', 'text-halo-width': 1.8 } });
    map.addLayer({ id: 'as-alt', type: 'symbol', source: 'airspace', minzoom: 8, filter: ['in', ['get', 'k'], ['literal', ['B', 'C', 'D']]],
      layout: { 'text-field': ['get', 'alt'], 'text-font': ['Open Sans Bold'], 'text-size': ['interpolate', ['linear'], ['zoom'], 8, 11, 12, 15], 'text-line-height': 1.05 },
      paint: { 'text-color': ['match', ['get', 'k'], 'C', '#f5d0fe', '#bfdbfe'], 'text-halo-color': '#0a0d12', 'text-halo-width': 2 } });
    map.addLayer({ id: 'ap-dot', type: 'circle', source: 'airports', filter: ['!=', ['get', 'kind'], 'heli'], paint: {
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 7, 3, 12, 6.5],
      'circle-color': ['match', ['get', 'kind'], 'public', '#38bdf8', '#94a3b8'],
      'circle-stroke-color': '#ffffff', 'circle-stroke-width': 1.6 } });
    map.addLayer({ id: 'hp-dot', type: 'circle', source: 'airports', filter: ['==', ['get', 'kind'], 'heli'], minzoom: 11, paint: {
      'circle-radius': 5, 'circle-color': '#f472b6', 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 1.4 } });
    const apLabel = { 'text-field': ['step', ['zoom'], ['get', 'code'], 11.5, ['concat', ['get', 'code'], '\n', ['get', 'NAME']]],
      'text-font': ['Open Sans Bold'], 'text-size': 11.5, 'text-offset': [0, 0.9], 'text-anchor': 'top', 'text-max-width': 12 };
    const apPaint = { 'text-color': '#e0f2fe', 'text-halo-color': '#0a0d12', 'text-halo-width': 1.8 };
    map.addLayer({ id: 'ap-label', type: 'symbol', source: 'airports', minzoom: 8, filter: ['==', ['get', 'kind'], 'public'], layout: apLabel, paint: apPaint });
    map.addLayer({ id: 'ap-label2', type: 'symbol', source: 'airports', minzoom: 11, filter: ['!=', ['get', 'kind'], 'public'], layout: apLabel, paint: apPaint });
  }
  const ftv = v => Number(v).toLocaleString('en-US');
  function asText(p) {
    if (p.k === 'E5') return 'Class E from 700 ft above ground';
    const lo = p.LOWER_CODE === 'SFC' || !p.LOWER_VAL ? 'surface' : ftv(p.LOWER_VAL) + ' ft' + (p.LOWER_CODE === 'MSL' ? ' MSL' : '');
    const hi = p.UPPER_VAL > 0 ? ftv(p.UPPER_VAL) + ' ft' + (p.UPPER_CODE === 'MSL' ? ' MSL' : '') : null;
    return `Class ${p.CLASS}${p.IDENT ? ' (' + p.IDENT + ')' : ''} · ${hi ? lo + ' to ' + hi : 'from ' + lo}`;
  }
  // The FAA layers come from one FAA ArcGIS account whose quota (6,000 request units a minute) is shared by every app in the
  // country that shows them; at busy times it answers "Too many requests" (429) to everyone, and the old loader then blanked the
  // no-fly layers and asked for all 8 again every 15 s. Now: every layer loaded is kept on the phone and reused (12 h, 1 h for
  // TFRs) with no FAA request; a layer the FAA refuses keeps what the map already shows; only the missing layers are asked for,
  // at most 3 requests at a time; and after a 429 the app waits 30 s, then 1, 2, 4 and at most 5 min before asking again.
  const FAA_FRESH_MS = 12 * 3600e3, FAA_KEEP_MS = 28 * 86400e3, FAA_MAX_RUN = 3;
  const FQ = { run: 0, wait: [] };
  async function faaQuery(svc, where, fields, b, extra) {
    if (FQ.run >= FAA_MAX_RUN) await new Promise(r => FQ.wait.push(r)); else FQ.run++;   // a finished request hands its slot on
    try {
      const sig = AbortSignal.timeout ? AbortSignal.timeout(25000) : undefined;   // a stuck request on weak LTE gives up and retries
      const r = await fetch(`${FAA}${svc}/FeatureServer/0/query?where=${encodeURIComponent(where)}&geometry=${b.join(',')}` +
        `&geometryType=esriGeometryEnvelope&inSR=4326&spatialRel=esriSpatialRelIntersects&outFields=${fields}&outSR=4326${extra || ''}&f=geojson`, { signal: sig });
      const j = await r.json().catch(() => null);
      if (r.status === 429 || (j && j.error && j.error.code === 429)) {
        const e = new Error('FAA busy: ' + JSON.stringify((j && j.error && j.error.details) || r.status).slice(0, 200)); e.busy = true; throw e;
      }
      if (!j || !j.features) throw new Error(JSON.stringify((j && j.error) || j || r.status).slice(0, 200));
      return j;
    } finally { const next = FQ.wait.shift(); if (next) next(); else FQ.run--; }
  }
  function faaBusy() {   // the FAA said "too many requests": wait longer each time it says it again (one round of refusals counts once)
    if (Date.now() >= (AV.coolUntil || 0)) {
      AV.fails = (AV.fails || 0) + 1;
      AV.coolUntil = Date.now() + Math.min(300e3, 30e3 * 2 ** (AV.fails - 1));
    }
    return Math.round((AV.coolUntil - Date.now()) / 1000);
  }
  // the phone's copy of each FAA layer: up to 6 areas per layer, newest first, dropped after 28 days
  const boxIn = (a, b) => a[0] >= b[0] && a[1] >= b[1] && a[2] <= b[2] && a[3] <= b[3];
  const covers = (h, view, level) => !!h && boxIn(view, h.box) && (h.level === level || h.level === 'detail');
  let faaDbP = null;
  function faaDb() {
    if (!faaDbP) faaDbP = new Promise(res => {
      try {
        const r = indexedDB.open('faa-airspace', 1);
        r.onupgradeneeded = () => r.result.createObjectStore('layers');
        r.onsuccess = () => res(r.result); r.onerror = () => res(null); r.onblocked = () => res(null);
      } catch (e) { res(null); }
    });
    return faaDbP;
  }
  async function faaCacheGet(key) {
    const db = await faaDb(); if (!db) return [];
    return new Promise(res => {
      try { const q = db.transaction('layers').objectStore('layers').get(key); q.onsuccess = () => res(Array.isArray(q.result) ? q.result : []); q.onerror = () => res([]); }
      catch (e) { res([]); }
    });
  }
  async function faaCachePut(key, ent) {
    const db = await faaDb(); if (!db) return;
    const now = Date.now(), old = await faaCacheGet(key);
    const list = [ent].concat(old.filter(o => now - o.t < FAA_KEEP_MS && !(boxIn(o.box, ent.box) && (o.level === ent.level || ent.level === 'detail')))).slice(0, 6);
    try { db.transaction('layers', 'readwrite').objectStore('layers').put(list, key); } catch (e) { log('AIRSPACE', 'could not keep a copy on the phone: ' + e); }
  }
  const AV_SRC = [
    { k: 'as', svc: 'Class_Airspace', fields: 'NAME,CLASS,LOCAL_TYPE,LOWER_VAL,LOWER_CODE,UPPER_VAL,UPPER_CODE,IDENT', simp: true,
      where: det => det ? "CLASS IN ('B','C','D','E')" : "CLASS IN ('B','C','D')" },
    { k: 'ap', svc: 'US_Airport', fields: 'IDENT,NAME,TYPE_CODE,PRIVATEUSE,ICAO_ID,ELEVATION,SERVCITY,STATE',
      where: det => det ? '1=1' : "PRIVATEUSE=0 AND TYPE_CODE='AD' AND ICAO_ID IS NOT NULL" },
    { k: 'sua', svc: 'Special_Use_Airspace', fields: 'NAME,TYPE_CODE,LOWER_VAL,LOWER_CODE,UPPER_VAL,UPPER_CODE,TIMESOFUSE,CITY,STATE', simp: true },
    { k: 'ns', svc: 'DoD_Mar_13', fields: 'Base,Facility,Reason,Floor,Ceiling,State', simp: true },
    { k: 'nspt', svc: 'Part_Time_National_Security_UAS_Flight_Restrictions', fields: 'Base,Facility,Reason,Floor,Ceiling,State,ACTIVETIME,ENDTIME', simp: true, fresh: 3600e3 },
    { k: 'pro', svc: 'Prohibited_Areas', fields: 'NAME,LOWER_VAL,LOWER_CODE,UPPER_VAL,UPPER_CODE', simp: true },
    { k: 'nda', svc: 'National_Defense_Airspace_TFR_Areas', fields: 'NAME,CITY,STATE,WKHR_RMK', simp: true, fresh: 3600e3 },
    { k: 'st', svc: 'Stadiums', fields: 'NAME,CITY,STATE', detOnly: true },
  ];
  AV.have = {};
  function avDraw(det) {   // draw whatever each layer has (loaded now, or the phone's copy)
    const F = k => (AV.have[k] && AV.have[k].features) || [];
    for (const g of F('sua')) {
      const p = g.properties, lo = p.LOWER_CODE === 'SFC' || !p.LOWER_VAL ? 'SFC' : ftv(p.LOWER_VAL), hi = p.UPPER_VAL > 0 ? ftv(p.UPPER_VAL) : '';
      p.label = `${p.NAME || SUA_NAME[p.TYPE_CODE] || ''}\n${hi ? lo + '–' + hi : lo}`;
      p.av = 'sua';
    }
    const nofly = [];
    for (const g of F('ns')) { const p = g.properties; p.kind = 'nsufr'; p.av = 'nofly'; p.label = 'NO DRONES\n' + (p.Facility || p.Base || ''); nofly.push(g); }
    for (const g of F('nspt')) { const p = g.properties; p.kind = 'nsufr-pt'; p.av = 'nofly'; p.label = 'NO DRONES (part time)\n' + (p.Facility || p.Base || ''); nofly.push(g); }
    for (const g of F('pro')) { const p = g.properties; p.kind = 'prohib'; p.av = 'nofly'; p.label = 'PROHIBITED\n' + (p.NAME || ''); nofly.push(g); }
    for (const g of F('nda')) { const p = g.properties; p.kind = 'nda'; p.av = 'nofly'; p.label = 'TFR\n' + (p.NAME || '').replace(/ NATIONAL DEFENSE AIRSPACE TFR/i, ''); nofly.push(g); }
    const ring = (lon, lat, m) => { const pts = []; for (let i = 0; i <= 72; i++) { const a = i / 72 * 2 * Math.PI;
      pts.push([lon + m * Math.sin(a) / (111320 * Math.cos(lat * Math.PI / 180)), lat + m * Math.cos(a) / 110540]); } return pts; };
    const stad = (det ? F('st') : []).filter(g => g.geometry && g.geometry.type === 'Point').map(g => ({ type: 'Feature',
      properties: Object.assign({}, g.properties, { av: 'stadium', label: (g.properties.NAME || 'Stadium') + '\n3 NM during events' }),
      geometry: { type: 'Polygon', coordinates: [ring(g.geometry.coordinates[0], g.geometry.coordinates[1], 5556)] } }));
    map.getSource('sua').setData(fc(F('sua')));
    map.getSource('nofly').setData(fc(nofly));
    map.getSource('stadium').setData(fc(stad));
    for (const f of F('as')) {
      const p = f.properties;
      p.k = p.LOCAL_TYPE === 'CLASS_E5' ? 'E5' : p.CLASS;
      const lo = p.LOWER_CODE === 'SFC' || !p.LOWER_VAL ? 'SFC' : ftv(p.LOWER_VAL), hi = p.UPPER_VAL > 0 ? ftv(p.UPPER_VAL) : '';
      p.label = `${p.CLASS}${p.IDENT ? ' ' + p.IDENT : ''}  ${hi ? lo + '–' + hi : lo}`;
      // sectional-style block: ceiling over floor in hundreds of feet MSL; class D shows its ceiling in brackets
      const lo100 = p.LOWER_CODE === 'SFC' || !p.LOWER_VAL ? 'SFC' : String(Math.round(p.LOWER_VAL / 100));
      p.alt = p.CLASS === 'D' ? (p.UPPER_VAL > 0 ? `[${Math.round(p.UPPER_VAL / 100)}]` : '') :
        p.UPPER_VAL > 0 ? `${Math.round(p.UPPER_VAL / 100)}\n${lo100}` : '';
      p.av = 'class';
    }
    for (const f of F('ap')) {
      const p = f.properties;
      p.kind = p.TYPE_CODE === 'HP' ? 'heli' : String(p.PRIVATEUSE) === '1' ? 'private' : 'public';
      p.code = p.ICAO_ID || p.IDENT || '';
    }
    AV.airspace = F('as'); AV.airports = F('ap');
    AV.box = AV.have.as ? AV.have.as.box : null;
    map.getSource('airspace').setData(fc(AV.airspace));
    map.getSource('airports').setData(fc(AV.airports));
  }
  function avRetry(ms) { clearTimeout(AV.retry); AV.retry = setTimeout(() => loadAviation(false), Math.max(50, ms)); }
  async function loadAviation(force) {
    if (!S.mapReady) return;
    // zoom 7+: everything (class E, private strips, heliports, stadiums); zoom 5-7: an overview (class B/C/D, special use,
    // no-fly zones, public airports) so a zoomed-out map is covered everywhere instead of showing one leftover patch; below 5: hidden
    const on = S.settings.airspace !== false, z = map.getZoom(), show = on && z >= 5;
    const vis = (id, v) => { if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', v ? 'visible' : 'none'); };
    for (const id of AV_LAYERS) vis(id, show && (!id.startsWith('stad') || AVX.stadiums));
    for (const id of LAANC_LAYERS) vis(id, on && AVX.laanc);
    if (on && AVX.laanc) loadLaanc(force);
    if (!show) return;
    if (AV.busy) { AV.again = true; return; }   // looked at again as soon as the running load finishes
    const level = z >= 7 ? 'detail' : 'overview', det = level === 'detail', now = Date.now();
    const bb = map.getBounds(), view = [bb.getWest(), bb.getSouth(), bb.getEast(), bb.getNorth()];
    const fresh = L => AV.have[L.k] && now - AV.have[L.k].t <= (L.fresh || FAA_FRESH_MS);
    const need = AV_SRC.filter(L => (det || !L.detOnly) && (force || !covers(AV.have[L.k], view, level) || !fresh(L)));
    if (!need.length) { avDraw(det); return; }
    // the same area failed a moment ago: wait for the retry already set instead of asking again on every map move
    if (!force && now < AV.nextTry && AV.tried && boxIn(view, AV.tried)) { avRetry(AV.nextTry - now); return; }
    const [w, s, e, n] = view, m = det ? 0.6 : 0.3, dx = Math.max(0.15, (e - w) * m), dy = Math.max(0.12, (n - s) * m);
    const box = [w - dx, s - dy, e + dx, n + dy].map(v => +v.toFixed(3));
    AV.busy = true; AV.again = false;
    let failed = 0, busy = false;
    try {
      // 1. the phone's copy first: shown at once, and a fresh one needs no FAA request at all
      const ask = [];
      for (const L of need) {
        let c = covers(AV.have[L.k], view, level) ? AV.have[L.k] : null;
        if (!c) {
          c = (await faaCacheGet('av.' + L.k)).find(o => covers(o, view, level) && now - o.t < FAA_KEEP_MS) || null;
          if (c) AV.have[L.k] = c;
        }
        if (!c || now - c.t > (L.fresh || FAA_FRESH_MS)) ask.push(L);
      }
      avDraw(det);
      // 2. the FAA, only for what the phone lacks, and not while it is answering "too many requests"
      if (ask.length && Date.now() >= (AV.coolUntil || 0)) {
        const simp = `&maxAllowableOffset=${det ? 0.0002 : 0.003}`;
        const res = await Promise.allSettled(ask.map(L => faaQuery(L.svc, L.where ? L.where(det) : '1=1', L.fields, box, L.simp ? simp : '')));
        const t = Date.now();
        res.forEach((r, i) => {
          const L = ask[i];
          if (r.status === 'fulfilled') { const ent = { box, level, t, features: r.value.features }; AV.have[L.k] = ent; faaCachePut('av.' + L.k, ent); }
          else { failed++; if (r.reason && r.reason.busy) busy = true; else log('AIRSPACE', `${L.svc} failed: ${r.reason}`); }
        });
        if (busy) log('AIRSPACE', `FAA server busy (too many requests): ${failed} of ${ask.length} layers kept as they were, next try in ${faaBusy()} s`);
        else if (!failed) AV.fails = 0;
        avDraw(det);
      } else failed = ask.length;   // still waiting out the FAA's "too many requests"
    } catch (err) { log('AIRSPACE', 'load failed: ' + err); failed = failed || 1; }
    AV.busy = false; AV.tried = box;
    // a layer that failed (weak signal, FAA busy) is not counted as loaded: tried again in 15 s, or when the FAA's wait is over
    if (failed) { AV.nextTry = Math.max(AV.coolUntil || 0, Date.now() + 15000); avRetry(AV.nextTry - Date.now()); }
    else { AV.nextTry = 0; if (AV.again) { AV.again = false; avRetry(50); } }
  }
  let avTimer = 0;
  map.on('moveend', () => { clearTimeout(avTimer); avTimer = setTimeout(() => loadAviation(false), 400); });
  // LAANC grid squares (only when zoomed in: ~0.9 km squares, thousands per county), kept on the phone like the layers above
  const LA = { box: null, t: 0, busy: false };
  async function loadLaanc(force) {
    if (!S.mapReady || map.getZoom() < 11) return;
    if (LA.busy) { LA.again = true; return; }
    const bb = map.getBounds(), view = [bb.getWest(), bb.getSouth(), bb.getEast(), bb.getNorth()], now = Date.now();
    if (!force && LA.box && boxIn(view, LA.box) && now - LA.t <= FAA_FRESH_MS) return;
    const [w, s, e, n] = view, dx = (e - w) * 0.35, dy = (n - s) * 0.35, box = [w - dx, s - dy, e + dx, n + dy].map(v => +v.toFixed(4));
    LA.busy = true;
    let retry = 0;
    try {
      let c = LA.box && boxIn(view, LA.box) ? { box: LA.box, t: LA.t } : null;
      if (!c) {
        c = (await faaCacheGet('laanc')).find(o => boxIn(view, o.box) && now - o.t < FAA_KEEP_MS) || null;
        if (c) { map.getSource('laanc').setData(fc(c.features)); LA.box = c.box; LA.t = c.t; }
      }
      if (!c || now - c.t > FAA_FRESH_MS) {
        if (Date.now() < (AV.coolUntil || 0)) retry = AV.coolUntil - Date.now();
        else {
          const d = await faaQuery('FAA_UAS_FacilityMap_Data', '1=1', 'CEILING,APT1_FAAID,APT1_NAME,APT1_LAANC', box, '&resultRecordCount=2000');
          for (const g of d.features) g.properties.av = 'laanc';
          map.getSource('laanc').setData(fc(d.features)); LA.box = box; LA.t = Date.now(); AV.fails = 0;
          faaCachePut('laanc', { box, level: 'detail', t: LA.t, features: d.features });
        }
      }
    } catch (err) {
      if (err.busy) { const s2 = faaBusy(); log('AIRSPACE', `LAANC: FAA server busy (too many requests), next try in ${s2} s`); retry = s2 * 1000; }
      else { log('AIRSPACE', 'LAANC load failed: ' + err); retry = 15000; }
    }
    LA.busy = false;
    if (retry) { clearTimeout(LA.retry); LA.retry = setTimeout(() => loadLaanc(false), retry); }
    else if (LA.again) { LA.again = false; setTimeout(() => loadLaanc(false), 50); }
  }

  // tap the map: what airspace is here
  function avLines(pt) {
    const lay = ids => ids.filter(id => map.getLayer(id) && map.getLayoutProperty(id, 'visibility') !== 'none');
    const hits = map.queryRenderedFeatures(pt, { layers: lay(['nofly-fill', 'sua-hatch', 'stad-fill', 'as-fill', 'laanc-fill']) });
    const out = [], seen = new Set(), dot = c => `<i style="background:${c}"></i>`;
    const add = (c, t) => { if (!seen.has(t)) { seen.add(t); out.push(dot(c) + t); } };
    const altOf = (lo, loC, hi, hiC) => { const l = loC === 'SFC' || !lo ? 'surface' : ftv(lo) + ' ft' + (loC === 'MSL' ? ' MSL' : '');
      return hi > 0 ? `${l} to ${ftv(hi)} ft${hiC === 'MSL' ? ' MSL' : ''}` : 'from ' + l; };
    for (const h of hits) {
      const p = h.properties;
      if (p.av === 'nofly') {
        if (p.kind === 'nsufr') add('#ef4444', `<b>No drones</b> · ${esc(p.Facility || p.Base)} (national security) · ${esc(p.Floor || 'surface')} to ${esc(p.Ceiling || '400 ft')}`);
        else if (p.kind === 'nsufr-pt') add('#f97316', `<b>No drones when active</b> · ${esc(p.Facility || p.Base)} (part-time national security)`);
        else if (p.kind === 'prohib') add('#ef4444', `<b>Prohibited</b> ${esc(p.NAME)} · ${altOf(p.LOWER_VAL, p.LOWER_CODE, p.UPPER_VAL, p.UPPER_CODE)}`);
        else add('#ef4444', `<b>TFR</b> ${esc(p.NAME)}${p.WKHR_RMK ? ' · ' + esc(p.WKHR_RMK) : ''}`);
      } else if (p.av === 'sua') add(p.TYPE_CODE === 'R' || p.TYPE_CODE === 'P' ? '#ef4444' : p.TYPE_CODE === 'W' || p.TYPE_CODE === 'D' ? '#f97316' : '#d946ef',
        `<b>${SUA_NAME[p.TYPE_CODE] || p.TYPE_CODE}</b> ${esc(p.NAME)} · ${altOf(p.LOWER_VAL, p.LOWER_CODE, p.UPPER_VAL, p.UPPER_CODE)}${p.TIMESOFUSE ? ' · ' + esc(p.TIMESOFUSE) : ''}`);
      else if (p.av === 'stadium') add('#f59e0b', `<b>Stadium</b> ${esc(p.NAME)} · no drones within 3 NM up to 3,000 ft from 1 h before to 1 h after events`);
      else if (p.av === 'laanc') add(p.CEILING > 0 ? '#a3e635' : '#ef4444', p.CEILING > 0 ? `<b>LAANC up to ${p.CEILING} ft</b> here${p.APT1_FAAID ? ' (' + esc(p.APT1_FAAID) + ')' : ''}` : `<b>LAANC 0 ft</b> here: needs a full FAA authorization`);
      else if (p.av === 'class' && p.k !== 'E5') add(AS_COL[p.k] || '#60a5fa', `<b>Class ${esc(p.CLASS)}</b>${p.IDENT ? ' ' + esc(p.IDENT) : ''} · ${altOf(p.LOWER_VAL, p.LOWER_CODE, p.UPPER_VAL, p.UPPER_CODE)}`);
    }
    return out;
  }
  function pip(lon, lat, ring) {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const xi = ring[i][0], yi = ring[i][1], xj = ring[j][0], yj = ring[j][1];
      if ((yi > lat) !== (yj > lat) && lon < (xj - xi) * (lat - yi) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }
  function airspaceAt(lat, lon) {
    return AV.airspace.filter(f => {
      const g = f.geometry; if (!g) return false;
      const polys = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
      return polys.some(p => pip(lon, lat, p[0]) && !p.slice(1).some(h => pip(lon, lat, h)));
    }).map(f => f.properties);
  }
  function airspaceSummary(lat, lon) {
    if (!AV.box) return null;
    const hits = airspaceAt(lat, lon), order = { B: 0, C: 1, D: 2, E: 3, E5: 4 };
    hits.sort((a, b) => order[a.k] - order[b.k]);
    const main = hits.filter(p => p.k !== 'E5');
    if (main.length) return main.map(asText).join(' · ');
    if (hits.length) return 'Class G at the surface · Class E from 700 ft above ground';
    return 'Class G (uncontrolled) at the surface';
  }

  // ------------------------------------------------------------------ wind (Open-Meteo, location rounded to ~1 km)
  const WIND = { data: null, at: 0, open: false };
  async function loadWind() {
    if (S.settings.wind === false) { $('#wind').classList.add('hidden'); return; }
    if (document.hidden) return;   // nobody is looking: the phone's place stays on the phone (wx-2)
    const p = me(), c = p ? [p.lat, p.lon] : S.mapReady ? [map.getCenter().lat, map.getCenter().lng] : null;
    if (!c) return;
    try {
      const u = `https://api.open-meteo.com/v1/forecast?latitude=${c[0].toFixed(2)}&longitude=${c[1].toFixed(2)}` +
        '&current=wind_speed_10m,wind_direction_10m,wind_gusts_10m,temperature_2m' +
        '&hourly=wind_speed_120m,wind_direction_120m,wind_speed_10m,precipitation_probability' +
        '&forecast_hours=13&wind_speed_unit=mph&temperature_unit=fahrenheit&timezone=auto';
      const d = await (await fetch(u)).json();
      if (!d.current) throw new Error('no current weather');
      WIND.data = d; WIND.at = Date.now();
      renderWind();
    } catch (e) { log('WIND', 'load failed: ' + e); }
  }
  function renderWind() {
    const el = $('#wind'), d = WIND.data;
    if (!d || S.settings.wind === false) { el.classList.add('hidden'); return; }
    el.classList.remove('hidden');
    const c = d.current, from = c.wind_direction_10m, spd = Math.round(c.wind_speed_10m), gust = Math.round(c.wind_gusts_10m);
    const b = S.mapReady ? map.getBearing() : 0;
    RIDfacing.turn($('#wind-rose'), -b);
    RIDfacing.turn($('#wind-arrow'), from + 180);   // arrow points the way the wind is blowing
    $('#wind-spd').textContent = spd;
    $('#wind-sub').textContent = spd < 1 ? 'Calm' : `from ${compass(from)} ${Math.round(from)}°`;   // gusts and the next 12 hours live in the opened view
    const h = d.hourly || {}, s120 = h.wind_speed_120m && h.wind_speed_120m[0], d120 = h.wind_direction_120m && h.wind_direction_120m[0];
    const mins = Math.round((Date.now() - WIND.at) / 60000);
    // the next 12 hours, every 2 hours: wind, and the rain chance when it is 30% or more (cloud cover removed 2026-11-18,
    // Jason: "I want the whole cloud cover option gone")
    const n = (h.wind_speed_10m || []).length, pct = (a, i) => a && a[i] != null ? Math.round(a[i]) : null;
    let strip = '';
    for (let i = 0; i < Math.min(n, 13); i += 2) {
      const t = new Date(h.time[i]), lbl = i === 0 ? 'Now' : t.toLocaleTimeString('en-US', { hour: 'numeric' }).replace(':00', '').replace(' AM', 'a').replace(' PM', 'p');
      const rain = pct(h.precipitation_probability, i), w = pct(h.wind_speed_10m, i);
      strip += `<div class="wc"><em>${lbl}</em><b>${w == null ? '—' : w}</b><span>mph</span>${rain >= 30 ? `<span class="wc-rain">${rain}% rain</span>` : ''}</div>`;
    }
    $('#wind-more').innerHTML = (gust > spd ? `Gusts <b>${gust} mph</b><br>` : '') + (s120 != null ? `At 400 ft: <b>${Math.round(s120)} mph</b> from ${compass(d120)} ${Math.round(d120)}°<br>` : '') +
      (strip ? `<div class="wc-strip">${strip}</div>` : '') +
      `<div class="wind-upd">${Math.round(c.temperature_2m)}°F · Open-Meteo · updated ${mins < 1 ? 'just now' : mins + ' min ago'}</div>`;
    $('#wind-more').classList.toggle('hidden', !WIND.open);
    el.classList.toggle('open', WIND.open);
  }
  $('#wind').addEventListener('click', () => { WIND.open = !WIND.open; haptic(); renderWind(); });
  map.on('rotate', () => { if (WIND.data) renderWind(); });
  setInterval(loadWind, 10 * 60 * 1000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden && WIND.asked && Date.now() - WIND.at >= 10 * 60 * 1000) loadWind(); });


  // tap the map: the airspace at that spot, on a card with an X to close it
  // (the moving-clouds layer and its cloud-cover card were removed 2026-11-18, Jason: "the cloud feature ... is actually
  // kind of useless on this app, and it's taking up room")
  let spotPop = null;
  function spotCard(ll, lines) {
    if (spotPop) spotPop.remove();
    // the X in the top-right corner closes the card (Jason: "just have an X at the top right hand corner")
    const html = '<button class="cp-x" aria-label="Close">✕</button>' +
      `<div class="ip">${lines.map(l => `<div class="ip-row">${l}</div>`).join('')}</div>`;
    // card sits on a stem above the spot (below it near the top of the screen), leaning away from the screen edges
    const pt = map.project(ll), W = window.innerWidth, up = pt.y > S.safeTop + 330;
    const side = pt.x < W * 0.34 ? '-left' : pt.x > W * 0.66 ? '-right' : '', anchor = (up ? 'bottom' : 'top') + side;
    const offset = { [anchor]: [side === '-left' ? -24 : side === '-right' ? 24 : 0, up ? -52 : 52] };
    const pop = spotPop = new maplibregl.Popup({ closeButton: false, closeOnClick: false, className: 'cloud-pop', anchor, offset, maxWidth: '280px' })
      .setLngLat(ll).setHTML(html).addTo(map);
    pop.getElement().addEventListener('click', ev => {
      if (!ev.target.closest('.cp-x')) return;
      ev.stopPropagation(); haptic(); pop.remove(); if (spotPop === pop) { spotPop = null; PARCELS.untap(); }
    });
  }
  // airspace extras in the layers sheet
  $('#laanc-toggle').checked = AVX.laanc; $('#stadium-toggle').checked = AVX.stadiums;
  $('#laanc-toggle').addEventListener('change', e => { AVX.laanc = e.target.checked; store.set('laanc', AVX.laanc); haptic(); loadAviation(true);
    if (AVX.laanc && map.getZoom() < 11) toast('Zoom in near an airport to see the LAANC ceiling squares', 3500); });
  $('#stadium-toggle').addEventListener('change', e => { AVX.stadiums = e.target.checked; store.set('stadiums', AVX.stadiums); haptic(); loadAviation(true); });

  // ------------------------------------------------------------------ toast, problem log, report
  let toastTimer = 0;
  function toast(html, ms) {
    const t = $('#toast');
    t.innerHTML = html; t.classList.remove('hidden');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.add('hidden'), ms || 4000);
  }
  function log(tag, msg) { try { if (A && A.log) A.log(tag, String(msg)); else console.warn(tag, msg); } catch (e) { } }
  window.addEventListener('error', e => log('JS', `${e.message} (${(e.filename || '').split('/').pop()}:${e.lineno})`));
  window.addEventListener('unhandledrejection', e => log('JS', 'promise: ' + (e.reason && e.reason.message || e.reason)));
  $('#btn-report').addEventListener('click', () => {   // reports.js does the rest
    haptic();
    if (!A) { toast('Reports go out from the phone app only.'); return; }
    $('#settings').classList.add('hidden');   // close Settings first so the picture shows the map
    setTimeout(() => { toast('Taking a picture of the screen…', 1500); setTimeout(() => A.report(''), 150); }, 450);
  });

  // ------------------------------------------------------------------ markers
  // In 3D the drone is the same detailed icon as in 2D, laid back with the map's tilt so it reads as a drone seen from the side
  // and above (Jason 2026-11-11: in 3D "the drones just look super generic and don't look as good as they do when you're in 2-D")
  function turnDrone(m, b) {
    if (m.hd != null || S.mode3d) RIDfacing.turn(m.img, (m.hd || 0) - b, S.mode3d ? `perspective(380px) rotateX(${Math.round(Math.min(72, map.getPitch()))}deg) ` : '');
  }
  function rotateMarkers() {
    const b = map.getBearing();
    for (const m of mk.drone.values()) turnDrone(m, b);
    for (const m of mk.ac.values()) if (m.hd != null) RIDfacing.turn(m.img, m.hd - b);
  }

  function droneMarker(d) {
    let m = mk.drone.get(d.id);
    if (!m) {
      const el = document.createElement('div');
      el.className = 'm-drone';
      el.innerHTML = `<div class="ring"></div><div class="dwrap">${DRONE_SVG}</div><div class="dot3d"></div><div class="tag"></div>`;
      el.addEventListener('click', e => { e.stopPropagation(); select('drone', d.id, true); });
      m = { el, img: el.querySelector('.dwrap'), tag: el.querySelector('.tag') };
      m.marker = new maplibregl.Marker({ element: el, anchor: 'center' }).setLngLat([d.lon, d.lat]).addTo(map);
      mk.drone.set(d.id, m);
    }
    return m;
  }
  function pilotMarker(d) {
    let m = mk.pilot.get(d.id);
    if (!m) {
      const el = document.createElement('div');
      el.className = 'm-pilot';
      el.innerHTML = `<div class="pin">${ICON.pilotFig}</div><div class="tag"></div>`;
      el.addEventListener('click', e => { e.stopPropagation(); select('drone', d.id, false); flyTo(d.pilotLat, d.pilotLon, 16); });
      m = { el, tag: el.querySelector('.tag') };
      // feet on the pilot's spot (the figure stands up from it, also when the map is tilted)
      m.marker = new maplibregl.Marker({ element: el, anchor: 'bottom', offset: [0, 2] }).setLngLat([d.pilotLon, d.pilotLat]).addTo(map);
      mk.pilot.set(d.id, m);
    }
    return m;
  }
  function acMarker(a) {
    let m = mk.ac.get(a.hex);
    if (!m) {
      const el = document.createElement('div');
      el.className = 'm-ac';
      el.innerHTML = '<img alt=""><div class="tag"></div>';
      el.addEventListener('click', e => { e.stopPropagation(); select('ac', a.hex, false); });
      m = { el, img: el.querySelector('img'), tag: el.querySelector('.tag'), src: '' };
      m.marker = new maplibregl.Marker({ element: el, anchor: 'center' }).setLngLat([a.lon, a.lat]).addTo(map);
      mk.ac.set(a.hex, m);
    }
    return m;
  }
  function prune(store, keep) {
    for (const [k, m] of store) if (!keep.has(k)) { m.marker.remove(); store.delete(k); }
  }

  function updToPilot() {
    const p = me(), src = map.getSource('topilot'); if (!src) return;
    const d = selDrone() || (S.heroId && S.st ? S.st.drones.find(x => x.id === S.heroId) : null);
    const show = p && d && hasPilot(d) && !gone(d) && dist(p.lat, p.lon, d.pilotLat, d.pilotLon) <= 50 * MI;   // from another state it only crosses the map
    const key = show ? [p.lat.toFixed(5), p.lon.toFixed(5), d.pilotLat.toFixed(5), d.pilotLon.toFixed(5), dcol(d)].join() : '';
    if (key === S.toPilotKey) return;
    S.toPilotKey = key;
    src.setData(show ? { type: 'Feature', properties: { color: dcol(d) }, geometry: { type: 'LineString', coordinates: [[p.lon, p.lat], [d.pilotLon, d.pilotLat]] } } : EMPTY);
  }
  function renderMap() {
    if (!S.mapReady) return;
    updToPilot();
    const st = S.st, b = map.getBearing();
    // me
    const p = me();
    if (p) {
      if (!mk.me) {
        const el = document.createElement('div');
        el.className = 'm-me';
        el.innerHTML = '<div class="cone"></div><div class="core"></div>';
        // lies flat on the map like a navigation-app blue dot, so the heading cone reads in 2D and 3D
        mk.me = { el, cone: el.querySelector('.cone'), marker: new maplibregl.Marker({ element: el, anchor: 'center', pitchAlignment: 'map', rotationAlignment: 'map' }).setLngLat([p.lon, p.lat]).addTo(map) };
      }
      mk.me.marker.setLngLat([p.lon, p.lat]);
      mk.me.cone.style.display = p.heading == null ? 'none' : '';
      if (p.heading != null) RIDfacing.turn(mk.me.cone, p.heading);
      map.getSource('meacc').setData(fc(p.acc && p.acc > 12 ? [poly(ring(p.lat, p.lon, p.acc, 40), {})] : []));
    }
    // drones, pilots, trails, links
    const keepD = new Set(), keepP = new Set(), trailLive = [], trailOld = [], links = [];
    for (const d of st.drones) {
      if (!hasPos(d) || gone(d)) continue;
      const live = isLive(d), sel = S.kind === 'drone' && S.sel === d.id;
      keepD.add(d.id);
      const m = droneMarker(d);
      m.marker.setLngLat([d.lon, d.lat]);
      m.el.classList.toggle('live', live);
      m.el.classList.toggle('stale', !live);
      m.el.classList.toggle('sel', sel);
      m.el.classList.toggle('flat', S.mode3d);
      m.el.classList.toggle('model3d', S.mode3d && DRONES3D.ok);   // the 3D model replaces the icon (still the tap target)
      m.el.style.zIndex = sel ? 6 : live ? 4 : 2;   // over pilots and aircraft (1), which are over drone detectors (0)
      setIcon(m.img, d, m.el);
      m.hd = iconHeading(d);
      turnDrone(m, b);
      const tag = `<b>${esc(shortName(d))}</b> · ${ft(d.height)} ft`;
      if (m.tag.innerHTML !== tag) m.tag.innerHTML = tag;
      m.el.style.setProperty('--dc', dcol(d));
      const sp = smoothPath(d);
      if (sp && sp.coords.length > 1) (live ? trailLive : trailOld).push({ type: 'Feature', properties: { ci: ci(d), glow: dcol(d), dim: shade(dcol(d), 0.72) }, geometry: { type: 'LineString', coordinates: sp.coords } });
      if (hasPilot(d)) {
        keepP.add(d.id);
        const pm = pilotMarker(d);
        pm.marker.setLngLat([d.pilotLon, d.pilotLat]);
        pm.el.classList.toggle('stale', !live);
        pm.el.style.setProperty('--dc', dcol(d));
        const pt = st.drones.filter(hasPilot).length > 1 ? `Pilot · ${esc(shortName(d))}` : 'Pilot';
        if (pm.tag.innerHTML !== pt) pm.tag.innerHTML = pt;
        if (live) links.push({ type: 'Feature', properties: { color: dcol(d) }, geometry: { type: 'LineString', coordinates: [[d.pilotLon, d.pilotLat], [d.lon, d.lat]] } });
      }
    }
    prune(mk.drone, keepD);
    prune(mk.pilot, keepP);
    map.getSource('trail').setData(fc(trailLive));
    map.getSource('trailold').setData(fc(trailOld));
    map.getSource('links').setData(fc(links));
    // aircraft
    const keepA = new Set(), airTrails = [];
    if (S.settings.aircraft) {
      for (const a of st.aircraft || []) {
        if (a.ground) continue;
        keepA.add(a.hex);
        const m = acMarker(a), heli = a.cat === 'A7';
        m.marker.setLngLat([a.lon, a.lat]);
        m.el.classList.toggle('heli', heli);
        const src = heli ? 'img/heli.png' : 'img/plane.png';
        if (m.src !== src) { m.img.src = src; m.src = src; }
        m.hd = a.track;
        if (a.track != null) RIDfacing.turn(m.img, a.track - b);
        const tag = `${esc(a.flight || a.reg || a.hex.toUpperCase())} · ${a.altFt != null ? Math.round(a.altFt).toLocaleString('en-US') + ' ft' : '—'}`;
        if (m.tag.innerHTML !== tag) m.tag.innerHTML = tag;
        if (a.trail && a.trail.length > 1) airTrails.push({ type: 'Feature', properties: { color: heli ? '#fbbf24' : '#7dd3fc' }, geometry: { type: 'LineString', coordinates: a.trail } });
      }
    }
    prune(mk.ac, keepA);
    map.getSource('airtrails').setData(fc(airTrails));
    drawDetectors();
    render3d();
  }
  /** The drone detectors whose location is switched on (manage-13). Ones closer together than their icons are wide share one icon. */
  const glide = RIDglide();
  function drawDetectors() {
    const groups = [], keep = new Set(), near = 44 * iconSize(), places = window.RIDmine ? RIDmine.places() : [];
    for (const p of places) glide.to(p.serial, p);
    glide.keep(new Set(places.map(p => p.serial)));
    for (const p of places) {
      const at = map.project([p.lon, p.lat]), g = groups.find(g => Math.hypot(g.at.x - at.x, g.at.y - at.y) < near);
      if (g) g.all.push(p); else groups.push({ at, all: [p] });
    }
    for (const { all } of groups) {
      const p = all[0], id = p.serial; keep.add(id);
      let m = mk.det.get(id);
      if (!m) {
        const el = document.createElement('div');
        el.className = 'm-det'; el.setAttribute('role', 'button');
        el.innerHTML = '<img src="img/map-mark.svg" alt=""><div class="tag"></div>';
        const scan = document.createElement('div'); scan.className = 'm-scan'; scan.innerHTML = '<i></i>';
        m = { el, tag: el.querySelector('.tag'), scan };
        m.radar = new maplibregl.Marker({ element: scan, anchor: 'center', pitchAlignment: 'map', rotationAlignment: 'map', subpixelPositioning: true }).setLngLat([p.lon, p.lat]).addTo(map);   // flat on the ground, under every icon
        el.addEventListener('click', e => { e.stopPropagation(); openDetectors(m.all); });
        m.marker = new maplibregl.Marker({ element: el, anchor: 'center', subpixelPositioning: true }).setLngLat([p.lon, p.lat]).addTo(map);
        mk.det.set(id, m);
      }
      m.all = all;
      m.wide = all.reduce((a, b) => (b.far || 0) > (a.far || 0) ? b : a);
      const text = all.length > 2 ? `${all.length} drone detectors` : all.map(p => p.name + (p.old ? ` · ${p.old}` : '')).join(', ');
      const lost = all.every(q => q.lost === p.lost) ? p.lost : '', from = all.every(q => q.from === p.from) ? p.from : '', far = all.length === 1 && p.far ? `Heard to ${RIDplace.say(p.far)}` : '';
      const said = [text, lost, from, far].filter(Boolean).join('. ');
      if (m.text !== said) { m.text = said; m.tag.innerHTML = esc(text) + (lost && `<small class="lost">${lost.replace(', ', ',<br>')}</small>`) + (from && `<small>${from}</small>`) + (far && `<small>${far}</small>`); m.el.setAttribute('aria-label', said); }
      m.el.classList.toggle('stale', !all.some(p => p.on));
      m.scan.classList.toggle('on', all.some(p => p.on));
    }
    for (const [k, m] of mk.det) if (!keep.has(k)) m.radar.remove();
    prune(mk.det, keep);
    slide(true); placeNames();
  }
  /** Each icon and its radar where it is on its way right now, with every picture until it is there. */
  let sliding = 0, ringsAt = 0;
  function slide(all) {
    cancelAnimationFrame(sliding); sliding = 0;
    for (const m of mk.det.values()) {
      const a = glide.at(m.all[0].serial), b = glide.at(m.wide.serial);
      m.marker.setLngLat([a.lon, a.lat]); m.radar.setLngLat([b.lon, b.lat]);
    }
    const on = mk.det.size && glide.left(), t = performance.now();
    if (all === true || !on || t - ringsAt > 200) { ringsAt = t; sizeRadar(); }   // the rings are drawn anew for each step: 5 a second is enough
    if (on) sliding = requestAnimationFrame(slide);
  }
  /** Each name goes under its icon, or on another side when it would cover another icon or name there. No room anywhere: it waits
   *  until you zoom in. */
  function placeNames() {
    const all = [...mk.det.values()].map(m => ({ m, at: map.project(m.marker.getLngLat()), w: m.tag.offsetWidth, h: m.tag.offsetHeight }));
    const z = iconSize(), X = 17 * z, Y = 21 * z, under = 22 * z + 1, beside = 20 * z;
    const taken = all.map(({ at }) => [at.x - X, at.y - Y, at.x + X, at.y + Y]);
    for (const { m, at: { x, y }, w, h } of all) {
      const at = { under: [x - w / 2, y + under, x + w / 2, y + under + h], over: [x - w / 2, y - under - h, x + w / 2, y - under], right: [x + beside, y - h / 2, x + beside + w, y + h / 2], left: [x - beside - w, y - h / 2, x - beside, y + h / 2] };
      const side = all.length < 2 ? 'under' : Object.keys(at).find(k => !taken.some(t => at[k][0] < t[2] && at[k][2] > t[0] && at[k][1] < t[3] && at[k][3] > t[1]));
      if (side) taken.push(at[side]);
      m.el.dataset.name = side || 'none';
    }
  }
  /** The radar around each one is as big on the map as the farthest it has heard a drone, and a mile until it has heard one farther
   *  out than that (manage-14). Wider than the screen, only its ring is left. */
  const reach = p => Math.max(MI, p.far || 0);
  let reachKey = '';
  function sizeRadar() {
    if (!mk.det.size && !reachKey) return;
    const perPx = 78271.517 / 2 ** map.getZoom(), rings = [], most = 1.2 * Math.max(mapBox.clientWidth, mapBox.clientHeight);
    for (const m of mk.det.values()) {
      const r = reach(m.wide) / (perPx * Math.cos(rad(m.wide.lat)));
      m.scan.style.width = m.scan.style.height = 2 * Math.min(r, most) + 'px'; m.scan.classList.toggle('over', r > most);
      for (const p of m.all) { const at = glide.at(p.serial); rings.push({ lat: at.lat, lon: at.lon, far: p.far, on: p.on }); }
    }
    const key = rings.map(p => [p.lat, p.lon, p.far, p.on].join()).join(';');
    if (key === reachKey) return;
    reachKey = key;
    map.getSource('reach').setData(fc(rings.map(p => poly(ring(p.lat, p.lon, reach(p), 120), { on: p.on }))));
  }
  map.on('zoom', () => { if (S.mapReady) sizeRadar(); });
  map.on('zoomend', () => { if (S.mapReady && mk.det.size) drawDetectors(); });

  // ------------------------------------------------------------------ camera
  function flyTo(lat, lon, zoom) {
    if (camLocked()) setCam('free', true);   // else the locked camera takes the map straight back to its drone
    map.easeTo({ center: [lon, lat], zoom: Math.max(map.getZoom(), zoom || 15), duration: 900, padding: pad() });
  }
  /** Where the map has to stand to show these corners in the part no card covers. MapLibre's own fitBounds adds this margin to the one
   *  the map already has, so after another move it had no room left and did nothing. */
  function viewOf([west, south, east, north], maxZoom = 22) {
    const a = maplibregl.MercatorCoordinate.fromLngLat([west, north]), b = maplibregl.MercatorCoordinate.fromLngLat([east, south]);
    const p = pad(), W = Math.max(120, mapBox.clientWidth - p.left - p.right), H = Math.max(ALL.on && !S.rp ? 60 : 120, mapBox.clientHeight - p.top - p.bottom);
    return { center: new maplibregl.MercatorCoordinate((a.x + b.x) / 2, (a.y + b.y) / 2).toLngLat(), zoom: Math.min(maxZoom, Math.log2(Math.min(W / (b.x - a.x), H / (b.y - a.y)) / 512)), padding: p };
  }
  function fitAll(onlyLive, withMe = true) {
    const st = S.st; if (!st) return;
    const pts = [];
    for (const d of st.drones) {
      if (!hasPos(d) || (onlyLive && !isLive(d)) || gone(d)) continue;
      pts.push([d.lon, d.lat]);
      if (hasPilot(d)) pts.push([d.pilotLon, d.pilotLat]);
    }
    const p = withMe && me(); if (p) pts.push([p.lon, p.lat]);
    if (!pts.length) return false;
    if (pts.length === 1) { map.easeTo({ center: pts[0], zoom: 15, duration: 800, padding: pad() }); return true; }
    const bb = pts.reduce((b, q) => [Math.min(b[0], q[0]), Math.min(b[1], q[1]), Math.max(b[2], q[0]), Math.max(b[3], q[1])], [180, 90, -180, -90]);
    map.easeTo({ ...viewOf(bb, 16), bearing: 0, duration: 900 });
    return true;
  }
  // ---------- the map opens on the drone detectors, not on the phone (manage-13): the 33 miles around one, or all of
  // several and never closer than that. The same each time the app comes back, until the map is moved or something is opened.
  const OPEN_M = 33 * MI;
  let home = null;      // the map stands on this and goes along with it: { key, auto (the opening view), m, all, cam }, or { one, off }: one kept at this spot of the screen
  S.homeDue = true;     // go there with the next state from the phone app
  function viewAround(all, m) {
    const la = all.map(p => p.lat), lo = all.map(p => p.lon), mid = a => (Math.min(...a) + Math.max(...a)) / 2, half = a => (Math.max(...a) - Math.min(...a)) / 2;
    const lat = mid(la), lon = mid(lo), h = Math.max(m / M_LAT, half(la)), w = Math.max(m / (111320 * Math.cos(rad(lat))), half(lo));
    return viewOf([lon - w, lat - h, lon + w, lat + h]);
  }
  function around(all, m, ms, auto) {
    S.homeDue = false; S.fitted = true; S.follow = false;
    const view = viewAround(all, m);
    home = { key: all.map(p => p.serial).join(), auto, m, all, cam: null, aim: view };
    map.easeTo({ ...view, duration: ms }, { home: true });
  }
  const px = (a, b) => { const p = map.project(a), q = map.project(b); return Math.hypot(p.x - q.x, p.y - q.y); };
  const moved = () => { const c = home.cam; return !c || px(c.center, map.getCenter()) > 4 || Math.abs(c.zoom - map.getZoom()) > .02; };
  let byHand = false, along = 0;   // moved by hand right now; until when the map goes along by itself
  map.on('movestart', e => { if (e.originalEvent) { S.homeDue = false; ALL.moved = byHand = true; } });
  map.on('moveend', e => {
    if (e.home) { if (home) home.cam = { center: map.getCenter(), zoom: map.getZoom() }; return; }
    const hand = byHand; byHand = false;
    if (home && !moved()) return;
    home = hand ? keepOne() : null;
  });
  map.on('resize', () => { if (home) refit(); });
  function refit() { if (home.one) goAlong(0); else around(home.all, home.m, 0, home.auto); }
  /** Moved or zoomed by hand with a drone detector still in the middle part of the screen: the map keeps it at that spot of the screen as it drives. */
  function keepOne() {
    if (S.sel || S.want || S.rp || ALL.on || !window.RIDmine || RIDareas.drawing() || camLocked()) return null;
    const c = map.project(map.getCenter()), most = Math.min(mapBox.clientWidth, mapBox.clientHeight) / 3;
    const near = RIDmine.places().map(p => { const at = glide.at(p.serial) || p, q = map.project([at.lon, at.lat]); return { one: p.serial, off: [q.x - c.x, q.y - c.y] }; })
      .sort((a, b) => Math.hypot(...a.off) - Math.hypot(...b.off))[0];
    return near && Math.hypot(...near.off) < most ? { ...near, cam: { center: map.getCenter(), zoom: map.getZoom() } } : null;
  }
  /** Along with what the map stands on, in step with its icon. */
  function goAlong(ms) {
    if (home.one) {
      const p = RIDmine.places().find(p => p.serial === home.one); if (!p) { home = null; return; }
      const to = { lng: p.lon, lat: p.lat };
      if (ms !== 0 && home.aim && px(home.aim.center, to) < .5) return;
      home.aim = { center: to };
      return ease({ center: to, offset: home.off }, ms ?? glide.left([p.serial]));
    }
    const by = new Map(RIDmine.places().map(p => [p.serial, p])), all = home.all.map(p => by.get(p.serial)).filter(Boolean);
    if (!all.length) { home = null; return; }
    const view = viewAround(all, home.m); home.all = all;
    if (px(home.aim.center, view.center) < 2 && Math.abs(home.aim.zoom - view.zoom) < .01) return;   // seen from this far it hardly moves: in steps of 2 px
    home.aim = view; ease(view, glide.left(all.map(p => p.serial)));
  }
  function ease(view, ms) {
    ms = ms ? Math.max(300, ms) : 0; along = performance.now() + ms;
    map.easeTo({ ...view, duration: ms, easing: t => t }, { home: true });
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) S.homeDue = !S.sel && !S.rp; });
  /** With every state: to the opening view when it is due, and along with the drone detectors as they drive (manage-13). */
  function openingView() {
    if (S.sel || S.want || !window.RIDmine || RIDareas.drawing()) return;
    const all = RIDmine.places();
    if (S.homeDue) { if (all.length) around(all, OPEN_M, S.fitted ? 900 : 0, true); return; }
    if (!home || !all.length || S.touching || byHand || camLocked() || (map.isMoving() && performance.now() > along)) return;
    if (home.auto && all.map(p => p.serial).join() !== home.key) return around(all, OPEN_M, 900, true);   // one was switched on or off
    goAlong();
  }
  /** Tapped: its page, the one from "My drone detectors". Several that share an icon: that list. */
  function openDetectors(all) {
    haptic(); syncSettings(); setBody.scrollTop = 0;
    if (all.length > 1) RIDmine.open(); else RIDmine.show(all[0].serial);
  }
  /** Until a drone detector says where it is: the drones and their pilots, wherever the phone is. The phone's own spot only when there
   *  is nothing else to show. */
  function firstFit() {
    if (S.fitted || !S.mapReady) return;
    if (fitAll(false, false)) { S.fitted = true; return; }
    const p = me();
    if (p && !(window.RIDmine && RIDmine.placeDue() && performance.now() < 10000)) { map.jumpTo({ center: [p.lon, p.lat], zoom: 14 }); S.fitted = true; }
  }
  function followCam() {
    // never fight fingers that are turning or tilting the map, or a camera move already running (it cancelled the 3D tilt)
    if (!S.follow || S.kind !== 'drone' || S.touching || map.isMoving()) return;
    const d = S.st.drones.find(x => x.id === S.sel);
    if (S.mode3d && CAM.mode) return;   // 3D has its own camera (below)
    if (d && hasPos(d)) map.easeTo({ center: [d.lon, d.lat], duration: 900, padding: pad() });
  }
  // ------------------------------------------------------------------ 3D camera (Jason 2026-11-11: "I want to be able to move around and
  // be able to see stuff very easily ... It has to be very, very useful and user friendly"). After researching Flightradar24 3D,
  // ForeFlight's 3D replay, Google Earth and Cesium: one-tap camera modes, the camera locked on the selected drone with a one-finger
  // drag circling around it (no two-finger tricks), visible tilt and north buttons, and a "where to look" readout.
  // Locked means aimed at the drone's own spot in the air, not at the ground under it (Jason 2026-12-21: "it's following the ground
  // directly beneath the drone"). MapLibre aims at a point on the ground unless its aim height (transform.elevation) is held; camPut
  // holds it at the drone, so turning, tilting and pinching all pivot on the drone. Its zoom is then the distance to the drone.
  //   Orbit       locked on the drone; drag sideways to circle it, up/down to tilt; pinch to zoom; Spin turns slowly by itself
  //   Follow      behind the drone, looking where it is going
  //   From me     from just behind you toward the drone, with which way and how high to look
  //   From pilot  the same from the pilot's spot
  //   Overview    the whole flight in view, then free
  //   Free        the map moves normally
  // c, z, pad: the smoothed aim point and screen margins; zoom: Orbit's and Follow's own (null = keep the camera's distance);
  // turn: finger turning not applied yet; glide: a move into a new view; ext: fingers or another move had the map; held: camPut
  const CAM = { mode: null, spin: false, raf: 0, last: 0, easeUntil: 0, drag: null, c: null, z: 0, pad: null, zoom: null, turn: { b: 0, p: 0 }, glide: null, ext: false, held: false, put: null, hintAt: 0 };
  const CAM_LOCKED = ['orbit', 'follow', 'me', 'pilot'];
  const camTarget = () => { const d = selDrone(); return d && hasPos(d) ? d : null; };
  const camLocked = () => S.mode3d && CAM_LOCKED.includes(CAM.mode) && !!camTarget();
  const clampN = (v, a, b) => Math.max(a, Math.min(b, v));
  const angDiff = RIDfacing.short;
  function groundOf3d(lat, lon) {   // terrain height (m above sea level): the 3D terrain when it is loaded, else the DEM tile reader
    let g = null;
    try { if (map.terrain) g = map.terrain.getElevationForLngLatZoom(maplibregl.LngLat.convert([lon, lat]), map.transform.tileZoom); } catch (e) { }
    if (g == null || g === 0 || !isFinite(g)) g = groundAt(lat, lon);
    return g != null && isFinite(g) ? g : null;
  }
  // Remote ID height is above the TAKEOFF point. In 3D a drone therefore sits at the takeoff ground plus its height; measuring from
  // the ground under it drew it too low over a valley and too high over a hill (found in the 3D research)
  const TOG = new Map();
  function takeoffGround(d) {
    const c = TOG.get(d.id); if (c != null) return c;
    const t0 = d.track && d.track[0];
    let at = t0 && t0[3] != null && t0[3] <= 3 ? [t0[1], t0[2]] : hasPilot(d) ? [d.pilotLat, d.pilotLon] : d.homeLat != null ? [d.homeLat, d.homeLon] : null;
    if (!at) return null;
    const g = groundOf3d(at[0], at[1]);
    if (g != null) TOG.set(d.id, g);
    return g;
  }
  /** Where the drone stands in the 3D scene (m): over Google's flat ground it is simply its height. */
  function droneZ(d, lat, lon, h) {
    if (!GM.on) return realZ(d, lat, lon, h);
    const z = Math.max(0, h || 0); return { z, above: Math.max(0.5, z), ground: 0 };
  }
  /** Sea-level height (m) of the drone, and its height above the ground under it. */
  function realZ(d, lat, lon, h) {
    const gU = groundOf3d(lat, lon), tg = takeoffGround(d), hh = Math.max(0, h || 0);
    const z = tg != null ? tg + hh : (gU != null ? gU + hh : null);
    return { z, above: z != null && gU != null ? Math.max(0.5, z - gU) : Math.max(0.5, hh), ground: gU };
  }
  function lookFrom(obs, d) {   // where to look from obs toward the drone
    const gO = groundOf3d(obs.lat, obs.lon), Z = realZ(d, d.lat, d.lon, d.height);
    const D = dist(obs.lat, obs.lon, d.lat, d.lon), brg = bearing(obs.lat, obs.lon, d.lat, d.lon);
    const up = gO != null && Z.z != null ? Z.z - (gO + 1.6) : null;
    return { D, brg, up, elev: up != null ? Math.atan2(up, Math.max(1, D)) * 180 / Math.PI : null, gO, Z };
  }
  // "Find in sky" (spec find-a-drone-in-the-sky.md): the camera view is drawn by the app; it gets each drone's colour, short
  // name and takeoff ground from here, so its rings, names and heights match the map
  const skyOk = () => !!(A && typeof A.openSky === 'function');
  function openSky(d) {
    if (!skyOk() || !S.st) return;
    const p = me(), ctx = { sel: d && hasPos(d) ? d.id : null, gO: p ? groundOf3d(p.lat, p.lon) : null, next: cNext, drones: {} };
    for (const x of S.st.drones) ctx.drones[x.id] = { c: dcol(x), n: shortName(x), tg: hasPos(x) ? takeoffGround(x) : null };
    if (window.__skyNoCam) ctx.nocam = true;   // test screenshots with no camera picture of the surroundings
    log('SKY', `open${ctx.sel ? ' for one drone' : ''}, ground here ${ctx.gO == null ? 'unknown' : 'known'}`);
    A.openSky(JSON.stringify(ctx));
  }
  function povCamera(obs, d) {   // "From me" / "From pilot": a raised camera 30 m behind the observer, aimed so the drone sits in view
    const L = lookFrom(obs, d);
    if (GM.on) { L.gO = 0; L.Z = droneZ(d, d.lat, d.lon, d.height); }
    if (L.D < 8 || L.gO == null || L.Z.z == null) return null;
    const back = off(obs.lat, obs.lon, -Math.sin(rad(L.brg)) * 30, -Math.cos(rad(L.brg)) * 30);
    // room above the screen's working centre (between the header and the sheet) as an angle: put the drone about half way up it
    const P = pad(), H = map.getCanvas().clientHeight || window.innerHeight, yc = P.top + (H - P.top - P.bottom) / 2;
    const focal = (H / 2) / Math.tan(rad((map.transform.fov || 36.87) / 2)), lift = 0.5 * Math.atan(Math.max(20, yc - (S.safeTop + 90)) / focal);
    // above the drone, and high enough to look at least 14 degrees down (the tilt limit)
    const zCam = Math.max(L.gO + Math.max(40, 1.3 * (L.Z.z - L.gO)), L.Z.z + (L.D + 30) * Math.tan(rad(14) - lift));
    const zT = zCam - (L.D + 30) * Math.tan(Math.atan2(zCam - L.Z.z, L.D + 30) + lift);   // the aim point: in line with the drone, a little under it
    try {
      const o = map.calculateCameraOptionsFromTo(new maplibregl.LngLat(back[0], back[1]), zCam, new maplibregl.LngLat(d.lon, d.lat), zT);
      return { center: [d.lon, d.lat], z: zT, zoom: o.zoom, bearing: o.bearing, pitch: clampN(o.pitch, 10, 78) };
    } catch (e) { return null; }
  }
  function camWanted(d, dt) {   // the camera this mode wants right now
    if (CAM.mode === 'me' || CAM.mode === 'pilot') {
      const obs = CAM.mode === 'me' ? me() : hasPilot(d) ? { lat: d.pilotLat, lon: d.pilotLon } : null;
      return obs ? povCamera(obs, d) : null;
    }
    const Z = droneZ(d, d.lat, d.lon, d.height);
    let b = map.getBearing(), p = map.getPitch();
    if (CAM.mode === 'follow') {
      const c = iconHeading(d);
      if (c != null) b += angDiff(b, c) * (1 - Math.exp(-dt / 0.9));    // swing round behind it, smoothly
      p += (68 - p) * (1 - Math.exp(-dt / 0.6));
    } else if (CAM.mode === 'orbit' && CAM.spin && !CAM.drag && !S.touching) b += 7 * dt;   // slow turn: the movement shows depth
    return { center: [d.lon, d.lat], z: Z.z != null ? Z.z : Z.above, zoom: CAM.zoom, bearing: b, pitch: p };
  }
  const camOwn = () => CAM.mode === 'orbit' || CAM.mode === 'follow';   // circles the drone (the other two look from a person's spot)
  /** The zoom at which a camera aimed at this point is as far from it as the camera is now. */
  function zoomAt(c, z) {
    const t = map.transform, p = t.getCameraPosition(), D = (p.altitude - t.elevation) / Math.cos(rad(t.pitch));
    return clampN(map.getZoom() + Math.log2(D / Math.max(5, Math.hypot(dist(p.lngLat.lat, p.lngLat.lng, c[1], c[0]), p.altitude - z))), 9, map.getMaxZoom());
  }
  /** Aim the camera at a point in the air. _elevationFreeze and _getTransformForUpdate are MapLibre 4.7.1's own: recheck if it is updated. */
  function camPut(v) {
    map.stop();
    CAM.held = true;
    if (GM.on) { const o = GM.flat(v); GM.limit(o.zoom); map.jumpTo(o); return; }
    map._elevationFreeze = true; map._getTransformForUpdate().elevation = v.z;
    map.jumpTo({ center: v.c, zoom: v.zoom, bearing: v.b, pitch: v.p, padding: v.pad });
  }
  /** Give the map back aimed at the ground, with the view unchanged (what MapLibre does after a pinch). */
  function camRelease() {
    if (!CAM.held) return;
    CAM.held = false; CAM.glide = null; CAM.put = null;
    map._elevationFreeze = false;
    if (map.terrain) map.transform.recalculateZoom(map.terrain);
  }
  const mix = (a, b, e) => a + (b - a) * e;
  function camMix(a, b, e) {   // part of the way from one view to another; the distance, not the zoom, changes evenly
    const pad = {}; for (const k in b.pad) pad[k] = mix(a.pad[k] || 0, b.pad[k], e);
    return { c: [mix(a.c[0], b.c[0], e), mix(a.c[1], b.c[1], e)], z: mix(a.z, b.z, e), zoom: -Math.log2(mix(2 ** -a.zoom, 2 ** -b.zoom, e)), b: a.b + angDiff(a.b, b.b) * e, p: mix(a.p, b.p, e), pad };
  }
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)');
  function camFrame(now) {
    CAM.raf = 0;
    if (!camLocked()) return camRelease();   // the drone is gone
    CAM.raf = requestAnimationFrame(camFrame);
    const dt = clampN((now - (CAM.last || now)) / 1000, 0, 0.2); CAM.last = now;
    if (document.hidden || now < CAM.easeUntil) return;
    if ((S.touching && !CAM.drag) || map.isMoving()) { CAM.ext = true; return; }   // two fingers, or a move that isn't ours
    const w = camWanted(camTarget(), dt);
    if (!w) return;
    if (camOwn() && (CAM.ext || CAM.zoom == null)) w.zoom = CAM.zoom = zoomAt(w.center, w.z);   // a pinch: keep the distance it left
    if (CAM.ext) { CAM.ext = false; CAM.glide = { ms: 300, ...CAM.glide, from: null }; }
    const g = CAM.glide, T = CAM.turn, P = pad();
    if (g && !g.from) {   // it starts from the view as it is
      const c = map.getCenter();
      g.t0 = now; g.from = { c: [c.lng, c.lat], z: map.transform.elevation, zoom: map.getZoom(), b: map.getBearing(), p: map.getPitch(), pad: map.getPadding() };
      CAM.c = null;
    }
    if (g && g.to) for (const k in g.to) if (g.to[k] != null) w[k] = g.to[k];
    if (T.b || T.p) {   // one finger circles and tilts
      if (g) { delete g.to; g.from.b += T.b; g.from.p = clampN(g.from.p + T.p, 0, 80); }
      w.bearing += T.b; w.pitch = clampN(w.pitch + T.p, 0, 80); CAM.turn = { b: 0, p: 0 };
    }
    // live drones report once a second: glide the camera after them; a replay already moves smoothly
    const k = 1 - Math.exp(-dt / 0.3), kd = S.rp ? 1 : k;
    if (!CAM.c) { CAM.c = w.center.slice(); CAM.z = w.z; CAM.pad = P; }
    else {
      CAM.c[0] += (w.center[0] - CAM.c[0]) * kd; CAM.c[1] += (w.center[1] - CAM.c[1]) * kd;
      CAM.z += (w.z - CAM.z) * (Math.abs(w.z - CAM.z) > 50 ? 1 : kd);   // a jump that big: the ground heights have just loaded
      for (const i in P) CAM.pad[i] += (P[i] - CAM.pad[i]) * k;
    }
    let v = { c: CAM.c, z: CAM.z, zoom: w.zoom, b: w.bearing, p: w.pitch, pad: CAM.pad };
    if (g) {
      const e = calm.matches ? 1 : Math.min(1, (now - g.t0) / g.ms);
      v = camMix(g.from, v, e < 0.5 ? 4 * e ** 3 : 1 - (2 - 2 * e) ** 3 / 2);
      if (e === 1) CAM.glide = null;
    }
    if (now - CAM.hintAt > 500) { CAM.hintAt = now; camHint(); }
    // nothing to change (a hovering drone, no spin): leave the map alone instead of redrawing every frame (battery)
    const c0 = map.getCenter(), q = [v.c[0], v.c[1], v.z, v.zoom, v.b, v.p, v.pad.top, v.pad.bottom], tol = [2e-7, 2e-7, 0.02, 0.001, 0.02, 0.02, 0.5, 0.5], lp = CAM.put;
    if (!g && lp && q.every((x, i) => Math.abs(x - lp.q[i]) < tol[i]) && Math.abs(lp.at[0] - c0.lng) < 1e-9 && Math.abs(lp.at[1] - c0.lat) < 1e-9) return;
    camPut(v);
    const c1 = map.getCenter(); CAM.put = { q, at: [c1.lng, c1.lat] };
    if (g && !CAM.glide) render3d();   // zoomend was skipped while it glided
  }
  function camRun() { if (camLocked() && !CAM.raf) { CAM.last = 0; CAM.raf = requestAnimationFrame(camFrame); } }
  function camGestures() {   // locked on a drone: one finger circles it, pinch and wheel zoom about it
    const lock = camLocked();
    if (lock) { map.dragPan.disable(); map.touchZoomRotate.enable({ around: 'center' }); map.scrollZoom.enable({ around: 'center' }); }
    else { map.dragPan.enable(); map.touchZoomRotate.enable(); map.scrollZoom.enable(); }
  }
  function setCam(mode, quiet) {
    if (!S.mode3d) mode = null;
    if (mode && CAM_LOCKED.includes(mode) && !camTarget()) mode = 'free';
    CAM.mode = mode; CAM.turn = { b: 0, p: 0 }; CAM.easeUntil = 0;
    if (mode !== 'orbit') CAM.spin = false;
    if (!camLocked()) camRelease();
    S.follow = false;
    camGestures(); camUI();
    if (!mode) return;
    const d = camTarget();
    if (mode === 'overview') {
      const pts = [];
      if (d) { for (const q of d.track || []) pts.push([q[2], q[1]]); pts.push([d.lon, d.lat]); if (hasPilot(d)) pts.push([d.pilotLon, d.pilotLat]); }
      else for (const x of S.st.drones) if (hasPos(x) && !gone(x)) { pts.push([x.lon, x.lat]); if (hasPilot(x)) pts.push([x.pilotLon, x.pilotLat]); }
      if (pts.length) {
        const bb = pts.reduce((b, q) => [Math.min(b[0], q[0]), Math.min(b[1], q[1]), Math.max(b[2], q[0]), Math.max(b[3], q[1])], [180, 90, -180, -90]);
        const has = map.getPadding(), more = Object.fromEntries(Object.entries(pad()).map(([k, v]) => [k, v - (has[k] || 0)]));   // it adds this to the margin the map has
        const o = map.cameraForBounds([[bb[0], bb[1]], [bb[2], bb[3]]], { padding: more, bearing: map.getBearing(), maxZoom: 17.5 });
        if (o) map.easeTo({ center: o.center, zoom: o.zoom - 0.45, bearing: map.getBearing(), pitch: 55, duration: 900, freezeElevation: true });
      }
      CAM.mode = 'free'; camGestures(); camUI();
      return;
    }
    if (mode === 'free') return;
    CAM.zoom = quiet || !camOwn() ? null : (CAM.zoom || map.getZoom()) < 15.5 ? 16.3 : (CAM.zoom || map.getZoom());   // from far out: move in close
    CAM.glide = { ms: 700 };   // into the new view; the frame loop then keeps it
    camRun();
  }
  function camHint() {
    const el = $('#cam-hint'); if (!el) return;
    const d = camTarget();
    let h = '';
    if (!S.mode3d) h = '';
    else if (CAM.mode === 'orbit') h = `Drag to circle ${d ? esc(shortName(d)) : 'the drone'} · pinch to zoom`;
    else if (CAM.mode === 'follow') h = 'Behind the drone, looking where it is going';
    else if ((CAM.mode === 'me' || CAM.mode === 'pilot') && d) {
      const obs = CAM.mode === 'me' ? me() : hasPilot(d) ? { lat: d.pilotLat, lon: d.pilotLon } : null;
      if (!obs) h = CAM.mode === 'me' ? 'Turn on location to look from where you are' : 'This drone is not sending its pilot position';
      else {
        const L = lookFrom(obs, d);
        h = `<b>${CAM.mode === 'me' ? 'Look' : 'Pilot looks'} ${compass(L.brg)} ${Math.round(L.brg)}°</b>` +
          (L.elev != null ? ` · <b>${Math.max(0, Math.round(L.elev))}° up</b>` : '') + ` · ${fmtDist(L.D)} away` +
          (L.up != null ? ` · ${ft(Math.max(0, L.up))} ft above ${CAM.mode === 'me' ? 'you' : 'the pilot'}` : '');
      }
    } else h = d ? 'Free: drag to move the map, two fingers to tilt and turn' : 'Tap a drone to circle it, or drag to move';
    if (el.innerHTML !== h) el.innerHTML = h;
  }
  function camUI() {
    const bar = $('#cam3d'); if (!bar) return;
    camShow();
    document.body.classList.toggle('is-3d', !!S.mode3d);
    placeAttrib();   // 3D adds buttons to the column: keep the map credits button below it, not behind it
    const has = !!camTarget();
    for (const b of bar.querySelectorAll('[data-cam]')) {
      const m = b.dataset.cam;
      b.classList.toggle('on', m === CAM.mode || (m === 'spin' && CAM.spin));
      b.disabled = (CAM_LOCKED.includes(m) || m === 'spin') && !has;
      if (m === 'spin') b.classList.toggle('hidden', CAM.mode !== 'orbit');
    }
    camHint(); placeCam(); placeMarks();
  }
  // The camera buttons need a tapped drone. With one drone's flights on the map and their list open they
  // would only cover the lines, so they stay away until a live drone is tapped or a flight is replayed.
  function camShow() {
    const bar = $('#cam3d'), was = bar.classList.contains('hidden');
    bar.classList.toggle('hidden', !S.mode3d || ALL.on && !S.rp && S.kind === 'flights');
    return was && !bar.classList.contains('hidden');
  }
  function placeCam() {
    const bar = $('#cam3d'); if (!bar || bar.classList.contains('hidden')) return;
    // Where the sheet comes to rest, not where it is mid-slide: reading the sliding sheet left the bar stuck in the
    // middle of the map after the sheet settled (seen on the iPhone, 2026-12-14).
    let top = sheetTop();
    if (sheet._ty != null) top += sheet._ty - new DOMMatrix(getComputedStyle(sheet).transform).m42;
    const side = sideways(), ctl = $('#controls').getBoundingClientRect(), x = sheet.offsetLeft + sheet.offsetWidth + 10;
    bar.style.bottom = Math.round(side ? markLow() + (GM.have ? 52 : 10) : window.innerHeight - top + 10) + 'px';   // sideways: right of the card, above Google's credits
    bar.style.left = side ? x + 'px' : ''; bar.style.width = side ? Math.round(ctl.left - 10 - x) + 'px' : '';
    bar.classList.toggle('beside', side || top - 10 - bar.offsetHeight < ctl.bottom + 6);   // a short screen: stop at the map buttons, not under them
  }
  /** Google's name and credits stand in a strip under the card, clear of the phone's own bar: an iPhone's (and Android's swipe line)
   *  is in the lowest 14 px, Android's three buttons fill theirs. On a phone held sideways the card stands on the left, and they are beside it. */
  const sideways = () => sheet.offsetWidth < mapBox.clientWidth * .8;
  const markLow = () => S.safeBottom < 40 ? Math.min(S.safeBottom, 14) : S.safeBottom;
  const cardLow = () => Math.max(S.safeBottom + 6, GM.have && !sideways() ? markLow() + 29 : 0);
  function placeMarks() { GM.lift(markLow(), sideways() ? sheet.offsetLeft + sheet.offsetWidth : 0); }
  $('#cam3d').addEventListener('click', e => {
    const b = e.target.closest('[data-cam]'); if (!b || b.disabled) return;
    haptic();
    if (b.dataset.cam === 'spin') { CAM.spin = !CAM.spin; camUI(); return; }
    setCam(b.dataset.cam);
  });
  // one finger on the map while locked on a drone: circle it (sideways) and tilt (up/down)
  const camPtr = new Map();
  cv.addEventListener('pointerdown', e => {
    camPtr.set(e.pointerId, true);
    CAM.drag = camLocked() && camPtr.size === 1 ? { x: e.clientX, y: e.clientY, moved: false } : null;
  });
  cv.addEventListener('pointermove', e => {
    const g = CAM.drag; if (!g || camPtr.size !== 1 || !camLocked()) return;
    const dx = e.clientX - g.x, dy = e.clientY - g.y;
    if (!g.moved && Math.hypot(dx, dy) < 4) return;
    g.moved = true; g.x = e.clientX; g.y = e.clientY;
    if (performance.now() < CAM.easeUntil) return;   // still tilting into 3D
    if (CAM.mode !== 'orbit') {          // taking hold of a preset view turns it into an orbit
      if (!camOwn()) { CAM.zoom = null; CAM.glide = { ms: 500 }; }
      CAM.mode = 'orbit'; camUI();
    }
    CAM.turn.b -= dx * 0.35; CAM.turn.p -= dy * 0.3;
  });
  const camUp = e => { camPtr.delete(e.pointerId); if (!camPtr.size) CAM.drag = null; };
  cv.addEventListener('pointerup', camUp); cv.addEventListener('pointercancel', camUp);
  // north and tilt buttons (shown in 3D)
  const camTurnTo = (to, ms) => { if (camLocked()) CAM.glide = { ms, to }; else map.easeTo({ ...to, duration: ms }); };
  $('#btn-north').addEventListener('click', () => { haptic(); camTurnTo({ bearing: 0 }, 400); });
  const tilt = step => { haptic(); const g = CAM.glide, p = g && g.to && g.to.pitch != null ? g.to.pitch : map.getPitch(); camTurnTo({ pitch: clampN(p + step, 20, GM.on ? GM.maxTilt(map.getZoom()) : 80) }, 260); };
  $('#btn-tiltup').addEventListener('click', () => tilt(12));
  $('#btn-tiltdn').addEventListener('click', () => tilt(-12));
  const turnNorth = () => { const n = $('#btn-north svg'); if (n) RIDfacing.turn(n, -map.getBearing()); };
  map.on('rotate', turnNorth);
  window.RIDcam = { CAM, droneZ, takeoffGround, groundOf3d, camWanted, target: () => camTarget(), setCam: m => setCam(m) };   // for debugging over USB
  // sky and haze on the horizon when tilted
  map.on('load', () => applyLook());   // 3D sky and haze, topo layer (applyLook)


  // ------------------------------------------------------------------ bottom sheet
  const sheet = $('#sheet'), sheetBlur = $('#sheet-blur'), inner = $('#sheet-inner');   // sheetBlur: the glass behind it (app.css)
  function sheetTop() { return sheet.getBoundingClientRect().top; }
  function stops() {
    const H = sheet.offsetHeight, vh = window.innerHeight;
    const s = { mini: Math.max(0, H - miniH()), peek: Math.max(0, H - (S.rp ? rpPeekH() : S.view === 'list' && S.peekH ? S.peekH : 150)), half: Math.max(0, H - vh * 0.52), full: 0 };   // the sheet sits above Android's nav buttons
    s.free = Math.min(s.mini, Math.max(0, S.freeY || 0));   // wherever the finger let go of it
    return s;
  }
  const curY = () => stops()[S.sheet];
  const sheetOpen = () => curY() < stops().peek - 1;   // pulled up past the top card: the list shows and scrolls
  // mini = just the handle and the header line ("Drones · 23.0 mi SE to pilot · 1 live")
  function miniH() {
    const h = inner.querySelector(S.rp ? '.rp-bar' : S.sel ? '.det-head' : '.sh-head');
    return h ? Math.max(48, Math.round(h.getBoundingClientRect().bottom + inner.scrollTop - sheet.getBoundingClientRect().top + 6)) : 66;
  }
  const SHEET_ORDER = ['mini', 'peek', 'half', 'full'];
  // The part of the sheet slid below its resting edge is clipped off, so a closed sheet floats above
  // Android's navigation buttons with rounded corners instead of showing through behind them.
  const placeSheet = y => {
    for (const el of [sheet, sheetBlur]) { el.style.transform = `translateY(${y}px)`; el.style.clipPath = `inset(0 0 ${y}px 0 round 30px)`; }
    sheet._ty = y; placeCam(); placeMarks();
  };
  function setSheet(name) {
    if (S.sheet !== name && name !== 'free' && !dragging()) haptic();   // one light tick per snap
    S.sheet = name;
    document.documentElement.style.setProperty('--card-low', cardLow() + 'px');
    const st = stops(), y = st[name]; S.sheetY = y;
    placeSheet(y);
    sheet.classList.toggle('is-mini', name === 'mini');
    const shut = y >= st.peek - 1;
    // part open: the lower part of the sheet is off screen, so let the list scroll that much further (the last buttons were cut off)
    inner.style.paddingBottom = !shut && y > 0 ? `${28 + Math.round(y)}px` : '';
    inner.style.overflowY = shut ? 'hidden' : 'auto';
    if (shut) { inner.scrollTop = 0; store.set('sheetMini', name === 'mini'); }
  }
  // ---------- dragging the sheet (v0.2.17, Jason 2026-11-18: "when I swipe it down, I want it to go all the way down when
  // I pull it up, I want to pull all the way up or if I pull it up a quarter of the way, I just want to stop where my
  // finger stops"). The sheet follows the finger from anywhere on it: the handle, the header, the drone cards. Over the
  // list it moves until the sheet is all the way up; then the list scrolls, and pulling down with the list at its top
  // moves the sheet again. Let go: a quick swipe goes all the way down (the slim bar) or all the way up; otherwise it
  // stays where the finger stopped, lining up with a stop only within 24 px of one. The swipe speed is read over the last
  // 100 ms only, so a drag that slows down and stops is never taken for a swipe (the old code averaged the whole drag,
  // and a cancelled touch could read as a fast flick up: the sheet jumped a size the wrong way).
  // Touch uses touch events (a touchmove can be cancelled, so the list doesn't scroll under the drag); a mouse uses pointer events.
  let drag = null, noClickUntil = 0;
  const FLICK = 0.5, SNAP = 24, SLOP = 6;   // px per ms, px, px
  const dragging = () => !!(drag && drag.own);
  function dragStart(x, y, target, id) {
    drag = null;
    if (target.closest('input, select, textarea')) return;   // the replay slider and switches keep their own drag
    const m = new DOMMatrix(getComputedStyle(sheet).transform), base = m.m42;
    drag = { x0: x, y0: y, base, y: base, id, own: false, done: false, moved: false, max: stops().mini,
      handle: !!target.closest('.grab, .sh-head, .det-head, .rp-bar') || !sheetOpen(),
      step: !!target.closest('.grab') || S.sheet === 'mini' && !target.closest('button, .row, a, [data-act]'),
      pts: [[performance.now(), y]] };
  }
  // returns true while the sheet owns the gesture (the caller then cancels the browser's scroll)
  function dragMove(x, y) {
    const d = drag;
    if (!d || d.done) return false;
    const dy = y - d.y0, dx = x - d.x0;
    if (!d.own) {
      if (Math.abs(dy) < 2 && Math.abs(dx) < 2) return false;
      d.done = Math.abs(dx) > Math.abs(dy) * 1.2;   // sideways: not ours
      // over the list: the sheet moves up until it is all the way up, and down only while the list is at its top
      if (!d.done) d.done = !(d.handle || (dy < 0 && d.base > 0.5) || (dy > 0 && inner.scrollTop <= 0));
      if (d.done) return false;
      d.own = true;
    }
    d.pts.push([performance.now(), y]);
    if (d.pts.length > 12) d.pts.shift();
    if (!d.moved && Math.abs(dy) > SLOP) { d.moved = true; sheet.classList.add('dragging'); sheetBlur.classList.add('dragging'); }
    if (d.moved) { d.y = Math.min(d.max, Math.max(0, d.base + dy)); placeSheet(d.y); }
    return true;
  }
  function dragEnd(y, cancelled) {
    const d = drag; drag = null;
    if (!d) return;
    sheet.classList.remove('dragging'); sheetBlur.classList.remove('dragging');
    if (!d.moved) {
      // a tap: the slim bar opens back up; the handle steps up a size (mini -> peek -> half -> full, full -> half)
      if (!cancelled && !d.done && d.step) {
        const st = stops(), up = SHEET_ORDER.find(k => st[k] < curY() - 1);
        setSheet(up || 'half');
      }
      return;
    }
    noClickUntil = performance.now() + 400;   // a drag that started on a card or button doesn't also tap it
    const now = performance.now(), last = d.pts[d.pts.length - 1];
    let v = 0;
    if (!cancelled && now - last[0] < 120) {
      const ref = d.pts.find(p => last[0] - p[0] <= 100) || last;
      if (last[0] - ref[0] > 15) v = (last[1] - ref[1]) / (last[0] - ref[0]);
    }
    if (v > FLICK) return setSheet('mini');    // quick swipe down: all the way down
    if (v < -FLICK) return setSheet('full');   // quick swipe up: all the way up
    const st = stops(), yy = Math.min(st.mini, Math.max(0, d.y));
    const near = SHEET_ORDER.reduce((b, k) => Math.abs(st[k] - yy) < Math.abs(st[b] - yy) ? k : b, 'peek');
    if (Math.abs(st[near] - yy) <= SNAP) return setSheet(near);
    S.freeY = yy; setSheet('free');
  }
  sheet.addEventListener('touchstart', e => {
    if (e.touches.length !== 1) { if (drag && drag.own) dragEnd(0, true); drag = null; return; }
    const t = e.touches[0]; dragStart(t.clientX, t.clientY, e.target, 'touch');
  }, { passive: true });
  sheet.addEventListener('touchmove', e => {
    if (!drag || drag.id !== 'touch' || e.touches.length !== 1) return;
    const t = e.touches[0];
    if (dragMove(t.clientX, t.clientY) && e.cancelable) e.preventDefault();
  }, { passive: false });
  sheet.addEventListener('touchend', e => {
    if (!drag || drag.id !== 'touch' || e.touches.length) return;
    const t = e.changedTouches[0]; if (t) dragMove(t.clientX, t.clientY);
    dragEnd(t ? t.clientY : 0, false);
  });
  sheet.addEventListener('touchcancel', () => { if (drag && drag.id === 'touch') dragEnd(0, true); });
  sheet.addEventListener('pointerdown', e => {
    if (e.pointerType === 'touch' || e.button !== 0) return;
    dragStart(e.clientX, e.clientY, e.target, e.pointerId);
  });
  sheet.addEventListener('pointermove', e => {
    if (!drag || drag.id !== e.pointerId) return;
    const was = drag.own;
    if (dragMove(e.clientX, e.clientY) && !was) { try { sheet.setPointerCapture(e.pointerId); } catch (x) { } }
  });
  sheet.addEventListener('pointerup', e => { if (drag && drag.id === e.pointerId) dragEnd(e.clientY, false); });
  sheet.addEventListener('pointercancel', e => { if (drag && drag.id === e.pointerId) dragEnd(0, true); });
  sheet.addEventListener('click', e => { if (performance.now() < noClickUntil) { e.stopPropagation(); e.preventDefault(); } }, true);
  window.addEventListener('resize', () => setSheet(S.sheet));

  inner.addEventListener('click', e => {
    const act = e.target.closest('[data-act]');
    if (act) { e.stopPropagation(); doAct(act.dataset.act); return; }
    const far = e.target.closest('[data-past]'), who = e.target.closest('[data-past-by]'), tab = e.target.closest('[data-past-tab]');
    if (far || who || tab) { pastPick(far ? { days: +far.dataset.past } : who ? { by: who.dataset.pastBy } : { tab: tab.dataset.pastTab }); haptic(); return; }
    const row = e.target.closest('.row[data-id]');
    if (!row) return;
    const k = row.dataset.kind;
    if (k === 'past-drone') return pastDrone(row.dataset.id);
    if (k === 'pick') return pkTap(row.dataset.id);
    if (k === 'flight') { const f = RPD.byId.get(row.dataset.id); if (f && ALL.on) allPick(f); else if (f) playFlight(f); }
    else if (k === 'day') { const x = (RPD.days || []).find(y => y.day === row.dataset.id); if (x) rpLoadDay(x); }
    else select(k, row.dataset.id, true);
  });

  function select(kind, id, fly) {
    RIDareas.stop();   // only an alert gets here while an area is being drawn
    S.kind = kind; S.sel = id; S.view = ''; S.want = null; S.homeDue = false;
    haptic();
    if (curY() > stops().half + 1) setSheet('half');   // closed or less than half open: open to half
    inner.scrollTop = 0;
    renderSheet();
    if (S.mapReady) renderMap();
    if (S.mode3d && kind === 'drone') { setCam('orbit'); fly = false; }
    if (fly) {
      if (kind === 'drone') { const d = S.st.drones.find(x => x.id === id); if (d && hasPos(d)) flyTo(d.lat, d.lon, 15); }
      if (kind === 'ac') { const a = (S.st.aircraft || []).find(x => x.hex === id); if (a) flyTo(a.lat, a.lon, 12); }
    }
  }
  function deselect() { if (S.rp) return stopReplay(); if (S.kind === 'flights' && PK.on) return pkEnd(); if (S.kind === 'flights') allOff(); if (S.kind === 'flights' && RPF.drone && RPF.up) return pastUp(); const back = S.kind === 'flights' && RPF.back; RPF.back = null; S.sel = null; S.kind = null; S.follow = false; S.view = ''; renderSheet(); if (S.mapReady) renderMap(); if (S.mode3d) setCam('free', true); if (back) back(); }

  function selDrone() { return S.kind === 'drone' && S.st ? S.st.drones.find(x => x.id === S.sel) : null; }
  function doAct(a) {
    const d = selDrone();
    haptic();
    if (a === 'back') return deselect();
    if (a === 'flights') return openFlights();
    if (a === 'pastmore') return pastCloud();
    if (a === 'allpaths') { ALL.err = ''; return pastDirty(); }
    if (a === 'areapaths') { AR.err = ''; return pastDirty(); }
    if (a === 'pk') return pkStart();
    if (a === 'pk-all') return pkAll();
    if (a === 'pk-go') return pkMake();
    if (a === 'pk-stop') { PK.turn++; PK.busy = ''; return pastDirty(); }
    if (a === 'mine' && window.RIDmine) return RIDmine.open();
    if (a === 'alerts' && A && A.allowAlerts) return A.allowAlerts();
    if (a === 'replay' && d) return replayDrone(d);
    if (a === 'name') { const x = d ? d.serial : RPF.drone; if (x) RIDnames.ask(x); return; }
    if (a === 'dronepast' && d) return droneFlights(d);
    if (a === 'pastdays') return pastRead(true);
    if (a === 'rpplay' && S.rp) {
      const R = S.rp;
      if (!R.playing && R.t >= R.f.t1 - 0.05) R.t = R.f.t0;        // at the end: play it again
      R.playing = !R.playing; R.wall = performance.now(); R.dirty = true; return;
    }
    if (a === 'rpspeed' && S.rp) { const R = S.rp; R.speed = SPEEDS[(SPEEDS.indexOf(R.speed) + 1) % SPEEDS.length]; R.dirty = true; return; }
    if (a === 'drive' && d && hasPilot(d)) {
      if (A) A.navigate(d.pilotLat, d.pilotLon);
      else window.open(`https://www.google.com/maps/dir/?api=1&destination=${d.pilotLat},${d.pilotLon}&travelmode=driving`);
    }
    if (a === 'pilotmap' && d && hasPilot(d)) flyTo(d.pilotLat, d.pilotLon, 16);
    if (a === 'gmap' && d && hasPos(d)) {
      if (A) A.openMap(d.lat, d.lon, shortName(d));
      else window.open(`https://www.google.com/maps/search/?api=1&query=${d.lat},${d.lon}`);
    }
    if (a === 'follow') { S.follow = !S.follow; S.view = ''; renderSheet(); followCam(); }
    if (a === 'sky' && d) { openSky(d); return; }
    if (a === 'view3d' && d && hasPos(d)) {
      const p = me();
      const brg = p ? bearing(p.lat, p.lon, d.lat, d.lon) : map.getBearing();
      if (sheetOpen()) setSheet('peek');   // give the 3D scene the screen
      S.view = ''; renderSheet();
      go3d({ center: [d.lon, d.lat], zoom: Math.max(map.getZoom(), 16), bearing: brg, duration: 1400, padding: pad() });
    }
    if (a === 'fitdrone' && d) {
      const pts = [[d.lon, d.lat]]; if (hasPilot(d)) pts.push([d.pilotLon, d.pilotLat]);
      const p = me(); if (p) pts.push([p.lon, p.lat]);
      const bb = pts.reduce((b, q) => [Math.min(b[0], q[0]), Math.min(b[1], q[1]), Math.max(b[2], q[0]), Math.max(b[3], q[1])], [180, 90, -180, -90]);
      map.easeTo({ ...viewOf(bb, 16), bearing: 0, duration: 900 });
    }
    if (a === 'location' && A) A.requestLocation();
    if (a === 'aptmap' && S.aptLL) {
      const [lo, la] = S.aptLL, nm = (S.apt && S.apt.NAME) || 'Airport';
      if (A) A.openMap(la, lo, nm); else window.open(`https://www.google.com/maps/search/?api=1&query=${la},${lo}`);
    }
  }

  // ---------- list view
  const LIST = `
    <div class="sh-head"><div class="sh-title">Drones</div><button class="sh-hist" data-act="flights" aria-label="Past flights">${ICON.hist}<span data-f="histw">Past flights</span></button><div class="sh-sub"><span class="sh-near" data-f="near"></span><span data-f="count"></span></div></div>
    <button class="off-note bell hidden" data-f="alertsoff" data-act="alerts">${ICON.bellOff}<b>Drone alerts are off on this phone</b><span>Turn on</span></button>
    <button class="off-note hidden" data-f="offnote" data-act="mine"></button>
    <div class="empty hidden" data-f="empty"><div class="radar"></div><div><div class="empty-title" data-f="emptytitle"></div>
      <div class="empty-sub" data-f="emptysub">Drones show up here the moment your drone detector hears them.</div></div></div>
    <button class="row past-card" data-f="past" data-act="flights"><span class="pc-icon">${ICON.hist}</span><span class="pc-main"><span class="pc-name">Past flights</span><span class="pc-sub">Replay drones heard before</span></span>
      <svg class="chev" viewBox="0 0 24 24"><path d="M9 5l7 7-7 7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
    <div class="row hero-card hidden" data-f="hero" data-kind="drone">
      <div class="hc-top"><span class="hc-arrow"><svg viewBox="0 0 24 24"><path d="M12 3l6.5 17-6.5-3.6L5.5 20z" fill="currentColor"/></svg></span><div class="hc-dist" data-h="to"></div>
        <div class="hc-dir"><div class="hc-cardinal" data-h="dir"></div><div class="hc-to" data-h="tolbl"></div></div>
        <div class="r-icon hc-icon">${DRONE_SVG}</div></div>
      <div class="hc-name"><span data-h="name"></span><span class="pill" data-h="pill"></span></div>
      <div class="hc-stats">
        <div><div class="v" data-h="h"></div><div class="l">ft up</div></div>
        <div><div class="v" data-h="mph"></div><div class="l" data-h="mphl">mph</div></div>
        <div><div class="v" data-h="p2d"></div><div class="l">from pilot</div></div>
      </div>
    </div>
    <div data-f="drones"></div>
    <div class="sh-section hidden" data-f="achead">Aircraft nearby</div>
    <div data-f="acs"></div>`;

  function syncRows(box, items, keyOf, make, update) {
    const have = new Map([...box.children].map(c => [c.dataset.id, c]));
    items.forEach((it, i) => {
      const k = keyOf(it);
      let el = have.get(k);
      if (!el) { el = make(it); el.dataset.id = k; }
      have.delete(k);
      update(el, it);
      if (box.children[i] !== el) box.insertBefore(el, box.children[i] || null);
    });
    for (const el of have.values()) el.remove();
  }
  function makeDroneRow() {
    const el = document.createElement('div');
    el.className = 'row'; el.dataset.kind = 'drone';
    el.innerHTML = `<div class="r-icon">${DRONE_SVG}</div>
      <div class="r-main"><div class="r-title"><span data-f="name"></span><span class="pill" data-f="pill"></span></div>
        <div class="r-stats">
          <div class="rs rs-to"><div class="rs-v"><span class="rs-arrow"><svg viewBox="0 0 24 24"><path d="M12 3l6.5 17-6.5-3.6L5.5 20z" fill="currentColor"/></svg></span><span data-f="to"></span></div><div class="rs-l" data-f="tolbl"></div></div>
          <div class="rs"><div class="rs-v" data-f="h"></div><div class="rs-l">ft up</div></div>
          <div class="rs"><div class="rs-v" data-f="mph"></div><div class="rs-l" data-f="mphlbl">mph</div></div>
        </div></div>`;
    return el;
  }
  function updDroneRow(el, d) {
    const live = isLive(d), p = me();
    setIcon(el.querySelector('.r-icon'), d);
    el.classList.toggle('stale', !live);
    el.style.setProperty('--dc', dcol(d));
    setF(el, 'mph', live ? mph(d.speed) : '—');
    setF(el, 'name', esc(nameOf(d)));
    const pill = el.querySelector('[data-f="pill"]');
    const [pk, pt] = pillOf(d), pc = 'pill ' + pk;
    if (pill.className !== pc) pill.className = pc;
    if (pill.textContent !== pt) pill.textContent = pt;
    // the number that matters in the truck: how far to the pilot (the drone if no pilot yet) and which way
    const pil = hasPilot(d), tLat = pil ? d.pilotLat : d.lat, tLon = pil ? d.pilotLon : d.lon;
    const arrow = el.querySelector('.rs-arrow');
    if (p && (pil || hasPos(d))) {
      const br = bearing(p.lat, p.lon, tLat, tLon);
      setF(el, 'to', fmtDist(dist(p.lat, p.lon, tLat, tLon)).replace(/ (mi|ft)$/, '<small>$1</small>'));
      setF(el, 'tolbl', `${pil ? 'to pilot' : 'to drone'} · ${compass(br)}`);
      RIDfacing.turn(arrow, br - (p.heading != null ? p.heading : 0));
      arrow.classList.remove('hidden');
    } else {
      setF(el, 'to', '—'); setF(el, 'tolbl', pil ? 'to pilot' : 'to drone'); arrow.classList.add('hidden');
    }
    setF(el, 'mphlbl', live ? 'mph' : ago(S.t - since(d)));
    setF(el, 'h', ft(d.height));
  }
  function makeAcRow() {
    const el = document.createElement('div');
    el.className = 'row ac'; el.dataset.kind = 'ac';
    el.innerHTML = `<div class="r-icon ac"><img src="img/plane.png" alt=""></div>
      <div class="r-main"><div class="r-title"><span data-f="name"></span><span class="pill lost" data-f="type"></span></div><div class="r-sub" data-f="sub"></div></div>
      <div class="r-right"><div class="r-big" data-f="alt"></div><div class="r-unit">ft</div></div>`;
    return el;
  }
  function updAcRow(el, a) {
    const heli = a.cat === 'A7', p = me();
    el.classList.toggle('heli', heli);
    const img = el.querySelector('img'), src = heli ? 'img/heli.png' : 'img/plane.png';
    if (!img.src.endsWith(src)) img.src = src;
    setF(el, 'name', esc(a.flight || a.reg || a.hex.toUpperCase()));
    setF(el, 'type', esc(a.type || (heli ? 'HELI' : 'PLANE')));
    const bits = [];
    if (p) bits.push(`${fmtDist(dist(p.lat, p.lon, a.lat, a.lon))} ${compass(bearing(p.lat, p.lon, a.lat, a.lon))}`);
    if (a.gsKt != null) bits.push(Math.round(a.gsKt * 1.15078) + ' mph');
    if (a.reg && a.flight && a.reg !== a.flight) bits.push(esc(a.reg));
    setF(el, 'sub', bits.join(' · '));
    setF(el, 'alt', a.altFt != null ? Math.round(a.altFt).toLocaleString('en-US') : '—');
  }
  // ---------- the top drone, big: distance and direction to its pilot (to the drone itself until a pilot position arrives)
  const setH = (el, k, html) => { const n = el.querySelector(`[data-h="${k}"]`); if (n && n.innerHTML !== html) n.innerHTML = html; };
  const distHtml = m => fmtDist(m).replace(/ (mi|ft)$/, '<small>$1</small>');
  function updHero(el, d) {
    const live = isLive(d), p = me(), pil = hasPilot(d);
    setIcon(el.querySelector('.hc-icon'), d);
    el.dataset.id = d.id;
    el.classList.toggle('stale', !live);
    el.style.setProperty('--dc', dcol(d));
    const tLat = pil ? d.pilotLat : d.lat, tLon = pil ? d.pilotLon : d.lon, arrow = el.querySelector('.hc-arrow');
    if (p && (pil || hasPos(d))) {
      const br = bearing(p.lat, p.lon, tLat, tLon);
      setH(el, 'to', distHtml(dist(p.lat, p.lon, tLat, tLon)));
      setH(el, 'dir', compass(br));
      RIDfacing.turn(arrow, br - (p.heading != null ? p.heading : 0));
      arrow.classList.remove('hidden');
    } else { setH(el, 'to', '—'); setH(el, 'dir', ''); arrow.classList.add('hidden'); }
    setH(el, 'tolbl', pil ? 'to pilot' : 'to drone');
    setH(el, 'name', esc(nameOf(d)));
    const pill = el.querySelector('[data-h="pill"]');
    const [pk, pt] = pillOf(d), pc = 'pill ' + pk;
    if (pill.className !== pc) pill.className = pc;
    if (pill.textContent !== pt) pill.textContent = pt;
    setH(el, 'h', ft(d.height));
    setH(el, 'mph', live ? mph(d.speed) : '—');
    setH(el, 'mphl', live ? 'mph' : esc(ago(S.t - since(d))));
    setH(el, 'p2d', pil && hasPos(d) ? distHtml(dist(d.pilotLat, d.pilotLon, d.lat, d.lon)) : '—');
  }
  // the closed sheet shows "Past flights" and the whole top card
  function fitPeek() {
    const h = inner.querySelector('[data-f="hero"]:not(.hidden)') || inner.querySelector('[data-f="past"]');
    const want = Math.max(150, Math.min(360, Math.round(h.getBoundingClientRect().bottom + inner.scrollTop - sheet.getBoundingClientRect().top + 9)));   // 9: the next card starts 10 below
    if (want !== S.peekH) {
      const first = S.peekH == null; S.peekH = want;
      if (S.sheet === 'peek' && !dragging()) placeSheet(stops().peek);
      if (first && S.fitted && !S.sel && !RIDareas.drawing()) setTimeout(() => { if (home) refit(); else fitAll(false, false); }, 60);   // first card: re-fit so nothing is under it
    }
  }
  function renderList() {
    const st = S.st, p = me();
    const drones = st.drones.filter(d => hasPos(d) ? !gone(d) : S.t - d.lastSeen < 120);
    drones.sort((a, b) => (isLive(b) - isLive(a)) || (since(b) - since(a)));
    const nLive = drones.filter(isLive).length;
    setF(inner, 'count', drones.length ? `${nLive} live${drones.length > nLive ? ` · ${drones.length - nLive} earlier` : ''}` : '');
    inner.querySelector('[data-f="alertsoff"]').classList.toggle('hidden', !st.alertsOff);   // alert-26
    const nOff = window.RIDlive ? RIDlive.list().length : 0, offNote = inner.querySelector('[data-f="offnote"]');   // manage-11
    offNote.classList.toggle('hidden', !nOff);
    if (nOff) setF(inner, 'offnote', `Live view is off for ${nOff === 1 ? '1 drone detector' : nOff + ' drone detectors'} <span>Change</span>`);
    const empty = inner.querySelector('[data-f="empty"]');
    empty.classList.toggle('hidden', drones.length > 0);
    inner.querySelector('[data-f="past"]').classList.toggle('slim', drones.length > 0);   // one line once there is a drone to look at
    inner.querySelector('[data-f="histw"]').classList.toggle('hidden', drones.length > 0);   // the slim bar's button: its words make room for the drone
    const u = st.usb || {};
    const own = window.RIDmine ? RIDmine.reach() : null;   // the drone detectors, by Bluetooth or through the cloud
    const watching = !!(st.demo || st.detectors || u.state === 'connected' || (own && own.on));
    empty.classList.toggle('asleep', !watching);
    setF(inner, 'emptytitle', watching ? 'Listening for Remote ID' : 'Not watching for drones');
    let es = 'Drones show up here the moment your drone detector hears them.';
    if (!st.demo && !st.detectors && u.state !== 'connected') es = u.state === 'no-permission' ? 'Tap Allow on the USB prompt to read the drone detector.' : own ? own.sky : 'Tap the top of the screen to add your drone detector.';
    if (!p) es += ' Location is off, so distances are hidden.';
    setF(inner, 'emptysub', esc(es));
    const hero = drones[0] || null, hbox = inner.querySelector('[data-f="hero"]');
    S.heroId = hero ? hero.id : null;
    hbox.classList.toggle('hidden', !hero);
    if (hero) updHero(hbox, hero);
    let near = '';
    if (hero && p && (hasPilot(hero) || hasPos(hero))) {
      const pil = hasPilot(hero), la = pil ? hero.pilotLat : hero.lat, lo = pil ? hero.pilotLon : hero.lon;
      near = `${distHtml(dist(p.lat, p.lon, la, lo)).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()} ${compass(bearing(p.lat, p.lon, la, lo))} to ${pil ? 'pilot' : 'drone'}`;
    }
    setF(inner, 'near', near ? esc(near) + ' · ' : '');
    // a drone that was never seen before opens the slim bar back up so you notice it
    const first = !S.seen; S.seen = S.seen || new Set();   // drones already there when the app opens don't count as new
    const fresh = !first && drones.some(d => isLive(d) && !S.seen.has(d.id));
    drones.forEach(d => S.seen.add(d.id));
    if (fresh && S.sheet === 'mini' && !dragging()) setSheet('peek');
    syncRows(inner.querySelector('[data-f="drones"]'), drones.slice(1), d => d.id, makeDroneRow, updDroneRow);
    fitPeek();
    if (S.sheet === 'mini' && !dragging() && stops().mini !== S.sheetY) setSheet('mini');
    let acs = S.settings.aircraft ? (st.aircraft || []).filter(a => !a.ground) : [];
    if (p) acs = acs.map(a => [a, dist(p.lat, p.lon, a.lat, a.lon)]).sort((x, y) => x[1] - y[1]).map(x => x[0]);
    inner.querySelector('[data-f="achead"]').classList.toggle('hidden', !acs.length);
    syncRows(inner.querySelector('[data-f="acs"]'), acs.slice(0, 12), a => a.hex, makeAcRow, updAcRow);
  }

  // ---------- drone detail
  /** Under a drone's header: its model once it has a name, and the button to name it. Only a drone that sent its serial number can
   *  be known again; a viewer sees names but doesn't give them. */
  function nameRow(d) {
    if (!d.serial || d.demo || d.day === 'demo' || S.rp && S.rp.f.day === 'demo') return '';
    const n = named(d), may = RIDnames.may();
    return !n && !may ? '' : `<div class="name-row">${n ? `<span class="nr-model">${esc(modelOf(d))}</span>` : ''}${may ? `<button data-act="name">${ICON.pen}${n ? 'Rename' : 'Name this drone'}</button>` : ''}</div>`;
  }
  function detailHtml() {
    return `
    <div class="det-head"><button class="back" data-act="back" aria-label="Back">${ICON.back}</button>
      <div class="det-title">${S.rp ? `<div class="t1">${rpWhen(S.rp.f)}</div><div class="rp-date">${esc(rpDate(S.rp.f))}</div><div class="t2"><span data-f="pill"></span><span class="rp-who" data-f="model"></span></div>`
        : '<div class="t1" data-f="model"></div><div class="t2"><span data-f="pill"></span><span class="mono" data-f="serial"></span></div>'}</div>
      <div data-f="sig"></div></div>
    ${S.rp ? rpBarHtml() : '<div data-f="namerow"></div>'}
    <div class="hero">
      <div class="card hero-main"><div class="lbl">Height above takeoff</div><div class="val"><span data-f="h"></span><small>ft</small></div><div class="sub" data-f="climb"></div></div>
      <div class="card spark"><div class="lbl" data-f="sparklbl">Height, last 10 min</div><div data-f="spark"></div></div>
    </div>
    <div class="card as-card land-card hidden" style="margin-bottom:12px"><div class="lbl">Property under the drone</div><div class="v" data-f="parcel"></div><div class="sub" data-f="parcelsub"></div></div>
    <div class="card as-card reg-card hidden" style="margin-bottom:12px"><div class="lbl">Registered to</div><div class="v" data-f="regto"></div><div class="sub" data-f="regsub"></div><div class="btn-row" data-f="regfind"></div></div>
    <div class="grid3">
      <div class="card"><div class="lbl">Above ground</div><div class="val md" data-f="agl"></div></div>
      <div class="card"><div class="lbl">Sea level</div><div class="val md" data-f="msl"></div></div>
      <div class="card"><div class="lbl">Ground elev.</div><div class="val md" data-f="gnd"></div></div>
      <div class="card"><div class="lbl">Speed</div><div class="val md" data-f="speed"></div></div>
      <div class="card"><div class="lbl">Heading</div><div class="val md hdg" data-f="hdg"></div></div>
      <div class="card"><div class="lbl">Signal</div><div class="val md" data-f="rssi"></div></div>
    </div>
    <div class="card where"><div class="arrow" data-f="arrow">${ICON.arrow}</div>
      <div class="grow"><div class="lbl">Drone from you</div><div class="val md" data-f="fromme"></div><div class="sub" data-f="fromsub"></div></div>
      <button class="btn" style="flex:none;width:52px" data-act="fitdrone" aria-label="Show drone, pilot and me">${ICON.fit}</button></div>
    <div class="card as-card" style="margin-bottom:12px"><div class="lbl">Airspace at the drone</div><div class="v" data-f="airspace"></div></div>
    <div class="card pilot-card"><div class="pc-top"><div class="pc-icon">${ICON.person}</div>
      <div class="pc-main"><div class="lbl">Pilot</div><div class="v" data-f="pilot"></div><div class="sub" data-f="pilotsub"></div></div></div>
      <div class="btn-row"><button class="btn primary" data-act="drive" data-f="drivebtn">${ICON.nav}Drive to pilot</button><button class="btn" style="flex:.55" data-act="pilotmap">${ICON.pin}Show</button></div></div>
    ${S.rp ? '<div data-f="namerow"></div>' : ''}
    <div class="actions">
      ${skyOk() && !S.rp ? `<button class="btn" data-act="sky" style="grid-column:span 2">${ICON.sky}Find in sky</button>` : ''}
      <button class="btn" data-act="follow" data-f="followbtn">${ICON.follow}Follow</button>
      <button class="btn" data-act="view3d">${ICON.cube}3D view</button>
      ${S.rp ? '' : `<button class="btn" data-act="replay" style="grid-column:span 2">${ICON.play}Replay this flight</button>`}
      <button class="btn hidden" data-act="dronepast" data-f="pastbtn" style="grid-column:span 2">${ICON.hist}Past flights of this drone</button>
      <button class="btn" data-act="gmap" style="grid-column:span 2">${ICON.pin}Open drone in ${MAPS}</button>
    </div>
    <div class="meta" data-f="meta"></div>`;
  }
  function spark(d) {
    const tr = d.track.filter(p => p[3] != null && S.t - p[0] < 600);
    if (tr.length < 2) return '<div class="sub" style="margin-top:22px">Waiting for more points…</div>';
    const t0 = tr[0][0], t1 = tr[tr.length - 1][0], hmax = Math.max(15, ...tr.map(p => p[3])) * 1.12, W = 300, H = 74;
    const X = t => ((t1 > t0 ? (t - t0) / (t1 - t0) : 1) * W).toFixed(1), Y = h => (H - 3 - (h / hmax) * (H - 8)).toFixed(1);
    const pts = tr.map(p => `${X(p[0])},${Y(p[3])}`).join(' L');
    return `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none"><defs><linearGradient id="sg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" style="stop-color:var(--brand)" stop-opacity=".55"/><stop offset="1" style="stop-color:var(--brand)" stop-opacity="0"/></linearGradient></defs>
      <path d="M${X(t0)},${H} L${pts} L${X(t1)},${H} Z" fill="url(#sg)"/>
      <path d="M${pts}" fill="none" style="stroke:var(--brand-hi)" stroke-width="2.4" vector-effect="non-scaling-stroke" stroke-linejoin="round"/></svg>`;
  }
  function renderDetail(d) {
    const live = isLive(d), p = me();
    inner.style.setProperty('--dc', dcol(d));
    setF(inner, 'model', esc(nameOf(d)));
    setF(inner, 'namerow', nameRow(d));
    setF(inner, 'pill', d.replay ? `<span class="pill replay">REPLAY</span>${live ? '' : ' <span class="pill lost">NO SIGNAL</span>'}` : `<span class="pill ${pillOf(d)[0]}">${pillOf(d)[1]}${live || d.demo ? '' : ' · ' + ago(S.t - since(d))}</span>`);
    if (!d.replay) setF(inner, 'serial', esc(d.serial || d.id));
    setF(inner, 'sig', sigBars(heard(d) ? d.rssi : null));
    setF(inner, 'h', ft(d.height));
    const vs = d.vspeed;
    const climb = setF(inner, 'climb', vs == null ? 'Climb rate unknown' : Math.abs(vs) < 0.3 ? 'Holding height' : `${vs > 0 ? '▲' : '▼'} ${Math.abs(Math.round(vs * FT * 60)).toLocaleString('en-US')} ft/min`);
    climb.className = 'sub' + (vs == null || Math.abs(vs) < 0.3 ? '' : vs > 0 ? ' up' : ' down');
    const tr = d.track.filter(q => q[3] != null && S.t - q[0] < 600);
    setF(inner, 'sparklbl', tr.length > 1 ? `Last 10 min · peak ${ft(Math.max(...tr.map(q => q[3])))} ft` : 'Height, last 10 min');
    setF(inner, 'spark', spark(d));
    const gnd = hasPos(d) ? groundAt(d.lat, d.lon) : null;
    const agl = d.altMsl != null && gnd != null ? d.altMsl - gnd : null;
    setF(inner, 'agl', agl == null ? '—' : `${ft(Math.max(0, agl))}<small>ft</small>`);
    setF(inner, 'msl', d.altMsl == null ? '—' : `${ft(d.altMsl)}<small>ft</small>`);
    setF(inner, 'gnd', gnd == null ? '—' : `${ft(gnd)}<small>ft</small>`);
    setF(inner, 'speed', d.speed == null ? '—' : `${mph(d.speed)}<small>mph</small>`);
    const hd = hdgOf(d);
    setF(inner, 'hdg', hd == null ? '—' : `<span>${compass(hd)}</span><span style="display:inline-block;transform:rotate(${Math.round(hd)}deg)">${ICON.hdg}</span>`);
    setF(inner, 'rssi', d.rssi == null ? '—' : `${Math.round(d.rssi)}<small>dBm</small>`);
    if (p && hasPos(d)) {
      const m = dist(p.lat, p.lon, d.lat, d.lon), br = bearing(p.lat, p.lon, d.lat, d.lon);
      setF(inner, 'fromme', `${fmtDist(m)} <span style="color:var(--muted);font-size:.7em">${compass(br)}</span>`);
      const L = lookFrom(p, d), up = L.elev != null ? ` · look ${Math.max(0, Math.round(L.elev))}° up` : '';
      setF(inner, 'fromsub', (p.heading != null ? 'Arrow points from the way you are facing' : `Bearing ${Math.round(br)}° from north`) + up);
      const a = inner.querySelector('[data-f="arrow"] svg');
      if (a) RIDfacing.turn(a, br - (p.heading != null ? p.heading : 0));
    } else {
      setF(inner, 'fromme', '—');
      setF(inner, 'fromsub', p ? 'No drone position yet' : 'Turn on location to see distance');
    }
    setF(inner, 'airspace', esc(S.settings.airspace === false ? 'Turn on "Airspace and airports" in settings' :
      hasPos(d) ? (airspaceSummary(d.lat, d.lon) ||
        (Date.now() < (AV.coolUntil || 0) ? 'FAA airspace server busy, trying again shortly' : 'Loading FAA airspace…')) : '—'));
    const land = PARCELS.at(d.lat, d.lon);
    inner.querySelector('.land-card').classList.toggle('hidden', !land);
    if (land) { setF(inner, 'parcel', esc(land.v)); setF(inner, 'parcelsub', esc(land.sub)); }
    const reg = d.demo || S.rp && S.rp.f.day === 'demo' ? null : RIDowners.card(d.serial);
    inner.querySelector('.reg-card').classList.toggle('hidden', !reg);
    if (reg) {
      setF(inner, 'regto', esc(reg.v)); setF(inner, 'regsub', esc(reg.sub));
      setF(inner, 'regfind', reg.search ? `<a class="btn web" href="https://www.google.com/search?q=${encodeURIComponent(reg.search)}" target="_blank">${ICON.search}Search Google${ICON.out}</a>` : '');
    }
    const drive = inner.querySelector('[data-f="drivebtn"]');
    if (hasPilot(d)) {
      const pd = hasPos(d) ? dist(d.pilotLat, d.pilotLon, d.lat, d.lon) : null;
      setF(inner, 'pilot', pd != null ? `${fmtDist(pd)} from the drone` : 'Pilot located');
      setF(inner, 'pilotsub', p ? `${fmtDist(dist(p.lat, p.lon, d.pilotLat, d.pilotLon))} ${compass(bearing(p.lat, p.lon, d.pilotLat, d.pilotLon))} of you` : 'Take-off point when the pilot position is not sent');
      drive.disabled = false;
    } else {
      setF(inner, 'pilot', 'Not broadcast');
      setF(inner, 'pilotsub', 'This drone is not sending its pilot position');
      drive.disabled = true;
    }
    const past = droneKey(d), here = S.rp && S.rp.from.kind === 'flights' && RPF.drone === past;   // from this drone's own list: Back goes there
    inner.querySelector('[data-f="pastbtn"]').classList.toggle('hidden', !past || here || d.demo || !!S.rp && S.rp.f.day === 'demo');
    const fb = inner.querySelector('[data-f="followbtn"]');
    fb.classList.toggle('on', S.follow);
    const bits = d.replay && S.rp ? [...(d.serial ? [`<b>Serial</b> <span class="mono">${esc(d.serial)}</span>`] : []), `<b>${d.count.toLocaleString('en-US')}</b> of ${S.rp.f.pts.length.toLocaleString('en-US')} messages`]
      : [`<b>First seen</b> ${clock(d.firstSeen)}`, `<b>Last seen</b> ${ago(S.t - d.lastSeen)}`, `<b>${d.count.toLocaleString('en-US')}</b> messages`];
    if (d.freq) bits.push(`<b>${(d.freq / 1000).toFixed(3)}</b> GHz`);
    if (d.mac) bits.push(`<b>MAC</b> <span class="mono">${esc(d.mac)}</span>`);
    if (d.altGeo != null) bits.push(`<b>GPS alt</b> ${ft(d.altGeo)} ft`);
    if (d.src) for (const [k, v] of Object.entries(d.src)) {
      const nm = (S.st.detectors || []).find(x => x.id === k);
      bits.push(`<b>${esc(nm ? nm.name : k.startsWith('handheld') ? hhName(k.slice(9)) : { board: 'USB' }[k] || k)}</b> ${v.rssi != null ? Math.round(v.rssi) + ' dBm, ' : ''}${ago(S.t - v.last)}, ${v.n} msgs`);
    }
    setF(inner, 'meta', bits.join(' · '));
  }

  // ---------- aircraft detail
  function acHtml() {
    return `
    <div class="det-head"><button class="back" data-act="back" aria-label="Back">${ICON.back}</button>
      <div class="det-title"><div class="t1" data-f="name"></div><div class="t2" data-f="sub"></div></div></div>
    <div class="grid3">
      <div class="card"><div class="lbl">Altitude</div><div class="val md" data-f="alt"></div></div>
      <div class="card"><div class="lbl">Speed</div><div class="val md" data-f="spd"></div></div>
      <div class="card"><div class="lbl">From you</div><div class="val md" data-f="dist"></div></div>
    </div>
    <div class="meta">Manned aircraft from ADS-B (adsb.lol), updated every 10 s. Altitude is barometric, above sea level.</div>`;
  }
  function renderAc(a) {
    const p = me(), heli = a.cat === 'A7';
    setF(inner, 'name', esc(a.flight || a.reg || a.hex.toUpperCase()));
    setF(inner, 'sub', esc([heli ? 'Helicopter' : 'Aircraft', a.type, a.reg, a.hex.toUpperCase()].filter(Boolean).join(' · ')));
    setF(inner, 'alt', a.altFt != null ? `${Math.round(a.altFt).toLocaleString('en-US')}<small>ft</small>` : '—');
    setF(inner, 'spd', a.gsKt != null ? `${Math.round(a.gsKt * 1.15078)}<small>mph</small>` : '—');
    setF(inner, 'dist', p ? fmtDist(dist(p.lat, p.lon, a.lat, a.lon)) : '—');
  }

  // ---------- airport detail
  function aptHtml() {
    return `
    <div class="det-head"><button class="back" data-act="back" aria-label="Back">${ICON.back}</button>
      <div class="det-title"><div class="t1" data-f="name"></div><div class="t2" data-f="sub"></div></div></div>
    <div class="grid3">
      <div class="card"><div class="lbl">Identifier</div><div class="val md" data-f="code"></div></div>
      <div class="card"><div class="lbl">Elevation</div><div class="val md" data-f="elev"></div></div>
      <div class="card"><div class="lbl">From you</div><div class="val md" data-f="dist"></div></div>
    </div>
    <div class="card as-card" style="margin-bottom:12px"><div class="lbl">Airspace over the field</div><div class="v" data-f="airspace"></div></div>
    <div class="actions"><button class="btn" data-act="aptmap" style="grid-column:span 2">${ICON.pin}Open in ${MAPS}</button></div>
    <div class="meta">FAA airport data. Drone flights near airports may need FAA authorization (LAANC).</div>`;
  }
  function renderApt(p) {
    const ll = S.aptLL, pm = me();
    setF(inner, 'name', esc(p.NAME || p.code));
    setF(inner, 'sub', esc([p.kind === 'heli' ? 'Heliport' : p.kind === 'private' ? 'Private airport' : 'Public airport', [p.SERVCITY, p.STATE].filter(Boolean).join(', ')].filter(Boolean).join(' · ')));
    setF(inner, 'code', esc(p.code || '—'));
    setF(inner, 'elev', p.ELEVATION != null ? `${ftv(Math.round(p.ELEVATION))}<small>ft</small>` : '—');
    setF(inner, 'dist', pm && ll ? fmtDist(dist(pm.lat, pm.lon, ll[1], ll[0])) : '—');
    setF(inner, 'airspace', esc(ll ? airspaceSummary(ll[1], ll[0]) || '—' : '—'));
  }

  function renderSheet() {
    if (!S.st) return;
    let key = 'list', d = null, a = null, ap = null;
    if (S.kind === 'drone') { d = selDrone(); if (d) key = 'drone:' + d.id; }
    if (S.kind === 'ac') { a = (S.st.aircraft || []).find(x => x.hex === S.sel); if (a) key = 'ac:' + a.hex; }
    if (S.kind === 'apt' && S.apt) { ap = S.apt; key = 'apt:' + S.sel; }
    if (S.kind === 'flights') key = 'flights';
    if (key === 'list' && S.sel) { S.sel = null; S.kind = null; }
    if (key !== S.view) {
      inner.innerHTML = key === 'list' ? LIST : key === 'flights' ? flightsHtml() : key.startsWith('drone') ? detailHtml() : key.startsWith('apt') ? aptHtml() : acHtml();
      S.view = key;
    }
    if (!d) PARCELS.leave();
    if (key === 'flights') rpList(); else if (d) renderDetail(d); else if (a) renderAc(a); else if (ap) renderApt(ap); else renderList();
    if (camShow()) placeCam();
    if (S.rp) rpBar();   // a rebuilt card gets its timeline filled straight away, also while paused
  }

  // ------------------------------------------------------------------ status + banner
  const hhList = () => ((S.liveSt || S.st || {}).handhelds || {}).list || [];
  const hhName = key => window.RIDmine.called((hhList().find(h => h.key === key) || {}).name || hhNames[key]);
  function renderStatus() {
    const st = S.rp && S.liveSt ? S.liveSt : S.st, u = st.usb || {};
    alertsRow(st);
    const nLive = st.drones.filter(isLive).length, nAc = S.settings.aircraft ? (st.aircraft || []).filter(a => !a.ground).length : 0;
    let cls, txt;
    if (st.detectors) {   // live test bridge: one entry per detector
      const quiet = x => x.state !== 'connected' || st.t - (x.lastLine || 0) > 15;
      cls = st.detectors.every(quiet) ? 'warn' : 'ok';
      txt = st.detectors.map(x => `${x.name} ${x.state !== 'connected' ? 'unplugged' : quiet(x) ? 'quiet' : 'live'}${x.perMin ? ' · ' + x.perMin + ' msg/min' : ''}`).join(' · ');
    } else if (st.demo) { cls = 'demo'; txt = ''; }   // the DEMO chip already says it
    else if (u.state === 'connected') {
      // A drone detector on the USB cable. live = a drone from it in the last 15 s; listening = a drone or its heartbeat
      // in the last 30 s (or it said hello under 30 s ago); quiet = neither for 30 s (spec see-11).
      // An older app without lastDrone: a line and a live drone.
      const lastDrone = u.lastDrone != null ? u.lastDrone : (nLive ? u.lastLine || 0 : 0);
      if (st.t - lastDrone < 15) { cls = 'ok'; txt = 'USB live'; }
      else if (st.t - Math.max(u.lastLine || 0, u.since || 0) < 30) { cls = 'ok'; txt = 'USB listening'; }
      else { cls = 'warn'; txt = 'USB quiet'; }
    }
    else if (u.state === 'no-permission') { cls = 'warn'; txt = 'Allow USB access'; }
    else if (u.state === 'error') { cls = 'bad'; txt = 'USB error'; }
    else if (u.state === 'old-app') { cls = 'warn'; txt = 'Update the app to use this drone detector'; }
    else if (u.state === 'starting') { cls = ''; txt = 'Starting…'; }
    else { cls = 'bad'; txt = 'Tap to add your drone detector'; }
    // The drone detectors, by Bluetooth or through the cloud (hand-20, words in detectors.js)
    const extra = [], alone = !st.demo && !['connected', 'no-permission', 'error', 'old-app', 'starting'].includes(u.state);
    const dd = !st.detectors && !st.demo && window.RIDmine ? RIDmine.reach() : null;
    const extraOk = !!(dd && dd.on);   // something besides the USB cable is listening
    if (dd && !dd.text) { if (!alone) extra.push('Drone detector connected'); }   // on its own, its icons say it
    else if (dd) extra.push(alone || /detector/.test(dd.text) ? dd.text : 'Drone detector: ' + dd.text.replace(/^(Connected|Not|None)\b/, w => w.toLowerCase()));
    const listening = cls === 'ok' || st.demo || extraOk;
    if (extra.length || (dd && alone)) {
      const eTxt = extra.join(' · ');
      if (alone) { txt = eTxt; cls = dd.dot; }   // with a drone detector, the dot is about that one
      else txt = txt ? txt + ' · ' + eTxt : eTxt;
    }
    // "0 drones" only while something listens: with nothing connected it would read as a clear sky
    if (nLive || listening) txt += (txt ? ' · ' : '') + (nLive === 1 ? '1 drone' : nLive + ' drones');
    if (nAc) txt += ' · ' + nAc + (nAc === 1 ? ' plane' : ' planes');
    $('#st-dot').className = 'dot ' + cls;
    $('#st-text').textContent = txt;
    $('#demo-chip').classList.toggle('hidden', !st.demo);
    // The words and the count come first: icons that leave no room for them go, the signal first
    const icons = dd && alone ? dd.icons : '', path = $('#st-path'), was = [icons, txt, innerWidth].join('|');
    if (path.was !== was) {
      path.innerHTML = icons; path.was = was;
      for (const words = $('#st-text'); path.lastChild && words.scrollWidth > words.clientWidth + 1;) path.lastChild.remove();
    }
  }
  let bannerTimer = 0;
  function showBanner(a) {
    $('#banner-title').textContent = a.title;
    $('#banner-body').textContent = a.body;
    const d = S.st && S.st.drones.find(x => x.id === a.id);
    $('.banner-icon').innerHTML = d ? iconSvg(iconOf(d)) : DRONE_SVG;
    const b = $('#banner');
    b.classList.remove('hidden'); b.style.animation = 'none'; void b.offsetWidth; b.style.animation = '';
    b.onclick = () => { b.classList.add('hidden'); select('drone', a.id, true); };
    clearTimeout(bannerTimer);
    bannerTimer = setTimeout(() => b.classList.add('hidden'), 8000);
  }

  // ------------------------------------------------------------------ settings
  const modal = $('#settings');
  $('#btn-settings').addEventListener('click', () => { syncSettings(); modal.classList.remove('hidden'); openSet('main'); if (window.RIDmine) RIDmine.tick(); setBody.scrollTop = 0; haptic(); });
  // ---------- The menu: its rows open their own pages in the same panel (spec see-26). Back goes to where a page was opened
  // from, and the menu is where the user left it; the X or a swipe down closes the panel from any page.
  const setBody = modal.querySelector('.modal-body');
  let setPage = 'main';
  const setFrom = [];   // the pages behind this one, with where each was scrolled to
  function openSet(page) {
    if (page === 'main') setFrom.length = 0; else if (page !== setPage) setFrom.push([setPage, setBody.scrollTop]);
    showSet(page, 0);
  }
  function showSet(page, top) {
    if (document.activeElement && setBody.contains(document.activeElement)) document.activeElement.blur();   // puts the keyboard away
    for (const p of setBody.querySelectorAll('.set-page')) {
      const on = p.dataset.page === page;
      p.classList.toggle('hidden', !on);
      if (on) $('#set-title').textContent = p.dataset.title;
    }
    $('#set-back').classList.toggle('hidden', page === 'main');
    setPage = page;
    setBody.scrollTop = top;
    if (window.RIDmine) RIDmine.tick();
  }
  function setBack() { showSet(...(setFrom.pop() || ['main', 0])); }
  $('#set-back').addEventListener('click', () => { setBack(); haptic(); });
  setBody.addEventListener('click', e => {
    const r = e.target.closest('[data-go]'); if (!r) return;
    openSet(r.dataset.go); haptic();
    if (r.dataset.go === 'privacy') showPrivacy();
  });
  // "Past flights" is a list over the map, not a page in this panel: its back arrow comes back here
  // The three reports are the same list, opened on all flights, on those over an area, or on the drones (area-9, replay-20)
  const list = to => { modal.classList.add('hidden'); openFlights({ back: () => modal.classList.remove('hidden'), ...to }); };
  const report = area => { store.set('pastArea', area); list({ area }); };
  $('#row-past').addEventListener('click', () => { haptic(); list(); });
  $('#row-drones').addEventListener('click', () => { haptic(); list({ tab: 'drones' }); });
  $('#row-area').addEventListener('click', () => {
    haptic();
    const last = store.get('pastArea'), a = RIDareas.of(last) ? last : (RIDareas.all()[0] || {}).id;
    if (a) return report(a);
    if (!RIDareas.may()) return toast('There are no areas yet. Only an owner or admin of this account can draw one.', 4000);
    modal.classList.add('hidden');
    RIDareas.start({ then: id => id ? report(id) : modal.classList.remove('hidden') });
  });
  // The policy is one file, privacy.html, which is also the public page: its words are shown here in the app's own look
  function showPrivacy() {
    const box = $('#privacy'); if (box.firstChild) return;
    fetch('privacy.html').then(r => r.text()).then(t => {
      box.innerHTML = new DOMParser().parseFromString(t, 'text/html').querySelector('main').innerHTML;
    }).catch(() => { box.textContent = 'The privacy policy didn’t open. Go back and try again.'; });
  }
  // a tap on the top card: every drone detector and how it is connected (hand-20)
  if (!new URLSearchParams(location.search).has('live')) $('#brand').addEventListener('click', () => { haptic(); syncSettings(); setBody.scrollTop = 0; if (window.RIDmine) RIDmine.open(); });
  // detectors.js draws "My drone detectors" and its pages in this panel
  window.RIDset = {
    esc, haptic, state: () => S.liveSt || S.st || {}, model: serial => modelOf({ serial }), heardAt: t => heardAt(t),
    /** The drones this phone heard by itself in the last 30 days, for the Notifications page. */
    async heard() {
      await rpIndex();
      const m = new Map(), from = dayOf(daysBack(30));
      for (const x of RPD.days.filter(y => y.day !== 'demo' && y.day >= from)) for (const f of await rpLoadDay(x)) if (f.serial) m.set(f.serial, Math.max(m.get(f.serial) || 0, f.t1 * 1000));
      return [...m].map(([id, at]) => ({ id, at }));
    },
    page: () => modal.classList.contains('hidden') ? '' : setPage,
    open(page) { modal.classList.remove('hidden'); openSet(page); },
    swap(page) { showSet(page, 0); },   // in place of the page that is open: Back skips that one
    back: setBack, title(t) { $('#set-title').textContent = t; },
    hide() { modal.classList.add('hidden'); }, show() { modal.classList.remove('hidden'); },
    /** A dot on the round button while something in the menu waits for the user. */
    due(what, on) { S.due = { ...S.due, [what]: !!on }; $('#menu-due').classList.toggle('hidden', !Object.values(S.due).some(Boolean)); },
    home() { S.homeDue = true; },   // a drone detector's location was switched on
  };
  modal.addEventListener('click', e => { if (e.target === modal || e.target.closest('[data-close]')) modal.classList.add('hidden'); });

  // ---------- closing a panel by hand: Settings, map imagery, drone detector Wi-Fi, problem report (spec see-25)
  // Its handle, title and X stay put while the rows scroll. A pull down on them moves the panel; so does one over the rows
  // while they are at their top. Let go after a quick swipe down, or a third of the way down (120 px at most), and it closes
  // the way its X does; otherwise it springs back.
  function swipeAway(box) {
    const card = box.querySelector('.modal-card'), body = box.querySelector('.modal-body');
    let d = null, closing = false, noClick = 0;
    const put = y => { card.style.transform = y ? `translateY(${y}px)` : ''; box.style.setProperty('--shade', Math.max(0, 1 - y / (card.offsetHeight || 1))); };
    const start = (x, y, t, id) => {
      d = null;
      if (closing || !t.closest('.modal-card') || t.closest('input, select, textarea')) return;   // sliders keep their own drag
      d = { id, x0: x, y0: y, y: 0, own: false, off: false, moved: false, head: !!t.closest('.grab, .modal-head'), pts: [[performance.now(), y]] };
    };
    const move = (x, y) => {   // true while the panel owns the gesture (the caller then cancels the browser's scroll)
      if (!d || d.off) return false;
      const dy = y - d.y0, dx = x - d.x0;
      if (!d.own) {
        if (Math.abs(dy) < 2 && Math.abs(dx) < 2) return false;
        d.off = Math.abs(dx) > Math.abs(dy) * 1.2 || !(d.head || (dy > 0 && body.scrollTop <= 0));
        if (d.off) return false;
        d.own = true;
      }
      d.pts.push([performance.now(), y]);
      if (d.pts.length > 12) d.pts.shift();
      if (!d.moved && Math.abs(dy) > SLOP) { d.moved = true; box.classList.add('dragging'); }
      if (d.moved) { d.y = Math.max(0, dy); put(d.y); }
      return true;
    };
    const end = cancelled => {
      const g = d; d = null;
      if (!g || !g.moved) return;
      box.classList.remove('dragging');
      noClick = performance.now() + 400;   // a pull that started on a switch or button doesn't also tap it
      const last = g.pts[g.pts.length - 1], ref = g.pts.find(p => last[0] - p[0] <= 100) || last;
      const v = performance.now() - last[0] < 120 && last[0] - ref[0] > 15 ? (last[1] - ref[1]) / (last[0] - ref[0]) : 0;   // px per ms
      if (cancelled || v < -FLICK || !(v > FLICK || g.y > Math.min(120, card.offsetHeight / 3))) { put(0); return; }
      closing = true; haptic(); put(card.offsetHeight + 60);
      setTimeout(() => { if (!box.classList.contains('hidden')) box.querySelector('[data-close]').click(); put(0); closing = false; }, 200);
    };
    box.addEventListener('touchstart', e => {
      if (e.touches.length !== 1) { end(true); return; }
      const t = e.touches[0]; start(t.clientX, t.clientY, e.target, 'touch');
    }, { passive: true });
    box.addEventListener('touchmove', e => {
      if (!d || d.id !== 'touch' || e.touches.length !== 1) return;
      const t = e.touches[0];
      if (move(t.clientX, t.clientY) && e.cancelable) e.preventDefault();
    }, { passive: false });
    box.addEventListener('touchend', () => { if (d && d.id === 'touch') end(false); });
    box.addEventListener('touchcancel', () => { if (d && d.id === 'touch') end(true); });
    box.addEventListener('pointerdown', e => {   // a mouse pulls by the handle or title only
      if (e.pointerType !== 'touch' && e.button === 0 && e.target.closest('.grab, .modal-head')) start(e.clientX, e.clientY, e.target, e.pointerId);
    });
    box.addEventListener('pointermove', e => {
      if (!d || d.id !== e.pointerId) return;
      const was = d.moved; move(e.clientX, e.clientY);
      if (d.moved && !was) { try { card.setPointerCapture(e.pointerId); } catch (x) { } }
    });
    box.addEventListener('pointerup', e => { if (d && d.id === e.pointerId) end(false); });
    box.addEventListener('pointercancel', e => { if (d && d.id === e.pointerId) end(true); });
    box.addEventListener('click', e => { if (e.isTrusted && performance.now() < noClick) { e.stopPropagation(); e.preventDefault(); } }, true);
  }
  for (const id of ['#settings', '#places', '#imagery', '#hh-wifi', '#report']) swipeAway($(id));

  // ---------- typing: the cards move up on top of the phone's keyboard (spec see-29)
  // An iPhone, and some versions of Android's web view, shrink and may slide the part of the page that shows (visualViewport).
  // Elsewhere Android says how tall its keyboard is (RID.setKeyboard, MainActivity.kt). Either way .typing puts the cards inside what is left.
  const vv = window.visualViewport, root = document.documentElement;
  const typingBox = () => { const f = document.activeElement; return f && f.matches('textarea, input:not([type="checkbox"]):not([type="radio"]):not([type="range"])') ? f : null; };
  let keyboard = 0, kbWas = '';
  function fitKeyboard() {
    let top = 0, h = keyboard;
    if (vv && vv.scale < 1.01 && (h || typingBox()) && root.clientHeight - vv.height > 80) { top = Math.max(0, vv.offsetTop); h = root.clientHeight - vv.height - top; }
    const up = h > 0 && h + top > 80, now = up ? Math.round(top) + ' ' + Math.round(h) : '';
    if (now === kbWas) return;
    kbWas = now;
    root.style.setProperty('--kb-top', (up ? Math.round(top) : 0) + 'px');
    root.style.setProperty('--kb', (up ? Math.round(h) : 0) + 'px');
    root.classList.toggle('typing', up);
    if (up) setTimeout(showBox, 230); else if (window.scrollY) window.scrollTo(0, 0);
  }
  function showBox() {   // the box being typed in, and the button under it, scroll into sight inside their card
    const f = typingBox(), body = f && f.closest('.modal-body');
    if (!body || !kbWas) return;
    const r = f.getBoundingClientRect(), b = body.getBoundingClientRect(), label = Math.max(4, Math.min(36, b.height - r.height - 8));
    const low = r.bottom + 72 - b.bottom, high = b.top + label - r.top;   // its label shows too where there is room
    if (low > 0) body.scrollTop += Math.min(low, -high); else if (high > 0) body.scrollTop -= high;
  }
  if (vv) { vv.addEventListener('resize', fitKeyboard); vv.addEventListener('scroll', fitKeyboard); }
  document.addEventListener('focusin', () => { if (kbWas) setTimeout(showBox, 0); });
  document.addEventListener('transitionend', e => { if (e.propertyName === 'padding-bottom' && e.target.matches('.modal')) showBox(); });   // the card has stopped moving
  // The drone detector's USB-C cable, Android only (rx-1, rx-5)
  function usbRow(u) {
    const say = { asking: 'Checking what is plugged in…', connected: 'Your drone detector is connected by cable.', other: 'What is plugged in did not answer as our drone detector.',
      'old-app': 'Update the app to use this drone detector.', 'no-permission': 'Tap Allow on the USB prompt to read the drone detector.', error: 'The cable stopped. Plug it in again, or tap Reconnect.' };
    const el = $('#usb-sub'), t = say[u && u.state] || 'Reads your drone detector without Bluetooth.';
    if (el && el.textContent !== t) el.textContent = t;
  }
  /** No drone alert can show on this phone (alert-26): the phone app says so with every state. */
  function alertsRow(st) {
    const off = !!(st && st.alertsOff);
    $('#row-alerts').classList.toggle('hidden', !off); $('#row-sound').classList.toggle('hidden', off);
  }
  $('#row-usb').classList.toggle('hidden', !A);   // a browser has no cable to read
  $('#btn-alerts').addEventListener('click', () => { haptic(); if (A && A.allowAlerts) A.allowAlerts(); });
  function syncSettings() {
    for (const cb of modal.querySelectorAll('[data-set]')) cb.checked = !!S.settings[cb.dataset.set];
    usbRow((S.liveSt || S.st || {}).usb);
    alertsRow(S.liveSt || S.st); RIDalerts.draw();
    if (window.RIDmine) RIDmine.tick();
    try { if (A && A.updateStatus) renderUpdate(JSON.parse(A.updateStatus())); } catch (e) { }
    const v = A ? A.version() : 'browser preview', lp = A ? A.logsPath() : '';
    $('#upd-ver').textContent = `Version ${v}`;
    $('#set-foot').innerHTML = `${lp ? 'Logs: ' + esc(lp) + '<br>' : ''}${GM.have ? 'Satellite map by Google (<a href="https://maps.google.com/help/terms_maps/" target="_blank">Google Maps terms</a>, <a href="https://policies.google.com/privacy" target="_blank">Google privacy policy</a>)' : 'Imagery © Esri, Maxar, Earthstar Geographics'} · Terrain: Mapzen / AWS · Aircraft: adsb.lol`;
  }
  // ------------------------------------------------------------------ maps with no signal (spec use-maps-with-no-signal.md)
  // Native side: OfflineMaps.kt (iPhone: OfflineMaps.swift) keeps the saved areas and answers the map's topo, terrain and font requests from them.
  S.offline = false;
  function offlineSt() { const st = S.liveSt || S.st || {}; return st.offline || null; }
  function inSaved(lng, lat) {
    const o = offlineSt();
    return !!(o && o.areas && o.areas.some(a => a.bbox && lng >= a.bbox[0] && lng <= a.bbox[2] && lat >= a.bbox[1] && lat <= a.bbox[3]));
  }
  let areasSig = '';
  function renderOffline() {
    const o = offlineSt();
    const off = !!(o && o.online === false);
    if (off !== S.offline) { S.offline = off; GM.setOffline(off); applyLook(); log('MAP', off ? 'no data: showing the saved topo map' : 'data back'); }
    const chip = $('#net-chip');
    if (!off) chip.classList.add('hidden');
    else {
      const c = S.mapReady ? map.getCenter() : null;
      chip.textContent = c && inSaved(c.lng, c.lat) ? 'No data: showing your saved map' : 'No saved map here. Save an area before you go.';
      chip.classList.remove('hidden');
    }
    const j = o && o.job;
    $('#save-area-prog').textContent = j ? `Saving "${j.name}": ${Math.floor(j.done / Math.max(1, j.total) * 100)}% · ${Math.round(j.mb)} MB so far` : '';
    $('#btn-save-area').textContent = j ? 'Cancel saving' : 'Save this area for no signal';
    // Settings › Offline maps (offline-7)
    const areas = (o && o.areas) || [];
    $('#row-areas').classList.toggle('hidden', !A || !o);
    const sig = JSON.stringify(areas.map(a => [a.id, a.name, a.complete, a.bytes, a.missing]));
    if (sig === areasSig) return;
    areasSig = sig;
    const day = ms => new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
    $('#areas-sub').textContent = areas.length ? `${areas.length} saved · ${Math.round(areas.reduce((n, a) => n + (a.bytes || 0), 0) / 1048576)} MB` : 'Maps for when there is no signal';
    $('#areas-card').innerHTML = areas.length ? areas.map(a => `<div class="area-row"><div class="set-name">${esc(a.name)}</div>
      <div class="set-sub">${Math.round(a.sqMi)} sq mi · ${a.complete ? Math.round((a.bytes || 0) / 1048576) + ' MB' : a.missing ? 'some tiles missing' : 'saving…'} · saved ${day(a.saved)}</div>
      <div class="set-buttons"><button class="btn" data-area-go="${esc(a.id)}">Show</button><button class="btn" data-area-ren="${esc(a.id)}">Rename</button><button class="btn" data-area-del="${esc(a.id)}">Delete</button></div></div>`).join('')
      : '<div class="area-row"><div class="set-sub">No offline maps yet. Open the map layers and tap "Save this area for no signal" before you go where there is no data.</div></div>';
  }
  $('#btn-save-area').addEventListener('click', () => {
    const o = offlineSt();
    if (!A || !A.offlineEstimate || !S.mapReady) return;
    if (o && o.job) { A.offlineCancel(); haptic(); return; }
    if (o && o.online === false) { alert('Saving an area needs data. Save it before you go.'); return; }
    const b = map.getBounds(), c = map.getCenter();
    let w = b.getWest(), s = b.getSouth(), e = b.getEast(), n = b.getNorth(), clipped = false;
    // at most 25 x 25 mi per area (open-21): a bigger view saves the 25 x 25 mi around the middle of the screen
    const dLat = 12.5 / 69, dLon = 12.5 / (69.17 * Math.cos(rad(c.lat)));
    if (n - s > 2 * dLat) { s = c.lat - dLat; n = c.lat + dLat; clipped = true; }
    if (e - w > 2 * dLon) { w = c.lng - dLon; e = c.lng + dLon; clipped = true; }
    const est = JSON.parse(A.offlineEstimate(w, s, e, n));
    if (!confirm(`Save this area for no signal?\n\n${est.wMi.toFixed(1)} x ${est.hMi.toFixed(1)} mi (${Math.round(est.sqMi)} sq mi)` +
      `${clipped ? ': the most one area can hold, around the middle of the screen' : ''}. Topo map and terrain only.\n\n` +
      `Takes about ${Math.round(est.mb)} MB on this phone (${(est.freeMb / 1024).toFixed(1)} GB free).`)) return;
    const name = prompt('Name this area', 'Area saved ' + new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric' }));
    if (name === null) return;
    const r = A.offlineSave(name, w, s, e, n);
    if (r === 'no-space') alert('There isn\'t enough free space on this phone for that area.');
    else if (r === 'busy') alert('Another area is still saving.');
    else if (r === 'too-big') alert('That area is too big. Zoom in to 25 x 25 mi or less.');
    haptic(); renderOffline();
  });
  $('#areas-card').addEventListener('click', e => {
    const g = e.target.closest('[data-area-go]'), rn = e.target.closest('[data-area-ren]'), dl = e.target.closest('[data-area-del]');
    const o = offlineSt(), find = id => ((o && o.areas) || []).find(a => a.id === id);
    if (g) { const a = find(g.dataset.areaGo); if (a && S.mapReady) { modal.classList.add('hidden'); map.fitBounds([[a.bbox[0], a.bbox[1]], [a.bbox[2], a.bbox[3]]], { padding: 30, duration: 800 }); } }
    if (rn) { const a = find(rn.dataset.areaRen); const nm = a && prompt('Rename this area', a.name); if (nm) { A.offlineRename(a.id, nm); areasSig = ''; } }
    if (dl) { const a = find(dl.dataset.areaDel); if (a && confirm(`Delete "${a.name}"? Its saved map can't be used with no data any more.`)) { A.offlineDelete(a.id); areasSig = ''; } }
    haptic();
  });
  modal.addEventListener('change', e => {
    const cb = e.target.closest('[data-set]'); if (!cb) return;
    const k = cb.dataset.set, v = cb.checked;
    S.settings[k] = v;
    if (A) A.setSetting(k, String(v)); else if (k === 'demo') DEV.demo = v;
    if (k === 'labels') applyLabels();
    if (k === 'trail3d') render3d();
    if (k === 'aircraft' && S.st) renderMap();
    if (k === 'airspace') loadAviation(true);
    if (k === 'wind') { if (v) loadWind(); else renderWind(); }
    haptic();
  });
  // ---------- glass tone: one slider from really light (0) through clear (50) to almost black (100); saved on this phone.
  // Left of the middle the panels are white glass with dark text, right of it dark glass with white text.
  let tone = store.get('glassTone');
  if (tone == null) {   // carry over the older light/dark switch and see-through slider
    const g = store.get('glass'), gv = g == null ? 40 : +g;
    tone = store.get('theme') === 'light' ? 50 - gv * 0.45 : 50 + gv * 0.45;
  }
  function applyTone(v) {
    tone = Math.max(0, Math.min(100, +v));
    const root = document.documentElement, st = root.style, light = tone < 50, d = Math.abs(tone - 50) / 50;
    if (light) root.dataset.theme = 'light'; else delete root.dataset.theme;
    st.setProperty('--gt', light ? '247, 249, 252' : `${Math.round(14 - 11 * d)}, ${Math.round(18 - 14 * d)}, ${Math.round(26 - 20 * d)}`);
    // light glass keeps some white even near the middle so dark text stays readable over the aerial photos
    st.setProperty('--ga', (light ? 0.30 + 0.64 * d : 0.05 + 0.90 * d).toFixed(3));   // small floating panels
    st.setProperty('--gs', (light ? 0.55 + 0.42 * d : 0.30 + 0.67 * d).toFixed(3));   // bottom sheet and settings
    st.setProperty('--gb', Math.round(10 + 20 * d) + 'px');                             // blur
    st.setProperty('--gsh', (light ? 1 : 1 - 0.7 * d).toFixed(3));                      // white sheen fades out toward black
    for (const btn of document.querySelectorAll('[data-theme-opt]')) {
      const on = (btn.dataset.themeOpt === 'light') === light; btn.classList.toggle('on', on); btn.setAttribute('aria-checked', on);
    }
  }
  applyTone(tone);
  $('#glass-slider').value = tone;
  $('#glass-slider').addEventListener('input', e => applyTone(e.target.value));
  $('#glass-slider').addEventListener('change', e => { store.set('glassTone', +e.target.value); haptic(); });
  $('#theme-seg').addEventListener('click', e => {   // Light / Dark jump the slider to that side
    const btn = e.target.closest('[data-theme-opt]'); if (!btn) return;
    const v = btn.dataset.themeOpt === 'light' ? 18 : 78;
    $('#glass-slider').value = v; applyTone(v); store.set('glassTone', v); haptic();
  });
  $('#btn-reconnect').addEventListener('click', () => { if (A) A.reconnect(); haptic(); });
  // ---------- over-the-air updates (GitHub)
  function renderUpdate(u) {
    if (!u) return;
    const WORDS = { checking: 'checking…', 'up-to-date': 'up to date', 'web-ready': 'new screens downloaded, reloading…', 'app-ready': `version ${u.appReadyName} ready to install`,
      error: 'could not check (' + u.message + ')', idle: 'checks every 2 minutes' }, st = WORDS[u.state] || u.state;
    $('#upd-sub').textContent = `App ${u.app} · screens ${u.web} · ${st}`;
    $('#upd-row').textContent = u.appReady ? `Version ${u.appReadyName} is ready` : `Version ${u.app}${WORDS[u.state] ? ' · ' + st : ''}`;
    $('#upd-ready').classList.toggle('hidden', !u.appReady); $('#upd-new').textContent = `Version ${u.appReadyName} is ready`;
    RIDset.due('update', u.appReady);
  }
  $('#btn-upd-check').addEventListener('click', () => { haptic(); if (A && A.checkUpdates) { A.checkUpdates(); $('#upd-sub').textContent = 'Checking for updates…'; } else toast('Updates work in the phone app.'); });
  $('#btn-upd-install').addEventListener('click', () => { haptic(); if (A && A.installUpdate) A.installUpdate(); });
  $('#btn-clear').addEventListener('click', () => { if (A) A.clearTracks(); haptic(); modal.classList.add('hidden'); });

  // ------------------------------------------------------------------ buttons
  $('#btn-3d').addEventListener('click', () => {
    haptic();
    if (S.mode3d) {
      const d = camLocked() && camTarget(), over = d ? { center: [d.lon, d.lat], zoom: camOwn() && CAM.zoom || map.getZoom(), padding: pad() } : {};   // straight above it
      setCam(null); map.easeTo({ pitch: 0, bearing: 0, duration: 900, ...over });
    } else {
      const all = ALL.on && !S.rp && ALL.drawn && viewOf(ALL.at, 17);   // all flights stay in view, with room above for their height
      go3d({ bearing: map.getBearing() || -20, ...(all ? { ...all, zoom: all.zoom - 0.35 } : { zoom: Math.max(map.getZoom(), 14.5) }) });
    }
  });
  $('#btn-locate').addEventListener('click', () => {
    haptic();
    const p = me();
    if (p) { S.follow = false; flyTo(p.lat, p.lon, 15); } else if (A) A.requestLocation();
  });
  if (skyOk()) $('#btn-sky').addEventListener('click', () => { haptic(); openSky(selDrone()); });
  else $('#btn-sky').remove();
  $('#btn-fit').addEventListener('click', () => {
    haptic();
    if (ALL.on && !S.rp) { Object.assign(ALL, { moved: false, box: '' }); return allDraw(); }
    if (fitAll(true) || fitAll(false)) toast('Showing all drones, pilots and you', 1600);
    else toast('No drones to show yet', 1600);
  });

  // ------------------------------------------------------------------ flight replay
  // Jason 2026-11-11: "It is also going to be vital that we can replay the whole flight". The phone saves every Remote ID message
  // (logs/YYYY-MM-DD.jsonl, served to this page at /logs/ by the app). Flights are cut out of those logs here and played back
  // through the normal map, trail, 3D view and drone card, with a timeline you can drag. The iPhone page and the demo replay the
  // demo flights. A flight ends at a gap of 90 s with no signal, or a stop on the ground longer than a minute (a battery swap).
  const RP_GAP = 90, RP_GROUND = 60, SPEEDS = [1, 2, 5, 10, 30, 60];
  function parseFlights(txt) {
    const num = v => typeof v === 'number' ? (isFinite(v) ? v : null) : typeof v === 'string' && v.trim() !== '' && isFinite(+v) ? +v : null;
    const str = (u, k) => u[k] == null ? null : (String(u[k]).trim() || null);
    const ll = (a, b) => a == null || b == null || (Math.abs(a) < 1e-6 && Math.abs(b) < 1e-6) || Math.abs(a) > 90 || Math.abs(b) > 180 ? null : [a, b];
    const open = new Map(), sessions = [];
    for (const ln of txt.split('\n')) {
      if (ln.length < 30 || ln.indexOf('uav') < 0) continue;      // heartbeats and half-written lines
      let o, m;
      try { o = JSON.parse(ln); m = JSON.parse(o.line); } catch (e) { continue; }
      const t = Date.parse(o.t) / 1000;                            // the phone's local time, as the log was written
      if (!isFinite(t) || !m || !m.uav) continue;
      for (const u of Array.isArray(m.uav) ? m.uav : [m.uav]) {
        if (!u || typeof u !== 'object') continue;
        const id = ['serial', 'o4_id', 'MAC', 'ssid', 'device'].map(k => str(u, k)).find(Boolean) || 'unknown';   // as the app names drones
        const h0 = num(u.Height_AGL), up = h0 != null && h0 > -1000 && h0 >= 1.5;
        let s = open.get(id);
        // a new flight after 90 s of silence, unless it was in the air on both sides of the gap (signal lost mid-flight, up to 20 min)
        if (!s || (t - s.last > RP_GAP && !(s.up && up && t - s.last < 1200))) { s = { id, pts: [], pil: [], first: t, last: t, meta: {}, by: new Set() }; open.set(id, s); sessions.push(s); }
        s.last = t; s.up = up;
        const by = o.by || str(u, 'src'); if (by) s.by.add(by);        // a drone detector's serial; "usb", "phone" or "rider" in flights saved by older versions (replay-15)
        for (const k of ['serial', 'model', 'MAC']) { const v = str(u, k); if (v) s.meta[k] = v; }
        const fq = num(u.freq); if (fq != null) s.meta.freq = fq;
        const pl = ll(num(u.pilot_lat), num(u.pilot_lon));
        if (pl) { const q = s.pil[s.pil.length - 1]; if (!q || q[1] !== pl[0] || q[2] !== pl[1]) s.pil.push([t, pl[0], pl[1]]); }
        const p = ll(num(u.lat), num(u.lon));
        if (!p) continue;
        const h = num(u.Height_AGL), g = num(u.AltitudeG), vs = num(u.Vspeed != null ? u.Vspeed : u.UpV), sp = num(u.speed), hd = num(u.direc);
        // [t, lat, lon, height above takeoff, ellipsoid altitude, speed, climb, course, signal]
        s.pts.push([t, p[0], p[1], h != null && h > -1000 ? h : null, g != null && g > -1000 ? g : null,
          sp != null && sp >= 0 && sp <= 150 ? sp : null, vs != null && vs > -50 ? vs : null, hd != null && hd >= 0 && hd < 361 ? hd : null, num(u.rssi)]);
      }
    }
    const out = [];
    for (const s of sessions) {
      const P = s.pts;
      if (P.length < 5) continue;
      const hasH = P.some(p => p[3] != null);
      const air = P.map(p => hasH ? p[3] != null && p[3] >= 1.5 : (p[5] || 0) >= 1);   // carried along the ground is not flying
      const cut = (a, b) => {
        if (a < 0 || P[b][0] - P[a][0] < 10) return;               // a hop of a few seconds is not a flight
        let i = a, j = b;
        while (i > 0 && P[a][0] - P[i - 1][0] <= 15) i--;          // keep 15 s on the ground before take-off
        while (j < P.length - 1 && P[j + 1][0] - P[b][0] <= 15) j++;   // and after landing
        out.push(mkFlight(s, P.slice(i, j + 1)));
      };
      let a = -1, b = -1;
      for (let k = 0; k < P.length; k++) {
        if (!air[k]) continue;
        if (a >= 0 && P[k][0] - P[b][0] > RP_GROUND) { cut(a, b); a = -1; }
        if (a < 0) a = k;
        b = k;
      }
      cut(a, b);
    }
    return out;
  }
  function mkFlight(s, P) {
    const t0 = P[0][0], t1 = P[P.length - 1][0];
    let distM = 0, last = P[0], maxH = 0, top = 0;
    for (const p of P) {
      const dm = dist(last[1], last[2], p[1], p[2]);
      if (dm > 3) { if (dm / Math.max(0.5, p[0] - last[0]) < 45) distM += dm; last = p; }
      if (p[3] != null) maxH = Math.max(maxH, p[3]);
      if (p[5] != null && p[5] < 45) top = Math.max(top, p[5]);
    }
    const pil = s.pil.filter(q => q[0] <= t1);
    return { id: s.id + '@' + Math.round(t0), droneId: s.id, serial: s.meta.serial, model: s.meta.model, mac: s.meta.MAC, freq: s.meta.freq,
      by: [...(s.by || [])], s0: s.first == null ? t0 : s.first, s1: s.last == null ? t1 : s.last,   // s0, s1: first and last heard, on the ground too
      t0, t1, pts: P, pil: pil.length ? pil : s.pil.slice(0, 1), maxH, distM, top };
  }

  // ---------- the list of saved flights
  const RPD = { days: null, err: '', byId: new Map(), cloud: new Map(), opening: '', rev: 0, items: null };
  const rpClock = t => new Date(t * 1000).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', second: '2-digit' });
  const rpDur = s => { s = Math.max(0, Math.round(s)); const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = s % 60; return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(x).padStart(2, '0'); };
  const rpMin = s => s < 90 ? Math.round(s) + ' s' : s < 5400 ? Math.round(s / 60) + ' min' : (s / 3600).toFixed(1) + ' h';
  function rpWhen(f) {   // "11:20 – 11:29 AM"; a flight across noon or midnight keeps both halves: "11:52 AM – 12:06 PM"
    const a = clock(f.t0), b = clock(f.t1);
    return a === b ? a : `${a.slice(-2) === b.slice(-2) ? a.replace(/\s?[AP]M$/, '') : a} – ${b}`;
  }
  const rpDate = f => `${f.day === 'demo' ? 'Demo flight' : dayLabel(f.day)} · ${rpMin(f.t1 - f.t0)}`;
  function dayLabel(day) {
    if (day === 'demo') return 'Demo flights';
    const d = new Date(day + 'T12:00:00'), now = new Date(), y = new Date(now.getTime() - 864e5);
    const md = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    if (d.toDateString() === now.toDateString()) return 'Today · ' + md;
    if (d.toDateString() === y.toDateString()) return 'Yesterday · ' + md;
    return d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', ...(d.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }) });
  }
  async function rpIndex() {
    const days = [];
    RPD.err = '';
    if (A) {
      try {
        const r = await fetch('/logs/index.json', { cache: 'no-store' });
        if (!r.ok) throw new Error('HTTP ' + r.status);
        for (const x of await r.json()) days.push({ day: x.day, size: x.size, src: '/logs/' + x.day + '.jsonl' });
      } catch (e) { RPD.err = 'This app version cannot open its saved flights. Install the latest update.'; }
      if (S.settings.demo) days.push({ day: 'demo', src: '/assets/demo.jsonl' });
    } else days.push({ day: 'demo', src: '../demo.jsonl' });
    const old = new Map((RPD.days || []).map(x => [x.day, x]));   // keep days already read that have not grown since
    RPD.days = days.map(x => { const o = old.get(x.day); return o && o.flights && o.size === x.size ? o : x; });
  }
  async function rpLoadDay(x, drone) {   // drone: read the day only if that drone is in it
    if (x.flights || x.loading || drone && x.without && x.without.has(drone)) return x.flights || [];
    x.loading = true; rpList();
    try {
      const r = await fetch(x.src, { cache: 'no-store' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const text = await r.text();
      if (drone && !text.includes(drone)) { (x.without = x.without || new Set()).add(drone); x.loading = false; rpList(); allBar(); return []; }
      x.flights = parseFlights(text).sort((a, b) => b.t0 - a.t0);
      for (const f of x.flights) { f.day = x.day; RPD.byId.set(f.id, f); }
    } catch (e) { x.flights = []; x.err = true; log('REPLAY', 'could not read ' + x.day + ': ' + e.message); }
    x.loading = false; pastDirty();
    return x.flights;
  }
  // Which flights show: how far back, and which drone detector heard them (replay-14, replay-15). Signed in, the list also has
  // the flights the account's drone detectors sent to the cloud (detectors.js, window.RIDmine).
  const PAST_DAYS = [[7, '7 days'], [30, '30 days'], [90, '90 days'], [0, 'All']], CLOUD_PAGES = 5, MAC_ID = /^([0-9a-f]{2}:){5}[0-9a-f]{2}$/i;
  // Then either every flight, or the drones that flew them ("Drones"); a tap on one lists its own flights (replay-17, replay-18), all
  // of them to begin with: dronedays is that list's own choice. up: a tap on "Drones" opened it, so Back goes there.
  const RPF = { days: 7, by: '', area: '', back: null, tab: 'flights', drone: '', droneDays: 0, up: null };
  if (PAST_DAYS.some(([n]) => n === store.get('pastDays'))) RPF.days = store.get('pastDays');
  const dayOf = t => { const d = new Date(t * 1000); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const daysBack = n => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - n); return d.getTime() / 1000; };   // midnight, n days ago
  const pastDays = () => RPF.drone ? RPF.droneDays : RPF.days;
  const pastFrom = () => pastDays() ? daysBack(pastDays()) : 0;
  const inPast = day => day === 'demo' ? !RPF.by && !RPF.drone && !RPF.area && RPF.tab === 'flights' : !pastDays() || day >= dayOf(pastFrom());
  const droneKey = f => f.serial || f.droneId || (f.demo ? '' : f.id) || '';   // which drone: a flight's or a live one's
  const pastKey = () => RPF.by + '|' + RPF.drone;
  const cloudOn = () => !!window.RIDmine && RIDmine.ready();
  const mineList = () => cloudOn() ? RIDmine.list() : [];

  // Names of the drone detectors paired with this phone, kept so their saved flights keep a name after "Delete"
  let hhNames = store.get('hhNames') || {};
  function noteNames(list) {
    const more = {};
    for (const h of list) if (h.serial && h.name && hhNames[h.serial] !== h.name) more[h.serial] = h.name;
    if (Object.keys(more).length) { hhNames = { ...hhNames, ...more }; store.set('hhNames', hhNames); pastDirty(); }
  }
  function heardName(k) {
    const d = mineList().find(x => x.serial === k); if (d) return d.name;
    for (const c of RPD.cloud.values()) { const f = c.flights.find(x => x.by[0] === k); if (f) return f.name; }
    return (hhNames[k] && window.RIDmine.called(hhNames[k])) || { usb: 'USB receiver', board: 'USB receiver', rider: 'RIDER', phone: 'This phone' }[k] || k;
  }
  function pastSources() {   // key -> name: the paired ones, the account's, then whatever else heard a saved flight
    const keys = new Set(hhList().map(h => h.serial).filter(Boolean));
    for (const d of mineList()) keys.add(d.serial);
    for (const x of RPD.days || []) for (const f of x.flights || []) for (const k of f.by) keys.add(k);
    for (const c of RPD.cloud.values()) for (const f of c.flights) keys.add(f.by[0]);
    return [...keys].map(k => [k, heardName(k)]);
  }

  function pastDirty() { RPD.rev++; rpList(); allDraw(); areaRead(); }
  /** The flights to list. One heard by the phone and by drone detectors in the cloud, or by several of them, shows once: the
   *  longest version of it, the phone's own if that is within 2 min as long. With an area picked, only those that were over it. */
  function pastItems() {
    if (RPD.items && RPD.items.rev === RPD.rev) return RPD.items.list;
    const found = pastFound(), a = pastArea();
    RPD.items = { rev: RPD.rev, found, list: a ? found.filter(f => wasOver(f, a)) : found };
    return RPD.items.list;
  }
  function pastFound() {
    const from = pastFrom(), by = RPF.by, drone = RPF.drone, all = [], got = new Set();
    for (const x of RPD.days || []) if (x.day !== 'demo' && inPast(x.day)) for (const f of x.flights || []) if ((!by || f.by.includes(by)) && (!drone || droneKey(f) === drone)) all.push(f);
    for (const k of drone ? [pastKey(), by + '|'] : [pastKey()])   // one drone's flights: also the ones the whole list already has
      for (const f of (RPD.cloud.get(k) || { flights: [] }).flights) if (f.t1 >= from && (!drone || droneKey(f) === drone) && !got.has(f.id)) { got.add(f.id); all.push(f); }
    const len = f => f.s1 - f.s0 + (f.cloud ? 0 : 120), mac = f => (f.mac || '').toUpperCase();
    const same = (a, b) => (a.droneId && a.droneId === b.droneId) || (mac(a) && mac(a) === mac(b));
    const list = [];
    for (const f of all.sort((a, b) => len(b) - len(a))) {
      const on = f.cloud || list.some(k => k.cloud) ? list.filter(k => (k.cloud || f.cloud) && same(k, f) && Math.min(k.s1, f.s1) - Math.max(k.s0, f.s0) >= (f.s1 - f.s0) / 2) : [];
      for (const k of on) for (const b of f.by) k.heard.add(b);
      if (!on.length) { f.heard = new Set(f.by); list.push(f); }
    }
    return list;
  }

  // Only the flights over one area (area-9). A flight saved on this phone is checked by its own positions, one from the cloud by those
  // the cloud has within 400 m of the area, 40 flights at a time.
  const AR = { key: '', busy: false, err: '', turn: 0 };
  const pastArea = () => RPF.area ? RIDareas.of(RPF.area) : null;
  /** { from, to, secs, low } of its time over the area; null: it never was; false: it never sent a position; undefined: not known yet. */
  function wasOver(f, a) {
    if (f.overKey !== AR.key) { f.overKey = AR.key; f.over = !f.pts ? undefined : f.pts.length ? RIDareas.over(a.points, f.pts) : false; }
    return f.over;
  }
  function areaNew() {   // another area, or its shape changed
    if (!pastArea()) RPF.area = '';
    const key = RPF.area && RPF.area + pastArea().points;
    if (key !== AR.key) Object.assign(AR, { key, busy: false, err: '', turn: AR.turn + 1 });
  }
  function areaShow() {   // the map goes to the area the list is about
    if (!pastArea() || !S.mapReady || ALL.on) return;
    const [s, w, n, e] = RIDareas.box(pastArea().points);
    S.homeDue = S.follow = false; home = null;
    if (!CAM.mode) map.easeTo({ ...viewOf([w, s, e, n], 18), duration: 900 });
  }
  async function areaRead() {
    const a = pastArea(), turn = AR.turn, open = () => AR.turn === turn && (S.kind === 'flights' || !!S.rp);
    const need = () => { pastItems(); return RPD.items.found.filter(f => wasOver(f, a) === undefined).slice(0, 40); };
    if (!a || AR.busy || AR.err || !open() || !need().length) return;
    AR.busy = true;
    const [s, w, n, e] = RIDareas.box(a.points), up = 400 / 111320, out = up / Math.cos(s * Math.PI / 180), near = { s: s - up, w: w - out, n: n + up, e: e + out };
    try {
      for (let some; open() && (some = need()).length;) {
        const got = new Map((await RIDmine.paths(some.map(f => f.flightId), near)).map(p => [p.flightId, p.points]));
        if (AR.turn !== turn) return;
        for (const f of some) f.over = got.has(f.flightId) && RIDareas.over(a.points, got.get(f.flightId).map(([t, ...p]) => [t / 1000, ...p]));
        RPD.rev++; rpList(); allDraw();
      }
    } catch (x) { if (AR.turn === turn) AR.err = x.type ? 'Some flights could not be checked. Try again later.' : 'No connection, so only flights saved on this phone were checked.'; }
    if (AR.turn === turn) { AR.busy = false; RPD.rev++; rpList(); allDraw(); }
  }

  /** The drones that flew the listed flights, the last one heard first. */
  function pastDrones() {
    const m = new Map();
    for (const f of pastItems()) {
      const k = droneKey(f), x = m.get(k);
      if (!x) m.set(k, { k, f, n: 1 }); else { x.n++; if (f.t1 > x.f.t1) x.f = f; }
    }
    return [...m.values()].sort((a, b) => b.f.t1 - a.f.t1);
  }
  /** One drone's own flights, from "Drones"; Back returns to the same place in it. */
  function pastDrone(k) {
    allOff();
    Object.assign(RPF, { drone: k, droneDays: 0, up: { y: inner.scrollTop } });
    pastShow(0); pastCloud(); pastRead();
  }
  function pastUp() { const y = RPF.up.y; Object.assign(RPF, { drone: '', up: null }); pastShow(y); }
  function pastShow(y) { RPD.rev++; S.view = ''; renderSheet(); inner.scrollTop = y; }
  /** "Past flights of this drone" on a drone's page. */
  function droneFlights(d) {
    const k = droneKey(d), fr = S.rp && S.rp.from;
    if (fr && fr.kind === 'flights') { stopReplay(); return pastDrone(k); }
    if (ALL.on && RPF.drone === k) return allList();
    openFlights({ drone: k, back: () => { if (S.st.drones.some(x => x.id === (fr ? fr.sel : d.id))) select('drone', fr ? fr.sel : d.id); } });
  }

  async function openFlights({ by = '', back = null, drone = '', area = '', tab = 'flights' } = {}) {
    if (S.rp) stopReplay(true);
    allOff(); pkOff();
    S.kind = 'flights'; S.sel = 'flights'; S.view = '';
    Object.assign(RPF, { by, back, drone, area, droneDays: 0, up: null, tab }); areaNew(); RPD.cloud = new Map(); RPD.rev++;
    if (curY() > stops().half + 1) setSheet('half');   // closed or less than half open: open to half
    inner.scrollTop = 0;
    renderSheet();
    areaShow();
    if (cloudOn()) RIDmine.load().then(pastDirty);
    pastCloud();
    await rpIndex();
    pastDirty();
    await pastRead();
  }
  /** The last 7 days, and the newest two there are, right away; older days on a tap. For one drone every day, but only the ones it is in;
   *  for an area every day. */
  async function pastRead(all) {
    const near = dayOf(daysBack(7)), drone = RPF.drone;
    if (all || drone || RPF.area) {
      for (const x of (RPD.days || []).filter(y => y.day !== 'demo' && inPast(y.day))) {
        if (S.kind !== 'flights' && !S.rp || RPF.drone !== drone) return;   // left the list meanwhile
        await rpLoadDay(x, drone);
      }
      return;
    }
    const days = (RPD.days || []).filter(x => inPast(x.day) && x.day !== 'demo');
    for (const x of days.filter((y, i) => i < 2 || y.day >= near).concat((RPD.days || []).filter(y => y.day === 'demo'))) await rpLoadDay(x);
  }
  function pastPick(to) {
    if (RPF.drone && to.days != null) RPF.droneDays = to.days;
    else { Object.assign(RPF, to); if (to.days != null) store.set('pastDays', to.days); }
    if (to.tab) allOff();
    areaNew();
    if (to.area) areaShow();
    Object.assign(ALL, { moved: false, box: '' });
    pastDirty(); pastCloud(); pastRead();
  }
  /** What the account's drone detectors sent to the cloud, newest first, back to where the list starts. */
  async function pastCloud() {
    const by = RPF.by, drone = RPF.drone, key = pastKey();
    if (!cloudOn() || by && mineList().length && !mineList().some(d => d.serial === by)) return;   // e.g. heard over USB or by the phone itself: those send nothing to the cloud
    const c = RPD.cloud.get(key) || { flights: [], lost: [], next: 0, busy: false, err: '' };
    if (c.busy) return;
    RPD.cloud.set(key, c); c.busy = true; c.err = ''; pastDirty();
    try {
      for (let n = 0; n < (RPF.area ? 20 : CLOUD_PAGES) && c.next !== null && (!c.next || c.next / 1000 >= pastFrom()); n++) {
        const p = await RIDmine.flights(by, MAC_ID.test(drone) ? 'mac:' + drone : drone, c.next);
        if (RPD.cloud.get(key) !== c) return;   // signed out, or opened again
        for (const f of p.flights) {
          const x = { cloud: true, id: 'cloud:' + f.flightId, flightId: f.flightId, droneId: f.droneId || f.mac, serial: f.droneId || undefined, mac: f.mac, by: [f.by.serial], name: f.by.name,
            t0: f.from / 1000, t1: f.to / 1000, s0: f.from / 1000, s1: f.to / 1000, maxH: f.maxHeight, closest: f.closestM, records: f.records };
          x.day = dayOf(x.t0); c.flights.push(x); RPD.byId.set(x.id, x);
        }
        c.lost.push(...p.lost); c.next = p.next;
        pastDirty();
      }
    } catch (e) { c.err = e.type ? 'Your drone detectors’ flights didn’t load. Try again later.' : 'No connection, so only flights saved on this phone show.'; }
    c.busy = false; pastDirty();
  }
  const playFlight = f => f.cloud ? playCloud(f) : startReplay(f, { kind: 'flights', sel: 'flights' });
  async function playCloud(f) {
    if (RPD.opening) return;
    RPD.opening = f.id; pastDirty();
    let r = null, say = 'That drone never sent its position, so there is nothing to replay.';
    try { r = await RIDmine.track(f); } catch (e) { say = e.type ? 'That flight didn’t open. Try again later.' : 'No connection. This flight needs data.'; }
    RPD.opening = '';
    if (S.kind !== 'flights') return;   // left the list meanwhile
    if (r) startReplay(r, { kind: 'flights', sel: 'flights' }); else { toast(say, 3500); pastDirty(); }
  }

  // ---------- "Show all flights on map" (replay-19): every listed flight of one drone, each in the color of the dot in its
  // row. Only while it is switched on, and never kept. The phone's own flights are drawn from its log, the account's from the cloud
  // (drones.paths, about 200 points a flight), 40 at a time, the newest first.
  const allItems = () => ALL.on ? [...pastItems()].sort((a, b) => b.t0 - a.t0) : [];
  const allName = () => nameOf({ serial: MAC_ID.test(RPF.drone) ? undefined : RPF.drone, model: (pastItems().find(f => f.model) || {}).model });
  function allPath(P) {   // [seconds, lat, lon, height] to a smoothed path; one corner for a drone that never moved
    const clean = cleanTrack(P);
    return clean.length < 2 ? { coords: clean.map(p => [p[2], p[1]]) } : rounded(clean, 2, 2);
  }
  function allLine(f) {   // null: it never sent a position; undefined: not here yet
    if (f.path === undefined && f.pts) f.path = f.pts.length ? allPath(f.pts) : null;
    return f.path && f.path.coords;
  }
  function allSet(on) {
    allOff();
    if (on) {
      ALL.on = true; S.follow = false; S.homeDue = false;
      if (S.mode3d) setCam('free', true);
      setSheet('half');
    }
    pastDirty(); allScroll();
  }
  /** The list moved to the picked flight, or to the switch, so that the flights' rows show under the map. */
  function allScroll() {
    const el = ALL.on && (inner.querySelector('.rp-row.picked') || inner.querySelector('.past-all'));
    if (el) inner.scrollTo({ top: Math.max(0, inner.scrollTop + el.getBoundingClientRect().top - inner.getBoundingClientRect().top - 8), behavior: 'smooth' });
  }
  function allOff() {
    if (!ALL.on) return;
    Object.assign(ALL, { on: false, pick: '', busy: false, err: '', moved: false, box: '', turn: ALL.turn + 1 });
    allDraw();
  }
  function allDraw() {
    allBar();
    if (!S.mapReady) return;
    const F = [], box = [180, 90, -180, -90], list = S.rp ? [] : allItems();
    const old = Math.max(.2, .55 - list.length / 500);   // the more flights, the fainter the older ones
    if (!S.rp && !list.some(f => f.id === ALL.pick)) ALL.pick = '';
    list.forEach((f, i) => {
      const line = allLine(f); if (!line) return;
      const on = f.id === ALL.pick, fresh = i < ALL_COL.length;
      const p = { id: f.id, c: ALL_COL[i % ALL_COL.length], z: on ? 1 : -i, w: on ? 1.6 : fresh ? 1 : .65, o: on ? 1 : (ALL.pick ? .27 : 1) * (fresh ? .95 : old) };
      const add = (k, type, coordinates) => F.push({ type: 'Feature', properties: { ...p, k }, geometry: { type, coordinates } });
      if (line.length > 1) { add('line', 'LineString', line); add('end', 'Point', line[line.length - 1]); }
      add('start', 'Point', line[0]);
      for (const [x, y] of line) { box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y); box[2] = Math.max(box[2], x); box[3] = Math.max(box[3], y); }
    });
    if (F.length || ALL.drawn) map.getSource('allfl').setData(fc(F));
    ALL.drawn = F.length > 0; ALL.at = box;
    ALL.key3d = ''; allDraw3d();
    if (F.length && !ALL.moved && ALL.box !== String(box)) { ALL.box = String(box); map.easeTo({ ...viewOf(box, 17), bearing: 0, duration: 900 }); }
    if (list.length && !ALL.err) allRead();
  }
  /** In 3D each of these paths is at the height it was flown, with a wall down to the ground, as a live drone's is. */
  function allDraw3d() {
    if (!S.mapReady || !map.getLayer('paths3d')) return;
    const on = S.mode3d && S.settings.trail3d && ALL.drawn;
    if (on !== ALL.in3d) { ALL.in3d = on; ALL.key3d = ''; for (const id of ['allfl-case', 'allfl-line']) map.setLayoutProperty(id, 'visibility', on ? 'none' : 'visible'); }
    if (!on) { if (PATHS3D.count) load3d(PATHS3D, null); ALL.flown = []; return; }
    const key = 'z' + Math.round(map.getZoom()) + GM.on;
    if (ALL.key3d === key) return;
    ALL.key3d = key; ALL.flown = [];
    const B = bufs3d(), list = allItems().map((f, i) => ({ f, i })).filter(({ f }) => f.path && f.path.P), few = Math.max(60, Math.floor(30000 / Math.max(1, list.length)));
    list.sort((a, b) => (b.f.id === ALL.pick) - (a.f.id === ALL.pick));   // the picked one first, so that there is always room for it
    for (const { f, i } of list) {
      const r = f.path, P = thinned(r.P, few), g0 = ground3d(r.lon0, r.lat0), on = f.id === ALL.pick, a = on ? 1 : ALL.pick ? 0.3 : i < ALL_COL.length ? 0.95 : 0.6;
      if (g0 == null) { ALL.key3d = ''; continue; }   // its ground isn't loaded yet
      const it = scene3d(r, P, g0, GM.on ? 0 : g0);
      if (!push3d(B, it, rgb(ALL_COL[i % ALL_COL.length]), { wall: on ? 0.34 : ALL.pick ? 0.03 : 0.14, foot: on ? 0.06 : 0.01, age: () => (a - 0.3) / 0.62, w: on ? 1.7 : 1.15 })) break;
      ALL.flown.push({ f, pts: it.pts });
    }
    load3d(PATHS3D, B);
  }
  /** The flight whose path in 3D is nearest to a tap, at most 14 px away. */
  function allNear(x, y) {
    const { m, zoff } = PATHS3D.seen || {}, W = mapBox.clientWidth / 2, H = mapBox.clientHeight / 2;
    let best = null, most = 14;
    if (m) for (const { f, pts } of ALL.flown) {
      let a = null;
      for (const [px, py, pz] of pts) {
        const z = pz - zoff, w = m[3] * px + m[7] * py + m[11] * z + m[15];
        const b = w > 0 ? [W * (1 + (m[0] * px + m[4] * py + m[8] * z + m[12]) / w), H * (1 - (m[1] * px + m[5] * py + m[9] * z + m[13]) / w)] : null;
        if (a && b) {
          const dx = b[0] - a[0], dy = b[1] - a[1], t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1)));
          const far = Math.hypot(a[0] + t * dx - x, a[1] + t * dy - y);
          if (far < most) { most = far; best = f; }
        }
        a = b;
      }
    }
    return best;
  }
  async function allRead() {
    const turn = ALL.turn, need = () => allItems().filter(f => allLine(f) === undefined).slice(0, 40);
    if (ALL.busy || !need().length) return;
    ALL.busy = true;
    try {
      for (let some; (some = need()).length;) {
        const got = new Map((await RIDmine.paths(some.map(f => f.flightId))).map(p => [p.flightId, p.points]));
        for (const f of some) f.path = got.has(f.flightId) ? allPath(got.get(f.flightId).map(([t, ...p]) => [t / 1000, ...p])) : null;
        if (ALL.turn !== turn) return;   // switched off meanwhile
        pastDirty();
      }
    } catch (e) { if (ALL.turn === turn) ALL.err = e.type ? 'Some flights’ paths didn’t load. Try again later.' : 'No connection, so only flights saved on this phone are on the map.'; }
    if (ALL.turn === turn) { ALL.busy = false; pastDirty(); }
  }
  /** A tap on a flight, in its row or on the map: the first shows it, the second replays it. */
  function allPick(f, onMap) {
    if (allLine(f) === null) return toast('That drone never sent its position, so there is no path to show.', 3500);
    if (ALL.pick === f.id) return playFlight(f);
    haptic();
    ALL.pick = f.id;
    if (S.kind !== 'flights') allList(); else if (!onMap && curY() < stops().half - 1) setSheet('half');   // so the map shows
    pastDirty();
    const line = allLine(f), xs = (line || []).map(q => q[0]), ys = (line || []).map(q => q[1]);
    if (!onMap && line) { ALL.moved = true; map.easeTo({ ...viewOf([Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], 17), bearing: 0, duration: 900 }); }
    if (onMap) allScroll();
  }
  function allTap({ x, y }) {
    if (!ALL.on || S.rp) return false;
    const near = ALL.in3d && allNear(x, y);
    if (near) { allPick(near, true); return true; }
    for (const r of [4, 14]) {
      const hit = map.queryRenderedFeatures([[x - r, y - r], [x + r, y + r]], { layers: ALL.in3d ? ['allfl-dot'] : ['allfl-line', 'allfl-dot'] })[0], f = hit && RPD.byId.get(hit.properties.id);
      if (f) { allPick(f, true); return true; }
    }
    return false;
  }
  /** The list these flights are from, half open. */
  function allList() { S.kind = 'flights'; S.sel = 'flights'; S.view = ''; S.follow = false; setSheet('half'); inner.scrollTop = 0; renderSheet(); renderMap(); allScroll(); }
  function allBar() {
    const on = ALL.on && !S.rp, bar = $('#all-bar');
    bar.classList.toggle('hidden', !on);
    if (camShow()) placeCam();
    if (!on) return;
    const list = allItems(), n = list.filter(allLine).length, c = RPD.cloud.get(pastKey());
    const wait = ALL.busy || c && c.busy || (RPD.days || []).some(x => x.loading);
    $('#all-text').textContent = wait ? 'Loading flights…' : `${n === list.length ? n : `${n} of ${list.length}`} flight${list.length === 1 ? '' : 's'} ${RPF.drone ? 'of ' + allName() : 'over ' + (pastArea() || {}).name}`;
  }
  $('#all-text').addEventListener('click', () => { haptic(); if (S.kind !== 'flights') allList(); else setSheet(sheetOpen() ? 'mini' : 'half'); ALL.box = ''; allDraw(); });
  $('#all-x').addEventListener('click', () => { haptic(); allSet(false); });

  function flightsHtml() {
    return `
    <div class="det-head"><button class="back" data-act="back" aria-label="Back">${ICON.back}</button>
      <div class="det-title"><div class="t1" data-f="ftitle"></div><div class="t2" data-f="fsub"></div></div></div>
    <div data-f="ffil"></div>
    <div data-f="flist"></div>
    <div class="meta" style="margin-top:14px">${A ? 'Every drone your drone detector hears is saved on this phone, so its flight can be replayed after it ends. ' +
      'A flight ends at a landing or after 90 s with no signal.' : 'This web page has no drone detector, so only the demo flights can be replayed here.'}</div>`;
  }
  const andList = a => a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1];
  function rpRow(f, all) {   // all: its place among all the flights on the map, or null
    const c = CMAP[f.droneId], none = all != null && allLine(f) === null, on = all != null && ALL.pick === f.id, heard = [...(f.heard || f.by)].map(heardName);
    const facts = none ? 'No path: it never sent its position' : pastArea() && f.over ? `${f.over.secs < 1 ? 'A moment' : rpMin(f.over.secs)} over it${f.over.low == null ? '' : ` · lowest ${ft(f.over.low)} ft`}` : f.cloud ? [f.closest == null ? '' : `Closest ${fmtDist(f.closest)}`, f.maxH == null ? '' : `${f.closest == null ? 'Up' : 'up'} to ${ft(f.maxH)} ft`].filter(Boolean).join(' · ') || `${f.records} messages`
      : `Up to ${ft(f.maxH)} ft · ${fmtDist(f.distM)} flown${f.top ? ` · ${mph(f.top)} mph top` : ''}`;
    const pk = PK.on ? PK.pick.has(f.id) : null;
    return `<div class="row rp-row${on ? ' picked' : ''}${pk === false ? ' pk-out' : ''}" ${pk == null ? 'data-kind="flight"' : `data-kind="pick" role="checkbox" aria-checked="${pk}"`} data-id="${esc(f.id)}" style="--dc:${all != null ? ALL_COL[all % ALL_COL.length] : PAL[c == null ? 0 : c]}">
      ${all != null ? `<span class="rp-dot${none ? ' none' : ''}"></span>` : `<div class="r-icon">${iconSvg(iconOf(f))}</div>`}
      <div class="r-main"><div class="r-title"><span>${rpWhen(f)}</span><span class="rp-len">${rpMin(f.t1 - f.t0)}</span></div>
        ${RPF.drone ? '' : `<div class="rp-sub">${esc(named(f) ? named(f) + ' · ' + shortModel(f) : modelOf(f))}</div>`}
        <div class="rp-sub2">${RPD.opening === f.id ? 'Opening…' : facts}</div>
        ${heard.length ? `<div class="rp-sub2">Heard by ${esc(andList(heard))}</div>` : ''}</div>
      ${pk != null ? `<span class="pk-tick${pk ? ' on' : ''}">${pk ? ICON.check : ''}</span>` : all == null || on ? `<span class="rp-go">${ICON.play}</span>` : ''}</div>`;
  }
  function heardAt(t) { const day = dayOf(t), l = dayLabel(day).split(' · ')[0]; return `${l === 'Today' || l === 'Yesterday' ? l.toLowerCase() : l}, ${clock(t)}`; }
  function pastDroneRow(x) {
    const c = CMAP[x.f.droneId];
    return `<div class="row rp-row rp-drone" data-kind="past-drone" data-id="${esc(x.k)}" style="--dc:${PAL[c == null ? 0 : c]}">
      <div class="r-icon">${iconSvg(iconOf(x.f))}</div>
      <div class="r-main"><div class="r-title"><span>${esc(nameOf(x.f))}</span><span class="rp-len">${x.n} flight${x.n === 1 ? '' : 's'}</span></div>
        ${named(x.f) ? `<div class="rp-sub">${esc(modelOf(x.f))}</div>` : ''}
        <div class="rp-sub2">Last heard ${heardAt(x.f.t1)}</div></div>
      <span class="rp-go">›</span></div>`;
  }
  function pastHead(put) {
    const at = f => inner.querySelector(`[data-f="${f}"]`), k = RPF.drone, a = pastArea(), d = k && { serial: MAC_ID.test(k) ? undefined : k, model: (pastItems().find(f => f.model) || {}).model };
    put(at('ftitle'), k ? esc(nameOf(d)) : a ? `${RPF.tab === 'drones' ? 'Drones' : 'Flights'} over ${esc(a.name)}` : 'Past flights');
    put(at('fsub'), k ? `<span class="mono">${esc(k)}</span>` : RPF.tab === 'drones' ? 'Tap a drone to see its flights' : 'Tap a flight to replay it');
  }
  function pastFilters() {
    if (!A && !cloudOn()) return '';   // the web page: only the demo flights
    const who = pastSources(), days = pastDays(), areas = RIDareas.all(), may = RIDareas.may();
    return (RPF.drone ? nameRow({ serial: MAC_ID.test(RPF.drone) ? '' : RPF.drone, model: (pastItems().find(f => f.model) || {}).model })
      : `<div class="seg past-tab" role="radiogroup" aria-label="What to list">${[['flights', 'Flights'], ['drones', 'Drones']].map(([k, w]) => `<button data-past-tab="${k}" role="radio" aria-checked="${k === RPF.tab}"${k === RPF.tab ? ' class="on"' : ''}>${w}</button>`).join('')}</div>`) +
      `<div class="seg past-days" role="radiogroup" aria-label="How far back">${PAST_DAYS.map(([n, w]) => `<button data-past="${n}" role="radio" aria-checked="${n === days}"${n === days ? ' class="on"' : ''}>${w}</button>`).join('')}</div>` +
      (!areas.length && !may ? '' : `<select class="past-who" data-past-where aria-label="Flown over">${[['', 'Flown anywhere'], ...areas.map(a => [a.id, 'Over ' + a.name]), ...(may ? [['new', 'Draw a new area…']] : [])].map(([k, w]) => `<option value="${esc(k)}"${k === RPF.area ? ' selected' : ''}>${esc(w)}</option>`).join('')}</select>`) +
      (who.length < 2 && !RPF.by ? '' : who.length > 6   // one pick list instead of a wall of buttons
        ? `<select class="past-who" data-past-who aria-label="Heard by">${[['', 'All drone detectors']].concat(who).map(([k, w]) => `<option value="${esc(k)}"${k === RPF.by ? ' selected' : ''}>${esc(w)}</option>`).join('')}</select>`
        : `<div class="past-by" role="radiogroup" aria-label="Heard by">${[['', 'All']].concat(who).map(([k, w]) => `<button data-past-by="${esc(k)}" role="radio" aria-checked="${k === RPF.by}"${k === RPF.by ? ' class="on"' : ''}>${esc(w)}</button>`).join('')}</div>`) +
      ((RPF.drone || RPF.area && RPF.tab === 'flights') && (ALL.on || pastItems().length) ? `<label class="set past-all"><div><div class="set-name">Show all flights on map</div>${ALL.on ? `<div class="set-sub">Tap a flight to see it on the map. Tap it again to replay it.</div>
        <div class="set-sub pa-key"><span class="rp-dot"></span>Start<span class="rp-dot none"></span>End</div>` : ''}</div><input type="checkbox" data-past-all${ALL.on ? ' checked' : ''}><span class="sw"></span></label>` : '');
  }
  /** The report in one line: "6 flights by 2 drones over Home farm in the last 30 days". */
  function areaSum(a) {
    const n = pastItems().length, d = pastDrones().length, many = (x, w) => `<b>${x} ${w}${x === 1 ? '' : 's'}</b>`;
    return `<div class="rp-sum">${many(n, 'flight')}${RPF.drone ? '' : ` by ${many(d, 'drone')}`} over ${esc(a.name)}${pastDays() ? ` in the last ${pastDays()} days` : ''}</div>`;
  }
  function rpList() {
    if (S.view !== 'flights') return;
    const box = inner.querySelector('[data-f="flist"]'), fil = inner.querySelector('[data-f="ffil"]'); if (!box) return;
    const put = (el, h) => { if (el.drawn !== h) { el.innerHTML = h; el.drawn = h; } };
    if (PK.on) return pkList(put, box, fil);
    pastHead(put); put(fil, pastFilters());
    const drones = RPF.tab === 'drones' && !RPF.drone, area = pastArea();
    const c = RPD.cloud.get(pastKey()), from = pastFrom(), rows = new Map(), add = (day, t, html) => { if (!rows.has(day)) rows.set(day, []); rows.get(day).push([t, html]); };
    let h = [RPD.err, c && c.err].filter(Boolean).map(x => `<div class="rp-note">${esc(x)}</div>`).join('');
    if (ALL.err && !(c && c.err)) h += `<div class="rp-note">${esc(ALL.err)}</div><div class="set-buttons"><button class="btn" data-act="allpaths">Try again</button></div>`;
    if (AR.err && !(c && c.err)) h += `<div class="rp-note">${esc(AR.err)}</div><div class="set-buttons"><button class="btn" data-act="areapaths">Try again</button></div>`;
    if (!RPD.days) return put(box, h + '<div class="rp-note">Looking for saved flights…</div>');
    if (area && pastItems().length) h += areaSum(area);
    if (drones) h += pastDrones().map(pastDroneRow).join('');
    else if (ALL.on) allItems().forEach((f, i) => add(f.day, f.t0, rpRow(f, i)));
    else for (const f of pastItems()) add(f.day, f.t0, rpRow(f));
    if (!drones && !RPF.drone) for (const l of (c || { lost: [] }).lost) if (l.at / 1000 >= from) add(dayOf(l.at / 1000), l.at / 1000, `<div class="rp-note">Some flights heard by ${esc(l.by.name)} were lost here: its storage was full.</div>`);
    const unread = RPD.days.filter(x => inPast(x.day) && x.day !== 'demo' && (!x.flights || x.loading)), reading = unread.some(x => x.loading);
    if (!drones && !RPF.drone && !area) for (const x of RPD.days) {
      if (!inPast(x.day)) continue;
      if (x.day === 'demo') for (const f of x.flights || []) add('demo', f.t0, rpRow(f));
      const note = t => add(x.day, -1, t);   // after that day's flights
      if (x.loading) note(`<div class="rp-note">Reading ${x.size ? (x.size / 1e6).toFixed(1) + ' MB of ' : ''}saved signals…</div>`);
      else if (!x.flights) note(`<div class="row rp-day" data-kind="day" data-id="${esc(x.day)}"><div class="r-main"><div class="r-title">Look for flights</div>
        <div class="rp-sub">${(x.size / 1e6).toFixed(1)} MB of saved signals · tap to read</div></div><span class="rp-go">›</span></div>`);
      else if (x.err) note('<div class="rp-note">Could not read this day.</div>');
      else if (!x.flights.length && !RPF.by && !rows.has(x.day)) note('<div class="rp-note">No flights this day (drones were heard only on the ground).</div>');
    }
    const order = [...rows.keys()].sort((a, b) => a === 'demo' ? 1 : b === 'demo' ? -1 : a < b ? 1 : -1);
    let pdf = !drones && pastItems().length ? `<button class="btn pk-open" data-act="pk">${ICON.pdf}Export as PDF</button>` : '';   // on the first day's line
    for (const day of order) h += `<div class="sh-section rp-dayhead">${esc(dayLabel(day))}${pdf}</div>` + (pdf = '', rows.get(day).sort((a, b) => b[0] - a[0]).map(r => r[1]).join(''));
    const busy = c && c.busy, some = drones ? h.includes('rp-drone') : order.some(d => d !== 'demo');
    if ((drones || RPF.drone || area) && reading) h += '<div class="rp-note">Reading saved signals…</div>';
    else if (drones && unread.length) h += `<div class="set-buttons"><button class="btn" data-act="pastdays">Look in ${unread.length} more day${unread.length === 1 ? '' : 's'} on this phone</button></div>`;
    const blind = area && !busy ? RPD.items.found.filter(f => f.over === false).length : 0;
    if (busy) h += `<div class="rp-note">Looking for ${drones ? 'drones' : 'flights'} in your account…</div>`;
    else if (AR.busy) h += '<div class="rp-note">Checking which flights were over it…</div>';
    else if (!some && !(drones || RPF.drone || area ? reading : false) && !AR.err && (A || cloudOn())) {
      const none = !RPD.days.some(x => x.day !== 'demo') && !(c && c.flights.length) && !RPF.by && !RPF.drone && !area && (!pastDays() || !(c && c.next));
      h += `<div class="rp-note">${none ? 'No saved flights yet. Flights show up here once your drone detector has heard a drone.'
        : `No ${drones ? 'drones' : 'flights'}${RPF.drone ? ' of this drone' : ''}${area ? ` over ${esc(area.name)}` : ''}${RPF.by ? ` heard by ${esc(heardName(RPF.by))}` : ''}${pastDays() ? ` in the last ${pastDays()} days. Pick a longer time above to look further back.` : ' yet.'}`}</div>`;
    }
    if (blind) h += `<div class="rp-note">${blind === 1 ? '1 flight' : blind + ' flights'} never sent a position, so nobody can tell if ${blind === 1 ? 'it was' : 'they were'} over it.</div>`;
    if (!busy && c && (c.err || c.next && c.next / 1000 >= from)) h += `<div class="set-buttons"><button class="btn" data-act="pastmore">${c.err ? 'Try again' : drones ? 'Look further back' : 'Show older flights'}</button></div>`;
    put(box, h);
  }

  // ---------- "Export as PDF" (replay-21 to replay-25): pick flights of the list, and report-pdf.js writes the file
  const PK = { on: false, pick: new Set(), busy: '', part: 0, err: '', turn: 0 }, PK_MAX = 50;
  function pkOff() { PK.turn++; Object.assign(PK, { on: false, busy: '', err: '' }); }
  function pkEnd() { const y = PK.y; pkOff(); pastShow(y); }
  function pkStart() {
    PK.y = inner.scrollTop; allOff();
    Object.assign(PK, { on: true, busy: '', err: '', pick: new Set() });
    pkAll(); inner.scrollTop = 0;
  }
  const pkNow = () => [...pastItems()].sort((a, b) => b.t0 - a.t0);
  function pkAll() {
    const all = pkNow(), any = all.some(f => PK.pick.has(f.id));
    PK.pick = new Set(any ? [] : all.slice(0, PK_MAX).map(f => f.id)); PK.err = '';
    pastDirty();
  }
  function pkTap(id) {
    if (PK.busy) return;
    if (PK.pick.has(id)) PK.pick.delete(id);
    else if (PK.pick.size >= PK_MAX) return toast(`One PDF holds up to ${PK_MAX} flights`, 2500);
    else PK.pick.add(id);
    haptic(); PK.err = ''; pastDirty();
  }
  function pkList(put, box, fil) {
    const at = f => inner.querySelector(`[data-f="${f}"]`), all = pkNow(), n = all.filter(f => PK.pick.has(f.id)).length;
    put(at('ftitle'), 'Export as PDF'); put(at('fsub'), `${n} of ${all.length} flight${all.length === 1 ? '' : 's'} picked`);
    put(fil, `<div class="pk-bar">${PK.busy ? `<div class="pk-say"><span>${esc(PK.busy)}</span><i style="width:${Math.round(PK.part * 100)}%"></i></div><button class="btn" data-act="pk-stop">Stop</button>`
      : `<button class="btn" data-act="pk-all">${n ? 'Pick none' : 'Pick all'}</button><button class="btn on" data-act="pk-go"${n ? '' : ' disabled'}>Export PDF</button>`}</div>` +
      (PK.busy && PK.slow ? '<div class="rp-note">The aerial photos can take up to a minute.</div>' : PK.err ? `<div class="rp-note">${esc(PK.err)}</div>` : '') +
      (all.length > PK_MAX ? `<div class="rp-note">One PDF holds up to ${PK_MAX} flights.</div>` : ''));
    let h = '', day = '';
    for (const f of all) { if (f.day !== day) h += `<div class="sh-section rp-dayhead">${esc(dayLabel(day = f.day))}</div>`; h += rpRow(f); }
    put(box, h);
  }
  async function pkMake() {
    const list = pkNow().filter(f => PK.pick.has(f.id)).reverse(), a = pastArea(), drone = RPF.drone, turn = ++PK.turn;   // the oldest first
    const here = () => PK.turn === turn && S.kind === 'flights', say = (w, part) => { if (here()) { PK.busy = w; PK.part = part; pastDirty(); } };
    const each = async (n, work) => { let i = 0; await Promise.all([0, 1, 2, 3].map(async () => { while (i < n && here()) await work(i++); })); };
    const many = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`, day = t => new Date(t * 1000).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
    if (!list.length) return;
    PK.err = ''; PK.slow = false;
    try {
      const flights = []; let done = 0, x;
      say(`Getting ${many(list.length, 'flight')}…`, 0);
      try {
        await each(list.length, async i => {
          const f = list[i], r = f.pts ? f : await RIDmine.track(f), pts = r ? r.pts : [];
          flights[i] = { color: ALL_COL[i % ALL_COL.length], name: named(f), model: modelOf(f), serial: f.serial || '', by: andList([...(f.heard || f.by)].map(heardName)), t0: f.t0, t1: f.t1,
            maxH: r && pts.some(p => p[3] != null) ? r.maxH : f.maxH, distM: r ? r.distM : null, top: r ? r.top : 0, pts, pil: r ? r.pil : [], over: a && pts.length ? RIDareas.over(a.points, pts) : null };
          say(`Got ${++done} of ${many(list.length, 'flight')}…`, done / list.length * 0.5);
        });
      } catch (e) { x = e; }
      if (!here()) return;
      if (x) { PK.err = x.type ? 'Some flights didn’t load. Try again later.' : 'No connection. Flights from your account need data. You can still pick flights saved on this phone.'; return; }
      const zone = style => new Intl.DateTimeFormat('en-US', { timeZoneName: style }).formatToParts(list[0].t0 * 1000).find(p => p.type === 'timeZoneName').value;
      const drones = new Set(list.map(f => droneKey(f) || f.id)).size, d0 = day(list[0].t0), d1 = day(Math.max(...list.map(f => f.t1))), now = Date.now() / 1000;
      const who = drone && (named(list[0]) || modelOf(list[0]));
      const report = {
        title: (drone ? `Flights of ${who}` : 'Drone flights') + (a ? ` over ${a.name}` : ''), range: d0 === d1 ? d0 : `${d0} – ${d1}`, count: `${many(list.length, 'flight')} by ${many(drones, 'drone')}`,
        made: `${day(now)}, ${clock(now)}`, zone: (() => { try { return zone('longGeneric'); } catch (e) { return zone('long'); } })(),
        area: a && { name: a.name, points: a.points, inside: (la, lo) => RIDareas.inside(a.points, la, lo) }, flights,
        fmt: { ft, dist: fmtDist, mph, clock: rpClock, date: t => new Date(t * 1000).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }),
          dur: s => { const v = Math.round(s), h = Math.floor(v / 3600), m = Math.floor(v % 3600 / 60); return h ? `${h} h ${m} min` : m ? `${m} min ${v % 60} s` : `${v} s`; }, min: rpMin },
      };
      const V = RIDpdf.views(report), pics = [], until = Date.now() + 45000; let got = 0;   // after that only the quick photos
      PK.slow = V.some(v => v); say('Getting aerial photos…', 0.5);
      await each(V.length, async i => { pics[i] = await RIDpdf.photo(V[i], until); say(`Got ${++got} of ${many(V.length, 'aerial photo')}…`, 0.5 + got / V.length * 0.5); });
      if (!here()) return;
      const data = RIDpdf.build(report, pics, now), name = `${report.title}, ${report.range}`.replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/ +/g, ' ').slice(0, 90).trim() + '.pdf';
      if (A && A.sharePdf) { let s = ''; for (let i = 0; i < data.length; i += 0x8000) s += String.fromCharCode.apply(null, data.subarray(i, i + 0x8000)); A.sharePdf(name, btoa(s)); }
      else { const l = document.createElement('a'); l.href = URL.createObjectURL(new Blob([data], { type: 'application/pdf' })); l.download = name; l.click(); setTimeout(() => URL.revokeObjectURL(l.href), 60000); }
    } catch (e) { console.error(e); PK.err = 'The PDF could not be made. Try again.'; }
    finally { if (PK.turn === turn) { PK.busy = ''; pastDirty(); } }
  }

  // ---------- the player
  function rpSample(f, t) {   // index of the last message at or before t, and how far toward the next one (no gliding over gaps)
    const P = f.pts;
    let lo = 0, hi = P.length - 1;
    if (t <= P[0][0]) return { i: 0, k: 0 };
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (P[mid][0] <= t) lo = mid; else hi = mid - 1; }
    const a = P[lo], b = P[lo + 1], dt = b ? b[0] - a[0] : 0;
    return { i: lo, k: b && dt > 0 && dt <= LIVE_S ? Math.min(1, (t - a[0]) / dt) : 0 };
  }
  function rpDrone(t) {   // the drone as the live screens would have seen it at time t
    const R = S.rp, f = R.f, P = f.pts, { i, k } = rpSample(f, t), a = P[i], b = P[i + 1] || a;
    const mix = (x, y) => x == null ? null : y == null ? x : x + (y - x) * k;
    const lat = mix(a[1], b[1]), lon = mix(a[2], b[2]), h = mix(a[3], b[3]), g = mix(a[4], b[4]), msl = g == null ? null : g - R.N;
    if (R.ti !== i) {   // the path flown so far, in the live format [t, lat, lon, height, sea level]
      if (R.trk.length > i + 1) R.trk.length = i + 1;
      for (let j = R.trk.length; j <= i; j++) { const p = P[j]; R.trk.push([p[0], p[1], p[2], p[3], p[4] == null ? null : p[4] - R.N]); }
      R.ti = i; R.hd = null;
      for (let j = i; j >= 0 && j > i - 300; j--) if (P[j][7] != null) { R.hd = P[j][7]; break; }
    }
    const track = R.trk.slice();
    if (k > 0) track.push([t, lat, lon, h, msl]);
    let pl = f.pil[0];
    for (const q of f.pil) { if (q[0] <= t) pl = q; else break; }
    return { id: R.id, serial: f.serial, model: f.model, mac: f.mac, freq: f.freq, lat, lon, height: h, altGeo: g, altMsl: msl,
      speed: a[5], vspeed: a[6], heading: a[7], lastHeading: R.hd, rssi: a[8], pilotLat: pl ? pl[1] : null, pilotLon: pl ? pl[2] : null,
      firstSeen: f.t0, lastSeen: k > 0 ? t : a[0], count: i + 1, demo: false, replay: true, track };
  }
  function startReplay(f, from) {
    if (!S.mapReady || !f || !f.pts.length) return;
    if (S.rp) stopReplay(true);
    if (!f.day) { const d0 = new Date(f.t0 * 1000); f.day = `${d0.getFullYear()}-${String(d0.getMonth() + 1).padStart(2, '0')}-${String(d0.getDate()).padStart(2, '0')}`; }
    const p0 = f.pts[0];
    let N = NaN;
    try { if (A && A.geoid) N = Number(A.geoid(p0[1], p0[2])); } catch (e) { }
    if (!isFinite(N)) N = -33.5;                                   // the app's northeast-Ohio fallback (and the iPhone page)
    const dur = f.t1 - f.t0;
    S.liveSt = S.st;                                               // the live picture keeps arriving while the replay runs
    S.rp = { f, id: 'rp:' + f.id, t: f.t0, playing: true, speed: dur > 1200 ? 30 : dur > 300 ? 10 : 5, N, trk: [], ti: -1, hd: null,
      from: from || { kind: S.kind, sel: S.sel }, wall: performance.now(), lastMap: 0, lastSheet: 0, dirty: true, raf: 0, scrub: false };
    CMAP[S.rp.id] = CMAP[f.droneId] != null ? CMAP[f.droneId] : 0;
    // the whole flight, faint and dashed underneath, so you can see where it goes next
    const sp = smoothPath({ id: 'rp-ghost', track: f.pts.map(p => [p[0], p[1], p[2], p[3], null]) });
    smoothCache.delete('rp-ghost');
    map.getSource('rpghost').setData(sp ? { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: sp.coords } } : EMPTY);
    S.kind = 'drone'; S.sel = S.rp.id; S.follow = false; S.view = '';
    allDraw();   // out of the way of the replay
    if (spotPop) { spotPop.remove(); spotPop = null; }
    inner.scrollTop = 0;
    rpRender(true);
    setSheet('peek');
    const pts = f.pts.map(p => [p[2], p[1]]).concat(f.pil.map(q => [q[2], q[1]]));
    const bb = pts.reduce((b, q) => [Math.min(b[0], q[0]), Math.min(b[1], q[1]), Math.max(b[2], q[0]), Math.max(b[3], q[1])], [180, 90, -180, -90]);
    map.easeTo({ ...viewOf(bb, 17), bearing: 0, duration: 900 });
    S.rp.raf = requestAnimationFrame(rpTick);
    if (S.mode3d) setCam('orbit', true);
    haptic();
  }
  function stopReplay(quiet) {
    const R = S.rp; if (!R) return;
    cancelAnimationFrame(R.raf);
    S.rp = null;
    map.getSource('rpghost').setData(EMPTY);
    smoothCache.delete(R.id); delete CMAP[R.id];
    if (S.liveSt) { S.st = S.liveSt; S.t = S.st.t; }
    S.follow = false; S.view = '';
    if (quiet) return;
    const fr = R.from;
    if (fr.kind === 'flights') { S.kind = 'flights'; S.sel = 'flights'; }
    else if (fr.kind === 'drone' && S.st.drones.some(x => x.id === fr.sel)) { S.kind = 'drone'; S.sel = fr.sel; }
    else { S.kind = null; S.sel = null; }
    renderStatus(); renderSheet(); renderMap();
    if (ALL.on) { Object.assign(ALL, { moved: false, box: '' }); setSheet('half'); allDraw(); allScroll(); }
    if (S.mode3d) setCam(camTarget() ? 'orbit' : 'free', true);
    if (fr.back) fr.back();   // it came from another screen (detectors.js)
  }
  function rpTick(now) {
    const R = S.rp; if (!R) return;
    const dt = Math.min(0.25, Math.max(0, (now - R.wall) / 1000)); R.wall = now;
    if (R.playing && !R.scrub) {
      R.t += dt * R.speed;
      if (R.t >= R.f.t1) { R.t = R.f.t1; R.playing = false; }
      R.dirty = true;
    }
    if (R.dirty && now - R.lastMap >= 66) rpRender(now - R.lastSheet >= (R.playing ? 250 : 120));   // map ~15 times a second
    else if (R.sheetDirty && now - R.lastSheet >= 120) { R.sheetDirty = false; R.lastSheet = now; renderSheet(); }   // catch up the card
    R.raf = requestAnimationFrame(rpTick);
  }
  function rpRender(sheetToo) {
    const R = S.rp; if (!R) return;
    R.dirty = false; R.lastMap = performance.now();
    const d = rpDrone(R.t), L = S.liveSt || {};
    S.st = { t: R.t, demo: L.demo, usb: L.usb, me: L.me, drones: [d], aircraft: [], settings: L.settings };
    S.t = R.t;
    if (S.mapReady) renderMap();
    if (CAM.raf) { cancelAnimationFrame(CAM.raf); camFrame(performance.now()); }   // the 3D camera moves in the same frame as the drone
    if (S.follow && !S.mode3d && !S.touching && !map.isMoving() && hasPos(d))
      map.easeTo({ center: [d.lon, d.lat], duration: 0, padding: pad() });
    if (sheetToo) { R.lastSheet = R.lastMap; R.sheetDirty = false; renderSheet(); } else R.sheetDirty = true;
    rpBar();
    R.ms = (R.ms || 0) * 0.9 + (performance.now() - R.lastMap) * 0.1;   // average cost of one replay frame (for debugging)
  }
  function rpProfile(f, cls) {   // height over the whole flight, behind the timeline
    const P = f.pts, t0 = f.t0, dur = Math.max(1, f.t1 - t0), W = 300, H = 38, hmax = Math.max(10, f.maxH) * 1.12;
    const step = Math.max(1, Math.floor(P.length / 300));
    let d = '';
    for (let i = 0; i < P.length; i += step) {
      const p = P[i];
      d += (d ? ' L' : 'M') + ((p[0] - t0) / dur * W).toFixed(1) + ',' + (H - 2 - Math.max(0, p[3] || 0) / hmax * (H - 8)).toFixed(1);
    }
    return `<svg class="${cls}" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none"><path class="ar" d="${d} L${W},${H} L0,${H} Z"/><path class="ln" d="${d}"/></svg>`;
  }
  function rpBarHtml() {
    const f = S.rp.f, dur = Math.max(1, f.t1 - f.t0);
    return `<div class="rp-bar">
      <button class="rp-play" data-act="rpplay" data-f="rpplay" aria-label="Play or pause"></button>
      <div class="rp-mid">
        <div class="rp-track">${rpProfile(f, 'rp-p0')}<div class="rp-done">${rpProfile(f, 'rp-p1')}</div>
          <input class="rp-range" type="range" min="0" max="${dur.toFixed(1)}" step="0.1" value="0" aria-label="Replay position"></div>
        <div class="rp-times"><span data-f="rpclock"></span><span data-f="rppos"></span></div>
      </div>
      <button class="rp-speed" data-act="rpspeed" data-f="rpspeed" aria-label="Replay speed"></button>
    </div>`;
  }
  function rpBar() {
    const R = S.rp, bar = inner.querySelector('.rp-bar'); if (!R || !bar) return;
    const f = R.f, dur = Math.max(1, f.t1 - f.t0), pos = Math.min(dur, R.t - f.t0);
    const rng = bar.querySelector('.rp-range');
    if (!R.scrub && Math.abs(+rng.value - pos) > 0.05) rng.value = pos.toFixed(1);
    bar.style.setProperty('--rp', (pos / dur * 100).toFixed(2) + '%');
    const end = !R.playing && R.t >= f.t1 - 0.05;
    setF(bar, 'rpplay', R.playing ? ICON.pause : end ? ICON.hist : ICON.play);
    setF(bar, 'rpclock', esc(rpClock(R.t)));
    setF(bar, 'rppos', `${rpDur(pos)} / ${rpDur(dur)}`);
    setF(bar, 'rpspeed', R.speed + '×');
  }
  function rpPeekH() {   // closed sheet while replaying: the controls and the height card
    const h = inner.querySelector('.hero');
    return h ? Math.max(150, Math.min(380, Math.round(h.getBoundingClientRect().bottom + inner.scrollTop - sheet.getBoundingClientRect().top + 12))) : 240;
  }
  async function replayDrone(d) {   // "Replay this flight" on a drone's card: its latest flight in the saved log
    toast('Finding this flight…', 1500);
    await rpIndex();
    const days = d.demo ? RPD.days.filter(x => x.day === 'demo') : RPD.days.filter(x => x.day !== 'demo').slice(0, 2);
    let best = null;
    for (const x of days) for (const f of await rpLoadDay(x)) if (f.droneId === d.id && (!best || Math.abs(f.t1 - d.lastSeen) < Math.abs(best.t1 - d.lastSeen))) best = f;
    if (best) startReplay(best, { kind: 'drone', sel: d.id });
    else toast(RPD.err || 'No saved flight for this drone yet', 3000);
  }
  inner.addEventListener('input', e => {
    const R = S.rp; if (!R || !e.target.classList.contains('rp-range')) return;
    R.scrub = true; R.t = R.f.t0 + +e.target.value; R.dirty = true;
  });
  const endScrub = e => { if (S.rp && e.target.classList && e.target.classList.contains('rp-range')) { S.rp.scrub = false; S.rp.wall = performance.now(); } };
  inner.addEventListener('change', endScrub);
  inner.addEventListener('change', e => {
    if (!e.target.matches('[data-past-where]')) return;
    haptic();
    if (e.target.value !== 'new') return pastPick({ area: e.target.value });
    e.target.value = RPF.area;
    RIDareas.start({ then: id => { if (id) pastPick({ area: id }); } });
  });
  inner.addEventListener('change', e => { if (e.target.matches('[data-past-who]')) { pastPick({ by: e.target.value }); haptic(); } else if (e.target.matches('[data-past-all]')) { haptic(); allSet(e.target.checked); } });
  inner.addEventListener('pointerup', endScrub, true);
  inner.addEventListener('touchend', endScrub, true);
  // detectors.js opens the list for one drone detector; cloud.js empties it on signing out
  window.RIDpast = { open: openFlights, forget() { allOff(); RPD.cloud = new Map(); RPF.by = RPF.area = ''; RPF.back = null; areaNew(); pastDirty(); } };
  RIDareas.onChange(() => { RIDalerts.changed(); areaNew(); pastDirty(); });
  RIDareas.init({
    map, store, haptic, toast, esc, report,
    drawing(on, box) {
      document.body.classList.toggle('drawing', on); $('#draw-bar').classList.toggle('hidden', !on);
      placeAttrib(); placeMarks();
      if (!on) return camUI();
      S.homeDue = S.follow = false; home = null;
      if (CAM.mode) setCam(null);
      map.easeTo({ ...(box ? viewOf([box[1], box[0], box[3], box[2]], 18) : { padding: pad() }), pitch: 0, bearing: 0, duration: 700 });
    },
    show: toArea,
  });
  RIDowners.onChange(() => { if (S.st) renderSheet(); });
  RIDnames.onChange(() => { RIDalerts.changed(); if (!S.st) return; allBar(); renderSheet(); if (S.mapReady) renderMap(); });
  // detectors.js makes flights from the cloud with these; parse, stop and state are for debugging over USB
  window.RIDrp = { parse: parseFlights, start: (f, from) => startReplay(f, from), stop: () => stopReplay(), state: () => S.rp, flight: mkFlight, model: modelOf, icon: d => iconSvg(iconOf(d)) };

  function openWanted() {
    if (S.want && Date.now() > S.want.until) S.want = null;
    const d = S.want && S.st && S.st.drones.find(d => [d.id, d.serial, d.mac].some(n => n && n.toUpperCase() === S.want.id));
    if (d) select('drone', d.id, true);
  }

  // ------------------------------------------------------------------ entry points from Android
  window.RID = {
    onState(st) {
      if (!st || !st.drones) return;
      if (S.rp) {   // replaying: keep the live picture for when the replay ends; the replay draws the map and card
        S.liveSt = st; assignColors(st.drones);
        if (st.settings) { const lab = S.settings.labels; Object.assign(S.settings, st.settings); if (lab !== S.settings.labels) applyLabels(); }
        renderStatus(); if (window.RIDmine) RIDmine.tick(); return;
      }
      S.st = st; S.t = st.t;
      noteNames(hhList());
      assignColors(st.drones);
      if (st.settings) {
        const lab = S.settings.labels;
        Object.assign(S.settings, st.settings);
        if (lab !== S.settings.labels) applyLabels();
      }
      renderStatus(); renderOffline();
      if (window.RIDmine) RIDmine.tick();
      if (S.mapReady) { renderMap(); openingView(); firstFit(); followCam(); }
      renderSheet(); openWanted();
      if (!WIND.at && !WIND.asked && (me() || S.mapReady)) { WIND.asked = true; loadWind(); }
      if (S.mapReady && !AV.box && !AV.busy && S.fitted) loadAviation(false);
    },
    onAlert(a) { showBanner(a); },
    onUpdate(u) {
      renderUpdate(u);
      if (u.webUpdated) toast('New screens downloaded. Reloading…', 2500);
      else if (u.appReady && S.updToasted !== u.appReadyName) { S.updToasted = u.appReadyName; toast(`Update ${esc(u.appReadyName)} is ready. Tap the round button at the top right, then Install update.`, 7000); }
    },
    onReport(ok, name) {
      if (ok) RIDreports.open(name); else toast('Could not save the report.');
    },
    setInsets(t, b) {
      setTimeout(placeAttrib, 50);
      S.safeTop = t; S.safeBottom = b;
      document.documentElement.style.setProperty('--safe-top', t + 'px');
      document.documentElement.style.setProperty('--safe-bottom', b + 'px');
      setSheet(S.sheet);
    },
    setKeyboard(h) { keyboard = h; fitKeyboard(); },   // Android: how much of the screen its keyboard covers, 0 when it is away
    /** A tapped alert. The drone may not be here yet: the app has just opened, or only the cloud heard it. */
    /** Tapped news of a drone detector: its page. */
    detector(serial) { RIDareas.stop(); if (window.RIDmine) openDetectors([{ serial }]); },
    select(id) { RIDareas.stop(); if (S.rp) stopReplay(true); allOff(); S.want = { id: id.toUpperCase(), until: Date.now() + 60000 }; openWanted(); },
    back() {
      if (RIDareas.drawing()) { RIDareas.leave(); return true; }
      if (window.RIDmine && RIDmine.closeWifi()) return true;
      if (!modal.classList.contains('hidden')) { if (setPage !== 'main') setBack(); else modal.classList.add('hidden'); return true; }
      if (!goModal.classList.contains('hidden')) { goModal.classList.add('hidden'); return true; }
      if (!imgModal.classList.contains('hidden')) { imgModal.classList.add('hidden'); return true; }
      if (!repModal.classList.contains('hidden')) { repModal.classList.add('hidden'); return true; }
      if (S.sel) { deselect(); return true; }
      if (sheetOpen()) { setSheet('peek'); return true; }
      return false;
    },
  };
  setSheet(store.get('sheetMini') ? 'mini' : 'peek');

  // ------------------------------------------------------------------ browser preview (no Android): replay the demo flight
  const DEV = { demo: true };
  if (!A) {
    // iPhone / web page: notch and home-bar room from the browser, and the phone's own GPS when allowed (else the demo spot)
    const probe = document.createElement('div');
    probe.style.cssText = 'position:fixed;visibility:hidden;padding-top:env(safe-area-inset-top,0px);padding-bottom:env(safe-area-inset-bottom,0px)';
    document.body.appendChild(probe);
    const insets = () => { const cs = getComputedStyle(probe); RID.setInsets(parseFloat(cs.paddingTop) || 0, parseFloat(cs.paddingBottom) || 0); };
    insets(); addEventListener('resize', () => setTimeout(insets, 150));
    // a home-screen page on the iPhone resumes the old copy when reopened: look for newer screens whenever it comes back
    let webV = null;
    const checkV = () => fetch('version.json', { cache: 'no-store' }).then(r => r.json())
      .then(j => { if (webV == null) webV = j.web; else if (j.web !== webV) location.reload(); }).catch(() => { });
    checkV(); document.addEventListener('visibilitychange', () => { if (!document.hidden) checkV(); });
    let gps = null;
    if (navigator.geolocation) navigator.geolocation.watchPosition(
      p => { gps = { lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy, heading: p.coords.heading, age: 0 }; },
      () => { }, { enableHighAccuracy: true, maximumAge: 5000 });
    // ?live=board | rider | all: real detectors on the Mac's USB through tools/live_bridge.py, one detector's view each
    // (Jason 2026-11-11: "two different displays of the app, one for the drone tag rider and one for the drone detector")
    const LIVE = new URLSearchParams(location.search).get('live');
    if (LIVE != null) {
      const nm = { board: 'Single radio board', triple: 'Three-radio board', rider: 'Dronetag RIDER' }[LIVE] || 'All detectors';
      document.querySelector('.brand-name').textContent = nm; document.title = nm;
      // "you are here" for field tests (Jason: "I need to be able to put an address in or coordinates in to show where I am
      // located"): tap the header, type an address or "lat, lon", or take the pilot spot the controller broadcasts
      const box = document.createElement('div');
      box.className = 'me-box glass liquid hidden';
      box.innerHTML = '<div class="me-t">Where are you?</div><input id="me-q" placeholder="Address, or lat, lon" autocomplete="off" spellcheck="false">' +
        '<div class="me-row"><button class="btn primary" data-me="set">Set</button><button class="btn" data-me="pilot">Use takeoff spot</button>' +
        '<button class="btn" data-me="close">Close</button></div><div class="me-msg">Applies to both displays.</div>';
      document.body.appendChild(box);
      document.querySelector('#brand').addEventListener('click', () => box.classList.toggle('hidden'));
      box.addEventListener('click', async e => {
        const b = e.target.closest('[data-me]'); if (!b) return;
        const msg = box.querySelector('.me-msg');
        if (b.dataset.me === 'close') { box.classList.add('hidden'); return; }
        let qs;
        if (b.dataset.me === 'pilot') qs = 'use=takeoff';
        else {
          const v = box.querySelector('#me-q').value.trim(); if (!v) return;
          const m = v.match(/^\s*(-?\d+(?:\.\d+)?)\s*[, ]\s*(-?\d+(?:\.\d+)?)\s*$/);
          qs = m ? `lat=${m[1]}&lon=${m[2]}` : 'q=' + encodeURIComponent(v);
        }
        msg.textContent = 'Setting…';
        try {
          const r = await (await fetch('/live/me?' + qs, { cache: 'no-store' })).json();
          msg.textContent = r.ok ? 'Set. Both displays use it now.' : r.error;
          if (r.ok) setTimeout(() => box.classList.add('hidden'), 1500);
        } catch (x) { msg.textContent = 'Could not reach the detector bridge.'; }
      });
      setInterval(async () => {
        try {
          const st = await (await fetch('/live/state.json' + (LIVE ? '?src=' + encodeURIComponent(LIVE) : ''), { cache: 'no-store' })).json();
          if (gps && !(st.me && st.me.manual)) st.me = gps;   // a spot typed in wins over the browser's guess
          st.settings = Object.assign({}, S.settings, { demo: false });
          RID.onState(st);
        } catch (e) { }
      }, 1000);
    } else
    fetch('../demo.jsonl', { cache: 'no-cache' }).then(r => r.text()).then(txt => {
      const rows = txt.trim().split('\n').map(l => JSON.parse(l));
      const drones = new Map(), me0 = { lat: 40.4362, lon: -81.1251, acc: 6, heading: 25, age: 0 };   // a road in the demo area (the web page's stand-in for you)
      let i = 0, simT = Date.parse(rows[0].t) / 1000;
      const num = v => (typeof v === 'number' && isFinite(v)) ? v : null;
      function ingest(line, now) {
        let o; try { o = JSON.parse(line); } catch (e) { return; }
        for (const u of o.uav || []) {
          const id = u.serial || u.MAC || 'unknown';
          let d = drones.get(id);
          if (!d) { d = { id, firstSeen: now, count: 0, track: [], demo: true }; drones.set(id, d); }
          d.lastSeen = now; d.count++;
          d.serial = u.serial; d.model = u.model; d.mac = u.MAC; d.rssi = num(u.rssi); d.freq = num(u.freq);
          d.height = num(u.Height_AGL) != null && u.Height_AGL > -1000 ? u.Height_AGL : null;
          d.altGeo = num(u.AltitudeG) != null && u.AltitudeG > -1000 ? u.AltitudeG : null;
          d.altMsl = d.altGeo != null ? d.altGeo + 33.5 : null;
          d.speed = num(u.speed); d.vspeed = num(u.Vspeed) != null && u.Vspeed > -50 ? u.Vspeed : null;
          d.heading = num(u.direc) != null && u.direc < 361 ? u.direc : null; if (d.heading != null) d.lastHeading = d.heading;
          if (num(u.lat) && num(u.lon)) { d.lat = u.lat; d.lon = u.lon; d.track.push([now, u.lat, u.lon, d.height, d.altMsl]); }
          if (num(u.pilot_lat) && num(u.pilot_lon)) { d.pilotLat = u.pilot_lat; d.pilotLon = u.pilot_lon; }
        }
      }
      setInterval(() => {
        const now = Date.now() / 1000;
        if (DEV.demo) {
          const target = simT + (+(new URLSearchParams(location.search).get('speed')) || 3);
          while (i < rows.length && Date.parse(rows[i].t) / 1000 <= target) { ingest(rows[i].line, now); i++; }
          simT = target;
          if (i >= rows.length) { i = 0; simT = Date.parse(rows[0].t) / 1000; drones.clear(); }
        }
        RID.onState({ t: now, demo: DEV.demo, usb: { state: 'no-device' }, me: gps || me0, drones: [...drones.values()], aircraft: [], settings: Object.assign({}, S.settings, { demo: DEV.demo }) });
      }, 1000);
    });
  }
})();
