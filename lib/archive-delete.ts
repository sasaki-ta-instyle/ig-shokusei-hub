/**
 * アーカイブしたものの削除（職制・会社・ブランド・メンバー・タレントの指標・プロジェクト）。
 *
 * ルール（docs/spec.md §3・§5）：
 * - アーカイブしたものだけ消せる（プロジェクトはステータスがアーカイブのもの）。誤って消さないよう、先にアーカイブを挟む
 * - 消せるのは職制長と管理者（権限は呼び出し側で archive.delete / project.delete を確かめる）
 * - その行だけが持つ設定（0 円の売上予算・社内外注の単価など）は一緒に消す。
 *   ログ・社外支出・プロジェクトなど、ほかの記録から使われているものは消さずに「何で使われているか」を返す
 *
 * 使われているかの判定は DB の外部キーに任せる（新しい表が増えても漏れない）。
 * 外部キーが cascade の表（メンバーの報酬・グレード・雇用区分・指標の値、プロジェクトのタスク・議事録など）は、持ち主と一緒に消える。
 */
import "server-only";
import { and, eq, gt, sql } from "drizzle-orm";
import { db, schema } from "@/db/client";
import * as v from "@/lib/validate";
import { blockedMessage, KIND_LABEL, referencingTable, type ArchivedKind } from "./archive-delete-rules";

export type { ArchivedKind } from "./archive-delete-rules";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** アーカイブしているか（見つからなければ null）。 */
async function archivedState(tx: Tx, kind: ArchivedKind, id: number): Promise<{ archived: boolean; name: string } | null> {
  switch (kind) {
    case "shokusei": {
      const [r] = await tx.select({ a: schema.shokusei.archivedAt, name: schema.shokusei.name }).from(schema.shokusei).where(eq(schema.shokusei.id, id));
      return r ? { archived: r.a !== null, name: r.name } : null;
    }
    case "company": {
      const [r] = await tx.select({ a: schema.companies.archivedAt, name: schema.companies.name }).from(schema.companies).where(eq(schema.companies.id, id));
      return r ? { archived: r.a !== null, name: r.name } : null;
    }
    case "brand": {
      const [r] = await tx.select({ a: schema.brands.archivedAt, name: schema.brands.name }).from(schema.brands).where(eq(schema.brands.id, id));
      return r ? { archived: r.a !== null, name: r.name } : null;
    }
    case "member": {
      const [r] = await tx.select({ a: schema.members.archivedAt, name: schema.members.name }).from(schema.members).where(eq(schema.members.id, id));
      return r ? { archived: r.a !== null, name: r.name } : null;
    }
    case "talentMetric": {
      const [r] = await tx.select({ a: schema.talentMetrics.archivedAt, name: schema.talentMetrics.label }).from(schema.talentMetrics).where(eq(schema.talentMetrics.id, id));
      return r ? { archived: r.a !== null, name: r.name } : null;
    }
    case "project": {
      const [r] = await tx.select({ s: schema.projects.status, name: schema.projects.name }).from(schema.projects).where(eq(schema.projects.id, id));
      return r ? { archived: r.s === "archived", name: r.name } : null;
    }
  }
}

/** その行だけが持つ設定を消す（数字に効いているものがあれば消さずに止める）。そのあと本体を消す。 */
async function deleteRow(tx: Tx, kind: ArchivedKind, id: number): Promise<void> {
  switch (kind) {
    case "shokusei": {
      // 単価・業態比率・会社 × 職制の比率はこの職制の設定。職制が無くなれば使われない
      await tx.delete(schema.shokuseiRates).where(eq(schema.shokuseiRates.shokuseiId, id));
      await tx.delete(schema.ratios).where(eq(schema.ratios.shokuseiId, id));
      await tx.delete(schema.companyShokuseiRatios).where(eq(schema.companyShokuseiRatios.shokuseiId, id));
      await tx.delete(schema.shokusei).where(eq(schema.shokusei.id, id));
      return;
    }
    case "company": {
      // 売上予算・会社 × 職制の比率は、職制の予算に効いている（0 でない）ものがあれば消さない
      const [budget] = await tx
        .select({ id: schema.companyBudgets.id })
        .from(schema.companyBudgets)
        .where(and(eq(schema.companyBudgets.companyId, id), gt(schema.companyBudgets.salesBudget, 0)))
        .limit(1);
      if (budget) throw new v.ValidationError("この会社は売上予算が入っている期があるため削除できません。アーカイブのままにしておいてください");
      const [ratio] = await tx
        .select({ id: schema.companyShokuseiRatios.id })
        .from(schema.companyShokuseiRatios)
        .where(
          and(
            eq(schema.companyShokuseiRatios.companyId, id),
            sql`(coalesce(${schema.companyShokuseiRatios.ratioPct}, 0) <> 0 or coalesce(${schema.companyShokuseiRatios.fixedAmount}, 0) <> 0)`,
          ),
        )
        .limit(1);
      if (ratio) throw new v.ValidationError("この会社は会社 × 職制の比率で職制の予算に入っているため削除できません。アーカイブのままにしておいてください");
      // 売上の実績は代行売上の元。0 でない月があれば消さない（0 の月だけ一緒に消す）
      const [actual] = await tx
        .select({ id: schema.companySalesActuals.id })
        .from(schema.companySalesActuals)
        .where(and(eq(schema.companySalesActuals.companyId, id), gt(schema.companySalesActuals.amount, 0)))
        .limit(1);
      if (actual) throw new v.ValidationError("この会社は売上の実績が入っている月があるため削除できません。アーカイブのままにしておいてください");
      await tx.delete(schema.companySalesActuals).where(eq(schema.companySalesActuals.companyId, id));
      await tx.delete(schema.companyBudgets).where(eq(schema.companyBudgets.companyId, id));
      await tx.delete(schema.companyShokuseiRatios).where(eq(schema.companyShokuseiRatios.companyId, id));
      await tx.delete(schema.companies).where(eq(schema.companies.id, id));
      return;
    }
    case "brand":
      await tx.delete(schema.brands).where(eq(schema.brands.id, id));
      return;
    case "member":
      // 報酬・グレード・雇用区分・手当・個人のツール・指標の値・上長メモ・兼務・セッションは cascade で一緒に消える
      await tx.delete(schema.members).where(eq(schema.members.id, id));
      return;
    case "talentMetric":
      // 指標の値は cascade で一緒に消える
      await tx.delete(schema.talentMetrics).where(eq(schema.talentMetrics.id, id));
      return;
    case "project":
      // タスク・プロジェクトのメンバー・議事録・代行と率の履歴は cascade で一緒に消える。ログ・社外支出があれば外部キーで止まる
      await tx.delete(schema.projects).where(eq(schema.projects.id, id));
      return;
  }
}

/**
 * アーカイブしたものを 1 件消す（1 トランザクション）。消せないときは ValidationError（理由つき）。
 * 権限は呼び出し側で確かめてから呼ぶ。
 */
export async function deleteArchived(kind: ArchivedKind, id: number): Promise<{ name: string }> {
  try {
    return await db.transaction(async (tx) => {
      const state = await archivedState(tx, kind, id);
      if (!state) throw new v.ValidationError(`${KIND_LABEL[kind]}が見つかりません`);
      if (!state.archived) throw new v.ValidationError(`アーカイブした${KIND_LABEL[kind]}だけ削除できます。先にアーカイブしてください`);
      await deleteRow(tx, kind, id);
      return { name: state.name };
    });
  } catch (err) {
    const table = referencingTable(err);
    if (table !== null) throw new v.ValidationError(blockedMessage(kind, table));
    throw err;
  }
}
