/**
 * 会社DB を見てよいかの判定に渡す形（純関数）。判定そのものは lib/authz の company.view。
 * 会社ごとに見られる職制（companies.db_viewer_shokusei_ids）を決められる。空ならログインしている社員は全員。
 */
import { can, type Actor, type CompanyDbRef } from "@/lib/authz";

export type CompanyDbAccess = { id: number; dbViewerShokuseiIds: readonly number[] };

export const companyDbRef = (c: CompanyDbAccess): CompanyDbRef => ({ companyId: c.id, viewerShokuseiIds: c.dbViewerShokuseiIds });

/** actor が見てよい会社DB だけに絞る（並びは変えない）。 */
export function visibleCompanyDbs<T extends CompanyDbAccess>(actor: Actor | null, companies: readonly T[]): T[] {
  return companies.filter((c) => can(actor, "company.view", companyDbRef(c)));
}
