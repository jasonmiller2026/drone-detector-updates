/* Picked flights as a PDF (replay-21 to replay-25). It writes the file itself, with the two Helveticas every PDF reader has, so the
 * words can be searched and copied and no library is needed. app.js picks the flights and hands the finished file to the phone.
 *
 * report: { title, range, count, made, zone, area: { name, points, inside(lat, lon) } | null, fmt: { ft, dist, mph, clock, date, dur, min },
 *   flights: [{ color, name, model, serial, by, t0, t1, maxH, distM, top, over: { from, to, secs, low } | null, pts, pil }] }
 * pts: [t, lat, lon, height, , speed, , direction, …]; none for a drone that never sent its position.
 */
window.RIDpdf = (() => {
  'use strict';
  const PW = 612, PH = 792, M = 42, IN = PW - 2 * M;   // US Letter, in points
  const INK = '#111827', SOFT = '#5b6472', RULE = '#d5dae1', AREA = '#7c5cff', SHADE = '#ece7ff';

  // ---------- letters: Windows-1252, and how wide each is (Helvetica's own widths, 1/1000 of the size, from the space on)
  const EXTRA = '€\0‚ƒ„…†‡ˆ‰Š‹Œ\0Ž\0\0‘’“”•–—˜™š›œ\0žŸ';
  const LATIN = '333 556 556 556 556 260 556 333 737 370 556 584 0 737 333 400 549 333 333 333 576 537 278 333 333 365 556 834 834 834 611 667 667 667 667 667 667 1000 722 667 667 667 667 278 278 278 278 722 722 778 778 778 778 778 584 778 722 722 722 722 667 667 611 556 556 556 556 556 556 889 500 556 556 556 556 278 278 278 278 556 556 556 556 556 556 556 549 611 556 556 556 556 500 556 500';
  const WIDE = {
    n: ('278 278 355 556 556 889 667 191 333 333 389 584 278 333 278 278 556 556 556 556 556 556 556 556 556 556 278 278 584 584 584 556 1015 667 667 722 722 667 611 778 722 278 500 667 556 833 722 778 667 778 722 667 611 722 667 944 667 667 611 278 278 278 469 556 333 556 556 500 556 556 278 556 556 222 222 500 222 833 556 556 556 556 333 500 278 556 500 722 500 500 500 334 260 334 584 0 556 0 222 556 333 1000 556 556 333 1000 667 333 1000 0 611 0 0 222 222 333 333 350 556 1000 333 1000 500 333 944 0 500 667 278 ' + LATIN).split(' ').map(Number),
    b: ('278 333 474 556 556 889 722 238 333 333 389 584 278 333 278 278 556 556 556 556 556 556 556 556 556 556 333 333 584 584 584 611 975 722 722 722 722 667 611 778 722 278 556 722 611 833 722 778 667 778 722 667 611 722 667 944 667 667 611 333 278 333 584 556 333 556 611 556 611 556 333 611 611 278 278 556 278 889 611 611 611 611 389 556 333 611 556 778 556 556 500 389 280 389 584 0 556 0 278 556 500 1000 556 556 333 1000 667 333 1000 0 611 0 0 278 278 500 500 350 556 1000 333 1000 556 333 944 0 500 667 278 333 556 556 556 556 280 556 333 737 370 556 584 0 737 333 400 549 333 333 333 576 556 278 333 333 365 556 834 834 834 611 722 722 722 722 722 722 1000 722 667 667 667 667 278 278 278 278 722 722 778 778 778 778 778 584 778 722 722 722 722 667 667 611 556 556 556 556 556 556 889 556 556 556 556 556 278 278 278 278 611 611 611 611 611 611 611 549 611 611 611 611 611 556 611 556').split(' ').map(Number),
  };
  /** As the PDF's letters; one it has no letter for loses its accent, or becomes "?". */
  function enc(s) {
    let r = '';
    for (const c of String(s == null ? '' : s).replace(/[\u2000-\u200a\u202f\u00a0\s]/g, ' ')) {
      const u = c.codePointAt(0), x = EXTRA.indexOf(c);
      if (u >= 32 && u < 127 || u > 160 && u < 256) r += c;
      else if (x >= 0 && u) r += String.fromCharCode(128 + x);
      else if (c === '−') r += '-';
      else { const plain = c.normalize('NFD').replace(/[\u0300-\u036f]/g, ''); r += /^[ -~]+$/.test(plain) ? plain : /\p{M}|\u200d|\ufe0f/u.test(c) ? '' : '?'; }
    }
    return r;
  }
  const wide = (e, size, bold) => { let w = 0; for (let i = 0; i < e.length; i++) w += WIDE[bold ? 'b' : 'n'][e.charCodeAt(i) - 32] || 0; return w * size / 1000; };
  /** As much of it as fits, with "…" when it is cut. */
  function fit(e, max, size, bold) {
    if (max == null || wide(e, size, bold) <= max) return e;
    while (e && wide(e + '\x85', size, bold) > max) e = e.slice(0, -1);
    return e.trimEnd() + '\x85';
  }
  function wrap(s, max, size, bold) {
    const out = []; let line = '';
    for (const w of s.split(' ')) { const next = line ? line + ' ' + w : w; if (line && wide(enc(next), size, bold) > max) { out.push(line); line = w; } else line = next; }
    if (line) out.push(line);
    return out;
  }

  // ---------- pages
  const n2 = v => String(+v.toFixed(2));
  const rgb = h => [1, 3, 5].map(i => n2(parseInt(h.slice(i, i + 2), 16) / 255)).join(' ');
  function paper() {
    const pages = [];
    let ops;
    const Y = y => n2(PH - y);
    const D = {
      pages,
      page() { ops = []; pages.push(ops); ops.pics = new Set(); },
      text(x, y, s, { size = 9, bold = false, color = INK, right = false, mid = false, max = null } = {}) {
        const e = fit(enc(s), max, size, bold), w = wide(e, size, bold);
        ops.push(`BT /${bold ? 'B' : 'R'} ${n2(size)} Tf ${rgb(color)} rg ${n2(right ? x - w : mid ? x - w / 2 : x)} ${Y(y)} Td (${e.replace(/[\\()]/g, '\\$&')}) Tj ET`);
        return w;
      },
      rect(x, y, w, h, fill, line) { ops.push(`${fill ? rgb(fill) + ' rg ' : ''}${line ? rgb(line) + ' RG 0.7 w ' : ''}${n2(x)} ${Y(y + h)} ${n2(w)} ${n2(h)} re ${fill && line ? 'B' : fill ? 'f' : 'S'}`); },
      line(P, color, w, shut) { if (P.length > 1) ops.push(`${rgb(color)} RG ${n2(w)} w 1 J 1 j ${P.map(([x, y], i) => `${n2(x)} ${Y(y)} ${i ? 'l' : 'm'}`).join(' ')} ${shut ? 's' : 'S'}`); },
      dot(x, y, r, fill, line, w = 1) {
        const k = r * 0.5523, p = (a, b) => `${n2(x + a)} ${Y(y + b)}`;
        ops.push(`${fill ? rgb(fill) + ' rg ' : ''}${line ? `${rgb(line)} RG ${n2(w)} w ` : ''}${p(r, 0)} m ${p(r, k)} ${p(k, r)} ${p(0, r)} c ${p(-k, r)} ${p(-r, k)} ${p(-r, 0)} c ${p(-r, -k)} ${p(-k, -r)} ${p(0, -r)} c ${p(k, -r)} ${p(r, -k)} ${p(r, 0)} c ${fill && line ? 'b' : fill ? 'f' : 's'}`);
      },
      clip(x, y, w, h, draw) { ops.push(`q ${n2(x)} ${Y(y + h)} ${n2(w)} ${n2(h)} re W n`); draw(); ops.push('Q'); },
      picture(id, x, y, w, h) { ops.pics.add(id); ops.push(`q ${n2(w)} 0 0 ${n2(h)} ${n2(x)} ${Y(y + h)} cm /P${id} Do Q`); },
    };
    return D;
  }
  const bytes = s => { const b = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i); return b; };
  function file(pages, pics, title, at) {
    const parts = [], starts = []; let size = 0;
    const put = x => { const b = typeof x === 'string' ? bytes(x) : x; parts.push(b); size += b.length; };
    const obj = (id, head, body) => { starts[id] = size; put(`${id} 0 obj\n${head}`); if (body) { put('\nstream\n'); put(body); put('\nendstream'); } put('\nendobj\n'); };
    const first = 6, pic0 = first + pages.length * 2, total = pic0 + pics.length;
    const str = s => { let r = 'FEFF'; for (let i = 0; i < s.length; i++) r += s.charCodeAt(i).toString(16).padStart(4, '0'); return `<${r.toUpperCase()}>`; };
    put('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n');
    obj(1, '<< /Type /Catalog /Pages 2 0 R /Lang (en-US) /ViewerPreferences << /DisplayDocTitle true >> >>');
    obj(2, `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((p, i) => `${first + i * 2} 0 R`).join(' ')}] >>`);
    obj(3, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
    obj(4, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
    obj(5, `<< /Title ${str(title)} /Producer (Drone Detector Pro) /CreationDate (D:${new Date(at * 1000).toISOString().replace(/\D/g, '').slice(0, 14)}Z) >>`);
    pages.forEach((ops, i) => {
      const id = first + i * 2, body = bytes(ops.join('\n')), used = [...ops.pics].map(k => `/P${k} ${pic0 + k} 0 R`).join(' ');
      obj(id, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PW} ${PH}] /Contents ${id + 1} 0 R /Resources << /Font << /R 3 0 R /B 4 0 R >>${used ? ` /XObject << ${used} >>` : ''} >> >>`);
      obj(id + 1, `<< /Length ${body.length} >>`, body);
    });
    pics.forEach((p, i) => obj(pic0 + i, `<< /Type /XObject /Subtype /Image /Width ${p.w} /Height ${p.h} /ColorSpace /${p.gray ? 'DeviceGray' : 'DeviceRGB'} /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.data.length} >>`, p.data));
    const xref = size;
    put(`xref\n0 ${total}\n0000000000 65535 f \n${starts.slice(1).map(s => `${String(s).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${total} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
    const out = new Uint8Array(size); let at0 = 0;
    for (const b of parts) { out.set(b, at0); at0 += b.length; }
    return out;
  }
  /** A JPEG's size; null: it isn't one the file can hold. */
  function jpeg(data) {
    if (!data || data.length < 100 || data[0] !== 0xff || data[1] !== 0xd8) return null;
    for (let i = 2; i + 9 < data.length && data[i] === 0xff;) {
      const m = data[i + 1];
      if (m >= 0xc0 && m <= 0xc2) return data[i + 9] === 3 || data[i + 9] === 1 ? { data, h: data[i + 5] << 8 | data[i + 6], w: data[i + 7] << 8 | data[i + 8], gray: data[i + 9] === 1 } : null;
      i += 2 + (data[i + 2] << 8 | data[i + 3]);
    }
    return null;
  }

  // ---------- maps
  const R = 6378137, RAD = Math.PI / 180, BIG = [IN, 292], SMALL = [IN, 250];   // how big the maps are on the page
  const mx = lon => lon * RAD * R, my = lat => Math.log(Math.tan(Math.PI / 4 + lat * RAD / 2)) * R;
  /** The square of the world (Web Mercator meters) that holds these positions, at least 250 m of ground across, in a map's shape. */
  function around(P, [w, h]) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, lat = 0;
    for (const [la, lo] of P) { const x = mx(lo), y = my(la); x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); lat = la; }
    const up = 1 / Math.cos(lat * RAD), half = Math.max((x1 - x0) / 2 * 1.16, (y1 - y0) / 2 * 1.2 * w / h, 125 * up), cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    return { x0: cx - half, x1: cx + half, y0: cy - half * h / w, y1: cy + half * h / w, up, w, h };
  }
  const spots = f => (f.pts || []).map(p => [p[1], p[2]]);
  /** The maps the report shows: all flights first, then one for each flight that has positions (at the same place in the list, else null). */
  function views(r) {
    const all = [...(r.area ? r.area.points : [])];
    for (const f of r.flights) for (const p of f.pts || []) all.push([p[1], p[2]]);
    return [all.length ? around(all, BIG) : null, ...r.flights.map(f => f.pts && f.pts.length ? around([...spots(f), ...(f.pil || []).slice(-1).map(q => [q[1], q[2]])], SMALL) : null)];
  }
  // Both are the US Geological Survey's and free for any use. The sharp one (0.6 m) takes 10 to 20 s a picture; the quick one (1.8 m)
  // under a second, and shows as much once a map is over 3 km wide.
  const SHARP = 'https://imagery.nationalmap.gov/arcgis/rest/services/USGSNAIPPlus/ImageServer/exportImage?compressionQuality=75&',
    QUICK = 'https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/export?';
  async function get(base, v, ms) {
    const stop = new AbortController(), t = setTimeout(() => stop.abort(), ms), px = 1100;
    try {
      const r = await fetch(`${base}bbox=${[v.x0, v.y0, v.x1, v.y1].map(n => n.toFixed(1)).join(',')}&bboxSR=3857&imageSR=3857&size=${px},${Math.round(px * v.h / v.w)}&format=jpg&f=image`, { signal: stop.signal });
      return r.ok ? jpeg(new Uint8Array(await r.arrayBuffer())) : null;
    } catch (e) { return null; } finally { clearTimeout(t); }
  }
  /** The aerial photo under a map; null: none came. The sharp one gets until `until` (ms). */
  async function photo(v, until) {
    if (!v) return null;
    const left = Math.min(25000, until - Date.now()), quick = get(QUICK, v, 15000);
    const sharp = left > 2000 && (v.x1 - v.x0) / v.up < 3000 ? await get(SHARP, v, left) : null;
    return sharp && sharp.data.length > 20000 ? sharp : await quick || sharp;   // where it has no photo it sends an empty one
  }

  function drawMap(D, x, y, v, pic, r, flights, one) {
    const { w, h } = v, at = (la, lo) => [x + (mx(lo) - v.x0) / (v.x1 - v.x0) * w, y + (v.y1 - my(la)) / (v.y1 - v.y0) * h];
    const ground = (v.x1 - v.x0) / v.up / w;   // meters of ground in a point
    D.clip(x, y, w, h, () => {
      if (pic != null) D.picture(pic, x, y, w, h);
      else { D.rect(x, y, w, h, '#eef1f4'); for (let i = 1; i < 12; i++) { const s = w / 12; D.line([[x + i * s, y], [x + i * s, y + h]], '#d9dfe6', 0.4); if (i * s < h) D.line([[x, y + i * s], [x + w, y + i * s]], '#d9dfe6', 0.4); } }
      if (r.area) { const P = r.area.points.map(p => at(p[0], p[1])); D.line(P, '#ffffff', 3.4, true); D.line(P, AREA, 1.8, true); }
      for (const f of flights) {   // a gap in the radio is a gap in the line, as on the phone's map
        let run = []; const runs = [run];
        f.pts.forEach((p, i) => { if (i && p[0] - f.pts[i - 1][0] > 30) runs.push(run = []); const q = at(p[1], p[2]), l = run[run.length - 1]; if (!l || Math.hypot(q[0] - l[0], q[1] - l[1]) > 0.6) run.push(q); });
        for (const [c, t] of [['#0b0f14', 3.2], [f.color, 1.8]]) for (const s of runs) D.line(s, c, t);
      }
      for (const f of flights) {
        const a = at(f.pts[0][1], f.pts[0][2]), b = at(f.pts[f.pts.length - 1][1], f.pts[f.pts.length - 1][2]);
        D.dot(...b, 4, '#ffffff', '#0b0f14', 0.8); D.dot(...b, 2.6, null, f.color, 1.6);
        D.dot(...a, 4, f.color, '#0b0f14', 0.8);
        if (!one) { D.dot(a[0], a[1] - 10, 6, '#ffffff', '#0b0f14', 0.6); D.text(a[0], a[1] - 7.4, f.n, { size: 7.5, bold: true, mid: true }); }
        const q = one && f.pil && f.pil[f.pil.length - 1];
        if (q) { const p = at(q[1], q[2]); D.rect(p[0] - 5.5, p[1] - 5.5, 11, 11, '#ffffff', '#0b0f14'); D.text(p[0], p[1] + 3, 'P', { size: 8.5, bold: true, mid: true }); }
      }
      // which way is north, and how far is far
      D.rect(x + w - 24, y + 8, 16, 26, '#ffffff'); D.line([[x + w - 20, y + 19], [x + w - 16, y + 12], [x + w - 12, y + 19]], INK, 1.4); D.text(x + w - 16, y + 30, 'N', { size: 9, bold: true, mid: true });
      const M_FT = 0.3048, MILE = 1609.344, bars = [50, 100, 200, 500, 1000, 2000].map(n => [n * M_FT, n.toLocaleString('en-US') + ' ft']).concat([0.5, 1, 2, 5, 10, 20, 50, 100, 200].map(n => [n * MILE, n + ' mi']));
      const [len, say] = bars.filter(b => b[0] / ground <= w * 0.24).pop() || bars[0], bw = len / ground;
      D.rect(x + 8, y + h - 24, bw + 12, 17, '#ffffff'); D.line([[x + 14, y + h - 13], [x + 14, y + h - 10.5], [x + 14 + bw, y + h - 10.5], [x + 14 + bw, y + h - 13]], INK, 1); D.text(x + 14 + bw / 2, y + h - 14.5, say, { size: 7, mid: true });
      if (pic != null) { const s = 'Aerial photo: USGS', l = wide(s, 6.5); D.rect(x + w - l - 8, y + h - 11, l + 8, 11, '#ffffff'); D.text(x + w - l - 4, y + h - 3.4, s, { size: 6.5, color: SOFT }); }
    });
    D.rect(x, y, w, h, null, '#9aa3af');
  }

  // ---------- positions: one every 5 s or so, wider for a long flight, so a table stays about 120 lines long
  const STEPS = [5, 10, 15, 30, 60, 120, 300, 600];
  function thin(f, area) {
    const P = f.pts, long = P[P.length - 1][0] - P[0][0], step = STEPS.find(s => long / s <= 110) || Math.ceil(long / 110);
    const keep = new Set([0, P.length - 1]);
    let top = -1, next = -Infinity, was = false;
    P.forEach((p, i) => {
      if (p[3] != null && (top < 0 || p[3] > P[top][3])) top = i;
      if (p[0] >= next) { keep.add(i); next = p[0] + step * 0.95; }
      const is = !!area && area.inside(p[1], p[2]);
      if (is !== was && i) { keep.add(i); keep.add(i - 1); }   // where it came over the area or left it
      was = is;
    });
    if (top >= 0) keep.add(top);
    return { step, rows: [...keep].sort((a, b) => a - b).map(i => P[i]) };
  }

  // ---------- the report
  function build(r, pics, at = Date.now() / 1000) {
    const D = paper(), F = r.fmt, held = [], put = (pics || []).map(p => p ? held.push(p) - 1 : null), V = views(r);
    const mapped = r.flights.filter(f => f.pts && f.pts.length), sum = r.flights.length;
    r.flights.forEach((f, i) => { f.n = i + 1; });
    const H = (y, s) => D.text(M, y, s, { size: 11, bold: true });

    // --- all flights
    D.page();
    let y = M + 16;
    for (const l of wrap(r.title, IN, 20, true)) { D.text(M, y, l, { size: 20, bold: true }); y += 23; }
    D.text(M, y - 4, `${r.range} · ${r.count}`, { size: 11, max: IN }); y += 11;
    D.text(M, y - 1, `Made ${r.made} with Drone Detector Pro. Times are ${r.zone}.`, { size: 8.5, color: SOFT, max: IN }); y += 9;
    if (V[0]) { drawMap(D, M, y, V[0], put[0] == null ? null : put[0], r, mapped, false); y += V[0].h + 12; }
    if (V[0]) {
      let x = M; const key = (draw, s) => { draw(x + 4); x += 12 + D.text(x + 12, y, s, { size: 8, color: SOFT }) + 14; };
      if (mapped.length) { key(c => D.dot(c, y - 2.8, 3.4, SOFT), 'Start'); key(c => D.dot(c, y - 2.8, 2.8, null, SOFT, 1.5), 'End'); }
      if (r.area) key(c => D.line([[c - 4, y - 2.8], [c + 4, y - 2.8]], AREA, 2), r.area.name);
      if (put[0] == null) D.text(PW - M, y, 'No aerial photo: it could not be loaded', { size: 8, color: SOFT, right: true });
      y += 18;
    }
    const cols = r.area ? [['Flight', 0], ['When', 34], ['Drone', 148], ['Lasted', 326, 1], ['Highest', 376, 1], [`Over ${r.area.name}`, 392]] : [['Flight', 0], ['When', 34], ['Drone', 160], ['Lasted', 408, 1], ['Highest', 466, 1], ['Flown', IN, 1]];
    const head = () => { for (const [s, x, right] of cols) D.text(M + x, y, s, { size: 8, bold: true, color: SOFT, right: !!right, max: !right && x === 392 ? IN - 392 : null }); y += 5; D.line([[M, y], [PW - M, y]], RULE, 0.8); y += 12; };
    head();
    for (const f of r.flights) {
      if (y > PH - M - 34) { D.page(); y = M + 14; head(); }
      const c = i => M + cols[i][1], two = (x, a, b, max, right) => { D.text(x, y, a, { size: 9, max, right }); if (b) D.text(x, y + 10.5, b, { size: 7.5, color: SOFT, max, right }); };
      D.rect(M, y - 8, 20, 12, f.color); D.text(M + 10, y + 1.2, f.n, { size: 8.5, bold: true, mid: true });
      two(c(1), F.date(f.t0), `${F.clock(f.t0)} – ${F.clock(f.t1)}`, cols[2][1] - cols[1][1] - 6);
      two(c(2), f.name || f.model, `${f.name ? f.model + ' · ' : ''}${f.serial || 'No serial number sent'}`, cols[3][1] - cols[2][1] - 36);
      two(c(3), F.dur(f.t1 - f.t0), '', null, true);
      two(c(4), f.maxH == null ? '–' : F.ft(f.maxH) + ' ft', '', null, true);
      if (r.area) two(c(5), f.over ? `${f.over.secs < 1 ? 'A moment' : F.min(f.over.secs)}${f.over.low == null ? '' : `, lowest ${F.ft(f.over.low)} ft`}` : f.pts && f.pts.length ? 'Not over it' : 'No position sent', f.over ? `${F.clock(f.over.from)} – ${F.clock(f.over.to)}` : '', IN - cols[5][1]);
      else two(c(5), f.pts && f.pts.length ? F.dist(f.distM) : 'No position sent', '', null, true);
      y += 17; D.line([[M, y], [PW - M, y]], RULE, 0.5); y += 12;
    }
    const about = [
      'Everything about a drone here is what the drone itself sent by radio (Remote ID) and a drone detector received: serial number, position, height, speed and the pilot’s position. Drone Detector Pro did not measure any of it.',
      'Heights are above the place the drone took off, not above the ground under it. Times are when a message was received.',
      `Drones that send no Remote ID, or were too far from a drone detector, are not in this report, and neither are flights left out when it was made${mapped.length < sum ? '. A drone that sent no position is listed, but cannot be placed on the map' : ''}.`,
    ];
    const lines = about.map(s => wrap(s, IN - 10, 8.5)), tall = 26 + lines.reduce((n, l) => n + l.length * 11 + 4, 0);
    if (y + tall > PH - M - 10) { D.page(); y = M + 4; }
    y += 12; H(y, 'About this report'); y += 15;
    for (const l of lines) { D.dot(M + 2.5, y - 3, 1.3, SOFT); for (const s of l) { D.text(M + 10, y, s, { size: 8.5, color: '#374151' }); y += 11; } y += 4; }

    // --- each flight
    r.flights.forEach((f, i) => {
      if (!f.pts || !f.pts.length) return;
      D.page(); y = M + 14;
      D.rect(M, y - 13, 26, 17, f.color); D.text(M + 13, y, f.n, { size: 12, bold: true, mid: true });
      D.text(M + 34, y, `${f.name || f.model}`, { size: 15, bold: true, max: IN - 34 }); y += 17;
      D.text(M, y, `${F.date(f.t0)}, ${F.clock(f.t0)} – ${F.clock(f.t1)}`, { size: 10.5 }); y += 10;
      const v = V[i + 1], pic = put[i + 1];
      drawMap(D, M, y, v, pic == null ? null : pic, r, [f], true); y += v.h + 16;
      const end = f.pil && f.pil[f.pil.length - 1], spot = (a, b) => `${a.toFixed(5)}, ${b.toFixed(5)}`, last = f.pts[f.pts.length - 1];
      const facts = [['Model', f.model], ['Serial number', f.serial || 'Not sent'], ['Lasted', F.dur(f.t1 - f.t0)], ['Highest', f.maxH == null ? 'Not sent' : F.ft(f.maxH) + ' ft above takeoff'],
        ['Fastest', f.top ? F.mph(f.top) + ' mph' : 'Not sent'], ['Flown', F.dist(f.distM)], ['First position', spot(f.pts[0][1], f.pts[0][2])], ['Last position', spot(last[1], last[2])],
        [end ? 'Pilot (P on the map)' : 'Pilot', end ? spot(end[1], end[2]) : 'Position not sent'], ['Heard by', f.by || '–'],
        ...(r.area ? [[`Over ${r.area.name}`, f.over ? `${F.clock(f.over.from)} – ${F.clock(f.over.to)}` : 'Never'], ['Lowest over it', f.over && f.over.low != null ? F.ft(f.over.low) + ' ft above takeoff' : '–']] : [])];
      facts.forEach(([k, s], j) => { const x = M + (j % 2) * (IN / 2 + 6), yy = y + (j >> 1) * 14; D.text(x, yy, k, { size: 8.5, color: SOFT, max: 86 }); D.text(x + 90, yy, s, { size: 9, max: IN / 2 - 96 }); });
      y += Math.ceil(facts.length / 2) * 14 + 10;

      const T = thin(f, r.area), half = (IN - 20) / 2, RH = 10.6, C = [['Time', 0], ['Latitude', 116, 1], ['Longitude', 174, 1], ['Height', 212, 1], ['Speed', half, 1]];
      const cap = `${T.rows.length < f.pts.length ? `Positions, about one every ${T.step < 60 ? T.step + ' s' : T.step / 60 + ' min'}` : 'Every position received'}`;
      H(y, cap); D.text(PW - M, y, `Height in ft above takeoff, speed in mph${r.area ? '. Shaded: over ' + r.area.name : ''}`, { size: 8, color: SOFT, right: true, max: IN - wide(enc(cap), 11, true) - 16 }); y += 15;
      for (let k = 0; k < T.rows.length;) {
        const room = Math.max(1, Math.floor((PH - M - 14 - y - 8) / RH)), left = T.rows.length - k, each = Math.min(room, Math.ceil(left / 2));
        for (const c of [0, 1]) {
          const part = T.rows.slice(k, k + each), x = M + c * (half + 20); k += part.length;
          if (!part.length) break;
          for (const [s, cx, right] of C) D.text(x + cx, y, s, { size: 7.5, bold: true, color: SOFT, right: !!right });
          D.line([[x, y + 3.5], [x + half, y + 3.5]], RULE, 0.7);
          part.forEach((p, j) => {
            const yy = y + 12.5 + j * RH;
            if (r.area && r.area.inside(p[1], p[2])) D.rect(x - 2, yy - 7.8, half + 4, RH, SHADE);
            [F.clock(p[0]), p[1].toFixed(5), p[2].toFixed(5), p[3] == null ? '–' : F.ft(p[3]), p[5] == null ? '–' : F.mph(p[5])].forEach((s, q) => D.text(x + C[q][1], yy, s, { size: 8, right: !!C[q][2] }));
          });
        }
        if (k < T.rows.length) { D.page(); y = M + 12; D.text(M, y, `Flight ${f.n}, continued`, { size: 9, color: SOFT }); y += 16; }
      }
    });
    D.pages.forEach((ops, i) => { ops.push(`BT /R 8 Tf ${rgb(SOFT)} rg ${M} ${M - 18} Td (${fit(enc(r.title), IN - 80, 8).replace(/[\\()]/g, '\\$&')}) Tj ET`); const s = `Page ${i + 1} of ${D.pages.length}`; ops.push(`BT /R 8 Tf ${rgb(SOFT)} rg ${n2(PW - M - wide(s, 8))} ${M - 18} Td (${s}) Tj ET`); });
    return file(D.pages, held, r.title, at);
  }

  return { build, views, photo, jpeg, thin, enc, wide: (s, size, bold) => wide(enc(s), size, bold) };
})();
