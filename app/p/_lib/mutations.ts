/**
 * 段階 2 の保存処理（サーバ専用）。Route Handler / Server Action から呼ぶ。
 * どの関数も、先頭で対象を読み → assertCan（拒否 403）→ 入力検証（lib/validate、未知の値は拒否）→ 保存、の順。
 */
import "server-only";
import { and, asc, eq, isNull, max, ne, sql } from "drizzle-orm";
import { forbidden, notFound } from "next/navigation";
import { db, schema } from "@/db/client";
import { syncProjectMembers } from "@/lib/projects/sync-members";
import { assertCan, can, type Actor } from "@/lib/authz";
import { todayIso } from "@/lib/dates";
import { PROJECT_STATUSES } from "@/lib/status";
import { taskStatusEnum, judgementEnum } from "@/db/schema";
import * as v from "@/lib/validate";
import { assertActiveMembers, assertKnownKeys, blockNoteBody, idArray, optionalDate, optionalUrl } from "./api";
import { loadProject, refOf, type ProjectWithMembers } from "./data";
import { taskPerms, taskRequester } from "./task-perms";
import { isItemIcon } from "@/lib/item-icons";
import { splitByHours } from "@/lib/pl/orders";
import {
  NO_ORDER_FIELDS,
  acceptBlockReason,
  orderResponseOf,
  pendingFields,
  receiveBlockReason,
  resetsOrderResponse,
  returnBlockReason,
} from "@/lib/order-response";
import { assertProjectBrand } from "@/lib/brand-rule";
import { deleteArchived } from "@/lib/archive-delete";
import { insertAgencyTemplate, isAgencyProject } from "./agency";
import type { AgencyTemplate } from "./agency-input";

const TASK_STATUSES = taskStatusEnum.enumValues;
const JUDGEMENTS = judgementEnum.enumValues;

async function projectOr404(id: number): Promise<ProjectWithMembers> {
  const p = await loadProject(id);
  if (!p) notFound();
  return p;
}

/** タスクと、そのプロジェクト・再依頼の親タスク（あれば）。権限は task-perms.ts の taskPerms で出す。 */
async function taskOr404(id: number) {
  const [row] = await db.select().from(schema.tasks).where(eq(schema.tasks.id, id)).limit(1);
  if (!row) notFound();
  const project = await projectOr404(row.projectId);
  let parent: typeof row | null = null;
  if (row.parentTaskId !== null) {
    [parent] = await db.select().from(schema.tasks).where(eq(schema.tasks.id, row.parentTaskId)).limit(1);
    if (!parent) throw new Error(`task ${id}: parent ${row.parentTaskId} not found`);
  }
  return { task: row, project, parent, requester: taskRequester(refOf(project), parent) };
}

async function hasReorders(taskId: number): Promise<boolean> {
  const [c] = await db.select({ id: schema.tasks.id }).from(schema.tasks).where(eq(schema.tasks.parentTaskId, taskId)).limit(1);
  return c !== undefined;
}

async function assertActiveShokusei(id: number) {
  const [s] = await db
    .select({ id: schema.shokusei.id })
    .from(schema.shokusei)
    .where(and(eq(schema.shokusei.id, id), isNull(schema.shokusei.archivedAt)));
  if (!s) throw new v.ValidationError("職制が見つかりません");
}

async function assertActiveCompany(id: number) {
  const [c] = await db
    .select({ id: schema.companies.id })
    .from(schema.companies)
    .where(and(eq(schema.companies.id, id), isNull(schema.companies.archivedAt)));
  if (!c) throw new v.ValidationError("会社が見つかりません");
}

/** 保存後の会社とブランドが合っているか（lib/brand-rule.ts）。ブランドはアーカイブも含めて読む。 */
async function assertBrandFits(companyId: number | null, brandId: number | null, previousBrandId: number | null) {
  if (brandId === null) return;
  const [brand] = await db
    .select({ id: schema.brands.id, companyId: schema.brands.companyId, archivedAt: schema.brands.archivedAt })
    .from(schema.brands)
    .where(eq(schema.brands.id, brandId))
    .limit(1);
  assertProjectBrand({ companyId, brandId, brand, previousBrandId });
}

function assertRange(start: string | null, end: string | null, label = "終了日") {
  if (start && end && start > end) throw new v.ValidationError(`${label}は開始日以降にしてください`);
}

// ─── プロジェクト ─────────────────────────────────────────────────────

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];


export async function createProject(
  actor: Actor,
  input: {
    shokuseiId: number;
    name: string;
    icon?: string | null;
    companyId: number | null;
    status: string;
    kgi?: string | null;
    ownerMemberId?: number | null;
    /** 代行のテンプレート（app/p/_lib/agency-input.ts）。null・省略はふつうのプロジェクト。 */
    agency?: AgencyTemplate | null;
  },
): Promise<number> {
  assertCan(actor, "project.create", { shokuseiId: input.shokuseiId });
  const agency = input.agency ?? null;
  // 代行の率は会社の売上・人の給与を推し量れるので、決められるのは管理者とその職制の職制長だけ（agency.manage）
  if (agency) assertCan(actor, "agency.manage", { shokuseiId: input.shokuseiId });
  await assertActiveShokusei(input.shokuseiId);
  if (input.companyId !== null) await assertActiveCompany(input.companyId);
  if (agency && input.companyId === null) throw new v.ValidationError("代行は相手の会社を選んでください");
  // 主（KGI を持つ人）は基本は上長。フォームが既定で上長を選ぶ。指定が無ければ作った人
  const ownerMemberId = input.ownerMemberId ?? actor.id;
  await assertActiveMembers([ownerMemberId]);
  const status = v.oneOf(input, "status", "ステータス", PROJECT_STATUSES.filter((s) => s !== "archived"));
  const icon = itemIcon({ icon: input.icon ?? null });
  return db.transaction(async (tx) => {
    const id = await insertProject(tx, {
      shokuseiId: input.shokuseiId,
      companyId: input.companyId,
      brandId: null,
      name: input.name,
      icon,
      status,
      kgi: input.kgi ?? null,
      budgetHours: null,
      startDate: agency?.startDate ?? null,
      endDate: agency?.endDate ?? null,
      createdBy: actor.id,
      ownerMemberId,
    });
    if (agency) await insertAgencyTemplate(tx, { projectId: id, shokuseiId: input.shokuseiId, template: agency, actorId: actor.id });
    return id;
  });
}

