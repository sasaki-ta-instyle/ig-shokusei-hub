import { describe, expect, it } from "vitest";
import { effectiveRole, parseViewMode } from "@/lib/view-mode";
import { memberRoleLabel } from "@/lib/master-labels";

describe("管理者の見え方（管理者・職制長・上長・メンバー）", () => {
  it("cookie が無い・知らない値は役割で見る（権限の小さい方）", () => {
    expect(parseViewMode(undefined)).toBeNull();
    expect(parseViewMode("ADMIN")).toBeNull();
    expect(parseViewMode("work")).toBeNull();
    expect(parseViewMode("__proto__")).toBeNull();
    expect(parseViewMode("admin")).toBe("admin");
    expect(parseViewMode("lead")).toBe("lead");
    expect(parseViewMode("owner")).toBe("owner");
  });
  it("管理者が管理者として見るときだけ admin、役割で見るときは実務の役割", () => {
    expect(effectiveRole(true, "chief", "admin")).toBe("admin");
    expect(effectiveRole(true, "chief", null)).toBe("chief");
  });
  it("管理者は職制長・上長・メンバーの見え方にも切り替えられる", () => {
    expect(effectiveRole(true, "chief", "member")).toBe("member");
    // オーナーの見え方は役割メンバー（見られる範囲はオーナーの印で広げる。lib/session.ts）
    expect(effectiveRole(true, "chief", "owner")).toBe("member");
    expect(effectiveRole(false, "lead", "owner")).toBe("lead");
    expect(effectiveRole(true, "member", "lead")).toBe("lead");
    expect(effectiveRole(true, "lead", "chief")).toBe("chief");
  });
  it("管理者でない人は cookie を admin にしても管理者にならない", () => {
    expect(effectiveRole(false, "member", "admin")).toBe("member");
    expect(effectiveRole(false, "chief", "admin")).toBe("chief");
  });
  it("does not let a non-admin switch to another role via the cookie", () => {
    expect(effectiveRole(false, "member", "chief")).toBe("member");
    expect(effectiveRole(false, "member", "lead")).toBe("member");
  });
  it("一覧の表示は役割と管理者を並べる", () => {
    expect(memberRoleLabel("chief", true)).toBe("職制長・管理者");
    expect(memberRoleLabel("lead", false)).toBe("上長");
  });
});
