/**
 * 代行売上（lib/pl/agency.ts と、それを入れた職制 PL・目標・見え方・テンプレートの入力）。docs/spec.md §4。
 * - 会社の売上 × 率（sales_pct）：その月の売上の実績 × 月末の率。実績が無い月は 0 円で、終わった月なら未入力
 * - 給与の負担（salary_share）：メンバーごとに月末の月収 × 率。今月まで
 * - 目標：売上予算 ÷ 6 × 率／期の初日の月収 × 率
 * - 収入 = 予算 + 社内売上 + 代行売上。財布（予算）には入れない。代行の無い職制の数字は変わらない
 * - 給与の負担の円は cost.viewTotal がある人だけ。会社の売上の実績は管理タブ（管理者・職制長）の外に出さない
 */
import { describe, expect, it } from "vitest";
import {
  agencyActualTotal,
  agencyMonthActive,
  agencyMonthly,
  agencyPlanTotal,
  agencyRateOn,
  computeAgency,
  computeAgencyContract,
  computeShokuseiPl,
  monthlyActual,
  monthlyPlanLines,
  noAgency,
  parsePlanSnapshot,
  periodMonths,
  planResult,
  planSnapshotFrom,
  sumPl,
  sumPlanPl,
  type AgencyContractIn,
  type AgencySources,
  type ShokuseiPlInput,
} from "@/lib/pl";
import { can, type Actor } from "@/lib/authz";
import { agencyContractAmountVisible, plKeyVisible, summaryView } from "@/app/pl/_lib/visibility";
import { plRows, type PlRow } from "@/app/pl/_lib/rows";
import { parseMonthlyItem, visibleMonthlyItems } from "@/app/pl/_components/MonthlyPl";
import { parseAgencyTemplate } from "@/app/p/_lib/agency-input";
import { ValidationError } from "@/lib/validate";
import { flatWage } from "./flat-wage";

const MAN = 10_000;
const KEIRI = 5;
const MEBIUS = 10;
const ILLUMS = 12;
const A = 101;
const B = 102;
const months = periodMonths("2026-10-01", "2027-03-31");

const sales: Record<string, number> = { "2026-10": 3000 * MAN, "2026-11": 2000 * MAN, /* 12 月は未入力 */ "2027-01": 1000 * MAN };
const salaries: Record<number, { from: string; amount: number }[]> = {
  [A]: [
    { from: "2026-01-01", amount: 30 * MAN },
    { from: "2026-12-01", amount: 40 * MAN },
  ],
  [B]: [{ from: "2026-01-01", amount: 25 * MAN }],
};
const sources: AgencySources = {
  salesActual: (companyId, month) => (companyId === MEBIUS && Object.hasOwn(sales, month) ? sales[month] : null),
  salesBudget: (companyId) => (companyId === MEBIUS ? 12_000 * MAN : 0),
  salaryOn: (memberId, date) => {
    const rows = (salaries[memberId] ?? []).filter((r) => r.from <= date);
    return rows.length === 0 ? null : rows[rows.length - 1].amount;
  },
};

const salesPct: AgencyContractIn = {
  projectId: 1,
  companyId: MEBIUS,
  basis: "sales_pct",
  startDate: null,
  endDate: null,
  rates: [
    { memberId: null, effectiveOn: "2026-10-01", ratePct: 1 },
    { memberId: null, effectiveOn: "2026-11-15", ratePct: 2 }, // 期の途中で率を変えた（11 月末に効く）
  ],
};
const salaryShare: AgencyContractIn = {
  projectId: 2,
  companyId: ILLUMS,
  basis: "salary_share",
  startDate: "2026-11-10",
  endDate: null,
  rates: [
    { memberId: A, effectiveOn: "2026-10-01", ratePct: 50 },
    { memberId: B, effectiveOn: "2026-10-01", ratePct: 20 },
    { memberId: B, effectiveOn: "2027-01-01", ratePct: 0 }, // 1 月からやめた
  ],
};
const TODAY = "2026-12-21";
const ctx = { months, periodStart: "2026-10-01", today: TODAY, sources };

