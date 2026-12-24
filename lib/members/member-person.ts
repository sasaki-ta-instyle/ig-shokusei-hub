/**
 * メンバーと社員（hr_people）を 1 人 1 行に保つ DB 側（決まりは lib/onoff/person-owner.ts）。
 * seed・fixtures（tsx）からも呼ぶので server-only にしない。どれもトランザクション（q）の中で呼ぶ。
 * - ensureMemberPerson：メンバーにひも付いた社員を用意する（いなければ、同じアドレスでまだ誰ともひも付いていない在籍中の社員を使い、それも無ければ作る）
 * - syncMemberPair：ひも付いた組を持ち主どおりにそろえる（名前・メールはメンバー → 社員、入社日は社員 → メンバー）
 * アーカイブしていない社員のメンバーに社員がいないまま COMMIT すると、DB（members_have_person）が止める（外部の人は社員台帳に置かない。migration 0046）。
 */
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import type { DbClient } from "@/db/client";
import * as schema from "@/db/schema";
import { newPersonForMember, pairSync } from "@/lib/onoff/person-owner";

type Tx = Parameters<Parameters<DbClient["transaction"]>[0]>[0];
export type PairQ = DbClient | Tx;
/** 変更履歴に残す操作者（seed などは id なし・名前だけ）。 */
export type PairActor = { id: number | null; name: string };

const M = schema.members;
const P = schema.hrPeople;

async function loadMember(q: PairQ, memberId: number) {
  const [m] = await q
    .select({ id: M.id, name: M.name, email: M.email, hireDate: M.hireDate, archivedAt: M.archivedAt, primaryShokuseiId: M.primaryShokuseiId })
    .from(M)
    .where(eq(M.id, memberId))
    .for("update");
  return m ?? null;
}

async function applyPair(q: PairQ, person: typeof P.$inferSelect, member: { id: number; name: string; email: string | null; hireDate: string | null }) {
  const d = pairSync(person, member);
  if (d.person) await q.update(P).set(d.person).where(eq(P.id, person.id));
  if (d.member) await q.update(M).set({ hireDate: d.member.hireDate }).where(eq(M.id, member.id));
}

/** ひも付いた組をそろえる。ひも付いた社員がいなければ何もしない（false）。 */
export async function syncMemberPair(q: PairQ, memberId: number): Promise<boolean> {
  const member = await loadMember(q, memberId);
  if (!member) return false;
  const [person] = await q.select().from(P).where(eq(P.memberId, memberId)).for("update");
  if (!person) return false;
  await applyPair(q, person, member);
  return true;
}

/**
 * メンバーにひも付いた社員を用意し、組をそろえる。
 * 返り値の how：linked = もともとひも付いていた / adopted = 同じアドレスの社員にひも付けた / created = 作った
 */
export async function ensureMemberPerson(q: PairQ, memberId: number, actor: PairActor): Promise<{ personId: number; how: "linked" | "adopted" | "created" }> {
  const member = await loadMember(q, memberId);
  if (!member) throw new Error(`member ${memberId} not found`);
  const [linked] = await q.select().from(P).where(eq(P.memberId, memberId)).for("update");
  if (linked) {
    await applyPair(q, linked, member);
    return { personId: linked.id, how: "linked" };
  }
  const email = member.email?.toLowerCase() ?? null;
  if (email) {
    // 同じアドレスの在籍中の社員がちょうど 1 人で、まだ誰ともひも付いていなければ、その人を使う（アルバイトの人がログインするようになった など）
    const candidates = await q
      .select()
      .from(P)
      .where(and(isNull(P.memberId), eq(P.status, "ACTIVE"), sql`(${email} = ANY (${P.emails}) OR lower(${P.email}) = ${email})`))
      .orderBy(asc(P.id))
      .for("update");
    if (candidates.length === 1) {
      const [p] = await q.update(P).set({ memberId }).where(eq(P.id, candidates[0].id)).returning();
      await applyPair(q, p, member);
      await audit(q, actor, p.id, "ひも付け", `${member.name}：職制ハブのメンバーを作ったので、同じアドレスの社員とひも付け`);
      return { personId: p.id, how: "adopted" };
    }
  }
  const [s] = member.primaryShokuseiId
    ? await q.select({ name: schema.shokusei.name }).from(schema.shokusei).where(eq(schema.shokusei.id, member.primaryShokuseiId))
    : [];
  const [p] = await q.insert(P).values(newPersonForMember(member, s?.name ?? null)).returning({ id: P.id });
  await audit(q, actor, p.id, "追加", `社員を追加（職制ハブのメンバーから）：${member.name}`);
  return { personId: p.id, how: "created" };
}

async function audit(q: PairQ, actor: PairActor, personId: number, action: string, summary: string) {
  await q.insert(schema.hrAuditLogs).values({ actorId: actor.id, actorName: actor.name, entity: "person", entityId: personId, personId, action, summary });
}

/** アーカイブしていないのにひも付いた社員がいない社員のメンバーの id（不変条件の確かめ用。いつもは空。外部の人は社員台帳に置かないので数えない）。 */
export async function membersWithoutPerson(q: PairQ): Promise<number[]> {
  const rows = await q
    .select({ id: M.id })
    .from(M)
    .where(and(isNull(M.archivedAt), eq(M.isExternal, false), sql`not exists (select 1 from ${P} where ${P.memberId} = ${M.id})`))
    .orderBy(asc(M.id));
  return rows.map((r) => r.id);
}
