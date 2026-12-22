/**
 * 段階 3 の純関数：台帳（design.md §6-2・§16-2）、計画のスナップショット、稼働可能時間、CSV。
 */
import { describe, expect, it } from "vitest";
import { weekCapacity } from "@/lib/capacity";
import { toCsv } from "@/lib/csv";
import {
  buildLedger,
  computeShokuseiPl,
  parsePlanSnapshot,
  planResult,
  monthlyPlanLines,
  periodMonths,
  planSnapshotFrom,
  sameKindComparison,
  sumHours,
  taskKind,
  type LedgerInput,
  type LedgerTaskIn,
  type ShokuseiPlInput,
} from "@/lib/pl";
import { flatWage } from "./flat-wage";

const PR = 2;
const MEBIUS = 10;
const MAN = 10_000;

const task = (over: Partial<LedgerTaskIn> & Pick<LedgerTaskIn, "id" | "projectId" | "title">): LedgerTaskIn => ({
  kpi: null,
  dueDate: null,
  completedAt: null,
  status: "doing",
  estimatedHours: null,
  judgement: null,
  judgementReason: null,
  ...over,
});

/** §16-2 の Bさん（メビウス分の一部）。 */
function bInput(): LedgerInput {
  return {
    logs: [
      { memberId: 102, weekStart: "2026-11-02", shokuseiId: PR, companyId: MEBIUS, projectId: 1, taskId: 11, hours: 6, overtimeHours: 0, approved: true },
      { memberId: 102, weekStart: "2026-11-02", shokuseiId: PR, companyId: MEBIUS, projectId: 1, taskId: 12, hours: 48, overtimeHours: 0, approved: true },
      { memberId: 102, weekStart: "2026-11-02", shokuseiId: PR, companyId: MEBIUS, projectId: 2, taskId: 21, hours: 6, overtimeHours: 0, approved: true },
      { memberId: 102, weekStart: "2026-11-02", shokuseiId: PR, companyId: MEBIUS, projectId: 2, taskId: 22, hours: 2, overtimeHours: 0, approved: true },
      { memberId: 102, weekStart: "2026-11-02", shokuseiId: PR, companyId: MEBIUS, projectId: 2, taskId: null, hours: 38, overtimeHours: 0, approved: true }, // 定例・2 時間未満
      { memberId: 102, weekStart: "2026-11-02", shokuseiId: PR, companyId: null, projectId: null, taskId: null, hours: 160, overtimeHours: 0, approved: true }, // PR 職制の中
      { memberId: 102, weekStart: "2026-11-02", shokuseiId: PR, companyId: MEBIUS, projectId: 1, taskId: 12, hours: 1.5, overtimeHours: 0, approved: false }, // 未承認
    ],
    tasks: [
      task({ id: 11, projectId: 1, title: "ファーストビューのデザイン（2 案）", dueDate: "2026-11-21", completedAt: "2026-11-20", estimatedHours: 8, judgement: "above", status: "done" }),
      task({ id: 12, projectId: 1, title: "下層のデザイン（6 セクション）", dueDate: "2026-12-12", completedAt: "2026-12-15", estimatedHours: 40, judgement: "meet", status: "done" }),
      task({ id: 21, projectId: 2, title: "プレスリリース作成（1 本）", dueDate: "2026-11-10", completedAt: "2026-11-09", estimatedHours: 5, judgement: "above", status: "done" }),
      task({ id: 22, projectId: 2, title: "サンプル送付（30 社）", dueDate: "2026-11-14", completedAt: "2026-11-15", estimatedHours: 2, judgement: "below", status: "done" }),
      task({ id: 23, projectId: 2, title: "取材対応（記事 3 本）", dueDate: "2027-02-27", estimatedHours: 16 }), // まだ時間なし
    ],
    projects: [
      { id: 1, name: "SIMIUS LP 改善", companyId: MEBIUS, kgi: "CVR 1.2 → 1.5%", kgiResult: "1.5%" },
      { id: 2, name: "UPTIS 新商品発売", companyId: MEBIUS, kgi: "掲載 10 件", kgiResult: "8 件" },
    ],
    companies: [{ id: MEBIUS, name: "メビウス製薬" }],
    shokusei: [{ id: PR, name: "PR" }],
    wageOf: flatWage,
  };
}

