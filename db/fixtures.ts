/**
 * 開発専用のテストデータ（`pnpm fixtures`）。NODE_ENV=production では止まる。
 * design.md §11・§16 の PR 職制の例（期末の状態）を再現する。先に `pnpm seed` が必要。
 *
 *   メビウス製薬（化粧品）売上予算 8 億 → PR 1.5% = 1,200 万
 *   PR 4 人がメビウスに 1,280h（うち Bさん 160h）→ 人件費 640 万、Bさんの担った金額 150 万
 *   PR → CR アートディレクション 120 万・PR → EC 実装 200 万（どちらも検収済み）→ 社内外注 320 万
 *   社外支出 40 万（paid）→ PR のメビウス分の利益 200 万
 *
 * ログ：上の 20 週分（1,280h など）はすべて承認済み（実績は承認済みだけで数えるため。PL の数字は上のとおり）。
 *       それとは別に、今週（期内に収める）の分として Bさん・Dさんの未承認の行を数件入れる（「未承認 ◯h」と承認待ち一覧の確認用）。
 *
 * 何回流しても同じ状態になる。消すのは fixtures が作った行だけ：
 *   fixture のプロジェクト（名前で特定）とその配下（タスク・議事録・参加者は cascade）、
 *   fixture メンバーのログと fixture プロジェクトに付いたログ、fixture の社外支出（メモで特定）、
 *   この期のメビウスの売上予算、この期の PR・CR・EC × メビウスの担当表、この期の計画（plan_snapshots）。
 * 他の人が開発 DB に作った行（段階 2 の確認用データなど）は消さない。
 * マスタ（期・職制・会社・比率・seed のメンバー）は触らない。
 */
import { config } from "dotenv";
config({ path: ".env.local" });
config();

import { and, eq, inArray, or } from "drizzle-orm";
import { addDays, mondayOf, todayIso } from "../lib/dates";
import { closeDb, db, schema } from "./client";
import type { MemberRole } from "./schema";
import { hashPassword } from "../lib/auth";
import { ensureMemberPerson } from "../lib/members/member-person";

const FIXTURE_MEMBERS: readonly {
  key: string;
  name: string;
  role: MemberRole;
  shokusei: string;
  lead?: string;
}[] = [
  { key: "A", name: "Aさん（PR 職制長）", role: "chief", shokusei: "pr" },
  { key: "C", name: "Cさん（PR 上長）", role: "lead", shokusei: "pr" },
  { key: "B", name: "Bさん（PR）", role: "member", shokusei: "pr", lead: "C" },
  { key: "D", name: "Dさん（PR）", role: "member", shokusei: "pr", lead: "C" },
  { key: "E", name: "Eさん（CR）", role: "member", shokusei: "cr" },
  { key: "F", name: "Fさん（EC）", role: "member", shokusei: "ec" },
];

const FIXTURE_PROJECT_NAMES = ["SIMIUS LP 改善", "UPTIS 新商品発売", "SIMIUS パッケージ撮影"] as const;
const FIXTURE_EXPENSE_NOTES = ["PR TIMES の配信料など", "クリッピングサービス（期末までの残り）"] as const;

/** 期の 1 週目（2026-10-05）から 20 週の月曜。 */
function mondays(count: number): string[] {
  const out: string[] = [];
  const start = Date.UTC(2026, 9, 5);
  for (let i = 0; i < count; i++) out.push(new Date(start + i * 7 * 86400000).toISOString().slice(0, 10));
  return out;
}

