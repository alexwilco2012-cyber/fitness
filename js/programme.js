// The 12-week restart plan. The full sessions come from "Home Gym Programme.docx"; the stages and
// dates come from fit-hq/plan.md, written 17 December 2026.

export const SETUP = '2026-12-18'; // ten minutes in the garage before week 1
export const START = '2026-12-21'; // Monday, week 1
export const WEEKS = 12;
export const ORDER = ['A', 'B', 'C'];
export const REVIEW_DATES = ['2027-01-29', '2027-03-12'];

// The stages run in order. `weeks` is how long a stage lasts and `need` how many of its planned
// sessions have to be done to move on; with fewer, the same stage runs again (see life.js).
// `days` are the training days, 0 = Monday.
export const STAGES = {
  1: { name: 'Turn up', weeks: 2, need: 3, days: [0, 2], order: ['A', 'B'], mins: '15 minutes',
    note: 'Every set should finish with 4 or 5 reps left. It should feel too easy, and that is the point.' },
  2: { name: 'Add Friday', weeks: 4, need: 9, days: [0, 2, 4], order: ['A', 'B', 'C'], mins: '20 to 25 minutes',
    note: 'Finish each set with 2 or 3 reps left. Set the spotter arms every time. If you prefer the Smith bar, stay on it.' },
  3: { name: 'Full sessions', weeks: null, need: null, days: [0, 2, 4], order: ['A', 'B', 'C'], mins: '30 minutes',
    note: 'Finish each set with 1 or 2 reps left. If you feel run down, take one week at 2 sets per exercise and the same weights.' },
};

// inc: kg to add when every set reaches the top of the rep range.
// 'plate' means a cable stack: add one plate or the micro plate.
export const SESSIONS = {
  A: {
    name: 'Session A',
    day: 'Monday',
    dow: 1,
    when: '17:45, straight in from work',
    focus: 'Squat, press, row',
    exercises: [
      { id: 'squat', tag: '1', name: 'Back squat', kit: 'Olympic bar', sets: 3, lo: 6, hi: 8, rest: 120, inc: 5,
        setup: 'Half rack. J-hooks at mid-chest, spotter arms just below your bottom position.' },
      { id: 'bench', tag: '2a', name: 'Bench press', kit: 'Olympic bar', sets: 3, lo: 6, hi: 10, rest: 0, next: '2b', inc: 2.5,
        setup: 'Spotter arms a touch under chest height. Use the Smith bar instead on a rushed day.' },
      { id: 'lowrow', tag: '2b', name: 'Seated low row', kit: 'Cable', sets: 3, lo: 8, hi: 12, rest: 75, inc: 'plate',
        setup: 'Low row station with the footplate. Pause with the handle at your ribs.' },
      { id: 'facepull', tag: '3', name: 'Face pull', kit: 'Cable', sets: 2, lo: 15, hi: 15, rest: 45, inc: 'plate', finisher: true,
        setup: 'Rope on a freestyle pulley at eye height. Light and strict.' },
    ],
  },
  B: {
    name: 'Session B',
    day: 'Wednesday',
    dow: 3,
    when: '17:45, straight in from work',
    focus: 'Hinge, overhead, pull-down',
    exercises: [
      { id: 'rdl', tag: '1', name: 'Romanian deadlift', kit: 'Olympic bar', sets: 3, lo: 8, hi: 10, rest: 120, inc: 5,
        setup: 'Take the bar from J-hooks at mid-thigh so nothing is lifted from the floor. Straps are fine.' },
      { id: 'ohp', tag: '2a', name: 'Seated overhead press', kit: 'Smith', sets: 3, lo: 6, hi: 10, rest: 0, next: '2b', inc: 2.5,
        setup: 'Bench one notch back from upright, bar travelling just in front of your face.' },
      { id: 'latpull', tag: '2b', name: 'Lat pulldown', kit: 'Cable', sets: 3, lo: 8, hi: 12, rest: 75, inc: 'plate',
        setup: 'Pull to the top of your chest.' },
      { id: 'pushdown', tag: '3a', name: 'Triceps rope pushdown', kit: 'Cable', sets: 2, lo: 12, hi: 15, rest: 0, next: '3b', inc: 'plate', finisher: true,
        setup: 'Freestyle pulley set high.' },
      { id: 'curl', tag: '3b', name: 'Cable curl', kit: 'Cable', sets: 2, lo: 12, hi: 15, rest: 45, inc: 'plate', finisher: true,
        setup: 'Same pulley dropped to the bottom.' },
    ],
  },
  C: {
    name: 'Session C',
    day: 'Friday',
    dow: 5,
    when: 'Lunch, after the dog walk',
    focus: 'Higher reps, machine-based',
    exercises: [
      { id: 'smithsquat', tag: '1', name: 'Smith squat, feet slightly forward', kit: 'Smith', sets: 3, lo: 10, hi: 12, rest: 90, inc: 5,
        setup: 'Smith bar, safety stops set. Controlled three-second descent.' },
      { id: 'incline', tag: '2a', name: 'Incline press', kit: 'Smith', sets: 3, lo: 8, hi: 12, rest: 0, next: '2b', inc: 2.5,
        setup: 'Bench at roughly 30 degrees.' },
      { id: 'sarow', tag: '2b', name: 'Single-arm cable row', kit: 'Cable', sets: 3, lo: 10, hi: 12, rest: 60, inc: 'plate', side: true,
        setup: 'Freestyle pulley at waist height, standing or half-kneeling.' },
      { id: 'lateral', tag: '3', name: 'Cable lateral raise', kit: 'Cable', sets: 2, lo: 12, hi: 15, rest: 30, inc: 'plate', side: true, finisher: true,
        setup: 'Pulley at the bottom, cable running behind you.' },
      { id: 'chinup', tag: '+', name: 'Chin-up work', kit: 'Multi-grip bar', sets: 3, lo: 3, hi: 8, rest: 60, inc: null, optional: true,
        setup: 'Only if Friday has slack. Band-assisted reps or slow five-second lowers. Leave the weight blank.' },
      { id: 'pullthrough', tag: '+', name: 'Cable pull-through', kit: 'Cable', sets: 2, lo: 12, hi: 15, rest: 45, inc: 'plate', optional: true,
        setup: 'Only if Friday has slack. Hamstrings and glutes.' },
    ],
  },
};

