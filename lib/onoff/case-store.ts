/**
 * 入社・退職の案件の書き込み（server only。ig-onoff の src/lib/cases.ts・accounts.ts の DB 部分）。
 * どれもトランザクション（q）の中で呼び、変更履歴も同じトランザクションで書く。判定は lib/onoff/cases.ts の純関数。
 */
import "server-only";
import { and, asc, eq, inArray, isNull, ne, notExists, sql } from "drizzle-orm";
import { activeEmployees } from "@/lib/members/scope";
import { schema } from "@/db/client";
import type { HrCase, HrCaseStatus, HrCaseTask, HrPerson, HrTaskTemplate } from "@/db/schema";
import { syncMemberPair } from "@/lib/members/member-person";
import { caseEmails, newPersonFromCase, personPatchForCaseStatus, personPatchFromCase, planServiceAction, selectTemplates, taskFromTemplate, templateApplies } from "./cases";
import { guardLinkedPersonPatch, type PersonDraft } from "./person-write";
import { todayJst } from "./dates";
import { recalcDues } from "./schedule";
import { writeAudit, type OnoffActor, type Q } from "./store";

const C = schema.hrCases;
const T = schema.hrCaseTasks;
const TT = schema.hrTaskTemplates;
const P = schema.hrPeople;
const A = schema.hrAccounts;
const M = schema.members;

export type CaseInsert = typeof schema.hrCases.$inferInsert;

/** 担当区分ごとの既定担当者。 */
export async function defaultAssignees(q: Q): Promise<Map<number, number | null>> {
  const teams = await q.select({ id: schema.hrTeams.id, a: schema.hrTeams.defaultAssigneeId }).from(schema.hrTeams);
  return new Map(teams.map((t) => [t.id, t.a]));
}

/**
 * 案件のアドレスが在籍中のメンバーのメールと同じなら、そのメンバーにひも付いた社員（メンバーには社員がいつも 1 人いる）。
 * 前から職制ハブにいる人の入社・退職の案件で、社員を 2 人にしないため。
 */
async function personOfMemberByEmail(q: Q, emails: string[]): Promise<HrPerson | null> {
  if (emails.length === 0) return null;
  const [row] = await q
    .select({ p: P })
    .from(P)
    .innerJoin(M, eq(M.id, P.memberId))
    .where(and(inArray(sql`lower(${M.email})`, emails), isNull(M.archivedAt)))
    .orderBy(asc(M.id))
    .limit(1);
  return row?.p ?? null;
}

/** アカウント・貸与物・案件のどこからも参照されていない社員か（メンバーから作っただけの社員）。 */
async function isUnreferencedPerson(q: Q, personId: number): Promise<boolean> {
  const X = schema.hrAssets;
  const [a] = await q.select({ id: A.id }).from(A).where(eq(A.personId, personId)).limit(1);
  const [x] = await q.select({ id: X.id }).from(X).where(eq(X.personId, personId)).limit(1);
  const [c] = await q.select({ id: C.id }).from(C).where(eq(C.personId, personId)).limit(1);
  return !a && !x && !c;
}

/**
 * まだひも付いていない社員のアドレスが、在籍中のメンバーのメールと同じなら、そのメンバーとひも付ける（入社の案件で会社アドレスを入れたとき）。
 * メンバーにはもう社員がいるので、それがメンバーから作っただけの社員（参照なし）なら、この社員に置き換える
 * （変更履歴はこの社員に付け替え、メンバーから作った社員は消す）。参照のある社員なら何もしない（労務が社員のページで確かめる）。
 */
async function linkMemberByEmail(q: Q, actor: OnoffActor, p: HrPerson): Promise<HrPerson> {
  if (p.memberId !== null || p.emails.length === 0) return p;
  const [m] = await q
    .select({ id: M.id, name: M.name })
    .from(M)
    .where(and(inArray(sql`lower(${M.email})`, p.emails.map((e) => e.toLowerCase())), activeEmployees()))
    .orderBy(asc(M.id))
    .limit(1);
  if (!m) return p;
  const [old] = await q.select().from(P).where(eq(P.memberId, m.id)).for("update");
  if (old && (old.id === p.id || !(await isUnreferencedPerson(q, old.id)))) return p;
  if (old) {
    await q.update(schema.hrAuditLogs).set({ personId: p.id }).where(eq(schema.hrAuditLogs.personId, old.id));
    await q.delete(P).where(eq(P.id, old.id));
  }
  const [linked] = await q.update(P).set({ memberId: m.id }).where(and(eq(P.id, p.id), isNull(P.memberId))).returning();
  if (!linked) return p;
  await syncMemberPair(q, m.id);
  await writeAudit(q, actor, {
    entity: "person",
    entityId: p.id,
    personId: p.id,
    action: "ひも付け",
    summary: `${p.name} を職制ハブのメンバー（${m.name}）とひも付け${old ? "（メンバーから作った社員と置き換え）" : ""}`,
  });
  return (await q.select().from(P).where(eq(P.id, p.id)))[0] ?? linked;
}

