// Everything is saved on the device. js/sync.js keeps it in step with the other devices.
// Every record carries `t` (last change, ms). Deletes are tombstones, so a copy from another
// device can be joined without bringing back what was deleted here.

import { today, addDays } from './util.js';

const KEY = 'fit.v1';
const CFG = 'fit.sync';
const COLLECTIONS = ['sessions', 'food', 'favs', 'body', 'days', 'weeks', 'admin'];

const blank = () => ({
  v: 1,
  settings: { t: 0, kcal: null, proteinMin: 175, proteinMax: 220, goalWeight: 110, height: null, age: null, activity: null, pace: null, lastWeights: {}, reviews: {}, budget: 104, target: null, reward: '' },
  sessions: {}, food: {}, favs: {}, body: {}, days: {}, weeks: {}, admin: {},
});

function read(key) {
  try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
}
let full = false;
function write(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); full = false; } catch { full = true; }
}
// True when the last change could not be written to this device, usually because its storage is full.
export const saveFailed = () => full;

function normalise(data) {
  const base = blank();
  if (!data || typeof data !== 'object') return base;
  base.settings = { ...base.settings, ...(data.settings || {}) };
  for (const c of COLLECTIONS) base[c] = data[c] && typeof data[c] === 'object' ? data[c] : {};
  return base;
}

export let state = normalise(read(KEY));

export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

export function save() {
  write(KEY, state);
  queueSync();
}
export function put(coll, rec) {
  rec.t = Date.now();
  state[coll][rec.id] = rec;
  save();
  return rec;
}
export function remove(coll, id) {
  state[coll][id] = { id, del: true, t: Date.now() };
  save();
}
// Targets that past days are scored by. When one changes, the old value is kept in `was` with the last
// day it applied, oldest first, so days already scored stay as they were.
const SCORED = ['proteinMin', 'target'];
export function setSettings(patch) {
  const old = state.settings, was = { ...old.was }, end = addDays(today(), -1);
  for (const k of SCORED) {
    if (!(k in patch) || (patch[k] ?? null) === (old[k] ?? null)) continue;
    const kept = was[k] || [];
    if (!kept.length || kept[kept.length - 1][0] < end) was[k] = [...kept, [end, old[k] ?? null]];
  }
  state.settings = { ...old, ...patch, ...(Object.keys(was).length ? { was } : {}), t: Date.now() };
  save();
}
export function settingOn(key, date) {
  const past = state.settings.was?.[key]?.find(([last]) => date <= last);
  return past ? past[1] : state.settings[key];
}
// Adds starter records that are not there yet. They carry an old timestamp, so they never
// override a real change, and a deleted one (a tombstone) is not added back.
export function seed(coll, recs) {
  let added = false;
  for (const rec of recs) {
    if (!state[coll][rec.id]) { state[coll][rec.id] = { ...rec, t: 1 }; added = true; }
  }
  if (added) write(KEY, state);
}
// Takes back starter records that are no longer wanted, unless they were changed by hand.
export function retire(coll, ids) {
  let gone = false;
  for (const id of ids) {
    if (state[coll][id]?.t === 1) { state[coll][id] = { id, del: true, t: 2 }; gone = true; }
  }
  if (gone) write(KEY, state);
}
export const list = coll => Object.values(state[coll]).filter(r => !r.del);

export function merge(a, b) {
  const out = normalise(a);
  const other = normalise(b);
  if ((other.settings.t || 0) > (out.settings.t || 0)) out.settings = other.settings;
  for (const c of COLLECTIONS) {
    for (const [id, rec] of Object.entries(other[c])) {
      const mine = out[c][id];
      if (!mine || (rec.t || 0) > (mine.t || 0)) out[c][id] = rec;
    }
  }
  return out;
}

// ---------- backup ----------

export const exportData = () => JSON.stringify(state, null, 1);
export function importData(text) {
  const data = JSON.parse(text);
  if (!data || typeof data !== 'object' || !data.settings) throw new Error('Not a backup file from this app');
  state = merge(state, data);
  save();
}

// ---------- GitHub sync ----------

export const syncCfg = () => read(CFG) || { repo: '', token: '' };
export function setSyncCfg(cfg) { write(CFG, cfg); }

let status = { state: 'idle', msg: '', at: null };
const listeners = new Set();
export const syncStatus = () => status;
export const onSync = fn => listeners.add(fn);
function setStatus(s, msg = '') {
  status = { state: s, msg, at: s === 'ok' ? Date.now() : status.at };
  listeners.forEach(fn => fn(status));
}

const toB64 = text => {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
};
const fromB64 = b64 => new TextDecoder().decode(Uint8Array.from(atob(b64.replace(/\s/g, '')), c => c.charCodeAt(0)));

let timer = null;
let running = false;
function queueSync() {
  const cfg = syncCfg();
  if (!cfg.repo || !cfg.token) return;
  clearTimeout(timer);
  timer = setTimeout(() => syncNow().catch(() => {}), 4000);
}

// Works out which of the usual setup mistakes caused a refusal.
async function diagnose(cfg, headers) {
  try {
    const who = await fetch('https://api.github.com/user', { headers, cache: 'no-store' });
    if (who.status === 401) return 'GitHub does not recognise this token. It may be cut short or expired. Make a new one and paste all of it.';
    const repo = await fetch(`https://api.github.com/repos/${cfg.repo}`, { headers, cache: 'no-store' });
    if (repo.status === 404) return `The token works but cannot see ${cfg.repo}. Check the repo name, and that this repo was the one selected when the token was made.`;
    if (repo.ok) return 'The token can see the repo but cannot save to it. Edit the token on GitHub and set Contents to "Read and write".';
    return `GitHub returned ${repo.status}`;
  } catch {
    return 'GitHub refused the token';
  }
}

export async function syncNow(attempt = 0) {
  const cfg = syncCfg();
  if (!cfg.repo || !cfg.token) { setStatus('idle'); return false; }
  if (running && attempt === 0) return false;
  running = true;
  setStatus('syncing');
  const url = `https://api.github.com/repos/${cfg.repo}/contents/data.json`;
  const headers = {
    Authorization: `Bearer ${cfg.token}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  try {
    const res = await fetch(url, { headers, cache: 'no-store' });
    let sha, remoteText = null;
    if (res.status === 200) {
      const body = await res.json();
      sha = body.sha;
      remoteText = fromB64(body.content || '');
    } else if (res.status === 401 || res.status === 403) {
      throw new Error(await diagnose(cfg, headers));
    } else if (res.status !== 404) {
      throw new Error(`GitHub returned ${res.status}`);
    }
    let remote = null;
    if (remoteText) { try { remote = JSON.parse(remoteText); } catch { remote = null; } }
    if (remote) {
      state = merge(state, remote);
      write(KEY, state);
    }
    const text = JSON.stringify(state);
    if (!remote || text !== JSON.stringify(normalise(remote))) {
      const putRes = await fetch(url, {
        method: 'PUT',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: `Update ${new Date().toISOString().slice(0, 16)}`, content: toB64(text), sha }),
      });
      if (putRes.status === 409 && attempt < 2) return await syncNow(attempt + 1);
      if (putRes.status === 404 || putRes.status === 403 || putRes.status === 401) throw new Error(await diagnose(cfg, headers));
      if (!putRes.ok) throw new Error(`GitHub returned ${putRes.status} when saving`);
    }
    setStatus('ok');
    return true;
  } catch (err) {
    setStatus('error', err instanceof TypeError ? 'No connection' : err.message);
    throw err;
  } finally {
    if (attempt === 0) running = false;
  }
}
