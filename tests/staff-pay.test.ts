import { describe, expect, it } from "vitest";
import { staffPayExpenses, staffPayOn, staffPaySpend, type StaffMemberIn } from "@/lib/pl/staff-pay";

const MONTHS = ["2026-10", "2026-11", "2026-12", "2027-01", "2027-02", "2027-03"];
const today = "2026-12-15";
const member = (over: Partial<StaffMemberIn> = {}): StaffMemberIn => ({
  id: 7,
  hireDate: "2026-10-01",
  archivedOn: null,
  employment: [{ effectiveOn: "2026-10-01", category: "part_time" }],
  pays: [{ effectiveOn: "2026-10-01", basis: "hourly", amount: 1500 }],
  ...over,
});
const run = (members: StaffMemberIn[], logs: { memberId: number; companyId: number | null; weekStart: string; hours: number }[] = []) =>
  staffPayExpenses({ shokuseiId: 3, months: MONTHS, today, members, logs });

describe("社員以外の人の時給・月額（staff-pay）", () => {
  it("時給：承認済みのログの時間 × その週の時給を、会社 × 月でまとめて使ったに入れる", () => {
    const { expenses, missingMemberIds } = run(
      [member({ pays: [{ effectiveOn: "2026-10-01", basis: "hourly", amount: 1500 }, { effectiveOn: "2026-11-02", basis: "hourly", amount: 1600 }] })],
      [
        { memberId: 7, companyId: 1, weekStart: "2026-10-05", hours: 10 },
        { memberId: 7, companyId: 1, weekStart: "2026-10-12", hours: 2.5 },
        { memberId: 7, companyId: null, weekStart: "2026-10-12", hours: 4 },
        { memberId: 7, companyId: 1, weekStart: "2026-11-02", hours: 10 },
      ],
    );
    expect(missingMemberIds).toEqual([]);
    expect(expenses.map((e) => [e.spentOn, e.companyId, e.amount, e.status, e.kind])).toEqual([
      ["2026-10-01", null, 6000, "paid", "staff"],
      ["2026-10-01", 1, 18750, "paid", "staff"],
      ["2026-11-01", 1, 16000, "paid", "staff"],
    ]);
    expect(staffPaySpend(expenses, 3)).toEqual({ paid: 40750, committed: 0 });
  });

  it("月額：入社した月から毎月。今月までは使った、来月からは約束済み。0 円の行でやめる", () => {
    const { expenses } = run([
      member({
        hireDate: "2026-11-10",
        employment: [{ effectiveOn: "2026-11-10", category: "contractor" }],
        pays: [{ effectiveOn: "2026-11-10", basis: "monthly", amount: 300000 }, { effectiveOn: "2027-02-01", basis: "monthly", amount: 0 }],
      }),
    ]);
    expect(expenses.map((e) => [e.spentOn, e.amount, e.status])).toEqual([
      ["2026-11-01", 300000, "paid"],
      ["2026-12-01", 300000, "paid"],
      ["2027-01-01", 300000, "committed"],
    ]);
  });

  it("社員の期間は入れない（人件費で数える）。アーカイブした月より後も入れない", () => {
    const { expenses } = run(
      [
        member({
          employment: [{ effectiveOn: "2026-10-01", category: "dispatch" }, { effectiveOn: "2026-12-01", category: "employee" }],
          pays: [{ effectiveOn: "2026-10-01", basis: "monthly", amount: 200000 }],
        }),
        member({ id: 8, archivedOn: "2026-11-20", pays: [{ effectiveOn: "2026-10-01", basis: "monthly", amount: 100000 }] }),
      ],
      [],
    );
    expect(expenses.map((e) => [e.spentOn, e.amount])).toEqual([
      ["2026-10-01", 200000],
      ["2026-11-01", 200000],
      ["2026-10-01", 100000],
      ["2026-11-01", 100000],
    ]);
  });

  it("社員以外なのに単価が無い人は入れずに返す（fail-closed）", () => {
    const { expenses, missingMemberIds } = run([member({ pays: [] })], [{ memberId: 7, companyId: 1, weekStart: "2026-10-05", hours: 8 }]);
    expect(expenses).toEqual([]);
    expect(missingMemberIds).toEqual([7]);
  });

  it("staffPayOn：適用日が date 以前で最新の行", () => {
    const pays = [{ effectiveOn: "2026-10-01", basis: "hourly" as const, amount: 1 }, { effectiveOn: "2026-12-01", basis: "monthly" as const, amount: 2 }];
    expect(staffPayOn(pays, "2026-09-30")).toBeNull();
    expect(staffPayOn(pays, "2026-11-30")?.amount).toBe(1);
    expect(staffPayOn(pays, "2026-12-01")?.amount).toBe(2);
  });
});
