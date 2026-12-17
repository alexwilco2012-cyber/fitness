// The daily plan and the scoring built on top of it.
// Gym and protein tick themselves from the training and food logs and cannot be ticked by hand
// (`locked`); the rest are ticked by hand.

import { SETUP, START, STAGES, SESSIONS, RANKS } from './programme.js';
import * as store from './store.js';
import { parse, today, addDays } from './util.js';

export const GOAL_PTS = 20;
export const LEVEL_PTS = 300;
export const MAX_GOALS = 3;
export const GYM_PTS = 30;
export const BONUS_PTS = 5; // every set finished, or a new best weight
export const QUEST_PTS = 20; // every planned session in a week
export const SHIELD_EVERY = 6;
export const MAX_SHIELDS = 2;

export const dow = s => (parse(s).getDay() + 6) % 7; // 0 = Monday
export const mondayOf = s => addDays(s, -dow(s));
const weekDays = monday => [0, 1, 2, 3, 4, 5, 6].map(i => addDays(monday, i));

// ---------- the training game ----------
// Everything here is worked out from the session log, so nothing extra is saved and two devices
// always agree. Only planned sessions score: each one fills a slot (a training day) in its week.

let idx = { protein: {} };
let blocks = []; // the stages as they actually run: { from, stage, again }
let fills = {}; // slot date -> the session that filled it
let bonus = {}; // session id -> { full, best }

const blockAt = date => blocks.findLast(b => b.from <= date) || blocks[0];
export const stageAt = date => blockAt(date).stage;
export const gymSlot = s => s >= START && STAGES[stageAt(s)].days.includes(dow(s));
export const weekSlots = monday => weekDays(monday).filter(gymSlot);
export const slotSession = slot => fills[slot] || null;

// Pairs a week's sessions with its slots. A session fills its own day first, then the nearest
// earlier day still empty, then the next one to come. One session a day counts.
function fillWeek(monday, days, byDate) {
  const slots = weekDays(monday).filter(d => d >= START && days.includes(dow(d)));
  const out = {};
  const spare = weekDays(monday).filter(d => byDate[d] && !(slots.includes(d) && (out[d] = byDate[d])));
  for (const d of spare) {
    const slot = slots.findLast(s => s < d && !out[s]) || slots.find(s => s > d && !out[s]);
    if (slot) out[slot] = byDate[d];
  }
  return out;
}

// Rebuilt once per render, so scoring many days does not rescan the logs each time.
export function refresh() {
  const protein = {}, byDate = {};
  for (const f of store.list('food')) protein[f.date] = (protein[f.date] || 0) + (f.protein || 0);
  const log = store.list('sessions').filter(s => s.end).sort((a, b) => a.start - b.start);
  for (const s of log) if (s.date >= START && !byDate[s.date]) byDate[s.date] = s;
  idx = { protein };

  // Run the stages. A finished one with too few sessions is repeated; one still going, or yet to
  // come, is taken to pass, so later weeks can be shown. A session already done at a later stage
  // proves the move was made, so deleting an old one cannot undo the weeks after it.
  const t = today();
  blocks = []; fills = {};
  for (let from = START, stage = 1, again = false; ;) {
    const { weeks, need, days } = STAGES[stage];
    blocks.push({ from, stage, again });
    const end = weeks ? addDays(from, weeks * 7) : addDays(mondayOf(t > from ? t : from), 7);
    let n = 0;
    for (let m = from; m < end; m = addDays(m, 7)) {
      const f = fillWeek(m, days, byDate);
      Object.assign(fills, f);
      n += Object.keys(f).length;
    }
    if (!weeks) break;
    const movedOn = log.some(s => s.date >= end && s.stage > stage);
    again = end <= t && n < need && !movedOn;
    if (!again) stage++;
    from = end;
  }

  // A new best needs an earlier weight to beat, so the first time on a lift does not count.
  bonus = {};
  const top = {};
  for (const s of log) {
    let best = null;
    for (const [id, sets] of Object.entries(s.sets || {})) {
      const w = Math.max(0, ...sets.filter(x => x.done).map(x => Number(x.w) || 0));
      if (top[id] && w > top[id] && !best) best = id;
      if (w > (top[id] || 0)) top[id] = w;
    }
    bonus[s.id] = { full: !!s.full, best };
  }
}

