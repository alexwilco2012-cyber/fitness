import { START, WEEKS, SESSIONS, STAGES, RANKS, ALL_EXERCISES, START_LIFTS, REVIEW_DATES, REVIEW_QUESTIONS, GUIDE, sessionAt, findExercise } from './programme.js';
import { FORM } from './form.js';
import * as store from './store.js';
import * as sync from './sync.js';
import * as life from './life.js';
import { pad, parse, today, addDays, daysBetween, toNum } from './util.js';

// ---------- helpers ----------

const $ = sel => document.querySelector(sel);
const fmt = (s, opts) => parse(s).toLocaleDateString('en-GB', opts);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const show = n => (n == null || n === '' ? '' : String(Math.round(n * 100) / 100));
const round25 = n => Math.round(n / 2.5) * 2.5;
const LIMITS = { height: [120, 230, 'Height in cm'], age: [18, 100, 'Age'], kcal: [500, 10000, 'Calories'] };
const CHECK = '<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';

const range = ex => (ex.lo === ex.hi ? `${ex.lo}` : `${ex.lo}–${ex.hi}`) + (ex.side ? ' each side' : '');
const restText = ex => (ex.rest ? (ex.rest >= 120 ? `${ex.rest / 60} min rest` : `${ex.rest} sec rest`) + (/[ab]$/.test(ex.tag) ? ' after the pair' : '') : `straight to ${ex.next}`);

const finished = () => store.list('sessions').filter(s => s.end).sort((a, b) => a.start - b.start);
// A session with no stage was left open by the November version, so it is not offered again.
const active = () => store.list('sessions').find(s => !s.end && s.stage) || null;
// The next session in order, starting again from A when a new stage begins.
function nextType() {
  const stage = life.stageAt(today()), { order } = STAGES[stage];
  const last = finished().filter(s => s.date >= START && s.stage === stage).pop();
  return last ? order[(order.indexOf(last.type) + 1) % order.length] : order[0];
}
function lastSetsFor(exId) {
  const done = finished();
  for (let i = done.length - 1; i >= 0; i--) {
    const sets = (done[i].sets[exId] || []).filter(x => x.done);
    if (sets.length) return { sets, date: done[i].date };
  }
  return null;
}
// What to load on the bar today, and why.
function plan(ex) {
  const last = lastSetsFor(ex.id);
  if (last) {
    const top = last.sets.length >= 2 && last.sets.every(x => (x.r || 0) >= ex.hi);
    if (top && typeof ex.inc === 'number') {
      return { weights: last.sets.map(x => (x.w ? x.w + ex.inc : x.w)), hint: `Every set hit ${ex.hi} last time. Up ${ex.inc} kg today.`, last };
    }
    if (top && ex.inc === 'plate') {
      return { weights: last.sets.map(x => x.w), hint: `Every set hit ${ex.hi} last time. Add one plate or the micro plate.`, last };
    }
    return { weights: last.sets.map(x => x.w), hint: '', last };
  }
  // Stage 1 lifts start by feel, so an old weight entered for one of them is not used.
  const lw = START_LIFTS.includes(ex.id) && store.state.settings.lastWeights[ex.id];
  if (lw) return { weights: [round25(lw * 0.725)], hint: `Starting at 70–75% of ${show(lw)} kg. Drop it if that feels heavy.`, last: null };
  return { weights: [], hint: ex.inc == null ? '' : 'No weight logged yet. Start light: you should finish with about 5 reps left.', last: null };
}

// ---------- UI state ----------

let foodDate = today();
let planDate = today();
let weekSel = life.mondayOf(today());
let lastToday = today();
let offAll = false; // the whole time-off list, or only the next few
const OFF_SHOWN = 3;
let liftSel = 'smithsquat';
let sheet = null;
let rest = null; // the rest being counted down: { end, label, rung }
let audio = null;

const route = () => {
  const r = location.hash.slice(1);
  return ['today', 'week', 'train', 'food', 'progress', 'settings'].includes(r) ? r : 'today';
};

// The food date, when the calendar has moved on but the screen has not yet.
const foodDay = () => (foodDate === lastToday ? today() : foodDate);

let drawn = null; // the data the page was last drawn from
let drawnPage = '';
let drawnKey = ''; // what it said about the sync key
let jump = ''; // where on the next page to go to, instead of the top
let behind = false; // something has changed since, but a form is in use
let pressed = false; // a finger is down, so what is under it has to stay

function render() {
  const r = route();
  // Follow the calendar if the app was left open overnight.
  const t = today();
  if (t !== lastToday) {
    if (planDate === lastToday) planDate = t;
    if (foodDate === lastToday) foodDate = t;
    if (weekSel === life.mondayOf(lastToday)) weekSel = life.mondayOf(t);
    lastToday = t;
  }
  const page = `${r} ${{ today: planDate, week: weekSel, food: foodDate }[r] || ''}`, putBack = keepPlace(page === drawnPage);
  life.refresh();
  $('#view').innerHTML = views[r]();
  putBack();
  drawn = store.state; drawnPage = page; drawnKey = keyCard(); behind = false;
  document.querySelectorAll('#tabs a').forEach(a => a.classList.toggle('on', a.dataset.tab === r));
  keepAwake();
}

const TYPED = 'input:not([type=checkbox]):not([type=file])';
// What has been typed but not saved. The boxes of a gym session save as they are typed in.
const halfTyped = () => [...$('#view').querySelectorAll(TYPED)].filter(i => i.value !== i.defaultValue && !i.dataset.setin);
const clearTyped = (...ids) => ids.forEach(id => { const i = $(id); i.value = i.defaultValue; });
// A way to find the same control again on the page drawn next, or '' when it has nothing to go by.
function nameOf(el) {
  if (el.id) return `#${el.id}`;
  if (el.tagName === 'SUMMARY') return `details[data-k="${el.parentElement.dataset.k}"] > summary`;
  const form = el.closest('form')?.dataset.form, marks = [...el.attributes].filter(a => /^(data-|href$)/.test(a.name)).map(a => `[${a.name}="${CSS.escape(a.value)}"]`).join('');
  return form || marks ? `${form ? `form[data-form="${form}"] ` : ''}${el.tagName}${marks}` : '';
}

// Drawing replaces the whole page, so the focus, the scrolling and, on the same page, the open guides and
// anything half-typed are noted first. The function given back puts them on the new one.
function keepPlace(samePage) {
  const view = $('#view'), el = document.activeElement, y = window.scrollY, x = $('.chips')?.scrollLeft;
  const focus = view.contains(el) && nameOf(el), caret = focus && el.matches('input[type=text]') ? [el.selectionStart, el.selectionEnd] : null;
  const open = samePage ? [...view.querySelectorAll('details[open]')].map(d => d.dataset.k) : [];
  const typed = samePage ? halfTyped().map(i => [nameOf(i), i.value]) : [];
  return () => {
    for (const d of view.querySelectorAll('details')) if (open.includes(d.dataset.k)) d.open = true;
    for (const [name, value] of typed) { const i = view.querySelector(name); if (i) i.value = value; }
    const now = focus && view.querySelector(focus);
    if (now) { now.focus({ preventScroll: true }); if (caret) now.setSelectionRange(...caret); }
    if (x && $('.chips')) $('.chips').scrollLeft = x;
    window.scrollTo(0, y);
  };
}

// For changes that were not asked for here: a sync, another day, coming back to the app. They wait while
// something is being typed, and are shown as soon as that is over.
const inUse = () => !!sheet || pressed || halfTyped().length > 0 || !!document.activeElement?.matches(`${TYPED}, select`);
function redraw() {
  if (inUse()) behind = true; else render();
}
const catchUp = () => { if (behind) setTimeout(() => { if (behind) redraw(); }, 300); };

// ---------- shared pieces ----------

