/**
 * 会社 × 職制の比率で出す予算（lib/pl/company-ratio.ts と selectBudget）。
 * PR：給与 1,920 万 → 込み 2,208 万 → 今の人件費からの予算 4,416 万。ログの時間の比（メビウス 3 : グループ本体 1）で
 * メビウス 3,312 万（売上予算 8 億 → 比率 4.14%）・グループ本体 1,104 万（売上予算 0 → 固定額）。
 */
import { describe, expect, it } from "vitest";
import {
  companyRatioBudget,
  computeShokuseiPl,
  decideCompanyRatios,
  laborBudget,
  monthlyBudget,
  periodMonths,
  selectBudget,
  shokuseiBudget,
  summarizeCompanyRatios,
  type CompanyRatioSet,
  type LaborBudget,
  type ShokuseiPlInput,
  type WorkLogIn,
} from "@/lib/pl";
import { flatWage } from "./flat-wage";

const MAN = 10_000;
const PR = 2;
const MEBIUS = 10;
const GROUP = 12;

const log = (companyId: number | null, hours: number): WorkLogIn => ({ memberId: 1, shokuseiId: PR, companyId, weekStart: "2026-10-05", hours, overtimeHours: 0 });

function input(over: Partial<ShokuseiPlInput> = {}): ShokuseiPlInput {
  return {
    shokuseiId: PR,
    wageOf: flatWage,
    basis: { kind: "labor", salaryByMonth: [320, 320, 320, 320, 320, 320].map((v) => v * MAN), welfarePct: 15, laborSharePct: 50 },
    companies: [
      { id: MEBIUS, businessType: "cosme", salesBudget: 80_000 * MAN },
      { id: GROUP, businessType: "consult", salesBudget: 0 },
    ],
    ratios: [{ businessType: "cosme", ratioPct: 6, mediaPct: 1 }],
    assignments: [
      { companyId: MEBIUS, startMonth: 1, endMonth: 6 },
      { companyId: GROUP, startMonth: 1, endMonth: 6 },
    ],
    tasks: [],
    logs: [log(MEBIUS, 30), log(GROUP, 10)],
    expenses: [],
    today: "2026-10-01",
    asOfWeekStart: "2026-09-28",
    periodEnd: "2027-03-31",
    ...over,
  };
}

const salesOf = (i: ShokuseiPlInput) => new Map(i.companies.map((c) => [c.id, c.salesBudget]));
const laborOf = (i: ShokuseiPlInput): LaborBudget =>
  laborBudget({ basis: i.basis, ratioBudget: shokuseiBudget(i), logs: i.logs, shokuseiId: i.shokuseiId })!;

/** 今の人件費から比率を決めて保存した形にする。 */
function decided(i: ShokuseiPlInput): CompanyRatioSet {
  return { decidedAt: "2026-10-01T00:00:00.000Z", decidedBy: 1, rows: decideCompanyRatios({ labor: laborOf(i), salesBudgetByCompany: salesOf(i) }) };
}