describe("率と期間", () => {
  it("その日に効いている率は、適用日がその日以前で最も新しい行（相手ごと）", () => {
    expect(agencyRateOn(salesPct.rates, null, "2026-09-30")).toBeNull();
    expect(agencyRateOn(salesPct.rates, null, "2026-10-31")).toBe(1);
    expect(agencyRateOn(salesPct.rates, null, "2026-11-30")).toBe(2);
    expect(agencyRateOn(salaryShare.rates, B, "2027-01-31")).toBe(0);
    expect(agencyRateOn(salaryShare.rates, A, "2027-01-31")).toBe(50);
    expect(agencyRateOn(salaryShare.rates, 999, "2027-01-31")).toBeNull();
  });
  it("期間にかかる月だけ数える（開始日が月の途中ならその月から）", () => {
    expect(agencyMonthActive(salaryShare, "2026-10")).toBe(false);
    expect(agencyMonthActive(salaryShare, "2026-11")).toBe(true);
    expect(agencyMonthActive({ startDate: null, endDate: "2026-12-01" }, "2027-01")).toBe(false);
    expect(agencyMonthActive({ startDate: null, endDate: "2026-12-01" }, "2026-12")).toBe(true);
  });
});

describe("会社の売上 × 率（sales_pct）", () => {
  const r = computeAgencyContract(salesPct, ctx);
  it("実績 = その月の売上の実績 × 月末の率。期の途中で率を変えた月から新しい率", () => {
    expect(r.actualByMonth).toEqual([30 * MAN, 40 * MAN, 0, 20 * MAN, 0, 0]);
  });
  it("実績が入っていない月は 0 円。終わった月（今月より前）だけ未入力として返す", () => {
    const later = computeAgencyContract(salesPct, { ...ctx, today: "2027-01-05" });
    expect(r.missingActualMonths).toEqual([]); // 12 月は今月なのでまだ未入力にしない
    expect(later.missingActualMonths).toEqual(["2026-12"]);
    expect(later.actualByMonth[2]).toBe(0);
  });
  it("目標 = 売上予算を 6 か月に割った額 × その月の率", () => {
    expect(r.planByMonth).toEqual([20 * MAN, 40 * MAN, 40 * MAN, 40 * MAN, 40 * MAN, 40 * MAN]);
  });
  it("メンバーごとの率の行があれば投げる（fail-closed）", () => {
    expect(() => computeAgencyContract({ ...salesPct, rates: [{ memberId: A, effectiveOn: "2026-10-01", ratePct: 1 }] }, ctx)).toThrow();
  });
});

describe("給与の負担（salary_share）", () => {
  const r = computeAgencyContract(salaryShare, ctx);
  it("実績 = メンバーごとの月末の月収 × 負担の率の合計。期間の前の月と、来月以降は数えない", () => {
    // 11 月：A 30 万 × 50% + B 25 万 × 20% = 20 万。12 月：A の月収が 40 万に上がった → 20 + 5 = 25 万
    expect(r.actualByMonth).toEqual([0, 20 * MAN, 25 * MAN, 0, 0, 0]);
    expect(r.memberIds).toEqual([A, B]);
  });
  it("目標 = 期の初日の月収 × その月の率（B は 1 月から 0%）", () => {
    expect(r.planByMonth).toEqual([0, 20 * MAN, 20 * MAN, 15 * MAN, 15 * MAN, 15 * MAN]);
  });
  it("月収が出ない人（報酬なし・経費で持つ人）は 0 円で、月収なしとして返す", () => {
    const c = { ...salaryShare, rates: [...salaryShare.rates, { memberId: 999, effectiveOn: "2026-10-01", ratePct: 10 }] };
    const x = computeAgencyContract(c, ctx);
    expect(x.actualByMonth).toEqual(r.actualByMonth);
    expect(x.missingSalary).toEqual([
      { memberId: 999, month: "2026-11" },
      { memberId: 999, month: "2026-12" },
    ]);
  });
  it("メンバーの無い率の行があれば投げる（fail-closed）", () => {
    expect(() => computeAgencyContract({ ...salaryShare, rates: [{ memberId: null, effectiveOn: "2026-10-01", ratePct: 1 }] }, ctx)).toThrow();
  });
});

