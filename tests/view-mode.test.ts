import { describe, expect, it } from "vitest";
import { effectiveRole, parseViewMode } from "@/lib/view-mode";
import { memberRoleLabel } from "@/lib/master-labels";

describe("管理者の見え方（役割で見る ⇄ 管理者として見る）", () => {
  it("cookie が無い・知らない値は役割で見る（権限の小さい方）", () => {
    expect(parseViewMode(undefined)).toBe("work");
    expect(parseViewMode("ADMIN")).toBe("work");
    expect(parseViewMode("admin")).toBe("admin");
  });
  it("管理者が管理者として見るときだけ admin、役割で見るときは実務の役割", () => {
    expect(effectiveRole(true, "chief", "admin")).toBe("admin");
    expect(effectiveRole(true, "chief", "work")).toBe("chief");
  });
  it("管理者でない人は cookie を admin にしても管理者にならない", () => {
    expect(effectiveRole(false, "member", "admin")).toBe("member");
    expect(effectiveRole(false, "chief", "admin")).toBe("chief");
  });
  it("一覧の表示は役割と管理者を並べる", () => {
    expect(memberRoleLabel("chief", true)).toBe("職制長・管理者");
    expect(memberRoleLabel("lead", false)).toBe("上長");
  });
});
