/** cost = 時間 × 単価（社内外注の合意金額の初期値などに使う）。円は四捨五入して整数。人件費は wage.ts の logCost。 */
export function cost(hours: number, hourlyRate: number): number {
  if (!Number.isFinite(hours) || !Number.isFinite(hourlyRate)) {
    throw new Error(`cost: invalid input hours=${hours} rate=${hourlyRate}`);
  }
  return Math.round(hours * hourlyRate);
}

/** 配列の合計（浮動小数の誤差を避けるため円は整数で足す前提）。 */
export function sum(values: readonly number[]): number {
  let s = 0;
  for (const v of values) s += v;
  return s;
}
