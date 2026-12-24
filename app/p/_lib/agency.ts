/**
 * 代行（プロジェクトのテンプレート）の読み書き（サーバ専用）。docs/spec.md §2・§4・§5。
 * - 代行かどうか・数え方・会社（プロジェクトの会社）は、プロジェクトを見られる人に出す
 * - 率と、給与の負担をするメンバーは agency.manage（管理者・その職制の職制長）だけが見て決める
 * 率は適用日ごとの履歴（project_agency_rates）。過去の月を書き換えないよう、変えるときは新しい適用日の行を足す（同じ適用日なら上書き）。
 */
import "server-only";
import { and, asc, eq, isNull, or } from "drizzle-orm";
import { activeEmployees } from "@/lib/members/scope";
import { notFound } from "next/navigation";
import { db, schema } from "@/db/client";
import { assertCan, type Actor } from "@/lib/authz";
import * as v from "@/lib/validate";
import type { AgencyBasis } from "@/db/schema";
import { ratePct, type AgencyTemplate } from "./agency-input";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export type ProjectAgency = {
  basis: AgencyBasis;
  /** 率の履歴（agency.manage の人にだけ読む。それ以外は null）。 */
  rates: { id: number; memberId: number | null; effectiveOn: string; ratePct: number }[] | null;
};

/** プロジェクトの代行。代行でなければ null。withRates = false なら率は読まない（見せない人には DB から読まない）。 */
export async function loadProjectAgency(projectId: number, withRates: boolean): Promise<ProjectAgency | null> {
  const [row] = await db.select({ basis: schema.projectAgency.basis }).from(schema.projectAgency).where(eq(schema.projectAgency.projectId, projectId));
  if (!row) return null;
  if (!withRates) return { basis: row.basis, rates: null };
  const rates = await db
    .select({
      id: schema.projectAgencyRates.id,
      memberId: schema.projectAgencyRates.memberId,
      effectiveOn: schema.projectAgencyRates.effectiveOn,
      ratePct: schema.projectAgencyRates.ratePct,
    })
    .from(schema.projectAgencyRates)
    .where(eq(schema.projectAgencyRates.projectId, projectId))
    .orderBy(asc(schema.projectAgencyRates.memberId), asc(schema.projectAgencyRates.effectiveOn));
  return { basis: row.basis, rates: rates.map((r) => ({ ...r, ratePct: Number(r.ratePct) })) };
}

/** 代行のプロジェクトか（会社を空にする・職制を移すのを止めるため）。 */
export async function isAgencyProject(tx: Tx | typeof db, projectId: number): Promise<boolean> {
  const [row] = await tx.select({ id: schema.projectAgency.projectId }).from(schema.projectAgency).where(eq(schema.projectAgency.projectId, projectId));
  return row !== undefined;
}

/** 給与の負担をするメンバーは、その職制（主な職制か兼務）の、アーカイブしていない人だけ。 */
async function assertShokuseiMembers(shokuseiId: number, memberIds: readonly number[]) {
  if (memberIds.length === 0) return;
  const rows = await db
    .select({ id: schema.members.id })
    .from(schema.members)
    .leftJoin(schema.memberShokusei, and(eq(schema.memberShokusei.memberId, schema.members.id), eq(schema.memberShokusei.shokuseiId, shokuseiId)))
    .where(and(activeEmployees(), or(eq(schema.members.primaryShokuseiId, shokuseiId), eq(schema.memberShokusei.shokuseiId, shokuseiId))));
  const ok = new Set(rows.map((r) => r.id));
  if (memberIds.some((id) => !ok.has(id))) throw new v.ValidationError("負担するメンバーは、この職制（主な職制か兼務）の人から選んでください");
}

/**
 * 作るときのテンプレートを入れる（createProject のトランザクションの中で呼ぶ）。権限と会社は呼ぶ側で確かめ済みのこと。
 */
export async function insertAgencyTemplate(tx: Tx, input: { projectId: number; shokuseiId: number; template: AgencyTemplate; actorId: number }) {
  await assertShokuseiMembers(
    input.shokuseiId,
    input.template.rates.flatMap((r) => (r.memberId === null ? [] : [r.memberId])),
  );
  await tx.insert(schema.projectAgency).values({ projectId: input.projectId, basis: input.template.basis, createdBy: input.actorId });
  await tx.insert(schema.projectAgencyRates).values(
    input.template.rates.map((r) => ({
      projectId: input.projectId,
      memberId: r.memberId,
      effectiveOn: input.template.effectiveOn,
      ratePct: r.ratePct,
      createdBy: input.actorId,
    })),
  );
}

async function agencyProjectOr404(projectId: number) {
  const [row] = await db
    .select({ shokuseiId: schema.projects.shokuseiId, basis: schema.projectAgency.basis })
    .from(schema.projectAgency)
    .innerJoin(schema.projects, eq(schema.projects.id, schema.projectAgency.projectId))
    .where(eq(schema.projectAgency.projectId, projectId));
  if (!row) notFound();
  return row;
}

/**
 * 率の行を足す（同じ相手・同じ適用日の行があれば上書き）。sales_pct はメンバーなし、salary_share はこの職制のメンバー。
 * やめるときは 0 % の行を足す。
 */
export async function saveAgencyRate(actor: Actor, projectId: number, src: FormData) {
  const p = await agencyProjectOr404(projectId);
  assertCan(actor, "agency.manage", { shokuseiId: p.shokuseiId });
  const effectiveOn = v.isoDate(src, "effectiveOn", "適用日");
  const rate = ratePct(src, "ratePct", "率", { allowZero: true });
  let memberId: number | null = null;
  if (p.basis === "salary_share") {
    memberId = v.id(src, "memberId", "負担するメンバー");
    await assertShokuseiMembers(p.shokuseiId, [memberId]);
  } else if (src.get("memberId") !== null && src.get("memberId") !== "") {
    throw new v.ValidationError("会社の売上 × 率の代行にはメンバーを付けられません");
  }
  await db.transaction(async (tx) => {
    const [existing] = await tx
      .select({ id: schema.projectAgencyRates.id })
      .from(schema.projectAgencyRates)
      .where(
        and(
          eq(schema.projectAgencyRates.projectId, projectId),
          eq(schema.projectAgencyRates.effectiveOn, effectiveOn),
          memberId === null ? isNull(schema.projectAgencyRates.memberId) : eq(schema.projectAgencyRates.memberId, memberId),
        ),
      )
      .for("update");
    if (existing) {
      await tx.update(schema.projectAgencyRates).set({ ratePct: rate, createdBy: actor.id }).where(eq(schema.projectAgencyRates.id, existing.id));
    } else {
      await tx.insert(schema.projectAgencyRates).values({ projectId, memberId, effectiveOn, ratePct: rate, createdBy: actor.id });
    }
  });
}

/** 率の行を消す（間違えた行の訂正。やめるときは 0 % の行を足す）。 */
export async function deleteAgencyRate(actor: Actor, projectId: number, rateId: number) {
  const p = await agencyProjectOr404(projectId);
  assertCan(actor, "agency.manage", { shokuseiId: p.shokuseiId });
  const deleted = await db
    .delete(schema.projectAgencyRates)
    .where(and(eq(schema.projectAgencyRates.id, rateId), eq(schema.projectAgencyRates.projectId, projectId)))
    .returning({ id: schema.projectAgencyRates.id });
  if (deleted.length === 0) throw new v.ValidationError("率の行が見つかりません");
}