// Stage 1 only: shorter, and on the Smith bar and cables so setting up is quick.
// Exercises shared with the full sessions keep the same id, so the weights carry over.
const inFull = (type, id, patch) => ({ ...SESSIONS[type].exercises.find(e => e.id === id), ...patch });
const STAGE_1 = {
  A: {
    ...SESSIONS.A,
    exercises: [
      inFull('C', 'smithsquat', { tag: '1', sets: 2, lo: 8, hi: 10,
        setup: 'Smith bar. Set the safety stops or spotter arms just below your lowest position. Mind your head on the bar when it is parked.' }),
      { id: 'smithbench', tag: '2a', name: 'Flat bench press', kit: 'Smith', sets: 2, lo: 8, hi: 10, rest: 0, next: '2b', inc: 2.5,
        setup: 'Bench flat under the Smith bar. Set the safety stops or spotter arms a touch under chest height.' },
      inFull('A', 'lowrow', { sets: 2, lo: 10, hi: 12 }),
    ],
  },
  B: {
    ...SESSIONS.B,
    exercises: [
      inFull('B', 'rdl', { sets: 2, lo: 8, hi: 10, rest: 90 }),
      inFull('B', 'ohp', { sets: 2, lo: 8, hi: 10 }),
      inFull('B', 'latpull', { sets: 2, lo: 10, hi: 12 }),
    ],
  },
};

// The session as it is done at a given stage. Sessions saved before the stages existed have no
// stage and get the full version.
export function sessionAt(type, stage) {
  if (stage === 1 && STAGE_1[type]) return STAGE_1[type];
  const S = SESSIONS[type];
  if (stage !== 2) return S;
  return { ...S, exercises: S.exercises.filter(e => !e.finisher && !e.optional).map((e, i) => (i ? { ...e, sets: 2 } : e)) };
}

