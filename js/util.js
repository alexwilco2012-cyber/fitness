// Dates are local calendar days, written YYYY-MM-DD.

export const pad = n => String(n).padStart(2, '0');
export const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const parse = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
export const today = () => iso(new Date());
export const addDays = (s, n) => { const d = parse(s); d.setDate(d.getDate() + n); return iso(d); };
export const daysBetween = (a, b) => Math.round((parse(b) - parse(a)) / 86400000);

// A typed number: "1,850" and "1,234.5" have a comma between the thousands, "92,5" has one for the
// decimals. A unit after it is dropped. Null when it is empty or not a number.
export function toNum(v) {
  let s = String(v ?? '').trim().replace(/\s*(kg|g|cm|kcal|steps?)$/i, '');
  s = /^-?[1-9]\d{0,2}(,\d{3})+(\.\d*)?$/.test(s) ? s.replace(/,/g, '') : s.replace(',', '.');
  return /^-?(\d+\.?\d*|\.\d+)$/.test(s) ? Number(s) : null;
}
