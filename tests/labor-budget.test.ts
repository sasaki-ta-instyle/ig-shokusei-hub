/**
 * 今の人件費から出す予算（design.md §4-8 の仮説。数字は仮）。
 * PR：給与 1,920 万 → 法定福利費 15% = 288 万 → 人件費（込み）2,208 万 → 予算 ÷ 50% = 4,416 万。
 */
import { describe, expect, it } from "vitest";
import { computeShokuseiPl, laborBudget, monthlyBudget, periodMonths, shokuseiBudget, type ShokuseiPlInput, type WorkLogIn } from "@/lib/pl";
import { flatWage } from "./flat-wage";
import { monthlyPayroll, type PayrollMemberIn } from "@/lib/pl/payroll";

const MAN = 10_000;
const PR = 2;
const MEBIUS = 10;
const CANELE = 11;

const log = (companyId: number | null, hours: number, weekStart = "2026-10-05"): WorkLogIn => ({ memberId: 1, shokuseiId: PR, companyId, weekStart, hours, overtimeHours: 0 });

function input(over: Partial<ShokuseiPlInput> = {}): ShokuseiPlInput {
  return {
    shokuseiId: PR,
    wageOf: flatWage,
    basis: { kind: "labor", salaryByMonth: [320, 320, 320, 320, 320, 320].map((v) => v * MAN), welfarePct: 15, laborSharePct: 50 },
    // 一般比率の予算 = 8 億 × 6% = 4,800 万（§4-8 の表の PR の一般比率の予算）
    companies: [
      { id: MEBIUS, businessType: "cosme", salesBudget: 80_000 * MAN },
      { id: CANELE, businessType: "food", salesBudget: 0 },
    ],
    ratios: [{ businessType: "cosme", ratioPct: 6, mediaPct: 0 }],
    assignments: [{ companyId: MEBIUS, startMonth: 1, endMonth: 6 }],
    tasks: [],
    logs: [],
    expenses: [],
    today: "2026-10-01",
    asOfWeekStart: "2026-09-28",
    periodEnd: "2027-03-31",
    ...over,
  };
}

describe("laborBudget（予算 = 人件費（法定福利費込み）÷ 人件費の割合）", () => {
  it("§4-8 の PR の例：給与 1,920 万 → 込み 2,208 万 → 予算 4,416 万", () => {
    const i = input();
    const b = laborBudget({ basis: i.basis, ratioBudget: shokuseiBudget(i), logs: [], shokuseiId: PR })!;
    expect(b.welfare).toBe(288 * MAN);
    expect(b.laborWithWelfare).toBe(2_208 * MAN);
    expect(b.total).toBe(4_416 * MAN);
  });

  it("どの法人が出すかはログの時間の比で分ける（会社なしのログ・他職制のログは数えない）", () => {
    const i = input({
      assignments: [
        { companyId: MEBIUS, startMonth: 1, endMonth: 6 },
        { companyId: CANELE, startMonth: 1, endMonth: 6 },
      ],
    });
    const logs = [log(MEBIUS, 30), log(CANELE, 10), log(null, 100), { ...log(CANELE, 500), shokuseiId: 99 }];
    const b = laborBudget({ basis: i.basis, ratioBudget: shokuseiBudget(i), logs, shokuseiId: PR })!;
    expect(b.byCompany.map((c) => [c.companyId, c.budget])).toEqual([
      [MEBIUS, 3_312 * MAN],
      [CANELE, 1_104 * MAN],
    ]);
    expect(b.byCompany.reduce((s, c) => s + c.budget, 0)).toBe(b.total);
  });

  it("ログが無いうちは担当表の月数の比で分ける", () => {
    const i = input({
      assignments: [
        { companyId: MEBIUS, startMonth: 1, endMonth: 6 },
        { companyId: CANELE, startMonth: 1, endMonth: 3 },
      ],
    });
    const b = laborBudget({ basis: i.basis, ratioBudget: shokuseiBudget(i), logs: [], shokuseiId: PR })!;
    expect(b.byCompany.map((c) => [c.companyId, c.budget])).toEqual([
      [MEBIUS, 2_944 * MAN],
      [CANELE, 1_472 * MAN],
    ]);
  });

  it("給与の合計が未登録なら null（勝手に 0 や比率の予算にしない）", () => {
    const i = input({ basis: { kind: "labor", salaryByMonth: null, welfarePct: 15, laborSharePct: 50 } });
    expect(laborBudget({ basis: i.basis, ratioBudget: shokuseiBudget(i), logs: [], shokuseiId: PR })).toBeNull();
  });

  it("人件費の割合が 0 以下・100 超えなら投げる", () => {
    const i = input();
    for (const laborSharePct of [0, -1, 101]) {
      expect(() =>
        laborBudget({ basis: { ...i.basis, laborSharePct }, ratioBudget: shokuseiBudget(i), logs: [], shokuseiId: PR }),
      ).toThrow();
    }
  });
});

