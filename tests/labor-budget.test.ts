/**
 * 今の人件費から出す予算（design.md §4-8 の仮説。数字は仮）。
 * PR：給与 1,920 万 → 法定福利費 15% = 288 万 → 人件費（込み）2,208 万 → 予算 ÷ 50% = 4,416 万。
 */
import { describe, expect, it } from "vitest";
import { computeShokuseiPl, laborBudget, monthlyBudget, periodMonths, shokuseiBudget, type ShokuseiPlInput, type WorkLogIn } from "@/lib/pl";

const MAN = 10_000;
const PR = 2;
const MEBIUS = 10;
const CANELE = 11;

const log = (companyId: number | null, hours: number, weekStart = "2026-10-05"): WorkLogIn => ({ memberId: 1, shokuseiId: PR, companyId, weekStart, hours });

function input(over: Partial<ShokuseiPlInput> = {}): ShokuseiPlInput {
  return {
    shokuseiId: PR,
    hourlyRate: 5000,
    basis: { kind: "labor", baseSalary: 1_920 * MAN, welfarePct: 15, laborSharePct: 50 },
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
    const i = input({ basis: { kind: "labor", baseSalary: null, welfarePct: 15, laborSharePct: 50 } });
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
    const r = computeShokuseiPl(input({ basis: { kind: "ratio", baseSalary: 1_920 * MAN, welfarePct: 15, laborSharePct: 50 } }));
    expect(r.actual.budget).toBe(4_800 * MAN);
    expect(r.basis.labor!.total).toBe(4_416 * MAN);
  });

  it("labor の期で給与の合計が未登録なら予算 0・missingSalary（媒体費の預かり分はそのまま）", () => {
    const r = computeShokuseiPl(
      input({
        basis: { kind: "labor", baseSalary: null, welfarePct: 15, laborSharePct: 50 },
        ratios: [{ businessType: "cosme", ratioPct: 6, mediaPct: 1 }],
      }),
    );
    expect(r.basis.missingSalary).toBe(true);
    expect(r.actual.budget).toBe(0);
    expect(r.media.budget).toBe(800 * MAN);
  });

  it("labor の期の月別の予算は 6 か月に均等に割り、合計は期の予算と一致する", () => {
    const months = periodMonths("2026-10-01", "2027-03-31");
    const m = monthlyBudget(input(), months);
    expect(m).toEqual(Array(6).fill(736 * MAN));
    expect(m.reduce((s, v) => s + v, 0)).toBe(4_416 * MAN);
  });
});