describe("職制の代行（computeAgency）", () => {
  const a = computeAgency({ ...ctx, contracts: [salesPct, salaryShare] });
  it("月ごとに数え方別の合計。合計の関数と一致する", () => {
    expect(a.actualByMonth[1]).toEqual({ salesPct: 40 * MAN, salaryShare: 20 * MAN });
    expect(agencyActualTotal(a)).toBe(90 * MAN + 45 * MAN);
    expect(agencyPlanTotal(a)).toBe(220 * MAN + 85 * MAN);
    expect(agencyMonthly(a, "actual").reduce((s, v) => s + v, 0)).toBe(agencyActualTotal(a));
    expect(a.planHasSalaryShare).toBe(true);
  });
  it("給与の負担が無ければ planHasSalaryShare = false", () => {
    expect(computeAgency({ ...ctx, contracts: [salesPct] }).planHasSalaryShare).toBe(false);
    expect(noAgency(months).planHasSalaryShare).toBe(false);
  });
});

/** 経理職制の PL の入力（代行の有無だけ変える）。 */
const baseInput = (over: Partial<ShokuseiPlInput> = {}): ShokuseiPlInput => ({
  shokuseiId: KEIRI,
  wageOf: flatWage,
  basis: { kind: "ratio", salaryByMonth: null, welfarePct: 15, laborSharePct: 50 },
  companies: [{ id: MEBIUS, businessType: "cosme", salesBudget: 12_000 * MAN }],
  ratios: [{ businessType: "cosme", ratioPct: 2, mediaPct: 0 }],
  assignments: [{ companyId: MEBIUS, startMonth: 1, endMonth: 6 }],
  tasks: [],
  logs: [{ memberId: A, shokuseiId: KEIRI, companyId: MEBIUS, weekStart: "2026-10-05", hours: 40, overtimeHours: 0 }],
  expenses: [],
  today: TODAY,
  asOfWeekStart: "2026-12-21",
  periodEnd: "2027-03-31",
  ...over,
});

describe("職制 PL に入れる", () => {
  const agency = computeAgency({ ...ctx, contracts: [salesPct, salaryShare] });
  const without = computeShokuseiPl(baseInput());
  const withAgency = computeShokuseiPl(baseInput({ agency }));

  it("収入 = 予算 + 社内売上 + 代行売上。利益は代行売上の分だけ増える。財布（予算）は変わらない", () => {
    expect(withAgency.actual.agencySales).toBe(135 * MAN);
    expect(withAgency.actual.income).toBe(withAgency.actual.budget + withAgency.actual.internalSales + 135 * MAN);
    expect(withAgency.actual.profit - without.actual.profit).toBe(135 * MAN);
    expect(withAgency.wallet).toEqual(without.wallet);
  });
  it("代行の無い職制は、代行売上 0・ほかの数字は代行を渡さないときと同じ", () => {
    expect(without.actual.agencySales).toBe(0);
    expect(without.agency).toBeNull();
    expect(computeShokuseiPl(baseInput({ agency: noAgency(months) }))).toEqual(without);
  });
  it("会社別の内訳：代行売上は相手の会社に入り、合計は職制の代行売上と一致する", () => {
    const by = new Map(withAgency.byCompany.map((c) => [c.companyId, c.agencySales]));
    expect(by.get(MEBIUS)).toBe(90 * MAN);
    expect(by.get(ILLUMS)).toBe(45 * MAN);
    expect(withAgency.byCompany.reduce((s, c) => s + c.agencySales, 0)).toBe(withAgency.actual.agencySales);
  });
  it("月別：代行売上の月の合計は実績の行と一致する", () => {
    const m = monthlyActual(baseInput({ agency }), withAgency, months);
    expect(m.map((x) => x.agencySales)).toEqual(agencyMonthly(agency, "actual"));
    expect(sumPl(m).agencySales).toBe(withAgency.actual.agencySales);
    expect(sumPl(m).income).toBe(withAgency.actual.income);
  });
  it("目標：代行売上の目標は月ごとの目標の合計。version 4 で保存し、読み直しても同じ", () => {
    const lines = monthlyPlanLines(baseInput({ agency }), withAgency, months);
    expect(lines.map((l) => l.agencySales)).toEqual(agencyMonthly(agency, "plan"));
    const s = planSnapshotFrom(withAgency, lines.map((l, i) => ({ month: months[i], lines: l })));
    expect(s.version).toBe(4);
    expect(s.agencySalaryShare).toBe(true);
    expect(s.lines.agencySales).toBe(agencyPlanTotal(agency));
    expect(parsePlanSnapshot(JSON.parse(JSON.stringify(s)))).toEqual(s);
    expect(planResult(s).income).toBe(s.lines.budget + s.lines.internalSales + agencyPlanTotal(agency));
  });
});