describe("computeShokuseiPl の予算の出し方", () => {
  it("labor の期は人件費から出した予算を PL・財布に使い、一般比率の予算も並べて出す（差 −384 万）", () => {
    const r = computeShokuseiPl(input());
    expect(r.basis.kind).toBe("labor");
    expect(r.actual.budget).toBe(4_416 * MAN);
    expect(r.wallet.budget).toBe(4_416 * MAN);
    expect(r.basis.ratio.total).toBe(4_800 * MAN);
    expect(r.basis.gapToRatio).toBe(-384 * MAN);
    expect(r.basis.missingSalary).toBe(false);
  });

  it("ratio の期は一般比率の予算を使い、給与があれば人件費から出した額も比べる数字として出す", () => {
    const r = computeShokuseiPl(input({ basis: { kind: "ratio", salaryByMonth: [320, 320, 320, 320, 320, 320].map((v) => v * MAN), welfarePct: 15, laborSharePct: 50 } }));
    expect(r.actual.budget).toBe(4_800 * MAN);
    expect(r.basis.labor!.total).toBe(4_416 * MAN);
  });

  it("labor の期で給与の合計が未登録なら予算 0・missingSalary（媒体費の預かり分はそのまま）", () => {
    const r = computeShokuseiPl(
      input({
        basis: { kind: "labor", salaryByMonth: null, welfarePct: 15, laborSharePct: 50 },
        ratios: [{ businessType: "cosme", ratioPct: 6, mediaPct: 1 }],
      }),
    );
    expect(r.basis.missingSalary).toBe(true);
    expect(r.actual.budget).toBe(0);
    expect(r.media.budget).toBe(800 * MAN);
  });

  it("labor の期の月別の予算は毎月の人件費の比で割り、毎月同じ給与なら均等。合計は期の予算と一致する", () => {
    const months = periodMonths("2026-10-01", "2027-03-31");
    const m = monthlyBudget(input(), months);
    expect(m).toEqual(Array(6).fill(736 * MAN));
    expect(m.reduce((s, v) => s + v, 0)).toBe(4_416 * MAN);
  });

  it("月ごとの人件費が違えば（入社・昇給の月から）その比で割る", () => {
    const months = periodMonths("2026-10-01", "2027-03-31");
    const salaryByMonth = [300, 300, 300, 400, 400, 400].map((v) => v * MAN);
    const i = input({ basis: { kind: "labor", salaryByMonth, welfarePct: 15, laborSharePct: 50 } });
    const r = computeShokuseiPl(i);
    // 給与 2,100 万 → 込み 2,415 万 → 予算 4,830 万
    expect(r.basis.labor!.byMonth.map((m) => m.laborWithWelfare)).toEqual([345, 345, 345, 460, 460, 460].map((v) => v * MAN));
    expect(r.actual.budget).toBe(4_830 * MAN);
    expect(monthlyBudget(i, months)).toEqual([690, 690, 690, 920, 920, 920].map((v) => v * MAN));
  });

  it("予算が人件費（法定福利費込み）を下回れば、その額を shortOfLabor に出す（数字は変えない）", () => {
    const low = computeShokuseiPl(
      input({ basis: { kind: "ratio", salaryByMonth: Array(6).fill(1_000 * MAN), welfarePct: 15, laborSharePct: 50 } }),
    );
    // 一般比率の予算 4,800 万 < 人件費（込み）6,900 万
    expect(low.actual.budget).toBe(4_800 * MAN);
    expect(low.basis.shortOfLabor).toBe(2_100 * MAN);
    expect(computeShokuseiPl(input()).basis.shortOfLabor).toBe(0);
    expect(computeShokuseiPl(input({ basis: { kind: "ratio", salaryByMonth: null, welfarePct: 15, laborSharePct: 50 } })).basis.shortOfLabor).toBeNull();
  });
});

describe("monthlyPayroll（職制の給与の月別をメンバーの報酬から出す）", () => {
  const months = periodMonths("2026-10-01", "2027-03-31");
  const member = (over: Partial<PayrollMemberIn>): PayrollMemberIn => ({
    id: 1,
    primaryShokuseiId: PR,
    hireDate: null,
    archivedOn: null,
    compensation: [],
    ...over,
  });

  it("主な職制の人だけを数え、兼務・代理の人（主な職制が別）は数えない。月末時点の報酬を使う", () => {
    const r = monthlyPayroll({
      shokuseiId: PR,
      months,
      members: [
        member({ id: 1, compensation: [{ effectiveOn: "2026-04-01", monthlySalary: 300_000 }, { effectiveOn: "2027-01-15", monthlySalary: 330_000 }] }),
        member({ id: 2, primaryShokuseiId: 99, compensation: [{ effectiveOn: "2026-04-01", monthlySalary: 500_000 }] }),
        member({ id: 3, hireDate: "2026-12-10", compensation: [{ effectiveOn: "2026-12-10", monthlySalary: 250_000 }] }),
      ],
    });
    expect(r!.map((m) => m.salary)).toEqual([300_000, 300_000, 550_000, 580_000, 580_000, 580_000]);
    expect(r!.map((m) => m.headcount)).toEqual([1, 1, 2, 2, 2, 2]);
  });

  it("アーカイブした月の次の月からは数えない。報酬の無い人（グレード I など）は 0", () => {
    const r = monthlyPayroll({
      shokuseiId: PR,
      months,
      members: [
        member({ id: 1, archivedOn: "2026-11-20", compensation: [{ effectiveOn: "2026-04-01", monthlySalary: 400_000 }] }),
        member({ id: 2 }),
      ],
    });
    expect(r!.map((m) => m.salary)).toEqual([400_000, 400_000, 0, 0, 0, 0]);
  });

  it("報酬の付いた人が 1 人もいなければ null（未登録。勝手に 0 にしない）", () => {
    expect(monthlyPayroll({ shokuseiId: PR, months, members: [member({})] })).toBeNull();
    expect(monthlyPayroll({ shokuseiId: PR, months, members: [] })).toBeNull();
  });
});
