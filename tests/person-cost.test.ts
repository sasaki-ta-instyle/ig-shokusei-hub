/** 一人にかかっている金額（lib/pl/person-cost.ts）と、open での閉じ方。 */
import { describe, expect, it } from "vitest";
import { personCost, sumPersonCosts, type PersonCostIn } from "@/lib/pl";
import { computePersonCostView } from "@/lib/talent/access-rules";
import type { Actor } from "@/lib/authz";

const TODAY = "2026-12-22";
const base = (over: Partial<PersonCostIn> = {}): PersonCostIn => ({
  memberId: 1,
  compensation: [{ effectiveOn: "2026-04-01", monthlySalary: 300000, lastBonus: null }],
  allowances: [{ effectiveOn: "2026-04-01", dcMonthly: 10000, housingMonthly: 20000, commuteMonthly: 5000 }],
  tools: [{ name: "ChatGPT", effectiveOn: "2026-04-01", monthlyAmount: 3000 }],
  grades: [{ effectiveOn: "2026-04-01", grade: "S" }],
  employment: [],
  nonPlAccounts: [],
  ...over,
});
const perHead = [{ name: "Google Workspace", effectiveOn: "2026-04-01", monthlyAmount: 1500 }];

describe("personCost", () => {
  it("月額の内訳と年額（×12）", () => {
    const c = personCost(base(), { today: TODAY, welfarePct: 15, perHead });
    expect(c.monthly).toEqual({
      salary: 300000,
      allowance: 25000,
      welfare: Math.round(325000 * 0.15),
      personalTools: 3000,
      otherFixed: 11500,
      nonPlAccounts: 0,
      total: 300000 + 25000 + 48750 + 3000 + 11500,
    });
    expect(c.annual.salary).toBe(3600000);
    expect(c.annual.total).toBe(c.monthly.total * 12);
    expect(c.missing).toEqual([]);
  });

  it("PL外のアカウントはサービスごとに 1 アカウントあたりの月額を足し、月額が無いものは 0 で数えて出す", () => {
    const c = personCost(
      base({ nonPlAccounts: [{ service: "SmartHR", unitPrice: 800 }, { service: "Dialpad", unitPrice: 2000 }, { service: "Dialpad", unitPrice: 2000 }, { service: "Sansan", unitPrice: null }] }),
      { today: TODAY, welfarePct: 15, perHead },
    );
    expect(c.nonPlAccountLines).toEqual([
      { service: "Dialpad", count: 2, monthly: 4000 },
      { service: "Sansan", count: 1, monthly: 0 },
      { service: "SmartHR", count: 1, monthly: 800 },
    ]);
    expect(c.monthly.nonPlAccounts).toBe(4800);
    expect(c.missing.some((m) => m.includes("Sansan"))).toBe(true);
  });

  it("直近 1 年のボーナスを年に足し、法定福利費も掛ける（1 年より前とグレード I の日の行は入れない）", () => {
    const c = personCost(
      base({
        compensation: [
          { effectiveOn: "2025-12-01", monthlySalary: 280000, lastBonus: 999999 },
          { effectiveOn: "2026-04-01", monthlySalary: 300000, lastBonus: null },
          { effectiveOn: "2026-06-25", monthlySalary: 300000, lastBonus: 400000 },
          { effectiveOn: "2026-12-10", monthlySalary: 300000, lastBonus: 500000 },
        ],
      }),
      { today: TODAY, welfarePct: 15, perHead },
    );
    expect(c.annual.bonus).toBe(900000);
    expect(c.annual.welfare).toBe(c.monthly.welfare * 12 + 135000);
    expect(c.annual.total).toBe(c.monthly.total * 12 + 900000 + 135000);
  });

  it("グレード I・社員以外は月収 0（理由を出す）。手当・ツール・アカウントは数える", () => {
    const g = personCost(base({ grades: [{ effectiveOn: "2026-04-01", grade: "I" }], nonPlAccounts: [{ service: "SmartHR", unitPrice: 800 }] }), { today: TODAY, welfarePct: 15, perHead });
    expect(g.monthly.salary).toBe(0);
    expect(g.monthly.personalTools).toBe(3000);
    expect(g.monthly.nonPlAccounts).toBe(800);
    expect(g.missing[0]).toContain("グレード I");
    const n = personCost(base({ employment: [{ effectiveOn: "2026-04-01", category: "non_employee" }] }), { today: TODAY, welfarePct: 15, perHead });
    expect(n.monthly.salary).toBe(0);
    expect(n.missing[0]).toContain("社員以外");
  });

  it("報酬が未登録・期が無いときは 0 で数えて理由を出す（黙って落とさない）", () => {
    const c = personCost(base({ compensation: [] }), { today: TODAY, welfarePct: null, perHead });
    expect(c.monthly.salary).toBe(0);
    expect(c.monthly.welfare).toBe(0);
    expect(c.missing).toEqual(["月収が未登録です", "今日を含む期が無いため法定福利費は入っていません"]);
  });

  it("不正な額は止める", () => {
    expect(() => personCost(base({ nonPlAccounts: [{ service: "X", unitPrice: -1 }] }), { today: TODAY, welfarePct: 15, perHead })).toThrow();
    expect(() => personCost(base(), { today: TODAY, welfarePct: 101, perHead })).toThrow();
  });

  it("合計行", () => {
    const a = personCost(base(), { today: TODAY, welfarePct: 15, perHead });
    const b = personCost(base({ memberId: 2, compensation: [] }), { today: TODAY, welfarePct: 15, perHead });
    const t = sumPersonCosts([a, b]);
    expect(t.monthly.total).toBe(a.monthly.total + b.monthly.total);
    expect(t.annual.total).toBe(a.annual.total + b.annual.total);
  });
});

describe("computePersonCostView", () => {
  const chief: Actor = { id: 10, name: "c", role: "chief", baseRole: "chief", isAdmin: false, primaryShokuseiId: 2, shokuseiIds: new Set([2]), subordinateIds: new Set() };
  it("does not open person totals in AUTH_MODE=open", () => {
    expect(computePersonCostView(chief, { memberId: 5, primaryShokuseiId: 2 }, "open")).toBe(false);
    expect(computePersonCostView(chief, { memberId: 5, primaryShokuseiId: 2 }, "google")).toBe(true);
  });
});
