/**
 * サービスのページのアカウント一覧の並べ方とまとめ方（ig-onoff の /services/[id] の並べ方）。純関数。
 * 並べ方は 名前 / サービス固有の項目。既定は「会社・テナント」の項目があればそれ → 「社員番号・従業員番号」→ 名前。
 * 削除済みはいつも下。「1つ選ぶ」の項目で並べたときは、値ごとに見出しを付けてまとめる。
 */
import { attrsOf, type FieldDef } from "./accounts";

export type ServiceAccountRow = {
  status: "ACTIVE" | "STOPPED" | "DELETED";
  displayName: string;
  attrs: unknown;
  person: { name: string } | null;
};

/** 並べ方のキー（name か attr:<項目の key>）。知らない値なら既定。 */
export function readServiceSort(raw: unknown, fields: FieldDef[]): string {
  if (typeof raw === "string" && (raw === "name" || fields.some((f) => `attr:${f.key}` === raw))) return raw;
  const companyField = fields.find((f) => /会社|テナント/.test(f.label));
  return companyField ? `attr:${companyField.key}` : "name";
}

export function fieldValue(a: { attrs: unknown }, f: FieldDef): string {
  const attrs = attrsOf(a);
  const v = Object.hasOwn(attrs, f.key) ? attrs[f.key] : undefined;
  return Array.isArray(v) ? v.join("・") : (v ?? "");
}

export function sortServiceAccounts<T extends ServiceAccountRow>(accounts: T[], fields: FieldDef[], sortKey: string): T[] {
  const sortField = sortKey.startsWith("attr:") ? fields.find((f) => `attr:${f.key}` === sortKey) : undefined;
  const numberField = fields.find((f) => /社員番号|従業員番号/.test(f.label));
  const ja = new Intl.Collator("ja", { numeric: true });
  const nameOf = (a: T) => a.person?.name ?? a.displayName;
  const cmpField = (a: T, b: T, f: FieldDef) => {
    const x = fieldValue(a, f);
    const y = fieldValue(b, f);
    if (!x || !y) return x ? -1 : y ? 1 : 0; // 空欄は下
    const ix = f.options?.indexOf(x) ?? -1;
    const iy = f.options?.indexOf(y) ?? -1;
    if (ix >= 0 && iy >= 0) return ix - iy; // 選択肢は並び順のとおり
    return ja.compare(x, y);
  };
  return [...accounts].sort(
    (a, b) =>
      (a.status === "DELETED" ? 1 : 0) - (b.status === "DELETED" ? 1 : 0) ||
      (sortField ? cmpField(a, b, sortField) : 0) ||
      (sortField && numberField && numberField !== sortField ? cmpField(a, b, numberField) : 0) ||
      ja.compare(nameOf(a), nameOf(b)),
  );
}

/** 並べた一覧を見出しでまとめる（「1つ選ぶ」の項目で並べたときだけ。それ以外は見出しなしの 1 つ）。 */
export function groupServiceAccounts<T extends ServiceAccountRow>(sorted: T[], fields: FieldDef[], sortKey: string): { label: string; items: T[] }[] {
  const sortField = sortKey.startsWith("attr:") ? fields.find((f) => `attr:${f.key}` === sortKey) : undefined;
  if (sortField?.type !== "select") return [{ label: "", items: sorted }];
  const out: { label: string; items: T[] }[] = [];
  for (const a of sorted) {
    const label = a.status === "DELETED" ? "削除済み" : fieldValue(a, sortField) || "（未入力）";
    const last = out[out.length - 1];
    if (last && last.label === label) last.items.push(a);
    else out.push({ label, items: [a] });
  }
  return out;
}
