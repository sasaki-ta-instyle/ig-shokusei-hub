import { describe, expect, it } from "vitest";
import {
  dailyScheduledHours,
  fiscalYearBusinessDays,
  fixedOvertimeHoursOn,
  hourlyWage,
  logCost,
  makeWageLookup,
  monthlyScheduledHours,
  ruleOn,
  salaryOn,
  type WorkRule,
} from "@/lib/pl/wage";

const RULES: WorkRule[] = [
  { effectiveOn: "2026-04-01", startTime: "10:00", endTime: "18:00", breakMinutes: 60, fixedOvertimeHours: 11, overtimePremium: 1.25, summerLeaveDays: 3, yearEndFrom: "12-29", yearEndTo: "01-03" },
  { effectiveOn: "2027-04-01", startTime: "10:30", endTime: "18:00", breakMinutes: 60, fixedOvertimeHours: 11, overtimePremium: 1.25, summerLeaveDays: 3, yearEndFrom: "12-29", yearEndTo: "01-03" },
];

describe("勤務ルール", () => {
  it("1 日の所定時間は 終業 − 始業 − 休憩", () => {
    expect(dailyScheduledHours(RULES[0])).toBe(7);
    expect(dailyScheduledHours(RULES[1])).toBe(6.5);
  });
  it("その日に効いているルール（2027-04 で切り替わる）", () => {
    expect(ruleOn(RULES, "2027-03-29")?.startTime).toBe("10:00");
    expect(ruleOn(RULES, "2027-04-01")?.startTime).toBe("10:30");
    expect(ruleOn(RULES, "2026-03-30")).toBeNull();
  });
  it("所定時間が 0 以下のルールは止める", () => {
    expect(() => dailyScheduledHours({ ...RULES[0], breakMinutes: 480 })).toThrow();
  });
  it("月の固定残業", () => {
    expect(fixedOvertimeHoursOn(RULES, "2026-12")).toBe(11);
    expect(fixedOvertimeHoursOn(RULES, "2026-03")).toBeNull();
  });
});

describe("月平均所定労働時間", () => {
  it("年度の営業日（土日・祝日・年末年始の平日を除き、夏期休暇 3 日を引く）", () => {
    // 2026 年度：土日祝を除くと 244 日。12/29〜12/31 の平日 3 日（1/1 は祝日、1/2・1/3 は土日）と夏期 3 日を引く
    expect(fiscalYearBusinessDays(2026, RULES[0])).toBe(238);
    // 2027 年度：246 日 − 年末 3 日（12/29〜12/31）− 夏期 3 日
    expect(fiscalYearBusinessDays(2027, RULES[1])).toBe(240);
  });
  it("夏期休暇は日数だけ引く・年末年始は区間の平日を外す", () => {
    expect(fiscalYearBusinessDays(2026, { ...RULES[0], summerLeaveDays: 0 })).toBe(241);
    // 12/29 だけを休みにすると平日 1 日だけ外れる
    expect(fiscalYearBusinessDays(2026, { ...RULES[0], summerLeaveDays: 0, yearEndFrom: "12-29", yearEndTo: "12-29" })).toBe(243);
  });
  it("祝日データが無い年度は数えない（null）", () => {
    expect(fiscalYearBusinessDays(2028, RULES[1])).toBeNull();
    expect(fiscalYearBusinessDays(2020, RULES[0])).toBeNull();
  });
  it("年末年始の日付が不正なら止める", () => {
    expect(() => fiscalYearBusinessDays(2026, { ...RULES[0], yearEndFrom: "13-01" })).toThrow();
  });
  it("営業日 × 1 日の所定時間 ÷ 12", () => {
    expect(monthlyScheduledHours(RULES[0], 2026)).toBeCloseTo((238 * 7) / 12, 10);
    expect(monthlyScheduledHours(RULES[1], 2027)).toBeCloseTo((240 * 6.5) / 12, 10);
  });
});

describe("時給", () => {
  it("月収 ÷（月平均所定 ＋ 固定残業 × 割増）", () => {
    expect(hourlyWage(300000, RULES, "2026-12-07")).toBeCloseTo(300000 / ((238 * 7) / 12 + 11 * 1.25), 8);
    expect(hourlyWage(300000, RULES, "2027-04-05")).toBeCloseTo(300000 / ((240 * 6.5) / 12 + 11 * 1.25), 8);
  });
  it("ルールが無い日・祝日データが無い年度は null", () => {
    expect(hourlyWage(300000, RULES, "2026-03-30")).toBeNull();
    expect(hourlyWage(300000, RULES, "2028-04-03")).toBeNull();
  });
  it("その日に効いている月収（適用日 ≤ 日付で最新）", () => {
    const comp = [
      { effectiveOn: "2026-04-01", monthlySalary: 300000 },
      { effectiveOn: "2026-10-01", monthlySalary: 330000 },
    ];
    expect(salaryOn(comp, "2026-09-28")).toBe(300000);
    expect(salaryOn(comp, "2026-10-05")).toBe(330000);
    expect(salaryOn(comp, "2026-03-30")).toBeNull();
  });
});

describe("ログのコスト", () => {
  const wage = { hourly: 2000, overtimePremium: 1.25, welfarePct: 15 };
  it("通常 × 時給 ＋ 残業 × 時給 × 割増、に法定福利費を足す", () => {
    // (8 × 2000 + 2 × 2000 × 1.25) × 1.15 = (16000 + 5000) × 1.15
    expect(logCost(10, 2, wage)).toBe(24150);
    expect(logCost(10, 0, wage)).toBe(23000);
  });
  it("残業が時間を超える・負は止める", () => {
    expect(() => logCost(2, 3, wage)).toThrow();
    expect(() => logCost(2, -1, wage)).toThrow();
  });
});

describe("makeWageLookup", () => {
  const lookup = makeWageLookup({
    rules: RULES,
    compensation: new Map([[1, [{ effectiveOn: "2026-04-01", monthlySalary: 300000 }]]]),
    welfarePctOn: (w) => (w >= "2026-10-01" && w <= "2027-03-31" ? 15 : null),
  });
  it("報酬のある人は時給・割増・法定福利費率を返す", () => {
    const w = lookup(1, "2026-12-07");
    expect(w?.overtimePremium).toBe(1.25);
    expect(w?.welfarePct).toBe(15);
    expect(w?.hourly).toBeCloseTo(300000 / ((238 * 7) / 12 + 13.75), 8);
  });
  it("報酬が無い人（グレード I など）は null（0 円にしない）", () => {
    expect(lookup(2, "2026-12-07")).toBeNull();
  });
  it("期に入らない週は null", () => {
    expect(lookup(1, "2026-09-28")).toBeNull();
  });
});
