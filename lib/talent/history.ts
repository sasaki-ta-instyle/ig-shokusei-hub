/**
 * グレード・報酬の履歴から「今」と「前回の昇降格」を出す（純関数）。日付は 'YYYY-MM-DD'。
 * 未来の日付（予約した昇格など）は today を過ぎるまで数えない。
 */
import { compareGrades } from "./grades";

export type GradeChangeIn = { effectiveOn: string; grade: string };
export type CompensationIn = { effectiveOn: string; monthlySalary: number; annualSalary: number };

export type PromotionOrDemotion = { date: string; from: string; to: string; kind: "昇格" | "降格" };

function upTo<T extends { effectiveOn: string }>(rows: readonly T[], today: string): T[] {
  return rows.filter((r) => r.effectiveOn <= today).sort((a, b) => a.effectiveOn.localeCompare(b.effectiveOn));
}

/** today 時点のグレード（effective_on が today 以前で最も新しい行）。無ければ null。 */
export function currentGrade(changes: readonly GradeChangeIn[], today: string): string | null {
  const past = upTo(changes, today);
  return past.length > 0 ? past[past.length - 1].grade : null;
}

/**
 * today 時点で最後の昇格・降格。最初の行は初期グレード（変化ではない）、
 * 前と同じグレードの行も変化ではない。無ければ null。
 */
export function lastPromotionOrDemotion(changes: readonly GradeChangeIn[], today: string): PromotionOrDemotion | null {
  const past = upTo(changes, today);
  let last: PromotionOrDemotion | null = null;
  for (let i = 1; i < past.length; i++) {
    const from = past[i - 1].grade;
    const to = past[i].grade;
    const cmp = compareGrades(to, from);
    if (cmp !== 0) last = { date: past[i].effectiveOn, from, to, kind: cmp > 0 ? "昇格" : "降格" };
  }
  return last;
}

/** today 時点の報酬。無ければ null。 */
export function currentCompensation<T extends CompensationIn>(records: readonly T[], today: string): T | null {
  const past = upTo(records, today);
  return past.length > 0 ? past[past.length - 1] : null;
}

/** 勤続（満年数・端数の月数）。入社日が無い・未来なら null。 */
export function tenure(hireDate: string | null, today: string): { years: number; months: number } | null {
  if (!hireDate || hireDate > today) return null;
  const [hy, hm, hd] = hireDate.split("-").map(Number);
  const [ty, tm, td] = today.split("-").map(Number);
  let total = (ty - hy) * 12 + (tm - hm);
  if (td < hd) total -= 1;
  return { years: Math.floor(total / 12), months: total % 12 };
}

/** today 時点の満年齢。生年月日が無い・未来なら null。2/29 生まれは平年の 3/1 に 1 つ上がる。 */
export function ageOn(birthDate: string | null, today: string): number | null {
  if (!birthDate || birthDate > today) return null;
  const [by, bm, bd] = birthDate.split("-").map(Number);
  const [ty, tm, td] = today.split("-").map(Number);
  const hadBirthday = tm > bm || (tm === bm && td >= bd);
  return ty - by - (hadBirthday ? 0 : 1);
}
