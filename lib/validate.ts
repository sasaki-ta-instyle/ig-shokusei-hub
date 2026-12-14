/**
 * サーバ側の入力検証（FormData / JSON）。未知・不正な値は ValidationError で拒否する（fail-closed）。
 * Server Action・Route Handler の入口で使い、catch して利用者向けの文言を返す。
 */
import { isIsoDate } from "@/lib/dates";

export class ValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ValidationError";
  }
}

type Src = FormData | Record<string, unknown>;

function raw(src: Src, name: string): unknown {
  if (src instanceof FormData) {
    const v = src.get(name);
    return v === null ? undefined : v;
  }
  return Object.hasOwn(src, name) ? src[name] : undefined;
}

function isBlank(v: unknown): boolean {
  return v === undefined || v === null || (typeof v === "string" && v.trim() === "");
}

/** 必須の文字列（前後の空白は落とす）。 */
export function text(src: Src, name: string, label: string, opts: { max?: number } = {}): string {
  const v = raw(src, name);
  if (isBlank(v) || typeof v !== "string") throw new ValidationError(`${label}を入力してください`);
  const s = v.trim();
  if (s.length > (opts.max ?? 200)) throw new ValidationError(`${label}が長すぎます`);
  return s;
}

/** 任意の文字列。空なら null。 */
export function optionalText(src: Src, name: string, label: string, opts: { max?: number } = {}): string | null {
  const v = raw(src, name);
  if (isBlank(v)) return null;
  return text(src, name, label, opts);
}

/** 整数。 */
export function int(src: Src, name: string, label: string, opts: { min?: number; max?: number } = {}): number {
  const v = raw(src, name);
  const s = typeof v === "number" ? String(v) : typeof v === "string" ? v.trim().replace(/,/g, "") : "";
  if (!/^-?\d+$/.test(s)) throw new ValidationError(`${label}は整数で入力してください`);
  const n = Number(s);
  if (!Number.isSafeInteger(n)) throw new ValidationError(`${label}が大きすぎます`);
  if (opts.min !== undefined && n < opts.min) throw new ValidationError(`${label}は ${opts.min} 以上にしてください`);
  if (opts.max !== undefined && n > opts.max) throw new ValidationError(`${label}は ${opts.max} 以下にしてください`);
  return n;
}

/** 任意の整数。空なら null。 */
export function optionalInt(src: Src, name: string, label: string, opts: { min?: number; max?: number } = {}): number | null {
  return isBlank(raw(src, name)) ? null : int(src, name, label, opts);
}

/** id（正の整数）。 */
export function id(src: Src, name: string, label: string): number {
  return int(src, name, label, { min: 1, max: 2_147_483_647 });
}

/** 小数（scale 桁まで）。numeric 列にそのまま入れる文字列で返す。 */
export function decimal(
  src: Src,
  name: string,
  label: string,
  opts: { min?: number; max?: number; scale?: number } = {},
): string {
  const v = raw(src, name);
  const s = typeof v === "number" ? String(v) : typeof v === "string" ? v.trim() : "";
  const scale = opts.scale ?? 2;
  if (!new RegExp(`^\\d+(\\.\\d{1,${scale}})?$`).test(s)) {
    throw new ValidationError(`${label}は小数点以下 ${scale} 桁までの数で入力してください`);
  }
  const n = Number(s);
  if (opts.min !== undefined && n < opts.min) throw new ValidationError(`${label}は ${opts.min} 以上にしてください`);
  if (opts.max !== undefined && n > opts.max) throw new ValidationError(`${label}は ${opts.max} 以下にしてください`);
  return String(n);
}

/** 'YYYY-MM-DD'。 */
export function isoDate(src: Src, name: string, label: string): string {
  const v = raw(src, name);
  if (!isIsoDate(v)) throw new ValidationError(`${label}を正しい日付で入力してください`);
  return v;
}

/** 許された値のどれか。 */
export function oneOf<T extends string>(src: Src, name: string, label: string, allowed: readonly T[]): T {
  const v = raw(src, name);
  if (typeof v !== "string" || !(allowed as readonly string[]).includes(v)) {
    throw new ValidationError(`${label}の値が正しくありません`);
  }
  return v as T;
}

/** チェックボックス（"on" / "true" / "1" で true、無ければ false）。 */
export function bool(src: Src, name: string): boolean {
  const v = raw(src, name);
  return v === "on" || v === "true" || v === "1" || v === true;
}

/** 同じ name の複数値（チェックボックス群）を id の配列に。 */
export function idList(src: FormData, name: string, label: string): number[] {
  const out: number[] = [];
  for (const v of src.getAll(name)) {
    if (typeof v !== "string" || !/^\d{1,9}$/.test(v) || Number(v) <= 0) {
      throw new ValidationError(`${label}の値が正しくありません`);
    }
    out.push(Number(v));
  }
  return [...new Set(out)];
}

/** 時刻 'HH:MM'（00:00〜23:59）。 */
export function hhmm(src: Src, name: string, label: string): string {
  const v = raw(src, name);
  const s = typeof v === "string" ? v.trim() : "";
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(s);
  if (!m) throw new ValidationError(`${label}は 10:00 の形（00:00〜23:59）で入力してください`);
  return s;
}

/** 月日 'MM-DD'（その月にある日。2 月は 29 日まで）。 */
export function monthDay(src: Src, name: string, label: string): string {
  const v = raw(src, name);
  const s = typeof v === "string" ? v.trim() : "";
  const m = /^(\d{2})-(\d{2})$/.exec(s);
  const DAYS = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (!m) throw new ValidationError(`${label}は 12-29 の形（月-日）で入力してください`);
  const month = Number(m[1]);
  const day = Number(m[2]);
  if (month < 1 || month > 12 || day < 1 || day > DAYS[month - 1]) throw new ValidationError(`${label}の月日がありません`);
  return s;
}
