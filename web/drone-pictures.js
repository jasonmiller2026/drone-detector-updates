/* Drone Detector Pro - which drone picture a model name gets, and the picture built from it (spec see-drones-nearby.md).
   The pictures in drones/ come from research/drone-drawings through tools/make_drone_pictures.py.
   Only a name that means one drone is listed, with two exceptions Jason chose: the serial numbers DJI gave to two sprayers at once,
   "T50 or T25" and "T40 or T20P", get the T50's and the T40's picture, and the plate names both. "T30 or T10" keeps the picture app.js
   draws, six arms against four, and so do a maker without a model and a model nobody has drawn. Never add another look-alike here. */
'use strict';
window.RIDpics = (function () {
  const ROTORS = window.RIDROTORS || {};
  const NAMES = {
    mini5: ['DJI Mini 5 Pro'], mini4: ['DJI Mini 4 Pro'], mini3: ['DJI Mini 3', 'DJI Mini 3 Pro'], mini2: ['DJI Mini 2', 'DJI Mini 2 SE', 'DJI Mini 4K'],
    neo: ['DJI Neo'], neo2: ['DJI Neo 2'], flip: ['DJI Flip'], air2s: ['DJI Air 2S', 'DJI Mavic Air 2'], air3: ['DJI Air 3', 'DJI Air 3S'],
    mavic2: ['DJI Mavic 2 Pro', 'DJI Mavic 2 Zoom'],
    mavic3: ['DJI Mavic 3', 'DJI Mavic 3 Classic', 'DJI Mavic 3 Pro', 'DJI Mavic 3 Cine', 'DJI Mavic 3 Pro Cine'],
    mavic3e: ['DJI Mavic 3E', 'DJI Mavic 3T'], mavic4: ['DJI Mavic 4 Pro'],
    phantom4: ['DJI Phantom 4', 'DJI Phantom 4 Advanced', 'DJI Phantom 4 Pro', 'DJI Phantom 4 Pro V2.0', 'DJI Phantom 4 RTK', 'DJI Phantom 4 Multispectral'],
    avata2: ['DJI Avata 2'], fpv: ['DJI FPV'], inspire2: ['DJI Inspire 2'], inspire3: ['DJI Inspire 3'],
    matrice4: ['DJI Matrice 4E', 'DJI Matrice 4T'], matrice4d: ['DJI Matrice 4D', 'DJI Matrice 4TD'],
    m30: ['DJI Matrice 30', 'DJI Matrice 30T', 'DJI Matrice 30 Dock', 'DJI Matrice 30T Dock'],
    m350: ['DJI Matrice 350 RTK', 'DJI Matrice 300 RTK'], m400: ['DJI Matrice 400'], m600: ['DJI Matrice 600 Pro'],
    flycart30: ['DJI FlyCart 30'], flycart100: ['DJI FlyCart 100'],
    t10: ['DJI Agras T10'], t20p: ['DJI Agras T20P'], t25: ['DJI Agras T25', 'DJI Agras T25P'], t30: ['DJI Agras T30'], t40: ['DJI Agras T40', 'DJI Agras T40 or Agras T20P'],
    t50: ['DJI Agras T50', 'DJI Agras T50 or Agras T25'], t70p: ['DJI Agras T70P'], t100: ['DJI Agras T100'],
    skydio2: ['Skydio 2', 'Skydio 2+', 'Skydio 2 or Skydio 2+'], x2: ['Skydio X2', 'Skydio X2E'], x10: ['Skydio X10', 'Skydio X10E'], r10: ['Skydio R10'],
    astro: ['Freefly Systems Astro'], altax: ['Freefly Systems Alta X', 'Freefly Systems Alta X Gen2'], firefly: ['Parallel Flight Firefly'],
    evo2: ['Autel EVO II', 'Autel EVO II V3'], evolite: ['Autel EVO Lite', 'Autel EVO Lite+', 'Autel EVO Lite or EVO Lite+'],
    evomax: ['Autel EVO Max', 'Autel EVO Max 4T'], anafi: ['Parrot ANAFI USA'], if800: ['Inspired Flight IF800'], if1200: ['Inspired Flight IF1200A'],
    lemur: ['BRINC Lemur 2'], responder: ['BRINC Responder'], hylio: ['Hylio AG-272'], xag: ['XAG P100 Pro'], anzu: ['Anzu Raptor'],
    antigravity: ['Antigravity A1'], atom2: ['Potensic ATOM 2'], hover: ['HoverAir X1'],
  };
  const KEY = new Map();
  for (const k in NAMES) if (ROTORS[k]) for (const n of NAMES[k]) KEY.set(n.toLowerCase(), k);

  /** The picture for a model name, or ''. An ending in brackets only tells versions of one model apart, "(64 GB)", unless it says we aren't sure. */
  function keyOf(model) {
    const m = String(model || '').trim().toLowerCase();
    return KEY.get(m) || KEY.get(/\((probably|rid module)\)$/.test(m) ? '' : m.replace(/\s*\([^()]*\)$/, '')) || '';
  }

  /** The model number on spray and cargo drones: T40 and T50 look the same from above. In the drone's own color, so it goes gray with it.
      Across the middle on today's picture; on a drawing it sits behind the body, which is what tells the models apart. */
  function plate(text, tail) {
    const n = text.length, fs = tail ? (n > 5 ? 19 : n > 3 ? 20 : 23) : n > 5 ? 17 : n > 3 ? 21 : 25, w = Math.max(tail ? 42 : 46, n * fs * .64 + (tail ? 10 : 14));
    const y = tail ? 152 : 100, h = tail ? 26 : 30;
    return `<rect x="${(100 - w / 2).toFixed(1)}" y="${y - h / 2}" width="${w.toFixed(1)}" height="${h}" rx="${tail ? 8 : 9}" fill="rgba(8,12,18,.86)" stroke="var(--acc)" stroke-width="2"/>` +
      `<text x="100" y="${(y + fs * .36).toFixed(1)}" text-anchor="middle" font-size="${fs}" font-weight="900" fill="#fff" font-family="Inter,system-ui,sans-serif" letter-spacing="-.5">${text}</text>`;
  }

  // Two small picture files per model, the body and one propeller, so many drones of one model cost little. Each propeller is an element
  // of its own: the phone's graphics chip turns it, and nothing is drawn again while it turns.
  function build(key, number) {
    const q = ROTORS[key], pct = v => +(v / 2).toFixed(3) + '%', size = pct(2 * q.r);
    const rotor = ([x, y, a, way], low) => `<div class="rotor ${way > 0 ? 'r' : 'l'}${low ? ' low' : ''}" style="left:${pct(x - q.r)};top:${pct(y - q.r)};width:${size};height:${size}">` +
      `${low ? '' : '<i class="disc"></i>'}<img class="blade" src="drones/${key}-p.webp" style="transform:rotate(${a}deg)" alt="" draggable="false"></div>`;
    // position lights at the ends of the front and rear arms, as today's picture has them: red in front, green behind
    const far = Math.max(...q.p.map(m => Math.abs(m[1] - 100))), lights = q.p.filter(m => Math.abs(m[1] - 100) > far * .5).map(([x, y]) => {
      const f = y < 100, d = Math.hypot(x - 100, y - 100) || 1, s = q.r * .42, lx = x + (x - 100) / d * s, ly = y + (y - 100) / d * s;
      return `<circle cx="${lx.toFixed(1)}" cy="${ly.toFixed(1)}" r="9" fill="url(#g-${f ? 'red' : 'green'})"/><circle cx="${lx.toFixed(1)}" cy="${ly.toFixed(1)}" r="2.4" fill="${f ? '#ffc2c2' : '#c4ffda'}"/>`;
    }).join('');
    return `<div class="dsvg dpic" data-pic="${key}" data-num="${number || ''}">${q.l.map(m => rotor(m, true)).join('')}<img class="body" src="drones/${key}.webp" alt="" draggable="false">${q.p.map(m => rotor(m)).join('')}` +
      `<svg class="led" viewBox="0 0 200 200">${lights}</svg>${number ? `<svg class="num" viewBox="0 0 200 200">${plate(number.replace('/T', '/'), true)}</svg>` : ''}</div>`;
  }
  const made = new Map();
  function html(key, number) {
    const id = key + '|' + (number || '');
    if (!made.has(id)) made.set(id, build(key, number));
    return made.get(id);
  }
  /** A picture that can't be loaded: its models go back to the picture app.js draws. */
  const drop = key => { for (const [n, k] of KEY) if (k === key) KEY.delete(n); };
  return { keyOf, html, plate, drop, NAMES };
})();
