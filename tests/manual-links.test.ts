import { describe, expect, it } from "vitest";
import { MANUAL_BASE_URL, manualLinksFor } from "@/lib/manual-links";

const hrefs = (a: Parameters<typeof manualLinksFor>[0]) => manualLinksFor(a).map((l) => l.href.replace(MANUAL_BASE_URL, ""));

describe("サイドバーの使い方マニュアル", () => {
  it("役割（見え方）に合ったマニュアルを出す", () => {
    expect(hrefs({ role: "member", isAdmin: false })).toEqual(["member.html"]);
    expect(hrefs({ role: "lead", isAdmin: false })).toEqual(["leader.html"]);
    expect(hrefs({ role: "chief", isAdmin: false })).toEqual(["leader.html"]);
    expect(hrefs({ role: "admin", isAdmin: true })).toEqual(["admin.html"]);
  });
  it("管理者がほかの役割で見ているときは管理者向けも足す", () => {
    expect(hrefs({ role: "chief", isAdmin: true })).toEqual(["leader.html", "admin.html"]);
    expect(hrefs({ role: "member", isAdmin: true })).toEqual(["member.html", "admin.html"]);
  });
  it("does not show a manual to the owner（オーナーの見え方も同じ）", () => {
    expect(hrefs({ role: "member", isAdmin: false, isOwner: true })).toEqual([]);
    expect(hrefs({ role: "member", isAdmin: true, isOwner: true })).toEqual([]);
  });
});
