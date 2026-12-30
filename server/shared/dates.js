/** Datas de calendário como texto "AAAA-MM-DD" (sem fuso), compartilhadas pelo servidor e pelo painel. */

export const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;
const toUtc = (s) => Date.parse(`${s}T00:00:00Z`);
const fromUtc = (ms) => new Date(ms).toISOString().slice(0, 10);

export const addDays = (s, n) => fromUtc(toUtc(s) + n * 86_400_000);
export const daysBetween = (a, b) => Math.round((toUtc(b) - toUtc(a)) / 86_400_000);

/** Soma meses; 31/01 + 1 mês = 28/02 (ou 29). */
export function addMonths(s, n) {
  const [y, m, d] = s.split('-').map(Number);
  const total = y * 12 + (m - 1) + n;
  const ny = Math.floor(total / 12);
  const nm = total % 12;
  const last = new Date(Date.UTC(ny, nm + 1, 0)).getUTCDate();
  return `${ny}-${String(nm + 1).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}

/** Data de hoje num fuso fixo (minutos em relação ao UTC; Brasília = -180). */
export const todayAt = (offsetMinutes, now = Date.now()) => fromUtc(now + offsetMinutes * 60_000);

export const formatDate = (s) => (s ? `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}` : '—');

/** "dd/mm/aaaa" ou "aaaa-mm-dd" → "aaaa-mm-dd" (ou null). */
export function parseDate(input) {
  const s = String(input ?? '').trim();
  const br = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(s);
  const iso = br ? `${br[3]}-${br[2]}-${br[1]}` : s;
  return isDate(iso) ? iso : null;
}
