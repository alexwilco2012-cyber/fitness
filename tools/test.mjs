// Checks the stages, streak, shields, ranks and points, then the syncing: node tools/test.mjs
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';

const mem = new Map();
globalThis.localStorage = { getItem: k => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)) };
const RealDate = Date;
let now = '2026-12-17';
globalThis.Date = class extends RealDate {
  constructor(...a) { super(...(a.length ? a : [`${now}T18:00:00`])); }
  static now() { return new RealDate(`${now}T18:00:00`).getTime(); }
};

const store = await import('../js/store.js');
const life = await import('../js/life.js');
const prog = await import('../js/programme.js');
const { combine } = await import('../js/combine.js');
const { addDays, toNum } = await import('../js/util.js');

let n = 0;
const reset = () => { for (const c of ['sessions', 'food', 'days', 'weeks', 'admin', 'steps']) store.state[c] = {}; };
const at = d => { now = d; life.refresh(); };
const train = (date, extra = {}) => {
  const id = `s${n++}`, start = new RealDate(`${date}T17:45:00`).getTime();
  store.state.sessions[id] = { id, date, type: 'A', start, end: start + 9e5, sets: {}, t: start, ...extra };
  return id;
};
// Trains on every planned day from START up to and including `to`, except `skip`.
const trainAll = (to, skip = []) => {
  for (let d = prog.START; d <= to; d = addDays(d, 1)) {
    at(d);
    if (life.gymSlot(d) && !skip.includes(d)) train(d);
  }
  at(to);
};
let passed = 0;
const test = (name, fn) => { reset(); now = '2026-12-17'; fn(); passed++; console.log(`ok  ${name}`); };
const pick = (o, ...k) => Object.fromEntries(k.map(x => [x, o[x]]));

