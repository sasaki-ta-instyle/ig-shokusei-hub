/**
 * サイドバーに出す使い方マニュアル（cpc の静的ページ、manual/）へのリンク。見え方（実際の権限）に合わせて選ぶ純関数。
 * - オーナー：出さない（オーナーの見え方は管理者向けマニュアルにだけ書く）
 * - 管理者として見ている：管理者向け
 * - 職制長・上長：職制長・上長向け
 * - メンバー：メンバー向け
 * 管理者がほかの役割で見ているときは、その役割の分に管理者向けを足す（見え方の切り替えは管理者向けに書いてあるため）。
 * 入退社を使える人（onoff.use：管理者として見ている管理者と「労務・総務」の印のある人）には、入退社のマニュアルも足す。
 * 判定は lib/authz の can に任せる（サイドバーの「入退社」と同じ判定）。
 */
import { can, type Actor } from "@/lib/authz";

export const MANUAL_BASE_URL = "https://cpc.instyle.group/html/ig-shokusei-hub-manual/";

export type ManualLink = { href: string; label: string };

const ADMIN: ManualLink = { href: `${MANUAL_BASE_URL}admin.html`, label: "使い方（管理者）" };
const LEADER: ManualLink = { href: `${MANUAL_BASE_URL}leader.html`, label: "使い方" };
const MEMBER: ManualLink = { href: `${MANUAL_BASE_URL}member.html`, label: "使い方" };
const ONOFF: ManualLink = { href: `${MANUAL_BASE_URL}onoff.html`, label: "使い方（入退社）" };

export function manualLinksFor(actor: Actor): ManualLink[] {
  if (actor.isOwner === true) return [];
  // 外部の人（spec §3「外部」）には社員向けのマニュアルを出さない
  if (actor.isExternal === true) return [];
  const onoff = can(actor, "onoff.use", null) ? [ONOFF] : [];
  if (actor.role === "admin") return [ADMIN, ...onoff];
  const own = actor.role === "member" ? MEMBER : LEADER;
  return [own, ...onoff, ...(actor.isAdmin ? [ADMIN] : [])];
}
