/* Drone Detector Pro - the Notifications page: what alerts this phone (spec get-a-new-drone-alert.md, alert-27 to alert-35).
   To start with that is everything. With "Everything" off it is each thing switched on here: the drones a drone detector hears, the drones
   chosen by hand, new drones. A drone over a chosen area alerts either way. Each phone has its own choice. The phone app goes by it for what
   its own drone detector hears (AlertChoice), the cloud for the rest (phones.set). */
'use strict';
window.RIDalerts = (function () {
  const A = window.Android, IPHONE = !!A && A.platform === 'ios', KEY = 'rid.alerts', ROWS = 50, $ = s => document.querySelector(s);
  /** off: the drone detectors that stay quiet here, by serial number, or 'all', and then one added later does too. */
  const none = () => ({ every: true, off: [], fresh: false, some: [], areas: [] });
  let c = none(), told = null, then = () => { };
  const kept = (key, or) => { try { return JSON.parse(localStorage.getItem(key)) || or; } catch (e) { return or; } };
  const texts = x => [].concat(x || []).filter(s => typeof s === 'string');
  {
    // What the screens before this page kept: every drone, only the chosen ones, or none; and a detector hidden on the map was quiet too.
    const k = kept(KEY, {}), hidden = texts(kept('rid.liveOff', [])), areas = texts(k.areas), some = texts(k.some);
    if (typeof k.every === 'boolean') c = { every: k.every, off: k.off === 'all' ? 'all' : texts(k.off), fresh: k.fresh === true, some, areas };
    else if (k.drones === 'some' || k.drones === 'none') c = { ...none(), every: false, off: 'all', some: k.drones === 'some' ? some : [], areas };
    else c = { ...none(), every: !hidden.length, off: hidden, areas };
  }

  /** As the phone app and the cloud take it. With every detector off, only the chosen drones are left. */
  const choice = () => ({
    drones: c.every || c.off !== 'all' ? 'all' : 'some', some: c.some, areas: c.areas,
    quiet: c.every || c.off === 'all' ? [] : c.off.filter(s => /^[A-Z0-9-]{4,14}$/i.test(s)), fresh: !c.every && c.fresh,
  });
  /** The phone app has its own copy, with the shapes. An older one doesn't take it, and tells of every drone. */
  function tell() {
    const json = JSON.stringify({ ...choice(), areas: RIDareas.all().filter(a => c.areas.includes(a.id)).map(({ id, name, points }) => ({ id, name, points })) });
    if (json === told) return;
    told = json;
    try { if (A && A.setAlerts) A.setAlerts(json); } catch (e) { console.error('setAlerts: ' + e.message); }
  }
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify({ ...choice(), ...c })); } catch (e) { } };
  function set(more) { c = { ...c, ...more }; save(); tell(); draw(); then(); }
  const turn = (list, one, yes) => yes ? [...new Set([...list, one])] : list.filter(x => x !== one);
  const area = (id, yes) => set({ areas: turn(c.areas, id, yes) });

  // ---------- the drone detectors
  const mine = () => (window.RIDmine ? RIDmine.mine() : []).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  const loud = serial => c.every || c.off !== 'all' && !c.off.includes(serial);
  function detector(serial, yes) {
    if (c.every) { if (!yes) set({ every: false, off: [serial] }); return; }   // from its own page: the others stay on
    set({ off: turn(c.off === 'all' ? mine().map(d => d.serial) : c.off, serial, !yes) });
  }

  // ---------- the drones the account has heard: to choose from, and for the phone app to know a new one by
  let heard = null, own = [], busy = false, next = 0, turnNo = 0, picked = new Set();
  function know(list) { try { if (A && A.setKnown) A.setKnown(JSON.stringify(list)); } catch (e) { console.error('setKnown: ' + e.message); } }
  /** cloud.js, whenever it is in touch: asked once an hour, and after a miss again in 10 minutes. */
  async function sync(ask) {
    if (Date.now() < next) return;
    const mineNo = turnNo; next = Date.now() + 600000;
    try {
      const r = await ask(); if (mineNo !== turnNo) return;
      heard = r.map(x => ({ id: x.drone, at: +new Date(x.at) })); next = Date.now() + 3600000;
      know(heard.map(x => x.id)); list();
    } catch (e) { }
  }
  /** The drones to choose from: heard before, named or chosen already. */
  function drones() {
    const by = new Map(), put = (id, at) => { const k = id.toUpperCase(), was = by.get(k); if (!was) by.set(k, { k, id, at }); else if (at > was.at) was.at = at; };
    for (const x of heard || []) put(x.id, x.at);
    for (const x of own) put(x.id, x.at);
    for (const x of RIDnames.all()) put(x.drone, 0);
    for (const k of c.some) put(k, 0);
    return [...by.values()].map(x => ({ ...x, name: RIDnames.of(x.id) || '', model: RIDset.model(x.id) }))
      .sort((a, b) => picked.has(b.k) - picked.has(a.k) || b.at - a.at || (a.name || a.model).localeCompare(b.name || b.model) || (a.k < b.k ? -1 : 1));
  }
  /** "Choose drones" opens: the chosen ones are first, and stay where they are while it is open. */
  async function choose() {
    picked = new Set(c.some); $('#alert-find').value = ''; next = Math.min(next, Date.now() + 1000);
    busy = !heard; list();
    if (!busy) return;
    try { own = await RIDset.heard(); } catch (e) { }   // signed out, or no signal yet: what this phone heard by itself
    busy = false; list();
  }

  // ---------- the page
  const esc = s => String(s).replace(/[&<>"']/g, x => `&#${x.charCodeAt(0)};`);
  const CHEV = '<svg class="chev" viewBox="0 0 24 24"><path d="M9 5l7 7-7 7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const row = (attr, name, sub, yes) => `<label class="set"><div><div class="set-name">${esc(name)}</div>${sub ? `<div class="set-sub">${esc(sub)}</div>` : ''}</div><input type="checkbox" ${attr}${yes ? ' checked' : ''}><span class="sw"></span></label>`;
  const note = s => `<div class="set-sub ar-none">${esc(s)}</div>`;
  const many = (n, what) => `${n} ${what}${n === 1 ? '' : 's'}`;
  /** Where only switches moved, they slide; anything else is drawn again. */
  function put(el, html) {
    const bare = s => (s || '').replace(/ checked>/g, '>');
    if (el.was === html) return;
    if (bare(el.was) !== bare(html)) el.innerHTML = html;
    else { const on = html.match(/<input[^>]*>/g) || []; el.querySelectorAll('input').forEach((x, i) => { x.checked = / checked>$/.test(on[i]); }); }
    el.was = html;
  }
  function draw() {
    const areas = RIDareas.all(), over = areas.filter(a => c.areas.includes(a.id)).length, dets = mine(), on = dets.filter(d => loud(d.serial)).length, n = c.some.length;
    const what = c.every ? ['Every drone'] : [...(c.off === 'all' || dets.length && !on ? [] : [on === dets.length ? 'All drone detectors' : `${on} of ${many(dets.length, 'drone detector')}`]),
      ...(n ? [many(n, 'chosen drone')] : []), ...(c.fresh ? ['New drones'] : [])];
    if (over) what.push(many(over, 'area'));
    $('#alerts-sub').textContent = RIDset.state().alertsOff ? 'Off in this phone’s settings' : what.join(' · ') || 'Nothing alerts this phone';
    put($('#alert-every'), row('data-alert-set="every"', 'Everything', 'Every drone that any of your drone detectors hears', c.every)
      + (what.length ? '' : note('Nothing is switched on, so no drone alerts this phone.')));
    for (const id of ['#alert-detectors', '#alert-certain']) $(id).classList.toggle('hidden', c.every);
    put($('#alert-detectors'), '<h3 class="grp-h">Drone detectors</h3>'
      + dets.map(d => row(`data-alert-detector="${esc(d.serial)}"`, d.name, '', loud(d.serial))).join('')
      + (dets.length ? note('A drone detector that is off here sends this phone no alerts: not for its drones, and not when it goes offline or its battery is low. It still detects and saves flights.'
        + (c.off === 'all' ? ' One you add later starts switched off too.' : '')) : note('No drone detectors yet.'))
      + (dets.length > 3 ? `<div class="set-buttons"><button class="btn" data-alert-all="${on ? 'off' : 'on'}">Turn all ${on ? 'off' : 'on'}</button></div>` : ''));
    const names = c.some.slice(0, 3).map(s => RIDnames.of(s) || RIDset.model(s));
    put($('#alert-certain'), '<h3 class="grp-h">Certain drones</h3>'
      + `<button class="set go" data-go="alert-drones"><div><div class="set-name">Drones I always want to know about</div><div class="set-sub">${n ? esc(names.join(', ')) + (n > 3 ? ` and ${n - 3} more` : '') : 'None chosen yet'}</div></div>${CHEV}</button>`
      + row('data-alert-set="fresh"', 'New drones', window.RIDmine && RIDmine.ready() ? 'A drone your account hasn’t heard in the past 12 months' : 'A drone this phone hasn’t heard before', c.fresh)
      + note('These alert you whichever drone detector hears them, also one that is off above.'));
    put($('#alert-areas'), '<h3 class="grp-h">My areas</h3>'
      + areas.map(a => row(`data-alert-area="${esc(a.id)}"`, a.name, RIDareas.size(a.points), c.areas.includes(a.id))).join('')
      + note(areas.length ? IPHONE ? 'A separate alert when a drone flies over it, also when the rest is off. It says which area, has a sound of its own, and comes through Do Not Disturb if “Time Sensitive Notifications” is on in your iPhone’s Focus settings.' : 'A separate alert when a drone flies over it, also when the rest is off. It says which area, and has a sound of its own.'
        : RIDareas.may() ? 'Draw your farm, a field or a yard to get a separate alert when a drone flies over it.' : 'No areas yet. Only an owner or admin of this account can draw areas.')
      + (areas.length || !RIDareas.may() ? '' : '<div class="set-buttons"><button class="btn" data-area-new>Draw an area</button></div>'));
    list();
  }
  /** "Choose drones": the ones that match every word typed. */
  function list() {
    if (!window.RIDset || RIDset.page() !== 'alert-drones') return;
    const typed = $('#alert-find').value.trim(), find = typed.toLowerCase().split(/\s+/).filter(Boolean), all = drones();
    const hit = all.filter(d => { const s = `${d.name} ${d.model} ${d.id}`.toLowerCase(); return find.every(w => s.includes(w)); });
    put($('#alert-list'), hit.slice(0, ROWS).map(d => row(`data-alert-drone="${esc(d.k)}"`, d.name || d.model,
      [...(d.name ? [d.model] : []), d.id, ...(d.at ? ['last heard ' + RIDset.heardAt(d.at / 1000)] : [])].join(' · '), c.some.includes(d.k))).join('')
      + (hit.length > ROWS ? note(`${many(hit.length - ROWS, 'more drone')}. Type above to find one.`)
        : hit.length ? '' : note(busy ? 'Loading…' : find.length ? `No drone matches “${typed}”.` : 'No drones heard yet. Once one has been heard, you can choose it here.')));
  }
  $('#settings').addEventListener('click', e => {
    const go = e.target.closest('[data-go]'), all = e.target.closest('[data-alert-all]');
    if (go && go.dataset.go === 'alerts') draw();
    if (go && go.dataset.go === 'alert-drones') choose();
    if (all) { RIDset.haptic(); set({ off: all.dataset.alertAll === 'off' ? 'all' : [] }); }
  });
  $('#settings').addEventListener('change', e => {
    const { alertSet, alertDetector, alertDrone, alertArea } = e.target.dataset, yes = e.target.checked;
    if (alertSet) set({ [alertSet]: yes }); else if (alertDetector) detector(alertDetector, yes);
    else if (alertDrone) set({ some: turn(c.some, alertDrone, yes) }); else if (alertArea) area(alertArea, yes); else return;
    RIDset.haptic();
  });
  $('#alert-find').addEventListener('input', list);

  save(); tell();
  return {
    /** What the cloud is told: the areas by their ids. */
    choice, sync, loud, draw, area, has: id => c.areas.includes(id),
    /** Drone detectors that are gone from here, by serial number: added again later, one starts switched on. */
    drop(gone) { if (c.off !== 'all' && c.off.some(gone)) set({ off: c.off.filter(s => !gone(s)) }); },
    /** The names or the areas are others now. */
    changed() { tell(); draw(); },
    /** Before a detector is hidden on the map: with nothing kept yet, the next start would take it for a quiet one. */
    keep: save,
    /** cloud.js: the choice is another. */
    onChange(f) { then = f; },
    /** Signing out: the next account has other drone detectors, drones and areas. */
    forget() { c = none(); heard = null; own = []; next = 0; turnNo++; know([]); try { localStorage.removeItem(KEY); } catch (e) { } tell(); draw(); },
  };
})();
