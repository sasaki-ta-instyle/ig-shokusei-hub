/**
 * 勤務ルール（管理 → 勤務ルール）のフォームの検証。値は work_rules の列にそのまま入れる形で返す。
 * DB の check 制約と同じ決まりを、保存前に分かる言葉で返す（fail-closed）。
 */
import * as v from "@/lib/validate";

export type WorkRuleInput = {
  effectiveOn: string;
  startTime: string;
  endTime: string;
  breakMinutes: number;
  fixedOvertimeHours: string;
  overtimePremium: string;
  summerLeaveDays: number;
  yearEndFrom: string;
  yearEndTo: string;
};

const minutesOf = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

export function parseWorkRule(src: FormData | Record<string, unknown>): WorkRuleInput {
  const startTime = v.hhmm(src, "startTime", "始業");
  const endTime = v.hhmm(src, "endTime", "終業");
  const breakMinutes = v.int(src, "breakMinutes", "休憩（分）", { min: 0, max: 600 });
  const span = minutesOf(endTime) - minutesOf(startTime);
  if (span <= 0) throw new v.ValidationError("終業は始業より後にしてください");
  if (span - breakMinutes <= 0) throw new v.ValidationError("休憩が長すぎます（1 日の所定時間が 0 以下になります）");
  return {
    effectiveOn: v.isoDate(src, "effectiveOn", "適用開始日"),
    startTime,
    endTime,
    breakMinutes,
    fixedOvertimeHours: v.decimal(src, "fixedOvertimeHours", "固定残業（時間）", { min: 0, max: 100, scale: 1 }),
    overtimePremium: v.decimal(src, "overtimePremium", "残業の割増", { min: 1, max: 9.99, scale: 2 }),
    summerLeaveDays: v.int(src, "summerLeaveDays", "夏期休暇（日）", { min: 0, max: 30 }),
    yearEndFrom: v.monthDay(src, "yearEndFrom", "年末年始休暇の始まり"),
    yearEndTo: v.monthDay(src, "yearEndTo", "年末年始休暇の終わり"),
  };
}