/**
 * プロジェクトの行を作る（職制 DB の新規作成と、提案を「始める」の両方がここを通る）。権限・入力の確認は呼ぶ側で済ませる。
 * 並び順は職制の最後。メンバーは決まり（主・担当。会社DB から受けたものは会社DB の担当も）で決まる（lib/projects/sync-members.ts）。
 */
export async function insertProject(
  tx: Tx,
  row: {
    shokuseiId: number;
    companyId: number | null;
    brandId: number | null;
    name: string;
    icon: string | null;
    status: (typeof PROJECT_STATUSES)[number];
    kgi: string | null;
    budgetHours: string | null;
    startDate: string | null;
    endDate: string | null;
    createdBy: number;
    ownerMemberId: number;
    /** 会社DB の PJ ID（会社DB から受けた仮想プロジェクトだけ。spec §11「職制DB とつなぐ」）。 */
    sheetPjId?: string | null;
  },
): Promise<number> {
  const [{ m }] = await tx
    .select({ m: max(schema.projects.sortOrder) })
    .from(schema.projects)
    .where(eq(schema.projects.shokuseiId, row.shokuseiId));
  const [inserted] = await tx
    .insert(schema.projects)
    .values({ ...row, sortOrder: (m ?? 0) + 10 })
    .returning({ id: schema.projects.id });
  await syncProjectMembers(tx, inserted.id);
  return inserted.id;
}

/** 新しいプロジェクト・提案の入力の確認（職制・会社・ブランドがアーカイブされていない、ブランドが会社のもの）。 */
export async function assertNewProjectTargets(input: { shokuseiId: number; companyId: number | null; brandId: number | null }) {
  await assertActiveShokusei(input.shokuseiId);
  if (input.companyId !== null) await assertActiveCompany(input.companyId);
  await assertBrandFits(input.companyId, input.brandId, null);
}

/** アイコン：null（なし）か lib/item-icons.ts の一覧のキー。 */
export function parseItemIcon(raw: unknown): string | null {
  return itemIcon({ icon: raw });
}

const PROJECT_KEYS = new Set([
  "name",
  "icon",
  "status",
  "companyId",
  "brandId",
  "shokuseiId",
  "startDate",
  "endDate",
  "kgi",
  "kgiMeasureAt",
  "kgiResult",
  "url",
  "progressNote",
  "isPrivate",
  "budgetHours",
  "ownerMemberId",
]);

/** 主も直せる項目（KGI と結果）。 */
const KGI_KEYS = new Set(["kgi", "kgiMeasureAt", "kgiResult"]);

/** アイコン：null（なし）か lib/item-icons.ts の一覧のキー。知らないキーは拒否する。 */
function itemIcon(src: Record<string, unknown>): string | null {
  const x = src.icon;
  if (x === null || x === "") return null;
  if (!isItemIcon(x)) throw new v.ValidationError("アイコンは一覧から選んでください");
  return x;
}

/** 会社DB とつながっている仮想プロジェクトか（spec §11「職制DB とつなぐ」）。 */
const isSheetLinked = (p: { sheetPjId: string | null; sheetUnlinkedAt: string | null; archivedAt: Date | null }) =>
  p.sheetPjId !== null && p.sheetUnlinkedAt === null && p.archivedAt === null;
/** つながっている間は会社DB に合わせる項目。 */
const SHEET_OWNED_PROJECT_KEYS = ["name", "startDate", "endDate", "companyId", "shokuseiId"] as const;
/** 同じ値の送り直し（フォームが全部送るとき）は止めない。 */
function sameProjectValue(p: ProjectWithMembers, k: (typeof SHEET_OWNED_PROJECT_KEYS)[number], raw: unknown): boolean {
  const cur = p[k];
  if (cur === null) return raw === null || raw === "";
  return String(cur) === String(raw);
}

/** 会社DB から来て、いま追いかけているオーダーか（担当・件名・開始・期日・受け手は会社DB に合わせる）。 */
const isSheetOrder = (t: { sheetTaskNo: string | null; sheetChangedAt: string | null }) => t.sheetTaskNo !== null && t.sheetChangedAt === null;
const SHEET_OWNED_TASK_KEYS = ["title", "assigneeMemberId", "startDate", "dueDate"] as const;
const SHEET_ORDER_MESSAGE = "会社DB から来たオーダーの担当・件名・開始・期日は会社DB に合わせます（直すのはスプレッドシート）";

