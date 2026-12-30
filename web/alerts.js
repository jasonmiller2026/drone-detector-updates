/* Drone Lookout - which drones alert this phone: every drone, only the chosen ones or none, and any drone over a chosen area
   (spec get-a-new-drone-alert.md, alert-27 to alert-31). Each phone has its own choice. The phone app goes by it for what its own
   detector hears (AlertChoice), the cloud for the rest (phones.set). */
'use strict';
window.RIDalerts = (function () {
  const A = window.Android, IPHONE = !!A && A.platform === 'ios', KEY = 'rid.alerts', $ = s => document.querySelector(s);
  const none = () => ({ drones: 'all', some: [], areas: [] });
  let c = none(), told = null, then = () => { };
  try {
    const k = JSON.parse(localStorage.getItem(KEY));
    if (k && ['all', 'some', 'none'].includes(k.drones)) c = { drones: k.drones, some: [].concat(k.some || []), areas: [].concat(k.areas || []) };
  } catch (e) { }

  /** The phone app has its own copy, with the shapes. An older one doesn't take it, and tells of every drone. */
  function tell() {
    const json = JSON.stringify({ ...c, areas: RIDareas.all().filter(a => c.areas.includes(a.id)).map(({ id, name, points }) => ({ id, name, points })) });
    if (json === told) return;
    told = json;
    try { if (A && A.setAlerts) A.setAlerts(json); } catch (e) { console.error('setAlerts: ' + e.message); }
  }
  function set(more) {
    c = { ...c, ...more };
    try { localStorage.setItem(KEY, JSON.stringify(c)); } catch (e) { }
    tell(); draw(); then();
  }
  const turn = (list, one, yes) => yes ? [...new Set([...list, one])] : list.filter(x => x !== one);
  const area = (id, yes) => set({ areas: turn(c.areas, id, yes) });

  // ---------- "What alerts you" under Settings
  const esc = s => String(s).replace(/[&<>"']/g, x => `&#${x.charCodeAt(0)};`);
  const WAYS = [['all', 'Every drone', 'An alert each time a drone shows up'], ['some', 'Only drones I choose', 'The others stay quiet'], ['none', 'No drones', 'Only the areas below can alert you']];
  const row = (attr, name, sub, yes) => `<label class="set"><div><div class="set-name">${esc(name)}</div>${sub ? `<div class="set-sub">${esc(sub)}</div>` : ''}</div><input type="checkbox" ${attr}${yes ? ' checked' : ''}><span class="sw"></span></label>`;
  /** The drones with a name, and any chosen one that has lost its name since. */
  function drones() {
    const all = new Map(RIDnames.all().map(n => [n.drone.toUpperCase(), n.name]));
    for (const s of c.some) if (!all.has(s)) all.set(s, '');
    return [...all].sort((a, b) => (a[1] || '~' + a[0]).localeCompare(b[1] || '~' + b[0]));
  }
  function draw() {
    const areas = RIDareas.all(), on = areas.filter(a => c.areas.includes(a.id)).length, n = c.some.length, list = drones();
    $('#alerts-sub').textContent = [{ all: 'Every drone', some: n ? n === 1 ? '1 drone' : n + ' drones' : 'No drones chosen yet', none: 'No drones' }[c.drones], ...(on ? [on === 1 ? '1 area' : on + ' areas'] : [])].join(' · ');
    $('#alert-drones').innerHTML = '<h3 class="grp-h">When a drone shows up</h3>'
      + WAYS.map(([k, name, sub]) => `<button class="set way${c.drones === k ? ' on' : ''}" role="radio" aria-checked="${c.drones === k}" data-alert-way="${k}"><div><div class="set-name">${name}</div><div class="set-sub">${sub}</div></div><span class="radio"></span></button>`).join('');
    const pick = $('#alert-some');
    pick.classList.toggle('hidden', c.drones !== 'some');
    pick.innerHTML = '<h3 class="grp-h">Drones I choose</h3>'
      + list.map(([drone, name]) => row(`data-alert-drone="${esc(drone)}"`, name || drone, name ? drone : '', c.some.includes(drone))).join('')
      + (list.length ? n ? '' : '<div class="set-sub ar-none">Nothing is chosen yet, so no drone alerts you.</div>'
        : '<div class="set-sub ar-none">Only drones with a name can be chosen. Press a drone on the map, then “Name this drone”.</div>');
    $('#alert-areas').innerHTML = '<h3 class="grp-h">When a drone flies over my area</h3>'
      + areas.map(a => row(`data-alert-area="${esc(a.id)}"`, a.name, RIDareas.size(a.points), c.areas.includes(a.id))).join('')
      + `<div class="set-sub ar-none">${areas.length ? IPHONE ? 'It says which area, has a sound of its own, and comes through Do Not Disturb if “Time Sensitive Notifications” is on in your iPhone’s Focus settings.' : 'It says which area, and has a sound of its own.' : RIDareas.may() ? 'Draw your farm, a field or a yard to get a separate alert when a drone flies over it.' : 'No areas yet. Only an owner or admin of this account can draw areas.'}</div>`
      + (areas.length || !RIDareas.may() ? '' : '<div class="set-buttons"><button class="btn" data-area-new>Draw an area</button></div>');
  }
  $('#settings').addEventListener('click', e => { const b = e.target.closest('[data-alert-way]'); if (b) { RIDset.haptic(); set({ drones: b.dataset.alertWay }); } });
  $('#settings').addEventListener('change', e => {
    const { alertDrone, alertArea } = e.target.dataset;
    if (alertDrone) set({ some: turn(c.some, alertDrone, e.target.checked) }); else if (alertArea) area(alertArea, e.target.checked); else return;
    RIDset.haptic();
  });

  tell();
  return {
    /** What the cloud is told: the areas by their ids. */
    choice: () => c,
    has: id => c.areas.includes(id), area, draw,
    /** The names or the areas are others now. */
    changed() { tell(); draw(); },
    /** cloud.js: the choice is another. */
    onChange(f) { then = f; },
    /** Signing out: the next account has other drones and areas. */
    forget() { c = none(); try { localStorage.removeItem(KEY); } catch (e) { } tell(); draw(); },
  };
})();
