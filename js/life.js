// The daily plan and the scoring built on top of it.
// Gym and protein tick themselves from the training and food logs and cannot be ticked by hand
// (`locked`); the rest are ticked by hand.

import { SETUP, START, WEEKS, STAGES, SESSIONS, RANKS } from './programme.js';
import * as store from './store.js';
import { iso, parse, today, addDays, daysBetween, toNum } from './util.js';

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

let idx = { food: {} };
let blocks = []; // the stages as they actually run: { from, stage, again }
let fills = {}; // slot date -> the session that filled it
let bonus = {}; // session id -> { full, best }

const blockAt = date => blocks.findLast(b => b.from <= date) || blocks[0];
export const stageAt = date => blockAt(date).stage;
export const gymSlot = s => s >= START && STAGES[stageAt(s)].days.includes(dow(s));
export const weekSlots = monday => weekDays(monday).filter(gymSlot);
export const slotSession = slot => fills[slot] || null;
export const weekOf = date => Math.floor(daysBetween(START, date) / 7) + 1;
// The Mondays of all 12 weeks of the plan, or of the latest 12 once it runs past them, because a stage
// can repeat.
export function planWeeks() {
  const last = Math.max(WEEKS, weekOf(today()));
  return Array.from({ length: WEEKS }, (_, i) => addDays(START, (last - WEEKS + i) * 7));
}

// A session's length in whole minutes, or null when it was left open.
const LEFT_OPEN = 4 * 36e5;
export const leftOpen = (s, now = Date.now()) => (s.end || now) - s.start > LEFT_OPEN;
export const sessionMins = s => (!s.end || leftOpen(s) ? null : Math.max(1, Math.round((s.end - s.start) / 60000)));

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
  const food = {}, byDate = {};
  for (const f of store.list('food')) {
    const sum = food[f.date] ||= { kcal: 0, protein: 0 };
    sum.kcal += f.kcal || 0; sum.protein += f.protein || 0;
  }
  const log = store.list('sessions').filter(s => s.end).sort((a, b) => a.start - b.start);
  for (const s of log) if (s.date >= START && !byDate[s.date]) byDate[s.date] = s;
  idx = { food };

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
// What was eaten on a day, as of the last refresh().
export function foodTotals(date) {
  const f = idx.food[date];
  return { kcal: Math.round(f?.kcal || 0), protein: Math.round(f?.protein || 0) };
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
  const d = dow(date), out = [];
  if (date === SETUP) {
    // Ticks itself once a session is logged that day; it can also be ticked by hand.
    const logged = store.list('sessions').some(s => s.end && s.date === SETUP);
    out.push({ id: 'gymsetup', t: '12:30', name: 'Garage setup', auto: logged, locked: logged, pts: 10,
      meta: logged ? 'Session logged.' : 'Ten minutes to find your starting weights. Log it as Session A and Monday’s weights fill themselves in.' });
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
    out.push({ id: 'walk_am', t: '', name: 'Walk Roo, then her breakfast', meta: holidayOn(date) ? '30 minutes.' : '30 minutes, before work.', pts: 10 });
    if (date < NO_PM_WALK) out.push({ id: 'walk_pm', t: '17:30', name: 'Evening walk with Roo', meta: 'Straight after getting home.', pts: 10 });
  } else if (d === 4) {
    out.push({ id: 'walk_am', t: '', name: 'Walk Roo, then her breakfast', meta: holidayOn(date) ? '30 minutes.' : '30 minutes. Working from home today.', pts: 10 });
  } else {
    out.push({ id: 'out_am', t: '', name: 'Morning out with Roo', meta: 'An hour or more, with Anna.', pts: 15 });
    if (date < NO_PM_WALK) out.push({ id: 'walk_pm', t: d === 5 ? '17:30' : '17:45', name: 'Evening walk with Roo', meta: 'With Anna.', pts: 10 });
  }
  if (d === 6) out.push({ id: 'checkin', t: '17:30', name: 'Week check-in', meta: 'Look back, set next week’s goals, enter the spending total.', pts: 15 });

  const min = store.settingOn('proteinMin', date), got = foodTotals(date).protein;
  out.push({
    id: 'protein', t: '20:00', name: 'Protein target hit', pts: 10, auto: !!min && got >= min, locked: !!min,
    meta: min ? `${got} of ${min} g logged. Ticks itself at ${min} g.` : 'Tick it when you have hit your target.',
  });
  // Roo's morning has no set time, so it comes first.
  return out.sort((a, b) => a.t.localeCompare(b.t));
}

export const isDone = (date, task) => (task.locked ? !!task.auto : !!manual(date)[task.id]);
// Points and streaks begin on START. Ticks before it are kept but score nothing.
export const started = date => date >= START;
export const ptsFor = date => (started(date) ? tasksFor(date) : []).reduce((n, k) => n + (isDone(date, k) ? k.pts : 0), 0);
export const maxFor = date => tasksFor(date).reduce((n, k) => n + k.pts, 0);

