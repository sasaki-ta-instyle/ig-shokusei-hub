/**
 * 目標シートで「この人をこの期に評価するか」「直属上司がいるか」を決める（純関数）。どちらも開くたびに出し、保存しない。
 *
 * 評価の対象期（会社の決まり）：期は 'YYYYH1'（4〜9 月）/ 'YYYYH2'（10 月〜翌 3 月）。
 * - 12/1〜5/31 の入社：初回の評価は次に来る上期（12 月の入社は翌年の上期、1〜5 月の入社はその年の上期）
 * - 6/1〜11/30 の入社：初回の評価はその年の下期
 * - 初回の評価の期とそれより後の期が対象。前の期は対象外
 * - 入社日が無ければ判定できない（null）。何も隠さないよう対象として扱い、画面に注意を出す
 * この決まりで、評価の期に 4 か月以上いる人だけが対象になる（ボーナスの「所属4ヶ月以上」もこの決まりから出す）。
 *
 * グレード（会社の決まり）：グレード I の人は INSTYLE GROUP 株式会社の社員ではないので、どの期も対象外。
 * グレードは期の終わりの日の値（lib/talent/history の currentGrade(gradeChanges, endDate)）。I の判定は lib/talent/grades.ts の
 * isPayUndisclosed（グレード表で I にだけ付く印）を使う。グレードが未登録なら判定できない（入社日と同じく対象として扱い、注意を出す）。
 * グレードはタレントの値なので、グレードを見られない人（talent.viewGrade が無い）には対象外の理由を出さない（notEvaluatedNotice）。
 *
 * 直属上司：members.lead_member_id が無い、または上長がアーカイブ済みなら不在。今の値だけを見る（履歴は持たない）。
 * 不在ならボーナスの ⑥ はブランク（0）、⑪ は重み 2 倍（lib/goals/score.ts の bonusScore）。
 */
import { isPayUndisclosed } from "@/lib/talent/grades";

/** 評価の対象期の決まり（画面の説明に使う。文言はここだけで持つ）。 */
export const EVALUATION_START_RULE = "12〜5月の入社は次の上期から、6〜11月の入社はその年の下期から評価します";

const HIRE_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const PERIOD_CODE = /^(\d{4})H([12])$/;

function parseHireDate(hireDate: string): { year: number; month: number } {
  const m = HIRE_DATE.exec(hireDate);
  if (!m) throw new Error(`入社日の形ではありません: ${hireDate}`);
  const [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const d = new Date(Date.UTC(year, month - 1, day));
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) throw new Error(`入社日の形ではありません: ${hireDate}`);
  return { year, month };
}

function parsePeriodCode(code: string): { year: number; half: 1 | 2 } {
  const m = PERIOD_CODE.exec(code);
  if (!m) throw new Error(`期のコードの形ではありません: ${code}`);
  return { year: Number(m[1]), half: m[2] === "1" ? 1 : 2 };
}

/** 初回の評価の期（'YYYYH1' / 'YYYYH2'）。入社日（'YYYY-MM-DD'）の形が違えば投げる。 */
export function firstEvaluationPeriod(hireDate: string): string {
  const { year, month } = parseHireDate(hireDate);
  if (month === 12) return `${year + 1}H1`;
  if (month <= 5) return `${year}H1`;
  return `${year}H2`;
}

/**
 * その期に評価するか。true = 対象 / false = 対象外（初回の評価の期より前）/ null = 入社日が無く判定できない。
 * 期のコードの形が違えば投げる（黙って対象にしない）。
 */
export function evaluatedIn(hireDate: string | null, periodCode: string): true | false | null {
  const period = parsePeriodCode(periodCode);
  if (!hireDate) return null;
  const first = parsePeriodCode(firstEvaluationPeriod(hireDate));
  return period.year > first.year || (period.year === first.year && period.half >= first.half);
}

/** 判定できないときの注意（どちらも対象として扱う）。 */
export type GoalEligibilityWarning = "noHireDate" | "noGrade";

export type GoalEligibility = {
  /** true = 対象 / false = 対象外 / null = 判定できない（入社日かグレードが未登録。対象として数える）。 */
  evaluated: true | false | null;
  /** 対象外の理由。grade = グレード I / notYet = 入社日から見て初回の評価の期より前。対象外でなければ null。 */
  reason: "grade" | "notYet" | null;
  /** 入社日があるときの初回の評価の期（'YYYYH1' / 'YYYYH2'）。 */
  firstPeriod: string | null;
  /** 判定できなかった理由（対象外のときは空）。 */
  warnings: GoalEligibilityWarning[];
};

/**
 * その期に評価するか（シート・一覧・CSV・人のページで同じこれを使う）。グレード I は入社日にかかわらず対象外（reason = grade）。
 * gradeAtPeriodEnd = 期の終わりの日のグレード（未登録は null）。期のコード・入社日の形が違えば投げる。
 */
export function goalEligibility(input: { hireDate: string | null; gradeAtPeriodEnd: string | null; periodCode: string }): GoalEligibility {
  const byHire = evaluatedIn(input.hireDate, input.periodCode);
  const firstPeriod = input.hireDate ? firstEvaluationPeriod(input.hireDate) : null;
  if (isPayUndisclosed(input.gradeAtPeriodEnd)) return { evaluated: false, reason: "grade", firstPeriod, warnings: [] };
  if (byHire === false) return { evaluated: false, reason: "notYet", firstPeriod, warnings: [] };
  const warnings: GoalEligibilityWarning[] = [];
  if (byHire === null) warnings.push("noHireDate");
  if (input.gradeAtPeriodEnd === null) warnings.push("noGrade");
  return { evaluated: warnings.length > 0 ? null : true, reason: null, firstPeriod, warnings };
}

/** 判定できないときの注意の文言。 */
export const ELIGIBILITY_WARNING_TEXT: Record<GoalEligibilityWarning, string> = {
  noHireDate: "入社日が未登録のため、評価の対象か判定できません",
  noGrade: "グレードが未登録のため、評価の対象か判定できません",
};

/**
 * 対象外の期の注意。グレードを見られない人には理由（グレード I）を出さず「この期は評価の対象外です」だけにする。
 * notYet は入社日と初回の評価の期（表示名）を添える。対象外でなければ null。
 */
export function notEvaluatedNotice(
  e: GoalEligibility,
  options: { gradeVisible: boolean; hireDateText: string | null; firstPeriodLabel: string | null },
): string | null {
  if (e.evaluated !== false) return null;
  if (e.reason === "grade") return options.gradeVisible ? "グレード I の人は評価の対象外です" : "この期は評価の対象外です";
  if (options.hireDateText && options.firstPeriodLabel) {
    return `この期は評価の対象外です（入社日 ${options.hireDateText} から、初回の評価は ${options.firstPeriodLabel} です）`;
  }
  return "この期は評価の対象外です";
}

/** 直属上司。null = 不在（上長の登録が無い・上長がアーカイブ済み）。 */
export type DirectSupervisor = { id: number; name: string } | null;

/** members.lead_member_id の先の上長（無ければ null）から直属上司を出す。 */
export function directSupervisorOf(lead: { id: number; name: string; archived: boolean } | null): DirectSupervisor {
  return lead && !lead.archived ? { id: lead.id, name: lead.name } : null;
}
