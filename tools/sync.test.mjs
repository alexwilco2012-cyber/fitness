// Checks js/sync.js with a stand-in for GitHub and as many made-up devices as a test needs.
// tools/test.mjs runs this too.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

// Every device gets its own copy of the app's files and its own storage, clock, timers and page. The
// device's name travels in the address (?dev=…) and its own globals are put at the top of each file.
const devices = {};
const GLOBALS = ['localStorage', 'fetch', 'setTimeout', 'clearTimeout', 'Date', 'document', 'window'];
registerHooks({
  resolve(spec, ctx, next) {
    const found = next(spec, ctx), dev = ctx.parentURL && new URL(ctx.parentURL).searchParams.get('dev');
    return dev && found.url.startsWith('file:') && !found.url.includes('?') ? { ...found, url: `${found.url}?dev=${dev}` } : found;
  },
  load(url, ctx, next) {
    const dev = url.startsWith('file:') && new URL(url).searchParams.get('dev'), found = next(url, ctx);
    return dev ? { ...found, source: `const { ${GLOBALS.join(', ')} } = globalThis.__devices[${JSON.stringify(dev)}];${found.source}` } : found;
  },
});
globalThis.__devices = devices;

const settle = async () => { for (let i = 0; i < 200; i++) await null; await new Promise(go => { setImmediate(go); }); };
const b64 = text => Buffer.from(text, 'utf8').toString('base64');
const REPO = 'someone/data';

// GitHub, as far as this app uses it. `on(what, res)` can hold up, change or drop an answer.
function github(data) {
  const hub = {
    text: null, sha: null, n: 0, commits: [], log: [], repo: true, blobs: {}, on: null,
    set(text, message = 'by hand') {
      hub.text = typeof text === 'string' ? text : JSON.stringify(text);
      hub.sha = `sha${++hub.n}`; hub.blobs[hub.sha] = hub.text;
      hub.commits.unshift({ commit: { message } });
    },
    get data() { return JSON.parse(hub.text); },
    get puts() { return hub.log.filter(x => x === 'PUT').length; },
    async fetch(url, { method = 'GET', body, headers = {} } = {}) {
      const path = url.replace('https://api.github.com', '');
      const reply = (code, value) => ({ status: code, ok: code < 300, headers: { get: () => null }, json: async () => JSON.parse(value), text: async () => value, arrayBuffer: async () => new Uint8Array(Buffer.from(value, 'utf8')).buffer });
      const what = method === 'PUT' ? 'PUT' : path.includes('/commits') ? 'COMMITS' : path.includes('/git/blobs/') ? 'BLOB' : path.endsWith('/data.json') ? 'GET' : path;
      hub.log.push(what);
      const answer = () => {
        if (what === '/user') return reply(200, '{}');
        if (!hub.repo) return reply(404, '{}');
        if (what === `/repos/${REPO}`) return reply(200, '{}');
        if (what === 'COMMITS') return reply(200, JSON.stringify(hub.commits));
        if (what === 'BLOB') { assert.equal(headers.Accept, 'application/vnd.github.raw+json'); return reply(200, hub.blobs[path.split('/').pop()]); }
        if (what === 'GET') {
          if (hub.text == null) return reply(404, '{}');
          const big = hub.text.length > 1e6;
          return reply(200, JSON.stringify({ sha: hub.sha, size: hub.text.length, encoding: big ? 'none' : 'base64', content: big ? '' : b64(hub.text) }));
        }
        const sent = JSON.parse(body);
        if (sent.sha !== (hub.sha ?? undefined)) return reply(hub.text == null || sent.sha ? 409 : 422, '{}');
        hub.set(Buffer.from(sent.content, 'base64').toString('utf8'), sent.message);
        return reply(200, '{}');
      };
      return hub.on ? hub.on(what, answer, reply) : answer();
    },
  };
  if (data) hub.set(data);
  return hub;
}

