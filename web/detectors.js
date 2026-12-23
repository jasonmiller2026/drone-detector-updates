/* Drone Detector - "My drone detectors": the ones in the signed-in account, seen and changed from anywhere
   (spec manage-my-handhelds.md, manage-2 to manage-8). cloud.js makes it and opens it; on its own this file does nothing. */
'use strict';
/** The drone detectors whose live view is switched off on this phone, by serial number (manage-11). cloud.js leaves out what
 *  they send to the cloud; the phone app leaves out what the paired one sends over Bluetooth, but still saves it. */
window.RIDlive = (function () {
  const KEY = 'rid.liveOff', A = window.Android;
  let off = new Set();
  try { off = new Set(JSON.parse(localStorage.getItem(KEY)) || []); } catch (e) { }
  const tell = () => { if (A && A.setLiveOff) A.setLiveOff(JSON.stringify([...off])); };
  tell();   // the phone app follows this list, also after the page's storage was cleared
  return {
    /** An older phone app can't switch off the paired one. */
    paired: !A || !!A.setLiveOff,
    off: serial => off.has(serial), list: () => [...off],
    set(serial, on) {
      if (on) off.delete(serial); else off.add(serial);
      try { if (off.size) localStorage.setItem(KEY, JSON.stringify([...off])); else localStorage.removeItem(KEY); } catch (e) { }
      tell();
    },
  };
})();
window.RIDdetectors = function ({ ask, tell, signedIn, hasPlan, canChange, look, esc, dist }) {
  const LIST_MS = 60000, WAIT_MS = 3000, BEEP_TRIES = 16;
  const SETTINGS = { led_pct: ['Light brightness', 'Dim', 'Bright'], buzzer_pct: ['Buzzer loudness', 'Quiet', 'Loud'], beep_new: ['Beep on a new drone'] };
  const NO_PLAN = 'This account has no cloud plan. Without one a drone detector sends nothing to the cloud, so it can’t be seen or changed from here.';
  const NOT_YOU = 'Only an owner or admin of this account can change its drone detectors.';
  const root = document.createElement('div');
  root.id = 'detectors'; root.className = 'modal hidden';
  const card = document.createElement('div');   // kept between drawings, so it slides up only once
  card.className = 'modal-card glass-solid';
  root.append(card);
  document.body.append(root);

  const fresh = () => ({ view: 'list', serial: '', all: null, at: 0, note: '', busy: '', form: {}, settings: null, asked: new Set(), beep: '' });
  let ui = fresh(), shown = false, hold = 0, turn = 0, asking = 0, drawn = '';
  const one = () => (ui.all || []).find(h => h.serial === ui.serial);

  // ------------------------------------------------------------------ words
  const sameDay = (a, b) => new Date(a).toDateString() === new Date(b).toDateString();
  const clock = ms => new Date(ms).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  const when = ms => (sameDay(ms, Date.now()) ? '' : new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) + ', ') + clock(ms);
  function ago(ms) {
    const m = Math.round((Date.now() - ms) / 60000);
    return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`;
  }
  const battery = h => h.battery && h.battery.pct != null ? `Battery ${h.battery.pct}%${h.battery.charging ? ', charging' : ''}` : '';
  const seen = h => !h.checkedInAt ? 'Hasn’t connected to the cloud yet' : h.silent ? `Not heard from since ${when(h.checkedInAt)}` : `Checked in ${ago(h.checkedInAt)}`;
  const RX = [['rx_wifi', 'Wi-Fi', 'wifi_receiver'], ['rx_bt', 'Bluetooth', 'bt_receiver']];
  const stopped = x => x === 'fault' || x === 'down';
  function faults(h) {
    const health = h.health || {}, out = RX.filter(([k]) => stopped(health[k])).map(([, n]) => `${n} receiver not running`);
    const rest = h.faults.filter(f => !RX.some(([k, , code]) => code === f && stopped(health[k])));
    if (rest.length) out.push(`Fault: ${rest.join(', ')}`);
    return out;
  }
  const why = e => !e.type ? 'No connection. This needs data.' : e.type === 'NOT_FOUND' ? 'That drone detector isn’t in your account any more.'
    : e.type === 'FORBIDDEN' ? NO_PLAN : e.type === 'UNAUTHORIZED' ? (look().catch(() => { }), NOT_YOU) : 'That didn’t work just now. Try again later.';

  // ------------------------------------------------------------------ what it draws
  const bad = t => t ? `<div class="hh-note" role="alert">${esc(t)}</div>` : '';
  const btn = (act, text, more = '') => `<button class="btn${more.includes('primary') ? ' primary' : ''}" data-dd="${act}"${more.includes('off') ? ' disabled' : ''}>${text}</button>`;
  const title = () => ({ list: 'My drone detectors', add: 'Add a drone detector', one: (one() || {}).name || '' })[ui.view];

  // manage-4: the one paired with this phone comes first and opens its Bluetooth page (app.js, window.RIDhh); it isn't
  // listed twice, and its page links back to its account page. With none paired, the first row pairs one.
  const phone = () => window.RIDhh && window.RIDhh.has() ? window.RIDhh.line() || {} : null;
  /** Its live view, on or off, on its row in the list (manage-11). */
  const live = (serial, name) => `<label class="dd-live"><input type="checkbox" data-dd-live="${esc(serial)}" aria-label="Show what ${esc(name)} hears on the map"${RIDlive.off(serial) ? '' : ' checked'}><span class="sw"></span></label>`;
  const hidden = serial => RIDlive.off(serial) ? '<div class="rp-sub2">Not on your map</div>' : '';
  function phoneRow() {
    const p = phone(); if (!p) return '';
    const sw = p.serial && RIDlive.paired;
    return p.name ? `<div class="row" role="button" data-dd="phone"><div class="r-main"><div class="r-title"><span>${esc(p.name)}</span></div><div class="rp-sub">${esc(p.sub)}</div>${sw ? hidden(p.serial) : ''}</div>${sw ? live(p.serial, p.name) : ''}<span class="rp-go">›</span></div>`
      : `<div class="row" role="button" data-dd="phone"><div class="r-main"><div class="r-title"><span>Pair one with this phone</span></div><div class="rp-sub">Over Bluetooth. No cell signal needed.</div></div><span class="rp-go">›</span></div>`;
  }
  function listHtml() {
    let h = phoneRow() + (hasPlan() ? '' : `<div class="set-sub dd-gap">${NO_PLAN}</div>`);
    h += bad(ui.note && ui.at ? `${ui.note} This is from ${when(ui.at)}.` : ui.note);
    if (!ui.all) return h + (ui.note ? `<div class="set-buttons">${btn('again', 'Try again')}</div>` : '<div class="rp-note">Looking…</div>');
    if (!ui.all.length) h += `<div class="rp-note">${canChange() ? 'None yet. Add yours with the code on its label.' : 'None yet. An owner or admin of this account can add one.'}</div>`;
    const p = phone();
    if (ui.all.length && hasPlan()) h = `<div class="set-sub dd-gap">Switch one off to keep its drones off your map and out of this phone’s alerts. It still saves its flights.</div>` + h;
    for (const d of ui.all.filter(d => !(p && p.serial && d.serial === p.serial))) {
      h += `<div class="row" role="button" data-dd-one="${esc(d.serial)}"><div class="r-main"><div class="r-title"><span>${esc(d.name)}</span></div>
        ${battery(d) && !d.silent ? `<div class="rp-sub">${battery(d)}</div>` : ''}<div class="rp-sub${d.silent ? ' hh-bad' : ''}">${seen(d)}</div>
        ${faults(d).map(f => `<div class="rp-sub hh-bad">${esc(f)}</div>`).join('')}${hasPlan() ? hidden(d.serial) : ''}</div>${hasPlan() ? live(d.serial, d.name) : ''}<span class="rp-go">›</span></div>`;
    }
    return canChange() ? h + `<div class="set-buttons">${btn('add', 'Add a drone detector', 'primary')}</div>` : h;
  }
  function addHtml() {
    const box = (name, label, hint, more) => `<input name="${name}" placeholder="${hint}" aria-label="${label}" value="${esc(ui.form[name] || '')}" autocomplete="off" spellcheck="false" ${more}>`;
    return `<form class="set-key"><div class="set-sub">The serial number and the code are printed on its label, next to the QR code.</div>
      ${box('serial', 'Serial number', 'Serial number, like SN0000123', 'autocapitalize="characters" maxlength="14" required')}
      ${box('code', 'Code', 'Code, like ABCDE-12345', 'autocapitalize="characters" maxlength="20" required')}
      ${box('name', 'Name', 'Name it, like Truck (optional)', 'autocapitalize="words" maxlength="40"')}
      ${bad(ui.note)}<div class="set-buttons"><button class="btn primary"${ui.busy ? ' disabled' : ''}>${ui.busy ? 'Adding…' : 'Add it'}</button></div>
      <div class="set-sub">This puts it in your account. Pairing it with this phone over Bluetooth is separate: "Pair one with this phone" at the top of the list.</div></form>`;
  }
  function settingHtml(s) {
    const [name, lo, hi] = SETTINGS[s.key], now = s.waitingFor == null ? s.value : s.waitingFor;
    if (!canChange()) return `<div class="set"><div class="set-name">${name}</div><div class="dd-value">${lo ? `${+s.value}%` : s.value ? 'On' : 'Off'}</div></div>`;
    const line = s.waitingFor != null ? '<div class="hh-ok">Waiting for the drone detector</div>'
      : s.refused && ui.asked.has(s.key) ? '<div class="hh-note">The drone detector didn’t take that change. It kept its old setting.</div>' : '';
    if (lo) return `<div class="hh-set"><div class="set-name">${name}</div><div class="slider-row"><span>${lo}</span><input type="range" min="0" max="100" step="5" value="${+now}" data-dd-set="${s.key}" aria-label="${name}"><span>${hi}</span></div>${line}</div>`;
    return `<label class="set"><div><div class="set-name">${name}</div><div class="set-sub">It beeps when no phone is connected</div>${line}</div><input type="checkbox" data-dd-set="${s.key}"${now ? ' checked' : ''}><span class="sw"></span></label>`;
  }
  function oneHtml() {
    const d = one(), health = d.health || {};
    const rx = d.checkedInAt ? RX.map(([k, n]) => `<span${stopped(health[k]) ? ' class="hh-bad"' : ''}>${n} receiver ${stopped(health[k]) ? 'not running' : health[k] === 'ok' ? 'OK' : 'not reported yet'}</span>`).join(' · ') : '';
    const rest = faults(d).filter(f => f.startsWith('Fault'));
    const lines = [battery(d), `<span${d.silent ? ' class="hh-bad"' : ''}>${seen(d)}</span>`, rx, ...rest.map(f => `<span class="hh-bad">${esc(f)}</span>`),
      `Serial ${esc(d.serial)}${d.software && d.software.s3 ? ' · software ' + esc(d.software.s3) : ''}`];
    let h = `<div class="set-card"><div class="set-key"><div class="hh-ok">${lines.filter(Boolean).join('<br>')}</div>${bad(ui.note)}${ui.beep ? `<div class="hh-ok" role="status"><b>${esc(ui.beep)}</b></div>` : ''}
      ${canChange() ? `<div class="set-buttons">${hasPlan() ? btn('beep', 'Find it (beep)', ui.busy === 'beep' ? 'off' : '') : ''}${btn('rename', 'Rename')}</div>` : ''}</div></div>`;
    if (!hasPlan()) h += `<div class="set-sub dd-gap">${NO_PLAN}</div>`;
    else {
      h += `<div class="row" role="button" data-dd="past"><div class="r-main"><div class="r-title"><span>Past flights</span></div><div class="rp-sub">What it heard, also with no phone near it</div></div><span class="rp-go">›</span></div>`;
      const set = (ui.settings || []).filter(s => SETTINGS[s.key] && s.value != null);
      if (set.length) h += `<div class="set-h">Settings</div><div class="set-card">${set.map(settingHtml).join('')}</div>`;
      else if (ui.settings) h += '<div class="set-sub dd-gap">Its settings show here once it has connected to the cloud.</div>';
    }
    if (!canChange()) return h + `<div class="set-sub dd-gap">${NOT_YOU}</div>`;
    return h + `<div class="set-buttons">${btn('remove', 'Remove this drone detector', ui.busy === 'remove' ? 'off' : '')}</div>`;
  }
  function draw() {
    if (!shown) return;
    if ((ui.view === 'one' && !one()) || (ui.view === 'add' && !canChange())) ui.view = 'list';
    const body = { list: listHtml, add: addHtml, one: oneHtml }[ui.view]();
    const html = `<div class="modal-head">${ui.view === 'list' ? '' : '<button class="back" data-dd="back" aria-label="Back"><svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg></button>'}
      <div class="modal-title dd-title">${esc(title())}</div><button class="icon-btn plain" data-dd="close" aria-label="Close">✕</button></div>${body}`;
    if (html === drawn || Date.now() < hold) return;
    const top = card.dataset.view === ui.view ? card.scrollTop : 0;
    card.innerHTML = drawn = html;
    card.dataset.view = ui.view;
    card.scrollTop = top;
  }
  function go(view, more = {}) { Object.assign(ui, { view, note: '', busy: '', beep: '' }, more); turn++; asking++; hold = 0; draw(); }

  // ------------------------------------------------------------------ what it asks the cloud
  async function loadList() {
    const mine = ui;
    try {
      const all = await ask('handhelds.list'); if (mine !== ui) return;
      Object.assign(ui, { all, at: Date.now() }); if (ui.view === 'list') ui.note = '';
      const p = phone(); for (const s of RIDlive.list()) if (!all.some(d => d.serial === s) && !(p && p.serial === s)) RIDlive.set(s, true);   // gone from the account
    }
    catch (e) { if (mine === ui && ui.view === 'list') ui.note = why(e); }
    if (mine === ui) draw();
  }
  async function loadSettings() {
    const mine = asking, serial = ui.serial;
    if (!hasPlan()) return;
    try { const s = await ask('handhelds.settings', { serial }); if (mine === asking) { ui.settings = s; draw(); } } catch (e) { /* the next look gets it */ }
  }
  function openOne(serial) { go('one', { serial, settings: null, asked: new Set() }); loadSettings(); }
  async function change(key, value) {
    const mine = ++asking, serial = ui.serial;   // only the newest answer counts
    ui.asked.add(key); ui.note = '';
    ui.settings = ui.settings.map(s => s.key === key ? { ...s, waitingFor: value === s.value ? null : value } : s);
    draw();
    try { const s = await tell('handhelds.setSettings', { serial, settings: { [key]: value } }); if (mine === asking) ui.settings = s; }
    catch (e) { if (mine === asking) { ui.note = why(e); ui.asked.delete(key); await loadSettings(); } }
    draw();
  }
  async function beep() {
    const mine = turn, serial = ui.serial, say = (t, busy = '') => { if (mine === turn) { ui.beep = t; ui.busy = busy; draw(); } };
    ui.note = ''; say('Asking it to beep…', 'beep');
    try {
      const { id } = await tell('handhelds.beep', { serial });
      for (let i = 0; i < BEEP_TRIES && mine === turn; i++) {
        await new Promise(r => setTimeout(r, 1000));
        const r = await ask('handhelds.beeped', { serial, id }).catch(() => ({}));
        if (r.answered) return say(r.ok ? 'It beeped.' : 'It didn’t beep.');
      }
      say('No answer. It may be out of coverage.');
    } catch (e) { say(e.type === 'PRECONDITION_FAILED' ? 'The drone detector is offline, so it can’t beep now.' : why(e)); }
  }
  async function add(f) {
    ui.form = { serial: String(f.get('serial')).trim(), code: String(f.get('code')).trim(), name: String(f.get('name') || '').trim() };
    ui.busy = 'add'; ui.note = ''; draw();
    const mine = turn, { serial, code, name } = ui.form;
    try { await tell('handhelds.add', { serial, code, ...(name ? { name } : {}) }); }
    catch (e) {
      if (mine !== turn) return;
      ui.busy = '';
      ui.note = { BAD_REQUEST: 'That code doesn’t match a drone detector. Check it and try again.', CONFLICT: 'This drone detector belongs to another account. Its owner must remove it first.',
        TOO_MANY_REQUESTS: 'Too many wrong codes. Try again tomorrow.' }[e.type] || why(e);
      return draw();
    }
    if (mine === turn) go('list', { form: {} });
    loadList();
  }
  async function rename() {
    const d = one(), name = (prompt('Name this drone detector', d.name) || '').trim().slice(0, 40);
    if (!name || name === d.name) return;
    try { await tell('handhelds.rename', { serial: d.serial, name }); if (one()) one().name = name; } catch (e) { ui.note = why(e); }
    draw();
  }
  async function remove() {
    const d = one();
    if (!confirm(`Remove ${d.name} from your account? Anyone with its label code can then add it.`)) return;
    ui.busy = 'remove'; ui.note = ''; draw();
    const mine = turn;
    try { await tell('handhelds.remove', { serial: d.serial }); } catch (e) { if (mine === turn) { ui.busy = ''; ui.note = why(e); draw(); } return; }
    ui.all = ui.all.filter(x => x.serial !== d.serial);
    if (mine === turn) go('list'); else draw();
    loadList();
  }
  /** One of `flights` as the app's own replay takes it (app.js), or null when the drone never sent its position. */
  async function track(f) {
    const pts = [], pil = [];
    for (const p of await ask('drones.track', { flightId: f.flightId })) {
      const t = p.at / 1000, q = pil[pil.length - 1];
      if (p.pilotLat != null && p.pilotLon != null && (!q || q[1] !== p.pilotLat || q[2] !== p.pilotLon)) pil.push([t, p.pilotLat, p.pilotLon]);
      if (p.lat != null && p.lon != null) pts.push([t, p.lat, p.lon, p.height, p.altGeo, p.speed, p.vspeed, p.dir, p.rssi]);
    }
    return pts.length ? RIDrp.flight({ id: f.droneId || f.mac || f.flightId, pil, meta: { serial: f.serial, MAC: f.mac || undefined } }, pts) : null;
  }

  // ------------------------------------------------------------------ opening, closing, taps
  function show() { shown = true; drawn = ''; root.classList.remove('hidden'); draw(); }
  function hide() { shown = false; hold = 0; root.classList.add('hidden'); }
  function back() {
    if (!shown) return false;
    if (ui.view === 'list') hide(); else go('list');
    return true;
  }
  root.addEventListener('click', e => {
    if (e.target === root) return hide();
    if (e.target.closest('.dd-live')) return;   // its switch, not its row
    const b = e.target.closest('[data-dd]'), d = e.target.closest('[data-dd-one]');
    if (d) return openOne(d.dataset.ddOne);
    if (!b) return;
    ({ close: hide, back, phone: () => { hide(); window.RIDhh.open(show); }, add: () => go('add', { form: {} }), again: loadList, rename, remove, beep, past: () => { hide(); document.getElementById('settings').classList.add('hidden'); window.RIDpast.open({ by: ui.serial, back: show }); } })[b.dataset.dd]();
  });
  root.addEventListener('submit', e => { e.preventDefault(); if (!ui.busy) add(new FormData(e.target)); });
  root.addEventListener('pointerdown', e => { if (e.target.closest('input[type=range]')) hold = Date.now() + 60000; });   // never redraw under a finger
  root.addEventListener('pointerup', () => { if (hold) hold = Date.now() + 300; });
  root.addEventListener('change', e => {
    const l = e.target.closest('[data-dd-live]');
    if (l) { RIDlive.set(l.dataset.ddLive, l.checked); hold = Date.now() + 300; setTimeout(draw, 320); return; }   // let the switch slide first
    const s = e.target.closest('[data-dd-set]'); if (!s) return;
    hold = 0; change(s.dataset.ddSet, s.type === 'checkbox' ? s.checked : +s.value);
  });
  const looking = () => shown && !document.hidden;
  setInterval(() => { if (looking() && ui.view !== 'add') loadList(); }, LIST_MS);
  setInterval(() => { if (looking() && ui.view === 'list') draw(); }, 1000);   // the paired one's state, from the phone link
  setInterval(() => { if (looking() && ui.view === 'one' && (!ui.settings || ui.settings.some(s => s.waitingFor != null))) loadSettings(); }, WAIT_MS);

  return {
    open() { go('list'); show(); loadList(); },
    /** For the paired one's Bluetooth page: is it in the account, and open its account page. */
    has: serial => !!serial && (ui.all || []).some(h => h.serial === serial),
    openOne(serial) { show(); openOne(serial); },
    back,
    /** Their role in the account may have changed. */
    changed: draw,
    /** For "Past flights" (app.js): the account's drone detectors, and the flights they sent to the cloud. */
    ready: () => signedIn() && hasPlan(), list: () => ui.all || [], load: loadList,
    flights: (serial, before) => ask('drones.history', { limit: 100, ...(serial ? { serial } : {}), ...(before ? { before } : {}) }),
    track,
    /** Signed out: nothing of the account stays on the screen or in memory. */
    forget() { ui = fresh(); turn++; asking++; hide(); card.innerHTML = drawn = ''; },
  };
};