/** プロパティの部分更新（来た項目だけ）。 */
export async function patchProject(actor: Actor, projectId: number, src: Record<string, unknown>) {
  const p = await projectOr404(projectId);
  assertKnownKeys(src, PROJECT_KEYS);
  // KGI・測る時期・結果だけの更新は主もできる（project.editKgi）。ほかの項目が 1 つでも混ざれば project.editProps
  const keys = Object.keys(src);
  if (keys.length > 0 && keys.every((k) => KGI_KEYS.has(k)) && !can(actor, "project.editProps", refOf(p))) {
    assertCan(actor, "project.editKgi", { shokuseiId: p.shokuseiId, ownerMemberId: p.ownerMemberId });
  } else {
    assertCan(actor, "project.editProps", refOf(p));
  }
  const has = (k: string) => Object.hasOwn(src, k);
  // 会社DB とつながっている間は、名前・期間・会社・職制は会社DB に合わせる（毎回の読み込みで上書きされ、職制・会社を変えると線が切れるため）
  if (isSheetLinked(p)) {
    const owned = SHEET_OWNED_PROJECT_KEYS.filter((k) => has(k) && !sameProjectValue(p, k, src[k]));
    if (owned.length > 0) throw new v.ValidationError("会社DB とつながっている間は、名前・期間・会社・職制は会社DB に合わせます（直すのはスプレッドシート）");
  }

  const set: Partial<typeof schema.projects.$inferInsert> = {};
  if (has("name")) set.name = v.text(src, "name", "プロジェクト名", { max: 200 });
  if (has("icon")) set.icon = itemIcon(src);
  if (has("status")) {
    const status = v.oneOf(src, "status", "ステータス", PROJECT_STATUSES);
    if (status === "archived" || p.status === "archived") assertCan(actor, "project.archive", refOf(p));
    set.status = status;
    set.archivedAt = status === "archived" ? (p.archivedAt ?? new Date()) : null;
    // つながっている仮想プロジェクトをアーカイブしたら線も外す（戻しても線は戻らない。会社DB から受け直す）
    if (status === "archived" && isSheetLinked(p)) set.sheetUnlinkedAt = todayIso();
  }
  // 代行の相手はプロジェクトの会社。代行のあいだは会社を空にできず、職制も移せない（代行売上が職制と会社から外れないように）
  const agency = has("companyId") || has("shokuseiId") ? await isAgencyProject(db, projectId) : false;
  if (has("companyId")) {
    const companyId = v.optionalInt(src, "companyId", "会社", { min: 1 });
    if (companyId !== null) await assertActiveCompany(companyId);
    if (agency && companyId === null) throw new v.ValidationError("代行のプロジェクトは会社を空にできません（代行の相手の会社です）");
    set.companyId = companyId;
  }
  if (has("brandId")) set.brandId = v.optionalInt(src, "brandId", "ブランド", { min: 1 });
  // 会社かブランドが変わるときは、保存後の組み合わせで確かめる（会社を変えて今のブランドが合わなくなるときも拒否）
  if (has("companyId") || has("brandId")) {
    await assertBrandFits(
      set.companyId !== undefined ? set.companyId : p.companyId,
      set.brandId !== undefined ? set.brandId : p.brandId,
      p.brandId,
    );
  }
  if (has("shokuseiId")) {
    const shokuseiId = v.id(src, "shokuseiId", "職制");
    if (shokuseiId !== p.shokuseiId) {
      if (agency) throw new v.ValidationError("代行のプロジェクトはほかの職制に移せません（代行売上はこの職制の収入です）");
      await assertActiveShokusei(shokuseiId);
      assertCan(actor, "project.create", { shokuseiId }); // 移す先の職制にも作れる人だけ
      const [clash] = await db
        .select({ id: schema.tasks.id })
        .from(schema.tasks)
        .where(
          and(
            eq(schema.tasks.projectId, projectId),
            isNull(schema.tasks.parentTaskId),
            eq(schema.tasks.receiverShokuseiId, shokuseiId),
          ),
        )
        .limit(1);
      if (clash) throw new v.ValidationError("移す先の職制に頼んでいるタスクがあります。先に依頼を取り消してください");
    }
    set.shokuseiId = shokuseiId;
  }
  if (has("startDate")) set.startDate = optionalDate(src, "startDate", "開始日");
  if (has("endDate")) set.endDate = optionalDate(src, "endDate", "終了日");
  assertRange(set.startDate !== undefined ? set.startDate : p.startDate, set.endDate !== undefined ? set.endDate : p.endDate);
  if (has("kgi")) set.kgi = v.optionalText(src, "kgi", "KGI", { max: 1000 });
  if (has("kgiMeasureAt")) set.kgiMeasureAt = optionalDate(src, "kgiMeasureAt", "測る時期");
  if (has("kgiResult")) set.kgiResult = v.optionalText(src, "kgiResult", "KGI の結果", { max: 1000 });
  if (has("url")) set.url = optionalUrl(src, "url", "URL");
  if (has("progressNote")) set.progressNote = v.optionalText(src, "progressNote", "進捗", { max: 2000 });
  if (has("isPrivate")) {
    if (typeof src.isPrivate !== "boolean") throw new v.ValidationError("非公開の値が正しくありません");
    set.isPrivate = src.isPrivate;
  }
  if (has("budgetHours")) {
    if (src.budgetHours === null || src.budgetHours === "") set.budgetHours = null;
    else {
      const hours = v.decimal(src, "budgetHours", "予算時間", { min: 0, max: 99999, scale: 1 });
      if ((Number(hours) * 2) % 1 !== 0) throw new v.ValidationError("予算時間は 0.5 刻みで入力してください");
      set.budgetHours = hours;
    }
  }
  if (has("ownerMemberId")) {
    const ownerMemberId = v.optionalInt(src, "ownerMemberId", "主", { min: 1 });
    if (ownerMemberId !== null) await assertActiveMembers([ownerMemberId]);
    set.ownerMemberId = ownerMemberId;
  }
  await db.transaction(async (tx) => {
    if (Object.keys(set).length > 0) {
      await tx.update(schema.projects).set({ ...set, updatedAt: new Date() }).where(eq(schema.projects.id, projectId));
    }
    // メンバーは主と担当で決まる（手では足し外ししない）。主・職制・線（アーカイブで外れる）が変わったら決め直す
    if (set.ownerMemberId !== undefined || set.shokuseiId !== undefined || set.sheetUnlinkedAt !== undefined) {
      await syncProjectMembers(tx, projectId);
    }
  });
  return { ok: true };
}

/**
 * アーカイブしたプロジェクトを消す（管理者と、その職制の職制長）。タスク・メンバー・議事録は一緒に消える。
 * ログ・社外支出があれば消さない（lib/archive-delete.ts）。
 */
export async function deleteProject(actor: Actor, projectId: number) {
  const p = await projectOr404(projectId);
  assertCan(actor, "project.delete", { shokuseiId: p.shokuseiId });
  await deleteArchived("project", projectId);
  return { ok: true };
}