function meter(label, value, unit, target, zoneMin) {
  const max = Math.max(target || 0, value, 1);
  const pct = Math.min(100, (value / max) * 100);
  const over = unit === 'kcal' && target && value > target;
  const goal = target ? (zoneMin ? `${zoneMin}–${target} ${unit}` : `${target} ${unit}`) : 'no target set';
  const zone = zoneMin && target ? `<span class="zone" style="left:${(zoneMin / max) * 100}%"></span>` : '';
  return `<div class="meter"><div class="top"><span>${label}</span><span><b>${value}</b> <span class="muted">/ ${goal}</span></span></div>
    <div class="bar${over ? ' over' : ''}"><i style="width:${pct}%"></i>${zone}</div></div>`;
}
function nutritionCard(date, withButton) {
  const t = life.foodTotals(date), from = store.settingOn('proteinMin', date), to = store.state.settings.proteinMax;
  return `<div class="card"><h3>${date === today() ? 'Eaten today' : 'Eaten'}</h3>
    ${meter('Protein', t.protein, 'g', to && Math.max(to, from || 0), from)}
    ${meter('Calories', t.kcal, 'kcal', life.kcalTarget())}
    ${withButton ? '<div style="margin-top:14px"><button class="btn block" data-act="food-open">Add food</button></div>' : ''}
  </div>`;
}
function weekDots() {
  const cells = life.weekSlots(life.mondayOf(today())).map(slot => {
    const s = life.slotSession(slot);
    return `<div class="dot${s ? ' done' : ''}">${s ? s.type : '·'}<small>${fmt(s ? s.date : slot, { weekday: 'short' })}</small></div>`;
  }).join('');
  return cells ? `<div class="card"><h3>Gym this week</h3><div class="dots">${cells}</div></div>` : '';
}
const SHIELD = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l7 2.6v5.2c0 4.6-2.9 8.2-7 10.2-4.1-2-7-5.6-7-10.2V5.6z"/></svg>';
const shieldRow = n => `<span class="shields" role="img" aria-label="${n} of ${life.MAX_SHIELDS} shields">${Array.from({ length: life.MAX_SHIELDS }, (_, i) => `<i class="${i < n ? 'on' : ''}">${SHIELD}</i>`).join('')}</span>`;
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const rewardOf = rank => (rank?.reward ? (store.state.settings[rank.reward] || '').trim() : '');
// Rank, streak, shields and this week's quest. The full version, with every rank, is on Train.
function gameCard(full) {
  const g = life.game(), q = life.quest(life.mondayOf(today()));
  const from = g.rank?.at || 0;
  const pct = g.next ? ((g.total - from) / (g.next.at - from)) * 100 : 100;
  const prize = rewardOf(g.next);
  const nextLine = g.next
    ? `${plural(g.next.at - g.total, 'session')} to ${g.next.name}${prize ? `. Reward: ${esc(prize)}` : ''}`
    : `${plural(g.total, 'session')} done. Top rank.`;
  const questLine = !q.of ? `First quest starts ${fmt(START, { weekday: 'long', day: 'numeric', month: 'long' })}.`
    : q.won ? `Quest complete: every session this week. +${life.QUEST_PTS}`
    : `This week’s quest: ${q.done} of ${plural(q.of, 'session')}. Worth +${life.QUEST_PTS}`;
  const ladder = RANKS.map(r => {
    const prize = rewardOf(r), got = g.total >= r.at;
    return `<div class="rk${got ? ' got' : ''}"><span class="num">${r.at}</span><div class="grow"><div class="nm">${r.name}</div>${r.reward ? `<div class="meta">${prize ? `${got ? 'You have earned' : 'Reward'}: ${esc(prize)}` : '<a href="#settings">Choose a reward</a>'}</div>` : ''}</div>${got ? CHECK : ''}</div>`;
  }).join('');
  return `<div class="card game"><div class="row between"><h3 style="margin:0">Training rank</h3>${shieldRow(g.shields)}</div>
    <div class="row between" style="align-items:baseline;margin-top:6px"><span class="big">${g.rank ? g.rank.name : 'Unranked'}</span><span class="muted small">Streak <b class="num">${g.streak}</b>${g.best > g.streak ? ` · best ${g.best}` : ''}</span></div>
    <div class="bar${g.next ? '' : ' hit'}"><i style="width:${pct}%"></i></div>
    <p class="small" style="margin-top:8px">${nextLine}</p>
    <p class="small ${q.won ? 'won' : 'muted'}" style="margin-top:4px">${questLine}</p>
    ${full ? `<p class="muted small" style="margin-top:4px">${g.shields < life.MAX_SHIELDS ? `${plural(g.toShield, 'session')} to the next shield. ` : 'Both shields ready. '}A missed session uses a shield and your streak survives.</p>
    <details class="how" data-k="ranks"><summary>All ranks</summary><div class="ranks">${ladder}</div></details>` : ''}</div>`;
}
const money = n => `£${Math.round(n * 100) % 100 === 0 ? Math.round(n) : n.toFixed(2)}`;
const dayMonth = s => fmt(s, { day: 'numeric', month: 'short' });
const startText = () => `Points ${life.started(today()) ? 'started' : 'start'} on ${fmt(START, { weekday: 'long', day: 'numeric', month: 'long' })}`;
function scoreCard(date) {
  if (!life.started(date)) return `<div class="card"><h2>${startText()}</h2><p class="muted small" style="margin-top:4px">${life.started(today()) ? 'Days before it score nothing.' : 'You can tick things off before then, but nothing scores until that day.'}</p></div>`;
  const m = life.mondayOf(date), wp = life.weekPts(m), wt = life.weekTarget(m);
  const pct = wt ? Math.min(100, (wp / wt) * 100) : 0;
  const tile = (label, value) => `<div class="stat"><span>${label}</span><b class="num">${value}</b></div>`;
  const label = m === life.mondayOf(today()) ? 'This week' : `Week of ${dayMonth(m)}`;
  return `<div class="card"><div class="row between" style="align-items:baseline"><div><span class="big num">${life.ptsFor(date)}</span> <span class="muted">of ${life.maxFor(date)} points</span></div><a class="link small" href="#week">Week</a></div>
    <div class="meter" style="margin-top:8px"><div class="top"><span>${label}</span><span><b>${wp}</b> <span class="muted">/ ${wt} points</span></span></div>
    <div class="bar${wp >= wt ? ' hit' : ''}"><i style="width:${pct}%"></i></div></div>
    <div class="stats three" style="margin:12px 0 0">${tile('Gym streak', life.game().streak)}${tile('Walk streak', life.walkStreak())}${tile('Level', Math.floor(life.lifetime() / life.LEVEL_PTS) + 1)}</div></div>`;
}
function planCard(date) {
  const future = date > today();
  const rows = life.tasksFor(date).map(k => {
    const done = life.isDone(date, k);
    return `<div class="tl${done ? ' done' : ''}"><span class="tm num">${esc(k.t)}</span>
      <div class="grow"><div class="nm">${esc(k.name)}</div><div class="meta">${esc(k.meta)}</div></div>
      ${life.started(date) ? `<span class="pill${done ? '' : ' plain'}">+${k.pts}</span>` : ''}
      <button class="tick" data-act="day-tick" data-id="${k.id}" aria-label="${esc(k.name)} done" aria-pressed="${done}" ${future || k.locked ? 'disabled' : ''}>${CHECK}</button></div>`;
  }).join('');
  return `<div class="card"><h3>${date === today() ? 'Today’s plan' : 'Plan'}</h3>${rows}
    ${future ? '<p class="muted small" style="margin-top:8px">This day has not happened yet, so it cannot be ticked.</p>' : ''}</div>`;
}
// Setup, movement steps, faults to watch for and a demo link for one exercise.
function howBlock(ex, summary, extra = '') {
  const f = FORM[ex.id] || { how: [], watch: [] };
  const demo = `https://www.youtube.com/results?search_query=${encodeURIComponent(`${ex.name.split(',')[0]} ${ex.kit === 'Smith' ? 'smith machine ' : ''}proper form`)}`;
  return `<details class="how" data-k="how-${ex.id}"><summary>${summary}</summary>
    <h4>Setup</h4><p>${esc(ex.setup)}</p>
    ${f.how.length ? `<h4>The movement</h4><ol>${f.how.map(x => `<li>${esc(x)}</li>`).join('')}</ol>` : ''}
    ${f.watch.length ? `<h4>Watch for</h4><ul>${f.watch.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
    ${extra}
    <a href="${demo}" target="_blank" rel="noopener">Watch a demo on YouTube</a></details>`;
}
const measurements = () => store.list('body').sort((a, b) => a.date.localeCompare(b.date));
// Weight, waist and lifts are measured from the first entry on or after the start date.
// Earlier ones stay saved. Until that day the latest one is still shown, with no change worked out.
const counted = () => measurements().filter(b => life.started(b.date));
const startDay = () => fmt(START, { weekday: 'long', day: 'numeric', month: 'long' });
const signed = n => `${n > 0 ? '+' : n < 0 ? '−' : ''}${show(Math.abs(n))}`;
function weightCard() {
  const begun = life.started(today());
  const w = (begun ? counted() : measurements().slice(-1)).filter(b => b.weight);
  const first = w[0], last = w[w.length - 1];
  const goal = store.state.settings.goalWeight;
  let line = begun ? 'Log your weight to set your starting point.' : `Tracking starts ${startDay()}.`;
  if (last) {
    const parts = [`Last logged ${last.date === today() ? 'today' : fmt(last.date, { weekday: 'short', day: 'numeric', month: 'short' })}`];
    if (!begun) parts.push(`tracking starts ${startDay()}`);
    if (w.length > 1) parts.push(`${signed(last.weight - first.weight)} kg since ${fmt(first.date, { day: 'numeric', month: 'short' })}`);
    if (goal && last.weight > goal) parts.push(`${show(last.weight - goal)} kg to goal`);
    line = parts.join(' · ');
  }
  return `<div class="card"><div class="row between"><h3 style="margin:0">Weight</h3><a class="link small" href="#progress">Graph</a></div>
    <div class="row" style="margin-top:8px"><div class="grow"><span class="big num">${last ? show(last.weight) : '–'}</span> <span class="muted">kg</span></div>
      <input id="w-quick" type="text" inputmode="decimal" placeholder="Today, kg" aria-label="Today's weight in kg" style="width:112px"><button class="btn primary" data-act="weight-quick">Log</button></div>
    <p class="muted small" style="margin-top:6px">${line}</p></div>`;
}
function weightStats() {
  const w = counted().filter(b => b.weight);
  if (!w.length) return '';
  const first = w[0], last = w[w.length - 1];
  const goal = store.state.settings.goalWeight;
  const tile = (label, value) => `<div class="stat"><span>${label}</span><b class="num">${value}</b></div>`;
  return `<div class="stats">${tile('Start', show(first.weight))}${tile('Now', show(last.weight))}${tile('Change', signed(last.weight - first.weight))}${tile('To goal', goal ? (last.weight > goal ? show(last.weight - goal) : 'Reached') : '–')}</div>`;
}
function lineChart(points, unit, goal = null) {
  if (!points.length) return `<p class="muted small">${life.started(today()) ? 'Nothing logged yet.' : `Starts ${startDay()}.`}</p>`;
  if (points.length === 1) return `<p class="small"><b>${show(points[0].y)} ${unit}</b> <span class="muted">on ${fmt(points[0].x, { day: 'numeric', month: 'short' })}. One more entry draws the trend.</span></p>`;
  const W = 340, H = 150, L = 36, R = 48, T = 12, B = 22;
  const xs = points.map(p => parse(p.x).getTime());
  const ys = points.map(p => p.y);
  let lo = Math.min(...ys), hi = Math.max(...ys);
  if (goal != null) { lo = Math.min(lo, goal); hi = Math.max(hi, goal); }
  if (hi === lo) { hi += 1; lo -= 1; }
  const padY = (hi - lo) * 0.12; lo -= padY; hi += padY;
  const x0 = xs[0], x1 = xs[xs.length - 1] || x0 + 1;
  const px = x => L + ((x - x0) / (x1 - x0 || 1)) * (W - L - R);
  const py = y => T + (1 - (y - lo) / (hi - lo)) * (H - T - B);
  const grid = [0, 0.5, 1].map(f => {
    const v = lo + (hi - lo) * f, y = py(v);
    return `<line class="grid" x1="${L}" x2="${W - R}" y1="${y}" y2="${y}"/><text x="${L - 6}" y="${y + 4}" text-anchor="end">${Math.round(v * 10) / 10}</text>`;
  }).join('');
  const path = points.map((p, i) => `${i ? 'L' : 'M'}${px(xs[i]).toFixed(1)} ${py(p.y).toFixed(1)}`).join(' ');
  const dots = points.length <= 30 ? points.map((p, i) => `<circle class="pt" cx="${px(xs[i]).toFixed(1)}" cy="${py(p.y).toFixed(1)}" r="3"/>`).join('') : '';
  const lastP = points[points.length - 1];
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Trend, latest ${show(lastP.y)} ${unit}">
    ${grid}${goal != null ? `<line class="goal" x1="${L}" x2="${W - R}" y1="${py(goal)}" y2="${py(goal)}"/><text x="${W - R + 8}" y="${py(goal) + 4}">Goal</text>` : ''}<path class="ln" d="${path}"/>${dots}
    <text class="last" x="${W - R + 8}" y="${py(lastP.y) + 4}">${show(lastP.y)}</text>
    <text x="${L}" y="${H - 4}">${fmt(points[0].x, { day: 'numeric', month: 'short' })}</text>
    <text x="${W - R}" y="${H - 4}" text-anchor="end">${fmt(lastP.x, { day: 'numeric', month: 'short' })}</text>
  </svg>`;
}

// ---------- views ----------

const views = {
  today() {
    const t = today();
    const week = life.weekOf(t);
    const stage = life.stageAt(t), ST = STAGES[stage];
    let status;
    if (week < 1) {
      const n = daysBetween(t, START);
      status = `Week 1 starts ${fmt(START, { weekday: 'long', day: 'numeric', month: 'long' })}, in ${plural(n, 'day')}`;
    } else status = `Week ${week}${week > WEEKS ? '' : ` of ${WEEKS}`} · ${ST.name}`;

    const act = active();
    const doneToday = finished().some(s => s.date === t);
    const type = act ? act.type : nextType();
    const S = act ? sessionAt(act.type, act.stage) : sessionAt(type, stage);
    const trainingDay = life.gymSlot(t) && !life.slotSession(t);
    let sessionCard;
    if (doneToday && !act) {
      sessionCard = `<div class="card"><h3>Training</h3><h2>Done for today</h2><p class="muted small" style="margin-top:4px">Next up: ${SESSIONS[nextType()].name}, ${esc(SESSIONS[nextType()].focus.toLowerCase())}.</p></div>`;
    } else {
      const main = S.exercises.filter(e => !e.finisher && !e.optional).map(e => esc(e.name)).join(', ');
      sessionCard = `<div class="card hl"><h3>${act ? 'In progress' : trainingDay ? 'Today’s session' : 'Next session'}</h3>
        <h2>${S.name}: ${esc(S.focus.toLowerCase())}</h2>
        <p class="muted small" style="margin:4px 0 14px">${main}${act ? '' : `. ${ST.mins}, and five counts.`}</p>
        <button class="btn primary block" data-act="${act ? 'go-train' : 'start'}" data-type="${type}">${act ? 'Carry on' : 'Start session'}</button></div>`;
    }
    const tips = [];
    if (life.isAgain(t)) tips.push(`This is another round of “${ST.name}”, because the last one fell short of ${STAGES[stage].need} sessions. Your rank is safe.`);
    if (week >= 1) tips.push(ST.note);
    if (life.gymSlot(addDays(t, 1))) tips.push('Gym tomorrow. Put your kit by the door, so you can go straight to the garage.');
    const review = REVIEW_DATES.find(d => Math.abs(daysBetween(t, d)) <= 3);
    if (review) tips.push(`Review is due ${fmt(review, { weekday: 'long', day: 'numeric', month: 'long' })}. The checklist is on the Progress tab.`);
    // Time off that starts within a week gets a mention. A day that is off says so under its date.
    const soon = life.holidaysFrom(t).find(h => h.due > t && daysBetween(t, h.due) <= 7);
    if (soon) tips.push(`${life.holidayName(soon)} ${life.holidayWhen(soon, t)}: ${life.holidayDates(soon, t)}.`);

    const d = planDate, isToday = d === t, offDay = life.holidayOn(d);
    return `<div class="head"><div><h1>${fmt(d, { weekday: 'long' })}</h1><div class="sub">${fmt(d, { day: 'numeric', month: 'long' })}${offDay ? ` · ${esc(life.holidayName(offDay))}` : ''}${isToday ? ` · ${status}` : ''}</div></div>
        <div class="datenav">${isToday ? '' : '<button class="wide" data-act="plan-today">Today</button>'}<button data-act="plan-day" data-d="-1" aria-label="Previous day">‹</button><button data-act="plan-day" data-d="1" aria-label="Next day">›</button></div></div>
      ${keyCard()}
      ${scoreCard(d)}
      ${planCard(d)}
      ${isToday ? `${sessionCard}
      ${gameCard(false)}
      ${nutritionCard(t, true)}
      ${weightCard()}
      ${tips.length ? `<div class="card"><h3>Keep in mind</h3><div class="stack small">${tips.map(x => `<p>${esc(x)}</p>`).join('')}</div></div>` : ''}` : ''}`;
  },

  week() {
    const m = weekSel, t = today(), isCurrent = m === life.mondayOf(t);
    const dates = [0, 1, 2, 3, 4, 5, 6].map(i => addDays(m, i));
    const wp = life.weekPts(m), wt = life.weekTarget(m);
    const top = Math.max(1, ...dates.map(life.maxFor));
    const bars = dates.map(d => {
      const p = life.ptsFor(d), mx = life.maxFor(d);
      return `<button class="col${p >= mx && mx ? ' full' : ''}${d === t ? ' now' : ''}" data-act="week-day" data-date="${d}" aria-label="${fmt(d, { weekday: 'long' })}, ${p} of ${mx} points">
        <small class="num">${p || ''}</small><span class="track"><i style="height:${(p / top) * 100}%"></i></span><small>${fmt(d, { weekday: 'short' })}</small></button>`;
    }).join('');
    const reward = (store.state.settings.reward || '').trim();
    const rewardLine = wp >= wt
      ? `<p class="reward won">Target hit with ${wp} points.${reward ? ` You have earned: ${esc(reward)}.` : ' <a href="#settings">Choose a reward</a>'}</p>`
      : `<p class="reward">${reward ? `Reward at ${wt} points: ${esc(reward)}.` : '<a href="#settings">Choose a reward</a>'}</p>`;

    const w = life.weekRec(m);
    const goals = w.goals.map((g, i) => `<div class="tl${g.d ? ' done' : ''}"><div class="grow"><div class="nm">${esc(g.t)}</div></div>
      ${life.started(m) ? `<span class="pill${g.d ? '' : ' plain'}">+${life.GOAL_PTS}</span>` : ''}
      <button class="tick" data-act="goal-tick" data-i="${i}" data-t="${esc(g.t)}" aria-label="${esc(g.t)} done" aria-pressed="${!!g.d}">${CHECK}</button>
      <button class="icon-btn" data-act="goal-del" data-i="${i}" data-t="${esc(g.t)}" aria-label="Remove goal">×</button></div>`).join('');

    const budget = life.budget(), left = budget - (w.spend || 0);
    const moneyTop = w.spend == null
      ? `<span class="big num">${money(budget)}</span> <span class="muted">to spend this week. Nothing entered yet.</span>`
      : `<span class="big num">${money(Math.abs(left))}</span> <span class="muted">${left >= 0 ? 'left' : 'over'} · ${money(w.spend)} spent of ${money(budget)}</span>`;

    // Time off still going or to come. The first few show; the rest wait behind a button.
    const off = life.holidaysFrom(t), offShown = offAll ? off : off.slice(0, OFF_SHOWN);
    const offHead = !off.length ? '' : off[0].due <= t ? 'Off work now' : daysBetween(t, off[0].due) === 1 ? 'Off from tomorrow' : `${daysBetween(t, off[0].due)} days to your next time off`;
    const offRows = offShown.map(h => {
      const days = life.workDays(h);
      return `<div class="tl"><div class="grow"><div class="nm">${esc(life.holidayDates(h, t))}</div><div class="meta">${esc(life.holidayName(h))}${days ? ` · ${plural(days, 'working day')}` : ''} · ${life.holidayWhen(h, t)}</div></div>
        <button class="icon-btn" data-act="off-del" data-id="${esc(h.id)}" aria-label="Remove time off: ${esc(life.holidayDates(h, t))}">×</button></div>`;
    }).join('');

    const admin = life.deadlines().sort((a, b) => (a.done ? 1 : 0) - (b.done ? 1 : 0) || (a.due || '0').localeCompare(b.due || '0') || a.text.localeCompare(b.text));
    const deadlines = admin.map(a => {
      let when = 'No date. Do it when you can.', late = false;
      if (/^\d{4}-\d\d-\d\d$/.test(a.due)) {
        const n = daysBetween(t, a.due);
        late = n < 0 && !a.done;
        when = `${fmt(a.due, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}, ${n === 0 ? 'today' : n === 1 ? 'tomorrow' : n > 0 ? `in ${n} days` : `${-n} day${n === -1 ? '' : 's'} ago`}`;
      }
      return `<div class="tl${a.done ? ' done' : ''}"><div class="grow"><div class="nm">${esc(a.text)}</div><div class="meta${late ? ' late' : ''}">${when}</div></div>
        <button class="tick" data-act="admin-tick" data-id="${a.id}" aria-label="${esc(a.text)} done" aria-pressed="${!!a.done}">${CHECK}</button>
        <button class="icon-btn" data-act="admin-del" data-id="${a.id}" aria-label="Remove deadline">×</button></div>`;
    }).join('');

    return `<div class="head"><div><h1>Week</h1><div class="sub">${dayMonth(m)} to ${dayMonth(dates[6])}</div></div>
        <div class="datenav">${isCurrent ? '' : '<button class="wide" data-act="week-now">This week</button>'}<button data-act="week-nav" data-d="-7" aria-label="Previous week">‹</button><button data-act="week-nav" data-d="7" aria-label="Next week">›</button></div></div>
      ${!life.started(m) ? `<div class="card"><h3>Points</h3><h2>${startText()}</h2></div>` : `<div class="card"><h3>Points</h3>
        <div><span class="big num">${wp}</span> <span class="muted">of ${wt} points${wp >= wt ? '' : `, ${wt - wp} to go`}</span></div>
        <div class="bar${wp >= wt ? ' hit' : ''}" style="margin-bottom:14px"><i style="width:${wt ? Math.min(100, (wp / wt) * 100) : 0}%"></i></div>
        <div class="wkbars">${bars}</div>${life.gameWeekPts(m) ? `<p class="muted small" style="margin-top:10px">Includes ${life.gameWeekPts(m)} bonus points from training.</p>` : ''}${rewardLine}</div>`}
      <div class="card"><h3>Goals for the week</h3>
        ${goals || '<p class="muted small">Up to three. Each one is worth 20 points.</p>'}
        ${w.goals.length < life.MAX_GOALS ? `<form class="row" data-form="goal" style="margin-top:10px"><input type="text" id="goal-text" maxlength="80" placeholder="Add a goal" aria-label="New goal" autocomplete="off"><button class="btn primary">Add</button></form>` : ''}</div>
      <div class="card"><h3>Everyday spending</h3>
        <div>${moneyTop}</div>
        <div class="bar${left < 0 ? ' over' : ''}"><i style="width:${budget ? Math.min(100, ((w.spend || 0) / budget) * 100) : 0}%"></i></div>
        <form class="row" data-form="spend" style="margin-top:12px"><input type="text" id="spend" inputmode="decimal" value="${w.spend == null ? '' : show(w.spend)}" placeholder="Spent so far, £" aria-label="Spent so far this week, in pounds"><button class="btn primary">Save</button></form>
        <p class="muted small" style="margin-top:8px">Eating out, fuel, clothes, gifts, days out. Not bills, groceries or savings. Check Monzo once a week and type the total.</p></div>
      <div class="card"><h3>Time off</h3>
        ${off.length ? `<h2 style="margin-bottom:10px">${offHead}</h2>${offRows}` : '<p class="muted small">Nothing booked. Add holidays, lieu days and bank holidays here.</p>'}
        ${off.length > OFF_SHOWN ? `<button class="btn block" data-act="off-all" style="margin-top:10px">${offAll ? 'Show fewer' : `Show all ${off.length}`}</button>` : ''}
        <form class="stack" data-form="off" style="margin-top:10px"><input type="text" id="off-text" maxlength="40" placeholder="Holiday" aria-label="What the time off is" autocomplete="off">
        <div class="grid2"><label class="field">First day off<input type="date" id="off-from"></label><label class="field">Last day off<input type="date" id="off-to"></label></div>
        <p class="muted small" id="off-note" role="status">Leave the last day empty for a single day.</p>
        <button class="btn primary block">Add time off</button></form></div>
      <div class="card"><h3>Deadlines</h3>
        ${deadlines ||'<p class="muted small">Nothing with a date yet. Add tax, car, insurance and renewals here.</p>'}
        <form class="stack" data-form="admin" style="margin-top:10px"><input type="text" id="admin-text" maxlength="100" placeholder="Something with a date" aria-label="New deadline" autocomplete="off">
        <div class="row"><input type="date" id="admin-due" aria-label="Due date"><button class="btn primary">Add</button></div></form></div>
      ${isCurrent ? weekDots() : ''}`;
  },

  train() {
    const act = active();
    if (act) return trainActive(act);
    const next = nextType(), stage = life.stageAt(today()), ST = STAGES[stage];
    const cards = ST.order.map(k => {
      const S = sessionAt(k, stage);
      const lifts = S.exercises.filter(e => !e.optional).map(e => esc(e.name)).join(' · ');
      return `<div class="card${k === next ? ' hl' : ''}">
        <div class="row between"><h2>${S.name}</h2>${k === next ? '<span class="pill">Next in order</span>' : `<span class="pill plain">${S.day}</span>`}</div>
        <p class="small" style="margin-top:2px">${esc(S.focus)} <span class="muted">· ${esc(S.when)}</span></p>
        <p class="muted small" style="margin:6px 0 12px">${lifts}</p>
        <button class="btn ${k === next ? 'primary' : ''} block" data-act="start" data-type="${k}">Start ${S.name}</button>
        <details class="how" data-k="guide-${k}"><summary>Exercise guide</summary><div class="guide-list">${S.exercises.map(e => howBlock(e, `${e.tag} · ${esc(e.name)} <span style="font-weight:400">· ${e.sets} × ${range(e)}</span>`)).join('')}</div></details></div>`;
    }).join('');
    const hist = finished().reverse().slice(0, 30).map(s => {
      const S = sessionAt(s.type, s.stage);
      const first = S.exercises[0];
      const sets = (s.sets[first.id] || []).filter(x => x.done);
      const total = Object.values(s.sets).reduce((n, a) => n + a.filter(x => x.done).length, 0);
      const mins = life.sessionMins(s);
      return `<div class="item"><div class="grow"><div class="name">${S.name} <span class="muted" style="font-weight:400">· ${fmt(s.date, { weekday: 'short', day: 'numeric', month: 'short' })}</span></div>
        <div class="meta">${sets.length ? `${esc(first.name.split(',')[0])} ${sets.map(x => `${show(x.w)}×${x.r}`).join(', ')} · ` : ''}${total} sets${mins ? ` · ${mins} min` : ''}</div></div>
        <button class="icon-btn" data-act="session-del" data-id="${s.id}" aria-label="Delete session">×</button></div>`;
    }).join('');
    return `<div class="head"><div><h1>Train</h1><div class="sub">${esc(ST.name)} · ${esc(ST.mins)}. Five minutes counts.</div></div></div>
      ${gameCard(true)}
      ${cards}
      <div class="card"><h3>History</h3>${hist || '<p class="muted small">Finished sessions show here.</p>'}</div>`;
  },

  food() {
    const entries = store.list('food').filter(f => f.date === foodDate).sort((a, b) => a.t - b.t), { total } = life.foodTotals(foodDate);
    const favs = store.list('favs').sort((a, b) => a.name.localeCompare(b.name));
    const favNames = new Set(favs.map(f => f.name));
    const recent = [];
    for (const f of store.list('food').sort((a, b) => b.t - a.t)) {
      if (f.id.startsWith('nc-') || favNames.has(f.name) || recent.some(r => r.name === f.name)) continue;
      recent.push(f);
      if (recent.length >= 8) break;
    }
    const chip = (f, kind) => `<button class="chip" data-act="food-again" data-kind="${kind}" data-id="${f.id}" data-t="${esc(f.name)}"><b>${esc(f.name)}</b><span>${f.kcal} kcal · ${show(f.protein)} g</span></button>`;
    const chips = [...favs.map(f => chip(f, 'favs')), ...recent.map(f => chip(f, 'food'))].join('');
    const label = foodDate === today() ? 'Today' : foodDate === addDays(today(), -1) ? 'Yesterday' : fmt(foodDate, { weekday: 'short', day: 'numeric', month: 'short' });
    return `<div class="head"><div><h1>Food</h1><div class="sub">${label}</div></div>
        <div class="datenav"><button data-act="food-day" data-d="-1" aria-label="Previous day">‹</button><button data-act="food-day" data-d="1" aria-label="Next day" ${foodDate >= today() ? 'disabled' : ''}>›</button></div></div>
      ${nutritionCard(foodDate, false)}
      <button class="btn primary block" data-act="food-open" style="margin-bottom:8px">Add food</button>
      <button class="btn block" data-act="nc-open" style="margin-bottom:12px">Enter the day’s totals from Nutracheck</button>
      ${chips ? `<div class="card"><h3>Tap to add again</h3><div class="chips">${chips}</div></div>` : ''}
      <div class="card"><h3>Logged</h3>${total && entries.length > 1 ? '<p class="muted small" style="margin-bottom:4px">The Nutracheck total is for the whole day, so the other items here are not added on top.</p>' : ''}${entries.map(f => `<div class="item"><div class="grow"><div class="name">${esc(f.name)}</div></div>
        <div class="val">${f.kcal} kcal<br><span class="muted">${show(f.protein)} g protein</span></div>
        <button class="icon-btn" data-act="food-del" data-id="${f.id}" aria-label="Remove ${esc(f.name)}">×</button></div>`).join('') || '<p class="muted small">Nothing logged for this day. Protein first, while the appetite lasts.</p>'}</div>`;
  },

  progress() {
    const body = counted(), begun = life.started(today());
    const entries = begun ? body : measurements().slice(-1); // before the start, the latest one can still be put right
    const weight = body.filter(b => b.weight).map(b => ({ x: b.date, y: b.weight }));
    const waist = body.filter(b => b.waist).map(b => ({ x: b.date, y: b.waist }));
    const tracked = ALL_EXERCISES.filter(e => !e.optional);
    const liftPts = finished().filter(s => life.started(s.date)).map(s => {
      const sets = (s.sets[liftSel] || []).filter(x => x.done && x.w);
      return sets.length ? { x: s.date, y: Math.max(...sets.map(x => x.w)) } : null;
    }).filter(Boolean);
    const nowWeek = life.weekOf(today());
    const weeks = life.planWeeks().map(m => {
      const slots = life.weekSlots(m).map(d => life.slotSession(d)), w = life.weekOf(m);
      const n = slots.filter(Boolean).length;
      return `<div class="w${w === nowWeek ? ' now' : ''}">${slots.map((_, j) => `<div class="c${slots.length - j <= n ? ' done' : ''}"></div>`).join('')}<div class="lbl">${w}</div></div>`;
    }).join('');
    const reviews = store.state.settings.reviews || {};
    const reviewCards = REVIEW_DATES.map(d => `<div class="card"><h3>Review · ${fmt(d, { weekday: 'long', day: 'numeric', month: 'long' })}</h3>
      ${REVIEW_QUESTIONS.map((q, i) => `<label class="check"><input type="checkbox" data-review="${d}" data-i="${i}" ${reviews[d]?.[i] ? 'checked' : ''}><span>${esc(q)}</span></label>`).join('')}</div>`).join('');
    const latest = entries[entries.length - 1];
    return `<div class="head"><div><h1>Progress</h1><div class="sub">Sessions done is the score that matters.</div></div></div>
      <div class="card"><h3>Log a measurement</h3>
        <div class="grid2"><label class="field">Weight, kg<input id="b-weight" type="text" inputmode="decimal" placeholder="${latest?.weight ? show(latest.weight) : ''}"></label>
        <label class="field">Waist at navel, cm<input id="b-waist" type="text" inputmode="decimal" placeholder="${latest?.waist ? show(latest.waist) : ''}"></label></div>
        <div class="row" style="margin-top:10px"><input id="b-date" type="date" value="${today()}"${begun ? ` min="${START}"` : ''} max="${today()}" aria-label="Date"><button class="btn primary" data-act="body-save">Save</button></div></div>
      <div class="card"><h3>Body weight, kg</h3>${weightStats()}${lineChart(weight, 'kg', weight.length > 1 ? store.state.settings.goalWeight : null)}</div>
      <div class="card"><h3>Waist, cm</h3>${lineChart(waist, 'cm')}</div>
      <div class="card"><h3>Heaviest set per session, kg</h3>
        <select id="lift-sel" aria-label="Lift">${tracked.map(e => `<option value="${e.id}" ${e.id === liftSel ? 'selected' : ''}>${esc(e.name)}</option>`).join('')}</select>
        ${lineChart(liftPts, 'kg')}</div>
      <div class="card"><h3>Sessions by week</h3><div class="weeks">${weeks}</div></div>
      ${reviewCards}
      ${entries.length ? `<div class="card"><h3>Measurements</h3>${entries.slice().reverse().slice(0, 20).map(b => `<div class="item"><div class="grow"><div class="name">${fmt(b.date, { weekday: 'short', day: 'numeric', month: 'short' })}</div></div>
        <div class="val">${b.weight ? `${show(b.weight)} kg` : ''}${b.weight && b.waist ? ' · ' : ''}${b.waist ? `${show(b.waist)} cm` : ''}</div>
        <button class="icon-btn" data-act="body-del" data-id="${b.id}" aria-label="Delete measurement">×</button></div>`).join('')}</div>` : ''}`;
  },

  settings() {
    const s = store.state.settings;
    const cfg = sync.syncCfg();
    const rows = START_LIFTS.map(id => {
      const ex = findExercise(id);
      const lw = s.lastWeights[id];
      return `<tr><td>${esc(ex.name)}</td><td class="r"><input type="text" inputmode="decimal" data-lw="${id}" value="${show(lw)}" aria-label="Last working weight, ${esc(ex.name)}"></td>
        <td class="r num">${lw ? `${show(round25(lw * 0.7))}–${show(round25(lw * 0.75))}` : '–'}</td></tr>`;
    }).join('');
    return `<div class="head"><div><h1>More</h1><div class="sub">Targets, starting weights, sync and the programme notes</div></div></div>
      <div class="card"><h3>Points and money</h3>
        <div class="grid2"><label class="field">Weekly spending budget, £<input type="text" inputmode="decimal" data-set="budget" value="${show(s.budget)}" placeholder="104"></label>
        <label class="field">Weekly points target<input type="text" inputmode="numeric" data-set="target" value="${show(s.target)}" placeholder="80% of a perfect week"></label></div>
        <label class="field" style="margin-top:10px">Reward for hitting the target<input type="text" data-text="reward" maxlength="80" value="${esc(s.reward)}" placeholder="e.g. Saturday takeaway"></label></div>
      <div class="card"><h3>Rank rewards</h3>
        <p class="muted small" style="margin-bottom:10px">Something real to look forward to at three of the ranks.</p>
        <div class="stack">${RANKS.filter(r => r.reward).map(r => `<label class="field">${r.name}, ${r.at} sessions<input type="text" data-text="${r.reward}" maxlength="80" value="${esc(s[r.reward])}" placeholder="Choose a reward"></label>`).join('')}</div></div>
      <div class="card"><h3>Daily targets</h3>
        <label class="field">Goal body weight, kg<input type="text" inputmode="decimal" data-set="goalWeight" value="${show(s.goalWeight)}"></label>
        <div class="grid2" style="margin-top:10px"><label class="field">Protein from, g<input type="text" inputmode="numeric" data-set="proteinMin" value="${show(s.proteinMin)}"></label>
        <label class="field">Protein to, g<input type="text" inputmode="numeric" data-set="proteinMax" value="${show(s.proteinMax)}"></label></div>
        <p class="muted small" style="margin-top:6px">1.6–2.0 g per kg of goal weight is ${s.goalWeight ? `${Math.round(s.goalWeight * 1.6)}–${Math.round(s.goalWeight * 2)} g` : 'worked out once a goal weight is set'}. <button class="btn sm ghost" data-act="protein-auto">Use that</button></p>
        </div>
      <div class="card"><h3>Calories</h3>
        <div class="grid2"><label class="field">Height, cm<input type="text" inputmode="decimal" data-set="height" value="${show(s.height)}"></label>
        <label class="field">Age<input type="text" inputmode="numeric" data-set="age" value="${show(s.age)}"></label></div>
        <label class="field" style="margin-top:10px">Your usual days<select data-pick="activity">${life.ACTIVITY.map(a => `<option value="${a.id}" ${a.id === life.activityNow().id ? 'selected' : ''}>${a.name}</option>`).join('')}</select></label>
        <label class="field" style="margin-top:10px">Pace<select data-pick="pace">${life.PACE.map(p => `<option value="${p.id}" ${p.id === life.paceNow().id ? 'selected' : ''}>${p.name}, up to ${p.cut} kcal a day less than you use</option>`).join('')}</select></label>
        <p class="small" style="margin-top:10px">${life.calorieText()}</p>
        <p class="muted small" style="margin-top:6px">An estimate that follows your weigh-ins. If your weight moves much faster or slower than this over a month, type your own figure.</p>
        <label class="field" style="margin-top:10px">Your own figure, kcal<input type="text" inputmode="numeric" data-set="kcal" value="${show(s.kcal)}" placeholder="Leave empty to use the one above"></label></div>
      <div class="card"><h3>Starting weights</h3>
        <p class="muted small" style="margin-bottom:8px">Only for lifts that first appear after stage 1. Enter your last working weight from Hevy and the app starts you at 70–75% of it. Everything in stage 1 starts by feel.</p>
        <table class="plain"><tr><th>Lift</th><th class="r">Last, kg</th><th class="r">Start</th></tr>${rows}</table></div>
      <div class="card" id="sync-card"><h3>Sync between devices</h3>
        <p class="muted small" style="margin-bottom:10px">Keeps your log the same on your phone and computer, saved privately in your GitHub account. Without it, everything stays on this device.</p>
        <div class="stack"><label class="field">Repo<input type="text" id="sync-repo" value="${esc(cfg.repo || 'alexwilco2012-cyber/fitness-data')}" placeholder="username/fitness-data" autocapitalize="off" autocorrect="off" spellcheck="false"></label>
        <label class="field">Sync key (GitHub access token)<input type="password" id="sync-token" value="${esc(cfg.token)}" placeholder="github_pat_…" autocomplete="off"></label>
        <label class="field">Date the key runs out<input type="date" id="sync-expires" value="${esc(cfg.expires)}"></label>
        <div class="row"><button class="btn primary grow" data-act="sync-save">Save and sync</button>${cfg.token ? '<button class="btn danger" data-act="sync-off">Turn off</button>' : ''}</div>
        <p class="small" id="sync-stat">${syncText()}</p>
        <p class="small" id="key-stat">${keyText()}</p>
        <details class="small muted" data-k="token"><summary>How to make a new key</summary><p style="margin-top:6px">On github.com: Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token. Under Repository access choose “Only select repositories” and pick the data repo. Under Permissions set Contents to “Read and write”. Copy the token and paste it here, with the expiration date GitHub shows for it, and the app will warn you two weeks before. Both are stored on this device only.</p></details></div></div>
      <div class="card"><h3>Backup</h3><div class="row"><button class="btn grow" data-act="export">Export</button><label class="btn grow">Import<input type="file" id="import-file" accept="application/json,.json" hidden></label></div></div>
      <div class="card"><h3>Programme notes</h3>${GUIDE.map((g, i) => `<details class="guide" data-k="note-${i}"><summary>${esc(g.title)}</summary><ul>${g.items.map(i => `<li>${esc(i)}</li>`).join('')}</ul></details>`).join('')}
        <details class="guide" data-k="note-stages"><summary>The stages</summary><ul>${Object.values(STAGES).map(x => `<li>${esc(x.name)}: ${x.weeks ? `${x.weeks} weeks, ` : ''}${x.days.length} days a week, ${esc(x.mins)}. ${esc(x.note)}</li>`).join('')}</ul></details></div>`;
  },
};

function trainActive(s) {
  const S = sessionAt(s.type, s.stage);
  const ST = STAGES[s.stage];
  const cards = S.exercises.map((ex, exIdx) => {
    const sets = s.sets[ex.id] || [];
    const p = plan(ex);
    const firstW = sets.find(x => x.w)?.w;
    const warm = exIdx === 0 && firstW ? `Warm-up: ${show(round25(firstW * 0.5))} kg, then ${show(round25(firstW * 0.75))} kg.` : exIdx === 0 ? 'Warm-up: two build-up sets, at about half and three-quarters of the working weight.' : '';
    const lastLine = p.last ? `Last time (${fmt(p.last.date, { day: 'numeric', month: 'short' })}): ${p.last.sets.map(x => `${show(x.w) || 'bw'}×${x.r}`).join(', ')}` : '';
    return `<div class="card ex"><div class="title"><span class="tag">${ex.tag}</span><h2>${esc(ex.name)}${ex.optional ? ' <span class="pill plain">Optional</span>' : ''}</h2></div>
      <div class="target">${sets.length} × ${range(ex)} · ${restText(ex)} · ${esc(ex.kit)}</div>
      ${warm ? `<div class="hint">${warm}</div>` : ''}${p.hint ? `<div class="hint">${esc(p.hint)}</div>` : ''}
      ${lastLine ? `<div class="target">${lastLine}</div>` : ''}
      ${howBlock(ex, 'How to do it')}
      <div class="unit"><span></span><span>kg</span><span></span><span>reps</span><span></span></div>
      <div class="sets" style="margin-top:0">${sets.map((x, i) => `<div class="set${x.done ? ' done' : ''}"><span class="n">${i + 1}</span>
        <input type="text" inputmode="decimal" value="${show(x.w)}" data-setin="${ex.id}:${i}:w" aria-label="${esc(ex.name)} set ${i + 1} weight">
        <span class="x">×</span>
        <input type="text" inputmode="numeric" value="${show(x.r)}" placeholder="${ex.lo === ex.hi ? ex.lo : `${ex.lo}–${ex.hi}`}" data-setin="${ex.id}:${i}:r" aria-label="${esc(ex.name)} set ${i + 1} reps">
        <button class="tick" data-act="tick" data-ex="${ex.id}" data-i="${i}" aria-label="Set ${i + 1} done" aria-pressed="${x.done}">${CHECK}</button></div>`).join('')}</div></div>`;
  }).join('');
  return `<div class="head"><div><h1>${S.name}</h1><div class="sub">${s.date < START && s.stage ? 'Setup' : `Week ${life.weekOf(s.date)}`}${ST ? ` · ${ST.name}` : ''} · ${esc(S.focus)}</div></div></div>
    ${ST ? `<div class="card small">${esc(ST.note)}</div>` : ''}
    ${cards}
    <p class="muted small" style="text-align:center;margin-bottom:10px">Bad day? Two easy sets of the first lift and you can finish. It scores the same.</p>
    <button class="btn primary block" data-act="finish">Finish session</button>
    <button class="btn ghost danger block" data-act="discard" style="margin-top:8px;border-color:transparent">Discard</button>`;
}

// On Today, when the sync key is about to run out or no longer works. Nothing the rest of the time.
function keyCard() {
  const key = sync.keyState();
  if (!['near', 'expired', 'refused'].includes(key?.state)) return '';
  const day = key.expires && fmt(key.expires, { weekday: 'long', day: 'numeric', month: 'long' });
  const near = key.state === 'near', when = key.days === 0 ? 'today' : key.days === 1 ? 'tomorrow' : `in ${key.days} days`;
  const title = near ? `Your sync key runs out ${when}` : key.state === 'expired' ? 'Your sync key has run out' : 'Your sync key has stopped working';
  const why = near ? `${key.days > 1 ? `The last day is ${day}. ` : ''}After that, changes made here stay on this device and do not reach your others.`
    : `${key.state === 'expired' ? `Its last day was ${day}.` : 'GitHub no longer accepts it.'} Changes made here are kept on this device, but do not reach your others until you add a new key.`;
  return `<div class="card key${near ? '' : ' bad'}" role="status"><h2>${title}</h2><p class="small" style="margin-top:4px">${why}</p>
    <p class="small" style="margin-top:8px">What to do: make a new key on GitHub, then paste it in under Sync with its new date. The steps are there too.</p>
    <button class="btn block" data-act="key-open" style="margin-top:12px">Go to Sync</button></div>`;
}
function keyText() {
  const key = sync.keyState(), day = key?.expires && fmt(key.expires, { day: 'numeric', month: 'long', year: 'numeric' });
  if (key?.state === 'undated') return '<span class="muted">Add the date the key runs out, and the app will warn you two weeks before.</span>';
  if (key?.state === 'far') return `<span class="muted">The key runs out on ${day}.</span>`;
  if (key?.state === 'near') return `<span class="status-warn">The key runs out on ${day}. Make a new one before then.</span>`;
  if (key?.state === 'expired') return `<span class="status-bad">The key ran out on ${day}. Make a new one and paste it in above.</span>`;
  return '';
}
function syncText() {
  const cfg = sync.syncCfg();
  if (!cfg.token || !cfg.repo) return '<span class="muted">Sync is off.</span>';
  const st = sync.syncStatus();
  if (st.state === 'syncing') return '<span class="muted">Syncing…</span>';
  if (st.state === 'error') return `<span class="status-bad">Sync failed: ${esc(st.msg)}</span>`;
  if (st.state === 'ok') return `<span class="status-ok">Synced at ${new Date(st.at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}</span>`;
  return '<span class="muted">Sync is on.</span>';
}

// ---------- food sheet ----------

const onDay = date => (date === today() ? '' : `, ${fmt(date, { weekday: 'short', day: 'numeric', month: 'short' })}`);
let moved = -1e3; // when a sheet last opened or closed
let shown = null; // the sheet on screen, so drawing it again does not slide it up again

function renderSheet() {
  const el = $('#sheet');
  if (!sheet) { if (shown) moved = performance.now(); shown = null; el.hidden = true; el.innerHTML = ''; return; }
  const again = shown === sheet, y = $('#sheet .panel')?.scrollTop || 0;
  el.hidden = false;
  drawSheet(el);
  if (!again) moved = performance.now();
  shown = sheet;
  el.classList.toggle('still', again);
  if (again) $('#sheet .panel').scrollTop = y;
}
function drawSheet(el) {
  let body;
  if (sheet.win) {
    const w = sheet.win;
    el.innerHTML = `<div class="panel stack win" role="dialog" aria-label="Session finished">
      ${w.rank ? `<div class="rankup"><small>New rank</small><b>${w.rank.name}</b>${w.prize ? `<span>You have earned: ${esc(w.prize)}</span>` : ''}</div>` : `<h2>${w.title}</h2>`}
      <div>${w.lines.map(([label, pts]) => `<div class="tl"><div class="grow"><div class="nm">${esc(label)}</div></div>${pts ? `<span class="pill">+${pts}</span>` : ''}</div>`).join('')}</div>
      <p class="muted small">${esc(w.foot)}</p>
      <button class="btn primary block" data-act="sheet-close">Done</button></div>`;
    return;
  }
  if (sheet.nc) {
    el.innerHTML = `<div class="panel stack" role="dialog" aria-label="Nutracheck totals">
      <div class="row between"><h2>Nutracheck totals${onDay(sheet.date)}</h2><button class="icon-btn" data-act="sheet-close" aria-label="Close">×</button></div>
      <p class="muted small">Keep logging food in Nutracheck, then copy the day’s two numbers from its diary here. Entering them again later replaces the earlier figures, so the day is never counted twice.</p>
      <div class="grid2"><label class="field">Calories, kcal<input type="text" inputmode="numeric" data-sh="kcal" value="${esc(sheet.kcal)}"></label>
      <label class="field">Protein, g<input type="text" inputmode="decimal" data-sh="protein" value="${esc(sheet.protein)}"></label></div>
      <button class="btn primary block" data-act="nc-save">Save totals</button></div>`;
    return;
  }
  if (sheet.product) {
    const p = sheet.product;
    body = `<h2>${esc(p.name)}</h2><p class="muted small">Per 100 g: ${Math.round(p.kcal)} kcal · ${show(p.protein)} g protein</p>
      <label class="field">Amount, g<input type="text" inputmode="decimal" data-sh="grams" value="${esc(sheet.grams)}"></label>
      <p id="calc" class="small">${calcText()}</p>
      <label class="check"><input type="checkbox" data-sh="fav" ${sheet.fav ? 'checked' : ''}><span>Keep as a favourite</span></label>
      <div class="row"><button class="btn" data-act="food-back">Back</button><button class="btn primary grow" data-act="food-add-product">Add</button></div>`;
  } else if (sheet.tab === 'search') {
    const res = sheet.loading ? '<p class="muted small">Searching…</p>'
      : sheet.err ? `<p class="status-bad small">${esc(sheet.err)}</p>`
      : sheet.results ? (sheet.results.map((p, i) => `<div class="item"><button class="grow" data-act="food-pick" data-i="${i}" style="all:unset;flex:1;min-width:0;min-height:44px;cursor:pointer"><div class="name">${esc(p.name)}</div><div class="meta">${Math.round(p.kcal)} kcal · ${show(p.protein)} g protein per 100 g</div></button></div>`).join('') || '<p class="muted small">No matches with nutrition data. Try fewer words, or use Quick add.</p>')
      : '<p class="muted small">Searches Open Food Facts, a free public food database.</p>';
    body = `<form class="row" data-form="search"><input type="search" data-sh="q" value="${esc(sheet.q)}" placeholder="e.g. skyr, chicken breast" enterkeyhint="search"><button class="btn primary">Search</button></form><div>${res}</div>`;
  } else {
    const favs = store.list('favs').sort((a, b) => a.name.localeCompare(b.name));
    body = `<label class="field">What was it?<input type="text" data-sh="name" value="${esc(sheet.name)}" placeholder="e.g. Whey shake" autocomplete="off"></label>
      <div class="grid2"><label class="field">Calories, kcal<input type="text" inputmode="numeric" data-sh="kcal" value="${esc(sheet.kcal)}"></label>
      <label class="field">Protein, g<input type="text" inputmode="decimal" data-sh="protein" value="${esc(sheet.protein)}"></label></div>
      <label class="check"><input type="checkbox" data-sh="fav" ${sheet.fav ? 'checked' : ''}><span>Keep as a favourite</span></label>
      <button class="btn primary block" data-act="food-add">Add</button>
      ${favs.length ? `<div><h3 class="muted small" style="margin-top:8px">Favourites</h3>${favs.map(f => `<div class="item"><div class="grow"><div class="name">${esc(f.name)}</div><div class="meta">${f.kcal} kcal · ${show(f.protein)} g</div></div><button class="icon-btn" data-act="fav-del" data-id="${f.id}" aria-label="Remove favourite">×</button></div>`).join('')}</div>` : ''}`;
  }
  el.innerHTML = `<div class="panel stack" role="dialog" aria-label="Add food">
    <div class="row between"><h2>Add food${onDay(foodDay())}</h2><button class="icon-btn" data-act="sheet-close" aria-label="Close">×</button></div>
    ${sheet.product ? '' : `<div class="seg"><button class="${sheet.tab === 'quick' ? 'on' : ''}" data-act="sheet-tab" data-tab="quick">Quick add</button><button class="${sheet.tab === 'search' ? 'on' : ''}" data-act="sheet-tab" data-tab="search">Search</button></div>`}
    ${body}</div>`;
}
function calcPortion() {
  const g = toNum(sheet.grams) || 0;
  return { g, kcal: Math.round((sheet.product.kcal * g) / 100), protein: Math.round((sheet.product.protein * g) / 10) / 10 };
}
function calcText() { const c = calcPortion(); return `<b>${c.kcal} kcal · ${show(c.protein)} g protein</b>`; }

async function searchFood() {
  const q = sheet.q.trim();
  if (!q) return;
  sheet.loading = true; sheet.err = ''; renderSheet();
  try {
    const url = `https://uk.openfoodfacts.org/cgi/search.pl?search_terms=${encodeURIComponent(q)}&search_simple=1&action=process&json=1&page_size=30&fields=product_name,brands,nutriments,serving_quantity`;
    const res = await fetch(url);
    if (!res.ok) throw new Error();
    const data = await res.json();
    if (!sheet) return;
    sheet.results = (data.products || []).map(p => ({
      name: [p.product_name, p.brands?.split(',')[0]].filter(Boolean).join(', '),
      kcal: Number(p.nutriments?.['energy-kcal_100g']),
      protein: Number(p.nutriments?.proteins_100g) || 0,
      serving: Number(p.serving_quantity) || null,
    })).filter(p => p.name && Number.isFinite(p.kcal));
  } catch {
    if (sheet) sheet.err = 'Search is not reachable right now. Use Quick add instead.';
  }
  if (sheet) { sheet.loading = false; renderSheet(); }
}

function addFood(name, kcal, protein, fav) {
  store.put('food', { id: store.uid(), date: foodDay(), name, kcal: Math.round(kcal), protein: Math.round(protein * 10) / 10 });
  if (fav && !store.list('favs').some(f => f.name === name)) store.put('favs', { id: store.uid(), name, kcal: Math.round(kcal), protein: Math.round(protein * 10) / 10 });
}

// ---------- rest timer ----------

function beep() {
  if (!audio) return;
  try {
    [0, 0.25].forEach(at => {
      const o = audio.createOscillator(), g = audio.createGain();
      o.frequency.value = 880; o.connect(g); g.connect(audio.destination);
      g.gain.setValueAtTime(0.25, audio.currentTime + at);
      g.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + at + 0.18);
      o.start(audio.currentTime + at); o.stop(audio.currentTime + at + 0.2);
    });
  } catch { /* no sound available */ }
}
// Sound has to be switched on by a tap.
function readySound() {
  try { audio = audio || new (window.AudioContext || window.webkitAudioContext)(); audio.resume(); } catch { /* no audio */ }
}
const REST = 'fit.rest'; // kept on the device, so a reload carries on counting
function setRest(next) {
  rest = next;
  try { if (rest) localStorage.setItem(REST, JSON.stringify(rest)); else localStorage.removeItem(REST); } catch { /* storage unavailable */ }
  drawRest();
}
function drawRest() {
  const el = $('#timer'), left = rest && Math.ceil((rest.end - Date.now()) / 1000);
  if (rest && left <= -20) { setRest(null); return; }
  el.hidden = !rest;
  if (!rest) return;
  if (left <= 0 && !rest.rung) { rest.rung = true; beep(); }
  // Only the digits change from one second to the next. A button drawn again under a finger loses the tap.
  const mode = left <= 0 ? 'Go' : rest.label, secs = Math.max(0, left);
  if (el.dataset.mode !== mode) {
    el.dataset.mode = mode;
    el.classList.toggle('up', left <= 0);
    if (!el.firstChild) {
      el.innerHTML = '<span class="t"></span><span class="l"></span><button data-act="rest-cut" aria-label="Take off 15 seconds">−15s</button><button data-act="rest-add" aria-label="Add 15 seconds">+15s</button><button data-act="rest-skip"></button>';
    }
    el.querySelector('.l').textContent = mode;
    el.querySelectorAll('[data-act="rest-cut"], [data-act="rest-add"]').forEach(b => { b.hidden = left <= 0; });
    el.querySelector('[data-act="rest-skip"]').textContent = left <= 0 ? 'OK' : 'Skip';
  }
  el.querySelector('.t').textContent = `${Math.floor(secs / 60)}:${pad(secs % 60)}`;
}
setInterval(() => { if (rest) drawRest(); }, 250);

