// Everything is saved on the device. js/sync.js keeps it in step with the other devices.
// Every record carries `t` (last change, ms). Deletes are tombstones, so a copy from another
// device can be joined without bringing back what was deleted here.

import { today, addDays } from './util.js';

const KEY = 'fit.v1';
const COLLECTIONS = ['sessions', 'food', 'favs', 'body', 'days', 'weeks', 'admin', 'steps'];

const blank = () => ({
  v: 1,
  settings: { t: 0, kcal: null, proteinMin: 175, proteinMax: 220, goalWeight: 110, height: null, age: null, activity: null, pace: null, lastWeights: {}, reviews: {}, budget: 104, target: null, reward: '', stepGoal: null },
  sessions: {}, food: {}, favs: {}, body: {}, days: {}, weeks: {}, admin: {}, steps: {},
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

const listeners = new Set();
export const onSave = fn => listeners.add(fn); // called after every change saved here
export function save() {
  write(KEY, state);
  listeners.forEach(fn => fn());
}
// Puts a joined copy in place. It is not a change made here, so nobody is told.
export function replace(data) {
  state = normalise(data);
  write(KEY, state);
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