async function main() {
  if (process.env.NODE_ENV === "production") {
    throw new Error("fixtures は開発 DB 専用です（NODE_ENV=production では実行しない）");
  }
  const password = process.env.SEED_INITIAL_PASSWORD;
  if (!password) throw new Error("SEED_INITIAL_PASSWORD が未設定です");

  await db.transaction(async (tx) => {
    const [period] = await tx.select().from(schema.periods).where(eq(schema.periods.code, "2026H2"));
    if (!period) throw new Error("期 2026H2 がありません。先に pnpm seed を実行してください");
    const shokusei = new Map((await tx.select().from(schema.shokusei)).map((s) => [s.code, s.id]));
    const company = new Map((await tx.select().from(schema.companies)).map((c) => [c.name, c.id]));
    const sid = (code: string) => {
      const id = shokusei.get(code);
      if (id === undefined) throw new Error(`職制 ${code} がありません`);
      return id;
    };
    const mebius = company.get("メビウス製薬");
    if (mebius === undefined) throw new Error("会社 メビウス製薬 がありません");
    const [admin] = await tx.select().from(schema.members).where(eq(schema.members.name, "佐々木"));
    if (!admin) throw new Error("メンバー 佐々木 がありません");

    // ── 入れ直すために、fixtures が作った行だけを消す（開発 DB だけ） ──
    const oldProjects = await tx
      .select({ id: schema.projects.id })
      .from(schema.projects)
      .where(inArray(schema.projects.name, [...FIXTURE_PROJECT_NAMES]));
    const oldProjectIds = oldProjects.map((p) => p.id);
    const oldMembers = await tx
      .select({ id: schema.members.id })
      .from(schema.members)
      .where(inArray(schema.members.name, FIXTURE_MEMBERS.map((m) => m.name)));
    const oldMemberIds = oldMembers.map((m) => m.id);
    const oldTaskIds =
      oldProjectIds.length > 0
        ? (await tx.select({ id: schema.tasks.id }).from(schema.tasks).where(inArray(schema.tasks.projectId, oldProjectIds))).map((t) => t.id)
        : [];
    const logConds = [
      oldMemberIds.length > 0 ? inArray(schema.workLogs.memberId, oldMemberIds) : undefined,
      oldProjectIds.length > 0 ? inArray(schema.workLogs.projectId, oldProjectIds) : undefined,
      oldTaskIds.length > 0 ? inArray(schema.workLogs.taskId, oldTaskIds) : undefined,
    ].filter((c) => c !== undefined);
    if (logConds.length > 0) await tx.delete(schema.workLogs).where(or(...logConds));
    await tx.delete(schema.expenses).where(
      and(eq(schema.expenses.periodId, period.id), inArray(schema.expenses.note, [...FIXTURE_EXPENSE_NOTES])),
    );
    if (oldProjectIds.length > 0) {
      await tx.delete(schema.expenses).where(inArray(schema.expenses.projectId, oldProjectIds));
      await tx.delete(schema.projects).where(inArray(schema.projects.id, oldProjectIds)); // tasks・meetings・project_members は cascade
    }
    await tx.delete(schema.planSnapshots).where(eq(schema.planSnapshots.periodId, period.id));
    await tx.delete(schema.assignments).where(
      and(
        eq(schema.assignments.periodId, period.id),
        eq(schema.assignments.companyId, mebius),
        inArray(schema.assignments.shokuseiId, [sid("pr"), sid("cr"), sid("ec")]),
      ),
    );
    await tx.delete(schema.companyBudgets).where(
      and(eq(schema.companyBudgets.periodId, period.id), eq(schema.companyBudgets.companyId, mebius)),
    );

    // ── fixture メンバー（名前で upsert） ──
    const memberId = new Map<string, number>();
    for (const [i, m] of FIXTURE_MEMBERS.entries()) {
      const values = {
        role: m.role,
        primaryShokuseiId: sid(m.shokusei),
        sortOrder: 1000 + i * 10,
        archivedAt: null,
      };
      const [existing] = await tx.select().from(schema.members).where(eq(schema.members.name, m.name));
      if (existing) {
        await tx.update(schema.members).set({ ...values, leadMemberId: null }).where(eq(schema.members.id, existing.id));
        memberId.set(m.key, existing.id);
      } else {
        const [row] = await tx
          .insert(schema.members)
          .values({ name: m.name, passwordHash: hashPassword(password), ...values })
          .returning({ id: schema.members.id });
        memberId.set(m.key, row.id);
      }
    }
    for (const m of FIXTURE_MEMBERS) {
      if (m.lead) {
        await tx
          .update(schema.members)
          .set({ leadMemberId: memberId.get(m.lead)! })
          .where(eq(schema.members.id, memberId.get(m.key)!));
      }
    }
    // メンバーには社員台帳の行がいつも 1 つある（lib/members/member-person.ts）
    for (const id of memberId.values()) await ensureMemberPerson(tx, id, { id: null, name: "fixtures" });
    await tx.delete(schema.memberShokusei).where(inArray(schema.memberShokusei.memberId, [...memberId.values()]));
    const mid = (key: string) => memberId.get(key)!;

    // ── 予算・担当表 ──
    await tx.insert(schema.companyBudgets).values({ companyId: mebius, periodId: period.id, salesBudget: 800_000_000 });
    await tx.insert(schema.assignments).values(
      ["pr", "cr", "ec"].map((code) => ({
        shokuseiId: sid(code),
        companyId: mebius,
        periodId: period.id,
        startMonth: 1,
        endMonth: 6,
      })),
    );

    // ── プロジェクト ──
    const [lp, uptis, pkg] = await tx
      .insert(schema.projects)
      .values([
        {
          shokuseiId: sid("pr"),
          companyId: mebius,
          name: "SIMIUS LP 改善",
          status: "progress",
          kgi: "LP の CVR 1.2% → 1.5%",
          kgiMeasureAt: "2027-02-28",
          kgiResult: "1.5%",
          startDate: "2026-10-05",
          endDate: "2027-01-31",
          ownerMemberId: mid("A"),
          sortOrder: 10,
          createdBy: admin.id,
        },
        {
          shokuseiId: sid("pr"),
          companyId: mebius,
          name: "UPTIS 新商品発売",
          status: "caution",
          kgi: "発売月の掲載 10 件",
          kgiMeasureAt: "2026-12-31",
          kgiResult: "8 件",
          startDate: "2026-10-15",
          endDate: "2027-02-27",
          ownerMemberId: mid("C"),
          sortOrder: 20,
          createdBy: admin.id,
        },
        {
          shokuseiId: sid("cr"),
          companyId: mebius,
          name: "SIMIUS パッケージ撮影",
          status: "todo",
          kgi: "新パッケージの撮影カット 12 点",
          startDate: "2027-01-10",
          endDate: "2027-02-20",
          isPrivate: true,
          ownerMemberId: mid("E"),
          sortOrder: 30,
          createdBy: admin.id,
        },
      ])
      .returning({ id: schema.projects.id });

    await tx.insert(schema.projectMembers).values([
      ...["A", "B", "C", "D"].map((k) => ({ projectId: lp.id, memberId: mid(k) })),
      ...["B", "C", "D"].map((k) => ({ projectId: uptis.id, memberId: mid(k) })),
      { projectId: pkg.id, memberId: mid("E") },
    ]);

    // ── タスク ──
    const taskRows = await tx
      .insert(schema.tasks)
      .values([
        {
          projectId: lp.id, title: "ファーストビューのデザイン（2 案）", assigneeMemberId: mid("B"),
          startDate: "2026-11-09", dueDate: "2026-11-21", completedAt: "2026-11-20", status: "done",
          kpi: "2 案、発注者の判定が期待どおり以上", estimatedHours: "8", judgement: "above",
          judgementReason: "1 案目でそのまま採用", sortOrder: 10,
        },
        {
          projectId: lp.id, title: "下層のデザイン（6 セクション）", assigneeMemberId: mid("B"),
          startDate: "2026-11-23", dueDate: "2026-12-12", status: "doing", kpi: "6 セクション", estimatedHours: "40", sortOrder: 20,
        },
        {
          projectId: lp.id, title: "LP のアートディレクション", assigneeMemberId: mid("E"), receiverShokuseiId: sid("cr"),
          startDate: "2026-10-12", dueDate: "2026-12-05", completedAt: "2026-12-04", status: "done",
          kpi: "トンマナ指示書 1 式", estimatedHours: "240", orderAmount: 1_200_000, acceptedAt: "2026-12-07",
          receivedAt: "2026-10-12", orderSentAt: "2026-10-12", sortOrder: 30,
        },
        {
          projectId: lp.id, title: "LP の実装", assigneeMemberId: mid("F"), receiverShokuseiId: sid("ec"),
          startDate: "2026-12-07", dueDate: "2027-01-20", completedAt: "2027-01-19", status: "done",
          kpi: "本番公開", estimatedHours: "400", orderAmount: 2_000_000, acceptedAt: "2027-01-22",
          receivedAt: "2026-12-07", orderSentAt: "2026-12-07", sortOrder: 40,
        },
        {
          projectId: uptis.id, title: "プレスリリース作成（1 本）", assigneeMemberId: mid("B"),
          startDate: "2026-11-02", dueDate: "2026-11-10", completedAt: "2026-11-09", status: "done",
          kpi: "1 本", estimatedHours: "5", judgement: "above", judgementReason: "1 文目で商品が伝わる", sortOrder: 10,
        },
        {
          projectId: uptis.id, title: "サンプル送付（30 社）", assigneeMemberId: mid("B"),
          startDate: "2026-11-11", dueDate: "2026-11-14", completedAt: "2026-11-15", status: "done",
          kpi: "30 社", estimatedHours: "2", judgement: "meet", sortOrder: 20,
        },
        {
          projectId: uptis.id, title: "メディアキャラバン（10 媒体）", assigneeMemberId: mid("D"),
          startDate: "2026-11-16", dueDate: "2026-12-05", status: "doing", kpi: "10 媒体", estimatedHours: "24", sortOrder: 30,
        },
        {
          projectId: pkg.id, title: "撮影ディレクション", assigneeMemberId: mid("E"),
          startDate: "2027-01-10", dueDate: "2027-02-20", status: "todo", kpi: "12 カット", estimatedHours: "32", sortOrder: 10,
        },
      ])
      .returning({ id: schema.tasks.id, title: schema.tasks.title });
    const taskId = (title: string) => taskRows.find((t) => t.title === title)!.id;

    // ── 議事録 ──
    await tx.insert(schema.meetings).values({
      projectId: lp.id,
      title: "SIMIUS LP 改善 キックオフ",
      heldAt: new Date("2026-10-07T10:00:00+09:00"),
      attendeeIds: [mid("A"), mid("B"), mid("E"), mid("F")],
      createdBy: mid("A"),
    });

    // ── ログ（20 週・すべて承認済み）──
    // PR → メビウス：A 20h/週・B 8h/週・C 18h/週・D 18h/週 → 計 1,280h（B は 160h）
    // CR の E：アートディレクション 12h/週 → 240h。EC の F：実装 20h/週 → 400h（受け手職制の人件費）
    // 承認者：B・D は上長の C、A・C・E・F は管理者。承認日時はその週の翌週月曜 10:00
    const weeks = mondays(20);
    const approvedAtOf = (w: string) => new Date(`${addDays(w, 7)}T10:00:00+09:00`);
    const logs: (typeof schema.workLogs.$inferInsert)[] = [];
    for (const w of weeks) {
      const ok = (by: number) => ({ approvedBy: by, approvedAt: approvedAtOf(w) });
      logs.push(
        { weekStart: w, memberId: mid("A"), shokuseiId: sid("pr"), companyId: mebius, projectId: lp.id, hours: "20", description: "LP 改善の進行管理", deliverableUrl: "https://example.com/lp/progress", ...ok(admin.id) },
        { weekStart: w, memberId: mid("B"), shokuseiId: sid("pr"), companyId: mebius, projectId: lp.id, taskId: taskId("ファーストビューのデザイン（2 案）"), hours: "8", description: "LP のデザイン", deliverableUrl: "https://example.com/lp/fv", ...ok(mid("C")) },
        { weekStart: w, memberId: mid("C"), shokuseiId: sid("pr"), companyId: mebius, projectId: uptis.id, hours: "18", description: "UPTIS のメディア対応", deliverableUrl: "https://example.com/uptis/media", ...ok(admin.id) },
        { weekStart: w, memberId: mid("D"), shokuseiId: sid("pr"), companyId: mebius, projectId: uptis.id, taskId: taskId("メディアキャラバン（10 媒体）"), hours: "18", description: "メディアキャラバン", deliverableUrl: "https://example.com/uptis/caravan", ...ok(mid("C")) },
        { weekStart: w, memberId: mid("E"), shokuseiId: sid("cr"), companyId: mebius, projectId: lp.id, taskId: taskId("LP のアートディレクション"), hours: "12", description: "LP のアートディレクション", deliverableUrl: "https://example.com/lp/ad", ...ok(admin.id) },
        { weekStart: w, memberId: mid("F"), shokuseiId: sid("ec"), companyId: mebius, projectId: lp.id, taskId: taskId("LP の実装"), hours: "20", description: "LP の実装", deliverableUrl: "https://example.com/lp/impl", ...ok(admin.id) },
      );
    }

    // ── 未承認のログ（今週。期の外なら期の最初か最後の週に寄せる）──
    // 上の 20 週とは別の行なので、承認済みの実績（PL の数字）は変わらない。承認すると PR の人件費が増える
    const lastWeek = mondayOf(period.endDate);
    const thisWeek = mondayOf(todayIso());
    const pendingWeek = thisWeek < weeks[0] ? weeks[0] : thisWeek > lastWeek ? lastWeek : thisWeek;
    logs.push(
      { weekStart: pendingWeek, memberId: mid("B"), shokuseiId: sid("pr"), companyId: mebius, projectId: lp.id, taskId: taskId("下層のデザイン（6 セクション）"), hours: "6", description: "下層 3 セクションのデザイン", deliverableUrl: "https://example.com/lp/lower", resultNote: "6 セクション中 3" },
      { weekStart: pendingWeek, memberId: mid("B"), shokuseiId: sid("pr"), hours: "1.5", description: "PR 職制の定例", noDeliverableReason: "定例のため成果物なし" },
      { weekStart: pendingWeek, memberId: mid("D"), shokuseiId: sid("pr"), companyId: mebius, projectId: uptis.id, taskId: taskId("メディアキャラバン（10 媒体）"), hours: "4", description: "媒体 2 社に訪問", deliverableUrl: "https://example.com/uptis/caravan-2", resultNote: "掲載確約 1 件" },
    );
    await tx.insert(schema.workLogs).values(logs);

    // ── 社外支出 ──
    await tx.insert(schema.expenses).values([
      { shokuseiId: sid("pr"), companyId: mebius, projectId: uptis.id, periodId: period.id, kind: "other", amount: 400_000, spentOn: "2026-11-10", status: "paid", note: "PR TIMES の配信料など" },
      { shokuseiId: sid("pr"), companyId: mebius, periodId: period.id, kind: "tool", amount: 100_000, spentOn: "2027-03-31", status: "committed", note: "クリッピングサービス（期末までの残り）" },
    ]);
  });

  const tables = [
    ["members", schema.members],
    ["company_budgets", schema.companyBudgets],
    ["assignments", schema.assignments],
    ["projects", schema.projects],
    ["project_members", schema.projectMembers],
    ["tasks", schema.tasks],
    ["meetings", schema.meetings],
    ["work_logs", schema.workLogs],
    ["expenses", schema.expenses],
  ] as const;
  const counts = await Promise.all(tables.map(async ([n, t]) => `${n}=${(await db.select().from(t)).length}`));
  console.log(`fixtures done: ${counts.join(" ")}`);
}

main()
  .then(() => closeDb())
  .catch(async (err) => {
    console.error(err instanceof Error ? err.message : err);
    await closeDb();
    process.exit(1);
  });