describe("decideCompanyRatios（期初に今の人件費から比率を決める）", () => {
  it("売上予算のある会社は比率、売上予算 0 の会社は固定額（グループ本体の負担）", () => {
    const i = input();
    const labor = laborOf(i);
    expect(labor.total).toBe(4_416 * MAN);
    expect(labor.byCompany.map((c) => [c.companyId, c.budget])).toEqual([
      [MEBIUS, 3_312 * MAN],
      [GROUP, 1_104 * MAN],
    ]);
    expect(decideCompanyRatios({ labor, salesBudgetByCompany: salesOf(i) })).toEqual([
      { companyId: MEBIUS, ratioPct: 4.14, fixedAmount: null },
      { companyId: GROUP, ratioPct: null, fixedAmount: 1_104 * MAN },
    ]);
  });

  it("brief の例：メビウス 8 億・PR の分 1,200 万 → 1.5%", () => {
    const labor: LaborBudget = { total: 1_200 * MAN, mediaTotal: 0, byCompany: [{ companyId: MEBIUS, months: 6, budget: 1_200 * MAN, mediaBudget: 0 }], baseSalary: 0, welfare: 0, laborWithWelfare: 0, byMonth: [] };
    expect(decideCompanyRatios({ labor, salesBudgetByCompany: new Map([[MEBIUS, 80_000 * MAN]]) })).toEqual([{ companyId: MEBIUS, ratioPct: 1.5, fixedAmount: null }]);
  });

  it("売上予算が見つからない会社は 0 とみなして固定額にする", () => {
    const i = input();
    const rows = decideCompanyRatios({ labor: laborOf(i), salesBudgetByCompany: new Map([[MEBIUS, 80_000 * MAN]]) });
    expect(rows.find((r) => r.companyId === GROUP)).toEqual({ companyId: GROUP, ratioPct: null, fixedAmount: 1_104 * MAN });
  });

  it("比率は小数 8 桁で丸める", () => {
    const labor: LaborBudget = { total: 1_000_000, mediaTotal: 0, byCompany: [{ companyId: MEBIUS, months: 6, budget: 1_000_000, mediaBudget: 0 }], baseSalary: 0, welfare: 0, laborWithWelfare: 0, byMonth: [] };
    const [r] = decideCompanyRatios({ labor, salesBudgetByCompany: new Map([[MEBIUS, 300_000_007]]) });
    expect(r.ratioPct).toBe(0.33333333); // 0.333333326…
  });

  it("fails closed on invalid sales budgets and on a labor budget not split by company", () => {
    const i = input();
    expect(() => decideCompanyRatios({ labor: laborOf(i), salesBudgetByCompany: new Map([[MEBIUS, -1]]) })).toThrow();
    expect(() => decideCompanyRatios({ labor: laborOf(i), salesBudgetByCompany: new Map([[MEBIUS, Number.NaN]]) })).toThrow();
    // 比率が numeric(12,8) に入らない（売上予算に比べて額が大きすぎる）
    expect(() => decideCompanyRatios({ labor: laborOf(i), salesBudgetByCompany: new Map([[MEBIUS, 1_000]]) })).toThrow(/ratioPct/);
    const unsplit = { ...laborOf(i), byCompany: [] };
    expect(() => decideCompanyRatios({ labor: unsplit, salesBudgetByCompany: salesOf(i) })).toThrow(/not split/);
  });

  it("決めた直後の合計は laborBudget.total と会社数 × 1 円以内で一致する（端数の出やすい額）", () => {
    let seed = 7;
    const rand = () => ((seed = (seed * 1_103_515_245 + 12_345) % 2 ** 31) / 2 ** 31);
    for (let n = 0; n < 200; n++) {
      const companies = Array.from({ length: 1 + Math.floor(rand() * 30) }, (_, k) => ({
        id: 100 + k,
        sales: rand() < 0.2 ? 0 : 1_000_000 + Math.floor(rand() * 1_999_000_000),
        budget: Math.floor(rand() * 50_000_000),
      }));
      const labor: LaborBudget = {
        total: companies.reduce((s, c) => s + c.budget, 0),
        mediaTotal: 0,
        byCompany: companies.map((c) => ({ companyId: c.id, months: 6, budget: c.budget, mediaBudget: 0 })),
        baseSalary: 0,
        welfare: 0,
        laborWithWelfare: 0,
        byMonth: [],
      };
      const sales = new Map(companies.map((c) => [c.id, c.sales]));
      const ratios = decideCompanyRatios({ labor, salesBudgetByCompany: sales });
      const b = companyRatioBudget({ ratios, salesBudgetByCompany: sales, ratioBudget: { total: 0, mediaTotal: 0, byCompany: [] } });
      expect(Math.abs(b.total - labor.total)).toBeLessThanOrEqual(companies.length);
    }
  });
});

