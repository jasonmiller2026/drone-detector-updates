/* Drone Detector Pro - "My drone detectors" in the menu: the ones paired with this phone and the ones in the signed-in account, in one
   list, with a page for each (spec manage-my-handhelds.md, use-the-handheld-receiver.md, join-a-wi-fi-network.md).
   app.js gives it the Settings panel (window.RIDset) and calls tick(); cloud.js gives it the account (RIDmine.cloud). */
'use strict';
/** The drone detectors whose live view is switched off on this phone, by serial number (manage-11). cloud.js leaves out what
 *  they send to the cloud; the phone app leaves out what the paired one sends over Bluetooth, but still saves it. */
window.RIDlive = (function () {
  const KEY = 'rid.liveOff', A = window.Android;
  let off = new Set();
  try { off = new Set(JSON.parse(localStorage.getItem(KEY)) || []); } catch (e) { }
  const tell = () => { try { if (A && A.setLiveOff) A.setLiveOff(JSON.stringify([...off])); } catch (e) { console.error('setLiveOff: ' + e.message); } };   // app 0.2.25 fails here, and Account must still show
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
/** The drone detectors whose location shows on this phone's map (manage-13: all but the ones switched off here), by serial number, each with its name and the last place
 *  it gave: { name, lat, lon, at, acc }. Kept on the phone, so the map opens on them at once, also with no signal. `spot`: where it has been standing, and since when.
 *  `phone`: that is where a phone next to it was, for want of GPS (manage-17), and `acc` how far from there it can be.
 *  How far away it heard a drone from there (manage-14): `cloud`, what the cloud counts, and `heard`: [metres, when], what this phone saw. Both go when it moves. */
window.RIDplace = (function () {
  const KEY = 'rid.places', OFF = 'rid.placesOff', SPOT_M = 300, STILL_MS = 45000, FRESH_MS = 12000, SAVE_MS = 10000, GONE_MS = 60000, RANGE_MS = 30 * 86400000, rad = Math.PI / 180;
  const metres = (a, b) => 12742017.6 * Math.asin(Math.min(1, Math.sqrt(Math.sin((b.lat - a.lat) * rad / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin((b.lon - a.lon) * rad / 2) ** 2)));
  const GOOD_M = 50, GOING_M = 100, good = (acc, most = GOOD_M) => acc > 0 && acc <= most;   // the GPS says it is this near or nearer
  let all = {}, off = [], savedAt = 0, unsaved = false;
  try { all = JSON.parse(localStorage.getItem(KEY)) || {}; off = JSON.parse(localStorage.getItem(OFF)) || []; } catch (e) { }
  for (const a of Object.values(all)) delete a.own;   // what app 0.2.40 and older kept: a drone that didn't know where it was could be in it
  const save = () => { savedAt = Date.now(); unsaved = false; try { if (Object.keys(all).length) localStorage.setItem(KEY, JSON.stringify(all)); else localStorage.removeItem(KEY); } catch (e) { } };
  /** Whether a drone's position counts for how far away it was heard. On the ground a drone may not know yet where it is, and says it is miles away,
   *  somewhere else in every message. So it counts only for a drone in the air, and only where it can have flown to since its message before: up to
   *  100 m/s, and 100 m for what GPS is off, within two minutes. The cloud does the same (`counts`, cloud/src/flights.ts). */
  const said = new Map();
  function sure(serial, d) {
    const key = serial + ' ' + (d.droneId || d.serial || d.mac || d.id), at = d.lastHeardAt || d.lastSeen * 1000, was = said.get(key);
    if (was && was.at === at) return was.sure;
    const ms = was ? Math.abs(at - was.at) : NaN, inTheAir = d.height == null && d.speed == null ? true : !!(d.height || d.speed);
    const yes = inTheAir && ms <= 120000 && metres(was, d) <= 100 + ms / 10;
    said.set(key, { lat: d.lat, lon: d.lon, at, sure: yes });
    return yes;
  }
  const keepOff = () => { try { if (off.length) localStorage.setItem(OFF, JSON.stringify(off)); else localStorage.removeItem(OFF); } catch (e) { } };
  return {
    metres, good, sure: (acc, going) => good(acc, going ? GOING_M : GOOD_M), on: serial => serial in all, list: () => Object.keys(all), get: serial => all[serial] || {},
    set(serial, on, name) { this.drop(serial); if (on) { all[serial] = { name }; save(); } else { off.push(serial); keepOff(); } },
    /** One this phone knows of: on the map, unless it was switched off here. */
    add(serial, name) { if (serial in all || off.includes(serial)) return; all[serial] = { name }; save(); },
    /** Gone from this phone and the account: added again later, it starts on the map again. */
    drop(serial) { if (serial in all) { delete all[serial]; save(); } if (off.includes(serial)) { off = off.filter(s => s !== serial); keepOff(); } },
    known: () => [...Object.keys(all), ...off],
    /** The newest answer counts, whichever way it came, but a rough one never takes the place of a good one (manage-16). `p.moving`: on the move, as the cloud says.
     *  `p.going`: likewise, over Bluetooth. Then a poorer one will do. `p.byPhone`: where a phone next to it is. That counts once its GPS has had
     *  no good place for a minute, and only until it has one again (manage-17). */
    put(serial, p) {
      const a = all[serial]; if (!a || !Number.isFinite(p.lat) || !Number.isFinite(p.lon)) return;
      const sure = !p.byPhone && this.sure(p.acc, p.moving || p.going), was = !a.phone && (a.acc === undefined || good(a.acc, GOING_M));
      if (!(p.at > (a.at || 0) + (p.byPhone && was ? GONE_MS : sure && a.phone ? -GONE_MS : 0)) || (a.phone && !p.byPhone && !sure)) return;
      if (a.at && !p.byPhone && !sure && (a.acc === undefined || good(a.acc) || !((p.acc || Infinity) <= (a.acc || Infinity)))) return;
      const s = a.spot || a;
      if (!s.at || p.moving || metres(s, p) > SPOT_M) { a.spot = { lat: p.lat, lon: p.lon, at: p.at }; delete a.cloud; delete a.heard; }   // another spot: what it heard from the last one doesn't count
      else if (!a.spot) a.spot = { lat: a.lat, lon: a.lon, at: a.at };
      a.still = p.at - a.spot.at >= STILL_MS;
      Object.assign(a, { lat: p.lat, lon: p.lon, at: p.at, acc: p.acc || null }); if (p.byPhone) a.phone = 1; else delete a.phone; unsaved = true;
      if (Math.abs(Date.now() - savedAt) > SAVE_MS) save();   // on the move there is a new place every second
    },
    /** This phone is linked to it, and its GPS has no place to trust: it is where the phone is. While the phone stays within what that allows, the
     *  spot stays too, unless it drives. Whether the map shows it there. The cloud does the same (fromPhone, cloud/src/ingest.ts). */
    near(serial, { moving, ...me }) {
      const a = all[serial] || {}, stays = a.phone && !moving && metres(a, me) <= a.acc && me.acc > a.acc * .7;
      this.put(serial, { ...me, ...(stays ? { lat: a.lat, lon: a.lon, acc: a.acc } : {}), byPhone: true });
      return !!a.phone;
    },
    flush() { if (unsaved) save(); },
    /** What the cloud counts since it came to this place, at most 30 days, or hears right now while it is on the move. */
    count(serial, m) { const a = all[serial]; if (a && a.at && (a.cloud || null) !== m) { if (m) a.cloud = m; else delete a.cloud; save(); } },
    /** It heard a drone at this place: `m` metres away as it measured that itself, in a flight last heard at `at`, or, just now, from where
     *  it last said it was: a while ago if it stands still, seconds ago on the move. Then it has to be a position that counts, too. */
    heard(serial, drone, m, at) {
      if (!Number.isFinite(drone.lat) || !Number.isFinite(drone.lon) || (m == null && !sure(serial, drone))) return;
      const a = all[serial]; if (!a || !a.at || at < (a.spot || a).at) return;
      const d = metres(a, drone);
      if (m == null ? Date.now() - a.at > (a.still ? 180000 : FRESH_MS) || d > 65000 : Math.abs(d - m) > SPOT_M) return;
      if (d > (this.far(serial) || 0)) { a.heard = [Math.round(m == null ? d : m), Date.now()]; save(); }
    },
    far(serial) { const a = all[serial] || {}; return Math.max(a.cloud || 0, a.heard && Date.now() - a.heard[1] < RANGE_MS ? a.heard[0] : 0) || null; },
    say: m => m * 3.28084 < 1000 ? Math.round(m * 3.28084) + ' ft' : (m / 1609.344).toFixed(1) + ' mi',
    name(serial, name) { const a = all[serial]; if (a && a.name !== name) { a.name = name; save(); } },
  };
})();
window.RIDmine = (function () {
  const { esc, haptic, state } = window.RIDset, set = window.RIDset, $ = q => document.querySelector(q);
  const LIST_MS = 60000, WAIT_MS = 3000, BEEP_TRIES = 16, OLD_MS = 600000, LOST_SHOW_MS = 60000, PHONE_SHOW_MS = 120000, ROWS = 2;   // ROWS: how many the menu shows
  // How often each is asked where it is, on the go and standing still (manage-13). Over Bluetooth again only after its answer, or LOST_MS without one.
  // Through the cloud: how long to the next look after an answer, or while one is on its way (the cloud asks a drone detector every 5 s or 30 s at most).
  const NEAR_MS = { go: 900, still: 5000 }, LOST_MS = { go: 3000, still: 10000 }, HOLD_MS = 3000, GO_M = 25, FAR_MS = { go: 3000, still: 30000, answer: 2000 }, FIRST_TRIES = 16, TRIES = 3;
  // Where this phone is, for one next to it with no GPS (manage-17): how old and how rough it may be, how far Bluetooth reaches, from what speed (m/s) it drives, and how often a new spot goes to the cloud.
  const ME_MS = 30000, ME_M = 100, REACH_M = 100, DRIVE = 5, TELL_MS = 5000;
  const SETTINGS = { led_pct: ['Light brightness', 'Dim', 'Bright'], buzzer_pct: ['Buzzer loudness', 'Quiet', 'Loud'], beep_new: ['Beep on a new drone'] };
  const NO_PLAN = 'This account has no cloud plan. Without one a drone detector sends nothing to the cloud, so it can only be seen and changed on a phone connected to it.';
  const NOT_COVERED = 'This drone detector has no cloud plan. It sends nothing to the cloud, so it can only be seen and changed on a phone connected to it.';
  const NOT_YOU = 'Only an owner or admin of this account can change its drone detectors.';
  const CHEV = '<svg class="chev" viewBox="0 0 24 24"><path d="M9 5l7 7-7 7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const PLUS = '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/></svg>';
  const MINUS = '<svg viewBox="0 0 24 24"><path d="M5 12h14" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/></svg>';
  const IOS = !!(window.Android && window.Android.platform === 'ios');
  const call = (f, ...a) => { const A = window.Android; if (A && A[f]) A[f](...a); };
  const command = (x, c) => call('handheldCmd', x.link.addr, JSON.stringify(c));

  let cloud = null;   // the account, from cloud.js; none on the public web page
  const fresh = () => ({ all: null, at: 0, note: '', busy: '', form: {}, addNote: '', settings: null, asked: new Set() });
  let ui = fresh();
  let sel = null;                       // the one whose page is open: { key, addr }
  let say = { note: '', beep: '', busy: '' };   // what its page says about the last thing asked of it
  let hold = 0, turn = 0, asking = 0;   // no redraw before `hold`; an answer for an earlier page or question is dropped
  const signedIn = () => !!cloud && cloud.signedIn(), hasPlan = () => cloud.hasPlan(), planned = x => !!x.acct && hasPlan() && x.acct.cloud !== false, canChange = () => !cloud || !cloud.signedIn() || cloud.canChange();

  // ------------------------------------------------------------------ one list: this phone's and the account's
  const phone = () => state().handhelds || null;
  const paired = () => (phone() || {}).list || [];
  /** Every detector sold so far is the Recon, the one that is carried. It still says "Drone Detector <serial>" over Bluetooth. */
  const called = name => String(name || '').replace(/^Drone Detector( Pro)?( Recon)?(?= |$)/i, 'Recon') || 'Recon';
  const linked = x => !!x.link && x.link.state === 'approved';
  function every() {
    const by = new Map();
    for (const l of paired()) by.set(l.key, { key: l.key, serial: l.serial || '', link: l, acct: null });
    for (const d of (signedIn() && ui.all) || []) { const x = by.get(d.serial); if (x) x.acct = d; else by.set(d.serial, { key: d.serial, serial: d.serial, link: null, acct: d }); }
    const rank = x => linked(x) ? 0 : x.link ? 1 : 2;
    for (const x of by.values()) x.name = called((x.acct && x.acct.name) || (x.link && x.link.name));
    return [...by.values()].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name, undefined, { numeric: true }) || (a.key < b.key ? -1 : 1));
  }
  const find = k => every().find(x => x.key === k);
  function one() {   // a detector paired a moment ago is known by its Bluetooth address until it has said its serial number
    if (!sel) return null;
    const x = find(sel.key) || (sel.addr && every().find(x => x.link && x.link.addr === sel.addr));
    if (x) sel = { key: x.key, addr: x.link ? x.link.addr : '' };
    return x || null;
  }
  const mayName = x => !x.acct || canChange();
  const mayDelete = x => !!x.link || canChange();

  // ------------------------------------------------------------------ words
  const sameDay = (a, b) => new Date(a).toDateString() === new Date(b).toDateString();
  const clock = ms => new Date(ms).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  const when = ms => (sameDay(ms, Date.now()) ? '' : new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) + ', ') + clock(ms);
  function ago(ms) {
    const m = Math.round((Date.now() - ms) / 60000);
    return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : m < 2160 ? '1 day ago' : `${Math.round(m / 1440)} days ago`;
  }
  const seen = d => !d.checkedInAt ? 'Hasn’t connected to the cloud yet' : d.silent ? `Not heard from since ${when(d.checkedInAt)}` : `Checked in ${ago(d.checkedInAt)}`;
  const bars = r => r > -60 ? 'Strong signal' : r > -75 ? 'Good signal' : 'Weak signal';
  const TODO = { 'no-permission': IOS ? 'allow Bluetooth' : 'allow Nearby devices', 'no-location': 'allow Location', 'bluetooth-off': 'turn on Bluetooth', 'location-off': 'turn on Location', 'no-bluetooth': 'no Bluetooth',
    'old-app': 'update the app', full: 'waiting for a free place', connecting: 'connecting…' };
  /** Its page always says how it stands with this phone's Bluetooth (hand-21). */
  const linkWord = l => !l ? `${NEAR_OFF}Bluetooth · not paired with this phone` : l.state === 'approved' ? `${NEAR}Bluetooth · connected to this phone`
    : `${NEAR_OFF}Bluetooth · ${l.state === 'connecting' ? 'connecting…' : `not connected${TODO[l.state] ? ` · ${TODO[l.state]}` : ''}`}`;
  const shortWord = l => { const t = l.state === 'approved' ? 'connected' : TODO[l.state] || 'not connected'; return t[0].toUpperCase() + t.slice(1); };   // in the list
  const stopped = v => v === 'fault' || v === 'down';
  // ---------- how one reaches this phone: the same icons in the header, in the list and on its page (hand-20). Only its page names them
  const NEAR = `<svg class="path near-on" viewBox="0 0 34 24" role="img" aria-label="Connected via Bluetooth" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="1.8" y="9.2" width="10.4" height="11.3" rx="2.2"/><path d="M4.9 9.2V3.4M16.8 7.8a6.4 6.4 0 0 1 0 8.4"/><circle cx="7" cy="14.85" r="1.9" fill="currentColor" stroke="none"/><rect x="23.2" y="3.5" width="9" height="17" rx="2.4"/></svg>`;   // a drone detector, a wave, a phone. Not Bluetooth's own sign, which needs a licence
  const NEAR_OFF = NEAR.replace('near-on', 'near-off').replace('Connected via', 'Not connected via').replace(/M16\.8[^"]*/, '');   // the same without the wave
  const CLOUD_PATH = 'M7 18.8a4.6 4.6 0 0 1-.5-9.2 6 6 0 0 1 11.4 1.3 4 4 0 0 1-.6 7.9z';
  const CLOUD_OFF = `<svg class="path cloud-off" viewBox="0 0 24 24" role="img" aria-label="Not connected via cloud" stroke-width="2.2" stroke-linejoin="round"><path d="${CLOUD_PATH}"/></svg>`;
  const CLOUD = `<svg class="path cloud-on" viewBox="0 0 24 24" role="img" aria-label="Connected via cloud" fill="none" stroke-linecap="round" stroke-linejoin="round"><path class="sky" d="${CLOUD_PATH}" stroke-width="2.2"/><path d="M8.2 13.6l2.7 2.7 4.7-5" stroke="#fff" stroke-width="2.3"/></svg>`;
  const viaCloud = x => planned(x) && x.acct.online && !x.acct.silent && !cloud.offline();
  const pathIcons = (bt, net) => (bt ? NEAR : '') + (net ? CLOUD : '');
  // ---------- battery and signal, for each detector (manage-4); the header shows the signal of an only one (hand-20)
  const batteryIcon = pct => `<svg class="path batt${pct == null ? ' none' : pct <= 10 ? ' flat' : pct <= 20 ? ' low' : ''}" viewBox="0 0 30 24" role="img" aria-label="Battery" fill="none"><rect x="2" y="5.5" width="22" height="13" rx="3.6" stroke="currentColor" stroke-width="2"/><path d="M27 10v4" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/>${
    pct == null ? '' : `<rect class="charge" x="4.6" y="8.1" width="${(16.8 * Math.max(8, Math.min(100, pct)) / 100).toFixed(1)}" height="7.8" rx="1.6"/>`}</svg>`;
  // As many bars as an Android phone shows for the same signal, in dBm
  const STEPS = { cell: [-128, -118, -108, -98], 'Wi-Fi': [-88, -77, -66, -55] }, HOW = ['No', 'Weak', 'Fair', 'Good', 'Strong'];
  const signal = (kind, dbm) => dbm == null ? null : { kind, level: STEPS[kind].filter(s => dbm >= s).length };
  const signalWord = s => `${HOW[s.level]} ${s.kind} signal`;
  const signalIcon = s => `<svg class="path signal" viewBox="0 0 24 24" role="img" aria-label="${signalWord(s)}" fill="currentColor">${[1, 2, 3, 4].map(n =>
    `<rect${n > s.level ? ' class="off"' : ''} x="${n * 5.6 - 3.8}" y="${20 - n * 4.2}" width="4" height="${n * 4.2}" rx="1.3"/>`).join('')}</svg>`;
  /** The signal of what it reaches the cloud over. None while nobody knows it. */
  function signalOf(x) {
    const c = viaCloud(x) && x.acct.signal, far = c ? signal(c.via === 'wifi' ? 'Wi-Fi' : 'cell', c.dbm) : null;
    if (!linked(x)) return far;
    const net = (x.link.hb || {}).net || {};
    if (net.via === 'wifi') return far && far.kind === 'Wi-Fi' ? far : null;   // over Bluetooth it doesn't say how strong its Wi-Fi is
    return signal('cell', net.lte_rsrp) || (net.lte === 'searching' || net.lte === 'refused' ? { kind: 'cell', level: 0 } : null);
  }
  // ---------- its own connection to the cloud. It is off until a cloud plan covers it, and only a phone linked to it can switch it on (cloud-18);
  // our cloud switches it off when the plan ends (cloud-19). So a phone that finds it off asks the cloud again before it switches it on.
  const TRY_MS = 60000, SIM_MS = 86400000, SIM = 'rid.sim';   // it takes one "try now" a minute; a new SIM that is still refused after a day needs us
  const offSince = new Map(), triedAt = new Map(), justOn = new Set(), inCloud = new Set();
  let refused = {}; try { refused = JSON.parse(localStorage.getItem(SIM)) || {}; } catch (e) { }   // since when each one's SIM has been refused
  const netOf = x => (linked(x) && (x.link.hb || {}).net) || {};
  const simRefused = x => netOf(x).cloud_why === 'sim_refused' || netOf(x).lte === 'refused';
  function sinceRefused(serial, yes) {
    if (!!refused[serial] === yes) return;
    if (yes) refused[serial] = Date.now(); else delete refused[serial];
    try { if (Object.keys(refused).length) localStorage.setItem(SIM, JSON.stringify(refused)); else localStorage.removeItem(SIM); } catch (e) { }
  }
  /** Switches it on, or has it try again at once. */
  function connect(x) { triedAt.set(x.serial, Date.now()); held = Date.now(); command(x, { cmd: 'settings.set', settings: { cloud_on: true } }); }
  function switchOn(x) {
    const s = x.serial, net = netOf(x), can = planned(x) && !cloud.offline();
    if (!s || net.cloud_on == null) return;   // software that can't switch it, or it hasn't said yet
    if (simRefused(x)) sinceRefused(s, true); else if (!net.cloud_on || net.lte === 'connected' || net.lte === 'attached') sinceRefused(s, false);
    if (net.cloud !== 'connected') inCloud.delete(s);
    else if (!inCloud.has(s)) { inCloud.add(s); if (planned(x) && !x.acct.online) loadList(); }   // its page says so at once
    if (net.cloud_on) {
      offSince.delete(s);
      if (can && justOn.delete(s) && net.cloud !== 'connected') connect(x);   // it was waiting for this plan
    } else if (!offSince.has(s)) { offSince.set(s, Date.now()); if (signedIn()) loadList(); }
    else if (can && ui.at > offSince.get(s) && Date.now() - (triedAt.get(s) || 0) >= TRY_MS) { justOn.delete(s); connect(x); }
  }
  /** Why it isn't in the cloud, in its own words: only while it is linked to this phone. */
  function whyNot(x) {
    const why = planned(x) && netOf(x).cloud_why;
    return !why ? '' : { sim_refused: 'waiting for cell', off: 'switching it on…', connecting: 'connecting…', no_link: 'no Wi-Fi or cell signal here', no_server: 'our cloud isn’t answering', refused: 'our cloud turned it away' }[why] || 'it isn’t set up for the cloud';
  }
  const simLate = x => Date.now() - (refused[x.serial] || Date.now()) > SIM_MS;
  const simNote = x => !planned(x) || !simRefused(x) ? '' : simLate(x) ? 'Cell still isn’t working after a day. Its SIM card needs a fix from us. Over Wi-Fi it works.'
    : 'Cell is being switched on. The first time that can take a while. Over Wi-Fi it works already.';
  /** It has a plan, but its connection is off, and this phone isn't linked to it to switch it on. */
  const needsPhone = x => planned(x) && !linked(x) && !x.acct.online && (x.acct.off || !x.acct.checkedInAt);
  /** For the page after a plan started: which ones go online now, and which ones still need the phone. */
  function goingOnline() {
    const names = l => l.map(x => x.name).join(', ').replace(/, ([^,]*)$/, ' and $1'), all = every().filter(planned);
    const now = all.filter(x => netOf(x).cloud_on === false), later = all.filter(needsPhone);
    return [now.length && `${names(now)} ${now.length > 1 ? 'are' : 'is'} connecting to the cloud now. Keep this app open near ${now.length > 1 ? 'them' : 'it'} for a minute.`,
      later.length && `${names(later)} ${later.length > 1 ? 'connect' : 'connects'} to the cloud the next time this app is open near ${later.length > 1 ? 'them' : 'it'}.`].filter(Boolean);
  }
  // ---------- what a fault means for its owner. A grave one stops it hearing drones or keeping them (hand-13): red, and in the header.
  // The rest are a plain line on its own page. Its battery-level chip (`gauge`) shows as a battery with no level.
  const GRAVE = { wifi_receiver: 'Wi-Fi receiver down', bt_receiver: 'Bluetooth receiver down', storage: 'Can’t save what it hears', txflag: 'May be missing drones' };
  const MINOR = { gauge: '', charger: 'It may not charge', rtc: 'Its clock may be wrong after it was off', gnss_down: 'Its GPS isn’t working', lte_down: 'Its cell connection isn’t working', se_missing: 'Its security chip isn’t answering' };
  /** Battery, receivers, faults and software: from the detector itself when it is connected to this phone, else as the cloud last heard. */
  function health(x) {
    const RX = [['wifi', 'Wi-Fi'], ['bt', 'Bluetooth']], d = x.acct, l = x.link;
    if (linked(x)) {
      const hb = l.hb || {}, rx = hb.rx || {};
      return { bat: hb.bat, rx: RX.filter(([k]) => rx[k]).map(([k, n]) => [n, rx[k].health, rx[k].faults || []]), codes: hb.faults || [], sw: (l.fw || {}).s3 };
    }
    if (!d) return { rx: [], codes: [], sw: ((l || {}).fw || {}).s3 };
    const h = d.health || {};
    return { bat: d.battery, rx: d.checkedInAt ? RX.map(([k, n]) => [n, h['rx_' + k], []]) : [], codes: d.faults, sw: (d.software || {}).s3 };
  }
  const graveOf = h => [...new Set(h.rx.filter(r => stopped(r[1])).map(r => `${r[0]} receiver down`).concat(h.codes.map(c => GRAVE[c]).filter(Boolean)))];
  const minorOf = h => [...new Set(h.codes.filter(c => !GRAVE[c]).map(c => c in MINOR ? MINOR[c] : 'A part inside isn’t answering').filter(Boolean))];
  const why = e => !e.type ? 'No connection. This needs data.' : e.type === 'NOT_FOUND' ? 'That drone detector isn’t in your account any more.'
    : e.type === 'FORBIDDEN' ? NO_PLAN : e.type === 'CONFLICT' && /no cloud plan/.test(e.message) ? (loadList(), NOT_COVERED) : e.type === 'UNAUTHORIZED' ? (cloud.look().catch(() => { }), NOT_YOU) : 'That didn’t work just now. Try again later.';

  /** The header's words for all of them together: { text ('' = the icons say it), dot, icons, on: does any reach this phone,
   *  sky: the words of an empty drone list }. None when there are none. */
  function reach() {
    const all = every(), show = all.filter(x => !RIDlive.off(x.serial)), n = show.length, say = (text, dot, more) => ({ text, dot, icons: '', on: false, sky: all.length > 1 ? 'None of your drone detectors is connected.' : 'Your drone detector isn’t connected.', ...more });
    const near = show.filter(linked), far = show.filter(x => !linked(x) && viaCloud(x)), c = near.length + far.length;
    if (!c && signedIn() && !ui.all && !ui.note) return say('Checking your drone detectors…', '', { sky: 'Checking your drone detectors…' });
    if (!all.length) return signedIn() && !ui.all ? say('Can’t reach the cloud', 'warn', { icons: CLOUD_OFF, sky: 'Can’t reach the cloud to look for your drone detectors.' }) : null;
    if (!n) return say('Live view is off', '', { sky: 'Switch live view on to see drones here.' });
    if (c) {
      const s = all.length === 1 && signalOf(show[0]);   // with several, each one's signal is in the list
      const up = { on: true, sky: `Drones show up here the moment ${n > 1 ? 'one of your drone detectors' : 'your drone detector'} hears them.`, icons: pathIcons(near.length, show.some(viaCloud)) + (s ? signalIcon(s) : '') }, ill = [...near, ...far].find(x => graveOf(health(x)).length);
      if (ill) return say(n > 1 ? `${ill.name} needs attention` : graveOf(health(ill))[0], 'warn', up);
      return say(n === 1 ? '' : c < n ? `${c} of ${n} connected` : `${n} connected`, 'ok', up);   // one: the icons say it all
    }
    const links = show.filter(x => x.link).map(x => x.link.state), acct = show.filter(x => x.acct), last = Math.max(0, ...acct.map(x => x.acct.checkedInAt || 0)), todo = links.find(s => TODO[s] && s !== 'connecting');
    if (!todo && links.some(s => s === 'connecting' || s === 'pairing')) return say('Connecting to the drone detector…', 'warn');
    const why = todo ? TODO[todo] : acct.length && cloud.offline() ? 'can’t reach the cloud' : acct.length && !acct.some(planned) && !links.length ? 'no cloud plan'
      : last && hasPlan() ? n > 1 ? 'none connected' : `last seen ${ago(last)}` : links.length ? (n === 1 ? 'looking for it…' : 'looking for them…') : 'never been online';
    if (acct.length && !todo) return say(why[0].toUpperCase() + why.slice(1), 'warn', { icons: CLOUD_OFF });   // the white cloud says it isn't connected
    return say(`${n === 1 ? 'Not' : 'None'} connected · ${why}`, 'warn', { icons: acct.length ? CLOUD_OFF : '' });
  }

  // ------------------------------------------------------------------ what it draws
  const bad = t => t ? `<div class="hh-note" role="alert">${esc(t)}</div>` : '';
  const btn = (act, text, more = '') => `<button type="button" class="btn${more.includes('primary') ? ' primary' : ''}${more.includes('danger') ? ' danger' : ''}" data-dd="${act}"${more.includes('off') ? ' disabled' : ''}>${text}</button>`;
  const buttons = (...b) => b.some(Boolean) ? `<div class="set-buttons">${b.join('')}</div>` : '';
  const card = html => `<div class="set-card">${html}</div>`;
  const choosePlan = () => cloud.choosePlan() ? buttons(btn('plan', 'See the cloud plan')) : '';   // whoever pays for the account
  const note = html => `<div class="set-sub set-note">${html}</div>`;
  /** Draws only what changed, and never under a finger. */
  function put(el, html) { if (el.was !== html && Date.now() >= hold) el.innerHTML = el.was = html; }

  const canHide = x => !!x.serial && (x.link ? RIDlive.paired : hasPlan());
  const canPlace = x => !!x.serial && (planned(x) || (!!x.link && !!phone().places));   // an older phone app keeps a position to itself
  function row(x, full) {
    const h = health(x), d = x.acct, on = linked(x), sub = (t, red) => `<div class="set-sub${red ? ' hh-bad' : ''}">${t}</div>`;
    const s = signalOf(x), net = viaCloud(x), meters = (on || net ? `<span class="dd-how">${pathIcons(on, net)}</span>` : '') + (h.bat && (on || !d.silent) ? `<span>${batteryIcon(h.bat.pct)}${h.bat.pct == null ? 'No battery level' : h.bat.pct + '%'}</span>` : '') + (s ? `<span>${signalIcon(s)}${s.kind === 'cell' ? 'Cell' : s.kind}</span>` : '');
    const heard = d && (d.silent || !d.checkedInAt ? seen(d) : `Last seen ${ago(d.checkedInAt)}`);
    let lines = on || net ? '' : (x.link ? sub(shortWord(x.link)) : '') + (!d ? '' : planned(x) ? sub(CLOUD_OFF + heard, d.silent) : sub(CLOUD_OFF + 'No cloud plan'));
    if (meters) lines += `<div class="set-sub dd-meters">${meters}</div>`;
    lines += graveOf(h).map(f => sub(esc(f), true)).join('');
    if (canHide(x) && RIDlive.off(x.serial)) lines += sub('Its drones are hidden');
    if (on && newest.of(x.link).offer) lines += sub('Update available');
    const live = full && canHide(x) ? `<label class="dd-live"><input type="checkbox" data-dd-live="${esc(x.serial)}" aria-label="Show what ${esc(x.name)} hears on the map"${RIDlive.off(x.serial) ? '' : ' checked'}><span class="sw"></span></label>` : '';
    return `<div class="set go dd-row" role="button" tabindex="0" data-dd-one="${esc(x.key)}"><div><div class="set-name">${esc(x.name)}</div>${lines}</div>${live}${CHEV}</div>`;
  }
  const addRow = () => phone() || (cloud && canChange()) ? `<button class="set go dd-add" data-dd="add"><div><div class="set-name">Add drone detector</div></div>${CHEV}</button>` : '';
  /** What the list can't show yet, and what the phone says after one was deleted. */
  function listNotes() {
    const said = signedIn() ? ui.all ? (ui.note ? `${ui.note} This is from ${when(ui.at)}.` : '') : ui.note : '';
    return bad((phone() || {}).note) + bad(said) + (signedIn() && !ui.all ? (ui.note ? buttons(btn('again', 'Try again')) : '<div class="set-sub dd-gap">Looking…</div>') : '');
  }
  const none = () => signedIn() && !canChange() ? 'None yet. An owner or admin of this account can add one.' : 'None yet.';
  function mainHtml() {
    const all = every(), more = all.length > ROWS;
    return all.slice(0, ROWS).map(x => row(x)).join('') + (more ? `<button class="set go" data-dd="all"><div><div class="set-name">See all ${all.length}</div></div>${CHEV}</button>` : '')
      + (!all.length && !(signedIn() && !ui.all) ? `<div class="set-sub dd-gap">${none()}</div>` : '') + listNotes() + addRow();
  }
  function mineHtml() {
    const all = every();
    return (signedIn() && !hasPlan() ? note(NO_PLAN + choosePlan()) : '')
      + (all.some(canHide) ? note('Switch one off to keep its drones off your map. It still saves its flights, and its alerts don’t change.') : '')
      + card(all.map(x => row(x, true)).join('') + (all.length || (signedIn() && !ui.all) ? '' : `<div class="set-sub dd-gap">${none()}</div>`) + listNotes() + addRow());
  }

  // ---------- "Add drone detector": pair one that is here (hand-14), or put one that isn't in the account (manage-2)
  let pairing = '';   // the one tapped: its page opens once it is paired
  function pairHtml() {
    const p = phone(); if (!p) return cloud ? '' : card('<div class="set-key"><div class="set-sub">Pairing a drone detector needs the phone app.</div></div>');
    const a = p.adding, found = p.found || [], off = { 'no-permission': IOS ? 'Allow Bluetooth for Drone Detector Pro in the iPhone’s Settings to pair one.' : 'Allow Nearby devices to pair one.', 'no-location': 'Allow Location, set to Precise, to pair one.', 'bluetooth-off': 'Turn on Bluetooth to pair one.',
      'location-off': 'Turn on Location to pair one.', 'no-bluetooth': 'This phone has no Bluetooth.' }[p.radio];
    const busy = a && !['rejected', 'old-app', 'lost'].includes(a.state);
    let h = '<div class="set-name">Pair one with this phone</div><div class="set-sub">Hold the pair button on the drone detector for 5 seconds, until its light flashes blue, then tap it below. No cell signal needed.</div>';
    if (off) h += bad(off) + (/^no-(perm|loc)/.test(p.radio) && window.Android.allowDetector ? buttons(btn('allow', IOS ? 'Open Settings' : 'Allow', 'primary')) : '');
    else if (busy) h += `<div class="hh-list"><div class="hh-row"><b>${esc(called(a.name))}</b><span>Pairing…</span></div></div>`;
    else if (p.picking) h += '<div class="hh-list">' + (found.length ? found.map(f => `<button class="hh-row" data-dd-pick="${esc(f.addr)}"><b>${esc(called(f.name))}</b><span class="${f.window ? 'hh-ready' : ''}">${
      f.window ? 'Ready to pair' : f.window === false ? 'Hold its pair button' : bars(f.rssi)}</span></button>`).join('') : '<div class="set-sub">Looking for drone detectors…</div>') + '</div>';
    h += bad((a && !busy && (a.note || (a.state === 'old-app' ? 'Update the app to use this drone detector.' : ''))) || p.note || ui.addNote);
    if (!off && !busy && !p.picking) h += buttons(btn('look', 'Look again'));
    return card(`<div class="set-key">${h}</div>`);
  }
  const field = (name, label, hint, more) => `<input name="${name}" placeholder="${hint}" aria-label="${label}" value="${esc(ui.form[name] || '')}" autocomplete="off" spellcheck="false" ${more}>`;
  const codeField = () => field('code', 'Code', 'Code, like ABCDE-12345', 'autocapitalize="characters" maxlength="20" required');
  const signInHtml = t => `<div class="set-sub">${t}</div>${buttons(btn('signin', 'Sign in'))}`;
  function codeHtml() {
    if (!cloud || !canChange()) return '';
    const head = '<div class="set-name">Add one that isn’t here</div>';
    if (!signedIn()) return card(`<div class="set-key">${head}${signInHtml('With an account you can add one with the code on its label, and see what it hears from anywhere.')}</div>`);
    return card(`<form class="set-key" data-dd-form="add">${head}<div class="set-sub">The serial number and the code are printed on its label, next to the QR code. This puts it in your account.</div>
      ${field('serial', 'Serial number', 'Serial number, like SN0000123', 'autocapitalize="characters" maxlength="14" required')}${codeField()}
      ${field('name', 'Name', 'Name it, like Truck (optional)', 'autocapitalize="words" maxlength="40"')}
      ${bad(say.note)}<div class="set-buttons"><button class="btn primary"${say.busy ? ' disabled' : ''}>${say.busy === 'add' ? 'Adding…' : 'Add it'}</button></div></form>`);
  }

  // ---------- one drone detector's page: everything about it (manage-4, hand-18)
  function topHtml(x) {
    const h = health(x), d = x.acct, on = linked(x), l = x.link, red = t => `<span class="hh-bad">${esc(t)}</span>`;
    const heard = on && state().t - (l.lastDrone || 0) < 15 ? ' · hearing a drone now' : '';
    const why = whyNot(x), not = why && `Not connected to the cloud · ${why}`, sim = simNote(x), again = why && !['off', 'connecting', 'no_account'].includes(netOf(x).cloud_why);
    const cloudWord = !d ? '' : !planned(x) ? CLOUD_OFF + 'No cloud plan' : viaCloud(x) ? `${CLOUD}Cloud · ${d.checkedInAt ? `checked in ${ago(d.checkedInAt)}` : 'connected'}` : CLOUD_OFF + (not ? (d.silent ? red(not) : not) : d.silent ? red(seen(d)) : d.checkedInAt ? `Not connected to the cloud · last seen ${ago(d.checkedInAt)}` : seen(d));
    const rx = h.rx.map(([n, v, f]) => stopped(v) ? red(`${n} receiver down${f.length ? ` (${f.join(', ')})` : ''}`) : `${n} receiver ${v === 'ok' ? 'OK' : 'not reported yet'}`).join(' · ');
    const s = signalOf(x), b = h.bat && (on || !d.silent) ? h.bat : null;
    const battery = !b ? '' : batteryIcon(b.pct) + (b.pct == null ? 'No battery level · it still hears drones' : `Battery ${b.pct}%${b.charging ? ', charging' : ''}`);
    const lines = [l || phone() ? linkWord(l) + heard : '', cloudWord, battery, s ? signalIcon(s) + signalWord(s) : '', rx, ...graveOf(h).filter(w => !h.rx.some(r => stopped(r[1]) && w.startsWith(r[0] + ' receiver'))).map(red), ...minorOf(h), ['Drone Detector Pro Recon', x.serial ? `serial ${esc(x.serial)}` : '', d && !on && h.sw ? `software ${esc(h.sw)}` : ''].filter(Boolean).join(' · ')];
    const beep = on || (planned(x) && canChange());
    let t = `<div class="hh-ok">${lines.filter(Boolean).join('<br>')}</div>`;
    if (l && l.state === 'full') t += `<div class="set-sub dd-gap">This phone is connected to as many drone detectors as its Bluetooth can hold. This one connects by itself when a place is free.</div>`;
    if (sim || needsPhone(x)) t += `<div class="set-sub dd-gap">${sim || 'Open this app near it, connected over Bluetooth, and its cloud connection switches on by itself.'}</div>`;
    t += bad((l && l.note) || '') + bad(say.note) + (say.beep ? `<div class="hh-ok" role="status"><b>${esc(say.beep)}</b></div>` : '');
    return card(`<div class="set-key">${t}${buttons(l && l.state === 'full' ? btn('connect', 'Connect now', 'primary') : '', again ? Date.now() - (triedAt.get(x.serial) || 0) < TRY_MS ? btn('net', 'Trying again…', 'off') : btn('net', 'Try again') : '', beep ? btn('beep', 'Find it (beep)', say.busy === 'beep' ? 'off' : '') : '', mayName(x) ? btn('rename', 'Rename') : '')}</div>`);
  }
  // The value just asked for shows at once, until the drone detector has it (or 5 s went by with no answer)
  const want = new Map(), setAck = new Map();   // setAck: its last answer to a change, by address (the phone keeps only the last answer to anything)
  let held = 0;   // when a change was last sent over Bluetooth: its answer comes before the next request
  function settingsOf(x) {
    const now = (k, v) => { const w = want.get(k); if (w && (w.v === v || Date.now() - w.at > 5000)) want.delete(k); return want.has(k) ? w.v : v; };
    if (linked(x)) {
      const s = x.link.settings || {}, a = setAck.get(x.link.addr), no = a && a.ok === false && state().t - (a._t || 0) < 15 ? String(a.msg || a.err) : '';
      const key = (no.match(/^(\w+):/) || [])[1];
      if (no) want.clear();
      return Object.keys(SETTINGS).filter(k => s[k] != null).map(k => ({ key: k, value: now(k, s[k]), line: no && key === k   // cloud-9: "the app says so"
        ? `<div class="hh-note">The drone detector didn't take that change: ${esc(no.replace(/^\w+:/, SETTINGS[k][0] + ' must be'))}. It kept its old setting.</div>` : '' }));
    }
    if (!planned(x)) return null;
    const order = Object.keys(SETTINGS);
    return ui.settings && ui.settings.filter(s => SETTINGS[s.key] && s.value != null).sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key)).map(s => ({ key: s.key, value: want.has(s.key) ? want.get(s.key).v : s.waitingFor == null ? s.value : s.waitingFor, real: s.value,
      line: s.waitingFor != null || want.has(s.key) ? '<div class="hh-ok">Waiting for the drone detector</div>' : s.refused && ui.asked.has(s.key) ? '<div class="hh-note">The drone detector didn’t take that change. It kept its old setting.</div>' : '' }));
  }
  function settingHtml(s, may) {
    const [name, lo, hi] = SETTINGS[s.key], v = +s.value;
    if (!may) return `<div class="set set-static"><div class="set-name">${name}</div><div class="dd-value">${lo ? `${+s.real}%` : s.real ? 'On' : 'Off'}</div></div>`;
    if (!lo) return `<label class="set"><div><div class="set-name">${name}</div><div class="set-sub">The drone detector beeps when no phone is connected</div>${s.line}</div><input type="checkbox" data-dd-set="${s.key}"${v ? ' checked' : ''}><span class="sw"></span></label>`;
    const step = (by, icon, word) => `<button class="dd-round" data-dd-step="${by}" data-key="${s.key}" aria-label="${name}: ${word}"${(by < 0 ? v <= 0 : v >= 100) ? ' disabled' : ''}>${icon}</button>`;
    return `<div class="hh-set" data-dd-row="${s.key}"><div class="dd-line"><div class="set-name">${name}</div><div class="dd-value">${v}%</div></div>
      <div class="slider-row">${step(-10, MINUS, lo)}<input type="range" min="0" max="100" step="5" value="${v}" style="--v:${v}%" data-dd-set="${s.key}" aria-label="${name}">${step(10, PLUS, hi)}</div>
      <div class="dd-ends"><span>${lo}</span><span>${hi}</span></div>${s.line}</div>`;
  }
  function settingsHtml(x) {
    const s = settingsOf(x), may = linked(x) || canChange();
    if (s && s.length) return '<div class="set-h">Settings</div>' + card(s.map(r => settingHtml(r, may)).join(''));
    if (linked(x) || (planned(x) && !s)) return '';   // on their way
    return note(planned(x) ? 'Its settings show here once it has connected to the cloud.' : 'Its settings show here once it is connected to this phone.');
  }
  // hupdate-11: is a newer version out? The list on our update server says (cloud/src/offers.ts); this phone gets the update over its
  // own internet connection and sends it over Bluetooth. One part of the detector at a time, in this order; its modem's own is never sent.
  const CHIPS = { s3: '', c5: 'Wi-Fi receiver ', bt: 'Bluetooth receiver ', lte_app: 'cell connection ' };
  const newest = (() => {
    const KEY = 'rid.updates', idOf = l => l.serial || l.addr, name = o => `${o.part} ${o.version}`;
    let from = null, list = null, at = 0, asked = 0, going = {}, kept = {};   // kept: { <serial>: { sent: 's3 1.0.4', bad: ['s3 1.0.3'] } }
    try { kept = JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { }
    const keep = (id, k) => { kept[id] = k; try { localStorage.setItem(KEY, JSON.stringify(kept)); } catch (e) { } };
    const newer = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number), i = x.findIndex((n, i) => n !== y[i]); return i >= 0 && x[i] > y[i]; };
    return {
      from(address) { from = address; },
      /** Reads the list again when it is older than `old` ms. After a failed try the old one stays, and it waits a minute. */
      look(old) {
        const t = Date.now();
        if (from == null || !window.Android || !window.Android.hhUpdateFetch || t - at < old || t - asked < 60e3) return;
        asked = t;
        fetch(from + '/index.json').then(r => r.ok ? r.json() : null).then(j => { if (j && Array.isArray(j.offers)) { list = j.offers; at = Date.now(); draw(); } }).catch(() => { });
      },
      /** What to say about one that is connected: { offer } to send next, or { current: true }. Neither while that isn't known, or when it can't take the newest one from here. */
      of(l) {
        const fw = l.fw || {}, bad = (kept[idOf(l)] || {}).bad || [];
        if (!list || !l.takesUpdates || !fw.s3) return {};
        const out = Object.keys(CHIPS).flatMap(p => list.filter(o => fw[p] && o.part === p && o.model === l.model && o.hw.includes(l.hw) && newer(o.version, fw[p])).sort((a, b) => newer(a.version, b.version) ? -1 : 1));
        const offer = out.find(o => !newer(o.min, fw[o.part]) && !bad.includes(name(o)));
        return offer ? { offer } : { current: !out.length };
      },
      send(l, o) { going[idOf(l)] = name(o); call('hhUpdateFetch', l.addr, `${from}/${o.path}`, o.size, o.sha256); },
      /** A version the detector turned down, or gave up on after trying it, is not offered to it again. */
      watch(l) {
        const id = idOf(l), u = l.update || {}, own = (l.hb || {}).update || {}, k = kept[id] || {};
        if (going[id] && u.state === 'sending') { keep(id, { ...k, sent: going[id] }); delete going[id]; return; }
        const err = u.state === 'failed' ? u.err : (!u.state || u.state === 'none') && own.state === 'failed' ? own.err : '';
        if (k.sent && ['rolled_back', 'verify'].includes(err)) keep(id, { bad: [...(k.bad || []), k.sent] });
      },
    };
  })();
  // hupdate-10: "Software" shows the version, whether a newer one is out, and an update's progress.
  // To test one before it is out, five taps on "Software" let you pick an update file.
  let files = false, taps = 0, tapAt = 0;
  const BUSY = ['downloading', 'verifying', 'waiting_idle', 'installing'];
  function softwareHtml(x) {
    const l = x.link, sent = l.update || { state: 'none' }, own = (l.hb || {}).update, i = sent.info || {}, sw = l.fw && l.fw.s3;
    if (!linked(x) && sent.state === 'none') return '';
    const u = sent.state === 'none' && own && BUSY.includes(own.state) ? own : sent;   // it is getting one by itself, from our cloud
    const { offer, current } = linked(x) && ['none', 'failed', 'done'].includes(u.state) ? newest.of(l) : {};
    const what = i.part ? `${esc(i.part)} software ${esc(i.version)} · ${(i.size / 1048576).toFixed(1)} MB` : '';
    const line = { fetching: 'Getting the update…', downloading: `The drone detector is getting an update: ${u.pct || 0}%`, ready: `Ready to install: ${what}`, starting: 'Starting the update…', sending: `Sending the update: ${u.pct}%`,
      waiting: `Waiting for the drone detector to come back (${u.pct}% sent; it carries on where it stopped)`, verifying: 'The drone detector is checking the update…',
      waiting_idle: 'The update installs once no drone has been heard for 60 s.', installing: 'Installing: the drone detector restarts in a moment.',
      done: `Update finished. The drone detector runs software ${esc(sw || '?')}.` }[u.state] || (sw ? `Version ${esc(sw)}${current ? ' · Up to date' : ''}` : '');
    const min = offer && Math.ceil(offer.size / 600000);   // it goes over at about 10 KB a second
    const out = offer ? `<div class="hh-ok">Update available: ${CHIPS[offer.part]}${esc(offer.version)}</div><div class="hh-ok">Takes about ${min} min over Bluetooth. Keep this phone near the drone detector.</div>` : '';
    const b = u.state === 'ready' ? [btn('upd-cancel', 'Cancel'), btn('upd-go', 'Install', 'primary')] : ['fetching', 'starting', 'sending', 'waiting'].includes(u.state) ? [btn('upd-cancel', 'Stop the update')]
      : BUSY.includes(u.state) ? [] : [...(files ? [btn('upd-pick', 'Install an update file')] : []), ...(offer ? [btn('upd-now', 'Update now', 'primary')] : [])];
    return `<div class="set-key"><div class="set-name" data-dd="sw">Software</div>${line ? `<div class="hh-ok">${line}</div>` : ''}${u.state === 'failed' ? bad(u.error || 'The update failed.') : ''}${out}${buttons(...b)}</div>`;
  }
  function moreHtml(x) {
    let h = '';
    if (canHide(x)) h += `<label class="set"><div><div class="set-name">Show its drones</div><div class="set-sub">Off keeps its drones off your map. It still saves its flights, and its alerts don’t change.</div></div><input type="checkbox" data-dd-live="${esc(x.serial)}"${RIDlive.off(x.serial) ? '' : ' checked'}><span class="sw"></span></label>`;
    if (x.serial) h += `<label class="set"><div><div class="set-name">Alert this phone</div><div class="set-sub">When it hears a drone${x.acct ? ', goes offline or its battery is low' : ''}. More is under Notifications.</div></div><input type="checkbox" data-alert-detector="${esc(x.serial)}"${RIDalerts.loud(x.serial) ? ' checked' : ''}><span class="sw"></span></label>`;
    if (canPlace(x)) h += `<label class="set"><div><div class="set-name">Show its location</div><div class="set-sub">${placeLine(x)}</div></div><input type="checkbox" data-dd-place="${esc(x.serial)}"${RIDplace.on(x.serial) ? ' checked' : ''}><span class="sw"></span></label>`;
    if (canPlace(x) && RIDplace.get(x.serial).at) { const m = RIDplace.far(x.serial); h += `<div class="set set-static"><div><div class="set-name">Farthest drone heard</div><div class="set-sub">From where it is now. It starts again when it moves.</div></div><div class="dd-value">${m ? RIDplace.say(m) : 'None yet'}</div></div>`; }
    if (x.serial) h += `<button class="set go" data-dd="past"><div><div class="set-name">Past flights</div><div class="set-sub">${planned(x) ? 'What it heard, also with no phone near it' : 'What it heard while connected to this phone'}</div></div>${CHEV}</button>`;
    if (x.link || phone()) {
      const w = linked(x) && (x.link.wifiList || {}).connected, way = linked(x) ? 'Search for networks' : x.link ? 'Search for networks. Needs Bluetooth.' : 'Pair it with this phone to search for networks';
      h += `<button class="set go" data-dd="${x.link ? 'wifi' : 'add'}"><div><div class="set-name">Wi-Fi</div><div class="set-sub">${w ? `Connected to ${esc(w)}` : way}</div></div>${CHEV}</button>`;
    }
    if (x.link) h += softwareHtml(x);
    return h && card(h);
  }
  /** Under "Show its location": how old the spot on the map is, or why there is none, and what it sends by itself (manage-13, manage-15). */
  function placeLine(x) {
    const sends = planned(x) && !!x.acct.saysWhere;
    if (!RIDplace.on(x.serial)) return 'Puts it on your map. The map then opens on the area around it.' + (sends ? ' Switched off here, it still sends its location to your account.' : '');
    return whereLine(x) + (beside.has(x.serial) && tells() ? ' Your phone gives it to your account. Only the newest place is kept.' : sends ? ' It sends its location to your account by itself. Only the newest place is kept.' : '');
  }
  function whereLine(x) {
    const p = RIDplace.get(x.serial), c = heard.get(x.serial) || {}, mine = beside.has(x.serial);
    const near = p.phone && ` The drone detector is within about ${Math.ceil(p.acc * 3.28084 / 50) * 50} ft of that spot.`;
    const was = !p.at ? '' : near ? ` The map shows ${mine ? 'your phone’s location instead' : `where a phone near it was ${ago(p.at)}`}.${near}` : ` The map shows where it was ${ago(p.at)}.`;
    if (!linked(x) && !viaCloud(x)) return p.at ? 'Not connected.' + was : 'It shows once the drone detector is connected.';
    const lost = gps(x);
    if (lost) return `${lost === 'none' ? 'No' : 'Weak'} GPS signal right now. It needs a clear view of the sky.` + was;
    return near ? was.trim() : p.at ? `On your map, as of ${ago(p.at)}.` : c.quiet ? 'It hasn’t said where it is yet. This phone keeps asking.' : 'Asking it where it is…';
  }
  // ---------- right after pairing: the way to its drones from anywhere, one step at a time (plan-12)
  let offer = '';   // the one paired a moment ago, until "Not now" or until every step is done
  const OK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
  /** The step it is at: 0 sign in, 1 add it, 2 the cloud plan. -1: nothing here for this user to do. */
  function nextStep(x) {
    if (!cloud || !x.link || x.link.addr !== offer) return -1;
    if (!signedIn()) return 0;
    if (!canChange()) return -1;
    return !x.acct ? 1 : !planned(x) && cloud.choosePlan() ? 2 : -1;
  }
  function nextHtml(x) {
    const at = nextStep(x); if (at < 0) return '';
    const o = at === 2 && cloud.planOffer(x.serial), free = !!o && o.days > 0;   // what the plan costs, and the free days this one still has
    const steps = ['Sign in', 'Add it', ...(signedIn() && !cloud.choosePlan() ? [] : ['Cloud plan'])], later = btn('later', at === 2 ? 'Only Bluetooth' : 'Not now');
    const row = steps.map((s, i) => `<li class="${i < at ? 'done' : i === at ? 'on' : ''}"${i === at ? ' aria-current="step"' : ''}><i>${i < at ? OK : i + 1}</i>${s}</li>`).join('');
    const body = at === 1 ? addHtml(x, later)
      : at ? `<div class="set-sub">It’s in your account. ${o ? `The cloud plan is ${free ? `free for ${o.days} days, then ` : ''}${o.month} a month or ${o.year} a year.` : 'The last step is a cloud plan. The next page shows what it gives you and what it costs.'} Without it you get its drones only while this phone is near it.</div>${buttons(btn('plan', free ? `Start ${o.days} days free` : 'See the cloud plan', 'primary'), later)}`
      : `<div class="set-sub">It’s paired, and this phone gets its drones whenever it is near. With an account and a cloud plan you also see them from anywhere. A new drone detector gets its first 30 days free.</div>${buttons(btn('signin', 'Sign in', 'primary'), later)}`;
    return card(`<form class="set-key" data-dd-form="mine"><div class="set-name">See its drones from anywhere</div><ol class="nx">${row}</ol>${body}</form>`);
  }
  /** Putting a paired one in the account, with what stands in the way of it. */
  function addHtml(x, more = '') {
    if (!ui.all) return ui.note ? bad(ui.note) + buttons(btn('again', 'Try again'), more) : '<div class="set-sub">Looking…</div>';
    if (!x.serial) return `<div class="set-sub">Not in your account. You can add it here once it has connected to this phone.</div>${buttons(more)}`;
    return `<div class="set-sub">Not in your account. Add it to see what it hears from anywhere. The code is printed on its label, next to the QR code.</div>${codeField()}${bad(say.code)}
        <div class="set-buttons"><button class="btn primary"${say.busy ? ' disabled' : ''}>${say.busy === 'add' ? 'Adding…' : more ? 'Add it' : 'Add it to your account'}</button>${more}</div>`;
  }
  function accountHtml(x) {
    let h = '';
    if (cloud && nextStep(x) < 0) {
      let t;
      if (!signedIn()) t = signInHtml('Sign in to add it to your account and see what it hears from anywhere.');
      else if (x.acct) t = `<div class="set-sub">${!planned(x) ? 'In your account. ' + (hasPlan() ? NOT_COVERED : NO_PLAN) + choosePlan() : canChange() ? 'In your account. Everyone in the account sees what it hears, from anywhere.' : `In your account. ${NOT_YOU}`}</div>`;
      else if (ui.all && !canChange()) t = '<div class="set-sub">Not in your account. An owner or admin of this account can add it.</div>';
      else t = addHtml(x);
      h += card(`<form class="set-key" data-dd-form="mine"><div class="set-name">Your account</div>${t}</form>`);
    }
    if (!x.link && phone()) h += card(`<div class="set-key"><div class="set-name">This phone</div><div class="set-sub">Not paired. Pair it to get its drones over Bluetooth, with no cell signal.</div>${buttons(btn('add', 'Pair it with this phone'))}</div>`);
    return h;
  }

  const PARTS = { main: [['#my-detectors', mainHtml]], mine: [['#mine-list', mineHtml]], add: [['#add-pair', pairHtml], ['#add-code', codeHtml]],
    hh: [['#hh-top', topHtml], ['#hh-next', nextHtml], ['#hh-settings', settingsHtml], ['#hh-more', moreHtml], ['#hh-account', accountHtml],
      ['#hh-delete', x => mayDelete(x) ? buttons(btn('delete', 'Delete this drone detector', say.busy === 'delete' ? 'danger off' : 'danger')) : '']] };
  let onPage = '';
  function draw() {
    const page = set.page(), x = page === 'hh' ? one() : null;
    if (page !== onPage) turned(page);
    if (page === 'hh' && !x) { if (!signedIn() || ui.all || ui.note) set.back(); return; }   // deleted, here or on another phone
    if (x) set.title(x.name);
    if (x ? linked(x) : page === 'mine' && paired().some(l => l.state === 'approved')) newest.look(x ? 3600e3 : 6 * 3600e3);
    if (page === 'add' && pairing) { const l = paired().find(l => l.addr === pairing); if (l) { pairing = ''; offer = l.addr; return openOne(l.key, l.addr, true); } }
    for (const [box, html] of PARTS[page] || []) put($(box), html(x));
    drawWifi();
  }
  /** Another page of Settings: the add page looks for drone detectors only while it is open. */
  function turned(page) {
    if (onPage === 'add') { pairing = ''; ui.addNote = ''; if (phone()) call('handheldPick', false); }
    if (page === 'add') { ui.addNote = (phone() || {}).note || ''; say = { note: '', beep: '', busy: '' }; ui.form = {}; look(); }   // that note goes when the phone starts looking
    if (['main', 'mine', 'hh'].includes(page) && signedIn() && Date.now() - ui.at > 15000) loadList();
    onPage = page; hold = 0; turn++;
  }
  const look = () => { if (phone()) call('handheldPick', true); };
  function openOne(key, addr = '', swap = false) {
    sel = { key, addr }; say = { note: '', beep: '', busy: '' }; ui.form = {}; ui.settings = null; ui.asked = new Set(); want.clear(); asking++; turn++; hold = 0;
    if (swap) set.swap('hh'); else set.open('hh');
    draw(); loadSettings();
  }

  // ------------------------------------------------------------------ what it asks the cloud
  async function loadList() {
    const mine = ui;
    if (!signedIn()) return;
    try {
      const all = await cloud.ask('handhelds.list'); if (mine !== ui) return;
      for (const d of all) if (ui.all && d.cloud && !ui.all.some(o => o.serial === d.serial && o.cloud)) { justOn.add(d.serial); sinceRefused(d.serial, false); }
      Object.assign(ui, { all, at: Date.now(), note: '' });
      const gone = s => !all.some(d => d.serial === s) && !paired().some(l => l.serial === s);   // out of the account
      for (const s of RIDlive.list()) if (gone(s)) RIDlive.set(s, true);
      RIDalerts.drop(gone); RIDalerts.draw();
      for (const s of RIDplace.known()) if (gone(s)) RIDplace.drop(s);
      for (const x of every()) if (canPlace(x)) { RIDplace.add(x.serial, x.name); RIDplace.name(x.serial, x.name); }
    } catch (e) { if (mine === ui) ui.note = why(e); }
    if (mine === ui) { draw(); locate(); }
  }
  // ---------- where they are (manage-13): all but the ones switched off are asked while the app is open, over Bluetooth and through the cloud,
  //            every few seconds on the go. One that this phone hears over Bluetooth is left out of the looks through the cloud, but for one a minute.
  const heard = new Map(), asks = new Map(), went = new Map(), byPhone = new Set(), fixed = p => p.fix >= 2 && Number.isFinite(p.lat) && Number.isFinite(p.lon);
  /** Over Bluetooth it is next to the phone. Farther off than a truck gets from the phone's own last spot, its GPS is wrong (manage-16). */
  function nextToMe(p) {
    const me = state().me; if (!me || !Number.isFinite(me.lat) || !Number.isFinite(me.lon)) return true;
    return RIDplace.metres(me, p) <= 1000 + (me.acc || 0) + 50 * ((me.age || 0) + Math.abs(Date.now() / 1000 - p._t));
  }
  /** How its GPS does right now: 'none', no signal, 'weak', too little to trust, or '' (manage-16). */
  function gps(x) {
    const c = heard.get(x.serial) || {}, p = linked(x) && x.link.position;
    if (p && !fixed(p)) return ((x.link.hb || {}).gnss || {}).fix >= 2 ? 'weak' : 'none';   // it has a fix, but doesn't trust it (cloud-17)
    if (p) return RIDplace.good(p.h_acc_m) && nextToMe(p) ? '' : 'weak';
    return c.noFix ? 'none' : c.weak ? 'weak' : '';
  }
  // One linked to this phone whose GPS has no place to trust is where this phone is (manage-17): those (`beside`), and what the cloud was told of them.
  const beside = new Set(), told = new Map(), ours = s => !ui.all || ui.all.some(d => d.serial === s);
  let toldAt = 0;
  const tells = () => signedIn() && hasPlan() && cloud.keepsPlaces();
  /** Where this phone is, if it knows that well enough now. `acc`: how far from there one linked to it by Bluetooth can be. */
  function myPlace() {
    const { me, t } = state(); if (!me || document.hidden || !(me.acc > 0 && me.acc <= ME_M)) return null;
    const ms = (me.age || 0) * 1000 + Math.max(0, Date.now() - t * 1000);
    return ms <= ME_MS ? { lat: me.lat, lon: me.lon, acc: Math.round(me.acc + REACH_M), at: Date.now() - ms, moving: me.speed >= DRIVE } : null;
  }
  function tellNear(serials) {
    const list = serials.filter(s => beside.has(s)), me = list.length && tells() && myPlace(); if (!me) return {};
    toldAt = Date.now();
    return { near: list.map(serial => {
      const { lat, lon, acc, at } = RIDplace.get(serial); told.set(serial, lat + ',' + lon);
      return { serial, lat, lon, acc, ageMs: Math.min(60000, Math.max(0, Math.round(Date.now() - at))), moving: me.moving };
    }).slice(0, 10) };
  }
  let seek = 0, driving = false;
  async function locate(tries = FIRST_TRIES, again = false) {
    const mine = ++seek, serials = RIDplace.list().filter(s => ours(s) && !(again && byPhone.has(s))).slice(0, 500);
    if (!signedIn() || !hasPlan() || !serials.length || document.hidden) return;
    const next = (ms, tries = TRIES) => setTimeout(() => { if (mine === seek) locate(tries, true); }, ms);
    let got; try { got = await cloud.tell('handhelds.locate', { serials, ...tellNear(serials) }); } catch (e) { if (mine === seek) next(FAR_MS[driving ? 'go' : 'still']); return; }
    if (mine !== seek) return;
    for (const p of got) {
      if (!byPhone.has(p.serial)) RIDplace.put(p.serial, p);
      RIDplace.count(p.serial, p.farthestM); heard.set(p.serial, { noFix: p.noFix, weak: !!p.weak, quiet: !p.waiting && !p.at });
    }
    draw();
    const far = got.filter(p => !byPhone.has(p.serial)); driving = far.some(p => p.going);
    if (tries && far.some(p => p.waiting)) next(FAR_MS.answer, tries - 1); else next(driving ? FAR_MS.go : FAR_MS.still);
  }
  /** Over Bluetooth it doesn't say whether it is moving: it is for a minute after every 25 m. */
  function onTheMove(serial, p) {
    const w = went.get(serial);
    if (p && (!w || RIDplace.metres(w, p) > GO_M)) went.set(serial, { lat: p.lat, lon: p.lon, at: w ? Date.now() : 0 });
    return !!w && Date.now() - went.get(serial).at < LIST_MS;
  }
  function nearby() {   // with no cell signal too
    const now = Date.now(), here = new Set(), me = myPlace();
    beside.clear();
    for (const x of every()) if (x.link) switchOn(x);
    for (const l of paired()) {
      if (l.lastAck && l.lastAck.cmd === 'settings.set') setAck.set(l.addr, l.lastAck);
      if (canPlace({ serial: l.serial, link: l })) RIDplace.add(l.serial, l.name);
      if (!RIDplace.on(l.serial)) continue;
      const p = l.position, at = p ? p._t * 1000 : 0, right = !!p && fixed(p) && nextToMe(p), sure = right && RIDplace.good(p.h_acc_m);
      const go = onTheMove(l.serial, sure ? p : null), up = l.state === 'approved';
      if (right) RIDplace.put(l.serial, { lat: p.lat, lon: p.lon, at, acc: p.h_acc_m, going: go });
      const answers = up && p && now - at < LOST_MS.still + NEAR_MS.still;
      if (answers && me && !(right && RIDplace.sure(p.h_acc_m, go)) && RIDplace.near(l.serial, me)) beside.add(l.serial);
      if (answers && (sure || beside.has(l.serial))) here.add(l.serial);
      const st = state(), by = 'handheld:' + l.key;
      for (const d of st.drones || []) if (!d.demo && d.src && d.src[by] && st.t - d.src[by].last < 5) RIDplace.heard(l.serial, d);
      const asked = asks.get(l.serial) || { at: 0 }, due = (asked.t === at ? LOST_MS : NEAR_MS)[go ? 'go' : 'still'];
      if (!up || document.hidden || now - asked.at < due || now - held < HOLD_MS) continue;
      asks.set(l.serial, { at: now, t: at }); command({ link: l }, { cmd: 'position' });
    }
    const left = [...byPhone].some(s => !here.has(s));
    byPhone.clear(); for (const s of here) byPhone.add(s);
    const moved = [...beside].some(s => { const p = RIDplace.get(s); return ours(s) && told.get(s) !== p.lat + ',' + p.lon; });
    if (left || (moved && Math.abs(now - toldAt) >= TELL_MS && tells())) locate();   // out of reach of Bluetooth: from here on the cloud says where it is
  }
  function showPlace(serial, on) {
    const x = every().find(x => x.serial === serial);
    RIDplace.set(serial, on, x ? x.name : ''); heard.delete(serial); asks.delete(serial); went.delete(serial);
    if (on) { nearby(); locate(); set.home(); }
  }
  /** For the map: each one switched on, where it last said it was, and when (`at`). `old`: how long ago, once that is over 10 minutes, or 1 minute
   *  with too little GPS signal to say where it is now, which `lost` then says (manage-16). `from`: whose place that is, if not its own (manage-17). */
  function places() {
    const by = new Map(every().map(x => [x.serial, x]));
    return RIDplace.list().sort().map(s => {
      const p = RIDplace.get(s), x = by.get(s), age = Date.now() - p.at, late = age > OLD_MS, on = x ? linked(x) || viaCloud(x) : !late, g = x && on && age > (p.phone ? PHONE_SHOW_MS : LOST_SHOW_MS) ? gps(x) : '';
      return p.at ? { serial: s, name: x ? x.name : p.name || 'Drone detector', lat: p.lat, lon: p.lon, at: p.at, far: RIDplace.far(s), old: late || g ? ago(p.at) : '', on, lost: g && `Last known place, ${g === 'none' ? 'no' : 'weak'} GPS signal now`, from: p.phone && !g ? `Location from ${beside.has(s) ? 'your phone' : 'a phone near it'}` : '' } : null;
    }).filter(Boolean);
  }
  /** The cloud may still say where one is: the map waits for that before it opens on the phone's own spot. */
  const placeDue = () => signedIn() && hasPlan() && (ui.all ? RIDplace.list().some(s => !RIDplace.get(s).at && !heard.has(s)) : !ui.note);
  async function loadSettings() {
    const mine = asking, x = one();
    if (!x || !planned(x) || linked(x)) return;
    try { const s = await cloud.ask('handhelds.settings', { serial: x.serial }); if (mine === asking) { ui.settings = s; draw(); } } catch (e) { /* the next look gets it */ }
  }
  async function cloudSet(serial, key, v) {
    const mine = ++asking;   // only the newest answer counts
    ui.asked.add(key); say.note = '';
    try { const s = await cloud.tell('handhelds.setSettings', { serial, settings: { [key]: v } }); if (mine === asking) { ui.settings = s; want.clear(); } }
    catch (e) { if (mine === asking) { say.note = why(e); ui.asked.delete(key); want.clear(); await loadSettings(); } }
    draw();
  }
  async function beep(x) {
    if (linked(x)) return command(x, { cmd: 'beep', ms: 1000 });
    const mine = turn, serial = x.serial, tell = (t, busy = '') => { if (mine === turn) { say.beep = t; say.busy = busy; draw(); } };
    say.note = ''; tell('Asking it to beep…', 'beep');
    try {
      const { id } = await cloud.tell('handhelds.beep', { serial });
      for (let i = 0; i < BEEP_TRIES && mine === turn; i++) {
        await new Promise(r => setTimeout(r, 1000));
        const r = await cloud.ask('handhelds.beeped', { serial, id }).catch(() => ({}));
        if (r.answered) return tell(r.ok ? 'It beeped.' : 'It didn’t beep.');
      }
      tell('No answer. It may be out of coverage.');
    } catch (e) { tell(e.type === 'PRECONDITION_FAILED' ? 'The drone detector is offline, so it can’t beep now.' : why(e)); }
  }
  /** Into the account with the code on its label. From the add page its own page opens next. */
  async function addToAccount(form) {
    const f = new FormData(form), here = form.dataset.ddForm === 'mine' ? one() : null, get = k => String(f.get(k) || '').trim();
    ui.form = { serial: here ? here.serial : get('serial'), code: get('code'), name: here ? here.link.label || '' : get('name') };
    say.busy = 'add'; say.note = say.code = ''; draw();
    const mine = turn, { serial, code, name } = ui.form;
    try { await cloud.tell('handhelds.add', { serial, code, ...(name ? { name } : {}) }); }
    catch (e) {
      if (mine !== turn) return;
      const t = { BAD_REQUEST: 'That code doesn’t match a drone detector. Check it and try again.', CONFLICT: 'This drone detector belongs to another account. Its owner must remove it first.',
        TOO_MANY_REQUESTS: 'Too many wrong codes. Try again tomorrow.' }[e.type] || why(e);
      say.busy = ''; say[here ? 'code' : 'note'] = t;
      return draw();
    }
    await loadList();
    if (mine !== turn) return;
    ui.form = {}; say.busy = '';
    const d = (ui.all || []).find(d => d.serial.toUpperCase() === serial.toUpperCase());
    if (here) { loadSettings(); draw(); } else if (d) openOne(d.serial, '', true); else set.back();
  }
  async function rename(x) {
    const own = !x.acct, typed = prompt(own ? 'Name this drone detector (empty for its own name)' : 'Name this drone detector', x.name);
    if (typed == null) return;
    const name = typed.trim().slice(0, 40);
    if (name === x.name || (!name && !own)) return;
    say.note = '';
    if (!own) try { await cloud.tell('handhelds.rename', { serial: x.serial, name }); x.acct.name = name; } catch (e) { say.note = why(e); return draw(); }
    if (x.link) call('handheldRename', x.link.addr, name);
    draw();
  }
  async function remove(x) {
    const out = !!x.acct && canChange();   // it leaves the account too, for everyone
    if (!confirm(out ? `Delete ${x.name}? It comes ${x.link ? 'off this phone and ' : ''}out of your account, for everyone in it.${cloud.planLeaving(x.serial)} Anyone with its label code can then add it.`
      : `Delete ${x.name} from this phone? ${x.acct ? 'It stays in the account. ' : ''}To use it here again, hold its pair button for 5 seconds and add it again.`)) return;
    say.note = '';
    if (out) {
      say.busy = 'delete'; draw();
      try { await cloud.tell('handhelds.remove', { serial: x.serial }); }
      catch (e) { say.busy = ''; if (e.type !== 'NOT_FOUND') { if (set.page() === 'hh') say.note = why(e); else ui.note = why(e); return draw(); } }
      say.busy = ''; ui.all = ui.all.filter(d => d.serial !== x.serial);
    }
    if (x.link) call('handheldForget', x.link.addr);
    if (x.serial && !(x.acct && !out)) { RIDlive.set(x.serial, true); RIDplace.drop(x.serial); RIDalerts.drop(s => s === x.serial); }
    if (set.page() === 'hh' && sel && sel.key === x.key) { sel = null; set.back(); }
    hold = 0; draw(); if (out) loadList();
  }
  /** One of `flights` as the app's own replay takes it (app.js), or null when the drone never sent its position. */
  async function track(f) {
    const pts = [], pil = [];
    for (const p of await cloud.ask('drones.track', { flightId: f.flightId })) {
      const t = p.at / 1000, q = pil[pil.length - 1];
      if (p.pilotLat != null && p.pilotLon != null && (!q || q[1] !== p.pilotLat || q[2] !== p.pilotLon)) pil.push([t, p.pilotLat, p.pilotLon]);
      if (p.lat != null && p.lon != null) pts.push([t, p.lat, p.lon, p.height, p.altGeo, p.speed, p.vspeed, p.dir, p.rssi]);
    }
    return pts.length ? RIDrp.flight({ id: f.droneId || f.mac || f.flightId, pil, meta: { serial: f.serial, MAC: f.mac || undefined } }, pts) : null;
  }

  // ------------------------------------------------------------------ light, buzzer, beep (hand-18, hand-21, manage-7)
  // Over Bluetooth the light follows at once. The drone detector saves every setting to its flash, so the moves go at most one
  // per 200 ms, the buzzer waits for the tapping to stop, and then beeps at its new loudness (silent at 0 %).
  const timers = {}; let ledAt = 0;
  function change(x, key, v) {
    want.set(key, { v, at: Date.now() }); paint(key, v); clearTimeout(timers[key]);
    const over = linked(x);
    const send = () => {
      if (!over) return cloudSet(x.serial, key, v);
      if (key === 'led_pct') ledAt = Date.now();
      held = Date.now(); command(x, { cmd: 'settings.set', settings: { [key]: v } });
      if (key === 'buzzer_pct' && v > 0) command(x, { cmd: 'beep', ms: 300 });
    };
    const wait = key === 'beep_new' ? 0 : !over ? 600 : key === 'led_pct' ? ledAt + 200 - Date.now() : 250;
    if (wait <= 0) send(); else timers[key] = setTimeout(send, wait);
  }
  function paint(key, v) {   // in place, so the finger keeps its button
    const r = $(`#hh-settings [data-dd-row="${key}"]`); if (!r) return;
    r.querySelector('.dd-value').textContent = v + '%'; const i = r.querySelector('input'); i.value = v; i.style.setProperty('--v', v + '%');
    for (const b of r.querySelectorAll('[data-dd-step]')) b.disabled = +b.dataset.ddStep < 0 ? v <= 0 : v >= 100;
    $('#hh-settings').was = null;
  }

  // ------------------------------------------------------------------ taps
  const box = $('#settings .modal-body');
  const ACTS = {
    all: () => set.open('mine'), add: () => { set.open('add'); draw(); }, again: loadList, look, allow: () => call('allowDetector'),
    signin: () => cloud.signIn(() => { set.back(); draw(); loadList(); }),
    rename, beep, delete: remove, connect: x => call('handheldConnect', x.link.addr), net: x => connect(x), wifi: x => openWifi(x),
    past: x => { set.hide(); window.RIDpast.open({ by: x.serial, back: () => { set.show(); draw(); } }); },
    'upd-now': x => { const o = newest.of(x.link).offer; if (o) newest.send(x.link, o); },
    'upd-pick': x => call('hhUpdatePick', x.link.addr), 'upd-go': x => call('hhUpdateStart', x.link.addr), 'upd-cancel': x => call('hhUpdateCancel', x.link.addr),
    plan: x => cloud.choosePlan()(x && x.serial ? [x.serial] : null), later() { offer = ''; },
    sw() { const n = Date.now(); taps = n - tapAt < 1500 ? taps + 1 : 1; tapAt = n; if (taps >= 5) files = true; },
  };
  box.addEventListener('click', e => {
    if (e.target.closest('.dd-live')) return;   // its switch, not its row
    const at = q => e.target.closest(q), pick = at('[data-dd-pick]'), step = at('[data-dd-step]'), act = at('[data-dd]'), row = at('[data-dd-one]');
    if (!pick && !step && !act && !row) return;
    haptic();
    if (step) {
      const x = one(), s = x && (settingsOf(x) || []).find(s => s.key === step.dataset.key);
      if (s) change(x, s.key, Math.max(0, Math.min(100, +s.value + +step.dataset.ddStep)));
      return;
    }
    hold = 0;
    if (pick) { pairing = pick.dataset.ddPick; ui.addNote = ''; call('handheldConnect', pairing); }
    else if (row) openOne(row.dataset.ddOne);
    else { const x = one(); ACTS[act.dataset.dd](x); }
    draw();
  });
  box.addEventListener('submit', e => { if (!e.target.dataset.ddForm) return; e.preventDefault(); if (!say.busy) addToAccount(e.target); });
  // Never redraw under a finger: the tap would be lost, or the slider would jump
  box.addEventListener('pointerdown', () => { hold = Date.now() + 60000; });
  for (const t of ['pointerup', 'pointercancel']) addEventListener(t, () => { if (hold) hold = Date.now() + 400; });
  box.addEventListener('input', e => {
    const r = e.target.closest('input[type=range][data-dd-set]'), x = r && one(); if (!x) return;
    if (r.dataset.ddSet === 'led_pct' && linked(x)) change(x, 'led_pct', +r.value); else { want.set(r.dataset.ddSet, { v: +r.value, at: Date.now() }); paint(r.dataset.ddSet, +r.value); }
  });
  box.addEventListener('change', e => {
    const l = e.target.closest('[data-dd-live]'), w = e.target.closest('[data-dd-place]'), s = e.target.closest('[data-dd-set]'), x = s && one();
    if (l) { RIDalerts.keep(); RIDlive.set(l.dataset.ddLive, l.checked); hold = Date.now() + 400; }   // let the switch slide first
    if (w) { hold = Date.now() + 400; showPlace(w.dataset.ddPlace, w.checked); }
    if (x) { hold = Date.now() + 400; change(x, s.dataset.ddSet, s.type === 'checkbox' ? s.checked : +s.value); }
  });

  // ------------------------------------------------------------------ one detector's Wi-Fi (spec wifi-1..6). The phone app runs the setup over
  // Bluetooth; the password typed here goes straight to the drone detector over the paired link and is not kept.
  const wifi = $('#hh-wifi'), wifiBody = $('#wifi-body');
  const LOCK = '<svg class="lock" viewBox="0 0 24 24"><rect x="5" y="11" width="14" height="10" rx="2" fill="currentColor"/><path d="M8 11V8a4 4 0 0 1 8 0v3" stroke="currentColor" stroke-width="2" fill="none"/></svg>';
  let wifiAddr = '', wifiPick = null, wifiAt = 0, wifiWaits = false;   // wifiWaits: opened with no Bluetooth link yet
  /** What it takes to get the link the search needs. */
  const REACH = { 'bluetooth-off': 'Turn on this phone’s Bluetooth.', 'no-permission': IOS ? 'Allow Bluetooth for Drone Detector Pro in the iPhone’s Settings.' : 'Allow Nearby devices for Drone Detector Pro in the phone’s settings.',
    'no-location': 'Allow Location for Drone Detector Pro in the phone’s settings.', 'location-off': 'Turn on this phone’s Location.', 'no-bluetooth': 'This phone has no Bluetooth.', 'old-app': 'Update the app.',
    full: 'This phone is connected to as many drone detectors as its Bluetooth can hold.' };
  const wifiOpen = () => !wifi.classList.contains('hidden');
  function openWifi(x) { wifiAddr = x.link.addr; wifiAt = Date.now(); wifiPick = null; wifiBody.was = null; wifiWaits = !linked(x); if (!wifiWaits) call('wifiOpen', wifiAddr); wifi.classList.remove('hidden'); drawWifi(); }
  function closeWifi() { if (!wifiOpen()) return false; wifi.classList.add('hidden'); if (!wifiWaits) call('wifiClose', wifiAddr); return true; }
  wifi.addEventListener('click', e => { if (e.target === wifi || e.target.closest('[data-close]')) closeWifi(); });
  function drawWifi() {
    if (!wifiOpen()) return;
    if (document.activeElement && document.activeElement.id === 'wifi-pw') return;   // never wipe a password being typed
    const h = paired().find(l => l.addr === wifiAddr) || {}, w = h.wifi || {}, saved = (h.wifiList && h.wifiList.saved) || [], conn = h.wifiList && h.wifiList.connected, nets = w.networks || [];
    if (wifiWaits && linked({ link: h })) { wifiWaits = false; wifiAt = Date.now(); call('wifiOpen', wifiAddr); }   // it connected: the search starts
    if ((w.state || 'idle') === 'idle' && Date.now() - wifiAt < 2500) w.state = 'opening';   // the phone hasn't answered yet
    const msg = (t, c = '') => `<div class="wifi-msg ${c}">${esc(t)}</div>`;
    let html = '';
    if (wifiWaits) {
      const go = !REACH[h.state] || h.state === 'full';
      html = msg('This drone detector isn’t connected to this phone over Bluetooth, and the search needs that.') + `<div class="set-sub">${REACH[h.state] || 'Switch it on and stand within a few steps of it, with this phone’s Bluetooth on.'}${h.state === 'no-bluetooth' ? '' : ' The search starts by itself once it connects.'}</div>`
        + (go ? `<div class="set-buttons"><button class="btn primary" data-wifi="connect"${h.state === 'connecting' ? ' disabled' : ''}>${h.state === 'connecting' ? 'Connecting…' : 'Connect now'}</button></div>` : '');
      if (wifiBody.was !== html) wifiBody.innerHTML = wifiBody.was = html;
      return;
    }
    if (w.state === 'opening') html += msg("Opening the drone detector's Wi-Fi setup…");
    if (w.state === 'scanning') html += msg('Looking for networks the drone detector can hear…');
    if (w.state === 'error') html += msg(w.error || 'Something went wrong.', 'bad');
    if (w.state === 'joining') html += msg(`Joining ${w.joining || ''}…`);
    if (w.state === 'done' && w.result) html += msg(w.result, /^Connected/.test(w.result) ? 'good' : 'bad');
    if (saved.length) html += `<div class="sh-section">Saved on the drone detector</div><div class="hh-list">` + saved.map(n =>
      `<div class="hh-row"><b>${esc(n.ssid)}${n.ssid === conn ? '<div class="set-sub">Connected</div>' : ''}</b><span><button class="btn" style="height:32px;padding:0 12px;font-size:13px" data-wifi-forget="${esc(n.ssid)}">Forget this network</button></span></div>`).join('') + '</div>';
    if (wifiPick) {
      const n = nets.find(x => x.ssid === wifiPick) || { ssid: wifiPick, lock: true };
      html += `<div class="sh-section">${esc(n.ssid)}</div>` + (n.lock ? '<input id="wifi-pw" class="wifi-pw" type="password" placeholder="Wi-Fi password" autocomplete="off" autocapitalize="off" spellcheck="false">' : '<div class="set-sub">Open network: no password.</div>') +
        '<div class="set-buttons"><button class="btn" data-wifi="back">Back</button><button class="btn primary" data-wifi="join">Join</button></div>';
    } else if (w.state === 'list' || w.state === 'done' || nets.length) {
      html += '<div class="sh-section">Networks the drone detector hears</div><div class="hh-list">' +
        (nets.length ? nets.map(n => `<button class="hh-row" data-wifi-pick="${esc(n.ssid)}"><b>${n.lock ? LOCK : ''}${esc(n.ssid)}</b><span>${bars(n.rssi)}</span></button>`).join('')
          : '<div class="set-sub">No 2.4 GHz networks in reach of the drone detector.</div>') + '</div><div class="set-buttons"><button class="btn" data-wifi="rescan">Search for networks</button></div>';
    } else if (w.state === 'error' || w.state === 'idle') html += '<div class="set-buttons"><button class="btn" data-wifi="retry">Try again</button></div>';
    if (wifiBody.was === html) return;
    wifiBody.innerHTML = wifiBody.was = html;
    if (wifiPick) setTimeout(() => { const p = $('#wifi-pw'); if (p) p.focus(); }, 50);
  }
  wifiBody.addEventListener('click', e => {
    const p = e.target.closest('[data-wifi-pick]'), f = e.target.closest('[data-wifi-forget]'), b = e.target.closest('[data-wifi]');
    if (!p && !f && !b) return;
    haptic();
    if (p) wifiPick = p.dataset.wifiPick;
    else if (f) {
      const to = { link: { addr: wifiAddr } };
      if (confirm(`Forget ${f.dataset.wifiForget} on the drone detector?`)) { command(to, { cmd: 'wifi.forget', ssid: f.dataset.wifiForget }); setTimeout(() => command(to, { cmd: 'wifi.list' }), 600); }
    } else {
      const a = b.dataset.wifi;
      if (a === 'rescan') call('wifiRescan', wifiAddr);
      else if (a === 'retry') call('wifiOpen', wifiAddr);
      else if (a === 'connect') call('handheldConnect', wifiAddr);
      else if (a === 'join') { const pw = $('#wifi-pw'); call('wifiJoin', wifiAddr, wifiPick, pw ? pw.value : ''); if (pw) pw.value = ''; }
      wifiPick = a === 'back' || a === 'join' ? null : wifiPick;
      if (document.activeElement) document.activeElement.blur();
    }
    wifiBody.was = null; drawWifi();
  });

  const looking = () => !!set.page() && !document.hidden;
  setInterval(() => { if (set.page() || onPage) draw(); }, 1000);
  setInterval(() => { if (!document.hidden && set.page() !== 'add') loadList(); }, LIST_MS);   // the header needs it on the map too
  document.addEventListener('visibilitychange', () => { if (document.hidden) return RIDplace.flush(); if (Date.now() - ui.at > 15000) loadList(); else locate(); });
  setInterval(() => { if (looking() && set.page() === 'hh' && (!ui.settings || ui.settings.some(s => s.waitingFor != null))) loadSettings(); }, WAIT_MS);

  return {
    /** cloud.js: { ask, tell, signedIn, hasPlan, offline, canChange, look, signIn(then) } */
    cloud(c) { cloud = c; draw(); },
    /** Called with every state from the phone app. */
    tick() { paired().forEach(newest.watch); nearby(); draw(); },
    /** Where our update server is, from cloud.js. */
    updatesFrom(address) { newest.from(address); draw(); },
    places, placeDue,
    /** Every drone detector here, linked to this phone or in the account: for the Notifications page. */
    called,
    mine: () => every().filter(x => x.serial).map(x => ({ serial: x.serial, name: x.name })),
    /** The whole list, from the map's "Live view is off" note. */
    open() { set.open('main'); set.open('mine'); draw(); },
    /** The page of one of them (alert-22 to alert-24). */
    show(serial) { set.open('main'); openOne(serial); },
    /** Their role in the account, or being signed in, may have changed. */
    changed() { if (signedIn() && !ui.all) loadList(); draw(); },
    closeWifi, reach, goingOnline,
    /** For "Past flights" (app.js): the account's drone detectors, and the flights they sent to the cloud. */
    ready: () => signedIn() && hasPlan(), list: () => ui.all || [], load: loadList,
    flights: (serial, drone, before) => cloud.ask('drones.history', { limit: 100, ...(serial ? { serial } : {}), ...(drone ? { drone } : {}), ...(before ? { before } : {}) }),
    track, paths: (flightIds, near) => cloud.ask('drones.paths', { flightIds, ...(near ? { near } : {}) }),
    /** Signed out: nothing of the account stays on the screen or in memory. */
    forget() {
      for (const s of RIDplace.known()) if (!paired().some(l => l.serial === s)) RIDplace.drop(s);
      offSince.clear(); triedAt.clear(); justOn.clear(); inCloud.clear(); for (const s of Object.keys(refused)) sinceRefused(s, false);
      heard.clear(); seek++; ui = fresh(); say = { note: '', beep: '', busy: '' }; turn++; asking++; hold = 0; offer = ''; draw();
    },
  };
})();
