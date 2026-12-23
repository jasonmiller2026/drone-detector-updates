/* Drone Detector - the people in the signed-in account: who can do what, adding and removing them, joining and leaving
   (spec share-my-account.md). cloud.js makes it, puts its card under Settings › Account, and tells it when something changed. */
'use strict';
window.RIDpeople = function ({ ask, tell, me, look, esc }) {
  const ROLES = {   // the least first, as they are offered; the last part follows "They" or "you"
    viewer: ['Viewer', 'a viewer', 'see the map, past flights and drone detectors, but can’t add, change or remove anything.'],
    admin: ['Admin', 'an admin', 'see everything, and can add, change and remove drone detectors.'],
    owner: ['Owner', 'an owner', 'see everything, and can add, change and remove drone detectors and people.'],
  };
  const card = document.createElement('div');
  card.className = 'set-card hidden'; card.id = 'people';
  const fresh = () => ({ all: null, adding: false, email: '', role: 'viewer', busy: false, note: '', ok: '', about: '', asked: 0 });
  let ui = fresh(), drawn = '';

  // ------------------------------------------------------------------ what it draws
  /** By the invitation it is about, else at the end. */
  const note = () => (ui.note ? `<div class="hh-note" role="alert">${esc(ui.note)}</div>` : '') + (ui.ok ? `<div class="hh-ok" role="status">${esc(ui.ok)}</div>` : '');
  const btn = (act, text, id = '', primary = false) => `<button type="button" class="btn${primary ? ' primary' : ''}" data-pp="${act}" data-id="${esc(id)}"${ui.busy ? ' disabled' : ''}>${text}</button>`;
  const invite = i => `<div class="set-key"><div class="set-name">You have been added to ${esc(i.owner)}’s account</div>
    <div class="set-sub">You would be ${ROLES[i.role][1]}: you ${ROLES[i.role][2]}</div><div class="set-buttons">${btn('join', 'Join', i.id, true)}${btn('decline', 'No thanks', i.id)}</div>${ui.about === i.id ? note() : ''}</div>`;
  const member = m => `<div class="set-key"><div class="set-name">You are ${ROLES[m.role][1]} in ${esc(m.owner)}’s account</div>
    <div class="set-sub">You ${ROLES[m.role][2]}</div>${ui.about ? '' : note()}<div class="set-buttons">${btn('leave', 'Leave this account')}</div></div>`;
  function row(p, kind) {
    const fixed = p.you && ui.all.people.filter(x => x.role === 'owner').length < 2;   // an account needs an owner
    const pick = fixed ? `<div class="dd-value">${ROLES[p.role][0]}</div>` : `<select data-pp-role="${esc(p.id)}" data-kind="${kind}" aria-label="What ${esc(p.email)} can do"${ui.busy ? ' disabled' : ''}>${
      Object.entries(ROLES).map(([k, [name]]) => `<option value="${k}"${k === p.role ? ' selected' : ''}>${name}</option>`).join('')}</select>`;
    return `<div class="pp-row"><div class="pp-who"><div class="set-name">${esc(p.email).replace('@', '<wbr>@')}</div>${p.you ? '<div class="set-sub">You</div>' : kind === 'invited' ? '<div class="set-sub">Hasn’t joined yet</div>' : ''}</div>${pick}${
      p.you ? '' : `<button type="button" class="icon-btn plain" data-pp="${kind === 'invited' ? 'takeBack' : 'remove'}" data-id="${esc(p.id)}" aria-label="Remove ${esc(p.email)}"${ui.busy ? ' disabled' : ''}>✕</button>`}</div>`;
  }
  const list = () => `<div class="set-key"><div class="set-name">People</div><div class="set-sub">Let other people see this account’s drone detectors, and choose what each one can do.</div>
    ${ui.all ? ui.all.people.map(p => row(p, 'people')).join('') + ui.all.invited.map(p => row(p, 'invited')).join('') : ui.note ? '' : '<div class="rp-note">Looking…</div>'}
    ${ui.about ? '' : note()}<div class="set-buttons">${ui.all ? btn('add', 'Add a person', '', true) : ui.note ? btn('again', 'Try again') : ''}</div></div>`;
  const form = () => `<form class="set-key"><div class="set-name">Add a person</div><div class="set-sub">We email them how to join. They sign in with this address.</div>
    <input name="email" type="email" inputmode="email" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Their email address" aria-label="Their email address" maxlength="254" value="${esc(ui.email)}" required>
    ${Object.entries(ROLES).map(([k, [name, , what]]) => `<label class="pp-pick"><input type="radio" name="role" value="${k}"${k === ui.role ? ' checked' : ''}><div><div class="set-name">${name}</div><div class="set-sub">They ${what}</div></div></label>`).join('')}
    ${note()}<div class="set-buttons"><button class="btn primary"${ui.busy ? ' disabled' : ''}>${ui.busy ? 'Adding…' : 'Add them'}</button>${btn('cancel', 'Cancel')}</div></form>`;
  function draw(again = false) {
    const m = me();
    const html = !m || !ROLES[m.role] ? '' : (m.invites || []).map(invite).join('') + (m.role !== 'owner' ? member(m) : ui.adding ? form() : list());
    card.classList.toggle('hidden', !html);
    if (html !== drawn || again) card.innerHTML = drawn = html;   // never under someone who is typing
  }

  // ------------------------------------------------------------------ what it asks the cloud
  function why(e) {
    if (e.type === 'UNAUTHORIZED') look().catch(() => { });   // they aren't an owner any more
    return !e.type ? 'No connection. This needs data.' : e.type === 'UNAUTHORIZED' ? 'Only an owner of this account can do that.'
      : ['CONFLICT', 'NOT_FOUND'].includes(e.type) ? e.message : 'That didn’t work just now. Try again later.';
  }
  async function load() {
    const m = me(); if (!m || m.role !== 'owner') return;
    const mine = ui, turn = ++ui.asked;
    try { const all = await ask('people.list'); if (mine === ui && turn === ui.asked) { ui.all = all; if (!ui.adding) ui.note = ''; } }
    catch (e) { if (mine === ui && !ui.all) ui.note = why(e); }
    if (mine === ui) draw();
  }
  /** One change at a time. Afterwards the list, or who they are, is asked for again. */
  async function change(path, input, then, about = '') {
    if (ui.busy) return;
    const mine = ui;
    Object.assign(ui, { busy: true, note: '', ok: '', about }); draw();
    try {
      const said = await tell(path, input);
      if (mine === ui) { ui.busy = false; await then(said); }
    } catch (e) { if (mine === ui) { ui.busy = false; const t = why(e); await load(); ui.note = t; } }
    ui.busy = false; draw(true);   // a picker goes back to what is true
  }
  const mail = id => (ui.all.people.concat(ui.all.invited).find(p => p.id === id) || {}).email;
  const does = {
    again: () => { ui.note = ''; draw(); load(); },
    add: () => { Object.assign(ui, { adding: true, email: '', role: 'viewer', note: '', ok: '' }); draw(); },
    cancel: () => { Object.assign(ui, { adding: false, note: '' }); draw(); },
    remove: id => { if (confirm(`Remove ${mail(id)} from your account? They stop seeing it right away.`)) change('people.remove', { id }, load); },
    takeBack: id => { if (confirm(`Remove ${mail(id)}? They haven’t joined yet.`)) change('people.takeBack', { id }, load); },
    join: id => { const m = me(); if (m.role === 'owner' || confirm(`Join this account? You leave ${m.owner}’s account.`)) change('people.join', { id }, look, id); },
    decline: id => change('people.decline', { id }, look, id),
    leave: () => { if (confirm(`Leave ${me().owner}’s account? You stop seeing its drone detectors right away.`)) change('people.leave', undefined, look); },
  };
  card.addEventListener('click', e => { const b = e.target.closest('[data-pp]'); if (b) does[b.dataset.pp](b.dataset.id); });
  card.addEventListener('change', e => {
    const s = e.target.closest('[data-pp-role]'); if (!s) return;
    const id = s.dataset.ppRole, role = s.value;
    if (role === 'owner' && !confirm(`Make ${mail(id)} an owner? They can then add and remove people, you included.`)) return draw(true);
    if (s.dataset.kind === 'invited') change('people.add', { email: mail(id), role }, load); else change('people.setRole', { id, role }, () => Promise.all([look(), load()]));
  });
  card.addEventListener('submit', e => {
    e.preventDefault();
    const f = new FormData(e.target);
    ui.email = String(f.get('email')).trim().toLowerCase(); ui.role = f.get('role');
    if (!/^[^@\s]+@[^@\s.]+(\.[^@\s.]+)+$/.test(ui.email)) { ui.note = 'That doesn’t look like an email address.'; return draw(); }
    change('people.add', { email: ui.email, role: ui.role }, async said => {
      ui.adding = false; await load();
      ui.ok = said && said.emailed ? `Added. We emailed ${ui.email} how to join.`
        : `Added, but we didn’t email them. Tell them to open Drone Lookout and sign in as ${ui.email}. It asks them to join, under Settings › Account.`;
    });
  });

  return {
    card, load,
    /** cloud.js asked again who is signed in. */
    changed() { draw(); const m = me(); if (m && m.role === 'owner') { if (card.offsetParent !== null) load(); } else ui.all = null; },   // only while it shows
    forget() { ui = fresh(); card.innerHTML = drawn = ''; card.classList.add('hidden'); },
  };
};