export async function saveProjectBody(actor: Actor, projectId: number, src: Record<string, unknown>) {
  const p = await projectOr404(projectId);
  assertCan(actor, "project.editContent", refOf(p));
  assertKnownKeys(src, new Set(["body"]));
  const body = blockNoteBody(src);
  const now = new Date();
  await db.update(schema.projects).set({ body, updatedAt: now }).where(eq(schema.projects.id, projectId));
  return { ok: true, savedAt: now.toISOString() };
}

// ─── タスク ───────────────────────────────────────────────────────────

const TASK_CREATE_KEYS = new Set(["title", "icon", "assigneeMemberId", "startDate", "dueDate", "estimatedHours"]);

type NewTask = {
  title: string;
  icon: string | null;
  assigneeMemberId: number | null;
  startDate: string | null;
  dueDate: string | null;
  estimatedHours: string | null;
};

function parseNewTask(src: Record<string, unknown>): NewTask {
  assertKnownKeys(src, TASK_CREATE_KEYS);
  const t: NewTask = {
    title: v.text(src, "title", "タイトル", { max: 200 }),
    icon: src.icon === undefined ? null : itemIcon(src),
    assigneeMemberId: v.optionalInt(src, "assigneeMemberId", "担当", { min: 1 }),
    startDate: optionalDate(src, "startDate", "開始日"),
    dueDate: optionalDate(src, "dueDate", "締め切り"),
    estimatedHours:
      src.estimatedHours === null || src.estimatedHours === undefined || src.estimatedHours === ""
        ? null
        : v.decimal(src, "estimatedHours", "見込み時間", { min: 0, max: 9999, scale: 1 }),
  };
  assertRange(t.startDate, t.dueDate, "締め切り");
  return t;
}

async function insertTasks(projectId: number, items: NewTask[]): Promise<number[]> {
  const [project] = await db.select({ shokuseiId: schema.projects.shokuseiId }).from(schema.projects).where(eq(schema.projects.id, projectId));
  if (!project) throw new v.ValidationError("プロジェクトが見つかりません");
  await assertActiveMembers(
    items.map((i) => i.assigneeMemberId).filter((x): x is number => x !== null),
    { externalShokuseiId: project.shokuseiId },
  );
  return db.transaction(async (tx) => {
    const [{ m }] = await tx
      .select({ m: max(schema.tasks.sortOrder) })
      .from(schema.tasks)
      .where(eq(schema.tasks.projectId, projectId));
    let order = m ?? 0;
    const ids: number[] = [];
    for (const it of items) {
      order += 10;
      const [row] = await tx
        .insert(schema.tasks)
        .values({ projectId, ...it, sortOrder: order })
        .returning({ id: schema.tasks.id });
      ids.push(row.id);
    }
    await syncProjectMembers(tx, projectId);
    await tx.update(schema.projects).set({ updatedAt: new Date() }).where(eq(schema.projects.id, projectId));
    return ids;
  });
}

export async function createTask(actor: Actor, projectId: number, src: Record<string, unknown>) {
  const p = await projectOr404(projectId);
  assertCan(actor, "project.editContent", refOf(p));
  const [id] = await insertTasks(projectId, [parseNewTask(src)]);
  return { ok: true, id };
}

export async function reorderTasks(actor: Actor, projectId: number, src: Record<string, unknown>) {
  const p = await projectOr404(projectId);
  assertCan(actor, "project.editContent", refOf(p));
  assertKnownKeys(src, new Set(["ids"]));
  const ids = idArray(src, "ids", "並び順", { max: 1000 });
  const existing = await db
    .select({ id: schema.tasks.id })
    .from(schema.tasks)
    .where(and(eq(schema.tasks.projectId, projectId), isNull(schema.tasks.parentTaskId)))
    .orderBy(asc(schema.tasks.sortOrder));
  const known = new Set(existing.map((t) => t.id));
  if (ids.length !== known.size || ids.some((id) => !known.has(id))) {
    throw new v.ValidationError("並べ替えの対象がこのプロジェクトのタスクと一致しません。再読込してください");
  }
  await db.transaction(async (tx) => {
    for (const [i, id] of ids.entries()) {
      await tx.update(schema.tasks).set({ sortOrder: (i + 1) * 10 }).where(eq(schema.tasks.id, id));
    }
  });
  return { ok: true };
}

const TASK_KEYS = new Set([
  "title",
  "icon",
  "assigneeMemberId",
  "startDate",
  "dueDate",
  "status",
  "kpi",
  "estimatedHours",
  "judgement",
  "judgementReason",
]);

/** 受けたオーダーの受け手が変えられる項目（中身・判定・金額・検収は依頼元が持つ）。 */
const RECEIVED_TASK_KEYS = new Set(["assigneeMemberId", "startDate", "dueDate", "status", "estimatedHours"]);

