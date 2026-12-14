/**
 * design.md §11・§16 の PR 例を再現するための時給（全員・全週で時給 5,000 円、割増 1.25、法定福利費 0）。
 * 例の数字は「時間 × 5,000」で作られているので、これを渡すと実際の給与の時給に置き換えた後も同じ数字になる。
 */
import type { Wage, WageLookup } from "@/lib/pl";

export const FLAT_WAGE: Wage = { hourly: 5000, overtimePremium: 1.25, welfarePct: 0 };
export const flatWage: WageLookup = () => FLAT_WAGE;
