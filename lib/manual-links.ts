/**
 * サイドバーに出す使い方マニュアル（cpc の静的ページ、manual/）へのリンク。見え方（実際の権限）に合わせて選ぶ純関数。
 * - オーナー：出さない（オーナーの見え方は管理者向けマニュアルにだけ書く）
 * - 管理者として見ている：管理者向け
 * - 職制長・上長：職制長・上長向け
 * - メンバー：メンバー向け
 * 管理者がほかの役割で見ているときは、その役割の分に管理者向けを足す（見え方の切り替えは管理者向けに書いてあるため）。
 */
import type { Actor } from "@/lib/authz";

export const MANUAL_BASE_URL = "https://cpc.instyle.group/html/ig-shokusei-hub-manual/";

export type ManualLink = { href: string; label: string };

const ADMIN: ManualLink = { href: `${MANUAL_BASE_URL}admin.html`, label: "使い方（管理者）" };
const LEADER: ManualLink = { href: `${MANUAL_BASE_URL}leader.html`, label: "使い方" };
const MEMBER: ManualLink = { href: `${MANUAL_BASE_URL}member.html`, label: "使い方" };

export function manualLinksFor(actor: Pick<Actor, "role" | "isAdmin" | "isOwner">): ManualLink[] {
  if (actor.isOwner === true) return [];
  if (actor.role === "admin") return [ADMIN];
  const own = actor.role === "member" ? MEMBER : LEADER;
  return actor.isAdmin ? [own, ADMIN] : [own];
}
