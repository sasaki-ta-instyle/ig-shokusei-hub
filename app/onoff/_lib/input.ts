/**
 * 入退社のフォームの読み方（lib/validate の上に、日付・CSV ファイル・社員の追加アドレスを足したもの）。
 */
import * as v from "@/lib/validate";
import { parseDate } from "@/lib/onoff/dates";

/** 任意の日付（空なら null。形が違えば ValidationError）。hr_ の日付列と同じく UTC 0 時の Date。 */
export function optDate(fd: FormData, name: string, label: string): Date | null {
  const raw = v.optionalText(fd, name, label, { max: 10 });
  if (raw === null) return null;
  const d = parseDate(v.isoDate(fd, name, label));
  if (!d) throw new v.ValidationError(`${label}を正しい日付で入力してください`);
  return d;
}

/** 任意の 0 以上の整数（空なら null）。 */
export function optNonNegInt(fd: FormData, name: string, label: string): number | null {
  return v.optionalInt(fd, name, label, { min: 0, max: 2_147_483_647 });
}

/** CSV ファイル（10MB まで）。 */
export async function csvFile(fd: FormData): Promise<ArrayBuffer> {
  const file = fd.get("file");
  if (!(file instanceof File) || file.size === 0) throw new v.ValidationError("CSV ファイルを選んでください");
  if (file.size > 10 * 1024 * 1024) throw new v.ValidationError("CSV ファイルが大きすぎます（10MB まで）");
  return file.arrayBuffer();
}

/** 同じ name の複数の文字列（チェックボックス群）。長すぎる値・知らない値は拒否。 */
export function textList(fd: FormData, name: string, label: string, allowed?: readonly string[]): string[] {
  const out: string[] = [];
  for (const x of fd.getAll(name)) {
    if (typeof x !== "string" || x.length > 200 || (allowed && !allowed.includes(x))) {
      throw new v.ValidationError(`${label}の値が正しくありません`);
    }
    if (x.trim()) out.push(x.trim());
  }
  return [...new Set(out)];
}
