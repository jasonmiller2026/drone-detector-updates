/* Drone Detector - the account's cloud plan: choose one, pay, turn it off and on again (spec choose-a-plan.md).
   A PREVIEW. No payment company is behind it: paying charges nothing, nothing about it goes to the cloud, and what was
   chosen is kept on this phone only. cloud.js makes it and puts its card on the Account page. */
'use strict';
window.RIDplan = function ({ me, esc }) {
  const set = window.RIDset, KEY = 'rid.planPreview';
  const EVERY = {   // example prices, for each drone detector (spec open-50)
    month: { name: 'Monthly', cost: 25, per: 'a month', each: 'every month' },
    year: { name: 'Yearly', cost: 250, per: 'a year', each: 'every year', more: ' 2 months free.' },
  };
  const phone = window.Android ? (window.Android.platform === 'ios' ? 'Apple Pay' : 'Google Pay') : '';
  const HOW = [...(phone ? [[phone, 'What you already use on this phone']] : []), ['Card', 'Ending in 4242, an example']];
  const NONE = 'This account has no cloud plan. Everything else in the app works without one.';
  const PREVIEW = 'Nothing is charged, and your real plan doesn’t change.';

  const make = (id, cls = 'set-card') => { const e = document.createElement('div'); e.className = cls; e.id = id; return e; };
  const card = make('plan', 'set-card hidden'), choose = make('plan-choose'), pay = make('plan-pay'), paid = make('plan-paid');
  for (const [page, box] of [['plan', choose], ['pay', pay], ['paid', paid]]) document.querySelector(`#settings [data-page="${page}"]`).append(box);
  let pick = 'month', how = HOW[0][0], busy = false;

  // ------------------------------------------------------------------ what was chosen on this phone
  const read = () => { try { const s = JSON.parse(localStorage.getItem(KEY)); return s && me() && s.account === me().account ? s : null; } catch (e) { return null; } };
  const save = s => { try { localStorage.setItem(KEY, JSON.stringify({ account: me().account, ...s })); } catch (e) { } };
  /** The same day a month or a year on, or that month's last day. */
  function later(at, every) {
    const d = new Date(at), day = d.getDate();
    d.setDate(1); d.setMonth(d.getMonth() + (every === 'year' ? 12 : 1));
    d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()));
    return d.getTime();
  }
  const owner = () => !!me() && me().role === 'owner';
  /** The plan as this phone shows it. `ours`: the real one, which we started by hand. */
  function now() {
    const s = owner() && read();
    if (!s) return { on: !!(me() && me().plan), renews: true, ours: true, until: me() && me().planUntil };
    if (s.off) return { on: false };
    while (s.until <= Date.now()) {
      if (!s.renews) return { on: false };
      if (s.next) { s.every = s.next; delete s.next; }
      s.until = later(s.until, s.every);
    }
    return { ...s, on: true };
  }

  // ------------------------------------------------------------------ words
  const count = () => window.RIDmine.list().length;
  const many = n => n === 1 ? '1 drone detector' : `${n} drone detectors`;
  const total = every => '$' + (EVERY[every].cost * Math.max(1, count())).toLocaleString('en-US');
  const day = at => new Date(at).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
  const btn = (act, text, primary = false) => `<button type="button" class="btn${primary ? ' primary' : ''}" data-plan="${act}"${busy ? ' disabled' : ''}>${text}</button>`;
  const buttons = (...b) => `<div class="set-buttons">${b.join('')}</div>`;
  const sub = t => `<div class="set-sub">${t}</div>`;
  const preview = t => `<div class="plan-preview"><span class="chip demo">PREVIEW</span><span>${t}</span></div>`;
  const radio = (name, value, on, title, text) => `<label class="pp-pick"><input type="radio" name="${name}" value="${value}"${on ? ' checked' : ''}><div><div class="set-name">${title}</div>${sub(text)}</div></label>`;

  // ------------------------------------------------------------------ what it draws
  function status(p) {
    if (!p.on) return NONE;
    if (p.ours) return `We set it up for you, so there is nothing to pay.${p.until ? ` It ends on ${day(p.until)}.` : ''}`;
    if (!p.renews) return `Turned off. It keeps working until ${day(p.until)}, and nothing more is charged.`;
    return `${EVERY[p.every].name}, ${total(p.every)} for ${many(Math.max(1, count()))}. ${p.next
      ? `It changes to ${EVERY[p.next].name.toLowerCase()} on ${day(p.until)}: ${total(p.next)} ${EVERY[p.next].per}, with ${p.how}.` : `Next payment on ${day(p.until)}, with ${p.how}.`}`;
  }
  function draw() {
    const m = me();
    card.classList.toggle('hidden', !m);
    if (!m) { card.innerHTML = choose.innerHTML = pay.innerHTML = paid.innerHTML = ''; return; }
    const p = now(), text = status(p);
    if (!owner()) {   // they see it; whoever pays for it changes it
      card.innerHTML = `<div class="set"><div><div class="set-name">Cloud plan</div>${sub(p.on ? 'An owner of this account can change it.' : `${NONE} An owner of this account can start one.`)}</div><div class="dd-value">${p.on ? 'On' : 'Off'}</div></div>`;
      return;
    }
    card.innerHTML = `<label class="set"><div><div class="set-name">Cloud plan</div>${sub(text)}</div><input type="checkbox" data-plan-on aria-label="Cloud plan"${p.on && p.renews ? ' checked' : ''}><span class="sw"></span></label>
      <div class="set-key">${buttons(btn('choose', p.on ? 'Change plan' : 'Choose a plan', !p.on))}${preview(PREVIEW)}</div>`;
    drawChoose(p); drawPay();
  }
  function drawChoose(p) {
    const mine = p.on && !p.ours ? p.next || p.every : '', same = mine === pick;
    choose.innerHTML = `<div class="set-key"><div class="set-name">What a cloud plan gives you</div><ul class="del-list">
        <li>What your drone detectors hear, live on the map from anywhere.</li><li>Their past flights, kept for 12 months.</li>
        <li>Their light and buzzer, changed from anywhere.</li><li>Their cell service.</li></ul>
        ${sub('Without one the app still shows and saves what a drone detector connected to this phone hears.')}</div>
      <form class="set-key">${Object.entries(EVERY).map(([k, e]) => radio('every', k, k === pick, e.name + (k === mine ? ' · your plan' : ''), `$${e.cost} ${e.per} for each drone detector.${e.more || ''}`)).join('')}
        ${sub('Example prices. The real ones aren’t set yet.')}
        ${same ? '' : buttons(mine ? btn('switch', `Switch to ${EVERY[pick].name.toLowerCase()}`, true) : btn('pay', 'Continue', true))}
        ${mine && !same ? `<div class="hh-ok">Nothing to pay today. It changes on ${day(p.until)}.</div>` : ''}</form>`;
  }
  function drawPay() {
    const n = count(), e = EVERY[pick];
    pay.innerHTML = `<div class="set-key"><div class="pay-row"><span>Cloud plan, ${e.name.toLowerCase()}</span><span>$${e.cost}</span></div>
        <div class="pay-row"><span>Drone detectors</span><span>× ${Math.max(1, n)}</span></div>
        <div class="pay-row pay-sum"><span>Today</span><span>${total(pick)}</span></div>
        ${sub(`Then ${total(pick)} ${e.each}, until you turn it off.${n ? '' : ' This pays for the first drone detector you add.'}`)}</div>
      <form class="set-key"><div class="set-name">Pay with</div>${HOW.map(([k, t]) => radio('how', k, k === how, k, t)).join('')}
        ${buttons(btn('go', busy ? 'Paying…' : `Pay ${total(pick)}`, true))}${preview('This button charges nothing. No card is asked for or kept.')}</form>`;
  }
  function drawPaid() {
    const p = now();
    paid.innerHTML = `<div class="set-key plan-done"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="11"/><path d="M7 12.5l3.4 3.4L17 9.2"/></svg>
      <div class="set-name">Your cloud plan is on</div>${sub(status(p))}${buttons(btn('done', 'Done', true))}${preview(`Nothing was charged.${me().plan ? '' : ' Your real plan is still off.'}`)}</div>`;
  }

  // ------------------------------------------------------------------ what it does
  function openChoose() {
    const p = now();
    pick = p.on && !p.ours ? p.next || p.every : 'month';
    draw(); set.open('plan');
    window.RIDmine.load().then(draw);   // the price goes by how many drone detectors the account has now
  }
  const does = {
    choose: openChoose,
    pay() { draw(); set.open('pay'); },
    switch() { const s = now(); if (pick === s.every) delete s.next; else s.next = pick; save({ ...s, renews: true }); draw(); set.back(); },
    go() {
      const who = me().account;
      busy = true; drawPay();
      setTimeout(() => {
        busy = false;
        if (!me() || me().account !== who) return draw();   // signed out meanwhile
        save({ every: pick, how, until: later(Date.now(), pick), renews: true });
        draw(); drawPaid();
        if (set.page() === 'pay') { set.back(); set.swap('paid'); }   // Back from here leaves, it doesn't pay again
      }, 1200);
    },
    done: () => set.back(),
  };
  function turn(on) {
    const p = now();
    if (on) { if (p.on) { save({ ...p, renews: true }); return draw(); } draw(); return openChoose(); }
    const stops = 'your drone detectors stop sending to the cloud, and you see what one hears only on a phone connected to it. Your past flights are kept, and are back if you start a plan again.';
    if (confirm(p.ours ? `Turn off your cloud plan? Right away ${stops}` : `Turn off your cloud plan? It keeps working until ${day(p.until)}, and nothing more is charged. After that ${stops}`)) {
      save(p.ours ? { off: true } : { ...p, next: undefined, renews: false });
    }
    draw();
  }
  for (const box of [card, choose, pay, paid]) {
    box.addEventListener('click', e => { const b = e.target.closest('[data-plan]'); if (!b || busy) return; set.haptic(); does[b.dataset.plan](); });
    box.addEventListener('submit', e => e.preventDefault());
    box.addEventListener('change', e => {
      const t = e.target;
      if (t.closest('[data-plan-on]')) return turn(t.checked);
      if (busy) return;
      if (t.name === 'every') pick = t.value; else if (t.name === 'how') how = t.value;
      draw();
    });
  }
  return { card, changed: draw, open: openChoose, canPay: owner, on: () => now().on, forget() { try { localStorage.removeItem(KEY); } catch (e) { } } };
};
