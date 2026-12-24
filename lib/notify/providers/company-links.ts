/**
 * 会社DB から職制DB への反映を止めた会社（spec §11「職制DB とつなぐ」の大きく崩れた日の守り）。
 * 最後の追いかけが止まっている（company_sheet_syncs.link_status = 'held'）会社を、管理者にだけ 1 社 1 行で知らせる。
 * 行のリンクはその会社の会社DB のページ（中身を確かめて「今すぐ読み込む」を押すと反映する）。
 * 失敗（failed）は会社DB の画面の知らせだけにする（写しの読み込みの失敗と同じ扱い）。
 */
import { and, asc, eq, isNotNull, isNull } from "drizzle-orm";
import type { DigestItem, DigestProvider, NotifyMember } from "../digest";
import { companyLinkRecipients } from "../recipients";

export type HeldCompanyLink = { companyId: number; companyName: string; affected: number };

/** 管理者（在籍中）。外部の人・アーカイブ済みは buildDigests が落とす。 */
export const companyLinkBlockReason = (m: NotifyMember): string | null => (m.isAdmin ? null : "管理者だけに送る");

export function companyLinkItems(held: readonly HeldCompanyLink[], members: readonly NotifyMember[], url: (companyId: number) => string): DigestItem[] {
  const admins = companyLinkRecipients(members);
  const out: DigestItem[] = [];
  for (const h of held) {
    for (const id of admins) {
      out.push({
        recipientMemberId: id,
        key: `company_link:${h.companyId}`,
        line: `${h.companyName}：会社DB が大きく変わったので、職制DB への反映を止めました（${h.affected} 件）`,
        url: url(h.companyId),
        stage: { kind: "open" },
        sortKey: String(h.companyId).padStart(9, "0"),
      });
    }
  }
  return out;
}

export const companyLinksProvider: DigestProvider = {
  key: "company_links",
  title: "会社DB の反映を止めた",
  blockReason: companyLinkBlockReason,
  async collect(ctx) {
    const { db, schema } = await import("@/db/client");
    const C = schema.companies;
    const S = schema.companySheetSyncs;
    const rows = await db
      .select({ companyId: C.id, companyName: C.name, affected: S.linkAffected })
      .from(S)
      .innerJoin(C, eq(C.id, S.companyId))
      .where(and(isNull(C.archivedAt), isNotNull(C.taskSheetId), eq(S.linkStatus, "held")))
      .orderBy(asc(C.sortOrder), asc(C.id));
    return companyLinkItems(
      rows.map((r) => ({ companyId: r.companyId, companyName: r.companyName, affected: r.affected ?? 0 })),
      ctx.members,
      (id) => ctx.url(`/company/${id}`),
    );
  },
};
