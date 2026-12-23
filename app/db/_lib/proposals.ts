/**
 * プロジェクトの提案の読み書き（サーバ専用。docs/spec.md §2 project_proposals・§3・§5）。
 * どの関数も、先頭で対象を読み → assertCan（拒否 403）→ 入力検証（lib/validate）→ 保存、の順。
 * 「始める」は職制 DB の新規作成と同じ insertProject でプロジェクトを作る（主・作った人は提案した人）。
 */
import "server-only";
import { and, desc, eq, inArray } from "drizzle-orm";
import { notFound } from "next/navigation";
import { db, schema } from "@/db/client";
import { assertCan, can, type Actor } from "@/lib/authz";
import { todayIso } from "@/lib/dates";
import * as v from "@/lib/validate";
import { assertActiveMembers } from "@/app/p/_lib/api";
import { assertNewProjectTargets, insertProject, parseItemIcon } from "@/app/p/_lib/mutations";
import { isOpenProposal, projectFromProposal, proposalRank } from "@/lib/proposals";

export type ProposalRow = typeof schema.projectProposals.$inferSelect;

type Src = FormData | Record<string, unknown>;

/** 提案の中身（提案するとき・直すとき・始めるときに職制長が整えるとき）。 */
type ProposalFields = {
  name: string;
  icon: string | null;
  companyId: number | null;
  brandId: number | null;
  kgi: string | null;
  budgetHours: string | null;
};

function get(src: Src, key: string): unknown {
  return src instanceof FormData ? src.get(key) : src[key];
}

function parseBudgetHours(src: Src): string | null {
  const raw = get(src, "budgetHours");
  if (raw === null || raw === undefined || raw === "") return null;
  const hours = v.decimal(src, "budgetHours", "予算時間", { min: 0, max: 99999, scale: 1 });
  if ((Number(hours) * 2) % 1 !== 0) throw new v.ValidationError("予算時間は 0.5 刻みで入力してください");
  return hours;
}

function parseFields(src: Src): ProposalFields {
  const icon = get(src, "icon");
  return {
    name: v.text(src, "name", "プロジェクト名", { max: 200 }),
    icon: parseItemIcon(typeof icon === "string" ? icon : null),
    companyId: v.optionalInt(src, "companyId", "会社", { min: 1 }),
    brandId: v.optionalInt(src, "brandId", "ブランド", { min: 1 }),
    kgi: v.optionalText(src, "kgi", "KGI", { max: 1000 }),
    budgetHours: parseBudgetHours(src),
  };
}

async function proposalOr404(id: number): Promise<ProposalRow> {
  const [row] = await db.select().from(schema.projectProposals).where(eq(schema.projectProposals.id, id)).limit(1);
  if (!row) notFound();
  return row;
}

const viewRef = (p: ProposalRow) => ({ shokuseiId: p.shokuseiId, proposedBy: p.proposedBy });

/** 提案する（その職制にいて、プロジェクトを作れない人。proposal.create）。 */
export async function createProposal(actor: Actor, src: Src): Promise<number> {
  const shokuseiId = v.id(src, "shokuseiId", "職制");
  assertCan(actor, "proposal.create", { shokuseiId });
  const fields = parseFields(src);
  const reason = v.text(src, "reason", "なぜやるか", { max: 2000 });
  await assertNewProjectTargets({ shokuseiId, companyId: fields.companyId, brandId: fields.brandId });
  const [row] = await db
    .insert(schema.projectProposals)
    .values({ shokuseiId, ...fields, reason, proposedBy: actor.id })
    .returning({ id: schema.projectProposals.id });
  return row.id;
}

/** 返事待ちの提案を直す（出した本人だけ）。 */
export async function updateProposal(actor: Actor, id: number, src: Src) {
  const p = await proposalOr404(id);
  assertCan(actor, "proposal.editOwn", { proposedBy: p.proposedBy });
  const fields = parseFields(src);
  const reason = v.text(src, "reason", "なぜやるか", { max: 2000 });
  await assertNewProjectTargets({ shokuseiId: p.shokuseiId, companyId: fields.companyId, brandId: fields.brandId });
  await updatePending(id, { ...fields, reason }, "返事が出たため直せません");
}

/** 取り下げる（出した本人だけ・返事待ちのものだけ）。 */
export async function withdrawProposal(actor: Actor, id: number) {
  const p = await proposalOr404(id);
  assertCan(actor, "proposal.editOwn", { proposedBy: p.proposedBy });
  await updatePending(id, { status: "withdrawn" }, "返事が出たため取り下げられません");
}

