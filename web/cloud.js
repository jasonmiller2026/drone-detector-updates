/* Drone Detector - the account: sign in with an emailed code, and show the drones your drone detectors hear from anywhere.
   Without a cloud to talk to (the public web page, or a plain file server) the app is exactly as without this file.
   It wraps RID.onState() (app.js) and adds the cloud's drones to each picture. The cloud itself is in cloud/. */
'use strict';
(async function () {
  // From the `cdk deploy` outputs (cloud/README.md): { api: ApiUrl, signIn: 'https://cognito-idp.<SignInRegion>.amazonaws.com/', clientId: SignInClientId, updates: 'https://' + UpdateHost }
  const CLOUD = { api: 'https://xbmh1copw8.execute-api.us-east-2.amazonaws.com', signIn: 'https://cognito-idp.us-east-2.amazonaws.com/', clientId: '5hvitafbbqm6ko5j7mufamb4fm', updates: 'https://d3y5s4pnitbzi.cloudfront.net' };
  const host = location.hostname;
  const cfg = ['localhost', '127.0.0.1'].includes(host)   // a computer, never a phone: only cloud/local/server.ts, so tests never reach the live cloud
    ? await fetch('/cloud.json').then(r => r.ok ? r.json() : null).catch(() => null)
    : host.endsWith('.github.io') ? null : CLOUD;         // the public web page replays made-up drones and has no account
  if (!cfg) return;
  RIDmine.updatesFrom(cfg.updates);   // needs no account

  const POLL_S = 4, KEEP_S = 1800, ROUTINE_MS = 10000, OFFLINE_MS = 30000, HEARD_MS = 15000, PLACED_MS = 45000, REST_MS = 30000;
  const A = window.Android || null;
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const store = {
    get() { try { return JSON.parse(localStorage.getItem('rid.account')); } catch (e) { return null; } },
    set(v) { try { if (v) localStorage.setItem('rid.account', JSON.stringify(v)); else localStorage.removeItem('rid.account'); } catch (e) { } },
  };
  let acct = store.get();      // { email, id, refresh, until, role }
  const ui = { step: 'email', email: '', busy: false, err: '', ok: '', session: '', how: '' };
  let plan = null, drones = new Map(), since = 0, seq = 0, liveMissed = 0;   // liveMissed: since when the cloud hasn't answered with its drones
  let me = null, due = true;   // what the cloud last said about the person: their account, their role in it, who has added them to another

  // ------------------------------------------------------------------ sign-in (Amazon Cognito, no password)
  class Refused extends Error { constructor(type, message) { super(message); this.type = type; } }
  async function cognito(action, body) {
    const r = await fetch(cfg.signIn, {
      method: 'POST', signal: AbortSignal.timeout(ROUTINE_MS), body: JSON.stringify({ ClientId: cfg.clientId, ...body }),
      headers: { 'content-type': 'application/x-amz-json-1.1', 'x-amz-target': 'AWSCognitoIdentityProviderService.' + action },
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Refused(String(j.__type || '').split('#').pop(), j.message || 'HTTP ' + r.status);
    return j;
  }
  const codeByEmail = email => cognito('InitiateAuth', { AuthFlow: 'USER_AUTH', AuthParameters: { USERNAME: email, PREFERRED_CHALLENGE: 'EMAIL_OTP' } });

  /** One button for new and known people: a new address gets an account, a known one a code. */
  async function sendCode(email) {
    // Browsers and Cognito both take "name@gmail": the code could never arrive, and a dead account would stay behind.
    if (!/^[^@\s]+@[^@\s.]+(\.[^@\s.]+)+$/.test(email)) throw new Refused('InvalidParameterException', '');
    try {
      const r = await cognito('SignUp', { Username: email, UserAttributes: [{ Name: 'email', Value: email }] });
      return { how: 'new', session: r.Session };
    } catch (e) { if (e.type !== 'UsernameExistsException') throw e; }
    try {
      const r = await codeByEmail(email);
      if (r.ChallengeName !== 'EMAIL_OTP') throw new Refused(r.ChallengeName, 'no emailed code offered');
      return { how: 'known', session: r.Session };
    } catch (e) {   // they asked for a first code before and never typed it
      if (e.type !== 'UserNotConfirmedException') throw e;
      await cognito('ResendConfirmationCode', { Username: email });
      return { how: 'new' };
    }
  }
  async function useCode(code) {
    const email = ui.email;
    let r;
    if (ui.how === 'new') {
      const c = await cognito('ConfirmSignUp', { Username: email, ConfirmationCode: code, ...(ui.session ? { Session: ui.session } : {}) });
      r = c.Session ? await cognito('InitiateAuth', { AuthFlow: 'USER_AUTH', AuthParameters: { USERNAME: email }, Session: c.Session }) : await codeByEmail(email);
    } else r = await cognito('RespondToAuthChallenge', { ChallengeName: 'EMAIL_OTP', Session: ui.session, ChallengeResponses: { USERNAME: email, EMAIL_OTP_CODE: code } });
    if (!r.AuthenticationResult) { ui.how = 'known'; ui.session = r.Session || ''; throw new Refused('AnotherCode', ''); }
    keep(email, r.AuthenticationResult);
  }
  function keep(email, t) {
    acct = { email, id: t.IdToken, refresh: t.RefreshToken || acct.refresh, until: Date.now() + t.ExpiresIn * 1000, role: acct ? acct.role : undefined };
    store.set(acct);
  }
  /** Nothing of an account stays behind: signed out, or no longer in it. */
  function clear() {
    RIDmine.forget(); people.forget(); RIDnames.forget(); RIDowners.forget(); RIDareas.forget(); RIDalerts.forget(); if (window.RIDpast) RIDpast.forget();   // property lines are public records, so those stay
    for (const s of RIDlive.list()) RIDlive.set(s, true);   // there is no list any more to switch one back on in
    me = null; plan = null; drones = new Map(); since = 0; liveMissed = 0; seq++; plans.changed();
  }
  function forget() {
    clear(); phone.off();
    acct = null; due = true; store.set(null); Object.assign(ui, { step: 'email', err: '', ok: '', session: '' }); leaving.forget();
    RIDland.changed();
  }
  async function signOut() {
    const refresh = acct.refresh;
    phone.leave(); forget(); render();
    cognito('RevokeToken', { Token: refresh }).catch(() => { });   // with no signal it simply runs out on its own
  }
  let renewing = null;
  async function token() {
    if (Date.now() < acct.until - 300000) return acct.id;
    renewing = renewing || cognito('InitiateAuth', { AuthFlow: 'REFRESH_TOKEN_AUTH', AuthParameters: { REFRESH_TOKEN: acct.refresh } })
      .then(r => { if (acct) keep(acct.email, r.AuthenticationResult); })
      .catch(e => { if (['NotAuthorizedException', 'UserNotFoundException'].includes(e.type) && acct) { forget(); ui.err = 'Please sign in again.'; render(); } throw e; })
      .finally(() => { renewing = null; });
    await renewing;
    return acct.id;
  }

  // ------------------------------------------------------------------ the app API (tRPC over plain HTTP)
  let missed = 0;   // since when the cloud hasn't answered
  const late = t => !!t && Date.now() - t > OFFLINE_MS, offline = () => late(missed) || late(liveMissed);
  async function ask(path, input) {
    try {
      const r = await answer(await fetch(`${cfg.api}/trpc/${path}${input ? '?input=' + encodeURIComponent(JSON.stringify(input)) : ''}`,
        { headers: { authorization: await token() }, signal: AbortSignal.timeout(ROUTINE_MS), cache: 'no-store' }));
      missed = 0;
      return r;
    } catch (e) { if (!e.type || /^HTTP|^INTERNAL/.test(e.type)) missed = missed || Date.now(); throw e; }
  }
  const tell = async (path, input) => answer(await fetch(`${cfg.api}/trpc/${path}`,   // anything that changes something
    { method: 'POST', headers: { authorization: await token(), 'content-type': 'application/json' }, body: JSON.stringify(input), signal: AbortSignal.timeout(2 * ROUTINE_MS) }));
  async function answer(r) {
    const j = await r.json().catch(() => ({}));
    if (j.error || !j.result) throw new Refused(j.error && j.error.data ? j.error.data.code : 'HTTP' + r.status, j.error ? j.error.message : 'HTTP ' + r.status);
    return j.result.data;
  }

  // ------------------------------------------------------------------ alerts to this phone, also with the app closed (alert-18)
  /** The cloud is told where this phone can be reached: at every start, once a day, and when the address or a switched-off
      drone detector changes. An older phone app, and a computer, have no address. An iPhone has a second one, for the drone icon
      (alert-15), and is told where the cloud is, for what it says about that icon with these screens closed. */
  const phone = (function () {
    let on = false, going = false, sent = { what: '', at: 0, wait: 0 };
    const NEWS = 'rid.newsOff', news = () => { try { return !localStorage.getItem(NEWS); } catch (e) { return true; } };   // alert-25: on, until it is switched off here
    const ios = !!A && A.platform === 'ios';
    const call = (f, ...a) => { try { return A && A[f] ? A[f](...a) : ''; } catch (e) { return ''; } };
    return {
      tell() {
        if (!on) { on = true; call('pushOn', ...(ios ? [cfg.api] : [])); }
        const address = call('pushAddress'), icon = call('iconStart');
        if (!address) return;
        const it = { kind: ios ? 'iphone' : 'android', address, ...(icon && { icon }), detectorNews: news(), alerts: RIDalerts.choice(), off: RIDlive.list().filter(s => /^[A-Z0-9-]{4,14}$/i.test(s)) }, what = JSON.stringify(it);
        if (going || what === sent.what && Date.now() - sent.at < sent.wait) return;   // one at a time: of two on their way, the older could arrive last and stay
        const now = sent = { what, at: Date.now(), wait: 600000 };   // no answer: again in 10 minutes
        let used = [];   // how the app did here on its last days: sent along, never a reason to send
        try { used = JSON.parse(call('usage') || '[]'); } catch (e) { }
        going = true;
        tell('phones.set', { ...it, used }).then(() => { now.wait = 86400000; }).catch(() => { }).then(() => { going = false; if (on) this.tell(); });   // what was changed meanwhile
      },
      news,
      setNews(yes) { try { if (yes) localStorage.removeItem(NEWS); else localStorage.setItem(NEWS, '1'); } catch (e) { } if (acct) this.tell(); },
      /** Signing out. With no signal the phone gives up its address on its own, and the cloud learns of that at the next alert. */
      leave() { const address = call('pushAddress'); if (address) tell('phones.remove', { address }).catch(() => { }); },
      off() { on = false; sent = { what: '', at: 0, wait: 0 }; call('pushOff'); },
    };
  })();

  // ------------------------------------------------------------------ drones
  /** Sea level from GPS height, as app.js does it: the phone's own geoid model, else the fixed correction. */
  function geoid(lat, lon) {
    let n = NaN;
    try { if (A && A.geoid) n = Number(A.geoid(lat, lon)); } catch (e) { }
    return isFinite(n) ? n : -33.5;
  }
  function take(live) {
    const behind = Date.now() - live.now;   // the phone's clock against the cloud's
    const t = ms => (ms + behind) / 1000;
    const next = new Map();
    for (const d of live.drones) {
      const was = drones.get(d.flightId), n = d.lat == null ? 0 : geoid(d.lat, d.lon);
      // One that says where it is comes about every second. Without a place, or after it stopped sending one, a drone detector passes it on once a minute.
      const placed = d.positionAt === undefined ? d.lat != null : d.positionAt != null && d.lastHeardAt - d.positionAt < PLACED_MS;
      if (d.farthest) RIDplace.heard(d.by.serial, d.farthest, d.farthest.m, d.lastHeardAt);
      if (live.now - d.lastHeardAt < HEARD_MS) RIDplace.heard(d.by.serial, d);   // one it already heard on the way here
      next.set(d.flightId, {
        by: d.by.name, from: d.by.serial, closest: d.closestM, points: was ? was.points : new Map(), n,
        d: {
          id: d.droneId || d.mac, serial: d.droneId || undefined, mac: d.mac || undefined, uaType: d.uaType,
          firstSeen: t(d.firstHeardAt), lastSeen: t(d.lastHeardAt), count: d.records, rssi: d.rssi, demo: false, liveS: placed ? 30 : 90,
          posAt: d.positionAt == null ? undefined : t(d.positionAt),
          lat: d.lat, lon: d.lon, height: d.height, altGeo: d.altGeo, altMsl: d.altGeo == null ? null : d.altGeo - n,
          speed: d.speed, vspeed: d.vspeed, heading: d.dir, lastHeading: d.dir == null && was ? was.d.lastHeading : d.dir,
          pilotLat: d.pilotLat, pilotLon: d.pilotLon,
        },
      });
    }
    for (const p of live.points) {
      const f = next.get(p.id);
      if (f) f.points.set(p.at, [t(p.at), p.lat, p.lon, p.height, p.altGeo == null ? null : p.altGeo - f.n]);
    }
    const old = live.now - KEEP_S * 1000;
    for (const f of next.values()) for (const at of f.points.keys()) if (at < old) f.points.delete(at);
    drones = next; since = live.now;
  }

  /**
   * The same drone from a second place: the newer state, and the two tracks end to end. Newer by when its position was heard
   * (posAt): a drone detector repeats a drone it lost for up to 10 s, and that old place would make the drone jump back and turn.
   */
  function join(a, b) {
    const heard = d => d.posAt != null ? d.posAt : d.lastSeen;
    const [now, old] = heard(a) >= heard(b) ? [a, b] : [b, a];
    const from = now.track.length ? now.track[0][0] : Infinity, to = now.track.length ? now.track[now.track.length - 1][0] : -Infinity;
    const d = { ...old };
    for (const [k, v] of Object.entries(now)) if (v != null || d[k] === undefined) d[k] = v;
    d.firstSeen = Math.min(a.firstSeen, b.firstSeen); d.lastSeen = Math.max(a.lastSeen, b.lastSeen); d.count = Math.max(a.count, b.count);
    if (now.liveS == null) delete d.liveS; else if (old.liveS > now.liveS) d.liveS = old.liveS;   // two drone detectors: live while either would say so
    d.track = [...old.track.filter(p => p[0] < from), ...now.track, ...old.track.filter(p => p[0] > to)];
    d.src = { ...(old.src || {}), ...(now.src || {}) };
    return d;
  }
  function add(st) {
    const all = new Map(st.drones.map(d => [d.id, d])), idOfMac = new Map(st.drones.filter(d => d.mac).map(d => [d.mac.toUpperCase(), d.id]));
    // One drone detector may know a drone by its serial number and another only by its radio address.
    const serialOfMac = new Map([...drones.values()].filter(f => f.d.serial && f.d.mac && !RIDlive.off(f.from)).map(f => [f.d.mac.toUpperCase(), f.d.id]));
    for (const f of drones.values()) {
      if (RIDlive.off(f.from)) continue;   // its live view is off (manage-11)
      const mac = (f.d.mac || '').toUpperCase(), id = all.has(f.d.id) ? f.d.id : idOfMac.get(mac) || (!f.d.serial && serialOfMac.get(mac)) || f.d.id;
      const d = {
        ...f.d, id, lastSeen: Math.min(f.d.lastSeen, st.t), track: [...f.points.values()].sort((a, b) => a[0] - b[0]),
        src: { [`Heard by ${f.by}${f.closest == null ? '' : `, closest ${RIDplace.say(f.closest)}`}`]: { n: f.d.count, last: Math.min(f.d.lastSeen, st.t), rssi: f.d.rssi } },
      };
      all.set(id, all.has(id) ? join(all.get(id), d) : d);
    }
    return { ...st, drones: [...all.values()] };
  }
  /** Asks who is signed in and what they may do. An owner can change that at any time, so it is asked again every minute. */
  async function look() {
    const mine = seq, now = await ask('me');
    if (mine !== seq || !acct) return;
    if (me && me.account !== now.account) clear();   // they joined another account, or were taken out of this one
    me = now; plan = now.plan ? 'yes' : 'no'; due = false;
    if (acct.role !== now.role) { acct.role = now.role; store.set(acct); }
    for (const kept of [RIDnames, RIDareas]) kept.sync({ ask, tell }, me, canChange());
    RIDowners.sync(ask);
    people.changed(); plans.changed(); RIDmine.changed(); RIDland.changed(now.parcelNames); render();
  }
  /** One map square of property lines (parcels.js). */
  async function square(x, y) {
    const r = await fetch(`${cfg.api}/parcels/${x}/${y}`, { headers: { authorization: await token() }, signal: AbortSignal.timeout(30000), cache: 'no-store' });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.parcels) throw new Refused(j.full ? 'FULL' : 'HTTP' + r.status, j.message || 'HTTP ' + r.status);
    return j;
  }
  RIDland.cloud({ square, signedIn: () => !!acct });
  RIDreports.cloud({ api: cfg.api, email: () => acct && acct.email });   // "Report a problem" (reports.js)
  const canChange = () => !acct || acct.role !== 'viewer';
  const people = RIDpeople({ ask, tell, me: () => me, look, esc });   // who is in the account (people.js)
  const plans = RIDplan({ ask, tell, me: () => me, look, esc });   // the cloud plan: start it, pay, turn it off (plan.js)
  const leaving = RIDdeleteAccount({ ask, tell, email: () => acct && acct.email, esc,   // "Delete my account" (delete-account.js)
    gone() { const refresh = acct.refresh; forget(); Object.assign(ui, { email: '', ok: 'Your account is deleted.' }); render(); cognito('RevokeToken', { Token: refresh }).catch(() => { }); } });
  RIDmine.cloud({ ask, tell, signedIn: () => !!acct, hasPlan: () => plan !== 'no', keepsPlaces: () => !!me && me.positionAuto === true, offline, canChange, look, choosePlan: () => me && plans.canStart() ? plans.open : null, planOffer: plans.offer, planLeaving: plans.leaving,   // "My drone detectors" (detectors.js)
    signIn(then) { document.querySelector('#settings [data-go="account"]').click(); after = then; } });

  const show = RID.onState;
  RID.onState = st => show(st && st.drones && drones.size ? add(st) : st);

  let polling = false, fails = 0, restUntil = 0;
  /** `at once`: someone is waiting for it, so a rest doesn't count. */
  async function poll(atOnce) {
    if (atOnce === true) restUntil = 0;
    if (!acct || document.hidden || polling || Date.now() < restUntil) return;
    polling = true;
    const mine = seq;
    try {
      if (due) await look();
      if (acct && me) { phone.tell(); RIDalerts.sync(() => ask('drones.heard')); }
      if (plan === 'yes') {
        let live;
        try { live = await ask('drones.live', since ? { since } : undefined); liveMissed = 0; } catch (e) { if (!/^(UNAUTHORIZED|FORBIDDEN)$/.test(e.type)) liveMissed = liveMissed || Date.now(); throw e; }
        if (mine === seq) take(live);
        if (live.restMs > 0) restUntil = Date.now() + Math.min(live.restMs, REST_MS);   // the cloud asks its apps for more room
      } else liveMissed = 0;
      fails = 0;
    } catch (e) {
      // Too much for the cloud: each try waits longer than the one before, and not all phones for the same time.
      if (/^HTTP(429|5)|^INTERNAL|^TOO_MANY/.test(e.type)) restUntil = Date.now() + Math.min(REST_MS, POLL_S * 1000 * 2 ** ++fails) * (0.75 + Math.random() / 2);
      if (e.type === 'UNAUTHORIZED' && mine === seq && !leaving.busy()) { forget(); ui.err = 'This account was deleted.'; render(); }   // on another phone
      if (e.type === 'FORBIDDEN' && mine === seq) { plan = 'no'; due = true; drones = new Map(); since = 0; render(); }
      // Anything else is no signal: what is on the map ages there, and the next try picks up where this one left off.
    } finally { polling = false; }
  }
  setInterval(poll, POLL_S * 1000);
  setInterval(() => { due = true; }, 60000);   // a plan that has started, another role, someone who has added them
  document.addEventListener('visibilitychange', () => { if (!document.hidden) missed = liveMissed = 0; poll(true); });   // back in the app: a fresh try before it says there is no signal

  // ------------------------------------------------------------------ Settings › Account
  const card = document.createElement('div');
  card.className = 'set-card'; card.id = 'account';
  document.querySelector('#settings [data-page="account"]').append(card, people.card, leaving.card);
  const accountCard = document.getElementById('grp-account');   // first in the menu
  accountCard.classList.remove('hidden');
  let after = null;   // signing in from a drone detector's page goes back to it
  accountCard.addEventListener('click', () => { after = null; leaving.forget(); if (acct) { due = true; poll(true); people.load(); } });
  const WORDS = {
    CodeMismatchException: 'That code isn’t right. Check the email and try again.',
    NotAuthorizedException: 'That code isn’t right. Check the email and try again.',
    ExpiredCodeException: 'That code has run out. Ask for a new one.',
    InvalidParameterException: 'That doesn’t look like an email address.',
    LimitExceededException: 'Too many tries. Wait a while and try again.', TooManyRequestsException: 'Too many tries. Wait a while and try again.',
    TooManyFailedAttemptsException: 'Too many tries. Wait a while and try again.', AnotherCode: 'We emailed you one more code. Type that one.',
  };
  const words = e => WORDS[e.type] || (e instanceof Refused ? 'Sign-in isn’t working right now. Try again later.' : 'No connection. Signing in needs data.');

  /** One switch for all the drone detectors in the account (manage-15), for who may change them. */
  const whereHtml = err => plan !== 'yes' || !me || typeof me.positionAuto !== 'boolean' || !canChange() ? '' : `<label class="set"><div><div class="set-name">Location updates</div><div class="set-sub">Your drone detectors send where they are by themselves, also with no app open. Only the newest place is kept. Off: only while someone in the account has the app open.</div>${err}</div><input type="checkbox" data-acct-where${me.positionAuto ? ' checked' : ''}${ui.busy ? ' disabled' : ''}><span class="sw"></span></label>`;

  /** The letters on the round button: "pat.miller@…" is PM, "pat@…" is P. */
  function initials(email) {
    const parts = email.split('@')[0].split('+')[0].split(/[^\p{L}]+/u).filter(Boolean);
    return ((parts[0] || email)[0] + (parts[1] || '').slice(0, 1)).toUpperCase();
  }

  const newsOn = document.getElementById('news-on');
  RIDalerts.onChange(() => { if (acct) phone.tell(); });
  newsOn.addEventListener('change', () => { phone.setNews(newsOn.checked); RIDset.haptic(); });
  function render() {
    document.getElementById('row-news').classList.toggle('hidden', !acct || !A); newsOn.checked = phone.news();
    const off = ui.busy ? ' disabled' : '', err = ui.err ? `<div class="set-sub" role="alert" style="margin-top:8px;color:var(--bad,#ef4444)">${esc(ui.err)}</div>` : ui.ok ? `<div class="hh-ok" role="status">${esc(ui.ok)}</div>` : '';
    const invited = !!(acct && me && (me.invites || []).length);
    for (const f of document.querySelectorAll('[data-face]')) { if (f.dataset.plain == null) f.dataset.plain = f.innerHTML; if (acct) f.textContent = initials(acct.email); else f.innerHTML = f.dataset.plain; f.classList.toggle('on', !!acct); }
    RIDset.due('invite', invited);
    document.getElementById('acct-name').textContent = acct ? acct.email : 'Sign in';
    document.getElementById('acct-sub').textContent = acct ? (invited ? 'You have been added to an account' : 'Signed in') : 'See your drone detectors anywhere';
    if (acct) {
      card.innerHTML = `<div class="set-key"><div class="set-name">${esc(acct.email)}</div><div class="set-sub">${
        plan === 'no' ? 'Signed in' : 'The map also shows what your drone detectors hear, wherever they are.'
      }</div><div class="set-buttons"><button class="btn" data-acct="out">Sign out</button></div></div>${whereHtml(err)}`;
    } else if (ui.step === 'email') {
      card.innerHTML = `<form class="set-key"><div class="set-name">Sign in</div><div class="set-sub">See what your drone detectors hear from anywhere. We email you a code, so there is no password. If you don’t have an account yet, this makes one.</div>
        <input name="email" type="email" inputmode="email" autocomplete="email" autocapitalize="off" spellcheck="false" placeholder="Email address" aria-label="Email address" value="${esc(ui.email)}" required>${err}
        <div class="set-buttons"><button class="btn primary"${off}>${ui.busy ? 'Sending…' : 'Email me a code'}</button></div></form>`;
    } else {
      card.innerHTML = `<form class="set-key"><div class="set-name">Type the code</div><div class="set-sub">We emailed it to ${esc(ui.email)}.</div>
        <input name="code" inputmode="numeric" autocomplete="one-time-code" placeholder="Code" aria-label="Code" maxlength="12" required>${err}
        <div class="set-buttons"><button class="btn primary"${off}>${ui.busy ? 'Signing in…' : 'Sign in'}</button><button class="btn" type="button" data-acct="back"${off}>Send a new code</button></div></form>`;
    }
  }
  async function run(step) {
    if (ui.busy) return;
    ui.busy = true; ui.err = ui.ok = ''; render();
    try { await step(); } catch (e) { ui.err = words(e); } finally { ui.busy = false; render(); }
    const box = card.querySelector('input'); if (box) { const v = box.value; box.value = ''; box.value = v; box.focus(); }   // the cursor goes to the end, to correct what is there
  }
  card.addEventListener('submit', e => {
    e.preventDefault();
    const f = new FormData(e.target);
    if (ui.step === 'email') {
      ui.email = String(f.get('email')).trim().toLowerCase();
      run(async () => { Object.assign(ui, await sendCode(ui.email)); ui.step = 'code'; });
    } else {
      const code = String(f.get('code')).replace(/\D/g, '');
      run(async () => { await useCode(code); ui.step = 'email'; plan = null; due = true; leaving.forget();
        if (!after) return poll(true);
        const then = after; after = null; await look().catch(() => { });
        if (!me || !(me.invites || []).length) then();   // someone has added them: that question comes first, on this page
      });
    }
  });
  card.addEventListener('change', async e => {
    if (!e.target.closest('[data-acct-where]') || !me || ui.busy) return;
    const mine = seq, on = e.target.checked;
    ui.busy = true; ui.err = ''; me.positionAuto = on; render();
    try { await tell('account.positionAuto', { on }); if (mine === seq && me) me.positionAuto = on; }
    catch (x) {
      if (mine === seq && me) { me.positionAuto = !on; due = true; ui.err = !x.type ? 'No connection. This needs data.' : x.type === 'UNAUTHORIZED' ? 'Only an owner or admin of this account can do that.' : 'That didn’t work just now. Try again later.'; }
    } finally { ui.busy = false; render(); }
  });
  card.addEventListener('click', e => {
    const b = e.target.closest('[data-acct]');
    if (!b) return;
    if (b.dataset.acct === 'out') signOut();
    else { ui.step = 'email'; ui.err = ''; render(); }
  });
  render(); poll();
})();