/**
 * 案件の内容を社員に写す。職制ハブにひも付いた社員には、氏名・アドレス（メンバーが持つ）と雇用区分（社員のページで適用日と一緒に直す）を写さない。
 * 入社日を写したら、メンバーの入社日もそろえる。
 */
async function copyCaseToPerson(q: Q, actor: OnoffActor, c: HrCase, p: HrPerson, extra: Partial<HrPerson> = {}): Promise<HrPerson> {
  const patch: PersonDraft = { ...personPatchFromCase(c, p), ...extra };
  if (p.memberId !== null) {
    delete patch.name;
    delete patch.employment;
  }
  const data = await guardLinkedPersonPatch(q, p, patch, {
    owned: "keep",
    employmentEffectiveOn: null,
    missingEffectiveOn: "雇用区分は社員のページで直してください",
    fix: "案件の雇用区分を選び直してください",
    actorId: actor.id,
  });
  const [u] = await q.update(P).set(data).where(eq(P.id, p.id)).returning();
  if (u.memberId !== null) {
    await syncMemberPair(q, u.memberId);
    return u;
  }
  return linkMemberByEmail(q, actor, u);
}

/**
 * 案件の内容を社員台帳に写す（無ければ作って案件に付ける）。
 * 案件に社員が無く、アドレスが在籍中のメンバーと同じなら、そのメンバーの社員を使う（入社なら在籍に戻す）。
 */
export async function upsertPersonFromCase(q: Q, actor: OnoffActor, c: HrCase): Promise<HrPerson> {
  if (c.personId) {
    const [p] = await q.select().from(P).where(eq(P.id, c.personId)).for("update");
    if (p) return copyCaseToPerson(q, actor, c, p);
  }
  const existing = await personOfMemberByEmail(q, caseEmails(c.email));
  if (existing) {
    await q.update(C).set({ personId: existing.id }).where(eq(C.id, c.id));
    const back = c.kind === "JOIN" && existing.status === "LEFT" ? { status: "ACTIVE" as const, leaveDate: null } : {};
    const u = await copyCaseToPerson(q, actor, c, existing, back);
    await writeAudit(q, actor, { entity: "person", entityId: u.id, personId: u.id, action: "ひも付け", summary: `${c.name}：職制ハブのメンバーの社員（${u.name}）を案件に使う` });
    return u;
  }
  const [p] = await q.insert(P).values(newPersonFromCase(c)).returning();
  await q.update(C).set({ personId: p.id }).where(eq(C.id, c.id));
  return linkMemberByEmail(q, actor, p);
}

async function insertTasks(q: Q, caseId: number, drafts: ReturnType<typeof taskFromTemplate>[]): Promise<number> {
  if (!drafts.length) return 0;
  await q.insert(T).values(drafts.map((d) => ({ ...d, caseId })));
  return drafts.length;
}

/**
 * 案件を作り、当てはまるひな形から手順を並べる。入社なら社員台帳に入れる。
 * 退職で社員が分かっているとき、サービスの削除手順はその人が実際に持っているもの（削除済み以外）だけ。
 */
export async function createCaseWithTasks(q: Q, actor: OnoffActor, data: CaseInsert, opts: { chosenServiceIds?: number[] } = {}): Promise<HrCase> {
  const [created] = await q.insert(C).values(data).returning();
  let c = created;
  if (c.kind === "JOIN" || c.personId) {
    const p = await upsertPersonFromCase(q, actor, c);
    c = { ...c, personId: p.id };
  }
  const templates = await q.select().from(TT).where(and(eq(TT.kind, c.kind), eq(TT.active, true))).orderBy(asc(TT.sortOrder), asc(TT.id));
  const held =
    c.kind === "LEAVE" && c.personId
      ? new Set((await q.select({ s: A.serviceId }).from(A).where(and(eq(A.personId, c.personId), ne(A.status, "DELETED")))).map((a) => a.s))
      : null;
  const chosen = opts.chosenServiceIds ? new Set(opts.chosenServiceIds) : null;
  const defaults = await defaultAssignees(q);
  await insertTasks(
    q,
    c.id,
    selectTemplates(templates, c, { heldServiceIds: held, chosenServiceIds: chosen }).map((t) => taskFromTemplate(t, c, defaults.get(t.teamId))),
  );
  return c;
}

/** 基準日を変えたあと、手で期日を変えていない手順の期日を計算し直す。 */
export async function recalcDueDates(q: Q, c: HrCase): Promise<number> {
  const tasks = await q.select().from(T).where(eq(T.caseId, c.id));
  const changes = recalcDues(tasks, c);
  for (const x of changes) await q.update(T).set({ dueDate: x.dueDate }).where(eq(T.id, x.id));
  return changes.length;
}