// The screen stays on while a session is open, where the browser allows it. The browser lets go of this
// whenever the app is left, so it is asked for again on coming back.
let awake = null;
function keepAwake() {
  if (window.top !== window) return; // shown inside a PC page, a session on the phone would keep the PC's screen on
  const s = active();
  if (!s || life.leftOpen(s) || document.visibilityState !== 'visible') { awake?.then(lock => lock.release()).catch(() => {}); awake = null; return; }
  if (awake || !navigator.wakeLock) return;
  const mine = awake = navigator.wakeLock.request('screen');
  const gone = () => { if (awake === mine) awake = null; };
  mine.then(lock => lock.addEventListener('release', gone), gone);
}

// ---------- actions ----------

// A sync can change the list before it is drawn again, so a goal is found by its wording too.
const goalAt = (w, el) => (w.goals[el.dataset.i]?.t === el.dataset.t ? +el.dataset.i : w.goals.findIndex(g => g.t === el.dataset.t));
function editWeek(fn, week = weekSel) {
  const w = life.weekRec(week);
  const rec = { id: week, goals: w.goals.map(g => ({ t: String(g.t || ''), d: !!g.d })), spend: w.spend };
  fn(rec);
  store.put('weeks', rec);
  render();
}

// ---------- notes at the foot of the screen ----------

