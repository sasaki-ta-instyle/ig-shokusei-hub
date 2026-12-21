/**
 * アカウント台帳の純関数（ig-onoff の src/lib/accounts.ts から DB を使わない部分）。
 * サービス固有の項目（hr_services.fields）・項目の値（hr_accounts.attrs）・費用の概算・棚卸しの判定。
 */
import type { HrAccountStatus } from "@/db/schema";
import { daysUntil } from "./dates";

export { daysUntil };

export const ACCOUNT_STATUS: Record<HrAccountStatus, string> = { ACTIVE: "利用中", STOPPED: "停止中", DELETED: "削除済み" };
export const ACCOUNT_STATUSES = ["ACTIVE", "STOPPED", "DELETED"] as const satisfies readonly HrAccountStatus[];

/** サービス固有の項目定義。 */
export type FieldDef = { key: string; label: string; type: "text" | "select" | "multi"; options?: string[] };
export type Attrs = Record<string, string | string[]>;

function isFieldDef(f: unknown): f is FieldDef {
  if (!f || typeof f !== "object") return false;
  const x = f as Record<string, unknown>;
  return (
    typeof x.key === "string" &&
    typeof x.label === "string" &&
    (x.type === "text" || x.type === "select" || x.type === "multi") &&
    (x.options === undefined || (Array.isArray(x.options) && x.options.every((o) => typeof o === "string")))
  );
}

/** サービスの項目定義。形の合わないものは読まない。 */
export function serviceFields(s: { fields: unknown }): FieldDef[] {
  return Array.isArray(s.fields) ? s.fields.filter(isFieldDef) : [];
}

/** アカウントの項目の値（{ key: 値 | 値の配列 }）。形の合わない値は読まない。 */
export function attrsOf(a: { attrs: unknown }): Attrs {
  const out: Attrs = {};
  if (!a.attrs || typeof a.attrs !== "object" || Array.isArray(a.attrs)) return out;
  for (const [k, v] of Object.entries(a.attrs as Record<string, unknown>)) {
    if (typeof v === "string") out[k] = v;
    else if (Array.isArray(v) && v.every((x) => typeof x === "string")) out[k] = v as string[];
  }
  return out;
}

/** 表示用に「項目名：値」を並べる（複数選択は「・」）。 */
export function attrSummary(fields: FieldDef[], attrs: Attrs): string {
  return fields
    .map((f) => {
      const v = Object.hasOwn(attrs, f.key) ? attrs[f.key] : undefined;
      const text = Array.isArray(v) ? v.join("・") : (v ?? "");
      return text ? `${f.label}：${text}` : "";
    })
    .filter(Boolean)
    .join(" / ");
}

/** フォームからサービス固有項目を読む（name は attr.<key>）。 */
export function readAttrs(fields: FieldDef[], fd: FormData, max = 500): Attrs {
  const out: Attrs = {};
  for (const f of fields) {
    if (f.type === "multi") {
      const v = fd
        .getAll(`attr.${f.key}`)
        .map((x) => (typeof x === "string" ? x.trim().slice(0, max) : ""))
        .filter(Boolean);
      if (v.length) out[f.key] = v;
    } else {
      const raw = fd.get(`attr.${f.key}`);
      const v = typeof raw === "string" ? raw.trim().slice(0, max) : "";
      if (v) out[f.key] = v;
    }
  }
  return out;
}

/**
 * サービスの項目定義の JSON（画面の FieldsEditor が送る）を読む。名前の無い行は捨て、key が無ければ振り、重なれば _ を足す。
 * 読めない JSON は空。
 */
export function parseFieldDefs(raw: string, now: number = Date.now()): FieldDef[] {
  let arr: unknown;
  try {
    arr = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(arr)) return [];
  const seen = new Set<string>();
  return arr
    .filter((f): f is Record<string, unknown> => !!f && typeof f === "object" && typeof (f as { label?: unknown }).label === "string" && !!(f as { label: string }).label.trim())
    .map((f, i) => {
      let key = (typeof f.key === "string" && f.key.trim()) || `f${now.toString(36)}${i}`;
      while (seen.has(key)) key = `${key}_`;
      seen.add(key);
      const type: FieldDef["type"] = f.type === "select" || f.type === "multi" ? f.type : "text";
      const options =
        type === "text"
          ? undefined
          : (Array.isArray(f.options) ? f.options : []).filter((o): o is string => typeof o === "string").map((o) => o.trim()).filter(Boolean);
      return { key, label: (f.label as string).trim(), type, ...(options ? { options } : {}) };
    });
}

/** 氏名の比べ方：空白と括弧書き（旧姓など）を無視する。 */
export const normalizeName = (s: string) => s.replace(/[\s\u3000]/g, "").replace(/[（(].*?[)）]/g, "");

export const EMAIL_RE = /[\w.+-]+@[\w-]+(\.[\w-]+)+/;

/** 文字列の中の最初のメールアドレス（小文字）。 */
export function firstEmail(text: string | null | undefined): string | null {
  return text?.match(EMAIL_RE)?.[0].toLowerCase() ?? null;
}

/**
 * 月額の概算 = 人数によらない月額 ＋ 1 アカウントあたりの月額 × アカウント数。
 * 契約アカウント総数（seatLimit）があればその数で払っているものとして計算し、無ければ利用中の数で計算する。単価が無ければ null。
 */
export function monthlyCost(s: { unitPrice: number | null; fixedPrice: number | null; seatLimit: number | null }, activeCount: number): number | null {
  if (s.unitPrice == null && s.fixedPrice == null) return null;
  return (s.fixedPrice ?? 0) + (s.unitPrice ?? 0) * (s.seatLimit ?? activeCount);
}

export const yen = (n: number) => `${n.toLocaleString("ja-JP")}円`;

/** 棚卸しからこの日数がたったら「そろそろ突き合わせる」。 */
export const CHECK_STALE_DAYS = 180;

/** 棚卸しの状態。stale = 一度もしていない / CHECK_STALE_DAYS 日以上前。 */
export function checkStatus(s: { checkedAt: Date | null }, today: Date): { stale: boolean } {
  return { stale: !s.checkedAt || -daysUntil(s.checkedAt, today) >= CHECK_STALE_DAYS };
}

/** 更新日を次の周期に進める（年払いなら 1 年後、それ以外は 1 か月後）。 */
export function nextRenewal(renewalDate: Date, billing: string | null): Date {
  const d = new Date(renewalDate);
  if (billing === "年払い") d.setUTCFullYear(d.getUTCFullYear() + 1);
  else d.setUTCMonth(d.getUTCMonth() + 1);
  return d;
}
