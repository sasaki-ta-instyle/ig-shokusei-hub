/**
 * 個人の担った金額（design.md §6）
 *   = 職制のその会社での収入（予算 ＋ 社内売上）× 本人のログ時間 / 職制のその会社のログ時間合計
 * 合計時間が 0 なら 0。
 */
export function contributedAmount(input: {
  companyIncome: number;
  memberHours: number;
  totalHours: number;
}): number {
  const { companyIncome, memberHours, totalHours } = input;
  if (memberHours < 0 || totalHours < 0 || memberHours > totalHours) {
    throw new Error(`contributedAmount: invalid hours member=${memberHours} total=${totalHours}`);
  }
  if (totalHours === 0) return 0;
  return Math.round((companyIncome * memberHours) / totalHours);
}