export async function patchTask(actor: Actor, taskId: number, src: Record<string, unknown>) {
  const { task, project, parent } = await taskOr404(taskId);
  const perms = taskPerms(actor, refOf(project), task, parent);
  if (perms.own) {
    assertKnownKeys(src, TASK_KEYS);
  } else {
    // 受けたオーダーの受け手は、進行（担当・期間・状態・見込み時間）だけ更新できる
    if (!perms.work) forbidden();
    assertKnownKeys(src, RECEIVED_TASK_KEYS);
  }
  const has = (k: string) => Object.hasOwn(src, k);
  if (isSheetOrder(task) && SHEET_OWNED_TASK_KEYS.some((k) => has(k) && String(src[k] ?? "") !== String(task[k] ?? ""))) {
    throw new v.ValidationError(SHEET_ORDER_MESSAGE);
  }
  const set: Partial<typeof schema.tasks.$inferInsert> = {};
  if (has("title")) set.title = v.text(src, "title", "タイトル", { max: 200 });
  if (has("icon")) set.icon = itemIcon(src);
  if (has("assigneeMemberId")) {
    // 担当（個人）を決めるのは、受けたオーダーなら受け手の職制長（頼む側は職制に頼み、人は選ばない）
    if (!perms.assign) throw new v.ValidationError("担当を決められるのは受け手の職制の職制長です");
    const a = v.optionalInt(src, "assigneeMemberId", "担当", { min: 1 });
    if (a !== null) {
      // 自職制のタスクなら、見てよい職制DB にこのプロジェクトの職制がある外部の人も担当にできる（受けたオーダーは受け手の職制の人だけ）
      await assertActiveMembers([a], task.receiverShokuseiId === null ? { externalShokuseiId: project.shokuseiId } : {});
      if (task.receiverShokuseiId !== null) await assertMemberInShokusei(a, task.receiverShokuseiId);
    }
    set.assigneeMemberId = a;
  }
  if (has("startDate")) set.startDate = optionalDate(src, "startDate", "開始日");
  if (has("dueDate")) set.dueDate = optionalDate(src, "dueDate", "締め切り");
  assertRange(
    set.startDate !== undefined ? set.startDate : task.startDate,
    set.dueDate !== undefined ? set.dueDate : task.dueDate,
    "締め切り",
  );
  if (has("status")) {
    const status = v.oneOf(src, "status", "状態", TASK_STATUSES);
    // 中止は依頼元の判断（受けたオーダーの受け手は中止にできない。金額の約束が消えるため）
    if (status === "canceled" && task.status !== "canceled" && !perms.own) {
      throw new v.ValidationError("中止にできるのは依頼元だけです");
    }
    if (status === "canceled" && task.acceptedAt) throw new v.ValidationError("検収済みのタスクは中止にできません");
    set.status = status;
    // 完了にしたら完了日を今日に。完了から戻したら消す
    if (status === "done") set.completedAt = task.completedAt ?? todayIso();
    else set.completedAt = null;
  }
  if (has("kpi")) set.kpi = v.optionalText(src, "kpi", "KPI", { max: 1000 });
  if (has("estimatedHours")) {
    set.estimatedHours =
      src.estimatedHours === null || src.estimatedHours === ""
        ? null
        : v.decimal(src, "estimatedHours", "見込み時間", { min: 0, max: 9999, scale: 1 });
  }
  if (has("judgement")) {
    set.judgement = src.judgement === null || src.judgement === "" ? null : v.oneOf(src, "judgement", "判定", JUDGEMENTS);
  }
  if (has("judgementReason")) set.judgementReason = v.optionalText(src, "judgementReason", "判定の理由", { max: 1000 });
  if (Object.keys(set).length === 0) return { ok: true };
  // 依頼元が依頼の締め切りを変えたら、合意の中身が変わったので返事待ちに戻す（受け手が進行として変えたときは戻さない）
  if (
    perms.own &&
    set.dueDate !== undefined &&
    resetsOrderResponse(task, { receiverShokuseiId: task.receiverShokuseiId, orderAmount: task.orderAmount, dueDate: set.dueDate })
  ) {
    Object.assign(set, pendingFields(todayIso()));
  }
  await db.transaction(async (tx) => {
    await tx.update(schema.tasks).set({ ...set, updatedAt: new Date() }).where(eq(schema.tasks.id, taskId));
    // 自職制のタスクの担当はプロジェクトのメンバー（担当・状態の変更で決め直す。依頼の担当は受け手の職制なので入らない）
    await syncProjectMembers(tx, project.id);
  });
  return { ok: true };
}

export async function deleteTask(actor: Actor, taskId: number) {
  const { task, project, parent } = await taskOr404(taskId);
  if (!taskPerms(actor, refOf(project), task, parent).own) forbidden();
  if (task.acceptedAt) throw new v.ValidationError("検収済みのタスクは消せません");
  // 消しても次の読み込みでまた作られるので、やめるときは中止にする（中止したものは作り直さない）
  if (isSheetOrder(task)) throw new v.ValidationError("会社DB から来たオーダーは消せません。やめるときは状態を「中止」にしてください");
  if (await hasReorders(taskId)) throw new v.ValidationError("受け手が別の職制に再依頼しています。先に再依頼を消してもらってください");
  const [log] = await db.select({ id: schema.workLogs.id }).from(schema.workLogs).where(eq(schema.workLogs.taskId, taskId)).limit(1);
  if (log) throw new v.ValidationError("このタスクにはログがあるため消せません（状態を変えてください）");
  await db.transaction(async (tx) => {
    await tx.delete(schema.tasks).where(eq(schema.tasks.id, taskId));
    await syncProjectMembers(tx, project.id);
  });
  return { ok: true };
}

async function assertMemberInShokusei(memberId: number, shokuseiId: number) {
  const [m] = await db
    .select({ id: schema.members.id })
    .from(schema.members)
    .where(
      and(
        eq(schema.members.id, memberId),
        sql`(${schema.members.primaryShokuseiId} = ${shokuseiId} or exists (select 1 from member_shokusei ms where ms.member_id = ${schema.members.id} and ms.shokusei_id = ${shokuseiId}))`,
      ),
    )
    .limit(1);
  if (!m) throw new v.ValidationError("担当は受け手の職制のメンバーから選んでください");
}

