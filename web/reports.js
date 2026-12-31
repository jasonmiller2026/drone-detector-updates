/* "Report a problem" (spec report-a-problem.md): the phone saves a picture of the screen, what the app knows and today's log
   (MainActivity.kt saveReport, Report.swift). "Send" sends them to our cloud (cloud/src/reports.ts); with no signal it goes out
   later, by itself. Closing the box throws the report away. */
window.RIDreports = (function () {
  const box = document.querySelector('#report'), note = box.querySelector('textarea'), email = box.querySelector('input');
  const WIDE = 1000, PICTURE = 1.5e6, LOG = 2e5, EVERY = 5 * 60000;   // PICTURE and LOG: the most the cloud takes
  let api = null, mine = () => '', toast = () => { }, log = () => { }, open = '', busy = false;

  let list = [];   // sent with "Send", not yet with us: [{ id, name, at, note, email }]
  try { list = JSON.parse(localStorage.getItem('rid.reports')) || []; } catch (e) { }
  const keep = l => { list = l; try { localStorage.setItem('rid.reports', JSON.stringify(l)); } catch (e) { } };
  const forget = name => { if (window.Android && Android.reportDone) Android.reportDone(name); };

  /** The names of the Wi-Fi networks around stay on the phone. A drone's own "ssid" is part of what it broadcasts. */
  const known = s => s && { ...s, handhelds: JSON.parse(JSON.stringify(s.handhelds ?? null, (k, v) => k === 'wifiList' ? { connected: !!v.connected, saved: (v.saved || []).length } : k === 'ssid' || k === 'networks' ? undefined : v)) };

  /** Small enough to go out over a weak signal. */
  async function picture(name) {
    try {
      const r = await fetch(`/reports/${name}.jpg`, { cache: 'no-store' });
      if (!r.ok) return null;
      const im = await createImageBitmap(await r.blob()), k = Math.min(1, WIDE / im.width), c = document.createElement('canvas');
      c.width = Math.round(im.width * k); c.height = Math.round(im.height * k);
      c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
      for (const q of [.75, .5, .3]) { const b = c.toDataURL('image/jpeg', q).split(',')[1]; if (b && b.length <= PICTURE) return b; }
    } catch (e) { log('REPORT', 'no picture: ' + e.message); }
    return null;
  }
  /** true: we have it, or never will. false: try again later. */
  async function send({ id, name, at, note, email }) {
    const f = await fetch(`/reports/${name}.json`, { cache: 'no-store' }).catch(() => null);
    if (!f || !f.ok) { log('REPORT', `${name} is no longer on the phone`); return true; }
    const s = await f.json().catch(() => ({}));
    const r = await fetch(`${api}/report`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(60000),
      body: JSON.stringify({ id, at, note, email, app: String(s.app || '').slice(0, 80), phone: String(s.phone || '').slice(0, 120), picture: await picture(name), state: known(s.state) ?? null, log: String(s.log || '').slice(-LOG) }),
    });
    log('REPORT', `${name}: ${r.status}`);
    return r.ok || (r.status >= 400 && r.status < 429);
  }
  async function go(said) {
    if (busy || api === null || !list.length) return;
    busy = true;
    let sent = 0;
    try {
      const tried = new Set();
      for (let r; r = list.find(x => !tried.has(x.id));) {   // also one that came while another went out
        tried.add(r.id);
        if (await send(r)) { keep(list.filter(x => x.id !== r.id)); forget(r.name); sent++; }
      }
    } catch (e) { log('REPORT', 'not sent yet: ' + e.message); }
    busy = false;
    if (sent) toast('Thanks, we got your report.');
    else if (said) toast('Your report couldn’t go out yet. The app keeps trying by itself.', 6000);
  }

  box.addEventListener('click', e => { if (e.target === box || e.target.closest('[data-close]')) box.classList.add('hidden'); });
  new MutationObserver(() => { if (open && box.classList.contains('hidden')) { forget(open); open = ''; } }).observe(box, { attributeFilter: ['class'] });   // closed with ✕ or swiped away
  box.querySelector('form').addEventListener('submit', e => {
    e.preventDefault();
    if (!open) return;
    keep([...list, { id: crypto.randomUUID(), name: open, at: Date.now(), note: note.value.trim(), email: email.value.trim().toLowerCase() || null }]);
    open = '';
    box.classList.add('hidden');
    toast('Sending your report…', 60000);
    go(true);
  });
  window.addEventListener('online', () => go());
  setInterval(go, EVERY);

  return {
    set(o) { toast = o.toast; log = o.log; },
    /** cloud.js: where our cloud is, and who is signed in. */
    cloud(o) { api = o.api; mine = o.email; setTimeout(go, 15000); },
    /** The phone has saved it (RID.onReport). */
    open(name) { open = name; note.value = ''; email.value = mine() || ''; box.classList.remove('hidden'); },
  };
})();
