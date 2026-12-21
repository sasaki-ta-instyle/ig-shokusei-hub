/**
 * メンバーの作成・アーカイブの DB 側（server only）。管理 → メンバー（app/admin/actions.ts）と入退社の手順（app/onoff/cases/hub-actions.ts）で共通。
 * - 管理者が 0 人にならないこと（assertAdminRemains）
 * - アーカイブは archived_at を入れるだけ（他の値・履歴は残す。もう入っていれば日時を変えない）
 * - 入退社からの作成は「メンバー・管理者でない・パスワードは誰にも知らせない乱数」の基本の人だけ（CSV 取り込みの新しい人と同じ）
 */
import "server-only";
import { randomBytes } from "node:crypto";
import { and, eq, isNull, max, sql } from "drizzle-orm";
import { db, schema } from "@/db/client";
import { hashPassword } from "@/lib/auth";
import * as v from "@/lib/validate";
import { blockingReports, hubEmailDomain, newHubMemberError } from "./identity";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
const M = schema.members;

/** 管理者が 1 人もいなくなる変更を止める（同じトランザクションの最後に呼ぶ）。 */
export async function assertAdminRemains(tx: Tx, message: string): Promise<void> {
  const [{ n }] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(M)
    .where(and(eq(M.isAdmin, true), isNull(M.archivedAt)));
  if (n === 0) throw new v.ValidationError(message);
}

/**
 * 入退社の手順からのアーカイブ。管理者・オーナーはここでは扱わない（管理 → メンバーで）。上長として部下がいれば止める。
 * 返すのはアーカイブした人（すでにアーカイブ済みなら changed=false）。
 */
export async function archiveMemberFromOnoff(tx: Tx, memberId: number): Promise<{ name: string; changed: boolean }> {
  const [m] = await tx.select().from(M).where(eq(M.id, memberId)).for("update");
  if (!m) throw new v.ValidationError("メンバーが見つかりません");
  if (m.archivedAt) return { name: m.name, changed: false };
  if (m.isAdmin || m.isOwner) throw new v.ValidationError(`${m.name} さんは管理者かオーナーなので、ここではアーカイブできません。管理 → メンバーで行ってください`);
  const others = await tx.select({ id: M.id, name: M.name, leadMemberId: M.leadMemberId, archivedAt: M.archivedAt }).from(M).where(eq(M.leadMemberId, memberId));
  const reports = blockingReports(memberId, others);
  if (reports.length) throw new v.ValidationError(`${m.name} さんは ${reports.join("、")} さんの上長です。先に管理 → メンバーで上長を付け替えてください`);
  await tx.update(M).set({ archivedAt: new Date() }).where(eq(M.id, memberId));
  await assertAdminRemains(tx, "管理者が 1 人もいなくなるためアーカイブできません");
  return { name: m.name, changed: true };
}

export type NewHubMember = { name: string; email: string; hireDate: string | null; primaryShokuseiId: number; leadMemberId: number | null };

/** 入退社の手順から基本のメンバーを作る。メール・名前の決まりは lib/members/identity.ts。 */
export async function createHubMember(tx: Tx, input: NewHubMember): Promise<{ id: number }> {
  const others = await tx.select({ id: M.id, name: M.name, email: M.email }).from(M);
  const err = newHubMemberError(input.name, input.email, others, hubEmailDomain());
  if (err) throw new v.ValidationError(err);
  const [s] = await tx
    .select({ id: schema.shokusei.id })
    .from(schema.shokusei)
    .where(and(eq(schema.shokusei.id, input.primaryShokuseiId), isNull(schema.shokusei.archivedAt)));
  if (!s) throw new v.ValidationError("主な職制が見つかりません");
  if (input.leadMemberId !== null) {
    const [lead] = await tx.select({ id: M.id }).from(M).where(and(eq(M.id, input.leadMemberId), isNull(M.archivedAt)));
    if (!lead) throw new v.ValidationError("上長が見つかりません");
  }
  const [{ m }] = await tx.select({ m: max(M.sortOrder) }).from(M);
  const [row] = await tx
    .insert(M)
    .values({
      name: input.name,
      email: input.email,
      role: "member",
      isAdmin: false,
      primaryShokuseiId: input.primaryShokuseiId,
      leadMemberId: input.leadMemberId,
      hireDate: input.hireDate,
      passwordHash: hashPassword(randomBytes(32).toString("base64url")),
      sortOrder: (m ?? 0) + 10,
    })
    .returning({ id: M.id });
  return row;
}