/** 他の職制に頼む（受け手職制・担当・合意金額）。検収済みは変えられない。 */
export async function setTaskOrder(actor: Actor, taskId: number, src: Record<string, unknown>) {
  const { task, project, parent, requester } = await taskOr404(taskId);
  if (!taskPerms(actor, refOf(project), task, parent).own) forbidden();
  assertKnownKeys(src, new Set(["receiverShokuseiId", "orderAmount"]));
  if (task.acceptedAt) throw new v.ValidationError("検収済みのため依頼は変えられません");
  const receiverShokuseiId = v.id(src, "receiverShokuseiId", "受け手の職制");
  // 会社DB から来たオーダーは金額だけを決める（受け手は担当の職制で、会社DB に合わせる）
  if (isSheetOrder(task) && receiverShokuseiId !== task.receiverShokuseiId) throw new v.ValidationError(SHEET_ORDER_MESSAGE);
  if (receiverShokuseiId === requester) throw new v.ValidationError("受け手は依頼元と別の職制にしてください");
  if (receiverShokuseiId !== task.receiverShokuseiId && (await hasReorders(taskId))) {
    throw new v.ValidationError("受け手が別の職制に再依頼しているため、受け手は変えられません");
  }
  await assertActiveShokusei(receiverShokuseiId);
  // 頼む側は職制に頼む。担当は受け手の職制長が決める（同じ受け手のままなら今の担当を残し、受け手を変えたら外す）
  const assigneeMemberId = receiverShokuseiId === task.receiverShokuseiId ? task.assigneeMemberId : null;
  const orderAmount = v.int(src, "orderAmount", "合意金額", { min: 0, max: 2_000_000_000 });
  // 初めて頼んだとき・受け手か金額が変わったときは、受け手の返事を取り消して返事待ちにする（同じ中身の保存なら返事はそのまま）
  const reset = resetsOrderResponse(task, { receiverShokuseiId, orderAmount, dueDate: task.dueDate });
  await db.transaction(async (tx) => {
    await tx
      .update(schema.tasks)
      .set({ receiverShokuseiId, assigneeMemberId, orderAmount, ...(reset ? pendingFields(todayIso()) : {}), updatedAt: new Date() })
      .where(eq(schema.tasks.id, taskId));
    // 自職制のタスクを頼んだら、その担当はメンバーから外れる（オーダーの担当は受け手の職制）
    await syncProjectMembers(tx, project.id);
  });
  return { ok: true };
}

/**
 * 頼まれた依頼に返事をする（受け手の職制の職制長・上長、task.respondOrder）。
 * { response: "receive", assigneeMemberId? }：受ける。担当（個人）も一緒に決められる（task.assignReceived の人だけ）。
 * { response: "return", note }：相談する。ひとことは必須。返事待ちのものだけ。
 */
export async function respondOrder(actor: Actor, taskId: number, src: Record<string, unknown>) {
  const { task, project } = await taskOr404(taskId);
  if (task.receiverShokuseiId === null) throw new v.ValidationError("他の職制から頼まれたタスクだけ返事できます");
  assertCan(actor, "task.respondOrder", { receiverShokuseiId: task.receiverShokuseiId });
  assertCan(actor, "project.view", refOf(project));
  assertKnownKeys(src, new Set(["response", "note", "assigneeMemberId"]));
  const response = v.oneOf(src, "response", "返事", ["receive", "return"] as const);
  const today = todayIso();
  if (response === "receive") {
    const blocked = receiveBlockReason(task);
    if (blocked) throw new v.ValidationError(blocked);
    const set: Partial<typeof schema.tasks.$inferInsert> = { receivedAt: today, returnedAt: null, returnNote: null };
    if (Object.hasOwn(src, "assigneeMemberId") && src.assigneeMemberId !== null && src.assigneeMemberId !== "") {
      assertCan(actor, "task.assignReceived", { receiverShokuseiId: task.receiverShokuseiId });
      const a = v.id(src, "assigneeMemberId", "担当");
      await assertActiveMembers([a]);
      await assertMemberInShokusei(a, task.receiverShokuseiId);
      set.assigneeMemberId = a;
    }
    await updateOrderIfUnchanged(task, set);
    return { ok: true };
  }
  const blocked = returnBlockReason(task);
  if (blocked) throw new v.ValidationError(blocked);
  const note = v.text(src, "note", "相談したいこと", { max: 1000 });
  await updateOrderIfUnchanged(task, { returnedAt: today, returnNote: note, receivedAt: null });
  return { ok: true };
}

/**
 * 相談中の依頼を、中身を変えずにもう一度頼む（依頼元。話がついて中身はそのままのとき）。返事待ちに戻る。
 * 中身を変えるなら、金額・受け手・締め切りを変えれば返事待ちに戻る。
 */
export async function resendOrder(actor: Actor, taskId: number) {
  const { task, project, parent } = await taskOr404(taskId);
  if (!taskPerms(actor, refOf(project), task, parent).own) forbidden();
  if (orderResponseOf(task) !== "returned") throw new v.ValidationError("相談中の依頼だけ頼み直せます");
  if (task.status === "canceled") throw new v.ValidationError("中止した依頼は頼み直せません");
  await updateOrderIfUnchanged(task, pendingFields(todayIso()));
  return { ok: true };
}

/** 読んだときから返事・中身が変わっていなければ書く（同時に返事・変更があったら止めて読み直してもらう）。 */
async function updateOrderIfUnchanged(task: typeof schema.tasks.$inferSelect, set: Partial<typeof schema.tasks.$inferInsert>) {
  const same = (col: Parameters<typeof eq>[0], val: string | number | null) => (val === null ? isNull(col) : eq(col, val));
  const rows = await db
    .update(schema.tasks)
    .set({ ...set, updatedAt: new Date() })
    .where(
      and(
        eq(schema.tasks.id, task.id),
        same(schema.tasks.receiverShokuseiId, task.receiverShokuseiId),
        same(schema.tasks.orderAmount, task.orderAmount),
        same(schema.tasks.dueDate, task.dueDate),
        same(schema.tasks.receivedAt, task.receivedAt),
        same(schema.tasks.returnedAt, task.returnedAt),
        same(schema.tasks.acceptedAt, task.acceptedAt),
        ne(schema.tasks.status, "canceled"),
      ),
    )
    .returning({ id: schema.tasks.id });
  if (rows.length === 0) throw new v.ValidationError("この依頼はほかの人が変えました。読み直してください");
}

/** 依頼を取り消す（自職制内のタスクに戻す）。担当は依頼元のメンバーでなくなるので外す。 */
export async function cancelTaskOrder(actor: Actor, taskId: number) {
  const { task, project, parent } = await taskOr404(taskId);
  if (!taskPerms(actor, refOf(project), task, parent).own) forbidden();
  if (task.acceptedAt) throw new v.ValidationError("検収済みのため依頼は取り消せません");
  if (parent) throw new v.ValidationError("再依頼は取り消しではなく、行ごと消してください");
  if (isSheetOrder(task)) throw new v.ValidationError("会社DB から来たオーダーは取り消せません。やめるときは状態を「中止」にしてください");
  if (await hasReorders(taskId)) throw new v.ValidationError("受け手が別の職制に再依頼しています。先に再依頼を消してもらってください");
  await db.transaction(async (tx) => {
    await tx
      .update(schema.tasks)
      .set({ receiverShokuseiId: null, orderAmount: null, assigneeMemberId: null, ...NO_ORDER_FIELDS, updatedAt: new Date() })
      .where(eq(schema.tasks.id, taskId));
    await syncProjectMembers(tx, project.id);
  });
  return { ok: true };
}