describe("代行売上の行ができる前に確定した目標（version 3 まで）", () => {
  const result = computeShokuseiPl(baseInput());
  const v4 = planSnapshotFrom(result, monthlyPlanLines(baseInput(), result, months).map((l, i) => ({ month: months[i], lines: l })));
  const strip = <T extends { agencySales: number | null }>({ agencySales, ...rest }: T) => {
    void agencySales;
    return rest;
  };
  const v3 = {
    version: 3,
    lines: strip(v4.lines),
    byCompany: v4.byCompany.map((c) => ({ companyId: c.companyId, lines: strip(c.lines) })),
    byMonth: v4.byMonth!.map((m) => ({ month: m.month, lines: strip(m.lines) })),
  };

  it("読める。代行売上は null（目標を作らない）、給与の負担なし、利益は同じ", () => {
    const s = parsePlanSnapshot(JSON.parse(JSON.stringify(v3)))!;
    expect(s).not.toBeNull();
    expect(s.version).toBe(3);
    expect(s.agencySalaryShare).toBe(false);
    expect(s.lines.agencySales).toBeNull();
    expect(s.byMonth!.every((m) => m.lines.agencySales === null)).toBe(true);
    expect(planResult(s).profit).toBe(planResult(v4).profit);
  });
  it("version 4 で代行売上か agencySalaryShare が無いものは壊れているとみなす", () => {
    expect(parsePlanSnapshot({ ...JSON.parse(JSON.stringify(v3)), version: 4, agencySalaryShare: false })).toBeNull();
    const noFlag = JSON.parse(JSON.stringify(v4));
    delete noFlag.agencySalaryShare;
    expect(parsePlanSnapshot(noFlag)).toBeNull();
  });
  it("PL の表：代行売上の目標は「—」（none）で差を出さない。通期計はどちらかが古ければ null", () => {
    const s = parsePlanSnapshot(JSON.parse(JSON.stringify(v3)))!;
    const rows = plRows(result.actual, s, null, result.basis, { show: true, hours: "40h", missingWage: false, agencyLaborDerived: false }).filter(
      (r): r is Extract<PlRow, { key: string }> => r.kind !== "section",
    );
    const ag = rows.find((r) => r.key === "agencySales")!;
    expect(ag.plan).toBe("none");
    expect(ag.diff).toBeNull();
    expect(sumPlanPl([s.lines, v4.lines]).agencySales).toBeNull();
    expect(sumPlanPl([v4.lines, v4.lines]).agencySales).toBe(0);
  });
});