/** 見送る（理由は必須）。 */
export async function declineProposal(actor: Actor, id: number, src: Src) {
  const p = await proposalOr404(id);
  assertCan(actor, "proposal.decide", { shokuseiId: p.shokuseiId });
  const declineReason = v.text(src, "declineReason", "見送る理由", { max: 2000 });
  await updatePending(id, { status: "declined", declineReason, decidedBy: actor.id, decidedAt: todayIso() }, "もう返事が出ています");
}

/**
 * 始める：同じ中身でプロジェクトを作る（ステータス 未着手、主と作った人は提案した人、提案した人はメンバー）。
 * 職制長・上長はこのとき中身（名前・アイコン・会社・ブランド・KGI・予算時間）を整えられる。1 回のトランザクションで提案を締める。
 */
export async function approveProposal(actor: Actor, id: number, src: Src): Promise<number> {
  const p = await proposalOr404(id);
  assertCan(actor, "proposal.decide", { shokuseiId: p.shokuseiId });
  assertCan(actor, "project.create", { shokuseiId: p.shokuseiId });
  const fields = parseFields(src);
  await assertNewProjectTargets({ shokuseiId: p.shokuseiId, companyId: fields.companyId, brandId: fields.brandId });
  await assertActiveMembers([p.proposedBy]);
  return db.transaction(async (tx) => {
    const [cur] = await tx.select().from(schema.projectProposals).where(eq(schema.projectProposals.id, id)).for("update");
    if (!cur || !isOpenProposal(cur.status)) throw new v.ValidationError("もう返事が出ています");
    const projectId = await insertProject(tx, projectFromProposal(cur, fields));
    await tx
      .update(schema.projectProposals)
      .set({ status: "approved", projectId, decidedBy: actor.id, decidedAt: todayIso(), updatedAt: new Date() })
      .where(eq(schema.projectProposals.id, id));
    return projectId;
  });
}

/** 返事待ちのときだけ書く（同時に返事が出ていたら止める）。 */
async function updatePending(id: number, set: Partial<typeof schema.projectProposals.$inferInsert>, closedMessage: string) {
  const rows = await db
    .update(schema.projectProposals)
    .set({ ...set, updatedAt: new Date() })
    .where(and(eq(schema.projectProposals.id, id), eq(schema.projectProposals.status, "pending")))
    .returning({ id: schema.projectProposals.id });
  if (rows.length === 0) throw new v.ValidationError(closedMessage);
}

export type ProposalView = ProposalRow & {
  proposerName: string;
  deciderName: string | null;
  /** 返事をする人（proposal.decide）として見ている。 */
  canDecide: boolean;
  /** 出した本人として直す・取り下げる。 */
  canEditOwn: boolean;
};

/** その職制の提案のうち、見てよいもの（proposal.view）。返事待ち → 決まったもの（新しい順）→ 取り下げ。 */
export async function loadProposals(actor: Actor, shokuseiId: number): Promise<ProposalView[]> {
  const rows = await db
    .select()
    .from(schema.projectProposals)
    .where(eq(schema.projectProposals.shokuseiId, shokuseiId))
    .orderBy(desc(schema.projectProposals.createdAt), desc(schema.projectProposals.id));
  const visible = rows.filter((p) => can(actor, "proposal.view", viewRef(p)));
  const ids = [...new Set(visible.flatMap((p) => [p.proposedBy, ...(p.decidedBy === null ? [] : [p.decidedBy])]))];
  const people = ids.length
    ? await db.select({ id: schema.members.id, name: schema.members.name }).from(schema.members).where(inArray(schema.members.id, ids))
    : [];
  const nameOf = (mid: number | null) => (mid === null ? null : (people.find((m) => m.id === mid)?.name ?? "—"));
  const canDecide = can(actor, "proposal.decide", { shokuseiId });
  return visible
    .map((p) => ({
      ...p,
      proposerName: nameOf(p.proposedBy) ?? "—",
      deciderName: nameOf(p.decidedBy),
      canDecide: canDecide && isOpenProposal(p.status),
      canEditOwn: can(actor, "proposal.editOwn", { proposedBy: p.proposedBy }) && isOpenProposal(p.status),
    }))
    .sort((a, b) => proposalRank(a.status) - proposalRank(b.status));
}

/** 返事待ちの数（返事をする人のタブの見出しに出す）。見られない人には 0。 */
export async function countPendingProposals(actor: Actor, shokuseiId: number): Promise<number> {
  if (!can(actor, "proposal.decide", { shokuseiId })) return 0;
  const rows = await db
    .select({ id: schema.projectProposals.id })
    .from(schema.projectProposals)
    .where(and(eq(schema.projectProposals.shokuseiId, shokuseiId), eq(schema.projectProposals.status, "pending")));
  return rows.length;
}
