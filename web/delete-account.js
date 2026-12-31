/* Drone Detector - "Delete my account" (spec my-data.md): says exactly what goes and what stays, and only then deletes.
   cloud.js makes it, and puts its card last on the Account page. */
'use strict';
window.RIDdeleteAccount = function ({ ask, tell, email, gone, esc }) {
  const card = document.createElement('div');
  card.className = 'set-card hidden'; card.id = 'delete-account';
  const fresh = () => ({ open: false, what: null, busy: false, note: '' });
  let ui = fresh();

  const btn = (act, text, kind = '') => `<button type="button" class="btn${kind}" data-del="${act}"${ui.busy ? ' disabled' : ''}>${text}</button>`;
  const list = (title, lines) => `<div class="del-h">${title}</div><ul class="del-list">${lines.filter(Boolean).map(l => `<li>${l}</li>`).join('')}</ul>`;
  const phone = 'What is saved on this phone: flights, maps and settings.';
  const backups = 'Our backups, for up to 12 months.';
  function review({ whole, blocked, plan, bought, detectors: n }) {
    if (blocked) return `<div class="set-sub">You are the only owner of an account with other people in it. Make one of them an owner first, or remove them.</div><div class="set-buttons">${btn('cancel', 'OK')}</div>`;
    const lines = whole ? list('This is deleted', [
      `Your sign-in, ${esc(email())}.`,
      n && `Your ${n === 1 ? 'drone detector leaves' : `${n} drone detectors leave`} the account and ${n === 1 ? 'stops' : 'stop'} sending to the cloud.`,
      'Your past flights in the cloud, the names you gave drones and the areas you drew. Erasing them takes up to 2 days.',
      plan && 'Your cloud plan.',
    ]) + list('This stays', [phone, bought && 'What you agreed to and paid for the cloud plan, for our books.', backups]) : list('This is deleted', [`Your sign-in, ${esc(email())}. You stop seeing this account’s drone detectors.`])
      + list('This stays', ['The account, its drone detectors and its past flights, for the other people in it.', phone, backups]);
    return `${lines}<div class="set-sub">You can’t undo this.</div>${ui.note ? `<div class="hh-note" role="alert">${esc(ui.note)}</div>` : ''}
      <div class="set-buttons">${btn('cancel', 'Cancel')}${btn('delete', ui.busy ? 'Deleting…' : 'Delete my account', ' danger')}</div>`;
  }
  function draw() {
    card.classList.toggle('hidden', !email());
    card.innerHTML = !email() ? '' : `<div class="set-key"><div class="set-name">${ui.open ? 'Delete your account?' : 'Delete my account'}</div>${
      !ui.open ? `<div class="set-sub">Deletes your sign-in and what the cloud keeps for you. You see what goes before anything is deleted.</div><div class="set-buttons">${btn('open', 'Delete my account')}</div>`
        : ui.what ? review(ui.what)
          : ui.note ? `<div class="hh-note" role="alert">${esc(ui.note)}</div><div class="set-buttons">${btn('cancel', 'Cancel')}${btn('open', 'Try again')}</div>` : '<div class="rp-note">Looking…</div>'}</div>`;
  }

  const why = e => !e.type ? 'No connection. This needs data.' : e.type === 'CONFLICT' ? e.message : 'That didn’t work just now. Nothing was deleted. Try again later.';
  async function open() {
    const mine = ui;
    Object.assign(ui, { open: true, what: null, note: '' }); draw();
    try { const what = await ask('account.deleting'); if (mine === ui) ui.what = what; }
    catch (e) { if (mine === ui) { if (e.type === 'UNAUTHORIZED') return gone(); ui.note = why(e); } }
    if (mine === ui) { draw(); if (card.scrollIntoView) card.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }
  }
  async function remove() {
    if (ui.busy) return;
    const mine = ui;
    Object.assign(ui, { busy: true, note: '' }); draw();
    try { await tell('account.delete', { whole: ui.what.whole }); if (mine === ui) gone(); }
    catch (e) {
      if (mine !== ui) return;
      if (e.type === 'UNAUTHORIZED') return gone();   // the first try had worked, and only its answer was lost
      if (e.type === 'CONFLICT') await open();        // who is in the account has changed: show again what would go
      if (mine === ui) { ui.busy = false; ui.note = why(e); draw(); }
    }
  }
  const does = { open, delete: remove, cancel() { ui = fresh(); draw(); } };
  card.addEventListener('click', e => { const b = e.target.closest('[data-del]'); if (b) does[b.dataset.del](); });

  draw();
  return { card, busy: () => !!ui.busy, forget() { ui = fresh(); draw(); } };   // forget: signed in or out, or the page is opened again
};
