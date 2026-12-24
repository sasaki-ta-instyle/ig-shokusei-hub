/**
 * 会社DB のプロジェクトを職制DB で「受ける」（spec §11「職制DB とつなぐ」）。
 * 受けるまでは職制DB に行を作らない（下書き＝まだ受けていない会社DB のプロジェクト）。受けると仮想プロジェクトを 1 つ作り、
 * ほかの職制の人が担当の会社DB のタスクをオーダー（金額未定）にする。会社DB（スプレッドシート・写し）には書かない。
 *
 * 権限：company.linkProject（会社DB のそのプロジェクトの職制の職制長・管理者）。主は押した人が既定で、その職制のメンバーから選べる。
 * 同じ会社の同じ PJ ID につながる有効な仮想プロジェクトは 1 つだけ（DB の部分一意インデックス projects_sheet_link_uq でも守る）。
 */
import "server-only";
import { and, eq, isNull, sql } from "drizzle-orm";
import { db, schema } from "@/db/client";
import { assertCan, type Actor } from "@/lib/authz";
import * as v from "@/lib/validate";
import { insertProject } from "@/app/p/_lib/mutations";
import { activeLinkWhere, createOrdersForNewLink } from "@/lib/sheets/link-apply";
import { projectFieldsFromSheet, receiveBlockReason } from "@/lib/sheets/link-plan";

/** 主にできる人：在籍中・外部でない・その職制（主な職制か兼務）のメンバー。 */
async function assertOwnerInShokusei(memberId: number, shokuseiId: number) {
  const [m] = await db
    .select({ id: schema.members.id })
    .from(schema.members)
    .where(
      and(
        eq(schema.members.id, memberId),
        isNull(schema.members.archivedAt),
        eq(schema.members.isExternal, false),
        sql`(${schema.members.primaryShokuseiId} = ${shokuseiId} or exists (select 1 from member_shokusei ms where ms.member_id = ${schema.members.id} and ms.shokusei_id = ${shokuseiId}))`,
      ),
    )
    .limit(1);
  if (!m) throw new v.ValidationError("主はその職制のメンバーから選んでください");
}

export async function receiveSheetProject(
  actor: Actor,
  input: { companyId: number; pjId: string; ownerMemberId: number | null },
): Promise<{ projectId: number; orders: number }> {
  const [company] = await db
    .select({ id: schema.companies.id, taskSheetId: schema.companies.taskSheetId })
    .from(schema.companies)
    .where(and(eq(schema.companies.id, input.companyId), isNull(schema.companies.archivedAt)));
  if (!company || !company.taskSheetId) throw new v.ValidationError("会社DB が見つかりません");
  const [sp] = await db
    .select({ pjId: schema.sheetProjects.pjId, name: schema.sheetProjects.name, shokuseiId: schema.sheetProjects.shokuseiId })
    .from(schema.sheetProjects)
    .where(and(eq(schema.sheetProjects.companyId, input.companyId), eq(schema.sheetProjects.pjId, input.pjId)));
  // 職制が一致していない行は、権限を判定する職制が無いので先に理由を返す
  const early = receiveBlockReason(sp, false);
  if (early) throw new v.ValidationError(early);
  const shokuseiId = sp!.shokuseiId!;
  assertCan(actor, "company.linkProject", { shokuseiId });
  const [s] = await db
    .select({ id: schema.shokusei.id })
    .from(schema.shokusei)
    .where(and(eq(schema.shokusei.id, shokuseiId), isNull(schema.shokusei.archivedAt)));
  if (!s) throw new v.ValidationError("職制が見つかりません");
  const [linked] = await db
    .select({ id: schema.projects.id })
    .from(schema.projects)
    .where(and(activeLinkWhere(input.companyId), eq(schema.projects.sheetPjId, input.pjId)))
    .limit(1);
  const blocked = receiveBlockReason(sp, linked !== undefined);
  if (blocked) throw new v.ValidationError(blocked);

  const ownerMemberId = input.ownerMemberId ?? actor.id;
  await assertOwnerInShokusei(ownerMemberId, shokuseiId);
  const tasks = await db
    .select({ pjId: schema.sheetTasks.pjId, startDate: schema.sheetTasks.startDate, dueDate: schema.sheetTasks.dueDate })
    .from(schema.sheetTasks)
    .where(and(eq(schema.sheetTasks.companyId, input.companyId), eq(schema.sheetTasks.pjId, input.pjId)));
  const fields = projectFieldsFromSheet(sp!, tasks);
  const now = new Date();
  try {
    return await db.transaction(async (tx) => {
      const projectId = await insertProject(tx, {
        shokuseiId,
        companyId: input.companyId,
        brandId: null,
        name: fields.name,
        icon: null,
        status: "todo",
        kgi: null,
        budgetHours: null,
        startDate: fields.startDate,
        endDate: fields.endDate,
        createdBy: actor.id,
        ownerMemberId,
        sheetPjId: input.pjId,
      });
      const orders = await createOrdersForNewLink(tx, input.companyId, projectId, now);
      return { projectId, orders };
    });
  } catch (err) {
    const code = (err as { code?: string; cause?: { code?: string } }).code ?? (err as { cause?: { code?: string } }).cause?.code;
    if (code === "23505") throw new v.ValidationError("このプロジェクトはもう受けています");
    throw err;
  }
}
