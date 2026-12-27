// Keeps this device in step with data.json in a private GitHub repo.
// It reads first and joins the two copies field by field (combine.js), so a tick made here and one made
// on another device both stay. Joining needs to know what each side changed, so the copy GitHub had when
// this device last looked is kept here too, as the base.

import * as store from './store.js';
import { canon, combine, highest, isOld } from './combine.js';
import { today, daysBetween } from './util.js';

const CFG = 'fit.sync';
const BASE = 'fit.base'; // { repo, data, seen, sent }: the last copy joined, the highest save number seen (combine.js), and a save not yet known to have arrived
const WAIT = 3000; // from a change to sending it
const LIMIT = 25000; // for any one request
const TRIES = 3; // more goes when another device saves first
const RETRY = 60000; // after a sync that failed with something to send
const WARN_DAYS = 14; // how long before the key runs out the app starts to say so

const read = key => { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } };
const keep = (key, value) => localStorage.setItem(key, JSON.stringify(value));
const copyOf = value => JSON.parse(JSON.stringify(value));

class Told extends Error {} // a message to show as it is
class Refused extends Told {} // GitHub does not know the key: it has run out, was deleted or is mistyped
const OFFLINE = 'No connection. Changes are kept here and sent later.';
const UNREADABLE = 'The saved copy on GitHub is not data this app can read, so it was left alone. Changes are kept here.';

// ---------- settings and status ----------

// `expires` is the key's last day, YYYY-MM-DD, typed in by hand: GitHub sends the date with its answers, but
// does not let a web page read it. It belongs to the key on this device, so it stays here with it.
export const syncCfg = () => ({ repo: '', token: '', expires: null, ...read(CFG) });
const isOn = cfg => !!(cfg.repo && cfg.token);
let turn = 0; // goes up when the repo or token changes, so a sync already going stops there
export function setSyncCfg(cfg) {
  try { keep(CFG, cfg); } catch { /* storage unavailable */ }
  turn++;
  refused = false;
}

let refused = false; // GitHub has said that it does not know this key, whatever its date
// How the key stands: null when sync is off, else { state, days, expires }. The state is 'refused', 'undated',
// 'far', 'near' or 'expired', and `days` is how many are left, 0 on the last day.
export function keyState() {
  const cfg = syncCfg(), { expires } = cfg;
  if (!isOn(cfg)) return null;
  const days = /^\d{4}-\d\d-\d\d$/.test(expires) ? daysBetween(today(), expires) : null;
  const state = days < 0 ? 'expired' : refused ? 'refused' : days == null ? 'undated' : days <= WARN_DAYS ? 'near' : 'far';
  return { state, days, expires: days == null ? null : expires };
}

let status = { state: 'idle', msg: '', at: null };
const listeners = new Set();
export const syncStatus = () => status;
export const onSync = fn => listeners.add(fn);
function setStatus(s, msg = '') {
  status = { state: s, msg, at: s === 'ok' ? Date.now() : status.at };
  listeners.forEach(fn => fn(status));
}

// ---------- the base ----------
// Always written after the data itself. If the page closes between the two, the base is only out of date
// and joining again gives the same answer. The other way round, old figures here would look like new
// changes and undo the other device's.
let held = null; // the base when there is no room to keep it, good until the page closes
function setBase(repo, data, seen, sent) {
  held = { repo, data, seen, sent };
  if (store.saveFailed()) return makeRoom();
  try { keep(BASE, held); held = null; } catch { dropBase(); }
}
const dropBase = () => { try { localStorage.removeItem(BASE); } catch { /* storage unavailable */ } };
// When the data does not fit, the base goes and the data is tried again. Without one, the next time the
// app opens the newer of two records wins.
function makeRoom() {
  const last = read(BASE);
  if (!last) return;
  held ||= last;
  dropBase();
  store.replace(store.state);
}

// ---------- GitHub ----------

