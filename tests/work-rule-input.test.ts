/**
 * 勤務ルールのフォーム検証（app/admin/_lib/work-rule-input）。
 */
import { describe, expect, it } from "vitest";
import { parseWorkRule } from "@/app/admin/_lib/work-rule-input";

const ok = {
  effectiveOn: "2027-04-01",
  startTime: "10:30",
  endTime: "18:00",
  breakMinutes: "60",
  fixedOvertimeHours: "11",
  overtimePremium: "1.25",
  summerLeaveDays: "3",
  yearEndFrom: "12-29",
  yearEndTo: "01-03",
};

describe("parseWorkRule", () => {
  it("正しい入力は列の形で返す", () => {
    expect(parseWorkRule(ok)).toEqual({ ...ok, breakMinutes: 60, summerLeaveDays: 3 });
  });

  it.each([
    [{ startTime: "24:00" }, /00:00〜23:59/],
    [{ startTime: "9:00" }, /10:00 の形/],
    [{ endTime: "10:00" }, /後に/],
    [{ breakMinutes: "450" }, /休憩が長すぎ/],
    [{ breakMinutes: "-1" }, /0 以上/],
    [{ overtimePremium: "0.99" }, /1 以上/],
    [{ fixedOvertimeHours: "-1" }, /小数点以下/],
    [{ summerLeaveDays: "1.5" }, /整数/],
    [{ summerLeaveDays: "-1" }, /0 以上/],
    [{ yearEndFrom: "13-01" }, /月日がありません/],
    [{ yearEndTo: "02-30" }, /月日がありません/],
    [{ yearEndTo: "1-3" }, /月-日/],
    [{ effectiveOn: "2027-02-30" }, /./],
  ])("不正な値は止める %o", (over, msg) => {
    expect(() => parseWorkRule({ ...ok, ...over })).toThrow(msg);
  });

  it("2 月 29 日は月日として通す", () => {
    expect(parseWorkRule({ ...ok, yearEndTo: "02-29" }).yearEndTo).toBe("02-29");
  });
});
