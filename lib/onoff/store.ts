/**
 * 入退社の書き込み（server only）。取り込みの関数（lib/onoff/*-csv.ts・assets.ts）に渡す store と、変更履歴・ひな形の反映。
 * 変更履歴は本体の変更と同じトランザクションで書く（履歴だけ抜けることがないように）。
 */
import "server-only";
import { and, eq, max } from "drizzle-orm";
import { db, schema } from "@/db/client";
import type { HrService } from "@/db/schema";
import type { AccountStore } from "./accounts-csv";
import type { AssetStore } from "./assets";
import type { PeopleStore } from "./people-csv";
import { syncMemberPair } from "@/lib/members/member-person";
import { guardLinkedPersonPatch } from "./person-write";
import { planServiceTemplates } from "./templates";
import type { AuditEntry } from "./types";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
export type Q = typeof db | Tx;

/** 履歴に残す操作者（職制ハブのメンバー。ログインなしの現場フォームは id なし・名前だけ）。 */
export type OnoffActor = { id: number | null; name: string };

export async function writeAudit(q: Q, actor: OnoffActor, e: AuditEntry): Promise<void> {
  await q.insert(schema.hrAuditLogs).values({
    actorId: actor.id,
    actorName: actor.name,
    entity: e.entity,
    entityId: e.entityId ?? null,
    personId: e.personId ?? null,
    serviceId: e.serviceId ?? null,
    action: e.action,
    summary: e.summary,
  });
}

/** 取り込みの書き込み口（アカウント・社員・貸与物と、その履歴）。 */
export function makeStore(q: Q, actor: OnoffActor): AccountStore & PeopleStore & AssetStore {
  const one = <T>(rows: T[]): T => {
    if (!rows[0]) throw new Error("onoff: 行が見つかりません");
    return rows[0];
  };
  return {
    createAccount: async (data) => one(await q.insert(schema.hrAccounts).values(data).returning()),
    updateAccount: async (id, patch) => one(await q.update(schema.hrAccounts).set(patch).where(eq(schema.hrAccounts.id, id)).returning()),
    createPerson: async (data) => one(await q.insert(schema.hrPeople).values(data).returning()),
    // 職制ハブにひも付いた社員は持ち主の決まりを確かめてから書き、メンバーの入社日をそろえる（取り込み側で外しているので、ここで止まるのは取りこぼし）
    updatePerson: async (id, patch) => {
      const before = one(await q.select().from(schema.hrPeople).where(eq(schema.hrPeople.id, id)).for("update"));
      const data = await guardLinkedPersonPatch(q, before, patch, {
        owned: "reject",
        employmentEffectiveOn: null,
        missingEffectiveOn: `${before.name} さんの雇用区分は社員のページで適用日と一緒に直してください`,
        fix: "社員のページで選び直してください",
        actorId: actor.id,
      });
      const after = one(await q.update(schema.hrPeople).set(data).where(eq(schema.hrPeople.id, id)).returning());
      if (after.memberId !== null) await syncMemberPair(q, after.memberId);
      return after;
    },
    createAsset: async (data) => one(await q.insert(schema.hrAssets).values(data).returning()),
    updateAsset: async (id, patch) => one(await q.update(schema.hrAssets).set(patch).where(eq(schema.hrAssets.id, id)).returning()),
    audit: (e) => writeAudit(q, actor, e),
  };
}

/** サービスの入社・退職手順（ひな形）を用意する。自動作成をやめた・使っていないサービスは手順を使わない状態にする（lib/onoff/templates.ts）。 */
export async function ensureServiceTemplates(q: Q, s: HrService): Promise<void> {
  const T = schema.hrTaskTemplates;
  const existing = await q.select({ serviceAction: T.serviceAction }).from(T).where(eq(T.serviceId, s.id));
  const [{ m }] = await q.select({ m: max(T.sortOrder) }).from(T);
  const plan = planServiceTemplates(s, existing.map((e) => e.serviceAction), m);
  if (plan.create.length) await q.insert(T).values(plan.create);
  if (plan.syncCreate) {
    await q
      .update(T)
      .set({ employments: plan.syncCreate.employments, companies: plan.syncCreate.companies, active: true })
      .where(and(eq(T.serviceId, s.id), eq(T.serviceAction, "CREATE")));
    await q.update(T).set({ active: true }).where(and(eq(T.serviceId, s.id), eq(T.serviceAction, "DELETE")));
  } else {
    await q.update(T).set({ active: false }).where(eq(T.serviceId, s.id));
  }
}