export function weekRec(monday) {
  const w = store.state.weeks[monday];
  const live = w && !w.del ? w : {};
  return { goals: Array.isArray(live.goals) ? live.goals : [], spend: typeof live.spend === 'number' ? live.spend : null };
}
const goalPts = monday => (started(monday) ? weekRec(monday).goals.filter(g => g && g.d).length * GOAL_PTS : 0);
export const weekPts = monday => weekDays(monday).reduce((n, d) => n + ptsFor(d), goalPts(monday) + gameWeekPts(monday));
export const weekMax = monday => weekDays(monday).reduce((n, d) => n + maxFor(d), 0);
export function weekTarget(monday) {
  const set = Number(store.settingOn('target', addDays(monday, 6)));
  return set > 0 ? set : Math.round((weekMax(monday) * 0.8) / 10) * 10;
}
export const budget = () => {
  const b = store.state.settings.budget;
  return typeof b === 'number' && b >= 0 ? b : 104;
};

export function lifetime() {
  let n = 0;
  for (let d = START, t = today(); d <= t; d = addDays(d, 1)) n += ptsFor(d);
  for (const w of store.list('weeks')) n += goalPts(w.id);
  for (let m = START; m <= today(); m = addDays(m, 7)) n += gameWeekPts(m);
  return n;
}

// Mornings in a row with Roo walked. Today only counts once it is ticked.
export function walkStreak() {
  let n = 0;
  for (let s = today(); started(s); s = addDays(s, -1)) {
    const m = manual(s);
    if (m.walk_am || m.out_am) n++;
    else if (s < today()) break;
  }
  return n;
}

// ---------- time off ----------
// Holidays are saved with the deadlines and marked kind: 'holiday'. A copy of the app that does not
// know about them still keeps them, and shows each one as a deadline dated on its first day.
// `due` is the first day off and `end` the last. One day off has no `end`, or the same date twice.

export const HOLIDAY = 'Holiday'; // what one is called when it has no name
export const MAX_HOLIDAY_DAYS = 366;
const isDay = s => typeof s === 'string' && /^\d{4}-\d\d-\d\d$/.test(s) && iso(parse(s)) === s;
export const isHoliday = a => !!a && a.kind === 'holiday' && isDay(a.due);
export const holidayEnd = h => (isDay(h.end) && h.end > h.due ? h.end : h.due);
export const holidayName = h => (typeof h.text === 'string' && h.text.trim()) || HOLIDAY;
export const deadlines = () => store.list('admin').filter(a => !isHoliday(a));
export const holidays = () => store.list('admin').filter(isHoliday).sort((a, b) => a.due.localeCompare(b.due) || holidayEnd(a).localeCompare(holidayEnd(b)) || a.id.localeCompare(b.id));
export const holidayOn = date => holidays().find(h => h.due <= date && date <= holidayEnd(h)) || null;
// Those going on now or still to come, soonest first.
export const holidaysFrom = date => holidays().filter(h => holidayEnd(h) >= date);
// Monday to Friday days in it. A weekend inside a break is not counted.
export function workDays(h) {
  let n = 0;
  for (let d = h.due, end = holidayEnd(h), i = 0; d <= end && i <= MAX_HOLIDAY_DAYS; d = addDays(d, 1), i++) if (dow(d) < 5) n++;
  return n;
}
// A new record, or null when the dates cannot be used.
export function holidayRec(id, name, from, to) {
  const end = to || from;
  if (!isDay(from) || !isDay(end) || end < from || daysBetween(from, end) > MAX_HOLIDAY_DAYS) return null;
  return { id, kind: 'holiday', text: (typeof name === 'string' && name.trim()) || HOLIDAY, due: from, end, done: false };
}

// Time off already booked that shares a day with `rec`. `rec` itself is left out, so it can be changed.
export const holidayClash = rec => holidays().filter(h => h.id !== rec.id && h.due <= holidayEnd(rec) && rec.due <= holidayEnd(h));

// Written out by hand, so every device words a date the same way.
const DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const dayText = (s, month, year) => `${DAY_NAMES[dow(s)]} ${Number(s.slice(8))}${month ? ` ${MONTH_NAMES[Number(s.slice(5, 7)) - 1]}` : ''}${year ? ` ${s.slice(0, 4)}` : ''}`;
// "Wed 7 to Fri 9 April". The year is added when it is not this year.
export function holidayDates(h, now = today()) {
  const a = h.due, b = holidayEnd(h), split = a.slice(0, 4) !== b.slice(0, 4), year = split || b.slice(0, 4) !== now.slice(0, 4);
  if (a === b) return dayText(a, true, year);
  return `${dayText(a, a.slice(0, 7) !== b.slice(0, 7), split)} to ${dayText(b, true, year)}`;
}
// "in 12 days", "starts tomorrow", "today", "on now, 3 more days", "last day today", "over".
export function holidayWhen(h, now = today()) {
  const n = daysBetween(now, h.due), left = daysBetween(now, holidayEnd(h));
  if (n > 1) return `in ${n} days`;
  if (n === 1) return 'starts tomorrow';
  if (left < 0) return 'over';
  if (left === 0) return n === 0 ? 'today' : 'last day today';
  return `on now, ${left} more day${left === 1 ? '' : 's'}`;
}