export const bonusFor = s => bonus[s.id] || { full: false, best: null };
const bonusPts = s => { const b = bonusFor(s); return (b.full ? BONUS_PTS : 0) + (b.best ? BONUS_PTS : 0); };
export function quest(monday) {
  const slots = weekSlots(monday), done = slots.filter(s => fills[s]).length;
  return { done, of: slots.length, won: slots.length > 0 && done === slots.length };
}
// Bonuses go on the week, like goals do, so a day's maximum stays what is on its plan.
export const gameWeekPts = monday => weekSlots(monday).reduce((n, s) => n + (fills[s] ? bonusPts(fills[s]) : 0), quest(monday).won ? QUEST_PTS : 0);

// Streak, shields and rank, replayed from week 1. A slot can be filled until its week is over;
// after that a missed one costs a shield, or the streak if there is no shield.
export function game() {
  const thisWeek = mondayOf(today());
  let total = 0, streak = 0, best = 0, shields = 0, used = 0;
  for (let m = START; m <= thisWeek; m = addDays(m, 7)) {
    for (const s of weekSlots(m)) {
      if (fills[s]) {
        total++; streak++;
        best = Math.max(best, streak);
        if (total % SHIELD_EVERY === 0) shields = Math.min(MAX_SHIELDS, shields + 1);
      } else if (m < thisWeek) {
        if (shields) { shields--; used++; } else streak = 0;
      }
    }
  }
  const rank = RANKS.findLast(r => r.at <= total) || null;
  const next = RANKS.find(r => r.at > total) || null;
  return { total, streak, best, shields, used, rank, next, toShield: SHIELD_EVERY - (total % SHIELD_EVERY) };
}
export const isAgain = date => date >= START && blockAt(date).again;

const manual = date => {
  const r = store.state.days[date];
  return r && !r.del && r.done ? r.done : {};
};

// Roo has no regular evening walk: she only goes out if she missed her big walk in the day. Days before
// this date keep the old evening walk, so points already earned stay.
const NO_PM_WALK = '2026-12-17';

export function tasksFor(date) {
  const d = dow(date), s = store.state.settings, out = [];
  if (date === SETUP) {
    // Ticks itself once a session is logged that day; it can also be ticked by hand.
    const logged = store.list('sessions').some(s => s.end && s.date === SETUP);
    out.push({ id: 'gymsetup', t: '12:30', name: 'Garage setup', auto: logged, locked: logged, pts: 10,
      meta: logged ? 'Session logged.' : 'Ten minutes to find your starting weights. Log it as Session A under Train and Monday’s weights fill themselves in.' });
  }
  const gym = gymSlot(date);
  if (gym) {
    const session = slotSession(date);
    const other = session && session.date !== date ? parse(session.date).toLocaleDateString('en-GB', { weekday: 'long' }) : '';
    out.push({
      id: 'gym', pts: GYM_PTS, auto: !!session, locked: true, t: d === 4 ? '12:30' : '17:45',
      name: session ? `Home gym: ${SESSIONS[session.type].name}` : 'Home gym session',
      meta: session ? (other ? `Done on ${other}.` : 'Session logged.') : `${d === 4 ? 'At lunch, after the dog walk' : 'Straight in, before sitting down'}. Five minutes counts. Ticks itself when you finish.`,
    });
  }
  if (d <= 3) {
    out.push({ id: 'walk_am', t: '05:45', name: 'Walk Roo, then her breakfast', meta: '30 minutes. Back by 06:15 to get ready, leave for work at 07:00.', pts: 10 });
    if (date < NO_PM_WALK) out.push({ id: 'walk_pm', t: '17:30', name: 'Evening walk with Roo', meta: 'Straight after getting home.', pts: 10 });
  } else if (d === 4) {
    out.push({ id: 'walk_am', t: '06:45', name: 'Walk Roo, then her breakfast', meta: '30 minutes. Working from home today.', pts: 10 });
  } else {
    out.push({ id: 'out_am', t: '08:30', name: 'Morning out with Roo', meta: 'An hour or more, with Anna.', pts: 15 });
    if (date < NO_PM_WALK) out.push({ id: 'walk_pm', t: d === 5 ? '17:30' : '17:45', name: 'Evening walk with Roo', meta: 'With Anna.', pts: 10 });
  }
  if (d === 6) out.push({ id: 'checkin', t: '17:30', name: 'Week check-in', meta: 'On the Week tab: look back, set next week’s goals, enter the spending total.', pts: 15 });

  const min = s.proteinMin, got = Math.round(idx.protein[date] || 0);
  out.push({
    id: 'protein', t: '20:00', name: 'Protein target hit', pts: 10, auto: !!min && got >= min, locked: !!min,
    meta: min ? `${got} of ${min} g logged. Ticks itself at ${min} g.` : 'Tick it when you have hit your target.',
  });
  if (d <= 3 || d === 6) {
    out.push({
      id: 'lights', t: s.lights || '21:30', name: 'Lights out', pts: 10,
      meta: d === 3 ? 'Up for the 06:45 walk tomorrow.' : 'Up at 05:30 for the 05:45 walk tomorrow.',
    });
  }
  return out.sort((a, b) => a.t.localeCompare(b.t));
}

