/**
 * spec §4 のテスト：design.md §11・§16 の数字を再現する（数字はすべて仮）。
 */
import { describe, expect, it } from "vitest";
import {
  computeShokuseiPl,
  contributedAmount,
  cost,
  internalOrders,
  internalOrdersCommitted,
  internalSales,
  pl,
  remainingWeeks,
  shokuseiBudget,
  wallet,
  type ShokuseiPlInput,
  type TaskIn,
  type WorkLogIn,
} from "@/lib/pl";
import { flatWage } from "./flat-wage";

const MAN = 10_000;
const PR = 2;
const CR = 1;
const EC = 3;
const MEBIUS = 10;

/** §11 のメビウス × PR の入力（期末の状態）。 */
function mebiusInput(): ShokuseiPlInput {
  const weeks = Array.from({ length: 20 }, (_, i) => new Date(Date.UTC(2026, 9, 5 + i * 7)).toISOString().slice(0, 10));
  const logs: WorkLogIn[] = weeks.flatMap((w) => [
    { memberId: 101, shokuseiId: PR, companyId: MEBIUS, weekStart: w, hours: 20, overtimeHours: 0 },
    { memberId: 102, shokuseiId: PR, companyId: MEBIUS, weekStart: w, hours: 8, overtimeHours: 0 }, // Bさん：計 160h
    { memberId: 103, shokuseiId: PR, companyId: MEBIUS, weekStart: w, hours: 18, overtimeHours: 0 },
    { memberId: 104, shokuseiId: PR, companyId: MEBIUS, weekStart: w, hours: 18, overtimeHours: 0 },
  ]);
  const tasks: TaskIn[] = [
    // PR のプロジェクトの中で CR・EC に頼んだ社内外注（検収済み）
    { id: 1, requesterShokuseiId: PR, receiverShokuseiId: CR, companyId: MEBIUS, orderAmount: 120 * MAN, acceptedAt: "2026-12-07", canceled: false, dueDate: null },
    { id: 2, requesterShokuseiId: PR, receiverShokuseiId: EC, companyId: MEBIUS, orderAmount: 200 * MAN, acceptedAt: "2027-01-22", canceled: false, dueDate: null },
    // 自職制内のタスク（お金は動かない）
    { id: 3, requesterShokuseiId: PR, receiverShokuseiId: null, companyId: MEBIUS, orderAmount: null, acceptedAt: null, canceled: false, dueDate: null },
    { id: 4, requesterShokuseiId: PR, receiverShokuseiId: PR, companyId: MEBIUS, orderAmount: 99 * MAN, acceptedAt: "2026-12-01", canceled: false, dueDate: null },
  ];
  return {
    shokuseiId: PR,
    wageOf: flatWage,
    basis: { kind: "ratio", salaryByMonth: null, welfarePct: 15, laborSharePct: 50 },
    companies: [{ id: MEBIUS, businessType: "cosme", salesBudget: 80_000 * MAN }],
    ratios: [{ businessType: "cosme", ratioPct: 1.5, mediaPct: 0 }],
    assignments: [{ companyId: MEBIUS, startMonth: 1, endMonth: 6 }],
    tasks,
    logs,
    expenses: [
      { shokuseiId: PR, companyId: MEBIUS, kind: "other", status: "paid", amount: 40 * MAN, spentOn: "2026-11-20" },
      { shokuseiId: PR, companyId: MEBIUS, kind: "tool", status: "committed", amount: 10 * MAN, spentOn: "2027-02-10" },
    ],
    today: "2027-03-31",
    asOfWeekStart: "2027-03-29",
    periodEnd: "2027-03-31",
  };
}