describe("companyRatioBudget（予算 = 売上予算 × 比率 ＋ 固定額）", () => {
  it("会社ごとの額と媒体費（ratioBudget のまま）", () => {
    const i = input();
    const b = companyRatioBudget({ ratios: decided(i).rows, salesBudgetByCompany: salesOf(i), ratioBudget: shokuseiBudget(i) });
    expect(b.total).toBe(4_416 * MAN);
    expect(b.mediaTotal).toBe(800 * MAN); // 8 億 × 1%
    expect(b.byCompany).toEqual([
      { companyId: MEBIUS, months: 6, budget: 3_312 * MAN, mediaBudget: 800 * MAN },
      { companyId: GROUP, months: 6, budget: 1_104 * MAN, mediaBudget: 0 },
    ]);
    expect(b.lines.map((l) => [l.companyId, l.salesBudget, l.amount])).toEqual([
      [MEBIUS, 80_000 * MAN, 3_312 * MAN],
      [GROUP, 0, 1_104 * MAN],
    ]);
  });

  it("fails closed on rows with both / neither value, negative or NaN values, duplicates and unknown companies", () => {
    const sales = new Map([[MEBIUS, 100]]);
    const empty = { total: 0, mediaTotal: 0, byCompany: [] };
    const bad = [
      [{ companyId: MEBIUS, ratioPct: 1, fixedAmount: 1 }],
      [{ companyId: MEBIUS, ratioPct: null, fixedAmount: null }],
      [{ companyId: MEBIUS, ratioPct: -1, fixedAmount: null }],
      [{ companyId: MEBIUS, ratioPct: Number.NaN, fixedAmount: null }],
      [{ companyId: MEBIUS, ratioPct: null, fixedAmount: -5 }],
      [{ companyId: MEBIUS, ratioPct: null, fixedAmount: 1.5 }],
      [
        { companyId: MEBIUS, ratioPct: 1, fixedAmount: null },
        { companyId: MEBIUS, ratioPct: 2, fixedAmount: null },
      ],
      [{ companyId: 999, ratioPct: 1, fixedAmount: null }],
    ];
    for (const ratios of bad) expect(() => companyRatioBudget({ ratios, salesBudgetByCompany: sales, ratioBudget: empty })).toThrow();
  });
});

