"use server";
/**
 * /admin のマスタ保存（Server Actions）。
 * すべての入口で requireActor → assertCan(actor, "master.edit") → 入力検証（lib/validate）の順に通す。
 * 返り値は ActionResult（画面の ActionForm が表示する）。
 */
import crypto from "node:crypto";
import { revalidatePath } from "next/cache";
import { and, asc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { db, schema } from "@/db/client";
import { budgetBasisEnum, businessTypeEnum, memberRoleEnum } from "@/db/schema";
import { setMemberPassword, hashPassword, validateNewPassword } from "@/lib/auth";
import { assertCan } from "@/lib/authz";
import { requireActor } from "@/lib/session";
import * as v from "@/lib/validate";
import { applyGlobalOrder, withSortLock } from "./_lib/sorting";
import { isAdminColumn, isAdminTable, nextAdminSort, parseSort } from "@/lib/table-sort";
import { externalEmailError, externalMemberError, memberEmailError } from "@/lib/members/identity";
import { assertAdminRemains } from "@/lib/members/hub-member";
import { ensureMemberPerson, syncMemberPair } from "@/lib/members/member-person";
import { memberPersonViolationMessage } from "@/lib/onoff/person-owner";
import { parseWorkRule } from "./_lib/work-rule-input";
import { parseGoalDueDate } from "./_lib/period-input";
import { decideCompanyRatios, laborBudget, periodMonths, RATIO_SCALE, shokuseiBudget } from "@/lib/pl";
import { loadShokuseiPlInput, loadWageLookup } from "@/lib/pl/queries";
import { parseSpreadsheetId } from "@/lib/sheets/sheet-id";
import { isOrgColorKey, SHOKUSEI_COLOR_DEFAULT } from "@/lib/org/colors";

export type ActionResult = { ok: true; message: string } | { ok: false; error: string } | null;

const BUSINESS_TYPES = businessTypeEnum.enumValues;
const ROLES = memberRoleEnum.enumValues;
const BUDGET_BASES = budgetBasisEnum.enumValues;

async function guard() {
  const actor = await requireActor();
  assertCan(actor, "master.edit", null);
  return actor;
}

/** 検証エラー・一意制約違反を利用者向けの文言に。それ以外は投げ直す（握りつぶさない）。 */
async function run(fn: (actor: Awaited<ReturnType<typeof guard>>) => Promise<string>): Promise<ActionResult> {
  const actor = await guard();
  try {
    const message = await fn(actor);
    revalidatePath("/admin");
    return { ok: true, message };
  } catch (err) {
    if (err instanceof v.ValidationError) return { ok: false, error: err.message };
    const code = (err as { code?: string; cause?: { code?: string } }).code ?? (err as { cause?: { code?: string } }).cause?.code;
    if (code === "23505") return { ok: false, error: "同じ値がすでにあります" };
    if (code === "23503") return { ok: false, error: "参照先が見つかりません" };
    const pairError = memberPersonViolationMessage(err);
    if (pairError) return { ok: false, error: pairError };
    if (code === "23514") return { ok: false, error: "値の範囲が正しくありません" };
    throw err;
  }
}

async function assertPeriod(periodId: number) {
  const [p] = await db.select({ id: schema.periods.id }).from(schema.periods).where(eq(schema.periods.id, periodId));
  if (!p) throw new v.ValidationError("期が見つかりません");
}

// ─── 期 ──────────────────────────────────────────────────────────────

export async function savePeriod(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return run(async () => {
    const periodId = v.optionalInt(fd, "id", "id", { min: 1 });
    const code = v.text(fd, "code", "コード", { max: 16 });
    if (!/^\d{4}H[12]$/.test(code)) throw new v.ValidationError("コードは 2026H2 の形で入力してください");
    // 目標シートの入力期限（任意。空 = 期限なし、欄が無ければ今の値のまま。app/admin/_lib/period-input.ts）
    const goalDueDate = parseGoalDueDate(fd);
    const values = {
      code,
      label: v.text(fd, "label", "表示名", { max: 40 }),
      startDate: v.isoDate(fd, "startDate", "開始日"),
      endDate: v.isoDate(fd, "endDate", "終了日"),
      isCurrent: v.bool(fd, "isCurrent"),
      ...(goalDueDate === undefined ? {} : { goalDueDate }),
    };
    if (values.startDate >= values.endDate) throw new v.ValidationError("終了日は開始日より後にしてください");
    // 予算の出し方（design.md §4-8）。期の表の行から来る。追加フォームには無いので、そのときは今の期から引き継ぐ
    const basis = fd.has("budgetBasis")
      ? {
          budgetBasis: v.oneOf(fd, "budgetBasis", "予算の出し方", BUDGET_BASES),
          welfarePct: v.decimal(fd, "welfarePct", "法定福利費の率", { min: 0, max: 100, scale: 2 }),
          laborSharePct: v.decimal(fd, "laborSharePct", "人件費の割合", { min: 0.01, max: 100, scale: 2 }),
        }
      : null;

    await db.transaction(async (tx) => {
      let savedId: number;
      if (periodId) {
        const r = await tx
          .update(schema.periods)
          .set({ ...values, ...(basis ?? {}) })
          .where(eq(schema.periods.id, periodId))
          .returning();
        if (r.length === 0) throw new v.ValidationError("期が見つかりません");
        savedId = periodId;
      } else {
        // 新しい期は、今の期の単価と比率を引き継いで作る（未登録だと PL が出せないため）
        const [from] = await tx.select().from(schema.periods).where(eq(schema.periods.isCurrent, true));
        const inherited = basis ?? (from ? { budgetBasis: from.budgetBasis, welfarePct: from.welfarePct, laborSharePct: from.laborSharePct } : {});
        const [row] = await tx
          .insert(schema.periods)
          .values({ ...values, ...inherited })
          .returning({ id: schema.periods.id });
        savedId = row.id;
        if (from) {
          await tx.execute(sql`
            insert into shokusei_rates (shokusei_id, period_id, hourly_rate)
            select shokusei_id, ${savedId}, hourly_rate from shokusei_rates where period_id = ${from.id}
            on conflict do nothing`);
          await tx.execute(sql`
            insert into ratios (business_type, shokusei_id, period_id, ratio_pct, media_pct)
            select business_type, shokusei_id, ${savedId}, ratio_pct, media_pct from ratios where period_id = ${from.id}
            on conflict do nothing`);
          // 会社 × 職制の比率も引き継ぐ（新しい期の売上予算 × 同じ比率で予算が出る）。決めた日時・人は元のまま
          await tx.execute(sql`
            insert into company_shokusei_ratios (period_id, shokusei_id, company_id, ratio_pct, fixed_amount, decided_at, decided_by)
            select ${savedId}, shokusei_id, company_id, ratio_pct, fixed_amount, decided_at, decided_by
            from company_shokusei_ratios where period_id = ${from.id}
            on conflict do nothing`);
        }
      }
      if (values.isCurrent) {
        await tx.update(schema.periods).set({ isCurrent: false }).where(ne(schema.periods.id, savedId));
      }
      const [{ n }] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(schema.periods)
        .where(eq(schema.periods.isCurrent, true));
      if (n !== 1) throw new v.ValidationError("「今の期」はちょうど 1 つにしてください");
    });
    return periodId ? "期を保存しました" : "期を追加しました（今の期の単価・比率・会社 × 職制の比率・予算の出し方を引き継ぎました）";
  });
}

// ─── 会社 × 職制の比率 ────────────────────────────────────────────────

/**
 * 今の人件費から会社 × 職制の比率を決める（その期の行を全部置き換える）。予算の出し方が「今の人件費から」の期だけ。
 * 職制ごとに laborBudget（会社別はログの時間の比、無ければ担当表の月数の比）を出し、decideCompanyRatios で
 * 売上予算のある会社は比率、売上予算 0 の会社は固定額にする。報酬が未登録・会社に分けられない職制は飛ばして名前を返す。
 */
export async function decideCompanyRatiosForPeriod(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  const actor = await guard();
  return run(async () => {
    const periodId = v.id(fd, "periodId", "期");
    const [period] = await db.select().from(schema.periods).where(eq(schema.periods.id, periodId));
    if (!period) throw new v.ValidationError("期が見つかりません");
    if (period.budgetBasis !== "labor") {
      throw new v.ValidationError("予算の出し方が「今の人件費から」の期だけ決められます（「期」タブで切り替えてください）");
    }
    const list = await db
      .select({ id: schema.shokusei.id, name: schema.shokusei.name })
      .from(schema.shokusei)
      .where(isNull(schema.shokusei.archivedAt))
      .orderBy(asc(schema.shokusei.sortOrder), asc(schema.shokusei.id));
    const wageOf = await loadWageLookup();
    const rows: (typeof schema.companyShokuseiRatios.$inferInsert)[] = [];
    const skipped: string[] = [];
    const decidedAt = new Date();
    for (const s of list) {
      const input = await loadShokuseiPlInput(s.id, periodId, { wageOf });
      const labor = laborBudget({ basis: input.basis, ratioBudget: shokuseiBudget(input), logs: input.logs, shokuseiId: s.id });
      if (labor === null) {
        skipped.push(`${s.name}（報酬が未登録）`);
        continue;
      }
      if (labor.total === 0) {
        skipped.push(`${s.name}（予算が 0）`);
        continue;
      }
      if (labor.byCompany.reduce((sum, c) => sum + c.budget, 0) !== labor.total) {
        skipped.push(`${s.name}（ログも担当表も無く、会社に分けられない）`);
        continue;
      }
      let decided;
      try {
        decided = decideCompanyRatios({ labor, salesBudgetByCompany: new Map(input.companies.map((c) => [c.id, c.salesBudget])) });
      } catch {
        skipped.push(`${s.name}（売上予算に比べて額が大きすぎ、比率にできない会社がある）`);
        continue;
      }
      for (const r of decided) {
        rows.push({
          periodId,
          shokuseiId: s.id,
          companyId: r.companyId,
          ratioPct: r.ratioPct === null ? null : r.ratioPct.toFixed(RATIO_SCALE),
          fixedAmount: r.fixedAmount,
          decidedAt,
          decidedBy: actor.id,
        });
      }
    }
    await db.transaction(async (tx) => {
      await tx.delete(schema.companyShokuseiRatios).where(eq(schema.companyShokuseiRatios.periodId, periodId));
      if (rows.length > 0) await tx.insert(schema.companyShokuseiRatios).values(rows);
    });
    revalidatePath("/pl");
    const decidedCount = list.length - skipped.length;
    return `${decidedCount} 職制の比率を決めました${skipped.length > 0 ? `。決めなかった職制：${skipped.join("、")}` : ""}`;
  });
}

// ─── 職制と単価 ───────────────────────────────────────────────────────

export async function saveShokusei(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return run(async () => {
    const shokuseiId = v.optionalInt(fd, "id", "id", { min: 1 });
    const periodId = v.id(fd, "periodId", "期");
    await assertPeriod(periodId);
    const code = v.text(fd, "code", "コード", { max: 16 });
    if (!/^[a-z][a-z0-9]{0,15}$/.test(code)) throw new v.ValidationError("コードは英小文字と数字で入力してください（例: pr）");
    const values = {
      code,
      name: v.text(fd, "name", "名前", { max: 40 }),
      sortOrder: v.int(fd, "sortOrder", "並び順", { min: 0, max: 100000 }),
      archivedAt: v.bool(fd, "archived") ? new Date() : null,
    };
    const hourlyRate = v.int(fd, "hourlyRate", "社内外注の単価", { min: 0, max: 1_000_000 });
    // 色（職制の色。lib/org/colors.ts）。欄が無いフォーム（追加）は今の色のまま
    const color = fd.has("color") ? { color: parseShokuseiColor(fd.get("color")) } : {};
    // Notion に写すか（lib/notion）。欄のある一覧の行だけ（notionField の印）。追加では写さない
    const notion = fd.has("notionField") ? { notionSync: v.bool(fd, "notionSync") } : {};

    await db.transaction(async (tx) => {
      let sid: number;
      if (shokuseiId) {
        const [cur] = await tx.select().from(schema.shokusei).where(eq(schema.shokusei.id, shokuseiId));
        if (!cur) throw new v.ValidationError("職制が見つかりません");
        // アーカイブ日時は、すでにアーカイブ済みならそのまま
        const archivedAt = values.archivedAt ? (cur.archivedAt ?? values.archivedAt) : null;
        await tx.update(schema.shokusei).set({ ...values, ...color, ...notion, archivedAt }).where(eq(schema.shokusei.id, shokuseiId));
        sid = shokuseiId;
      } else {
        const [row] = await tx.insert(schema.shokusei).values({ ...values, ...color }).returning({ id: schema.shokusei.id });
        sid = row.id;
      }
      await tx
        .insert(schema.shokuseiRates)
        .values({ shokuseiId: sid, periodId, hourlyRate })
        .onConflictDoUpdate({
          target: [schema.shokuseiRates.shokuseiId, schema.shokuseiRates.periodId],
          set: { hourlyRate },
        });
    });
    await applyGlobalOrder("shokusei", periodId); // 覚えている並び（名前順など）に新しい行・変えた値を合わせる
    return shokuseiId ? "職制を保存しました" : "職制を追加しました";
  });
}

/** 職制の色の入力。"default"（色なし）か色のキーだけ。それ以外は弾く。 */
function parseShokuseiColor(raw: FormDataEntryValue | null): string {
  if (raw === SHOKUSEI_COLOR_DEFAULT) return SHOKUSEI_COLOR_DEFAULT;
  if (isOrgColorKey(raw)) return raw;
  throw new v.ValidationError("色を一覧から選んでください");
}

// ─── 会社と売上予算 ───────────────────────────────────────────────────

export async function saveCompany(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return run(async () => {
    const companyId = v.optionalInt(fd, "id", "id", { min: 1 });
    const periodId = v.id(fd, "periodId", "期");
    await assertPeriod(periodId);
    const values = {
      name: v.text(fd, "name", "会社名", { max: 60 }),
      businessType: v.oneOf(fd, "businessType", "業態", BUSINESS_TYPES),
      sortOrder: v.int(fd, "sortOrder", "並び順", { min: 0, max: 100000 }),
      archivedAt: v.bool(fd, "archived") ? new Date() : null,
    };
    const salesBudget = v.int(fd, "salesBudget", "売上予算", { min: 0, max: 2_000_000_000 });
    // 会社DB のタスク表。欄の無いフォームからの保存では変えない。空 = 会社DB を出さない。URL を貼られても ID だけを持つ
    const taskSheet = fd.has("taskSheetId") ? { taskSheetId: parseTaskSheetId(fd.get("taskSheetId")) } : {};

    await db.transaction(async (tx) => {
      let cid: number;
      if (companyId) {
        const [cur] = await tx.select().from(schema.companies).where(eq(schema.companies.id, companyId));
        if (!cur) throw new v.ValidationError("会社が見つかりません");
        const archivedAt = values.archivedAt ? (cur.archivedAt ?? values.archivedAt) : null;
        await tx.update(schema.companies).set({ ...values, ...taskSheet, archivedAt }).where(eq(schema.companies.id, companyId));
        cid = companyId;
      } else {
        const [row] = await tx.insert(schema.companies).values({ ...values, ...taskSheet }).returning({ id: schema.companies.id });
        cid = row.id;
      }
      await tx
        .insert(schema.companyBudgets)
        .values({ companyId: cid, periodId, salesBudget })
        .onConflictDoUpdate({
          target: [schema.companyBudgets.companyId, schema.companyBudgets.periodId],
          set: { salesBudget },
        });
    });
    await applyGlobalOrder("companies", periodId);
    return companyId ? "会社を保存しました" : "会社を追加しました";
  });
}

/**
 * 会社DB の並び・見られる職制・職制が無いときの職制（1 社分）。見られる職制は何も選ばなければ社員は全員（lib/authz の company.view）。
 * 職制が無いときの職制は、次の読み込みから職制の書かれていないプロジェクトに入る。選べるのはアーカイブしていない職制だけ。
 */
export async function saveCompanyDb(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return run(async () => {
    const companyId = v.id(fd, "id", "会社");
    const dbSortOrder = v.int(fd, "dbSortOrder", "会社DB の並び", { min: 0, max: 100000 });
    const viewers = v.idList(fd, "viewerShokuseiIds", "見られる職制");
    const defaultShokuseiId = v.optionalInt(fd, "defaultShokuseiId", "職制が無いときの職制", { min: 1 });
    const checkIds = [...new Set([...viewers, ...(defaultShokuseiId === null ? [] : [defaultShokuseiId])])];
    if (checkIds.length > 0) {
      const found = await db
        .select({ id: schema.shokusei.id })
        .from(schema.shokusei)
        .where(and(inArray(schema.shokusei.id, checkIds), isNull(schema.shokusei.archivedAt)));
      if (found.length !== checkIds.length) throw new v.ValidationError("職制は一覧から選んでください");
    }
    const [cur] = await db.select({ id: schema.companies.id }).from(schema.companies).where(eq(schema.companies.id, companyId));
    if (!cur) throw new v.ValidationError("会社が見つかりません");
    await db
      .update(schema.companies)
      .set({ dbSortOrder, dbViewerShokuseiIds: viewers.sort((a, b) => a - b), dbDefaultShokuseiId: defaultShokuseiId })
      .where(eq(schema.companies.id, companyId));
    revalidatePath("/", "layout");
    return "会社DB の設定を保存しました";
  });
}

/** タスク表のスプレッドシート ID の欄：空 → null、ID か URL → ID、それ以外は入力エラー。 */
function parseTaskSheetId(raw: FormDataEntryValue | null): string | null {
  const s = typeof raw === "string" ? raw.trim() : "";
  if (s === "") return null;
  if (s.length > 500) throw new v.ValidationError("タスク表のスプレッドシート ID が長すぎます");
  const id = parseSpreadsheetId(s);
  if (id === null) throw new v.ValidationError("タスク表のスプレッドシート ID の形が正しくありません（スプレッドシートの URL か ID を貼ってください）");
  return id;
}

/**
 * 会社の月ごとの売上の実績（選んでいる期の 6 か月、1 社分）。代行（会社の売上 × 率）の元。
 * 欄ごとに：数字 = その月の実績（0 も入れた値）、空 = 未入力に戻す（行を消す）。期の月以外は受け付けない。
 */
export async function saveCompanySalesActuals(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return run(async (actor) => {
    const companyId = v.id(fd, "companyId", "会社");
    const periodId = v.id(fd, "periodId", "期");
    const [period] = await db.select().from(schema.periods).where(eq(schema.periods.id, periodId));
    if (!period) throw new v.ValidationError("期が見つかりません");
    const [company] = await db.select({ id: schema.companies.id }).from(schema.companies).where(eq(schema.companies.id, companyId));
    if (!company) throw new v.ValidationError("会社が見つかりません");
    const months = periodMonths(period.startDate, period.endDate);
    const values = months.map((month) => {
      const name = `m_${month}`;
      const raw = fd.get(name);
      if (raw === null || (typeof raw === "string" && raw.trim() === "")) return { month, amount: null };
      return { month, amount: v.int(fd, name, `${month} の売上の実績`, { min: 0, max: 2_000_000_000 }) };
    });
    await db.transaction(async (tx) => {
      for (const { month, amount } of values) {
        const day = `${month}-01`;
        if (amount === null) {
          await tx
            .delete(schema.companySalesActuals)
            .where(and(eq(schema.companySalesActuals.companyId, companyId), eq(schema.companySalesActuals.month, day)));
          continue;
        }
        await tx
          .insert(schema.companySalesActuals)
          .values({ companyId, month: day, amount, createdBy: actor.id })
          .onConflictDoUpdate({
            target: [schema.companySalesActuals.companyId, schema.companySalesActuals.month],
            set: { amount, createdBy: actor.id, updatedAt: new Date() },
          });
      }
    });
    return "売上の実績を保存しました";
  });
}

// ─── ブランド・プロジェクト（会社の下の 1 段） ─────────────────────────

export async function saveBrand(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return run(async () => {
    const brandId = v.optionalInt(fd, "id", "id", { min: 1 });
    const values = {
      companyId: v.id(fd, "companyId", "会社"),
      name: v.text(fd, "name", "ブランド名", { max: 60 }),
      sortOrder: v.int(fd, "sortOrder", "並び順", { min: 0, max: 100000 }),
      archivedAt: v.bool(fd, "archived") ? new Date() : null,
    };

    await db.transaction(async (tx) => {
      const [company] = await tx
        .select({ id: schema.companies.id, archivedAt: schema.companies.archivedAt })
        .from(schema.companies)
        .where(eq(schema.companies.id, values.companyId));
      if (!company) throw new v.ValidationError("会社が見つかりません");

      if (brandId) {
        const [cur] = await tx.select().from(schema.brands).where(eq(schema.brands.id, brandId));
        if (!cur) throw new v.ValidationError("ブランドが見つかりません");
        if (cur.companyId !== values.companyId) {
          if (company.archivedAt !== null) throw new v.ValidationError("アーカイブした会社には移せません");
          // プロジェクトのブランドは会社のものだけ（lib/brand-rule.ts）。使われているブランドの会社は変えない
          const [used] = await tx
            .select({ id: schema.projects.id })
            .from(schema.projects)
            .where(eq(schema.projects.brandId, brandId))
            .limit(1);
          if (used) throw new v.ValidationError("このブランドを使っているプロジェクトがあるので、会社は変えられません");
        }
        const archivedAt = values.archivedAt ? (cur.archivedAt ?? values.archivedAt) : null;
        await tx.update(schema.brands).set({ ...values, archivedAt }).where(eq(schema.brands.id, brandId));
      } else {
        if (company.archivedAt !== null) throw new v.ValidationError("アーカイブした会社には追加できません");
        await tx.insert(schema.brands).values(values);
      }
    });
    return brandId ? "ブランドを保存しました" : "ブランドを追加しました";
  });
}

// ─── 業態比率 ─────────────────────────────────────────────────────────

/** 表全体（職制 × 業態）を一度に保存する。項目名は r_<業態>_<職制id> / m_<業態>_<職制id>。 */
export async function saveRatios(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return run(async () => {
    const periodId = v.id(fd, "periodId", "期");
    await assertPeriod(periodId);
    const shokuseiRows = await db.select({ id: schema.shokusei.id, name: schema.shokusei.name }).from(schema.shokusei);

    // 知らない項目名が来たら拒否する
    const known = new Set<string>(["periodId"]);
    const rows: (typeof schema.ratios.$inferInsert)[] = [];
    for (const s of shokuseiRows) {
      for (const type of BUSINESS_TYPES) {
        const rKey = `r_${type}_${s.id}`;
        const mKey = `m_${type}_${s.id}`;
        known.add(rKey);
        known.add(mKey);
        if (!fd.has(rKey) && !fd.has(mKey)) continue;
        const ratioPct = v.decimal(fd, rKey, `${s.name}の比率`, { min: 0, max: 100, scale: 2 });
        const mediaPct = v.decimal(fd, mKey, `${s.name}の媒体費`, { min: 0, max: 100, scale: 2 });
        if (Number(mediaPct) > Number(ratioPct)) {
          throw new v.ValidationError(`${s.name}の媒体費は比率の内数です（比率以下にしてください）`);
        }
        rows.push({ businessType: type, shokuseiId: s.id, periodId, ratioPct, mediaPct });
      }
    }
    for (const key of fd.keys()) {
      if (!key.startsWith("$") && !known.has(key)) throw new v.ValidationError(`知らない項目があります（${key}）`);
    }
    if (rows.length === 0) throw new v.ValidationError("保存する比率がありません");

    await db.transaction(async (tx) => {
      for (const r of rows) {
        await tx
          .insert(schema.ratios)
          .values(r)
          .onConflictDoUpdate({
            target: [schema.ratios.businessType, schema.ratios.shokuseiId, schema.ratios.periodId],
            set: { ratioPct: r.ratioPct, mediaPct: r.mediaPct },
          });
      }
    });
    return `業態比率を保存しました（${rows.length} 件）`;
  });
}

// ─── 担当表 ───────────────────────────────────────────────────────────

export async function saveAssignment(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return run(async () => {
    const assignmentId = v.optionalInt(fd, "id", "id", { min: 1 });
    const periodId = v.id(fd, "periodId", "期");
    await assertPeriod(periodId);
    const values = {
      periodId,
      shokuseiId: v.id(fd, "shokuseiId", "職制"),
      companyId: v.id(fd, "companyId", "会社"),
      startMonth: v.int(fd, "startMonth", "開始月", { min: 1, max: 6 }),
      endMonth: v.int(fd, "endMonth", "終了月", { min: 1, max: 6 }),
    };
    if (values.startMonth > values.endMonth) throw new v.ValidationError("終了月は開始月以降にしてください");
    if (assignmentId) {
      const r = await db.update(schema.assignments).set(values).where(eq(schema.assignments.id, assignmentId)).returning();
      if (r.length === 0) throw new v.ValidationError("担当が見つかりません");
      return "担当を保存しました";
    }
    await db.insert(schema.assignments).values(values);
    return "担当を追加しました";
  });
}

export async function deleteAssignment(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return run(async () => {
    const assignmentId = v.id(fd, "id", "id");
    const r = await db.delete(schema.assignments).where(eq(schema.assignments.id, assignmentId)).returning();
    if (r.length === 0) throw new v.ValidationError("担当が見つかりません");
    return "担当を外しました";
  });
}

// ─── メンバー ─────────────────────────────────────────────────────────

export async function saveMember(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return run(async (actor) => {
    const memberId = v.optionalInt(fd, "id", "id", { min: 1 });
    const role = v.oneOf(fd, "role", "役割", ROLES);
    const primaryShokuseiId = v.optionalInt(fd, "primaryShokuseiId", "主な職制", { min: 1 });
    const extraIds = v.idList(fd, "extraShokuseiIds", "兼務").filter((x) => x !== primaryShokuseiId);
    const leadMemberId = v.optionalInt(fd, "leadMemberId", "上長", { min: 1 });
    const archived = v.bool(fd, "archived");
    const isAdmin = v.bool(fd, "isAdmin");
    const isOwner = v.bool(fd, "isOwner");
    const canCreateProject = v.bool(fd, "canCreateProject");
    const isBackoffice = v.bool(fd, "isBackoffice");
    const slackUserId = v.optionalText(fd, "slackUserId", "Slack のユーザー ID", { max: 40 })?.toUpperCase() ?? null;
    if (slackUserId !== null && !/^[UW][A-Z0-9]{2,39}$/.test(slackUserId)) {
      throw new v.ValidationError("Slack のユーザー ID は U から始まる英数字で入れてください");
    }
    const newPassword = v.optionalText(fd, "newPassword", "パスワード", { max: 200 });
    // 外部の人（外部コンサル・派遣・業務委託）：Google ログインのメール・有効期限・見てよい職制DB と会社DB（docs/spec.md §3「外部」）
    const isExternal = v.bool(fd, "isExternal");
    const externalExpiresOn = isExternal && fd.get("externalExpiresOn") ? v.isoDate(fd, "externalExpiresOn", "有効期限") : null;
    const externalShokuseiIds = isExternal ? v.idList(fd, "externalShokuseiIds", "見てよい職制DB") : [];
    const externalCompanyIds = isExternal ? v.idList(fd, "externalCompanyIds", "見てよい会社DB") : [];
    const values = {
      name: v.text(fd, "name", "名前", { max: 40 }),
      // Google ログインはメールで本人を照合するので、小文字にそろえて保存する（DB も lower(email) で一意）
      email: v.optionalText(fd, "email", "メール", { max: 200 })?.toLowerCase() ?? null,
      role,
      isAdmin,
      isOwner,
      canCreateProject,
      isBackoffice,
      slackUserId: isExternal ? null : slackUserId, // 外部の人には Slack で知らせない
      primaryShokuseiId,
      leadMemberId,
      sortOrder: v.int(fd, "sortOrder", "並び順", { min: 0, max: 100000 }),
      isExternal,
      externalExpiresOn,
    };
    if (memberId && leadMemberId === memberId) throw new v.ValidationError("自分を上長にはできません");
    const others = await db
      .select({ id: schema.members.id, name: schema.members.name, email: schema.members.email, isExternal: schema.members.isExternal, leadMemberId: schema.members.leadMemberId, archivedAt: schema.members.archivedAt })
      .from(schema.members);
    const externalError = externalMemberError(
      { id: memberId, ...values, extraShokuseiIds: extraIds, externalShokuseiIds, externalCompanyIds },
      others,
    );
    if (externalError) throw new v.ValidationError(externalError);
    // メールの形・人のページの URL（/<handle>）の重なり（lib/members/identity.ts。入退社からの登録と同じ決まり）。
    // 外部の人は人のページを持たないので、URL の重なりは社員どうしだけで見る（外部の人はメールの形と同じメールの人だけ）
    if (values.email) {
      const err = isExternal
        ? externalEmailError(values.email, others, memberId)
        : memberEmailError(values.email, others.filter((o) => !o.isExternal), memberId);
      if (err) throw new v.ValidationError(err);
    }
    if (newPassword !== null) {
      const pwErr = validateNewPassword(newPassword);
      if (pwErr) throw new v.ValidationError(pwErr);
    } else if (!memberId && !isExternal) {
      throw new v.ValidationError("新しいメンバーには初期パスワードを入れてください");
    }

    await db.transaction(async (tx) => {
      let mid: number;
      if (memberId) {
        const [cur] = await tx.select().from(schema.members).where(eq(schema.members.id, memberId));
        if (!cur) throw new v.ValidationError("メンバーが見つかりません");
        const archivedAt = archived ? (cur.archivedAt ?? new Date()) : null;
        // メールが変わったら、前のメールの人として持っていた Google カレンダーの接続とログイン中のセッションを捨てる
        // （別の人のメールに付け替えたとき、前の人の予定やセッションが新しい人に渡らないように）
        const emailChanged = (cur.email ?? null) !== values.email;
        await tx
          .update(schema.members)
          .set({ ...values, archivedAt, ...(emailChanged ? { googleRefreshToken: null } : {}) })
          .where(eq(schema.members.id, memberId));
        if (emailChanged) await tx.delete(schema.sessions).where(eq(schema.sessions.memberId, memberId));
        mid = memberId;
      } else {
        const [row] = await tx
          .insert(schema.members)
          // 外部の人は Google でログインするので、パスワードを入れなければ誰も知らない値にしておく
          .values({ ...values, passwordHash: hashPassword(newPassword ?? crypto.randomBytes(32).toString("base64url")), archivedAt: archived ? new Date() : null })
          .returning({ id: schema.members.id });
        mid = row.id;
      }
      await tx.delete(schema.memberShokusei).where(eq(schema.memberShokusei.memberId, mid));
      if (extraIds.length > 0) {
        await tx.insert(schema.memberShokusei).values(extraIds.map((shokuseiId) => ({ memberId: mid, shokuseiId })));
      }
      // 外部の人が見てよい職制DB・会社DB（社員なら空にする）
      await tx.delete(schema.externalAccess).where(eq(schema.externalAccess.memberId, mid));
      const access = [
        ...externalShokuseiIds.map((shokuseiId) => ({ memberId: mid, shokuseiId, companyId: null })),
        ...externalCompanyIds.map((companyId) => ({ memberId: mid, shokuseiId: null, companyId })),
      ];
      if (access.length > 0) await tx.insert(schema.externalAccess).values(access);
      // 社員台帳（入退社）とそろえる：名前・メールはここが持ち主なので社員に写す。在籍中の社員のメンバーには社員がいつも 1 人いる
      // （新しい人・アーカイブを戻した人で社員がいなければ作る）。アーカイブしても社員の在籍状況は変えない（退職は入退社の手続きで）。
      // 外部の人は社員ではないので社員台帳に作らない（ひも付いていれば名前・メールだけそろえる）
      if (archived || isExternal) await syncMemberPair(tx, mid);
      else await ensureMemberPerson(tx, mid, actor);
      // 管理者が 0 人になると誰もマスタを直せなくなるので止める
      await assertAdminRemains(tx, "管理者が 1 人もいなくなるため保存できません");
    });
    if (memberId && newPassword !== null) await setMemberPassword(memberId, newPassword);
    await applyGlobalOrder("members");
    return memberId ? (newPassword ? "メンバーを保存し、パスワードを再設定しました" : "メンバーを保存しました") : "メンバーを追加しました";
  });
}

// ─── 表の並び ─────────────────────────────────────────────────────────

/**
 * 見出しを押したとき：その列で並べ替えて覚える（同じ列なら向きを反転）。全員で共有。
 * 職制・会社・メンバーは sort_order も振り直す（サイドバー・選択肢などの並びもそろう）。
 */
export async function setAdminSort(input: { table: unknown; column: unknown; periodId: unknown }): Promise<ActionResult> {
  return run(async () => {
    if (!isAdminTable(input.table)) throw new v.ValidationError("表が正しくありません");
    const table = input.table;
    if (!isAdminColumn(table, input.column)) throw new v.ValidationError("列が正しくありません");
    const periodId = typeof input.periodId === "number" && Number.isInteger(input.periodId) && input.periodId > 0 ? input.periodId : null;
    await withSortLock(table, async (tx) => {
      const [row] = await tx.select().from(schema.tableSorts).where(eq(schema.tableSorts.tableKey, table)).limit(1);
      const next = nextAdminSort(table, parseSort(table, row), input.column as string);
      await tx
        .insert(schema.tableSorts)
        .values({ tableKey: table, columnKey: next.column, dir: next.dir })
        .onConflictDoUpdate({ target: schema.tableSorts.tableKey, set: { columnKey: next.column, dir: next.dir, updatedAt: new Date() } });
    });
    await applyGlobalOrder(table, periodId);
    revalidatePath("/", "layout");
    return "並びを保存しました";
  });
}

// ─── 勤務ルール ─────────────────────────────────────────────────────────
// 時給（実際の給与 ÷ 月の時間）と残業の割増に使う。適用開始日ごとに 1 行（同じ日は 1 つだけ）。

export async function saveWorkRule(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return run(async () => {
    const ruleId = v.optionalInt(fd, "id", "id", { min: 1 });
    const values = parseWorkRule(fd);
    if (ruleId) {
      const r = await db.update(schema.workRules).set(values).where(eq(schema.workRules.id, ruleId)).returning({ id: schema.workRules.id });
      if (r.length === 0) throw new v.ValidationError("勤務ルールが見つかりません");
      return "保存しました";
    }
    await db.insert(schema.workRules).values(values);
    return "追加しました";
  });
}

export async function deleteWorkRule(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return run(async () => {
    const ruleId = v.id(fd, "id", "id");
    const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(schema.workRules);
    if (n <= 1) throw new v.ValidationError("勤務ルールが 1 つも無くなると時給が出せません。先に別のルールを追加してください");
    const r = await db.delete(schema.workRules).where(eq(schema.workRules.id, ruleId)).returning({ id: schema.workRules.id });
    if (r.length === 0) throw new v.ValidationError("勤務ルールが見つかりません");
    return "削除しました";
  });
}

// ─── 1 人あたりの費用 ─────────────────────────────────────────────────────
// 全員に掛かるツールなどの月額。名前ごとに適用開始日から効く（やめるときは 0 の行を足す）。人件費に入り、法定福利費は掛けない。

const PER_HEAD_NAME_MAX = 40;
const PER_HEAD_AMOUNT_MAX = 10_000_000;

export async function savePerHeadCost(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return run(async () => {
    const rowId = v.optionalInt(fd, "id", "id", { min: 1 });
    const values = {
      name: v.text(fd, "name", "名前", { max: PER_HEAD_NAME_MAX }),
      effectiveOn: v.isoDate(fd, "effectiveOn", "適用開始日"),
      monthlyAmount: v.int(fd, "monthlyAmount", "月額", { min: 0, max: PER_HEAD_AMOUNT_MAX }),
    };
    if (rowId) {
      const r = await db.update(schema.perHeadCosts).set(values).where(eq(schema.perHeadCosts.id, rowId)).returning({ id: schema.perHeadCosts.id });
      if (r.length === 0) throw new v.ValidationError("1 人あたりの費用の行が見つかりません");
      revalidatePath("/", "layout");
      return "保存しました";
    }
    await db.insert(schema.perHeadCosts).values(values);
    revalidatePath("/", "layout");
    return "追加しました";
  });
}

export async function deletePerHeadCost(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return run(async () => {
    const rowId = v.id(fd, "id", "id");
    const r = await db.delete(schema.perHeadCosts).where(eq(schema.perHeadCosts.id, rowId)).returning({ id: schema.perHeadCosts.id });
    if (r.length === 0) throw new v.ValidationError("1 人あたりの費用の行が見つかりません");
    revalidatePath("/", "layout");
    return "削除しました";
  });
}