/** 新しく足した（直した）ひな形を、進行中で条件に合い、まだその手順が無い案件にも足す。 */
export async function addTemplateToActiveCases(q: Q, t: HrTaskTemplate): Promise<number> {
  const cases = await q
    .select()
    .from(C)
    .where(and(eq(C.kind, t.kind), eq(C.status, "ACTIVE"), notExists(q.select({ x: sql`1` }).from(T).where(and(eq(T.caseId, C.id), eq(T.templateId, t.id))))));
  const defaults = await defaultAssignees(q);
  let n = 0;
  for (const c of cases.filter((x) => templateApplies(t, x))) n += await insertTasks(q, c.id, [taskFromTemplate(t, c, defaults.get(t.teamId))]);
  return n;
}

/** 進行中の案件に、あとから「〇〇のアカウントを作成する」手順を足す（まだ無いサービスだけ）。 */
export async function addServiceCreateTasks(q: Q, c: HrCase, serviceIds: number[]): Promise<number> {
  const have = new Set(
    (await q.select({ s: T.serviceId }).from(T).where(and(eq(T.caseId, c.id), eq(T.serviceAction, "CREATE")))).map((x) => x.s),
  );
  const want = serviceIds.filter((id) => !have.has(id));
  if (!want.length) return 0;
  const templates = await q
    .select()
    .from(TT)
    .where(and(inArray(TT.serviceId, want), eq(TT.serviceAction, "CREATE"), eq(TT.active, true)))
    .orderBy(asc(TT.sortOrder), asc(TT.id));
  const defaults = await defaultAssignees(q);
  return insertTasks(q, c.id, templates.map((t) => taskFromTemplate(t, c, defaults.get(t.teamId))));
}

/** サービスに紐づく手順のチェックで台帳を動かす（cases.ts の planServiceAction）。 */
export async function applyServiceAction(q: Q, actor: OnoffActor, task: Pick<HrCaseTask, "id" | "caseId" | "serviceId" | "serviceAction">, done: boolean): Promise<void> {
  const serviceId = task.serviceId;
  if (!serviceId || !task.serviceAction) return;
  const [service] = await q.select({ name: schema.hrServices.name }).from(schema.hrServices).where(eq(schema.hrServices.id, serviceId));
  const [c] = await q.select().from(C).where(eq(C.id, task.caseId));
  if (!c) return;
  const person = c.personId ? ((await q.select().from(P).where(eq(P.id, c.personId)))[0] ?? null) : await upsertPersonFromCase(q, actor, c);
  if (!person) return;
  const sname = service?.name ?? "";
  const log = (action: string, summary: string) =>
    writeAudit(q, actor, { entity: "account", personId: person.id, serviceId, action, summary: `${summary}（手順のチェックから）` });
  const today = todayJst();
  const [existing] =
    task.serviceAction === "CREATE" && done
      ? await q.select({ id: A.id, status: A.status }).from(A).where(and(eq(A.serviceId, serviceId), eq(A.personId, person.id))).orderBy(asc(A.id)).limit(1)
      : [];
  const op = planServiceAction(task.serviceAction, done, existing ?? null);
  switch (op.type) {
    case "none":
      return;
    case "create":
      await q.insert(A).values({ serviceId, personId: person.id, displayName: person.name, loginId: person.email, startedAt: today, createdByTaskId: task.id });
      await log("作成", `${person.name} の ${sname} アカウントを台帳に追加しました`);
      return;
    case "reactivate":
      await q.update(A).set({ status: "ACTIVE", endedAt: null, startedAt: today }).where(eq(A.id, op.accountId));
      await log("利用中に", `${person.name} の ${sname} を利用中に戻しました`);
      return;
    case "removeCreated": {
      const r = await q.delete(A).where(eq(A.createdByTaskId, task.id)).returning({ id: A.id });
      if (r.length) await log("取り消し", `${person.name} の ${sname} アカウントを台帳から外しました（チェックを外したため）`);
      return;
    }
    case "markDeleted": {
      const r = await q
        .update(A)
        .set({ status: "DELETED", endedAt: today, deletedByTaskId: task.id })
        .where(and(eq(A.serviceId, serviceId), eq(A.personId, person.id), ne(A.status, "DELETED")))
        .returning({ id: A.id });
      if (r.length) await log("削除済みに", `${person.name} の ${sname} アカウントを削除済みにしました`);
      return;
    }
    case "restoreDeleted": {
      const r = await q.update(A).set({ status: "ACTIVE", endedAt: null, deletedByTaskId: null }).where(eq(A.deletedByTaskId, task.id)).returning({ id: A.id });
      if (r.length) await log("取り消し", `${person.name} の ${sname} アカウントを利用中に戻しました（チェックを外したため）`);
      return;
    }
  }
}

/** 案件の状態を変える。退職を完了にしたら社員を退職に（戻したら在籍に）。 */
export async function setCaseStatusTx(q: Q, actor: OnoffActor, caseId: number, status: HrCaseStatus): Promise<HrCase | null> {
  const [c] = await q.update(C).set({ status }).where(eq(C.id, caseId)).returning();
  if (!c) return null;
  const patch = personPatchForCaseStatus(c, status);
  if (patch && c.personId) await q.update(P).set(patch).where(eq(P.id, c.personId));
  return c;
}
