/**
 * アーカイブしたものの削除：消せる人（archive.delete / project.delete）と、消せないときの文言。
 * 消せる条件（アーカイブ済みだけ・使われていたら消さない）は lib/archive-delete.ts が DB の外部キーで判定する。
 */
import { describe, expect, it } from "vitest";
import { can, type Actor } from "@/lib/authz";
import { blockedMessage, referenceLabel, referencingTable } from "@/lib/archive-delete-rules";

const OWN = 2;
const OTHER = 1;
function actor(role: Actor["role"]): Actor {
  return {
    id: 10,
    name: "x",
    role,
    baseRole: role === "admin" ? "chief" : role,
    isAdmin: role === "admin",
    primaryShokuseiId: OWN,
    shokuseiIds: new Set([OWN]),
    subordinateIds: new Set(),
  };
}

describe("削除できる人", () => {
  it("マスタ（職制・会社・ブランド・メンバー・指標）は職制長と管理者だけ", () => {
    expect(can(actor("admin"), "archive.delete", null)).toBe(true);
    expect(can(actor("chief"), "archive.delete", null)).toBe(true);
    expect(can(actor("lead"), "archive.delete", null)).toBe(false);
    expect(can(actor("member"), "archive.delete", null)).toBe(false);
    expect(can(null, "archive.delete", null)).toBe(false);
  });

  it("職制長はマスタを編集できなくても削除はできる（master.edit とは別）", () => {
    expect(can(actor("chief"), "master.edit", null)).toBe(false);
    expect(can(actor("chief"), "archive.delete", null)).toBe(true);
  });

  it("プロジェクトは管理者と、その職制の職制長だけ。上長はアーカイブできても削除はできない", () => {
    expect(can(actor("admin"), "project.delete", { shokuseiId: OTHER })).toBe(true);
    expect(can(actor("chief"), "project.delete", { shokuseiId: OWN })).toBe(true);
    expect(can(actor("chief"), "project.delete", { shokuseiId: OTHER })).toBe(false);
    expect(can(actor("lead"), "project.delete", { shokuseiId: OWN })).toBe(false);
    expect(can(actor("member"), "project.delete", { shokuseiId: OWN })).toBe(false);
  });
});

describe("消せないときの文言", () => {
  it("外部キー違反（23503）から参照している表を取る（drizzle が cause に包んでも取れる）", () => {
    expect(referencingTable({ code: "23503", table: "work_logs" })).toBe("work_logs");
    expect(referencingTable({ message: "x", cause: { code: "23503", table: "assignments" } })).toBe("assignments");
    expect(referencingTable({ code: "23503", detail: 'Key (id)=(3) is still referenced from table "projects".' })).toBe("projects");
  });

  it("外部キー違反でなければ null（ほかのエラーは握りつぶさない）", () => {
    expect(referencingTable({ code: "23505", table: "companies" })).toBeNull();
    expect(referencingTable(new Error("boom"))).toBeNull();
    expect(referencingTable(null)).toBeNull();
  });

  it("表の名前を画面の呼び名にする。知らない表・prototype のキーは「ほかの記録」", () => {
    expect(referenceLabel("work_logs")).toBe("ログ");
    expect(referenceLabel("unknown_table")).toBe("ほかの記録");
    expect(referenceLabel("constructor")).toBe("ほかの記録");
    expect(referenceLabel(undefined)).toBe("ほかの記録");
    expect(blockedMessage("company", "assignments")).toBe(
      "この会社は担当表で使われているため削除できません。アーカイブのままにしておいてください",
    );
  });
});