function note(kind, text, button, act, ms) {
  const el = document.createElement('div');
  el.className = 'note'; el.dataset.kind = kind;
  el.innerHTML = `<span class="grow">${esc(text)}</span><button data-act="${act}">${button}</button>`;
  $(`.note[data-kind="${kind}"]`)?.remove();
  $('#notes').append(el);
  $('#notes').classList.toggle('over', !!sheet); // above a sheet only when it is about something in it
  if (!ms) return;
  // It fades but still works for a moment, or a late tap on Undo would land on the × behind it.
  setTimeout(() => el.classList.add('out'), ms);
  setTimeout(() => el.remove(), ms + 800);
}
let undo = null;
function offerUndo(text, fn) { undo = fn; note('undo', text, 'Undo', 'undo', 6000); }
function removeOne(coll, el, text) {
  const old = store.state[coll][el.dataset.id];
  if (!old || old.del) { render(); return; }
  store.remove(coll, old.id);
  offerUndo(text, () => store.put(coll, { ...old }));
  if (sheet) renderSheet();
  render();
}
let warned = false;
function checkRoom() {
  if (!store.saveFailed() || warned) return;
  warned = true;
  note('full', 'This device’s storage is full, so new changes are not being saved on it. Free up some space, then carry on.', 'OK', 'note-ok');
}