let made = 0;
async function device(hub, { disk = new Map(), at = '2027-01-15T18:00:00', cfg = { repo: REPO, token: 'x' } } = {}) {
  const name = `d${++made}`, timers = new Map(), page = {}, win = {};
  let clock = new Date(at).getTime(), seq = 0;
  const RealDate = Date;
  if (cfg) disk.set('fit.sync', JSON.stringify(cfg));
  const env = devices[name] = {
    localStorage: {
      getItem: k => disk.get(k) ?? null, removeItem: k => d.closed || disk.delete(k),
      setItem: (k, v) => { if (d.closed || d.full?.(k, v)) throw new Error('QuotaExceededError'); disk.set(k, String(v)); },
    },
    fetch: (...a) => (d.closed ? new Promise(() => {}) : hub.fetch(...a)),
    setTimeout: (fn, ms) => { timers.set(++seq, { fn, at: clock + ms }); return seq; },
    clearTimeout: id => timers.delete(id),
    Date: class extends RealDate { constructor(...a) { super(...(a.length ? a : [clock])); } static now() { return clock; } },
    document: { visibilityState: 'visible', addEventListener: (e, fn) => { page[e] = fn; } },
    window: { addEventListener: (e, fn) => { win[e] = fn; } },
  };
  const d = {
    disk, timers, closed: false, full: null,
    // Time passes on this device: whatever was due in it happens, in order.
    async pass(ms) {
      const end = clock + ms;
      for (;;) {
        const [id, next] = [...timers].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0] || [];
        if (!next) break;
        timers.delete(id); clock = Math.max(clock, next.at); next.fn(); await settle();
      }
      clock = end; await settle();
    },
    async show(state) { env.document.visibilityState = state; page.visibilitychange?.(); await settle(); },
    async online() { win.online(); await settle(); },
    // The app is killed: nothing more it does counts. A new one opens on the same storage.
    async reopen() { d.closed = true; return device(hub, { disk, at: new RealDate(clock).toISOString(), cfg: null }); },
    tick(id, done = true, date = '2027-01-15') {
      const was = d.store.state.days[date]?.done || {}, now = { ...was };
      if (done) now[id] = true; else delete now[id];
      clock += 1000; d.store.put('days', { id: date, date, done: now });
    },
    done: (date = '2027-01-15') => Object.keys(d.store.state.days[date]?.done || {}).sort(),
  };
  const at_ = f => new URL(`../js/${f}?dev=${name}`, import.meta.url).href;
  d.store = await import(at_('store.js'));
  d.sync = await import(at_('sync.js'));
  return d;
}
const DAY = '2027-01-15';
const start = (more = {}) => ({ v: 1, settings: { t: 5, proteinMin: 150, budget: 100 }, days: { [DAY]: { id: DAY, date: DAY, done: { walk_am: true }, t: 10 } }, ...more });
// Two devices that have both synced once.
async function pair(more) {
  const hub = github(start(more)), a = await device(hub), b = await device(hub);
  await a.sync.syncNow(); await b.sync.syncNow();
  hub.log.length = 0;
  return { hub, a, b };
}

let passed = 0;
const test = async (name, fn) => { await fn(); passed++; console.log(`ok  ${name}`); };

