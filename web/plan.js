/* Drone Detector - the account's cloud plan: the free days, choosing one, saying yes to its terms, paying, turning it off
   and on again (spec choose-a-plan.md). The cloud keeps the plan and words the terms; the payment company's own page takes
   the card, so no card number ever passes through this app. cloud.js makes it; its row is in the menu. */
'use strict';
window.RIDplan = function ({ ask, tell, me, look, esc }) {
  const set = window.RIDset, RECENT_MS = 600000, WATCH_MS = 2000;
  const NONE = 'Without one, the app shows and saves what a drone detector hears only while it is connected to this phone, by Bluetooth or cable.';
  const STOPS = 'your drone detectors stop sending to the cloud, and you see what one hears only on a phone connected to it. Your past flights are kept, and are back if you start a plan again.';
  const EVERY = { month: { name: 'Monthly', per: 'a month', each: 'every month' }, year: { name: 'Yearly', per: 'a year', each: 'every year' } };
  try { localStorage.removeItem('rid.planPreview'); } catch (e) { }   // from before plans were real

  const make = id => { const e = document.createElement('div'); e.id = id; return e; };
  const box = make('plan'), terms = make('plan-terms'), after = make('plan-after');
  for (const [page, e] of [['plan', box], ['terms', terms], ['paid', after]]) document.querySelector(`#settings [data-page="${page}"]`).append(e);
  const row = document.getElementById('row-plan'), rowSub = document.getElementById('plan-sub');

  let data = null, at = 0, trying = null, err = '';   // the plan as the cloud has it, and when that was asked
  let pick = 'month', only = null, leave = new Set();   // what they are about to start: for these serials alone, or for all but the ones switched off
  let want = null, said = null, agreed = false, busy = false, wrong = '';   // the terms page: what is asked for, and the cloud's words for it
  let order = null, timer = 0, account = '', asked = '', last = null;   // the one they said yes to: { id, url, what, state }, and what it was for

  // ------------------------------------------------------------------ words
  const owner = () => !!me() && me().role === 'owner';
  const zone = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch (e) { return 'UTC'; } };
  const day = t => new Date(t).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
  const money = c => '$' + (c / 100).toLocaleString('en-US', { minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: 2 });
  const nameOf = serial => { const d = window.RIDmine.list().find(x => x.serial === serial); return d && d.name || 'Drone detector'; };
  const list = names => names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
  const btn = (act, text, more = '') => `<button type="button" class="btn${more.includes('primary') ? ' primary' : ''}" data-plan="${act}"${busy || more.includes('off') ? ' disabled' : ''}>${text}</button>`;
  const buttons = (...b) => b.some(Boolean) ? `<div class="set-buttons">${b.join('')}</div>` : '';
  const name = t => `<div class="set-name">${t}</div>`, sub = t => `<div class="set-sub">${t}</div>`;
  const bad = t => t ? `<div class="hh-note" role="alert">${esc(t)}</div>` : '';
  const block = html => `<div class="set-card"><div class="set-key">${html}</div></div>`;
  const test = () => data && data.test ? '<div class="plan-test"><span class="chip demo">TEST</span><span>This is a test of our payments. No card is asked for and nobody is charged.</span></div>' : '';
  /** What went wrong. The cloud's own words when it says why it can't. */
  const why = e => e.type === 'CONFLICT' ? e.message : e.type === 'UNAUTHORIZED' ? 'Only an owner of this account can do that.'
    : e.type ? 'That didn’t work just now. Try again later.' : 'No connection. Your cloud plan needs data.';

  const failed = () => !!data && data.subscriptions.some(s => s.state === 'failed');
  const free = () => data ? data.without.filter(w => w.free) : [];
  /** One line for one way of paying: how long it is free or paid, what comes next and when. */
  function status(s) {
    const n = s.detectors.length, next = s.nextEvery || s.every, sum = money((s.nextCents == null ? s.cents : s.nextCents) * n), to = day(s.to);
    if (s.state === 'starting') return 'It is being turned on.';
    if (s.turnedOff) return `Turned off. It works until ${to}, and nothing ${s.state === 'free' ? 'is' : 'more is'} charged.`;
    if (s.state === 'failed') return `Your payment of ${money(s.cents * n)} didn’t go through.${s.retryAt ? ` We try again on ${day(s.retryAt)}.` : ''} If it still isn’t paid, the cloud plan stops on ${day(s.offAt)}.`;
    if (s.state === 'free') return `Free until ${to}. The first payment, ${sum}, is on that day, then ${EVERY[next].each}.`;
    return `${EVERY[s.every].name}. ${next === s.every ? `The next payment, ${sum}${s.nextCents != null && s.nextCents !== s.cents ? ` instead of ${money(s.cents * n)}` : ''}, is on ${to}.` : `It changes to ${EVERY[next].name.toLowerCase()} on ${to}: ${sum} on that day, then ${EVERY[next].each}.`}`;
  }
  const chip = s => s.state === 'failed' ? ['Not paid', 'bad'] : s.turnedOff ? ['Turned off', ''] : s.state === 'free' ? ['Free', 'ok'] : s.state === 'paid' ? ['On', 'ok'] : ['Starting', ''];
  /** What the menu says about it. */
  function short() {
    if (failed()) return 'Your payment didn’t go through';
    if (!data) return me().plan ? 'On' : 'What it gives you, and what it costs';
    const subs = data.subscriptions, off = subs.filter(s => s.turnedOff), trial = subs.filter(s => s.state === 'free');
    if (data.ours) return 'On';
    if (!subs.length) return data.prices && owner() && free().length ? `${data.freeDays} days free` : 'Not on';
    if (off.length === subs.length) return `On until ${day(Math.max(...off.map(s => s.to)))}`;
    return trial.length === subs.length ? `Free until ${day(Math.min(...trial.map(s => s.to)))}` : 'On';
  }

  // ------------------------------------------------------------------ the plan page
  const GIVES = `<ul class="del-list"><li>What your drone detectors hear, live on the map from anywhere.</li><li>Their past flights, kept for 12 months.</li>
    <li>Their light and buzzer, changed from anywhere.</li><li>Their cell service.</li></ul>`;
  const these = () => data.without.filter(w => only ? only.includes(w.serial) : !leave.has(w.serial));
  const freeWord = w => w.free ? `${data.freeDays} days free` : 'Its free days are used';
  function radio(k) {
    const save = data.prices.month * 12 - data.prices.year, e = EVERY[k];
    return `<label class="pp-pick"><input type="radio" name="every" value="${k}"${k === pick ? ' checked' : ''}${busy ? ' disabled' : ''}><div>${name(e.name)}${sub(`${money(data.prices[k])} ${e.per} for each drone detector.${k === 'year' && save > 0 ? ` That is ${money(save)} less than paying monthly.` : ''}`)}</div></label>`;
  }
  /** Before there is a plan: what it gives, and starting it. */
  function startHtml() {
    const gives = block(name('What a cloud plan gives you') + GIVES + sub(NONE));
    if (!data.prices) return block(name('No cloud plan') + sub('Cloud plans aren’t for sale yet.')) + gives;
    if (!owner()) return block(name('No cloud plan') + sub('An owner of this account can start one.')) + gives;
    if (!data.without.length) return gives + block(name(`${data.freeDays} days free`) + sub('Add your drone detector to this account first. Each one gets its own free days.') + buttons(btn('add', 'My drone detectors', 'primary')));
    if (only && !these().length) only = null;
    const on = these(), trial = on.filter(w => w.free), several = data.without.length > 1 && !only;
    const head = trial.length && trial.length < on.length ? name(`${data.freeDays} days free`) + sub('For the ones that haven’t had their free days yet. The next page says what is charged, and when.')
      : !on.length || trial.length ? name(`${data.freeDays} days free`) + sub('We ask how you want to pay first, and charge nothing until the free days are over. Turn it off before then and you pay nothing.')
      : name('Start your cloud plan') + sub(on.length > 1 ? 'Their free days were used before, so the first payment is today.' : 'Its free days were used before, so the first payment is today.');
    return gives + `<div class="set-card"><form class="set-key">${head}
        ${several ? `<div class="plan-for">${data.without.map(w => `<label class="set"><div>${name(esc(nameOf(w.serial)))}${sub(freeWord(w))}</div><input type="checkbox" data-plan-for="${esc(w.serial)}"${leave.has(w.serial) ? '' : ' checked'}><span class="sw"></span></label>`).join('')}</div>` : sub(`For ${esc(nameOf(on[0].serial))}.`)}
        ${radio('month')}${radio('year')}${bad(wrong)}${buttons(btn('start', 'Continue', on.length ? 'primary' : 'primary off'))}${test()}</form></div>`;
  }
  /** With a plan: how each drone detector stands, what can be changed, and what was paid. */
  function onHtml() {
    const subs = data.subscriptions, can = owner(), going = subs.filter(s => !s.turnedOff && s.state !== 'starting'), off = subs.filter(s => s.turnedOff);
    const rows = subs.map(s => { const [t, c] = chip(s); return `<div class="set"><div>${name(esc(list(s.detectors.map(nameOf))))}${sub(esc(status(s)))}</div><div class="dd-value plan-${c}">${t}</div></div>`; }).join('');
    const every = going[0] && (going[0].nextEvery || going[0].every), other = every === 'year' ? 'month' : 'year';
    let h = `<div class="set-card">${rows}${can ? `<div class="set-key">${bad(wrong)}${buttons(
      failed() ? btn('method', 'Change how you pay', 'primary') : '',
      off.length ? btn('keep', 'Keep the plan', 'primary') : '',
      going.length && !failed() && data.prices ? btn('other', `${going[0].every === other ? 'Stay' : 'Change to'} ${EVERY[other].name.toLowerCase()}`) : '',
      going.length ? btn('off', 'Turn off') : '')}${test()}</div>` : `<div class="set-key">${sub('An owner of this account can change it.')}</div>`}</div>`;
    if (data.without.length) h += `<div class="set-card">${data.without.map(w => `<div class="set"><div>${name(esc(nameOf(w.serial)))}${sub(`No cloud plan.${data.prices && can ? ` ${freeWord(w)}.` : ''}`)}</div>${data.prices && can && !failed() ? `<button type="button" class="btn" data-plan="one" data-serial="${esc(w.serial)}"${busy ? ' disabled' : ''}>Add</button>` : ''}</div>`).join('')}</div>`;
    if (can && data.method) h += `<div class="set-card"><div class="set-key">${name('How you pay')}${sub(esc(data.method))}${failed() ? '' : buttons(btn('method', 'Change how you pay'))}</div></div>`;
    if (data.payments.length) h += `<div class="set-card"><div class="set-key">${name('Payments')}${data.payments.map(p => `<div class="pay-row"><span>${day(p.at)}${p.state === 'failed' ? '<br><small>Didn’t go through</small>' : p.refunded ? `<br><small>${p.refunded >= p.cents ? 'Given back' : `${money(p.refunded)} given back`}</small>` : ''}</span><span>${money(p.cents)}</span></div>`).join('')}</div></div>`;
    return h;
  }
  function draw() {
    const m = me();
    if ((m && m.account || '') !== account) {   // signed out, or in another account now
      account = m && m.account || ''; data = null; at = 0; err = wrong = ''; only = want = said = order = last = null; leave = new Set(); agreed = busy = false; clearTimeout(timer);
    }
    row.classList.toggle('hidden', !m);
    set.due('plan', owner() && failed());
    if (!m) { box.innerHTML = terms.innerHTML = after.innerHTML = ''; return; }
    rowSub.textContent = short(); rowSub.classList.toggle('plan-bad', failed());
    box.innerHTML = !data ? block(err ? name('Cloud plan') + sub(esc(err)) + buttons(btn('again', 'Try again', 'primary')) : sub('Looking…'))
      : data.ours ? block(name('Your cloud plan is on') + sub(`We set it up for you, so there is nothing to pay. It ends on ${day(data.ours)}.`)) + block(name('What it gives you') + GIVES)
      : data.subscriptions.length ? onHtml() : startHtml();
    drawTerms(); drawAfter();
  }

  // ------------------------------------------------------------------ the terms, in the cloud's words, and the yes to them
  function drawTerms() {
    if (!want) { terms.innerHTML = ''; return; }
    const lines = said ? said.words.slice(0, -1) : [], yes = said ? said.words[said.words.length - 1] : '';
    terms.innerHTML = !said ? block(wrong ? bad(wrong) + buttons(btn('reread', 'Try again', 'primary')) : sub('Looking…'))
      : `<div class="set-card"><form class="set-key plan-terms">${lines.map((t, i) => `<p${i ? '' : ' class="first"'}>${esc(t)}</p>`).join('')}
        <label class="plan-yes"><input type="checkbox" data-plan-yes${agreed ? ' checked' : ''}${busy ? ' disabled' : ''}><span>${esc(yes)}</span></label>${bad(wrong)}
        ${buttons(btn('agree', busy ? 'One moment…' : esc(said.button), agreed ? 'primary' : 'primary off'))}${test()}</form></div>`;
  }
  /** Asks the cloud for the words, and shows them. `want` is what it would be a yes to. */
  async function read(w) {
    const mine = want = w;
    said = null; agreed = false; wrong = '';
    drawTerms();
    if (set.page() !== 'terms') set.open('terms');
    try { const o = await ask('plan.offer', { ask: w, zone: zone() }); if (want !== mine) return; said = o; }
    catch (e) { if (want !== mine) return; wrong = why(e); }
    drawTerms();
  }
  /** Something that asks the cloud, one at a time. What goes wrong shows on the page it was asked from. */
  async function run(job) {
    if (busy) return;
    const who = account;
    busy = true; wrong = ''; draw();
    try { await job(); } catch (e) { if (account === who) { wrong = why(e); if (e.type === 'UNAUTHORIZED') look().catch(() => { }); } }
    if (account === who) { busy = false; draw(); }
  }
  const agree = () => run(async () => {
    const who = account;
    let o;
    try { o = await tell('plan.agree', { ask: want, zone: zone(), words: said.words }); }
    catch (e) {
      if (e.type !== 'CONFLICT') throw e;   // a price, a day or a drone detector has changed meanwhile: the new words, and a new yes
      const mine = want; await read(mine); if (!wrong && want === mine) wrong = e.message;
      return;
    }
    if (account === who) wait(o, (last = want).what);
  });

  // ------------------------------------------------------------------ the payment page, and what came of it
  /** Opens the payment company's page over the app. An app version from before it could do that hands it to the browser. */
  function openPay(url) {
    const A = window.Android;
    if (A && A.openPay) return A.openPay(url);
    const a = document.createElement('a'); a.href = url; a.target = '_blank'; a.rel = 'noopener'; a.click();
  }
  function wait(o, what) {
    order = { id: o.order, url: o.url, what, state: o.url ? 'open' : 'working' };
    want = said = null; wrong = '';
    if (set.page() === 'terms') set.back();   // Back from the next page doesn't ask again
    if (only && set.page() === 'plan') set.swap('paid'); else set.open('paid');   // right after pairing, Done leads back to that drone detector
    drawAfter();
    if (o.url) openPay(o.url);
    watch();
  }
  /** Follows the order until the cloud knows how it went. */
  async function watch() {
    clearTimeout(timer);
    const mine = order; if (!mine || mine.state === 'done') return;
    try {
      const { state } = await ask('plan.order', { id: mine.id });
      if (order !== mine) return;
      if (state === 'done') {   // the map and the drone detectors first, or their pages would still offer what was just bought
        await Promise.allSettled([load(true), look(), window.RIDmine.load()]);
        if (order !== mine) return;
      }
      mine.state = state; mine.err = '';
    } catch (e) { if (order !== mine) return; mine.err = why(e); }
    draw();
    if (mine.state === 'open' || mine.state === 'working') timer = setTimeout(() => { if (!document.hidden && set.page() === 'paid') watch(); }, WATCH_MS);
  }
  const DONE = '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="11"/><path d="M7 12.5l3.4 3.4L17 9.2"/></svg>';
  function drawAfter() {
    const o = order; if (!o) { after.innerHTML = ''; return; }
    const page = (icon, title, text, ...b) => { after.innerHTML = `<div class="set-card"><div class="set-key plan-done">${icon}${name(title)}${text.split('<br>').map(t => sub(t)).join('')}${bad(o.err)}${buttons(...b)}${test()}</div></div>`; };
    const card = o.what === 'card';
    if (o.state === 'working') return page('', card ? 'Saving how you pay' : 'Turning on your cloud plan', 'This takes a few seconds.');
    if (o.state === 'open') return page('', 'Finish on the payment page', card ? 'Nothing changes until you finish there.' : 'Nothing starts and nothing is charged until you finish there.', btn('page', 'Open the payment page', 'primary'), btn('leave', 'Not now'));
    if (o.state === 'declined') return page('', 'That didn’t go through', card ? 'Nothing has changed. Try another card.' : 'Your cloud plan isn’t on, and nothing was charged. Try another card.', btn(card ? 'method' : 'retry', 'Try again', 'primary'), btn('leave', 'Not now'));
    if (o.state === 'nothing') return page('', card ? 'Nothing has changed' : 'Your cloud plan isn’t on', card ? 'The payment page was closed before the end.' : 'The payment page was closed before the end. Nothing was charged.', btn(card ? 'method' : 'retry', 'Try again', 'primary'), btn('leave', 'Not now'));
    const subs = data ? data.subscriptions : [];
    if (card) return page(DONE, failed() ? 'How you pay is saved' : 'How you pay is changed', failed() ? 'We are trying the payment again now.' : `${data && data.method ? `From now on we charge ${esc(data.method)}.` : 'We use it from now on.'}`, btn('done', 'Done', 'primary'));
    const said = subs.length > 1 ? subs.map(s => `${list(s.detectors.map(nameOf))}: ${status(s)}`) : subs.map(status);
    page(DONE, o.what === 'start' ? 'Your cloud plan is on' : o.what === 'resume' ? 'Your cloud plan stays on' : 'Your cloud plan is changed', `${said.map(esc).join('<br>')}${o.what === 'start' ? ['', ...window.RIDmine.goingOnline().map(esc), 'We emailed you these terms.'].join('<br>') : ''}`, btn('done', 'Done', 'primary'));
  }

  // ------------------------------------------------------------------ what it does
  /** Asks the cloud how the plan stands. Not again within ten minutes, unless `now`. */
  function load(now = false) {
    if (!me()) return Promise.resolve();
    if (trying) return now ? trying.then(() => load(true)) : trying;
    if (!now && Date.now() - at < RECENT_MS) return Promise.resolve();
    const who = account;
    return trying = (async () => {
      try { const d = await ask('plan.look'); if (account === who) { data = d; at = Date.now(); err = ''; } }
      catch (e) { if (account === who) err = why(e); }
      trying = null;
      if (account === who) { draw(); window.RIDmine.changed(); }
    })();
  }
  /** Opens the plan page. `serials`: to start it for these alone, as right after pairing one. */
  function open(serials) {
    only = Array.isArray(serials) ? serials : null; leave = new Set(); wrong = ''; pick = 'month';
    if (only && data && !these().length) data = null;   // in the account a moment ago: the cloud says whether it still has its free days
    draw(); set.open('plan'); load(true); window.RIDmine.load().then(draw);
  }
  const start = serials => read({ what: 'start', every: pick, serials });
  const does = {
    again: () => { err = ''; draw(); load(true); },
    add: () => set.open('mine'),
    start: () => start(these().map(w => w.serial)),
    one: b => start([b.dataset.serial]),
    retry: () => { order = null; set.back(); read(last); },
    other: () => { const s = data.subscriptions.find(x => !x.turnedOff && x.state !== 'starting'); read({ what: 'change', every: (s.nextEvery || s.every) === 'year' ? 'month' : 'year' }); },
    keep: () => read({ what: 'resume' }),
    reread: () => read(want), agree,
    method: () => run(async () => { const who = account, o = await tell('plan.method', { zone: zone() }); if (account === who) wait(o, 'card'); }),
    page: () => { if (order && order.url) openPay(order.url); },
    leave: () => { order = null; set.back(); load(true); }, done: () => { order = null; set.back(); },
    off() {
      const on = data.subscriptions.filter(s => !s.turnedOff), days = new Set(on.map(s => day(s.to)));
      const q = on.every(s => s.state === 'failed') ? `Turn off your cloud plan? It stops now, and nothing more is charged. ${STOPS[0].toUpperCase() + STOPS.slice(1)}`
        : `Turn off your cloud plan? It keeps working until ${days.size === 1 ? [...days][0] : 'the end of what is free or paid for'}, and nothing ${on.every(s => s.state === 'free') ? 'is' : 'more is'} charged. After that ${STOPS}`;
      if (confirm(q)) run(async () => { await tell('plan.turnOff'); await load(true); look().catch(() => { }); });
    },
  };
  for (const e of [box, terms, after]) {
    e.addEventListener('click', ev => { const b = ev.target.closest('[data-plan]'); if (!b || b.disabled) return; set.haptic(); does[b.dataset.plan](b); });
    e.addEventListener('submit', ev => ev.preventDefault());
    e.addEventListener('change', ev => {
      const t = ev.target;
      if (t.dataset.planYes != null) agreed = t.checked;
      else if (t.dataset.planFor) leave[t.checked ? 'delete' : 'add'](t.dataset.planFor);
      else if (t.name === 'every') pick = t.value;
      wrong = ''; draw();
    });
  }
  row.addEventListener('click', () => open());
  /** Back from the payment page, however that was: its own "Back to the app", its close button, or another app. */
  const back = () => { if (order && order.state !== 'done') watch(); else if (set.page() === 'plan') load(true); };
  window.RIDpaid = back;
  document.addEventListener('visibilitychange', () => { if (!document.hidden) back(); });

  return {
    changed() { draw(); load(); }, open,
    /** Whether this person can start one now, for the pages of a drone detector without. */
    canStart: () => owner() && !(data && (!data.prices || data.ours || failed())),
    /** What the card right after pairing says about it: the free days it still has, and the prices. */
    offer(serial) {
      const w = data && data.without.find(x => x.serial === serial);
      if (data && !w && asked !== serial) { asked = serial; load(true); }   // it came into the account since
      return w && data.prices ? { days: w.free ? data.freeDays : 0, month: money(data.prices.month), year: money(data.prices.year) } : null;
    },
    /** What taking this drone detector out of the account does to the plan, or ''. */
    leaving(serial) {
      const s = data && data.subscriptions.find(x => x.detectors.includes(serial)); if (!s) return '';
      return data.subscriptions.reduce((n, x) => n + x.detectors.length, 0) > 1 ? ' Its cloud plan stops, and it is no longer charged for.' : ' Your cloud plan turns off, and nothing more is charged.';
    },
  };
};