// What the finish screen says about a session that has just been saved.
function winFor(s, before, questWon) {
  if (s.date < START) return { title: s.stage ? 'Setup done' : 'Session saved', lines: s.stage ? [['Starting weights saved']] : [], foot: `Week 1 starts ${fmt(START, { weekday: 'long', day: 'numeric', month: 'long' })}.` };
  const g = life.game(), b = life.bonusFor(s);
  if (g.total === before.total) return { title: 'Session saved', lines: [], foot: 'This week’s planned sessions were already covered, so your total stays the same. Rest counts too.' };
  const lines = [['You turned up', life.GYM_PTS]];
  if (b.full) lines.push(['Every set finished', life.BONUS_PTS]);
  if (b.best) lines.push([`New best: ${(findExercise(b.best)?.name || 'a lift').split(',')[0]}`, life.BONUS_PTS]);
  if (questWon) lines.push(['Quest complete: every session this week', life.QUEST_PTS]);
  if (g.shields > before.shields) lines.push(['Shield earned']);
  const rank = g.rank && g.rank.name !== before.rank?.name ? g.rank : null;
  const next = g.next ? ` ${plural(g.next.at - g.total, 'session')} to ${g.next.name}.` : '';
  return { title: 'Session done', lines, rank, prize: rewardOf(rank), foot: `Streak: ${g.streak}.${next}` };
}