describe("業務台帳（§6-2・§16-2）", () => {
  it("時間・コストは承認済みだけ、未承認は別に持つ", () => {
    const l = buildLedger(bInput());
    expect(l.total.hours).toBe(260);
    expect(l.total.cost).toBe(130 * MAN); // 260h × 5,000
    expect(l.total.unapprovedHours).toBe(1.5);
    const mebius = l.clients[0];
    expect(mebius.subtotal.hours).toBe(100);
    expect(mebius.subtotal.cost).toBe(50 * MAN);
    expect(l.outside).toEqual([{ shokuseiId: PR, name: "PR", hours: 160, overtimeHours: 0, unapprovedHours: 0, cost: 80 * MAN, missingWage: false }]);
  });

  it("KPI 達成 n/m・締め切り守れた n/m・件数", () => {
    const t = buildLedger(bInput()).total;
    expect(t.kpi).toEqual({ achieved: 3, judged: 4 });
    expect(t.deadline).toEqual({ kept: 2, due: 4 });
    expect(t.clientCount).toBe(1);
    expect(t.projectCount).toBe(2);
    expect(t.taskCount).toBe(5);
    expect(t.estimatedHours).toBe(71);
  });

  it("担当タスクは時間 0 でも行に出る。タスクなしのログは仕事の「定例」行", () => {
    const l = buildLedger(bInput());
    const uptis = l.clients[0].projects.find((g) => g.project?.id === 2)!;
    const kinds = uptis.rows.map((r) => (r.kind === "task" ? r.task.id : "misc"));
    expect(kinds).toEqual([21, 22, 23, "misc"]);
    const late = uptis.rows.find((r) => r.kind === "task" && r.task.id === 22);
    expect(late && late.kind === "task" ? late.lateDays : null).toBe(1);
  });

  it("時給が引けない承認済みログは時間に入れ、コストには入れず missingWage を立てる（0 円として黙って通さない）", () => {
    const l = buildLedger({ ...bInput(), wageOf: () => null });
    expect(l.total.hours).toBe(260);
    expect(l.total.cost).toBe(0);
    expect(l.total.missingWage).toBe(true);
    expect(buildLedger(bInput()).total.missingWage).toBe(false);
  });

  it("前の期との比較は、両方にデータがある種類だけ", () => {
    expect(taskKind("プレスリリース作成（1 本）")).toBe("プレスリリース作成");
    const cmp = sameKindComparison(
      [{ title: "プレスリリース作成（1 本）", hours: 6 }, { title: "新しい種類", hours: 3 }],
      [{ title: "プレスリリース作成（2 本）", hours: 8 }],
    );
    expect(cmp).toEqual([{ kind: "プレスリリース作成", previousAvg: 8, currentAvg: 6 }]);
    expect(sameKindComparison([{ title: "a", hours: 1 }], [])).toEqual([]);
  });

  it("sumHours は 0.5 刻みを誤差なく足す", () => {
    expect(sumHours([0.1, 0.2])).toBe(0.3);
    expect(sumHours([8, 1.5, 0.5])).toBe(10);
  });
});

