/* Drone Lookout - the names people give the drones they hear ("Neighbor’s drone"), by the serial number the drone sends (spec name-a-drone.md).
   Signed in, the names belong to the account: a change shows at once and goes to the cloud as soon as there is signal.
   Signed out, they stay on this phone, and go along into the account it signs in to. cloud.js calls sync() and forget(). */
'use strict';
window.RIDnames = (function () {
  const KEY = 'rid.names', MAX = 40, A = window.Android;
  const none = () => ({ acct: null, v: null, names: {}, todo: {} });   // todo: changes the cloud doesn't have yet ('' takes the name off)
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);    // a drone sends whatever serial number it likes, also "constructor"
  let s = none(), cloud = null, may = true, busy = false, told = null, then = () => { };
  try { s = { ...none(), ...JSON.parse(localStorage.getItem(KEY)) }; } catch (e) { }

  const of = drone => !drone ? '' : own(s.todo, drone) ? s.todo[drone] : own(s.names, drone) ? s.names[drone] : '';
  /** The phone app has its own copy: for alerts, "Find in sky" and the Live Activity. An older one doesn't take it. */
  function tell() {
    const all = {};
    for (const drone of new Set([...Object.keys(s.names), ...Object.keys(s.todo)])) if (of(drone)) all[drone] = of(drone);
    const json = JSON.stringify(all);
    if (json === told) return;
    told = json;
    try { if (A && A.setNames) A.setNames(json); } catch (e) { console.error('setNames: ' + e.message); }
  }
  function changed() {
    try { if (s.acct || Object.keys(s.names).length) localStorage.setItem(KEY, JSON.stringify(s)); else localStorage.removeItem(KEY); } catch (e) { }
    tell(); then();
  }

  /** The account's names here, then this phone's changes there. */
  async function run(version) {
    if (busy || !cloud || !s.acct) return;
    busy = true;
    const mine = s;   // forget() starts a new one
    try {
      if (version !== undefined && version !== s.v) {
        const r = await cloud.ask('drones.names');
        if (mine !== s) return;
        s.names = Object.fromEntries(r.names.map(n => [n.drone, n.name])); s.v = r.version;
        if (s.fresh) for (const drone of Object.keys(s.todo)) if (own(s.names, drone)) delete s.todo[drone];   // the account already had a name for it
        delete s.fresh;
        changed();
      }
      if (s.fresh) return;
      if (!may) s.todo = {};
      for (let drone; (drone = Object.keys(s.todo)[0]) !== undefined;) {
        const name = s.todo[drone];
        let refused = null;
        try { await cloud.tell('drones.rename', { drone, name: name || null }); }
        catch (e) { if (!e.type || /^HTTP|^INTERNAL/.test(e.type)) throw e; refused = e; }
        if (mine !== s) return;
        if (!refused) { if (name) s.names[drone] = name; else delete s.names[drone]; }
        if (s.todo[drone] === name) delete s.todo[drone];   // not when it was changed again meanwhile
        changed();
        if (refused) alert(refused.type === 'CONFLICT' ? 'That name wasn’t saved: ' + refused.message : 'That name wasn’t saved. Only an owner or admin of this account can name drones.');
      }
    } catch (e) { /* no signal: again with the next look at the account */ } finally { busy = false; }
  }

  tell();   // the phone app follows this list, also after the page's storage was cleared
  return {
    MAX, of,
    /** app.js: what to draw again when a name changes. */
    onChange(f) { then = f; },
    may: () => may,
    /** Asks for the name of this drone. An empty one takes the name off. */
    ask(drone) {
      const was = of(drone), typed = prompt(was ? 'Rename this drone (empty takes the name off)' : 'Name this drone', was);
      if (typed == null) return;
      const name = typed.replace(/[\s\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, MAX).replace(/[\ud800-\udbff]$/, '').trim();
      if (name === was) return;
      if (s.acct) s.todo[drone] = name; else if (name) s.names[drone] = name; else delete s.names[drone];
      changed(); run();
    },
    /** After each look at the account. A cloud that doesn't keep names yet says nothing of them: they stay on this phone. */
    sync(c, me, canChange) {
      cloud = c; may = canChange;
      if (me.names === undefined) return;
      if (s.acct !== me.account) s = { ...none(), acct: me.account, todo: s.acct ? {} : s.names, fresh: true };   // names given signed out come along
      run(me.names);
    },
    /** Signed out, or in another account. */
    forget() { s = none(); cloud = null; may = true; changed(); },
  };
})();