/** 検収（依頼元職制の権限者）。accepted = false で取り消し。 */
export async function acceptTask(actor: Actor, taskId: number, accepted: boolean) {
  const { task, project, requester } = await taskOr404(taskId);
  assertCan(actor, "task.accept", { requesterShokuseiId: requester });
  assertCan(actor, "project.view", refOf(project));
  if (task.receiverShokuseiId === null) throw new v.ValidationError("他の職制に頼んだタスクだけ検収できます");
  if (accepted && task.orderAmount === null) throw new v.ValidationError("合意金額を入れてから検収してください");
  if (accepted && task.status === "canceled") throw new v.ValidationError("中止したタスクは検収できません");
  // 受け手が受けていないもの（返事待ち・相談中）は検収できない（だれの仕事か決まっていないため）
  const notReceived = accepted ? acceptBlockReason(task) : null;
  if (notReceived) throw new v.ValidationError(notReceived);
  await db
    .update(schema.tasks)
    .set({ acceptedAt: accepted ? todayIso() : null, updatedAt: new Date() })
    .where(eq(schema.tasks.id, taskId));
  return { ok: true };
}

/**
 * 再依頼：受けたオーダーの一部を別の職制に頼む（2 次受けが 3 次受けに頼む など）。
 * 親タスクの子として作り、依頼元 = 親の受け手。検収すると親の受け手の社内外注・この受け手の社内売上になる。
 */
const SPLIT_ROW_KEYS = new Set(["id", "title", "receiverShokuseiId", "estimatedHours", "kpi", "dueDate"]);

function splitHours(src: Record<string, unknown>, key: string, label: string): number {
  const h = Number(v.decimal(src, key, label, { min: 0, max: 9999, scale: 1 }));
  if ((h * 2) % 1 !== 0) throw new v.ValidationError(`${label}は 0.5 刻みで入力してください`);
  return h;
}

/**
 * 分担する（上から割る）：受けたオーダー（parent）を、受けた職制の自分の分と、別の職制への再依頼に分ける。
 * 金額は受けた額を見込み時間の比で割る（lib/pl の splitByHours。端数は受けた職制が持つ）。
 * 検収済み・中止の再依頼は割り直さず、検収済みの額を先に引く。担当（個人）は付けない（受け手の職制長が決める）。
 * 入力 { selfHours, rows: [{ id?, title, receiverShokuseiId, estimatedHours, kpi?, dueDate? }] }。id のある行は今の再依頼（見込みだけ変えられる）。
 */
export async function splitOrder(actor: Actor, parentTaskId: number, src: Record<string, unknown>) {
  const { task: parent, project, parent: grand } = await taskOr404(parentTaskId);
  if (!taskPerms(actor, refOf(project), parent, grand).reorder) forbidden();
  assertCan(actor, "project.view", refOf(project));
  if (parent.receiverShokuseiId === null) throw new v.ValidationError("他の職制から受けたタスクだけ分担できます");
  if (parent.orderAmount === null) throw new v.ValidationError("受けた額が決まっていないため分担できません（依頼元に金額を入れてもらってください）");
  if (parent.acceptedAt) throw new v.ValidationError("検収済みのオーダーは分担し直せません");
  // 分担（再依頼）は受けた仕事を分けること。まだ受けていないものは先に「受ける」
  if (orderResponseOf(parent) !== "received") throw new v.ValidationError("頼まれた依頼を受けてから分担してください");
  assertKnownKeys(src, new Set(["selfHours", "rows"]));
  const selfHours = splitHours(src, "selfHours", "自分の職制の見込み時間");
  if (!Array.isArray(src.rows) || src.rows.length > 30) throw new v.ValidationError("分担の行が正しくありません");

  const children = await db.select().from(schema.tasks).where(eq(schema.tasks.parentTaskId, parent.id));
  const fixed = children.filter((c) => c.acceptedAt !== null || c.status === "canceled");
  const open = children.filter((c) => !fixed.includes(c));
  const pool = parent.orderAmount - fixed.filter((c) => c.acceptedAt !== null).reduce((a, c) => a + (c.orderAmount ?? 0), 0);
  if (pool < 0) throw new v.ValidationError("検収済みの再依頼が受けた額を超えています");

  type Row = { id: number | null; title: string; receiverShokuseiId: number; hours: number; kpi: string | null; dueDate: string | null };
  const rows: Row[] = [];
  for (const raw of src.rows as unknown[]) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new v.ValidationError("分担の行が正しくありません");
    const r = raw as Record<string, unknown>;
    assertKnownKeys(r, SPLIT_ROW_KEYS);
    const id = r.id === undefined || r.id === null ? null : v.id(r, "id", "再依頼");
    const existing = id === null ? null : open.find((c) => c.id === id);
    if (id !== null && !existing) throw new v.ValidationError("分担し直せない行があります（検収済みか、もう無い）。再読込してください");
    const receiverShokuseiId = existing ? existing.receiverShokuseiId! : v.id(r, "receiverShokuseiId", "頼む職制");
    if (!existing) {
      if (receiverShokuseiId === parent.receiverShokuseiId) throw new v.ValidationError("自分の職制の分は「自分の職制の見込み」に入れてください");
      await assertActiveShokusei(receiverShokuseiId);
    }
    rows.push({
      id,
      title: existing ? existing.title : v.text(r, "title", "頼む中身", { max: 200 }),
      receiverShokuseiId,
      hours: splitHours(r, "estimatedHours", "見込み時間"),
      kpi: existing ? existing.kpi : v.optionalText(r, "kpi", "KPI", { max: 1000 }),
      dueDate: existing ? existing.dueDate : optionalDate(r, "dueDate", "締め切り"),
    });
  }
  const listed = new Set(rows.flatMap((r) => (r.id === null ? [] : [r.id])));
  if (open.some((c) => !listed.has(c.id))) throw new v.ValidationError("今の再依頼が全部そろっていません。再読込してください");

  const amounts = splitByHours(pool, [selfHours, ...rows.map((r) => r.hours)]);
  const today = todayIso();
  const ids = await db.transaction(async (tx) => {
    await tx.update(schema.tasks).set({ estimatedHours: String(selfHours), updatedAt: new Date() }).where(eq(schema.tasks.id, parent.id));
    const out: number[] = [];
    for (const [i, r] of rows.entries()) {
      const orderAmount = amounts[i + 1];
      if (r.id !== null) {
        // 再依頼の金額が変わったら、頼んだ先の返事を取り消して返事待ちにする（依頼元＝この職制が中身を変えたため）
        const before = open.find((c) => c.id === r.id)!;
        const reset = resetsOrderResponse(before, { receiverShokuseiId: before.receiverShokuseiId, orderAmount, dueDate: before.dueDate });
        await tx
          .update(schema.tasks)
          .set({ estimatedHours: String(r.hours), orderAmount, ...(reset ? pendingFields(today) : {}), updatedAt: new Date() })
          .where(eq(schema.tasks.id, r.id));
        out.push(r.id);
      } else {
        const [row] = await tx
          .insert(schema.tasks)
          .values({
            projectId: parent.projectId,
            parentTaskId: parent.id,
            title: r.title,
            receiverShokuseiId: r.receiverShokuseiId,
            estimatedHours: String(r.hours),
            kpi: r.kpi,
            dueDate: r.dueDate ?? parent.dueDate,
            orderAmount,
            ...pendingFields(today),
            sortOrder: parent.sortOrder,
          })
          .returning({ id: schema.tasks.id });
        out.push(row.id);
      }
    }
    await tx.update(schema.projects).set({ updatedAt: new Date() }).where(eq(schema.projects.id, parent.projectId));
    return out;
  });
  return { ok: true, ids, selfAmount: amounts[0] };
}