const actions = {
  undo() {
    const fn = undo;
    undo = null; $('.note[data-kind="undo"]')?.remove();
    if (fn) { fn(); if (sheet) renderSheet(); render(); }
  },
  'note-ok'(el) { el.closest('.note').remove(); },
  'day-tick'(el) {
    if (planDate > today()) return;
    const prev = store.state.days[planDate];
    const done = { ...(prev && !prev.del && prev.done ? prev.done : {}) };
    if (done[el.dataset.id]) delete done[el.dataset.id]; else done[el.dataset.id] = true;
    store.put('days', { id: planDate, date: planDate, done });
    render();
  },
  'plan-day'(el) { planDate = addDays(planDate, +el.dataset.d); render(); },
  'plan-today'() { planDate = today(); render(); },
  'week-nav'(el) { weekSel = addDays(weekSel, +el.dataset.d); render(); },
  'week-now'() { weekSel = life.mondayOf(today()); render(); },
  'week-day'(el) { planDate = el.dataset.date; location.hash = '#today'; },
  'goal-add'() {
    const text = $('#goal-text')?.value.trim();
    if (!text || life.weekRec(weekSel).goals.length >= life.MAX_GOALS) return;
    clearTyped('#goal-text');
    editWeek(w => w.goals.push({ t: text, d: false }));
  },
  'goal-tick'(el) {
    if (weekSel > life.mondayOf(today())) return; // a week that has not started cannot score
    editWeek(w => { const g = w.goals[goalAt(w, el)]; if (g) g.d = !g.d; });
  },
  'goal-del'(el) {
    const week = weekSel;
    editWeek(w => {
      const i = goalAt(w, el), [gone] = i < 0 ? [] : w.goals.splice(i, 1);
      if (gone) offerUndo('Goal removed', () => editWeek(now => now.goals.splice(i, 0, gone), week));
    });
  },
  'spend-add'() {
    const raw = $('#spend').value.replace(/[£\s]/g, ''), v = toNum(raw);
    if (raw && (v == null || v < 0)) { $('#spend').focus(); return; }
    $('#spend').blur(); clearTyped('#spend');
    editWeek(w => { w.spend = raw ? Math.round(v * 100) / 100 : null; });
  },
  'admin-add'() {
    const text = $('#admin-text').value.trim();
    if (!text) { $('#admin-text').focus(); return; }
    store.put('admin', { id: store.uid(), text, due: $('#admin-due').value || '', done: false });
    clearTyped('#admin-text', '#admin-due');
    render();
  },
  'admin-tick'(el) {
    const a = store.state.admin[el.dataset.id];
    if (a && !a.del) { store.put('admin', { ...a, done: !a.done }); render(); }
  },
  'admin-del'(el) { removeOne('admin', el, 'Deadline removed'); },
  'off-add'() {
    const from = $('#off-from').value, to = $('#off-to').value;
    const rec = life.holidayRec(store.uid(), $('#off-text').value, from, to), clash = rec ? life.holidayClash(rec) : [];
    if (!rec || clash.length) {
      // Say what is wrong where the dates are, and put the cursor on the one to fix.
      $('#off-note').textContent = !from ? 'Choose the first day off.' : to && to < from ? 'The last day is before the first.' : !rec ? 'That is more than a year. Check the dates.'
        : `That overlaps time off already booked: ${clash.map(h => life.holidayDates(h, today())).join('; ')}.`;
      $('#off-note').classList.add('late');
      $(from ? '#off-to' : '#off-from').focus();
      return;
    }
    store.put('admin', rec);
    clearTyped('#off-text', '#off-from', '#off-to');
    render();
  },
  'off-del'(el) { removeOne('admin', el, 'Time off removed'); },
  'off-all'() { offAll = !offAll; render(); },

  'go-train'() { location.hash = '#train'; },
  start(el) {
    if (active()) { location.hash = '#train'; return; }
    const type = el.dataset.type;
    const week = Math.max(1, life.weekOf(today()));
    const stage = life.stageAt(today());
    const sets = {};
    for (const ex of sessionAt(type, stage).exercises) {
      const p = plan(ex);
      sets[ex.id] = Array.from({ length: ex.sets }, (_, i) => ({ w: p.weights[i] ?? p.weights[p.weights.length - 1] ?? '', r: '', done: false }));
    }
    store.put('sessions', { id: store.uid(), date: today(), type, week, stage, start: Date.now(), end: null, sets });
    if (route() === 'train') { render(); window.scrollTo(0, 0); } else location.hash = '#train';
  },
  tick(el) {
    const s = active(); if (!s) return;
    const ex = sessionAt(s.type, s.stage).exercises.find(e => e.id === el.dataset.ex);
    const set = s.sets[ex.id][+el.dataset.i];
    if (!set.done && !set.r) {
      const input = el.parentElement.querySelector('[data-setin$=":r"]');
      input.classList.add('flash'); input.focus();
      return;
    }
    set.done = !set.done;
    store.put('sessions', s);
    if (set.done) {
      readySound();
      setRest(ex.rest ? { end: Date.now() + ex.rest * 1000, label: ex.name.split(',')[0], rung: false } : null);
    }
    el.focus(); // off the reps box, which puts the keyboard away so the timer can be seen
    render();
  },
  finish() {
    const s = active(); if (!s) return;
    const total = Object.values(s.sets).reduce((n, a) => n + a.filter(x => x.done).length, 0);
    if (!total) { if (confirm('No sets ticked. Discard this session?')) actions.discard(null, true); return; }
    const before = life.game(), week = life.mondayOf(s.date), questBefore = life.quest(week).won;
    s.full = sessionAt(s.type, s.stage).exercises.every(e => e.optional || (s.sets[e.id]?.length && s.sets[e.id].every(x => x.done)));
    for (const id of Object.keys(s.sets)) s.sets[id] = s.sets[id].filter(x => x.done);
    s.end = Date.now();
    store.put('sessions', s);
    life.refresh();
    sheet = { win: winFor(s, before, !questBefore && life.quest(week).won) };
    planDate = today();
    setRest(null);
    location.hash = '#today';
    renderSheet();
  },
  discard(_, sure) {
    const s = active(); if (!s) return;
    if (!sure && !confirm('Discard this session? Nothing from it will be saved.')) return;
    store.remove('sessions', s.id);
    setRest(null); render();
  },
  'session-del'(el) { removeOne('sessions', el, 'Session deleted, with its points'); },
  // Taken down to nothing, the rest is over. It was pressed by hand, so it does not beep.
  'rest-cut'() { if (rest) { const now = Date.now(); rest.end = Math.max(now, rest.end - 15000); if (rest.end === now) rest.rung = true; setRest(rest); } },
  'rest-add'() { if (rest) { rest.end += 15000; setRest(rest); } },
  'rest-skip'() { setRest(null); },

  'food-open'() {
    if (route() !== 'food') foodDate = today();
    sheet = { tab: 'quick', name: '', kcal: '', protein: '', fav: false, q: '', results: null, loading: false, err: '', product: null, grams: '' };
    renderSheet();
  },
  'nc-open'() {
    const date = foodDay(), prev = store.state.food[`nc-${date}`];
    const live = prev && !prev.del ? prev : null;
    sheet = { nc: true, date, kcal: live ? String(live.kcal) : '', protein: live ? String(live.protein) : '' };
    renderSheet();
  },
  'nc-save'() {
    const kcal = toNum(sheet.kcal), protein = toNum(sheet.protein || 0);
    if (kcal == null || protein == null) { alert('Enter the calorie total, and the protein as a number.'); return; }
    store.put('food', { id: `nc-${sheet.date}`, date: sheet.date, name: 'Nutracheck day total', kcal: Math.round(kcal), protein: Math.round(protein * 10) / 10 });
    sheet = null; renderSheet(); render();
  },
  'sheet-close'() { sheet = null; renderSheet(); },
  'sheet-tab'(el) { sheet.tab = el.dataset.tab; renderSheet(); },
  'food-add'() {
    const name = sheet.name.trim(), kcal = toNum(sheet.kcal), protein = toNum(sheet.protein || 0);
    if (!name || kcal == null || protein == null) { alert('Give it a name, and the calories and protein as numbers.'); return; }
    addFood(name, kcal, protein, sheet.fav);
    sheet = null; renderSheet(); render();
  },
  'food-pick'(el) {
    const p = sheet.results[+el.dataset.i];
    sheet.product = p; sheet.grams = String(p.serving || 100); sheet.fav = false;
    renderSheet();
  },
  'food-back'() { sheet.product = null; renderSheet(); },
  'food-add-product'() {
    const c = calcPortion();
    if (!c.g) { alert('Enter an amount in grams.'); return; }
    addFood(`${sheet.product.name} (${show(c.g)} g)`, c.kcal, c.protein, sheet.fav);
    sheet = null; renderSheet(); render();
  },
  'food-again'(el) {
    const f = store.state[el.dataset.kind][el.dataset.id];
    if (f) { addFood(f.name, f.kcal, f.protein, false); render(); }
  },
  'food-del'(el) { removeOne('food', el, 'Food removed'); },
  'fav-del'(el) { removeOne('favs', el, 'Favourite removed'); },
  'food-day'(el) {
    const d = addDays(foodDate, +el.dataset.d);
    if (d <= today()) { foodDate = d; render(); }
  },

  'body-save'(el) {
    const weight = toNum($('#b-weight').value), waist = toNum($('#b-waist').value), date = $('#b-date').value || today();
    if ((weight == null && $('#b-weight').value.trim()) || (waist == null && $('#b-waist').value.trim())) { alert('Enter the measurements as numbers.'); return; }
    if (weight == null && waist == null) { alert('Enter a weight, a waist measurement, or both.'); return; }
    if (life.started(today()) && !life.started(date)) { alert(`Choose a date from ${startDay()} on.`); return; }
    const prev = store.state.body[date];
    const rec = { id: date, date, weight: prev && !prev.del ? prev.weight : null, waist: prev && !prev.del ? prev.waist : null };
    if (weight != null) rec.weight = weight;
    if (waist != null) rec.waist = waist;
    store.put('body', rec);
    clearTyped('#b-weight', '#b-waist', '#b-date'); el.focus(); // off the box, which puts the keyboard away
    render();
  },
  'weight-quick'(el) {
    const input = $('#w-quick');
    const weight = toNum(input.value);
    if (weight == null || weight <= 0) { input.focus(); return; }
    const date = today();
    const prev = store.state.body[date];
    store.put('body', { id: date, date, weight, waist: prev && !prev.del ? prev.waist : null });
    clearTyped('#w-quick'); el.focus();
    render();
  },
  'body-del'(el) { removeOne('body', el, 'Measurement deleted'); },

  'protein-auto'() {
    const g = store.state.settings.goalWeight;
    if (g) { store.setSettings({ proteinMin: Math.round(g * 1.6), proteinMax: Math.round(g * 2) }); render(); }
  },
  'key-open'() { jump = '#sync-card'; location.hash = 'settings'; },
  async 'sync-save'() {
    const repo = $('#sync-repo').value.trim().replace(/^https:\/\/github\.com\//, '').replace(/\.git$/, '').replace(/\/$/, '');
    const token = $('#sync-token').value.trim();
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || !token) { alert('Enter the repo as username/repo-name, and a token.'); return; }
    // The old key's date says nothing about a new key.
    const old = sync.syncCfg(), date = $('#sync-expires').value || null;
    sync.setSyncCfg({ repo, token, expires: old.token && token !== old.token && date === old.expires ? null : date });
    clearTyped('#sync-repo', '#sync-token', '#sync-expires');
    try { await sync.syncNow(); } catch { /* shown in status */ }
    render();
  },
  'sync-off'() { if (confirm('Turn sync off on this device? Your data stays here and in the repo.')) { sync.setSyncCfg({ repo: '', token: '' }); render(); } },
  export() {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([store.exportData()], { type: 'application/json' }));
    a.download = `fitness-backup-${today()}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  },
};

// ---------- events ----------

// The second tap of a double tap is dropped where it would do harm: logging the same food again,
// deleting the next thing on the list, which has just moved up under the finger, or taking a tick
// straight off again. Two boxes ticked quickly one after the other both count.
const ONCE = /^(food-add|food-add-product|food-again|nc-save|start)$|-del$/, TICK = /tick$/;
let lastTap = { act: '', what: '', at: -1e3, x: 0, y: 0 };
function doubleTap({ dataset: { act, t = '' } }, { clientX: x, clientY: y, detail }) {
  const tick = TICK.test(act);
  if (!tick && !ONCE.test(act)) return false;
  const now = performance.now(), gap = now - lastTap.at; // unlike the clock, this never goes back
  if (act === lastTap.act && (tick ? detail && gap < 350 && Math.hypot(x - lastTap.x, y - lastTap.y) < 24
    : gap < 500 || (gap < 1000 && t === lastTap.what && !act.endsWith('-del')))) return true;
  lastTap = { act, what: t, at: now, x, y };
  return false;
}

document.addEventListener('click', e => {
  if (rest) readySound();
  // The second tap on a button that opened or closed a sheet lands on whatever is there now.
  if (performance.now() - moved < 400) { e.preventDefault(); return; }
  if (e.target.id === 'sheet') { sheet = null; renderSheet(); return; }
  // The Today tab always means today, even after browsing to another day.
  if (e.target.closest('#tabs a[data-tab="today"]') && planDate !== today()) { planDate = today(); if (route() === 'today') render(); }
  const el = e.target.closest('[data-act]');
  if (el && actions[el.dataset.act] && !doubleTap(el, e)) actions[el.dataset.act](el);
});
addEventListener('pointerdown', () => { pressed = true; }, true);
for (const type of ['pointerup', 'pointercancel']) addEventListener(type, () => { pressed = false; catchUp(); }, true);
for (const type of ['focusout', 'click']) addEventListener(type, catchUp);

document.addEventListener('submit', e => {
  e.preventDefault();
  const form = e.target.dataset.form;
  if (form === 'search') searchFood();
  else if (actions[`${form}-add`]) actions[`${form}-add`]();
});

document.addEventListener('input', e => {
  const el = e.target;
  if (el.dataset.setin) {
    const s = active(); if (!s) return;
    const [exId, i, key] = el.dataset.setin.split(':');
    const v = toNum(el.value);
    s.sets[exId][+i][key] = v == null ? '' : key === 'r' ? Math.round(v) : v;
    el.classList.remove('flash');
    store.put('sessions', s);
  } else if (el.dataset.sh && sheet) {
    sheet[el.dataset.sh] = el.type === 'checkbox' ? el.checked : el.value;
    if (el.dataset.sh === 'grams') $('#calc').innerHTML = calcText();
  }
});

// A saved box is no longer half-typed. When the next one is already in use the page waits for it.
function boxSaved(el) {
  el.defaultValue = el.value;
  setTimeout(() => { if (document.activeElement === el) render(); else redraw(); }, 0);
}
const refuse = (el, why) => { alert(why); el.value = el.defaultValue; };

document.addEventListener('change', e => {
  const el = e.target;
  if (el.dataset.set) {
    const v = toNum(el.value), [lo, hi, what] = LIMITS[el.dataset.set] || [];
    if (v == null && el.value.trim()) { refuse(el, 'That is not a number.'); return; }
    if (what && v != null && (v < lo || v > hi)) { refuse(el, `${what} should be between ${lo} and ${hi}.`); return; }
    store.setSettings({ [el.dataset.set]: v });
    boxSaved(el);
  } else if (el.dataset.pick) {
    store.setSettings({ [el.dataset.pick]: el.value });
    render();
  } else if (el.dataset.text) {
    store.setSettings({ [el.dataset.text]: el.value.trim() });
    boxSaved(el);
  } else if (el.dataset.lw) {
    const lastWeights = { ...store.state.settings.lastWeights };
    const v = toNum(el.value);
    if (v == null && el.value.trim()) { refuse(el, 'That is not a number.'); return; }
    if (v == null) delete lastWeights[el.dataset.lw]; else lastWeights[el.dataset.lw] = v;
    store.setSettings({ lastWeights });
    boxSaved(el);
  } else if (el.dataset.review) {
    const reviews = { ...(store.state.settings.reviews || {}) };
    const arr = [...(reviews[el.dataset.review] || [])];
    arr[+el.dataset.i] = el.checked;
    reviews[el.dataset.review] = arr;
    store.setSettings({ reviews });
  } else if (el.id === 'lift-sel') {
    liftSel = el.value; render();
  } else if (el.id === 'import-file' && el.files[0]) {
    el.files[0].text().then(text => { store.importData(text); alert('Backup merged in.'); render(); })
      .catch(err => alert(`Could not import: ${err.message}`));
  }
});

window.addEventListener('hashchange', () => {
  if (route() !== 'food') foodDate = today(); // a day chosen there is only for that visit
  render(); window.scrollTo(0, 0);
  if (jump) $(jump)?.scrollIntoView({ block: 'start' });
  jump = '';
});
sync.onSync(() => {
  const el = $('#sync-stat');
  if (el) { el.innerHTML = syncText(); $('#key-stat').innerHTML = keyText(); }
  // A new `state` means something arrived from another device.
  if (store.state !== drawn || keyCard() !== drawnKey) redraw();
  checkRoom();
});
store.onSave(checkRoom);
// The app open twice on one device: take in what the other one saved.
window.addEventListener('storage', e => {
  const text = e.key === 'fit.v1' && localStorage.getItem(e.key);
  if (text) { store.replace(JSON.parse(text)); redraw(); }
});
document.addEventListener('visibilitychange', () => {
  pressed = false;
  keepAwake();
  if (document.visibilityState !== 'visible') return;
  if (rest) drawRest();
  if (today() !== lastToday) { if (!sheet) foodDate = today(); redraw(); }
});
setInterval(() => { keepAwake(); if (today() !== lastToday) redraw(); }, 60000); // left on screen for hours, or past midnight

// ---------- new versions ----------
// sw.js opens the app from a saved set of files and fetches a new version as a whole set in the background.
// The page switches to it at a quiet moment: before anything has been touched since the app was opened or
// came back, with nothing being typed and no rest being timed. Otherwise the next opening has it.
let worker = null, looked = 0, touched = false, replaced = false;
const HOUR = 36e5;
function switchOver() {
  if (touched || rest || inUse()) return;
  if (replaced) location.reload(); else worker?.waiting?.postMessage('switch');
}
function lookForNew() {
  if (!worker || Date.now() - looked < HOUR) return;
  looked = Date.now();
  worker.update().catch(() => {});
}
async function startWorker() {
  const sw = navigator.serviceWorker;
  let had = !!sw.controller; // the first one ever is not a new version
  sw.addEventListener('controllerchange', () => { replaced = had; had = true; switchOver(); });
  worker = await sw.register('sw.js', { updateViaCache: 'none' });
  const watch = next => next?.addEventListener('statechange', () => { if (next.state === 'installed') switchOver(); });
  watch(worker.installing);
  worker.addEventListener('updatefound', () => watch(worker.installing));
  switchOver();
  lookForNew();
}
for (const type of ['pointerdown', 'keydown', 'wheel', 'touchmove']) addEventListener(type, () => { touched = true; }, { capture: true, passive: true });
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  touched = false;
  switchOver();
  lookForNew();
});

life.seed();
render();
checkRoom();
try { rest = active() && JSON.parse(localStorage.getItem(REST)); } catch { /* storage unavailable */ }
if (rest) { rest.rung = rest.end <= Date.now(); drawRest(); }
sync.syncNow().catch(() => {});
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) startWorker().catch(() => {});