describe("見え方", () => {
  const agency = computeAgency({ ...ctx, contracts: [salesPct, salaryShare] });
  const result = computeShokuseiPl(baseInput({ agency }));
  const hiddenView = { showLabor: false, agencyLaborDerived: true };
  const rowsFor = (show: boolean, agencyLaborDerived: boolean) =>
    plRows(result.actual, null, null, result.basis, { show, hours: "40h", missingWage: false, agencyLaborDerived }, null, {
      hasContracts: true,
      missingMonths: [],
    }).filter((r): r is Extract<PlRow, { key: string }> => r.kind !== "section");

  it("does not show salary_share yen to a member without cost.viewTotal", () => {
    expect(plKeyVisible("agencySales", hiddenView)).toBe(false);
    expect(plKeyVisible("income", hiddenView)).toBe(false); // 収入の計 − 予算 − 社内売上 で出てしまう
    expect(agencyContractAmountVisible("salary_share", false)).toBe(false);
    const rows = rowsFor(false, true);
    expect(rows.find((r) => r.key === "agencySales")!.actual).toBe("hidden");
    expect(rows.find((r) => r.key === "income")!.actual).toBe("hidden");
    expect(rows.find((r) => r.key === "agencySales")!.note).toContain("職制長・上長");
    const numbers = rows.flatMap((r) => [r.plan, r.actual, r.diff]).filter((v): v is number => typeof v === "number");
    for (const v of [result.actual.agencySales, result.actual.income, 45 * MAN]) expect(numbers).not.toContain(v);
    expect(visibleMonthlyItems(hiddenView).map((i) => i.key)).toEqual(["budget", "internalSales"]);
    expect(parseMonthlyItem("agencySales", hiddenView)).toBe("budget");
    const s = summaryView(
      { budget: 1, idealBudget: 1, gapToRatio: null, shortOfLabor: null, internalSales: 0, agencySales: result.actual.agencySales, laborCost: 1, laborHours: 1, profit: 1, remaining: 1, planDiff: null },
      hiddenView,
    );
    expect(s.agencySales).toBeNull();
  });
  it("給与の負担が入るかどうか分からない（true 以外）ときも伏せる（fail-closed）", () => {
    expect(plKeyVisible("agencySales", { showLabor: false, agencyLaborDerived: undefined as unknown as boolean })).toBe(false);
  });
  it("会社の売上 × 率だけの職制は、代行売上と収入の計を全員に出す", () => {
    const view = { showLabor: false, agencyLaborDerived: false };
    expect(plKeyVisible("agencySales", view)).toBe(true);
    expect(plKeyVisible("income", view)).toBe(true);
    expect(agencyContractAmountVisible("sales_pct", false)).toBe(true);
    expect(rowsFor(false, false).find((r) => r.key === "agencySales")!.actual).toBe(result.actual.agencySales);
  });
  it("cost.viewTotal があれば給与の負担も出す。知らない数え方は出さない", () => {
    expect(rowsFor(true, true).find((r) => r.key === "agencySales")!.actual).toBe(result.actual.agencySales);
    expect(agencyContractAmountVisible("salary_share", true)).toBe(true);
    expect(agencyContractAmountVisible("unknown", false)).toBe(false);
  });
  it("代行の無い職制の注記", () => {
    const rows = plRows(result.actual, null, null, result.basis, { show: false, hours: "40h", missingWage: false, agencyLaborDerived: false }, null, {
      hasContracts: false,
      missingMonths: [],
    }).filter((r): r is Extract<PlRow, { key: string }> => r.kind !== "section");
    expect(rows.find((r) => r.key === "agencySales")!.note).toContain("代行のプロジェクトは無い");
  });
  it("売上の実績が未入力の月は注記に出す", () => {
    const rows = plRows(result.actual, null, null, result.basis, { show: true, hours: "40h", missingWage: false, agencyLaborDerived: true }, null, {
      hasContracts: true,
      missingMonths: ["12月"],
    }).filter((r): r is Extract<PlRow, { key: string }> => r.kind !== "section");
    expect(rows.find((r) => r.key === "agencySales")!.note).toContain("12月");
  });
});

