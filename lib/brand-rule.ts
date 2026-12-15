/**
 * プロジェクトのブランドの決まり（純関数）。保存処理（app/p/_lib/mutations.ts）が DB から読んだ値を渡して呼ぶ。
 * - ブランドはプロジェクトの会社のものだけ。会社を変えて今のブランドが合わなくなるときも、黙って外さずに拒否する
 * - アーカイブしたブランドは新しく選べない（もう付いているものは、そのまま残せる）
 */
import { ValidationError } from "./validate";

export type BrandForRule = { id: number; companyId: number; archivedAt: Date | null };

export const BRAND_MISMATCH_MESSAGE = "ブランドは会社のものから選んでください";

export function assertProjectBrand(input: {
  /** 保存後の会社（null = 未設定）。 */
  companyId: number | null;
  /** 保存後のブランド（null = なし）。 */
  brandId: number | null;
  /** brandId のブランド。見つからなければ undefined。 */
  brand: BrandForRule | undefined;
  /** 保存前のブランド。同じなら「新しく選んだ」ことにならない。 */
  previousBrandId: number | null;
}): void {
  const { companyId, brandId, brand, previousBrandId } = input;
  if (brandId === null) return;
  if (!brand || brand.id !== brandId) throw new ValidationError("ブランドが見つかりません");
  if (companyId === null || brand.companyId !== companyId) throw new ValidationError(BRAND_MISMATCH_MESSAGE);
  if (brand.archivedAt !== null && brandId !== previousBrandId) {
    throw new ValidationError("アーカイブしたブランドは選べません");
  }
}