test('before week 1 nothing is planned and nothing is owed', () => {
  at('2026-12-17');
  assert.equal(life.gymSlot('2026-12-16'), false);
  assert.deepEqual(pick(life.game(), 'total', 'streak', 'shields'), { total: 0, streak: 0, shields: 0 });
  assert.equal(life.quest('2026-12-14').of, 0);
  assert.equal(life.tasksFor('2026-12-17').some(t => t.id === 'gym'), false);
});
test('points, goals, levels and the walk streak all begin on START', () => {
  const day = (id, done) => { store.state.days[id] = { id, date: id, done, t: 1 }; };
  for (const d of ['2026-11-16', '2026-12-17', '2026-12-18', '2026-12-19', '2026-12-20']) day(d, { walk_am: true, out_am: true, lights: true, checkin: true, gymsetup: true });
  store.state.weeks['2026-12-14'] = { id: '2026-12-14', goals: [{ t: 'Early', d: true }], t: 1 };
  at('2026-12-20');
  assert.deepEqual([life.ptsFor('2026-12-20'), life.weekPts('2026-12-14'), life.lifetime(), life.walkStreak()], [0, 0, 0, 0]);
  assert.equal(life.isDone('2026-12-20', { id: 'out_am' }), true); // the tick itself is kept
  at('2026-12-21');
  assert.deepEqual([life.lifetime(), life.walkStreak()], [0, 0]);
  day('2026-12-21', { walk_am: true });
  store.state.weeks['2026-12-21'] = { id: '2026-12-21', goals: [{ t: 'On time', d: true }], t: 1 };
  at('2026-12-21');
  assert.deepEqual([life.ptsFor('2026-12-21'), life.weekPts('2026-12-21'), life.lifetime(), life.walkStreak()], [10, 30, 30, 1]);
  day('2026-12-22', { walk_am: true }); at('2026-12-22');
  assert.deepEqual([life.lifetime(), life.walkStreak()], [40, 2]);
});
test('setup day is on the plan, and a session logged then does not score', () => {
  train('2026-12-18'); at('2026-12-18');
  assert.equal(life.tasksFor('2026-12-18').find(t => t.id === 'gymsetup').auto, true);
  assert.equal(life.ptsFor('2026-12-18'), 0);
  reset(); at('2026-12-18');
  assert.equal(life.tasksFor('2026-12-18').find(t => t.id === 'gymsetup').locked, false);
  train('2026-12-18');
  at('2026-12-21');
  assert.equal(life.game().total, 0);
  assert.equal(life.slotSession('2026-12-21'), null);
});
test('stage 1 is Monday and Wednesday, with no Christmas Day or New Year session', () => {
  at('2026-12-21');
  assert.deepEqual(life.weekSlots('2026-12-21'), ['2026-12-21', '2026-12-23']);
  assert.deepEqual(life.weekSlots('2026-12-28'), ['2026-12-28', '2026-12-30']);
  assert.deepEqual(life.weekSlots('2027-01-04'), ['2027-01-04', '2027-01-06', '2027-01-08']);
});
test('gym is at 17:45, the morning with Roo has no set time and comes first, and there is no evening walk or lights out', () => {
  at('2026-12-21');
  const time = (d, id) => life.tasksFor(d).find(t => t.id === id)?.t;
  assert.equal(time('2026-12-21', 'gym'), '17:45');
  for (let d = '2026-12-17'; d < '2026-12-31'; d = addDays(d, 1)) assert.equal(time(d, 'walk_pm'), undefined);
  for (let d = '2026-12-21'; d < '2026-12-28'; d = addDays(d, 1)) {
    const list = life.tasksFor(d);
    assert.equal(list[0].id, d < '2026-12-26' ? 'walk_am' : 'out_am');
    assert.equal(list[0].t, '');
    assert.ok(!list.some(k => k.id === 'lights'));
  }
  // Days before the change keep the evening walk, so points already earned stay.
  assert.equal(time('2026-12-16', 'walk_pm'), '17:30');
  assert.equal(time('2026-12-13', 'walk_pm'), '17:45');
  assert.equal(time('2027-01-08', 'gym'), '12:30');
});
test('a perfect run is 34 sessions, every rank on the planned date, and stage 3 on time', () => {
  const when = {};
  for (let d = prog.START; d <= '2027-03-12'; d = addDays(d, 1)) {
    at(d); if (life.gymSlot(d)) train(d); at(d);
    const r = life.game().rank; if (r && !when[r.name]) when[r.name] = d;
  }
  assert.deepEqual(when, { Recruit: '2026-12-21', Regular: '2026-12-30', Veteran: '2027-01-15', Elite: '2027-01-29', Champion: '2027-02-19', Legend: '2027-03-12' });
  assert.deepEqual(pick(life.game(), 'total', 'streak', 'shields', 'next'), { total: 34, streak: 34, shields: 2, next: null });
  assert.equal(life.stageAt('2027-01-04'), 2);
  assert.equal(life.stageAt('2027-01-31'), 2);
  assert.equal(life.stageAt('2027-02-01'), 3);
});
test('3 of 4 moves on, 2 of 4 repeats stage 1 for a fortnight', () => {
  trainAll('2027-01-04', ['2026-12-23', '2027-01-04']);
  assert.equal(life.stageAt('2027-01-04'), 2);
  reset(); now = '2026-12-17';
  trainAll('2027-01-04', ['2026-12-23', '2026-12-28', '2027-01-04']);
  assert.equal(life.stageAt('2027-01-04'), 1);
  assert.equal(life.isAgain('2027-01-04'), true);
  assert.deepEqual(life.weekSlots('2027-01-04'), ['2027-01-04', '2027-01-06']);
  assert.equal(life.stageAt('2027-01-18'), 2);
});
test('9 of 12 moves on, 8 of 12 repeats stage 2', () => {
  const miss = ['2027-01-04', '2027-01-13', '2027-01-22'];
  trainAll('2027-01-31', miss); at('2027-02-01');
  assert.equal(life.stageAt('2027-02-01'), 3);
  reset(); now = '2026-12-17';
  trainAll('2027-01-31', [...miss, '2027-01-25']); at('2027-02-01');
  assert.equal(life.stageAt('2027-02-01'), 2);
  assert.equal(life.stageAt('2027-03-01'), 3);
});
test('a missed session stays open until Sunday, then breaks a streak with no shield', () => {
  trainAll('2026-12-27', ['2026-12-23']);
  assert.equal(life.game().streak, 1);
  at('2026-12-28');
  assert.equal(life.game().streak, 0);
  assert.equal(life.game().best, 1);
  assert.equal(life.game().total, 1);
});
test('a missed session can be made up later, or done early, in the same week', () => {
  train('2026-12-21'); train('2026-12-27'); at('2026-12-28');
  assert.deepEqual(pick(life.game(), 'total', 'streak'), { total: 2, streak: 2 });
  assert.equal(life.quest('2026-12-21').won, true);
  reset(); train('2026-12-21'); train('2026-12-22'); at('2026-12-22');
  assert.equal(life.game().total, 2);
  assert.ok(life.tasksFor('2026-12-23').find(t => t.id === 'gym').meta.includes('Tuesday'));
});
test('Monday missed, Wednesday done: Wednesday fills Wednesday', () => {
  train('2026-12-23'); at('2026-12-23');
  assert.equal(life.slotSession('2026-12-21'), null);
  assert.ok(life.slotSession('2026-12-23'));
});
test('two in a day count once, and extra days do not score', () => {
  train('2026-12-21'); train('2026-12-21'); train('2026-12-23'); train('2026-12-24'); train('2026-12-26'); at('2026-12-28');
  assert.equal(life.game().total, 2);
});
test('six sessions earn a shield, and it saves the streak once', () => {
  trainAll('2027-01-06');
  assert.deepEqual(pick(life.game(), 'total', 'shields'), { total: 6, shields: 1 });
  reset(); now = '2026-12-17';
  trainAll('2027-01-17', ['2027-01-08', '2027-01-15']);
  assert.deepEqual(pick(life.game(), 'total', 'streak', 'shields'), { total: 8, streak: 8, shields: 0 });
  at('2027-01-18');
  assert.deepEqual(pick(life.game(), 'total', 'streak', 'used'), { total: 8, streak: 0, used: 1 });
});
test('points: 30 a session, bonuses and quest on the week, never on the day’s maximum', () => {
  train('2026-12-21', { full: true, sets: { ohp: [{ w: 20, r: 8, done: true }] } });
  train('2026-12-23', { sets: { ohp: [{ w: 22.5, r: 8, done: true }], rdl: [{ w: 40, r: 8, done: true }] } });
  at('2026-12-23');
  assert.equal(life.ptsFor('2026-12-21'), 30);
  assert.equal(life.gameWeekPts('2026-12-21'), 5 + 5 + 20);
  assert.equal(life.weekPts('2026-12-21'), 60 + 30);
  assert.equal(life.lifetime(), 90);
  assert.equal(life.bonusFor(store.list('sessions')[1]).best, 'ohp');
});
test('setup weights count as the first weight for a new best', () => {
  train('2026-12-18', { sets: { smithsquat: [{ w: 30, r: 8, done: true }] } });
  const id = train('2026-12-21', { sets: { smithsquat: [{ w: 35, r: 8, done: true }] } }); at('2026-12-21');
  assert.equal(life.bonusFor(store.state.sessions[id]).best, 'smithsquat');
});
test('deleting an old session does not undo a stage already passed', () => {
  for (let d = prog.START; d <= '2027-01-15'; d = addDays(d, 1)) {
    at(d); if (life.gymSlot(d) && d !== '2026-12-23') train(d, { stage: life.stageAt(d) });
  }
  at('2027-01-15');
  assert.equal(life.game().total, 9);
  store.remove('sessions', life.slotSession('2026-12-21').id); life.refresh();
  assert.equal(life.stageAt('2027-01-15'), 2);
  assert.equal(life.game().total, 8);
});
test('an unfinished or deleted session does not score', () => {
  train('2026-12-21', { end: null }); const id = train('2026-12-23'); store.remove('sessions', id); at('2026-12-23');
  assert.equal(life.game().total, 0);
});
test('old review deadlines go, unless they were touched', () => {
  store.state.admin = {
    'gym-review-1': { id: 'gym-review-1', text: 'Gym programme review', due: '2026-12-11', done: true, t: 999 },
    'gym-review-2': { id: 'gym-review-2', text: 'Full', due: '2027-02-05', done: false, t: 1 },
  };
  life.seed();
  const ids = store.list('admin').map(a => a.id);
  assert.ok(ids.includes('gym-review-1') && !ids.includes('gym-review-2'));
  assert.ok(ids.includes('gym-review-3') && ids.includes('gym-review-4'));
  const old = { settings: { t: 0 }, admin: { 'gym-review-2': { id: 'gym-review-2', due: '2027-02-05', t: 1 } } };
  assert.equal(store.merge(store.state, old).admin['gym-review-2'].del, true);
});
test('sessions saved by the old version still count in history but not in the game', () => {
  train('2026-11-18', { type: 'B', sets: { rdl: [{ w: 60, r: 8, done: true }] } }); at('2026-12-21');
  assert.equal(life.game().total, 0);
  assert.equal(prog.sessionAt('B', undefined).exercises.length, 5);
});
test('every exercise has an id that can be found', () => {
  for (const st of [1, 2, 3]) for (const k of prog.STAGES[st].order) for (const e of prog.sessionAt(k, st).exercises) assert.ok(prog.findExercise(e.id), e.id);
});
const { FORM } = await import('../js/form.js');
test('movement guides exist', () => { for (const e of prog.ALL_EXERCISES) assert.ok(FORM[e.id], e.id); });
test('clocks change and a year on: slots stay on the right days', () => {
  trainAll('2027-04-04'); at('2027-04-05');
  assert.deepEqual(life.weekSlots('2027-03-29'), ['2027-03-29', '2027-03-31', '2027-04-02']);
  at('2027-12-20');
  assert.equal(life.weekSlots('2027-12-13').length, 3);
});
test('time off is kept apart from deadlines, and carries what an old copy needs to show it as one', () => {
  store.put('admin', { id: 'd1', text: 'Car tax', due: '2027-02-01', done: false });
  store.put('admin', life.holidayRec('h1', '', '2027-04-07', '2027-04-09'));
  store.put('admin', life.holidayRec('h2', 'Lieu day', '2027-01-14'));
  assert.deepEqual(life.deadlines().map(a => a.id), ['d1']);
  assert.deepEqual(life.holidays().map(a => a.id), ['h2', 'h1']);
  const h1 = store.state.admin.h1;
  assert.deepEqual([h1.text, h1.due, h1.end, h1.done], ['Holiday', '2027-04-07', '2027-04-09', false]);
  assert.equal(life.holidayEnd(store.state.admin.h2), '2027-01-14');
  // A deleted one is gone from both lists.
  store.remove('admin', 'h2');
  assert.deepEqual(life.holidays().map(a => a.id), ['h1']);
  // Overlaps are found, a block does not clash with itself, and touching days are fine.
  assert.deepEqual(life.holidayClash(life.holidayRec('n', '', '2027-04-09', '2027-04-12')).map(h => h.id), ['h1']);
  assert.deepEqual(life.holidayClash(store.state.admin.h1), []);
  assert.deepEqual(life.holidayClash(life.holidayRec('n', '', '2027-04-10')), []);
});
test('time off dates: bad ones are refused, weekends are not counted', () => {
  assert.equal(life.holidayRec('x', '', ''), null);
  assert.equal(life.holidayRec('x', '', '2027-04-09', '2027-04-07'), null);
  assert.equal(life.holidayRec('x', '', '2027-02-30'), null);
  assert.equal(life.holidayRec('x', '', '2027-01-01', '2028-06-01'), null);
  assert.equal(life.workDays(life.holidayRec('x', '', '2026-12-22', '2026-12-28')), 5); // Tue to Mon
  assert.equal(life.workDays(life.holidayRec('x', '', '2027-09-10', '2027-09-13')), 2); // Fri to Mon
  assert.equal(life.workDays(life.holidayRec('x', '', '2027-03-06')), 0); // a Saturday
  // A record with a broken end still works, as one day.
  assert.equal(life.holidayEnd({ due: '2027-03-05', end: 'soon' }), '2027-03-05');
  assert.equal(life.holidayEnd({ due: '2027-03-05', end: '2027-03-01' }), '2027-03-05');
});
test('time off wording, and what counts as on now or to come', () => {
  const h = (from, to) => life.holidayRec('x', '', from, to);
  assert.equal(life.holidayDates(h('2027-04-07', '2027-04-09'), '2027-01-01'), 'Wed 7 to Fri 9 April');
  assert.equal(life.holidayDates(h('2027-05-31', '2027-06-04'), '2027-01-01'), 'Mon 31 May to Fri 4 June');
  assert.equal(life.holidayDates(h('2027-01-14'), '2027-01-01'), 'Thu 14 January');
  assert.equal(life.holidayDates(h('2027-04-07', '2027-04-09'), '2026-12-19'), 'Wed 7 to Fri 9 April 2027');
  assert.equal(life.holidayDates(h('2026-12-31', '2027-01-04'), '2026-12-19'), 'Thu 31 December 2026 to Mon 4 January 2027');
  const x = h('2026-12-22', '2026-12-28');
  assert.deepEqual(['2026-12-19', '2026-12-21', '2026-12-22', '2026-12-27', '2026-12-28', '2026-12-29'].map(d => life.holidayWhen(x, d)),
    ['in 3 days', 'starts tomorrow', 'on now, 6 more days', 'on now, 1 more day', 'last day today', 'over']);
  assert.equal(life.holidayWhen(h('2027-01-14'), '2027-01-14'), 'today');
  store.put('admin', { ...x, id: 'a' });
  store.put('admin', life.holidayRec('b', '', '2026-12-01', '2026-12-02'));
  assert.deepEqual(life.holidaysFrom('2026-12-19').map(a => a.id), ['a']);
  assert.equal(life.holidayOn('2026-12-25')?.id, 'a');
  assert.equal(life.holidayOn('2026-12-29'), null);
});
test('time off does not change points, streaks or the gym game', () => {
  store.state.days['2027-04-06'] = { id: '2027-04-06', date: '2027-04-06', done: { walk_am: true }, t: 1 };
  store.state.days['2027-04-07'] = { id: '2027-04-07', date: '2027-04-07', done: { walk_am: true }, t: 1 };
  trainAll('2027-04-07');
  const score = () => [life.maxFor('2027-04-07'), life.ptsFor('2027-04-07'), life.weekPts('2027-04-05'), life.lifetime(), life.walkStreak(), JSON.stringify(life.game())];
  const before = score();
  store.put('admin', life.holidayRec('h', '', '2027-04-07', '2027-04-09'));
  at('2027-04-07');
  assert.deepEqual(score(), before);
});
test('the calorie target follows the latest weigh-in, and a typed figure wins', () => {
  const before = { ...store.state.settings };
  const set = o => Object.assign(store.state.settings, { height: null, age: null, goalWeight: 80, activity: 'light', pace: 'steady', kcal: null }, o);
  const weigh = (date, weight) => { store.state.body[date] = { id: date, date, weight, t: 1 }; };
  store.state.body = {};
  at('2026-12-28');
  set({});
  assert.deepEqual(life.calorieSum().need, ['your height', 'your age', 'a weigh-in']);
  assert.equal(life.calorieText(), 'To work this out, add your height, your age and a weigh-in.');
  assert.equal(life.kcalTarget(), null);
  set({ height: 180, age: 40 });
  weigh('2026-12-10', 150); // before the start, so not used
  assert.deepEqual(life.calorieSum().need, ['a weigh-in']);
  weigh('2026-12-21', 100); // rest 1930, all 2653.75
  assert.deepEqual(life.calorieSum(), { kcal: 1950, floored: false, keep: 2650, weight: 100, weekly: 0.6 });
  store.state.body['2026-12-28'] = { id: '2026-12-28', date: '2026-12-28', weight: null, waist: 100, t: 1 };
  assert.equal(life.calorieSum().weight, 100, 'a waist on its own changes nothing');
  weigh('2026-12-27', 90); // rest 1830, all 2516.25: the cut would go below rest
  assert.equal(life.kcalTarget(), 1850);
  set({ height: 180, age: 40, pace: 'gentle' });
  assert.equal(life.kcalTarget(), 2000);
  set({ height: 180, age: 40, goalWeight: 90 });
  assert.deepEqual(life.calorieSum(), { kcal: 2500, floored: false, keep: 2500, weight: 90, weekly: 0 });
  set({ height: 180, age: 40, activity: 'gone', pace: undefined });
  assert.equal(life.kcalTarget(), 1850, 'an unknown choice uses the usual one');
  weigh('2026-12-27', 89); // rest 1820
  for (const activity of ['low', 'light']) { set({ height: 180, age: 40, activity }); assert.equal(life.kcalTarget(), 1850, 'rounding never goes below rest'); }
  assert.match(life.calorieText(), /stops there/);
  set({ height: 180, age: 40, goalWeight: 89, kcal: 2000 });
  assert.match(life.calorieText(), /at your goal\. Your own figure of 2,000 is the one in use\.$/);
  assert.deepEqual([store.merge({}, {}).settings.activity, store.merge({}, {}).settings.pace], [null, null], 'a filled-in default would win over a choice made on another device');
  set({ height: 1.8, age: 40 });
  assert.deepEqual(life.calorieSum().need, ['your height'], 'metres typed by mistake');
  set({ height: 180, age: 40, kcal: 2200 });
  assert.equal(life.kcalTarget(), 2200);
  store.state.settings = before;
  store.state.body = {};
});
test('typed numbers: commas for thousands and for decimals, units, and nonsense', () => {
  const read = { '1,850': 1850, '92,5': 92.5, '1,234.5': 1234.5, '12,345,678': 12345678, ' 80 ': 80, '82.': 82, '1,': 1, '1,85': 1.85, '.5': 0.5, '0,125': 0.125, '-5': -5, '80 kg': 80, '25g': 25, 0: 0 };
  for (const [text, n] of Object.entries(read)) assert.equal(toNum(text), n, text);
  for (const text of ['', '  ', 'abc', '12abc', '1.2.3', '1,234,5', '1.234,5', '1e5', '-', '.', 'kg', null, undefined, NaN]) assert.equal(toNum(text), null, String(text));
  assert.equal(toNum(7.25), 7.25);
});
const withSettings = (patch, fn) => { const before = store.state.settings; store.state.settings = { ...before, was: undefined, ...patch }; fn(); store.state.settings = before; };
test('a new protein target does not rescore days already gone', () => withSettings({ proteinMin: 150 }, () => {
  for (const d of ['2027-01-13', '2027-01-14', '2027-01-15']) store.state.food[d] = { id: d, date: d, name: 'x', kcal: 1, protein: 160, t: 1 };
  at('2027-01-15');
  const protein = d => life.tasksFor(d).find(k => k.id === 'protein');
  store.setSettings({ proteinMin: 170 });
  assert.deepEqual(store.state.settings.was, { proteinMin: [['2027-01-14', 150]] });
  assert.deepEqual(['2027-01-13', '2027-01-14', '2027-01-15'].map(d => protein(d).auto), [true, true, false]);
  assert.match(protein('2027-01-14').meta, /of 150 g/);
  store.setSettings({ proteinMin: 180 }); // a second change on the day adds nothing
  store.setSettings({ proteinMin: 180, budget: 90 }); // nor does saving the same figure
  assert.deepEqual(store.state.settings.was, { proteinMin: [['2027-01-14', 150]] });
  at('2027-01-20'); store.setSettings({ proteinMin: null });
  assert.deepEqual(store.state.settings.was.proteinMin, [['2027-01-14', 150], ['2027-01-19', 180]]);
  assert.deepEqual(['2027-01-14', '2027-01-15', '2027-01-19', '2027-01-20', '2027-02-01'].map(d => store.settingOn('proteinMin', d)), [150, 180, 180, null, null]);
  assert.deepEqual(['2027-01-19', '2027-01-20'].map(d => protein(d).locked), [true, false]);
}));
test('a new points target counts from its own week, and settings with no history work as before', () => withSettings({ target: null }, () => {
  at('2027-01-13'); // a Wednesday
  const usual = life.weekTarget('2027-01-04');
  assert.equal('was' in store.merge({}, {}).settings, false);
  store.setSettings({ target: 200 });
  assert.deepEqual([life.weekTarget('2027-01-04'), life.weekTarget('2027-01-11'), life.weekTarget('2027-01-18')], [usual, 200, 200]);
  at('2027-01-18'); store.setSettings({ target: 300 }); // a Monday: last week keeps its own
  assert.deepEqual([life.weekTarget('2027-01-04'), life.weekTarget('2027-01-11'), life.weekTarget('2027-01-18')], [usual, 200, 300]);
}));
test('a day’s food is added up, for the screen and the points', () => withSettings({ proteinMin: 100 }, () => {
  const d = '2027-01-12', eat = (id, kcal, protein) => { store.state.food[id] = { id, date: d, name: id, kcal, protein, t: 1 }; };
  eat('a', 300, 40); eat('b', 200.4, 30.4); at(d);
  assert.deepEqual(life.foodTotals(d), { kcal: 500, protein: 70 });
  assert.equal(life.tasksFor(d).find(k => k.id === 'protein').auto, false);
  eat('c', 100, 50); at(d);
  assert.deepEqual(life.foodTotals(d), { kcal: 600, protein: 120 });
  assert.equal(life.tasksFor(d).find(k => k.id === 'protein').auto, true);
  assert.deepEqual(life.foodTotals('2027-01-13'), { kcal: 0, protein: 0 });
}));
test('steps: the higher of the phone and the typed count, the week, the average and the goal', () => withSettings({ stepGoal: null }, () => {
  at('2026-12-29');
  const put = (d, kind, n) => store.put('steps', life.stepRec(d, kind, n));
  assert.deepEqual([life.stepsOn('2026-12-29'), life.stepAverage(), life.stepGoal()], [null, null, 8000]);
  put('2026-12-29', 'typed', 5000); put('2026-12-29', 'phone', 4000);
  assert.equal(life.stepsOn('2026-12-29'), 5000);
  put('2026-12-29', 'phone', 6200);
  assert.equal(life.stepsOn('2026-12-29'), 6200);
  put('2026-12-29', 'typed', 9000); put('2026-12-29', 'typed', 0);
  assert.equal(life.stepsOn('2026-12-29'), 6200, 'a typed 0 leaves the phone’s count');
  assert.equal(life.stepAverage(), null, 'today is not over');
  put('2026-12-28', 'phone', 10000); put('2026-12-26', 'typed', 5000); put('2026-12-20', 'typed', 90000);
  assert.equal(life.stepAverage(), 7500, 'days with no count, and before the start, are left out');
  assert.deepEqual(life.stepWeek().map(d => d.n), [null, null, null, 5000, null, 10000, 6200]);
  assert.deepEqual(['8,500', '8500 steps', ' 0 ', '8.5', '8,5', '-3', 'abc', '', '100001'].map(life.readSteps), [8500, 8500, 0, null, null, null, null, null, null]);
  store.setSettings({ stepGoal: 10000 }); assert.equal(life.stepGoal(), 10000);
  const pts = life.maxFor('2026-12-29'); store.state.steps = {}; assert.equal(life.maxFor('2026-12-29'), pts);
}));
test('steps from the phone and typed elsewhere are both kept when two devices sync', () => {
  const rec = (phone, typed, t) => ({ id: 'd', date: 'd', phone, typed, t }), copy = steps => ({ settings: { t: 1 }, steps });
  const mine = copy({ d: rec(6000, null, 30) });
  combine(copy({ d: rec(4000, null, 10) }), mine, copy({ d: rec(4000, 9000, 20) }));
  assert.deepEqual(pick(mine.steps.d, 'phone', 'typed'), { phone: 6000, typed: 9000 });
  const updated = copy({}); // a device whose last copy is from before steps were kept
  combine({ settings: { t: 1 } }, updated, copy({ d: rec(4000, 9000, 20) }));
  assert.equal(updated.steps.d.typed, 9000);
});
test('a session left open has no length', () => {
  const s = mins => ({ start: 1e12, end: 1e12 + mins * 6e4 });
  assert.deepEqual([s(0.2), s(27.4), s(240), s(241), s(2875), { start: 1e12, end: null }].map(life.sessionMins), [1, 27, 240, null, null, null]);
});
test('sessions by week: all 12 weeks of the plan, then the latest 12 once it runs past them', () => {
  const shown = day => { at(day); const w = life.planWeeks(); return [life.weekOf(day), w.length, w[0], w[11]]; };
  assert.deepEqual(shown('2026-12-20'), [0, 12, '2026-12-21', '2027-03-08']); // the day before it starts
  assert.deepEqual(shown('2026-12-27'), [1, 12, '2026-12-21', '2027-03-08']);
  assert.deepEqual(shown('2027-03-14'), [12, 12, '2026-12-21', '2027-03-08']);
  assert.deepEqual(shown('2027-03-15'), [13, 12, '2026-12-28', '2027-03-15']);
  assert.deepEqual(shown('2027-05-05'), [20, 12, '2027-02-15', '2027-05-03']); // after the clocks change
  assert.ok(life.planWeeks().every(m => life.weekSlots(m).length)); // weeks to come have boxes to fill
});
test('a booked day off does not mention work in the walk’s note', () => {
  store.put('admin', life.holidayRec('h', '', '2027-04-07', '2027-04-09'));
  at('2027-04-06');
  const note = d => life.tasksFor(d).find(k => k.id === 'walk_am').meta;
  assert.deepEqual(['2027-04-06', '2027-04-07', '2027-04-09', '2027-04-16'].map(note), ['30 minutes, before work.', '30 minutes.', '30 minutes.', '30 minutes. Working from home today.']);
});
test('the walk streak has no upper limit', () => {
  for (let d = prog.START; d <= '2028-02-29'; d = addDays(d, 1)) store.state.days[d] = { id: d, date: d, done: { walk_am: true, out_am: true }, t: 1 };
  at('2028-02-29'); assert.equal(life.walkStreak(), 436);
  delete store.state.days['2028-02-29']; at('2028-02-29'); assert.equal(life.walkStreak(), 435);
  delete store.state.days['2028-02-20']; at('2028-02-29'); assert.equal(life.walkStreak(), 8);
});
test('the saved set holds every file the page uses, and sw.js was changed along with them', () => {
  const read = f => fs.readFileSync(new URL(`../${f}`, import.meta.url)), text = f => read(f).toString().replace(/\r\n/g, '\n');
  const sw = text('sw.js'), page = text('index.html');
  const shell = eval(sw.match(/const SHELL = (\[.*?\]);/s)[1]).filter(f => f !== './'), scripts = fs.readdirSync(new URL('../js', import.meta.url)).map(f => `js/${f}`).sort();
  assert.deepEqual(shell.filter(f => f.startsWith('js/')).sort(), scripts);
  assert.deepEqual([...page.matchAll(/modulepreload" href="([^"]+)/g)].map(m => m[1]).sort(), scripts);
  for (const [, f] of page.matchAll(/(?:href|src)="([^#"]+)"/g)) assert.ok(shell.includes(f), f);
  const sum = createHash('sha256');
  for (const f of shell) sum.update(f.endsWith('.png') ? read(f) : text(f));
  const stamp = sum.digest('hex').slice(0, 12);
  assert.equal(sw.match(/const STAMP = '(.*?)'/)[1], stamp, `the app's files have changed. In sw.js raise the number in CACHE and set STAMP to '${stamp}'`);
});
console.log(`\n${passed} passed`);

globalThis.Date = RealDate;
await import('./sync.test.mjs');