describe("権限", () => {
  const PR = 2;
  const actor = (role: Actor["role"], over: Partial<Actor> = {}): Actor => ({
    id: 10,
    name: "x",
    role,
    baseRole: role === "admin" ? "chief" : role,
    isAdmin: role === "admin",
    primaryShokuseiId: PR,
    shokuseiIds: new Set([PR]),
    subordinateIds: new Set(),
    ...over,
  });

  it("does not show company sales actuals to a lead", () => {
    // 会社の売上の実績は 管理 → 会社と売上予算 だけに出す。管理画面は master.view（管理者・職制長）、保存は master.edit（管理者）
    expect(can(actor("lead"), "master.view", null)).toBe(false);
    expect(can(actor("member"), "master.view", null)).toBe(false);
    expect(can(actor("chief"), "master.view", null)).toBe(true);
    expect(can(actor("chief"), "master.edit", null)).toBe(false);
    expect(can(actor("admin"), "master.edit", null)).toBe(true);
  });
  it("代行の作成・率の編集は管理者と、その職制の職制長だけ", () => {
    expect(can(actor("admin", { primaryShokuseiId: null, shokuseiIds: new Set() }), "agency.manage", { shokuseiId: PR })).toBe(true);
    expect(can(actor("chief"), "agency.manage", { shokuseiId: PR })).toBe(true);
    expect(can(actor("chief"), "agency.manage", { shokuseiId: 99 })).toBe(false);
    expect(can(actor("lead"), "agency.manage", { shokuseiId: PR })).toBe(false);
    expect(can(actor("member"), "agency.manage", { shokuseiId: PR })).toBe(false);
  });
});

describe("テンプレートの入力（parseAgencyTemplate）", () => {
  const fd = (o: Record<string, string>) => {
    const f = new FormData();
    for (const [k, v] of Object.entries(o)) f.set(k, v);
    return f;
  };
  it("テンプレートなしは null", () => {
    expect(parseAgencyTemplate(fd({}))).toBeNull();
    expect(parseAgencyTemplate(fd({ template: "" }))).toBeNull();
  });
  it("会社の売上 × 率", () => {
    expect(parseAgencyTemplate(fd({ template: "agency", agencyBasis: "sales_pct", agencyEffectiveOn: "2026-10-01", agencyRatePct: "1.5" }))).toEqual({
      basis: "sales_pct",
      effectiveOn: "2026-10-01",
      startDate: null,
      endDate: null,
      rates: [{ memberId: null, ratePct: "1.5" }],
    });
  });
  it("給与の負担：空の人は入れない。1 人もいなければエラー", () => {
    const t = parseAgencyTemplate(
      fd({ template: "agency", agencyBasis: "salary_share", agencyEffectiveOn: "2026-10-01", [`agencyShare_${A}`]: "50", [`agencyShare_${B}`]: "" }),
    )!;
    expect(t.rates).toEqual([{ memberId: A, ratePct: "50" }]);
    expect(() => parseAgencyTemplate(fd({ template: "agency", agencyBasis: "salary_share", agencyEffectiveOn: "2026-10-01" }))).toThrow(ValidationError);
  });
  it("知らない値・範囲外は ValidationError（fail-closed）", () => {
    const base = { template: "agency", agencyBasis: "sales_pct", agencyEffectiveOn: "2026-10-01", agencyRatePct: "1" };
    expect(() => parseAgencyTemplate(fd({ ...base, template: "other" }))).toThrow(ValidationError);
    expect(() => parseAgencyTemplate(fd({ ...base, agencyBasis: "fixed" }))).toThrow(ValidationError);
    expect(() => parseAgencyTemplate(fd({ ...base, agencyRatePct: "0" }))).toThrow(ValidationError);
    expect(() => parseAgencyTemplate(fd({ ...base, agencyRatePct: "100.01" }))).toThrow(ValidationError);
    expect(() => parseAgencyTemplate(fd({ ...base, agencyStartDate: "2027-01-01", agencyEndDate: "2026-12-01" }))).toThrow(ValidationError);
    expect(() =>
      parseAgencyTemplate(fd({ template: "agency", agencyBasis: "salary_share", agencyEffectiveOn: "2026-10-01", agencyShare_abc: "10" })),
    ).toThrow(ValidationError);
  });
});