describe("design.md §11：PR のメビウス分", () => {
  it("予算 1,200 万 − 人件費 640 万 − 社内外注 320 万 − 社外 40 万 = 利益 200 万", () => {
    const r = computeShokuseiPl(mebiusInput());
    expect(r.budget.total).toBe(1200 * MAN);
    expect(r.actual.laborCost).toBe(640 * MAN);
    expect(r.actual.internalOrders).toBe(320 * MAN);
    expect(r.actual.externalSpend).toBe(40 * MAN);
    expect(r.actual.internalSales).toBe(0);
    expect(r.actual.profit).toBe(200 * MAN);

    const mebius = r.byCompany.find((c) => c.companyId === MEBIUS)!;
    expect(mebius.budget).toBe(1200 * MAN);
    expect(mebius.expense).toBe(1000 * MAN); // §16-1「予算 1,200 − 支出 1,000」
    expect(mebius.profit).toBe(200 * MAN);
  });

  it("受けた側：CR に 120 万、EC に 200 万が社内売上として入る", () => {
    const { tasks } = mebiusInput();
    expect(internalSales(tasks, CR)).toBe(120 * MAN);
    expect(internalSales(tasks, EC)).toBe(200 * MAN);
    expect(internalOrders(tasks, CR)).toBe(0);
  });

  it("未検収の社内外注は依頼元の約束済みで、PL には入らない", () => {
    const tasks: TaskIn[] = [
      { id: 1, requesterShokuseiId: PR, receiverShokuseiId: CR, companyId: MEBIUS, orderAmount: 50 * MAN, acceptedAt: null, canceled: false, dueDate: null },
    ];
    expect(internalOrders(tasks, PR)).toBe(0);
    expect(internalOrdersCommitted(tasks, PR)).toBe(50 * MAN);
    expect(internalSales(tasks, CR)).toBe(0);
  });

  it("中止した未検収の社内外注は約束済みに数えない", () => {
    const tasks: TaskIn[] = [
      { id: 1, requesterShokuseiId: PR, receiverShokuseiId: CR, companyId: MEBIUS, orderAmount: 50 * MAN, acceptedAt: null, canceled: true, dueDate: null },
      { id: 2, requesterShokuseiId: PR, receiverShokuseiId: CR, companyId: MEBIUS, orderAmount: 30 * MAN, acceptedAt: null, canceled: false, dueDate: null },
    ];
    expect(internalOrdersCommitted(tasks, PR)).toBe(30 * MAN);
  });

  it("自職制内のタスク（受け手が null か自分）はお金が動かない", () => {
    const { tasks } = mebiusInput();
    const own = tasks.filter((t) => t.id >= 3);
    expect(internalOrders(own, PR)).toBe(0);
    expect(internalSales(own, PR)).toBe(0);
  });
});

describe("design.md §16-1：PR 職制の期初計画", () => {
  it("予算 4,800 − 人件費 1,920 − 社内外注 1,200 − 社外 600 = 利益 1,080 万（§11-8 の計算。社内売上・共通費は省く）", () => {
    const r = pl({
      budget: 4800 * MAN,
      internalSales: 0,
      agencySales: 0,
      laborCost: 1920 * MAN,
      staffLaborCost: 0,
      internalOrders: 1200 * MAN,
      externalSpend: 600 * MAN,
    });
    expect(r.income).toBe(4800 * MAN);
    expect(r.expense).toBe(3720 * MAN);
    expect(r.profit).toBe(1080 * MAN);
  });

  it("§11-8 の財布（3 か月目の終わり）：使える残り 1,080 万", () => {
    const w = wallet({
      budget: 4800 * MAN,
      used: { labor: 960 * MAN, staff: 0, orders: 600 * MAN, external: 280 * MAN },
      committed: { labor: 960 * MAN, staff: 0, orders: 600 * MAN, external: 320 * MAN },
    });
    expect(w.used).toBe(1840 * MAN);
    expect(w.committed).toBe(1880 * MAN);
    expect(w.remaining).toBe(1080 * MAN);
  });
});

describe("design.md §11-5：個人の担った金額", () => {
  it("1,200 万 × 160h ÷ 1,280h = 150 万", () => {
    expect(contributedAmount({ companyIncome: 1200 * MAN, memberHours: 160, totalHours: 1280 })).toBe(150 * MAN);
  });

  it("ログ合計 0 なら 0", () => {
    expect(contributedAmount({ companyIncome: 1200 * MAN, memberHours: 0, totalHours: 0 })).toBe(0);
  });
});

describe("予算の計算", () => {
  it("担当月数で月割り・媒体費は預かり分として利益に入れない", () => {
    const b = shokuseiBudget({
      companies: [{ id: MEBIUS, businessType: "cosme", salesBudget: 80_000 * MAN }],
      ratios: [{ businessType: "cosme", ratioPct: 19, mediaPct: 15 }],
      assignments: [{ companyId: MEBIUS, startMonth: 4, endMonth: 6 }], // 3 か月
    });
    // 8 億 × 19% × 3/6 = 7,600 万、うち媒体費 8 億 × 15% × 3/6 = 6,000 万
    expect(b.mediaTotal).toBe(6000 * MAN);
    expect(b.total).toBe(1600 * MAN);
  });

  it("比率の無い業態（other）は 0", () => {
    const b = shokuseiBudget({
      companies: [{ id: 1, businessType: "other", salesBudget: 10_000 * MAN }],
      ratios: [],
      assignments: [{ companyId: 1, startMonth: 1, endMonth: 6 }],
    });
    expect(b.total).toBe(0);
  });

  it("不正な担当月は拒否する", () => {
    expect(() =>
      shokuseiBudget({ companies: [], ratios: [], assignments: [{ companyId: 1, startMonth: 0, endMonth: 7 }] }),
    ).toThrow();
  });
});

describe("小さい関数", () => {
  it("cost = 時間 × 単価", () => {
    expect(cost(6, 5000)).toBe(30_000);
    expect(cost(0.5, 5000)).toBe(2500);
  });
  it("残り週", () => {
    expect(remainingWeeks("2027-03-25", "2027-03-31")).toBe(1);
    expect(remainingWeeks("2027-04-01", "2027-03-31")).toBe(0);
    expect(remainingWeeks("2027-01-01", "2027-03-31")).toBe(13);
  });
});
