/**
 * 通知の宛先がそのプロジェクトを見てよいか（純関数）。判定は lib/authz の project.view に任せる（画面と同じ線）。
 * 宛先は自分の役割で見ている形にする（管理者も「管理者として見る」にはしない。見え方を選ばないときと同じ）。部下は使わないので空。
 * 外部の人は印だけ渡す（見てよい範囲は持たせないので、どのプロジェクトも見られない形になる。そもそも外部の人には送らない）。
 */
import { can, type Actor, type ProjectRef } from "@/lib/authz";
import type { NotifyMember } from "./digest";
import { companyDbRef, type CompanyDbAccess } from "@/lib/sheets/access";

export function notifyActor(m: NotifyMember): Actor {
  return {
    id: m.id,
    name: m.name,
    role: m.role,
    baseRole: m.role,
    isAdmin: m.isAdmin,
    isOwner: m.isOwner,
    isBackoffice: m.isBackoffice,
    isExternal: m.isExternal === true,
    primaryShokuseiId: null,
    shokuseiIds: new Set(m.shokuseiIds),
    subordinateIds: new Set<number>(),
  };
}

/** ref のプロジェクトを m が見てよいか。 */
export function canSeeProject(ref: ProjectRef): (m: NotifyMember) => boolean {
  return (m) => can(notifyActor(m), "project.view", ref);
}

/** m がその会社DB を見てよいか（lib/authz の company.view。会社ごとの見られる職制も見る。外部の人は false）。 */
export function canSeeCompanyDb(company: CompanyDbAccess): (m: NotifyMember) => boolean {
  const ref = companyDbRef(company);
  return (m) => can(notifyActor(m), "company.view", ref);
}
