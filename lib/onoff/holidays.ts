/**
 * 日本の祝日（祝日法の今のルールで計算。2020 年以降を想定。ig-onoff の src/lib/holidays.ts を移したもの）。純関数。
 * 春分・秋分は 1980〜2099 年の近似式。振替休日・国民の休日も含む。表（lib/holidays-data.ts）と違い年の上限が無い。
 */

const cache = new Map<number, Set<string>>();
const key = (m: number, d: number) => `${m}-${d}`;
const DAY = 86_400_000;

function nthMonday(y: number, m: number, n: number) {
  const first = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
  return 1 + ((8 - first) % 7) + (n - 1) * 7;
}

function holidaysOf(y: number): Set<string> {
  const hit = cache.get(y);
  if (hit) return hit;
  const base = (y - 1980) / 4;
  const days: [number, number][] = [
    [1, 1],
    [1, nthMonday(y, 1, 2)],
    [2, 11],
    [2, 23],
    [3, Math.floor(20.8431 + 0.242194 * (y - 1980) - Math.floor(base))],
    [4, 29],
    [5, 3],
    [5, 4],
    [5, 5],
    [7, nthMonday(y, 7, 3)],
    [8, 11],
    [9, nthMonday(y, 9, 3)],
    [9, Math.floor(23.2488 + 0.242194 * (y - 1980) - Math.floor(base))],
    [10, nthMonday(y, 10, 2)],
    [11, 3],
    [11, 23],
  ];
  const set = new Set(days.map(([m, d]) => key(m, d)));
  const isSet = (dt: Date) => set.has(key(dt.getUTCMonth() + 1, dt.getUTCDate()));
  const sorted = days.map(([m, d]) => new Date(Date.UTC(y, m - 1, d))).sort((a, b) => +a - +b);
  for (const h of sorted) {
    // 国民の休日：祝日に挟まれた平日
    const next2 = new Date(+h + 2 * DAY);
    const mid = new Date(+h + DAY);
    if (isSet(next2) && !isSet(mid) && mid.getUTCDay() !== 0) set.add(key(mid.getUTCMonth() + 1, mid.getUTCDate()));
  }
  for (const h of sorted) {
    // 振替休日：日曜の祝日のあと、最初の祝日でない日
    if (h.getUTCDay() !== 0) continue;
    let d = new Date(+h + DAY);
    while (isSet(d)) d = new Date(+d + DAY);
    if (d.getUTCFullYear() === y) set.add(key(d.getUTCMonth() + 1, d.getUTCDate()));
  }
  cache.set(y, set);
  return set;
}

/** UTC 0 時の Date が日本の祝日か。 */
export function isJpHoliday(d: Date): boolean {
  return holidaysOf(d.getUTCFullYear()).has(key(d.getUTCMonth() + 1, d.getUTCDate()));
}
