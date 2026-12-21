import { describe, expect, it } from "vitest";
import type { Actor } from "@/lib/authz";
import { MANUAL_BASE_URL, manualLinksFor } from "@/lib/manual-links";

const actor = (a: Partial<Actor> & Pick<Actor, "role" | "isAdmin">): Actor => ({
  id: 1,
  name: "テスト",
  baseRole: a.role === "admin" ? "chief" : a.role,
  primaryShokuseiId: null,
  shokuseiIds: new Set(),
  subordinateIds: new Set(),
  ...a,
});
const hrefs = (a: Parameters<typeof actor>[0]) => manualLinksFor(actor(a)).map((l) => l.href.replace(MANUAL_BASE_URL, ""));

describe("サイドバーの使い方マニュアル", () => {
  it("役割（見え方）に合ったマニュアルを出す", () => {
    expect(hrefs({ role: "member", isAdmin: false })).toEqual(["member.html"]);
    expect(hrefs({ role: "lead", isAdmin: false })).toEqual(["leader.html"]);
    expect(hrefs({ role: "chief", isAdmin: false })).toEqual(["leader.html"]);
  });
  it("管理者として見ている管理者には、管理者向けと入退社を出す（管理者は入退社を使える）", () => {
    expect(hrefs({ role: "admin", isAdmin: true })).toEqual(["admin.html", "onoff.html"]);
  });
  it("管理者がほかの役割で見ているときは管理者向けも足す", () => {
    expect(hrefs({ role: "chief", isAdmin: true })).toEqual(["leader.html", "admin.html"]);
    expect(hrefs({ role: "member", isAdmin: true })).toEqual(["member.html", "admin.html"]);
  });
  it("「労務・総務」の印のある人には、役割のマニュアルに入退社のマニュアルを足す", () => {
    expect(hrefs({ role: "member", isAdmin: false, isBackoffice: true })).toEqual(["member.html", "onoff.html"]);
    expect(hrefs({ role: "chief", isAdmin: false, isBackoffice: true })).toEqual(["leader.html", "onoff.html"]);
    expect(hrefs({ role: "member", isAdmin: true, isBackoffice: true })).toEqual(["member.html", "onoff.html", "admin.html"]);
  });
  it("does not show the onoff manual to a plain member（印のないメンバー・職制長・上長には入退社のマニュアルを出さない）", () => {
    expect(hrefs({ role: "member", isAdmin: false, isBackoffice: false })).not.toContain("onoff.html");
    expect(hrefs({ role: "member", isAdmin: false })).not.toContain("onoff.html");
    expect(hrefs({ role: "lead", isAdmin: false })).not.toContain("onoff.html");
    expect(hrefs({ role: "chief", isAdmin: false })).not.toContain("onoff.html");
  });
  it("does not show a manual to the owner（オーナーの見え方も同じ。印があっても出さない）", () => {
    expect(hrefs({ role: "member", isAdmin: false, isOwner: true })).toEqual([]);
    expect(hrefs({ role: "member", isAdmin: true, isOwner: true })).toEqual([]);
    expect(hrefs({ role: "member", isAdmin: false, isOwner: true, isBackoffice: true })).toEqual([]);
  });
});