describe("計画のスナップショット", () => {
  const input: ShokuseiPlInput = {
    shokuseiId: PR,
    wageOf: flatWage,
    basis: { kind: "ratio", salaryByMonth: null, welfarePct: 15, laborSharePct: 50 },
    companies: [{ id: MEBIUS, businessType: "cosme", salesBudget: 80_000 * MAN }],
    ratios: [{ businessType: "cosme", ratioPct: 1.5, mediaPct: 0 }],
    assignments: [{ companyId: MEBIUS, startMonth: 1, endMonth: 6 }],
    tasks: [{ id: 1, requesterShokuseiId: PR, receiverShokuseiId: 1, companyId: MEBIUS, orderAmount: 50 * MAN, acceptedAt: null, canceled: false, dueDate: null }],
    logs: [{ memberId: 1, shokuseiId: PR, companyId: MEBIUS, weekStart: "2027-03-22", hours: 40, overtimeHours: 0 }],
    expenses: [
      { shokuseiId: PR, companyId: MEBIUS, kind: "other", status: "paid", amount: 40 * MAN, spentOn: "2026-11-20" },
      { shokuseiId: PR, companyId: MEBIUS, kind: "tool", status: "committed", amount: 10 * MAN, spentOn: "2027-02-10" },
    ],
    today: "2027-03-25",
    asOfWeekStart: "2027-03-22",
    periodEnd: "2027-03-31",
  };
  const result = computeShokuseiPl(input);
  const months = periodMonths("2026-10-01", "2027-03-31");
  const monthly = () => monthlyPlanLines(input, result, months).map((lines, i) => ({ month: months[i], lines }));

  it("計画 = 使った ＋ 約束済み（人件費は見込み）", () => {
    const s = planSnapshotFrom(result, monthly());
    expect(s.lines.budget).toBe(1200 * MAN);
    // 使った 40h × 5,000 = 20 万、見込み 10h/週 × 1 週 × 5,000 = 5 万
    expect(s.lines.laborCost).toBe(25 * MAN);
    expect(s.lines.internalOrders).toBe(50 * MAN);
    expect(s.lines.externalSpend).toBe(50 * MAN);
    expect(planResult(s).profit).toBe((1200 - 25 - 50 - 50) * MAN);
  });

  it("JSON を往復しても同じ。形が違えば null", () => {
    const s = planSnapshotFrom(result, monthly());
    expect(parsePlanSnapshot(JSON.parse(JSON.stringify(s)))).toEqual(s);
    expect(parsePlanSnapshot({ version: 2, lines: s.lines, byCompany: [] })).toBeNull();
    expect(parsePlanSnapshot({ version: 1, lines: { ...s.lines, budget: "1" }, byCompany: [] })).toBeNull();
    expect(parsePlanSnapshot(null)).toBeNull();
    // 月別の合計が期の計画と合わないものは壊れているとみなす
    const broken = JSON.parse(JSON.stringify(s));
    broken.byMonth[0].lines.budget += 1;
    expect(parsePlanSnapshot(broken)).toBeNull();
  });

  it("月別がない古い確定（version 1）は byMonth = null で読める", () => {
    const s = planSnapshotFrom(result, monthly());
    // version 1 は社員以外の人件費・代行売上を持たない（null。社員以外の人件費は社外支出の目標に含まれている）
    const legacy = <T extends object>(l: T) => ({ ...l, staffLaborCost: null, agencySales: null });
    expect(parsePlanSnapshot({ version: 1, lines: s.lines, byCompany: s.byCompany })).toEqual({
      version: 1,
      agencySalaryShare: false,
      lines: legacy(s.lines),
      byCompany: s.byCompany.map((c) => ({ ...c, lines: legacy(c.lines) })),
      byMonth: null,
    });
  });

  it("月別の計画：締め切り無しの未検収オーダーは最後の月、約束済みの支出は支払予定日の月、人件費の見込みは残りの日数で割る", () => {
    const m = monthlyPlanLines(input, result, months);
    expect(m.map((x) => x.internalOrders)).toEqual([0, 0, 0, 0, 0, 50 * MAN]);
    // 支払済み 40 万（11 月）、約束済み 10 万（2 月）
    expect(m.map((x) => x.externalSpend)).toEqual([0, 40 * MAN, 0, 0, 10 * MAN, 0]);
    // 3/22 週の 40h（20 万）＋ 見込み 5 万は 3 月だけ（今日 3/25 以降に残るのは 3 月だけ）
    expect(m.map((x) => x.laborCost)).toEqual([0, 0, 0, 0, 0, 25 * MAN]);
    expect(m.map((x) => x.budget)).toEqual(Array(6).fill(200 * MAN));
  });
});

describe("稼働可能時間", () => {
  // 2026 年度：10:00〜18:00・休憩 60 分 = 7h。2027-04 から 10:30〜18:00 = 6.5h。年末年始 12/29〜1/3
  const rule = (effectiveOn: string, startTime: string) => ({
    effectiveOn, startTime, endTime: "18:00", breakMinutes: 60, fixedOvertimeHours: 11, overtimePremium: 1.25, summerLeaveDays: 3, yearEndFrom: "12-29", yearEndTo: "01-03",
  });
  const RULES = [rule("2026-04-01", "10:00"), rule("2027-04-01", "10:30")];
  it("平日 × 所定時間（終業 − 始業 − 休憩）。法定の 40h ではない", () => {
    expect(weekCapacity("2026-12-07", RULES)).toMatchObject({ hours: 35, workdays: 5, ruleMissing: false });
  });
  it("祝日を除く", () => {
    const w = weekCapacity("2026-11-02", RULES); // 11/3 文化の日
    expect(w.hours).toBe(28);
    expect(w.holidays.map((h) => h.date)).toEqual(["2026-11-03"]);
  });
  it("年末年始休暇を除く", () => {
    const w = weekCapacity("2026-12-28", RULES); // 12/29〜12/31・1/1 は休み
    expect(w.workdays).toBe(1);
    expect(w.hours).toBe(7);
    expect(w.holidays.map((h) => h.name)).toEqual(["年末年始休暇", "年末年始休暇", "年末年始休暇", "元日"]);
  });
  it("ルールが変わったら、その日から新しい所定時間", () => {
    expect(weekCapacity("2027-04-05", RULES).hours).toBe(32.5);
  });
  it("ルールが無い日は仮の 8h で数え、印を立てる", () => {
    expect(weekCapacity("2026-12-07", [])).toMatchObject({ hours: 40, ruleMissing: true });
  });
  it("月曜でなければ止める", () => {
    expect(() => weekCapacity("2026-12-08", RULES)).toThrow();
  });
});

describe("CSV", () => {
  it("BOM 付き・CRLF・引用・数式の無効化", () => {
    const csv = toCsv([["名前", "金額"], ['A,"B"', 1200], ["=1+1", -5], [null, undefined]]);
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(csv).toBe('﻿名前,金額\r\n"A,""B""",1200\r\n\'=1+1,-5\r\n,\r\n');
  });
});
