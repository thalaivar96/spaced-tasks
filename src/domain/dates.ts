export const DAY_CUTOFF_HOUR = 4;

const ISO_DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DMY_DAY_RE = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/;
const MONTHS_UPPER = [
  'JAN',
  'FEB',
  'MAR',
  'APR',
  'MAY',
  'JUN',
  'JUL',
  'AUG',
  'SEP',
  'OCT',
  'NOV',
  'DEC',
];

export function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function formatLocalDateYYYYMMDD(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

/**
 * Compute the logical day (YYYY-MM-DD) using a 4:00 AM local time cutoff.
 * A timestamp at 01:00 AM local counts as the previous calendar day.
 */
export function getLogicalDay(now: Date = new Date()): string {
  const shifted = new Date(now.getTime());
  shifted.setHours(shifted.getHours() - DAY_CUTOFF_HOUR);
  return formatLocalDateYYYYMMDD(shifted);
}

export function isValidDayString(dayStr: string): boolean {
  const match = ISO_DAY_RE.exec(String(dayStr ?? '').trim());
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const probe = new Date(year, month - 1, day, 12, 0, 0, 0);
  return (
    probe.getFullYear() === year &&
    probe.getMonth() + 1 === month &&
    probe.getDate() === day
  );
}

/**
 * Parse user-entered DD/MM/YYYY into canonical YYYY-MM-DD (or null if invalid).
 */
export function parseDDMMYYYYToISO(input: string): string | null {
  const match = DMY_DAY_RE.exec(String(input ?? '').trim());
  if (!match) return null;
  const day = Number(match[1]);
  const month = Number(match[2]);
  const year = Number(match[3]);
  const iso = `${String(year).padStart(4, '0')}-${pad2(month)}-${pad2(day)}`;
  return isValidDayString(iso) ? iso : null;
}

/**
 * Format numeric input cleanly as DD/MM/YYYY while typing.
 */
export function formatDateInputAutoSlash(raw: string): string {
  const digits = String(raw ?? '').replace(/\D/g, '').slice(0, 8);
  if (digits.length <= 2) return digits;
  if (digits.length <= 4) return `${digits.slice(0, 2)}/${digits.slice(2)}`;
  return `${digits.slice(0, 2)}/${digits.slice(2, 4)}/${digits.slice(4)}`;
}

export function parseDayToLocalNoon(dayStr: string): Date {
  const match = ISO_DAY_RE.exec(dayStr);
  if (!match) {
    throw new Error(`Invalid day string: ${dayStr}`);
  }
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12, 0, 0, 0);
}

export function addDays(dayStr: string, deltaDays: number): string {
  const d = parseDayToLocalNoon(dayStr);
  d.setDate(d.getDate() + deltaDays);
  return formatLocalDateYYYYMMDD(d);
}

export function countDaysInclusive(startDay: string, endDay: string): number {
  if (endDay < startDay) return 0;
  const start = parseDayToLocalNoon(startDay);
  const end = parseDayToLocalNoon(endDay);
  return Math.round((end.getTime() - start.getTime()) / 86400000) + 1;
}

export function compareDays(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

/**
 * Weeks start on Monday (India / ISO-8601 week convention).
 */
export function getWeekStartMonday(dayStr: string): string {
  const d = parseDayToLocalNoon(dayStr);
  const dow = d.getDay(); // Sun=0, Mon=1..Sat=6
  const diffToMonday = (dow + 6) % 7;
  return addDays(dayStr, -diffToMonday);
}

export function getWeekEndSunday(dayStr: string): string {
  return addDays(getWeekStartMonday(dayStr), 6);
}

/**
 * Format YYYY-MM-DD as DD/MM/YYYY everywhere in the UI.
 */
export function formatDayDDMMYYYY(dayStr: string): string {
  if (!isValidDayString(dayStr)) return '--/--/----';
  const [y, m, d] = dayStr.split('-');
  return `${d}/${m}/${y}`;
}

export function getMonthShortUpper(dayStr: string): string {
  if (!isValidDayString(dayStr)) return '';
  const monthIdx = Number(dayStr.slice(5, 7)) - 1;
  return MONTHS_UPPER[monthIdx] ?? '';
}

export function formatTime12HourFromISO(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '--:--';
  let hours = d.getHours();
  const period = hours >= 12 ? 'PM' : 'AM';
  hours = hours % 12 || 12;
  const mins = pad2(d.getMinutes());
  return `${hours}:${mins} ${period}`;
}

export function formatDayTimeDDMMYYYY(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '--/--/---- · --:--';
  return `${formatDayDDMMYYYY(formatLocalDateYYYYMMDD(d))} · ${formatTime12HourFromISO(iso)}`;
}
