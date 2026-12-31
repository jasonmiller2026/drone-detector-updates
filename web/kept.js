/* Drone Detector Pro - a list everyone in an account shares, with a copy on this phone: the names of drones (names.js) and the areas (areas.js).
   Signed in, the list belongs to the account: a change shows at once and goes to the cloud as soon as there is signal.
   Signed out, it stays on this phone, and goes along into the account it signs in to. cloud.js calls sync() and forget(). */
'use strict';
/** key: where the phone keeps it. field: its name there, and the name of its version in the cloud's answer to "me".
    get(ask): { version, items } of the account. put(tell, k, v): one change; no v takes it away. refused(e): what to tell the user. */
window.RIDkept = function ({ key, field, get, put, refused, changed }) {
  const none = () => ({ acct: null, v: null, [field]: {}, todo: {} });   // todo: changes the cloud doesn't have yet (nothing or '' takes one away)
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);      // a drone sends whatever serial number it likes, also "constructor"
  let s = none(), cloud = null, may = true, busy = false;
  try { s = { ...none(), ...JSON.parse(localStorage.getItem(key)) }; } catch (e) { }

  const of = k => own(s.todo, k) ? s.todo[k] || undefined : own(s[field], k) ? s[field][k] : undefined;
  function save() {
    try { if (s.acct || Object.keys(s[field]).length) localStorage.setItem(key, JSON.stringify(s)); else localStorage.removeItem(key); } catch (e) { }
    changed();
  }

  /** The account's list here, then this phone's changes there. */
  async function run(version) {
    if (busy || !cloud || !s.acct) return;
    busy = true;
    const mine = s;   // forget() starts a new one
    try {
      if (version !== undefined && version !== s.v) {
        const r = await get(cloud.ask);
        if (mine !== s) return;
        s[field] = r.items; s.v = r.version;
        if (s.fresh) for (const k of Object.keys(s.todo)) if (own(s[field], k)) delete s.todo[k];   // the account already had this one
        delete s.fresh;
        save();
      }
      if (s.fresh) return;
      if (!may) s.todo = {};
      for (let k; (k = Object.keys(s.todo)[0]) !== undefined;) {
        const v = s.todo[k];
        let no = null;
        try { await put(cloud.tell, k, v || null); }
        catch (e) { if (!e.type || /^HTTP|^INTERNAL/.test(e.type)) throw e; no = e; }
        if (mine !== s) return;
        s.v = null;   // the next look fetches the list again: when somebody has undone this change, the version is the one from before it
        if (!no) { if (v) s[field][k] = v; else delete s[field][k]; }
        if (s.todo[k] === v) delete s.todo[k];   // not when it was changed again meanwhile
        save();
        if (no) alert(refused(no));
      }
    } catch (e) { /* no signal: again with the next look at the account */ } finally { busy = false; }
  }

  return {
    of, may: () => may, shared: () => !!s.acct,
    keys: () => [...new Set([...Object.keys(s[field]), ...Object.keys(s.todo)])].filter(k => of(k) !== undefined),
    /** No v takes it away. */
    set(k, v) {
      if (s.acct) s.todo[k] = v || ''; else if (v) s[field][k] = v; else delete s[field][k];
      save(); run();
    },
    /** After each look at the account. A cloud that doesn't keep this list yet says nothing of it: it stays on this phone. */
    sync(c, me, canChange) {
      cloud = c; may = canChange;
      if (me[field] === undefined) return;
      if (s.acct !== me.account) s = { ...none(), acct: me.account, todo: s.acct ? {} : s[field], fresh: true };   // what was made signed out comes along
      run(me[field]);
    },
    /** Signed out, or in another account. */
    forget() { s = none(); cloud = null; may = true; save(); },
  };
};
/** A name somebody typed, on one line. A character that was cut in half goes. */
window.RIDkept.tidy = (typed, max) => typed.replace(/[\s\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max).replace(/[\ud800-\udbff]$/, '').trim();
