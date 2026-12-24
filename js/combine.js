// Joins three copies of the data: what GitHub had when this device last looked (base), what is here
// now (mine), and what GitHub has now (theirs). Keeping the newer of two whole records would let a tick
// here wipe out a tick made on another device a minute earlier. Knowing the base shows who changed
// what, so both are kept, and a clock that is wrong on either device does not decide it.
// The phone app and the PC dashboard use this same file.

// The same text whatever order the keys were added in, so two copies can be compared.
export function canon(v) {
  if (Array.isArray(v)) return `[${v.map(canon).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v).sort().filter(k => v[k] !== undefined).map(k => `${JSON.stringify(k)}:${canon(v[k])}`).join(',')}}`;
  return JSON.stringify(v) ?? 'null';
}

const BY_FIELD = new Set(['settings', 'days', 'weeks', 'admin']); // other records are joined whole, newest first
const same = (a, b) => canon(a ?? null) === canon(b ?? null);
const isObject = v => v && typeof v === 'object' && !Array.isArray(v);
const bare = ({ t, ...rest }) => rest;

function fields(base, mine, theirs) {
  if (same(mine, base)) return theirs;
  if (same(theirs, base)) return mine;
  if (!isObject(mine) || !isObject(theirs)) return mine;
  const out = Object.create(null);
  for (const k of new Set([...Object.keys(theirs), ...Object.keys(mine)])) {
    const v = fields(base?.[k], mine[k], theirs[k]);
    if (v !== undefined) out[k] = v;
  }
  return out;
}

// A week's goals are a list, so they are joined by their wording, and by which one when two are the same.
const open = rec => (Array.isArray(rec?.goals) ? { ...rec, goals: rec.goals.reduce((o, g) => { let n = 1; while (o[`${n} ${g.t}`]) n++; o[`${n} ${g.t}`] = g; return o; }, Object.create(null)) } : rec);
const close = rec => (isObject(rec.goals) ? { ...rec, goals: Object.values(rec.goals) } : rec);

export function joinRecord(kind, base, mine, theirs) {
  if (!mine || !theirs) return mine || theirs;
  const b = base && bare(base), m = bare(mine), h = bare(theirs);
  if (same(m, h) || (base && same(m, b))) return theirs;
  const over = (mine.t || 0) > (theirs.t || 0) ? mine.t : (theirs.t || 0) + 1; // so the other devices take it
  if (base && same(h, b)) return { ...m, t: over };
  if (!BY_FIELD.has(kind) || mine.del || theirs.del) return (theirs.t || 0) > (mine.t || 0) ? theirs : mine;
  const joined = JSON.parse(JSON.stringify(kind === 'weeks' ? close(fields(open(b), open(m), open(h))) : fields(b, m, h)));
  return same(joined, h) ? theirs : { ...joined, t: Math.max(mine.t || 0, theirs.t || 0) + 1 };
}

// Changes `mine` in place.
export function combine(base, mine, theirs) {
  mine.settings = joinRecord('settings', base?.settings, mine.settings, theirs.settings);
  for (const kind of Object.keys(mine)) {
    if (kind === 'settings' || !isObject(mine[kind])) continue;
    for (const [id, rec] of Object.entries(theirs[kind] || {})) {
      mine[kind][id] = joinRecord(kind, base?.[kind]?.[id], Object.hasOwn(mine[kind], id) ? mine[kind][id] : null, rec);
    }
  }
}
