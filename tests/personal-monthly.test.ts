/**
 * ホームの「月ベース」（lib/pl/personal-monthly）と、タスクの締め切りの分け方（app/_lib/deadline-groups）。
 */
import { describe, expect, it } from "vitest";
import { periodMonths, personalMonthly, type LogForTotals } from "@/lib/pl";
import { deadlineGroupOf, groupByDeadline } from "@/app/_lib/deadline-groups";

const months = periodMonths("2026-10-01", "2027-03-31");
/** メンバー 10 は時給 5,000、11 は 6,000、ほかは時給なし（報酬が無い人）。割増 1.25、法定福利費 0。 */
const wageOf = (memberId: number) =>
  memberId === 10 ? { hourly: 5000, overtimePremium: 1.25, welfarePct: 0 } : memberId === 11 ? { hourly: 6000, overtimePremium: 1.25, welfarePct: 0 } : null;
const log = (o: Partial<LogForTotals>): LogForTotals => ({
  taskId: null,
  memberId: 10,
  shokuseiId: 1,
  weekStart: "2026-11-02",
  hours: 1,
  overtimeHours: 0,
  approved: true,
  ...o,
});

describe("自分の月別（personalMonthly）", () => {
  it("ログは week_start（月曜）の月に入る。月をまたぐ週も月曜の月", () => {
    const r = personalMonthly(
      months,
      [log({ weekStart: "2026-10-26", hours: 2 }), log({ weekStart: "2026-11-30", hours: 3 }), log({ weekStart: "2026-11-02", hours: 1.5 })],
      [],
      wageOf,
    );
    expect(r.rows.map((x) => x.month)).toEqual(["2026-10", "2026-11", "2026-12", "2027-01", "2027-02", "2027-03"]);
    expect(r.rows[0].approved.hours).toBe(2); // 10/26 の週（11/1 まで）は 10 月
    expect(r.rows[1].approved.hours).toBe(4.5); // 11/30 の週（12/6 まで）は 11 月
    expect(r.rows[2].approved.hours).toBe(0);
  });

  it("コストは承認済みだけ、ログを書いたメンバーのその週の時給で数える。未承認は時間だけ別に出す", () => {
    const r = personalMonthly(
      months,
      [log({ hours: 2 }), log({ hours: 1, memberId: 11 }), log({ hours: 0.5, approved: false })],
      [],
      wageOf,
    );
    expect(r.rows[1].approved).toEqual({ hours: 3, overtimeHours: 0, cost: 2 * 5000 + 6000, missingWage: false });
    expect(r.rows[1].pendingHours).toBe(0.5);
  });

  it("半期計は各月の合計と一致する", () => {
    const logs = [
      log({ weekStart: "2026-10-05", hours: 2.5 }),
      log({ weekStart: "2026-12-07", hours: 1.5, memberId: 11 }),
      log({ weekStart: "2027-03-29", hours: 4 }),
      log({ weekStart: "2027-01-04", hours: 1, approved: false }),
    ];
    const r = personalMonthly(months, logs, [log({ weekStart: "2025-12-01", hours: 3 }), log({ weekStart: "2026-03-02", hours: 0.5 })], wageOf);
    expect(r.total.approved.hours).toBe(r.rows.reduce((s, x) => s + x.approved.hours, 0));
    expect(r.total.approved.hours).toBe(8);
    expect(r.total.approved.cost).toBe(2.5 * 5000 + 1.5 * 6000 + 4 * 5000);
    expect(r.total.pendingHours).toBe(1);
    expect(r.total.prevYearHours).toBe(3.5);
  });

  it("前年は 12 か月前の承認済み時間。ログが無い月は null（0 と区別する）", () => {
    const r = personalMonthly(
      months,
      [],
      [log({ weekStart: "2025-11-03", hours: 2 }), log({ weekStart: "2025-11-10", hours: 1, approved: false })],
      wageOf,
    );
    expect(r.rows[1].prevYearHours).toBe(2);
    expect(r.rows[0].prevYearHours).toBeNull();
    expect(r.total.prevYearHours).toBe(2);
    expect(personalMonthly(months, [], [], wageOf).total.prevYearHours).toBeNull();
  });

  it("時給が引けないログは missingWage を立て、コストを 0 として黙って通さない（時間には入る）", () => {
    const r = personalMonthly(months, [log({ hours: 3, memberId: 99 }), log({ hours: 1 })], [], wageOf);
    expect(r.rows[1].approved).toEqual({ hours: 4, overtimeHours: 0, cost: 5000, missingWage: true });
    expect(r.total.approved.missingWage).toBe(true);
    expect(r.rows[0].approved.missingWage).toBe(false);
  });

  it("期の月に入らないログは捨てずに止める（fail-closed）", () => {
    expect(() => personalMonthly(months, [log({ weekStart: "2027-04-05" })], [], wageOf)).toThrow(/outside months/);
    expect(() => personalMonthly(months, [], [log({ weekStart: "2026-11-02" })], wageOf)).toThrow(/outside months/);
  });
});

describe("タスクの締め切りの分け方", () => {
  const today = "2026-12-08"; // 火曜。今週は 12/7〜12/13、来週は 12/14〜12/20
  it("遅れ／今日／今週／来週／それ以降／締め切りなし", () => {
    expect(deadlineGroupOf("2026-12-07", today)).toBe("overdue");
    expect(deadlineGroupOf("2026-12-08", today)).toBe("today");
    expect(deadlineGroupOf("2026-12-13", today)).toBe("thisWeek");
    expect(deadlineGroupOf("2026-12-14", today)).toBe("nextWeek");
    expect(deadlineGroupOf("2026-12-20", today)).toBe("nextWeek");
    expect(deadlineGroupOf("2026-12-21", today)).toBe("later");
    expect(deadlineGroupOf(null, today)).toBe("none");
  });

  it("グループの順に並べ、中は締め切り → id。空のグループは出さない", () => {
    const g = groupByDeadline(
      [
        { id: 5, dueDate: "2026-12-10" },
        { id: 2, dueDate: null },
        { id: 3, dueDate: "2026-12-10" },
        { id: 1, dueDate: "2026-12-01" },
        { id: 4, dueDate: "2026-12-09" },
      ],
      today,
    );
    expect(g.map((x) => x.group)).toEqual(["overdue", "thisWeek", "none"]);
    expect(g[1].items.map((x) => x.id)).toEqual([4, 3, 5]);
  });
});