await test('two devices tick different things on the same day: both stay', async () => {
  const { hub, a, b } = await pair();
  a.tick('gymsetup'); b.tick('checkin');
  await a.sync.syncNow(); await b.sync.syncNow(); await a.sync.syncNow();
  for (const x of [a.done(), b.done(), Object.keys(hub.data.days[DAY].done).sort()]) assert.deepEqual(x, ['checkin', 'gymsetup', 'walk_am']);
});
await test('it does not matter which device’s clock is wrong', async () => {
  const hub = github(start()), a = await device(hub, { at: '2027-01-15T18:00:00' }), b = await device(hub, { at: '2026-01-01T00:00:00' });
  await a.sync.syncNow(); await b.sync.syncNow();
  a.tick('gymsetup'); await a.sync.syncNow();
  b.tick('checkin'); await b.sync.syncNow(); await a.sync.syncNow();
  assert.deepEqual(a.done(), ['checkin', 'gymsetup', 'walk_am']);
  assert.deepEqual(b.done(), a.done());
});
await test('two different settings changed on two devices: both stay', async () => {
  const { hub, a, b } = await pair();
  a.store.setSettings({ budget: 80 }); b.store.setSettings({ proteinMin: 160 });
  await a.sync.syncNow(); await b.sync.syncNow(); await a.sync.syncNow();
  for (const s of [a.store.state.settings, b.store.state.settings, hub.data.settings]) {
    assert.deepEqual([s.budget, s.proteinMin, s.was], [80, 160, { proteinMin: [['2027-01-14', 150]] }]);
  }
});
await test('the same setting changed on two devices: the later change stays, whichever of them syncs last', async () => {
  for (const [first, second] of [[0, 1], [1, 0]]) {
    const { hub, a, b } = await pair(), both = [a, b];
    await a.pass(1000); a.store.setSettings({ budget: 80 });
    await b.pass(5000); b.store.setSettings({ budget: 60 });
    a.timers.clear(); b.timers.clear();
    await both[first].sync.syncNow(); await both[second].sync.syncNow(); await both[first].sync.syncNow();
    assert.deepEqual([hub.data.settings.budget, a.store.state.settings.budget, b.store.state.settings.budget], [60, 60, 60]);
  }
});
await test('a weight on one device and a waist on another for the same day: both stay', async () => {
  const { hub, a, b } = await pair();
  a.store.put('body', { id: DAY, date: DAY, weight: 100, waist: null });
  await b.pass(5000); b.store.put('body', { id: DAY, date: DAY, weight: null, waist: 95 });
  await a.sync.syncNow(); await b.sync.syncNow(); await a.sync.syncNow();
  for (const { [DAY]: r } of [hub.data.body, a.store.state.body, b.store.state.body]) assert.deepEqual([r.weight, r.waist], [100, 95]);
  // Put right on one and deleted later on the other: it goes.
  await a.pass(1000); a.store.put('body', { id: DAY, date: DAY, weight: 101, waist: 95 });
  await b.pass(9000); b.store.remove('body', DAY);
  await b.sync.syncNow(); await a.sync.syncNow(); await b.sync.syncNow();
  assert.deepEqual([hub.data.body[DAY].del, a.store.state.body[DAY].del, b.store.state.body[DAY].del], [true, true, true]);
});
await test('a tick here, then unticked elsewhere, stays unticked', async () => {
  const { a, b } = await pair();
  a.tick('gymsetup'); await a.sync.syncNow(); await b.sync.syncNow();
  assert.deepEqual(b.done(), ['gymsetup', 'walk_am']);
  b.tick('gymsetup', false); await b.sync.syncNow(); await a.sync.syncNow(); await b.sync.syncNow();
  assert.deepEqual([a.done(), b.done()], [['walk_am'], ['walk_am']]);
});
await test('something deleted on one device goes from the other, and nothing else does', async () => {
  const { hub, a, b } = await pair({ food: { f1: { id: 'f1', date: DAY, name: 'Soup', kcal: 200, protein: 10, t: 9 } } });
  a.store.remove('food', 'f1'); b.store.put('food', { id: 'f2', date: DAY, name: 'Toast', kcal: 90, protein: 3 });
  await a.sync.syncNow(); await b.sync.syncNow(); await a.sync.syncNow();
  assert.deepEqual([a, b].map(d => d.store.list('food').map(f => f.id)), [['f2'], ['f2']]);
  assert.equal(hub.data.food.f1.del, true);
});
await test('nothing changed on either side: nothing is saved or put in place, on the device or on GitHub', async () => {
  const { hub, a } = await pair(), was = a.store.state;
  await a.sync.syncNow(); await a.show('visible');
  assert.deepEqual(hub.log, ['GET', 'GET']);
  assert.equal(a.store.state, was, 'the app draws again only when this changes');
  assert.equal(a.sync.syncStatus().state, 'ok');
});
await test('the first run after the update has no base: newer settings elsewhere win, and nothing is lost', async () => {
  const hub = github(start({ settings: { t: 900, budget: 70, proteinMin: 150 }, food: { f1: { id: 'f1', date: DAY, name: 'Soup', kcal: 200, protein: 10, t: 9 } } }));
  const disk = new Map([['fit.v1', JSON.stringify(start({ settings: { t: 400, budget: 100 }, food: { f2: { id: 'f2', date: DAY, name: 'Toast', kcal: 90, protein: 3, t: 8 } } }))]]);
  const a = await device(hub, { disk });
  await a.sync.syncNow();
  assert.equal(a.store.state.settings.budget, 70);
  assert.deepEqual(Object.keys(hub.data.food).sort(), ['f1', 'f2']);
  assert.ok(disk.get('fit.base'));
});
await test('a different repo starts without the old base', async () => {
  // With the old base, the change here would win. Without it the newer settings do.
  const { hub, a } = await pair(), other = 'someone/else';
  a.store.setSettings({ budget: 80 });
  hub.on = (what, answer) => answer();
  const inner = hub.fetch; hub.fetch = (url, o) => inner(url.replace(other, REPO), o);
  hub.set(start({ settings: { t: 1e15, budget: 55, proteinMin: 150 } }));
  a.sync.setSyncCfg({ repo: other, token: 'x' }); await a.sync.syncNow();
  assert.equal(a.store.state.settings.budget, 55);
  assert.equal(JSON.parse(a.disk.get('fit.base')).repo, other);
});
await test('a change made during a sync is sent too, and "ok" waits for it', async () => {
  const { hub, a } = await pair(), seen = [];
  a.sync.onSync(s => seen.push([s.state, hub.data.days[DAY].done.checkin]));
  let once = true;
  hub.on = async (what, answer) => { const res = answer(); if (what === 'PUT' && once) { once = false; a.tick('checkin'); } return res; };
  a.tick('gymsetup'); await a.sync.syncNow();
  assert.deepEqual(Object.keys(hub.data.days[DAY].done).sort(), ['checkin', 'gymsetup', 'walk_am']);
  assert.deepEqual(seen, [['syncing', undefined], ['ok', true]]);
  await a.pass(10000);
  assert.equal(hub.puts, 2, 'the wait that the change started is over');
});
await test('two devices start an empty repo at once: nothing here has been compared yet, so the newer record counts', async () => {
  const hub = github(null), a = await device(hub), b = await device(hub);
  for (const d of [a, b]) d.store.setSettings({ budget: 100 });
  a.tick('gymsetup'); a.tick('checkin'); b.tick('gymsetup'); b.tick('checkin'); b.tick('checkin', false);
  let once = true;
  hub.on = async (what, answer) => { if (what === 'PUT' && once) { once = false; await b.sync.syncNow(); } return answer(); };
  await a.sync.syncNow(); await b.sync.syncNow();
  assert.deepEqual([a.done(), b.done()], [['gymsetup'], ['gymsetup']]);
});
await test('a change made while a save is on its way stays, when that save also brought something in', async () => {
  const { hub, a, b } = await pair();
  b.tick('bed'); await b.sync.syncNow();
  let once = true;
  hub.on = async (what, answer) => { const res = answer(); if (what === 'PUT' && once) { once = false; a.tick('checkin'); } return res; };
  a.tick('gymsetup'); await a.sync.syncNow(); await b.sync.syncNow();
  assert.deepEqual([a.done(), b.done()], [['bed', 'checkin', 'gymsetup', 'walk_am'], ['bed', 'checkin', 'gymsetup', 'walk_am']]);
});
await test('two goes at once share one sync, which looks again', async () => {
  const { hub, a } = await pair();
  await Promise.all([a.sync.syncNow(), a.sync.syncNow()]);
  assert.deepEqual(hub.log, ['GET', 'GET']);
});
await test('another device saves first (409): read again, join, and both stay', async () => {
  const { hub, a, b } = await pair();
  a.tick('gymsetup'); b.tick('checkin');
  let once = true;
  hub.on = async (what, answer) => { if (what === 'PUT' && once) { once = false; await b.sync.syncNow(); } return answer(); };
  await a.sync.syncNow();
  assert.deepEqual(Object.keys(hub.data.days[DAY].done).sort(), ['checkin', 'gymsetup', 'walk_am']);
  assert.equal(hub.log.includes('COMMITS'), false, 'a refusal is an answer, so there is nothing to look up');
});
await test('refused every time: three more goes, then it says so and keeps the change', async () => {
  const { hub, a } = await pair();
  hub.on = (what, answer, reply) => (what === 'PUT' ? reply(422, '{}') : answer());
  a.tick('gymsetup');
  await assert.rejects(a.sync.syncNow(), /Another device was saving/);
  assert.equal(hub.puts, 4);
  assert.equal(a.sync.syncStatus().state, 'error');
  hub.on = null; await a.sync.syncNow();
  assert.equal(hub.data.days[DAY].done.gymsetup, true);
});
// GitHub gives `old` for its next answer or so, and the true copy after that.
const answersWith = (hub, old, left = 1) => {
  hub.on = (what, answer, reply) => (what === 'GET' && left-- > 0 ? reply(200, JSON.stringify({ sha: old.sha, encoding: 'base64', content: b64(old.text) })) : answer());
};
// The copy saved over has a number, or none, as when an older version saved it.
const NUMBERS = [{ rev: 1 }, {}];
await test('GitHub answers with the copy before the last save: that copy is not taken for a change', async () => {
  for (const first of NUMBERS) {
    const { hub, a } = await pair(first), old = { sha: hub.sha, text: hub.text };
    a.tick('gymsetup'); await a.sync.syncNow();
    answersWith(hub, old, 2);
    const going = a.sync.syncNow(); await settle();
    assert.deepEqual(a.done(), ['gymsetup', 'walk_am']);
    await a.pass(1000); await a.pass(1000); await going;
    assert.deepEqual(a.done(), ['gymsetup', 'walk_am']);
  }
});
await test('an answer from before the copy last seen is not taken for a change, whoever saved over it', async () => {
  for (const first of NUMBERS) for (const who of ['the other device', 'this one', 'this one, before the page was closed', 'this one, unanswered', 'this one, unanswered and not seen since']) {
    const { hub, b, ...one } = await pair(first), old = { sha: hub.sha, text: hub.text };
    let { a } = one;
    if (who === 'the other device') { b.tick('gymsetup'); await b.sync.syncNow(); } else {
      a.tick('gymsetup');
      if (who.includes('unanswered')) hub.on = (what, answer) => { const res = answer(); if (what === 'PUT') throw new Error('the line dropped'); return res; };
      await a.sync.syncNow().catch(() => {}); hub.on = null;
    }
    if (!who.includes('not seen')) { await a.sync.syncNow(); assert.deepEqual(a.done(), ['gymsetup', 'walk_am'], who); }
    if (who.includes('closed')) a = await a.reopen();
    a.tick('gymsetup', false);
    answersWith(hub, old);
    const going = a.sync.syncNow(); await settle(); await a.pass(1000); await going;
    await a.sync.syncNow(); await b.sync.syncNow();
    assert.deepEqual([a.done(), b.done()], [['walk_am'], ['walk_am']], who);
  }
});
await test('an old copy put back by hand is taken once GitHub has had time to catch up, and stays taken', async () => {
  for (const first of NUMBERS) {
    const { hub, a } = await pair(first), old = { sha: hub.sha, text: hub.text };
    a.tick('gymsetup'); await a.sync.syncNow();
    Object.assign(hub, old);
    const going = assert.rejects(a.sync.syncNow(), /sent later/); await settle(); await a.pass(5000); await going;
    assert.deepEqual(a.done(), ['gymsetup', 'walk_am']);
    await a.pass(3 * 60000); // it looks again by itself
    assert.deepEqual([a.done(), hub.sha, a.sync.syncStatus().state], [['walk_am'], old.sha, 'ok']);
    for (let i = 0; i < 3; i++) { await a.pass(50000); await a.sync.syncNow(); }
    assert.deepEqual([a.done(), hub.sha], [['walk_am'], old.sha]);
  }
});
await test('every save has a higher number, whatever the clocks say, and a copy without one is taken two minutes later', async () => {
  const hub = github(start({ rev: 7 })), a = await device(hub), b = await device(hub, { at: '2027-01-15T17:00:00' }), numbers = [7];
  for (const d of [a, b, a, b]) { await d.sync.syncNow(); d.tick('gymsetup', !d.done().includes('gymsetup')); await d.sync.syncNow(); numbers.push(hub.data.rev); }
  assert.deepEqual(numbers, [...new Set(numbers)].sort((x, y) => x - y));
  const { rev, ...bare } = hub.data; bare.days[DAY] = { ...bare.days[DAY], done: { checkin: true }, t: 9e15 }; hub.set(bare);
  const going = assert.rejects(a.sync.syncNow(), /sent later/); await settle(); await a.pass(5000); await going;
  await a.pass(3 * 60000); assert.deepEqual(a.done(), ['checkin']);
  a.tick('read'); await a.sync.syncNow(); assert.ok(hub.data.rev > rev);
});
await test('a file over 1 MB is read in full, and saved', async () => {
  const food = {};
  for (let i = 0; i < 12000; i++) food[`f${i}`] = { id: `f${i}`, date: '2027-01-01', name: `Crème brûlée ${i} £`, kcal: 300, protein: 5, t: 7 };
  const { hub, a, b } = await pair({ food });
  assert.ok(hub.text.length > 1e6);
  a.tick('gymsetup'); await a.sync.syncNow(); await b.sync.syncNow();
  assert.ok(hub.log.includes('BLOB'));
  assert.deepEqual(b.done(), ['gymsetup', 'walk_am']);
  assert.equal(Object.keys(hub.data.food).length, 12000);
  assert.equal(b.store.state.food.f11999.name, 'Crème brûlée 11999 £');
});
await test('a file that cannot be read is never saved over', async () => {
  for (const [text, says] of [['{"settings":{"t":1', /not data this app can read/], ['', /not data this app can read/], ['[]', /not data this app can read/], ['{"v":1,"food":{}}', /not data this app can read/], ['null', /not data this app can read/], [JSON.stringify(start({ v: 2 })), /newer version/]]) {
    const { hub, a } = await pair();
    hub.set(text); a.tick('gymsetup');
    await assert.rejects(a.sync.syncNow(), says);
    await a.show('hidden'); await a.pass(60000);
    assert.equal(hub.text, text);
    assert.equal(hub.puts, 0);
    assert.deepEqual(a.done(), ['gymsetup', 'walk_am'], 'the change is still here');
  }
});
await test('no file yet: it is made, but only when the repo can be seen', async () => {
  const hub = github(), a = await device(hub);
  hub.repo = false; a.tick('gymsetup');
  await assert.rejects(a.sync.syncNow(), /cannot see someone\/data/);
  assert.equal(hub.puts, 0);
  hub.repo = true; await a.sync.syncNow();
  assert.equal(hub.data.days[DAY].done.gymsetup, true);
});
await test('what a newer version saved beside the rest is passed on untouched', async () => {
  const { hub, a } = await pair({ later: { x: [1, { y: 'é' }] } });
  a.tick('gymsetup'); await a.sync.syncNow();
  assert.deepEqual(hub.data.later, { x: [1, { y: 'é' }] });
  assert.equal('later' in a.store.state, false);
});
await test('a request that never answers is given up after 25 seconds, and the next sync works', async () => {
  const { hub, a } = await pair();
  hub.on = () => new Promise(() => {});
  a.tick('gymsetup'); const going = assert.rejects(a.sync.syncNow(), /No connection/);
  await a.pass(24000); assert.equal(a.sync.syncStatus().state, 'syncing');
  await a.pass(1500); await going;
  hub.on = null; await a.online();
  assert.equal(hub.data.days[DAY].done.gymsetup, true);
  assert.equal(a.sync.syncStatus().state, 'ok');
});
await test('coming back while a dead request is still being waited for: it goes again as soon as that is given up', async () => {
  const { hub, a } = await pair();
  hub.on = () => new Promise(() => {});
  a.tick('gymsetup'); const going = a.sync.syncNow(); await a.pass(20000);
  hub.on = null; await a.show('visible');
  await a.pass(6000); assert.equal(await going, true);
  assert.equal(hub.data.days[DAY].done.gymsetup, true);
});
await test('a sync that failed with something to send goes again every minute until it is sent, and no more', async () => {
  const { hub, a } = await pair();
  hub.on = async () => { throw new Error('offline'); };
  a.tick('gymsetup'); await a.pass(3100); assert.equal(a.sync.syncStatus().state, 'error');
  hub.log.length = 0; await a.pass(50000); assert.equal(hub.log.length, 0);
  await a.pass(10000); assert.equal(hub.log.length, 1);
  hub.on = null; await a.pass(60000);
  assert.deepEqual([a.sync.syncStatus().state, hub.data.days[DAY].done.gymsetup], ['ok', true]);
  hub.log.length = 0; await a.pass(300000); assert.deepEqual([hub.log, a.timers.size], [[], 0]);
  // Only looking, with nothing to send, it waits to be asked. Nor does a wrong token get better by itself.
  hub.on = async () => { throw new Error('offline'); };
  await assert.rejects(a.sync.syncNow()); assert.equal(a.timers.size, 0);
  hub.on = (what, answer, reply) => reply(401, '{}');
  a.tick('checkin'); await a.pass(3100); assert.deepEqual([a.sync.syncStatus().state, a.timers.size], ['error', 0]);
});
await test('opened with something unsent and no connection: it goes by itself once there is one', async () => {
  const { hub, a } = await pair();
  a.tick('gymsetup'); const again = await a.reopen();
  hub.on = async () => { throw new Error('offline'); };
  await assert.rejects(again.sync.syncNow()); assert.equal(again.timers.size, 1);
  hub.on = null; await again.pass(60000);
  assert.deepEqual([again.sync.syncStatus().state, hub.data.days[DAY].done.gymsetup, again.timers.size], ['ok', true, 0]);
});
await test('when: 3 seconds after the last change, at once when hidden with something waiting, on coming back, and online', async () => {
  const { hub, a } = await pair();
  a.tick('gymsetup'); await a.pass(2000); a.tick('checkin'); await a.pass(2900);
  assert.equal(hub.puts, 0); await a.pass(200); assert.equal(hub.puts, 1);
  hub.log.length = 0; await a.show('hidden'); assert.deepEqual(hub.log, [], 'nothing was waiting');
  await a.show('visible'); assert.deepEqual(hub.log, ['GET']);
  a.tick('checkin', false); await a.show('hidden'); assert.equal(hub.puts, 1);
  hub.log.length = 0; await a.pass(5000); assert.deepEqual(hub.log, [], 'it has gone, so the wait is over');
  await a.online(); assert.deepEqual(hub.log, ['GET']);
});
await test('off: nothing is asked of GitHub, and nothing waits', async () => {
  const hub = github(start()), a = await device(hub, { cfg: null });
  a.tick('gymsetup'); await a.pass(5000);
  assert.equal(await a.sync.syncNow(), false);
  assert.deepEqual([hub.log, a.sync.syncStatus().state, a.timers.size], [[], 'idle', 0]);
});
await test('turned off part way through: the answer is not used', async () => {
  const { hub, a, b } = await pair();
  b.tick('checkin'); await b.sync.syncNow(); hub.log.length = 0;
  let go; hub.on = async (what, answer) => { await new Promise(r => { go = r; }); return answer(); };
  a.tick('gymsetup'); const going = a.sync.syncNow(); await settle();
  a.sync.setSyncCfg({ repo: '', token: '' }); go(); 
  assert.equal(await going, false);
  assert.equal(hub.puts, 0);
  assert.deepEqual(a.done(), ['gymsetup', 'walk_am']);
});
await test('the page closes at any step: nothing is lost on either device', async () => {
  // Stop the first device just before each thing it asks of GitHub or writes to its storage, in turn.
  for (let step = 0, more = true; more; step++) {
    const { hub, a, b } = await pair();
    a.tick('gymsetup'); a.store.setSettings({ budget: 80 });
    b.tick('checkin'); b.tick('walk_am', false); await b.sync.syncNow();
    let n = 0;
    const count = () => { if (n++ === step) a.closed = true; return a.closed; };
    a.full = count;
    hub.on = (what, answer) => (a.closed || count() ? new Promise(() => {}) : answer());
    a.sync.syncNow().catch(() => {}); await settle(); await settle();
    more = a.closed; hub.on = null; a.closed = true;
    const again = await a.reopen(); await again.sync.syncNow(); await b.sync.syncNow(); await again.sync.syncNow();
    for (const d of [again, b]) assert.deepEqual([d.done(), d.store.state.settings.budget], [['checkin', 'gymsetup'], 80], `closed at step ${step}`);
    if (!more) assert.equal(step, 5, 'read, two writes here, the save and one more write');
  }
});
await test('a save that arrived after the page closed is not sent again over a later change', async () => {
  for (const landed of [true, false]) {
    const { hub, a, b } = await pair();
    a.tick('gymsetup');
    hub.on = (what, answer) => { if (what !== 'PUT') return answer(); if (landed) answer(); return new Promise(() => {}); };
    a.sync.syncNow().catch(() => {}); await settle();
    hub.on = null; const again = await a.reopen();
    await b.sync.syncNow(); await b.pass(60000); b.tick('gymsetup', false); b.tick('checkin'); await b.sync.syncNow();
    await again.sync.syncNow(); await b.sync.syncNow();
    // Known to have arrived: it was seen on the other device and taken off again. Never arrived: it still has to go.
    const done = landed ? ['checkin', 'walk_am'] : ['checkin', 'gymsetup', 'walk_am'];
    assert.deepEqual([b.done(), again.done()], [done, done]);
  }
});
await test('while GitHub is too busy to say whether a save arrived, nothing is joined or sent', async () => {
  for (const [code, text] of [[503, '{}'], [429, '{}'], [403, '{"message":"API rate limit exceeded"}'], [403, '{}']]) {
    const { hub, a, b } = await pair(), busy = code !== 403 || text !== '{}';
    a.tick('gymsetup');
    hub.on = (what, answer) => { const res = answer(); if (what === 'PUT') throw new Error('the line dropped'); return res; };
    await assert.rejects(a.sync.syncNow()); hub.on = null;
    await b.sync.syncNow(); b.tick('gymsetup', false); await b.sync.syncNow();
    a.tick('checkin');
    hub.on = (what, answer, reply) => (what === 'COMMITS' ? reply(code, text) : answer());
    // A token that may never look must not stop syncing for good.
    if (!busy) { await a.sync.syncNow(); assert.equal(a.sync.syncStatus().state, 'ok'); continue; }
    await assert.rejects(a.sync.syncNow(), /sent later/);
    assert.deepEqual([a.done(), Object.keys(hub.data.days[DAY].done)], [['checkin', 'gymsetup', 'walk_am'], ['walk_am']]);
    hub.on = null; await a.sync.syncNow(); await b.sync.syncNow();
    assert.deepEqual([a.done(), b.done()], [['checkin', 'walk_am'], ['checkin', 'walk_am']], `answered ${code}`);
  }
});
await test('storage full: the base goes rather than get ahead of the data, and the change still reaches GitHub', async () => {
  const { hub, a, b } = await pair();
  b.tick('checkin'); await b.sync.syncNow();
  a.full = () => true;
  a.tick('gymsetup');
  assert.equal(a.store.saveFailed(), true);
  await a.sync.syncNow();
  assert.equal(a.disk.has('fit.base'), false);
  assert.deepEqual(Object.keys(hub.data.days[DAY].done).sort(), ['checkin', 'gymsetup', 'walk_am']);
  a.full = null; const again = await a.reopen(); // opens with what was on the disk: the day before both ticks
  await again.sync.syncNow();
  assert.deepEqual(again.done(), ['checkin', 'gymsetup', 'walk_am']);
  assert.deepEqual(Object.keys(hub.data.days[DAY].done).sort(), ['checkin', 'gymsetup', 'walk_am']);
});
await test('storage nearly full: the base makes way, so a change is still saved on the device', async () => {
  const { hub, a } = await pair(), room = a.disk.get('fit.v1').length + 1000;
  a.full = (k, v) => [...a.disk].reduce((n, [key, text]) => n + (key === k ? 0 : text.length), v.length) > room;
  a.tick('gymsetup');
  assert.equal(a.store.saveFailed(), false);
  assert.ok(a.disk.get('fit.v1').includes('gymsetup'));
  await a.sync.syncNow();
  assert.equal(hub.data.days[DAY].done.gymsetup, true);
});
await test('data lost on the device but not the base: the settings on GitHub stay', async () => {
  const { hub, a } = await pair();
  a.disk.delete('fit.v1'); const again = await a.reopen(); await again.sync.syncNow();
  assert.deepEqual([again.store.state.settings.budget, hub.data.settings.budget], [100, 100]);
});
await test('refusals say what to do, and a busy GitHub is not called a bad token', async () => {
  const { hub, a } = await pair();
  const put = code => { hub.on = (what, answer, reply) => (what === 'PUT' ? reply(code, '{}') : answer()); };
  a.tick('gymsetup');
  put(403); await assert.rejects(a.sync.syncNow(), /Read and write/);
  put(429); await assert.rejects(a.sync.syncNow(), /for the moment/);
  hub.on = (what, answer, reply) => (what === 'PUT' ? reply(403, '{"message":"You have exceeded a secondary rate limit. Please wait."}') : answer());
  await assert.rejects(a.sync.syncNow(), /for the moment/);
  put(500); await assert.rejects(a.sync.syncNow(), /returned 500 when saving/);
  hub.on = (what, answer, reply) => reply(401, '{}'); await assert.rejects(a.sync.syncNow(), /does not recognise this token/);
});
// ---------- the key running out ----------
const keyed = (expires, at) => device(github(start()), { at, cfg: { repo: REPO, token: 'x', ...(expires === undefined ? {} : { expires }) } });
await test('the key: with no date, or one that is not a date, nothing is said to be running out', async () => {
  for (const expires of [undefined, null, '', 'soon']) {
    const a = await keyed(expires);
    assert.deepEqual(a.sync.keyState(), { state: 'undated', days: null, expires: null });
  }
  assert.equal((await keyed(undefined)).sync.syncCfg().expires, null, 'a key saved by the version before has no date');
  assert.equal((await device(github(start()), { cfg: null })).sync.keyState(), null, 'sync is off');
});
await test('the key: far off until 15 days before, near from 14 days to the last day, then expired', async () => {
  const at = async (day, time = '18:00') => { const { state, days } = (await keyed('2027-04-05', `${day}T${time}:00`)).sync.keyState(); return [state, days]; };
  assert.deepEqual(await at('2027-01-15'), ['far', 80]);
  assert.deepEqual(await at('2027-03-21', '23:59'), ['far', 15]);
  assert.deepEqual(await at('2027-03-22', '00:01'), ['near', 14]); // the clocks change on the 28th
  assert.deepEqual(await at('2027-04-04'), ['near', 1]);
  assert.deepEqual(await at('2027-04-05', '23:59'), ['near', 0]);
  assert.deepEqual(await at('2027-04-06', '00:01'), ['expired', -1]);
});
await test('the key: refused by GitHub counts whatever the date says, until a sync works or a new key is saved', async () => {
  for (const expires of [null, '2027-12-01']) {
    const hub = github(start()), a = await device(hub, { cfg: { repo: REPO, token: 'x', expires } }), usual = expires ? 'far' : 'undated';
    hub.on = async () => { throw new Error('offline'); };
    await assert.rejects(a.sync.syncNow()); assert.equal(a.sync.keyState().state, usual, 'no connection is not the key');
    hub.on = (what, answer, reply) => reply(401, '{}');
    await assert.rejects(a.sync.syncNow(), /does not recognise/); assert.equal(a.sync.keyState().state, 'refused');
    hub.on = async () => { throw new Error('offline'); };
    await assert.rejects(a.sync.syncNow()); assert.equal(a.sync.keyState().state, 'refused', 'still, with no connection');
    hub.on = null; await a.sync.syncNow(); assert.equal(a.sync.keyState().state, usual);
    hub.on = (what, answer, reply) => reply(401, '{}'); await assert.rejects(a.sync.syncNow());
    a.sync.setSyncCfg({ repo: REPO, token: 'y', expires: '2027-01-20' }); assert.equal(a.sync.keyState().state, 'near');
  }
});
await test('the key and its date stay on the device: neither goes into the data or to the other devices', async () => {
  const hub = github(start()), a = await device(hub, { cfg: { repo: REPO, token: 'made-up-key', expires: '2027-12-01' } });
  a.tick('gymsetup'); await a.sync.syncNow();
  assert.equal(/made-up-key|2027-12-01|expires/.test(hub.text + a.store.exportData()), false);
});
console.log(`\n${passed} passed (syncing)`);