// ---------- steps ----------
// One record a day. `phone` is what the iPhone counted and `typed` what was entered by hand. They are kept
// apart, so neither can wipe out the other when two devices sync, and the higher one is the day's count.

export const STEP_GOAL = 8000; // used until another goal is typed in
export const MAX_STEPS = 100000;
export const stepGoal = () => Math.round(store.state.settings.stepGoal) || STEP_GOAL;
const stepDay = date => { const r = store.state.steps[date]; return r && !r.del ? r : null; };
// A day's steps, or null when there is no count for it.
export const stepsOn = date => { const r = stepDay(date); return Math.max(r?.phone || 0, r?.typed || 0) || null; };
// The day's record with one of the two counts changed. A typed 0 takes the typed count off.
export const stepRec = (date, kind, n) => ({ phone: null, typed: null, ...stepDay(date), id: date, date, [kind]: n || null });
// A typed count, or null when it is not a whole number that could be one.
export function readSteps(text) {
  const n = toNum(text);
  return Number.isInteger(n) && n >= 0 && n <= MAX_STEPS ? n : null;
}
// The seven days up to `end`, oldest first.
export const stepWeek = (end = today()) => [6, 5, 4, 3, 2, 1, 0].map(i => { const date = addDays(end, -i); return { date, n: stepsOn(date) }; });
// The average over the seven days before today, leaving out days with no count. Today is not over yet.
export function stepAverage() {
  const counts = stepWeek(addDays(today(), -1)).filter(d => d.n && started(d.date)).map(d => d.n);
  return counts.length ? Math.round(counts.reduce((a, b) => a + b, 0) / counts.length) : null;
}

// ---------- calories ----------
// Mifflin-St Jeor (the version for men) for the energy used at rest, times how active the days are,
// less a daily cut until the goal weight is reached. Worked out from the latest weigh-in, never saved,
// so it follows the weight on every device. A calorie figure typed in by hand is used instead.

export const ACTIVITY = [
  { id: 'low', name: 'Mostly sitting', x: 1.2 },
  { id: 'light', name: 'Daily walks and a few gym sessions', x: 1.375 },
  { id: 'high', name: 'On your feet and training hard most days', x: 1.55 },
];
export const PACE = [
  { id: 'gentle', name: 'Gentle', cut: 500 },
  { id: 'steady', name: 'Steady', cut: 700 },
];
// Saved as empty until picked: a filled-in default would look like a change to the syncing and could
// undo a choice made on another device.
export const activityNow = () => ACTIVITY.find(a => a.id === store.state.settings.activity) || ACTIVITY[1];
export const paceNow = () => PACE.find(p => p.id === store.state.settings.pace) || PACE[1];
const KCAL_PER_KG = 7700;
const within = (v, lo, hi) => typeof v === 'number' && v >= lo && v <= hi;
const to50 = n => Math.round(n / 50) * 50;
export const commas = n => String(n).replace(/\B(?=(\d{3})+$)/g, ',');

// { kcal, floored, keep, weight, weekly } or, when something is missing, { need: [what is missing] }.
export function calorieSum() {
  const s = store.state.settings, now = today();
  const last = store.list('body').filter(b => b.weight && started(b.date) && b.date <= now).sort((a, b) => a.date.localeCompare(b.date)).pop();
  const need = [];
  if (!within(s.height, 120, 230)) need.push('your height');
  if (!within(s.age, 18, 100)) need.push('your age');
  if (!within(s.goalWeight, 30, 400)) need.push('a goal weight');
  if (!within(last?.weight, 30, 400)) need.push('a weigh-in');
  if (need.length) return { need };
  const weight = last.weight, rest = 10 * weight + 6.25 * s.height - 5 * s.age + 5;
  const all = rest * activityNow().x;
  const cut = weight > s.goalWeight ? paceNow().cut : 0;
  const floor = Math.ceil(rest / 50) * 50, kcal = Math.max(to50(all - cut), floor); // never below what the body uses at rest
  return { kcal, floored: all - cut < rest, keep: to50(all), weight, weekly: cut ? Math.round(((all - kcal) * 70) / KCAL_PER_KG) / 10 : 0 };
}
// The day's calorie target: the figure typed in, or the one worked out, or null.
export const kcalTarget = () => store.state.settings.kcal || calorieSum().kcal || null;
// The same sum in words, for the settings pages.
export function calorieText() {
  const c = calorieSum();
  if (c.need) return `To work this out, add ${c.need.join(', ').replace(/, ([^,]*)$/, ' and $1')}.`;
  const from = `At ${Math.round(c.weight * 10) / 10} kg, about ${commas(c.keep)} kcal a day keeps your weight steady.`;
  const own = store.state.settings.kcal ? ` Your own figure of ${commas(store.state.settings.kcal)} is the one in use.` : '';
  if (!c.weekly) return `${from} You are at your goal${own ? `.${own}` : ', so that is the target.'}`;
  return `${from} ${commas(c.kcal)} should lose about ${c.weekly} kg a week.${c.floored ? ' The target stops there because your body uses about that much at rest.' : ''}${own}`;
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