export const isDone = (date, task) => (task.locked ? !!task.auto : !!manual(date)[task.id]);
export const ptsFor = date => tasksFor(date).reduce((n, k) => n + (isDone(date, k) ? k.pts : 0), 0);
export const maxFor = date => tasksFor(date).reduce((n, k) => n + k.pts, 0);

export function weekRec(monday) {
  const w = store.state.weeks[monday];
  const live = w && !w.del ? w : {};
  return { goals: Array.isArray(live.goals) ? live.goals : [], spend: typeof live.spend === 'number' ? live.spend : null };
}
const goalPts = monday => weekRec(monday).goals.filter(g => g && g.d).length * GOAL_PTS;
export const weekPts = monday => weekDays(monday).reduce((n, d) => n + ptsFor(d), goalPts(monday) + gameWeekPts(monday));
export const weekMax = monday => weekDays(monday).reduce((n, d) => n + maxFor(d), 0);
export function weekTarget(monday) {
  const set = Number(store.state.settings.target);
  return set > 0 ? set : Math.round((weekMax(monday) * 0.8) / 10) * 10;
}
export const budget = () => {
  const b = store.state.settings.budget;
  return typeof b === 'number' && b >= 0 ? b : 104;
};

export function lifetime() {
  // Every day from the first thing logged up to today.
  const known = [...Object.keys(fills), ...Object.keys(idx.protein), ...store.list('days').map(r => r.id)].filter(d => /^\d{4}-\d\d-\d\d$/.test(d)).sort();
  let n = 0;
  if (known.length) for (let d = known[0], t = today(), i = 0; d <= t && i < 3000; i++, d = addDays(d, 1)) n += ptsFor(d);
  for (const w of store.list('weeks')) n += goalPts(w.id);
  for (let m = START; m <= today(); m = addDays(m, 7)) n += gameWeekPts(m);
  return n;
}

// Mornings in a row with Roo walked. Today only counts once it is ticked.
export function walkStreak() {
  let n = 0;
  for (let s = today(), i = 0; i < 400; i++, s = addDays(s, -1)) {
    const m = manual(s);
    if (m.walk_am || m.out_am) n++;
    else if (i > 0) break;
  }
  return n;
}

// Starting deadlines, taken from the budget notes and the gym programme.
// Fixed ids and an old timestamp, so any edit or delete on any device wins over them.
export function seed() {
  store.seed('admin', [
    { id: 'sa-register', text: 'Register for Self Assessment as self-employed', due: '', done: false },
    { id: 'hmrc-address', text: 'Update address with HMRC and GAC payroll', due: '', done: false },
    { id: 'money-check-nov', text: 'Monthly financial health check for November', due: '2026-12-01', done: false },
    { id: 'gym-review-3', text: 'Gym review: sessions done, what stopped the missed ones', due: '2027-01-29', done: false },
    { id: 'gym-review-4', text: 'Full gym review, decide what comes next', due: '2027-03-12', done: false },
  ]);
  // The two reviews of the November plan. Left alone if they were ticked or edited.
  store.retire('admin', ['gym-review-1', 'gym-review-2']);
}
