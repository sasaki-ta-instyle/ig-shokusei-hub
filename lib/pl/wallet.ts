/**
 * 財布（design.md §4-6）= 予算 / 使った / 約束済み / 使える残り。
 * 使える残り = 予算 − 使った − 約束済み。
 * 人件費の約束済みは見込み（直近 4 週の平均 × 残り週 × 単価）。画面では「見込み」と明記する。
 */
/** labor = 人件費、staff = 社員以外の人件費、orders = 社内外注、external = 社外支出。 */
export type WalletBreakdown = { labor: number; staff: number; orders: number; external: number };

export type Wallet = {
  budget: number;
  used: number;
  committed: number;
  remaining: number;
  usedBreakdown: WalletBreakdown;
  committedBreakdown: WalletBreakdown;
};

const total = (b: WalletBreakdown) => b.labor + b.staff + b.orders + b.external;

export function wallet(input: { budget: number; used: WalletBreakdown; committed: WalletBreakdown }): Wallet {
  const used = total(input.used);
  const committed = total(input.committed);
  return {
    budget: input.budget,
    used,
    committed,
    remaining: input.budget - used - committed,
    usedBreakdown: { ...input.used },
    committedBreakdown: { ...input.committed },
  };
}