// The limit covers the whole answer, so a line that goes dead part way cannot hold up later syncs.
async function call(cfg, path, take, { headers, ...options } = {}) {
  const stop = new AbortController();
  let timer;
  const late = new Promise((_, no) => { timer = setTimeout(() => { stop.abort(); no(new Error('late')); }, LIMIT); });
  const work = (async () => {
    const res = await fetch(`https://api.github.com${path}`, {
      cache: 'no-store', signal: stop.signal, ...options,
      headers: { Authorization: `Bearer ${cfg.token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', ...headers },
    });
    // Asked too often, GitHub also answers 403, as it does to a token that may not do something.
    const busy = res.status === 429 || (res.status === 403 && (res.headers.get('x-ratelimit-remaining') === '0' || /rate limit/i.test(await res.text())));
    return { code: res.status, ok: res.ok, body: res.ok && take ? await take(res) : null, busy };
  })();
  try { return await Promise.race([work, late]); } catch { throw new Told(OFFLINE); } finally { clearTimeout(timer); }
}
const json = res => res.json();
const FILE = cfg => `/repos/${cfg.repo}/contents/data.json`;

// Works out which of the usual setup mistakes caused a refusal.
async function refusal(cfg, res, doing) {
  if (res.busy) return 'GitHub is not taking requests for the moment. Changes are kept here and sent later.';
  if (![401, 403, 404].includes(res.code)) return `GitHub returned ${res.code} when ${doing}. Changes are kept here and sent later.`;
  if ((await call(cfg, '/user')).code === 401) throw new Refused('GitHub does not recognise this token. It may be cut short or expired. Make a new one and paste all of it.');
  const repo = await call(cfg, `/repos/${cfg.repo}`);
  if (repo.code === 404) return `The token works but cannot see ${cfg.repo}. Check the repo name, and that this repo was the one selected when the token was made.`;
  if (repo.ok) return 'The token can see the repo but cannot save to it. Edit the token on GitHub and set Contents to "Read and write".';
  return `GitHub returned ${repo.code}`;
}

const toB64 = text => {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
};
const fromB64 = b64 => Uint8Array.from(atob(b64.replace(/\s/g, '')), c => c.charCodeAt(0));

// { sha, raw }, or null when there is no file yet. A file that is there but cannot be read stops the
// sync, so it is never saved over.
async function load(cfg) {
  const res = await call(cfg, FILE(cfg), json);
  if (res.code === 404) {
    // GitHub says the same when the token cannot see the repo.
    if ((await call(cfg, `/repos/${cfg.repo}`)).ok) return null;
    throw new Told(await refusal(cfg, res, 'reading'));
  }
  if (!res.ok) throw new Told(await refusal(cfg, res, 'reading'));
  const { sha, encoding, content } = res.body;
  let bytes;
  if (encoding === 'none') { // over 1 MB, so the text has to be asked for separately
    const blob = await call(cfg, `/repos/${cfg.repo}/git/blobs/${sha}`, r => r.arrayBuffer(), { headers: { Accept: 'application/vnd.github.raw+json' } });
    if (!blob.ok) throw new Told(await refusal(cfg, blob, 'reading'));
    bytes = blob.body;
  }
  let raw;
  try { raw = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes || fromB64(content))); } catch { throw new Told(UNREADABLE); }
  if (!raw?.settings || typeof raw.settings !== 'object') throw new Told(UNREADABLE);
  if ((raw.v || 1) > store.state.v) throw new Told('Another device has a newer version of this app. Close this one and open it again to carry on syncing.');
  return { sha, raw };
}

// Whether a save that was never answered (the page closed, or the line dropped) arrived all the same.
// Its commit carries its id. Without this, a change made since on another device could be taken for the
// old value and undone.
async function arrived(cfg, sent, theirs) {
  if (canon(sent.data) === canon(theirs)) return true;
  const res = await call(cfg, `/repos/${cfg.repo}/commits?path=data.json&per_page=100`, json);
  // Not knowing is a reason to wait. Only a token that may not look, which stays that way, is taken as no.
  if (!res.ok && (res.busy || ![403, 404].includes(res.code))) throw new Told(await refusal(cfg, res, 'reading'));
  return res.ok && res.body.some(c => c.commit.message.endsWith(sent.id));
}

// ---------- syncing ----------

// One round: read, join, and save if something differs. Gives what both sides now hold.
async function round(cfg, current) {
  for (let tries = 0; ; tries++) {
    const copy = await load(cfg);
    const past = held || read(BASE), known = past?.repo === cfg.repo ? past : null;
    let theirs = null, base = known?.data, seen = known?.seen, behind = !!copy && isOld(copy.raw.rev, seen);
    if (copy && !behind) {
      theirs = store.merge(copy.raw, {});
      const sent = known?.sent;
      if (sent && await arrived(cfg, sent, theirs)) { base = sent.data; seen = { rev: sent.rev, at: sent.at }; }
      behind = isOld(copy.raw.rev, seen);
    }
    if (!current()) return null;
    let refused = behind;
    if (!behind) {
      // From here to the save nothing waits, so no change made on this device can fall in between.
      const was = theirs && copyOf(theirs);
      let joined = copyOf(store.state);
      // Data here that has never had a setting saved is new or was lost, so it cannot have changed anything.
      if (theirs && base && joined.settings.t) combine(base, joined, theirs);
      else if (theirs) joined = store.merge(joined, theirs);
      const all = canon(joined);
      // A copy goes in, or a change made here while the save is on its way would look like one GitHub already has.
      if (all !== canon(store.state)) store.replace(copyOf(joined));
      seen = highest(copy?.raw.rev, seen);
      if (theirs && all === canon(was)) { setBase(cfg.repo, was, seen); return all; }

      const id = store.uid(), rev = Math.max(seen.rev + 1, Date.now());
      setBase(cfg.repo, was, seen, { id, data: joined, rev, at: Date.now() });
      // Anything a newer version saved that this one does not know is passed on untouched.
      const extra = Object.fromEntries(Object.entries(copy?.raw || {}).filter(([k]) => !Object.hasOwn(joined, k)));
      const res = await call(cfg, FILE(cfg), null, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: `Update ${new Date().toISOString().slice(0, 16)} ${id}`, content: toB64(JSON.stringify({ ...extra, ...joined, rev })), sha: copy?.sha }),
      });
      if (res.ok) {
        setBase(cfg.repo, joined, highest(rev, seen));
        return all;
      }
      if (res.code < 500) setBase(cfg.repo, was, seen); // it did not arrive
      refused = res.code === 409 || res.code === 422; // another device saved first
      if (!refused) throw new Told(await refusal(cfg, res, 'saving'));
    }
    if (tries === TRIES) throw Object.assign(new Told('Another device was saving at the same time. Changes are kept here and sent later.'), { behind });
    if (behind) await new Promise(go => { setTimeout(go, 1000); });
  }
}

let running = null, again = false, waiting = false, timer = null;

// Whether something here may not be on GitHub, as when the page was closed before it could be sent.
function unsent(cfg) {
  const past = held || read(BASE);
  return past?.repo !== cfg.repo || !!past.sent || canon(past.data) !== canon(store.state);
}

// Resolves true when everything has gone, and false when syncing is off. Fails with the reason, which
// syncStatus() gives too.
export function syncNow() {
  clearTimeout(timer);
  if (running) { again = true; return running; }
  running = work().finally(() => { running = null; });
  return running;
}
async function work() {
  for (;;) {
    const cfg = syncCfg(), mine = turn;
    if (!isOn(cfg)) { setStatus('idle'); return false; }
    if (status.state !== 'syncing') setStatus('syncing');
    again = false;
    try {
      const sent = await round(cfg, () => mine === turn);
      if (again || sent !== canon(store.state)) continue; // something changed meanwhile
    } catch (err) {
      if (mine !== turn || again) continue; // asked for again meanwhile: the line may be back
      refused ||= err instanceof Refused; // losing the line afterwards does not make the key good again
      setStatus('error', err.message);
      waiting ||= err.behind || unsent(cfg); // when GitHub is behind there is something to fetch
      if (waiting && err.message.endsWith('sent later.')) { clearTimeout(timer); timer = setTimeout(quietly, RETRY); }
      throw err;
    }
    clearTimeout(timer);
    waiting = false;
    refused = false;
    setStatus('ok');
    return true;
  }
}

// ---------- when ----------

const quietly = () => syncNow().catch(() => {}); // the reason is shown under Sync
store.onSave(() => {
  if (store.saveFailed()) makeRoom();
  if (!isOn(syncCfg())) return;
  waiting = true;
  clearTimeout(timer);
  timer = setTimeout(quietly, WAIT);
});
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' || (waiting && !running)) quietly();
});
window.addEventListener('online', quietly);