describe("selectBudget（labor の期の予算の選び方）", () => {
  it("比率が決まっていれば 会社の売上予算 × 比率 ＋ 固定額 を予算にする（決めた直後は今の人件費からの額と同じ）", () => {
    const i = input();
    const { budget, basis } = selectBudget({ ...i, companyRatios: decided(i) });
    expect(budget.total).toBe(4_416 * MAN);
    expect(basis.companyRatio).toMatchObject({ decided: true, decidedAt: "2026-10-01T00:00:00.000Z", decidedBy: 1, total: 4_416 * MAN });
    expect(basis.labor!.total).toBe(4_416 * MAN); // 比べる数字として残る
    expect(basis.shortOfLabor).toBe(0);
    expect(basis.missingSalary).toBe(false);
  });

  it("比率が未確定なら今の人件費からの予算（laborBudget.total）をそのまま使い、decided = false を立てる", () => {
    const i = input();
    const { budget, basis } = selectBudget(i);
    expect(budget).toEqual(laborOf(i));
    expect(budget.total).toBe(4_416 * MAN);
    expect(basis.companyRatio).toEqual({ decided: false });
    expect(selectBudget({ ...i, companyRatios: null }).basis.companyRatio).toEqual({ decided: false });
  });

  it("売上予算 0 の会社の分は固定額のまま足す（売上予算が変わっても変わらない）", () => {
    const i = input();
    const saved = decided(i);
    const r = selectBudget({ ...i, companyRatios: saved });
    expect(r.budget.byCompany.find((c) => c.companyId === GROUP)!.budget).toBe(1_104 * MAN);
    const companies = i.companies.map((c) => (c.id === MEBIUS ? { ...c, salesBudget: 100_000 * MAN } : c));
    expect(selectBudget({ ...i, companies, companyRatios: saved }).budget.byCompany.find((c) => c.companyId === GROUP)!.budget).toBe(1_104 * MAN);
  });

  it("会社の売上予算が後で変わると、その会社の分だけ比例して変わる（8 億 → 10 億で 3,312 万 → 4,140 万）", () => {
    const i = input();
    const saved = decided(i);
    const companies = i.companies.map((c) => (c.id === MEBIUS ? { ...c, salesBudget: 100_000 * MAN } : c));
    const r = selectBudget({ ...i, companies, companyRatios: saved });
    expect(r.budget.byCompany.find((c) => c.companyId === MEBIUS)!.budget).toBe(4_140 * MAN);
    expect(r.budget.total).toBe((4_140 + 1_104) * MAN);
    // 戻せば元の額
    expect(selectBudget({ ...i, companyRatios: saved }).budget.total).toBe(4_416 * MAN);
  });

  it("does not increase the budget when headcount grows after ratios are decided（人を増やしても予算は増えない）", () => {
    const i = input();
    const saved = decided(i);
    const hired = { ...i.basis, salaryByMonth: [320, 320, 320, 1_000, 1_000, 1_000].map((v) => v * MAN) };
    const r = selectBudget({ ...i, basis: hired, companyRatios: saved });
    expect(r.budget.total).toBe(4_416 * MAN);
    expect(r.basis.labor!.total).toBeGreaterThan(4_416 * MAN); // 今の人件費からの比べる数字は増える
    expect(r.basis.shortOfLabor).toBe(138 * MAN); // 人件費（込み）4,554 万が予算を上回れば警告
  });

  it("does not use saved ratios in a ratio-basis period（一般比率の期は比率を無視し、予算は 1 円も変わらない）", () => {
    const i = input({ basis: { kind: "ratio", salaryByMonth: [320, 320, 320, 320, 320, 320].map((v) => v * MAN), welfarePct: 15, laborSharePct: 50 } });
    const without = selectBudget(i);
    const withSaved = selectBudget({ ...i, companyRatios: decided(input()) });
    expect(withSaved.budget).toEqual(without.budget);
    expect(withSaved.budget.total).toBe(4_000 * MAN); // 8 億 ×（6% − 媒体費 1%）
    expect(withSaved.basis.companyRatio).toBeNull();
  });

  it("比率が決まっていれば、報酬が未登録でも missingSalary にしない（予算は比率から出る）", () => {
    const i = input();
    const saved = decided(i);
    const r = selectBudget({ ...i, basis: { ...i.basis, salaryByMonth: null }, companyRatios: saved });
    expect(r.budget.total).toBe(4_416 * MAN);
    expect(r.basis.missingSalary).toBe(false);
    expect(r.basis.labor).toBeNull();
  });

  it("PL・月別も比率の予算を使う（月別の合計は期の予算と一致）", () => {
    const i = input();
    const companies = i.companies.map((c) => (c.id === MEBIUS ? { ...c, salesBudget: 100_000 * MAN } : c));
    const j = { ...i, companies, companyRatios: decided(i) };
    const r = computeShokuseiPl(j);
    expect(r.actual.budget).toBe(5_244 * MAN);
    expect(monthlyBudget(j, periodMonths("2026-10-01", "2027-03-31")).reduce((s, v) => s + v, 0)).toBe(5_244 * MAN);
  });
});

describe("summarizeCompanyRatios（管理画面の表）", () => {
  it("会社ごとの比率の合計 % ・固定額の合計、職制ごとの予算", () => {
    const sales = new Map([
      [MEBIUS, 80_000 * MAN],
      [GROUP, 0],
    ]);
    const s = summarizeCompanyRatios({
      cells: [
        { shokuseiId: 1, companyId: MEBIUS, ratioPct: 1.5, fixedAmount: null },
        { shokuseiId: 2, companyId: MEBIUS, ratioPct: 4.14, fixedAmount: null },
        { shokuseiId: 2, companyId: GROUP, ratioPct: null, fixedAmount: 1_104 * MAN },
      ],
      salesBudgetByCompany: sales,
    });
    expect(s.byCompany).toEqual([
      { companyId: MEBIUS, salesBudget: 80_000 * MAN, ratioPctTotal: 5.64, fixedTotal: 0, amountTotal: (1_200 + 3_312) * MAN },
      { companyId: GROUP, salesBudget: 0, ratioPctTotal: 0, fixedTotal: 1_104 * MAN, amountTotal: 1_104 * MAN },
    ]);
    expect(s.byShokusei).toEqual([
      { shokuseiId: 1, total: 1_200 * MAN },
      { shokuseiId: 2, total: 4_416 * MAN },
    ]);
    expect(s.total).toBe((1_200 + 4_416) * MAN);
  });
});