// ─── 議事録 ───────────────────────────────────────────────────────────

async function meetingOr404(id: number) {
  const [m] = await db.select().from(schema.meetings).where(eq(schema.meetings.id, id)).limit(1);
  if (!m || m.projectId === null) notFound();
  const project = await projectOr404(m.projectId);
  return { meeting: m, project };
}

export async function createMeeting(actor: Actor, projectId: number, input: { title: string; heldAt: Date }) {
  const p = await projectOr404(projectId);
  assertCan(actor, "project.editContent", refOf(p));
  const [row] = await db
    .insert(schema.meetings)
    .values({ projectId, title: input.title, heldAt: input.heldAt, attendeeIds: [actor.id], createdBy: actor.id })
    .returning({ id: schema.meetings.id });
  return row.id;
}

/** 'YYYY-MM-DDTHH:mm'（日本時間）→ Date。 */
export function parseJstDateTime(raw: unknown, label: string): Date {
  if (typeof raw !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(raw)) {
    throw new v.ValidationError(`${label}を正しく入力してください`);
  }
  const d = new Date(`${raw}:00+09:00`);
  if (Number.isNaN(d.getTime())) throw new v.ValidationError(`${label}を正しく入力してください`);
  return d;
}

export async function patchMeeting(actor: Actor, meetingId: number, src: Record<string, unknown>) {
  const { project } = await meetingOr404(meetingId);
  assertCan(actor, "project.editContent", refOf(project));
  assertKnownKeys(src, new Set(["title", "heldAt", "attendeeIds", "body"]));
  const set: Partial<typeof schema.meetings.$inferInsert> = {};
  if (Object.hasOwn(src, "title")) set.title = v.text(src, "title", "タイトル", { max: 200 });
  if (Object.hasOwn(src, "heldAt")) set.heldAt = parseJstDateTime(src.heldAt, "日時");
  if (Object.hasOwn(src, "attendeeIds")) {
    const ids = idArray(src, "attendeeIds", "参加者", { max: 100 });
    await assertActiveMembers(ids);
    set.attendeeIds = ids;
  }
  if (Object.hasOwn(src, "body")) set.body = blockNoteBody(src);
  const now = new Date();
  await db.update(schema.meetings).set({ ...set, updatedAt: now }).where(eq(schema.meetings.id, meetingId));
  return { ok: true, savedAt: now.toISOString() };
}

/**
 * 議事録を消す。議事録から作ったタスクは議事録を参照していない（プロジェクトのタスク表に普通のタスクとして入る）ので、
 * 消してもタスク・ログ・PL には影響しない。
 */
export async function deleteMeeting(actor: Actor, meetingId: number) {
  const { project } = await meetingOr404(meetingId);
  assertCan(actor, "project.editContent", refOf(project));
  await db.delete(schema.meetings).where(eq(schema.meetings.id, meetingId));
  return { ok: true, projectId: project.id };
}

/** 決定事項をタスクにする（議事録のプロジェクトにまとめて追加）。 */
export async function createTasksFromMeeting(actor: Actor, meetingId: number, src: Record<string, unknown>) {
  const { project } = await meetingOr404(meetingId);
  assertCan(actor, "project.editContent", refOf(project));
  assertKnownKeys(src, new Set(["tasks"]));
  const raw = src.tasks;
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 50) throw new v.ValidationError("タスクにする行を選んでください");
  const items = raw.map((r) => {
    if (typeof r !== "object" || r === null || Array.isArray(r)) throw new v.ValidationError("タスクの形が正しくありません");
    return parseNewTask(r as Record<string, unknown>);
  });
  const ids = await insertTasks(project.id, items);
  return { ok: true, ids, projectId: project.id };
}


