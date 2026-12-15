import { describe, expect, it } from "vitest";
import { BRAND_MISMATCH_MESSAGE, assertProjectBrand, type BrandForRule } from "@/lib/brand-rule";

/** 会社 1 のブランド 10（使える）・11（アーカイブ済み）、会社 2 のブランド 20。 */
const brands: Record<number, BrandForRule> = {
  10: { id: 10, companyId: 1, archivedAt: null },
  11: { id: 11, companyId: 1, archivedAt: new Date("2026-12-01T00:00:00Z") },
  20: { id: 20, companyId: 2, archivedAt: null },
};
const check = (companyId: number | null, brandId: number | null, previousBrandId: number | null = null) => () =>
  assertProjectBrand({ companyId, brandId, brand: brandId === null ? undefined : brands[brandId], previousBrandId });

describe("プロジェクトのブランド", () => {
  it("会社のブランドなら通る。ブランドなしはいつも通る", () => {
    expect(check(1, 10)).not.toThrow();
    expect(check(1, null)).not.toThrow();
    expect(check(null, null)).not.toThrow();
  });

  it("ほかの会社のブランドは拒否する", () => {
    expect(check(1, 20)).toThrow(BRAND_MISMATCH_MESSAGE);
  });

  it("会社が未設定ならブランドは付けられない", () => {
    expect(check(null, 10)).toThrow(BRAND_MISMATCH_MESSAGE);
  });

  it("会社を変えて今のブランドが合わなくなるときは、黙って外さずに拒否する", () => {
    // 会社 1・ブランド 10 のプロジェクトを会社 2 に変える（ブランドはそのまま）
    expect(check(2, 10, 10)).toThrow(BRAND_MISMATCH_MESSAGE);
    // 会社を外す
    expect(check(null, 10, 10)).toThrow(BRAND_MISMATCH_MESSAGE);
  });

  it("アーカイブしたブランドは新しく選べない", () => {
    expect(check(1, 11, null)).toThrow("アーカイブしたブランドは選べません");
    expect(check(1, 11, 10)).toThrow("アーカイブしたブランドは選べません");
  });

  it("もう付いているアーカイブ済みのブランドは、そのまま残せる（ほかの項目の保存を止めない）", () => {
    expect(check(1, 11, 11)).not.toThrow();
  });

  it("見つからないブランドは拒否する", () => {
    expect(() => assertProjectBrand({ companyId: 1, brandId: 99, brand: undefined, previousBrandId: null })).toThrow(
      "ブランドが見つかりません",
    );
  });
});
