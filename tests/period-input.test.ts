/**
 * 期のフォームの目標シートの入力期限（app/admin/_lib/period-input）。
 */
import { describe, expect, it } from "vitest";
import { parseGoalDueDate } from "@/app/admin/_lib/period-input";

describe("parseGoalDueDate", () => {
  it("実在する 'YYYY-MM-DD' はそのまま返す", () => {
    expect(parseGoalDueDate({ goalDueDate: "2027-01-15" })).toBe("2027-01-15");
    const fd = new FormData();
    fd.set("goalDueDate", "2027-02-28");
    expect(parseGoalDueDate(fd)).toBe("2027-02-28");
  });

  it("空は期限なし（null）、欄が無ければ今の値のまま（undefined）", () => {
    expect(parseGoalDueDate({ goalDueDate: "" })).toBeNull();
    expect(parseGoalDueDate({ goalDueDate: "  " })).toBeNull();
    expect(parseGoalDueDate({})).toBeUndefined();
    expect(parseGoalDueDate(new FormData())).toBeUndefined();
  });

  it.each(["2027-02-30", "2027/01/15", "1/15", "2027-1-5", "abc"])("rejects %s instead of silently clearing the deadline", (raw) => {
    expect(() => parseGoalDueDate({ goalDueDate: raw })).toThrow(/目標シートの入力期限を正しい日付で/);
  });

  it("rejects a non-string value", () => {
    expect(() => parseGoalDueDate({ goalDueDate: 20270115 })).toThrow(/目標シートの入力期限/);
  });
});