// Every exercise once, for the Progress chart.
export const ALL_EXERCISES = [...new Map(
  [...STAGE_1.A.exercises, ...STAGE_1.B.exercises, ...ORDER.flatMap(k => SESSIONS[k].exercises)].map(e => [e.id, e]),
).values()];

// Ranks go by planned sessions done. Three of them carry a reward that is set under More.
export const RANKS = [
  { at: 1, name: 'Recruit' },
  { at: 4, name: 'Regular', reward: 'rewardRegular' },
  { at: 10, name: 'Veteran' },
  { at: 16, name: 'Elite', reward: 'rewardElite' },
  { at: 25, name: 'Champion' },
  { at: 34, name: 'Legend', reward: 'rewardLegend' },
];

// Lifts that first appear after stage 1. They start from the last working weight, if one is entered.
export const START_LIFTS = ['squat', 'bench', 'incline', 'sarow'];

export const REVIEW_QUESTIONS = [
  'Did most of the planned sessions happen?',
  'Do I know what stopped the missed ones? Change the time or the length before changing the exercises.',
  'Are the weights creeping up, with the waist holding or coming down?',
];

export const GUIDE = [
  { title: 'The three rules', items: [
    'Straight in, get changed, go to the garage. Monday and Wednesday at 17:45, before sitting down. Friday at 12:30.',
    'Five minutes counts. On a bad day, do the first lift for two easy sets and finish. It scores the same as a full session.',
    'Never miss two in a row. Make a missed session up on another day that week if you can, but never do two in one day. Sessions go in order, so the app always offers the next one.',
  ] },
  { title: 'Ranks, streaks and shields', items: [
    'A planned session is worth 30 points, however short it was.',
    'Finishing every set adds 5. A new best weight on any lift adds 5, once per session.',
    'Doing every planned session in a week adds 20.',
    'Every 6 planned sessions earn a shield, and you can hold 2. A missed session uses a shield and your streak survives.',
    'A session counts as missed once its week is over. Missing sessions never lowers your rank.',
    'Sessions on top of the planned ones are saved in your history but do not score.',
  ] },
  { title: 'Moving up a stage', items: [
    'Stage 1 is two weeks. Do 3 of the 4 sessions to move on.',
    'Stage 2 is four weeks. Do 9 of the 12 sessions to move on.',
    'With fewer done, the same stage runs again. Nothing is lost.',
  ] },
  { title: 'Adding weight', items: [
    'When every set reaches the top of the rep range, add 2.5 kg to upper-body lifts or 5 kg to lower-body lifts next time. On the cables, add one plate or the micro plate.',
    'The lat pulldown can be clipped at 2:1 or 1:1. Pick one setup for each cable station and keep it, or the numbers stop being comparable.',
  ] },
  { title: 'Food and drink', items: [
    'Eat the protein first at each meal, while the appetite lasts.',
    'On training days, have a shake or a protein-based tea afterwards.',
    'Drink steadily through the day. Being sick or having an upset stomach can dehydrate you.',
  ] },
  { title: 'Walking and the treadmill', items: [
    'Roo’s walks do most of the cardio job.',
    'Use the treadmill when the weather cuts a walk short. Ten easy minutes is enough. It never replaces a lifting session.',
  ] },
  { title: 'When to stop', items: [
    'Chest pain, fainting, or breathlessness that does not settle: stop and get medical help. Call 999 for chest pain.',
    'Severe stomach pain that will not go away, with or without back pain: take no more of your medicine and get urgent medical help, as its leaflet says.',
    'Dizzy: sit down, have a drink and end the session. Get up slowly after bench and floor work.',
    'Too sick to eat properly, or weaker week after week: speak to your prescriber.',
    'Sharp joint pain: stop that exercise.',
  ] },
];

export function findExercise(id) {
  return ALL_EXERCISES.find(e => e.id === id) || null;
}
