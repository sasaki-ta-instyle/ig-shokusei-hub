/**
 * 貸与物（ig-onoff の src/lib/assets.ts を移したもの）。種別・状態の選択肢、一覧の枠、その他の項目（attrs）、CSV。
 * 元は「貸与状況一覧(社用携帯/PC関連)」スプシ。元スプシにあった PIN などを備考やその他の項目にそのまま移している。
 */
import type { HrAsset, HrPerson } from "@/db/schema";
import { normalizeName } from "./accounts";
import { normHeader as norm } from "./csv";
import { CsvFormatError, type AuditEntry, type ImportResult } from "./types";

/** 種別。元スプシのシートと同じ。 */
export const ASSET_CATEGORIES = ["ノートPC", "デスクトップPC", "携帯電話", "PC周辺機器", "モニター", "OA機器・タブレット"] as const;

/** 利用状況。元スプシの値をそのまま使う（「保管中」は「保管」に寄せる）。 */
export const ASSET_STATUSES = ["利用中", "利用予定", "リース", "保管", "廃棄予定", "廃棄済み", "譲渡", "故障", "使用不可", "返却済み"] as const;
/**
 * 誰かが持っている状態（一覧の「貸与」の枠。退職時に返してもらうもの）。リースも人が持っているので含む。
 * 貸与の枠・退職の手続きの「返してもらう貸与物」・一目の数・人のページ・退職者が持ったままの知らせは、どれもこれ 1 つで決める。
 */
export const HELD_STATUSES: readonly string[] = ["利用中", "利用予定", "リース"];
/** 状態が「人が持っている」か。 */
export const isHeldStatus = (status: string): boolean => HELD_STATUSES.includes(status);

/** 一覧の枠。貸与・保管以外（廃棄・譲渡・故障・使用不可・返却済み など）はすべて「廃棄」の枠。 */
export const ASSET_VIEWS = [
  { key: "lent", label: "貸与" },
  { key: "stock", label: "保管" },
  { key: "gone", label: "廃棄" },
  { key: "all", label: "すべて" },
] as const;
export type AssetView = (typeof ASSET_VIEWS)[number]["key"];
const LENT = HELD_STATUSES;
const STOCK: readonly string[] = ["保管"];

/** 状態がその枠に入るか。 */
export function assetInView(view: AssetView, status: string): boolean {
  if (view === "lent") return LENT.includes(status);
  if (view === "stock") return STOCK.includes(status);
  if (view === "gone") return !LENT.includes(status) && !STOCK.includes(status);
  return true;
}

/** 枠に入る状態の一覧（SQL の in / not in 用）。all は null。 */
export function assetViewStatuses(view: AssetView): { in: readonly string[] } | { notIn: readonly string[] } | null {
  if (view === "lent") return { in: LENT };
  if (view === "stock") return { in: STOCK };
  if (view === "gone") return { notIn: [...LENT, ...STOCK] };
  return null;
}

export function isAssetCategory(v: string): v is (typeof ASSET_CATEGORIES)[number] {
  return (ASSET_CATEGORIES as readonly string[]).includes(v);
}

export function normalizeStatus(s: string): string {
  const t = s.trim();
  return t === "保管中" ? "保管" : t || "保管";
}

export type AssetAttrs = Record<string, string>;
export function assetAttrs(a: { attrs: unknown }): AssetAttrs {
  const out: AssetAttrs = {};
  if (!a.attrs || typeof a.attrs !== "object" || Array.isArray(a.attrs)) return out;
  for (const [k, v] of Object.entries(a.attrs as Record<string, unknown>)) if (typeof v === "string") out[k] = v;
  return out;
}
/** 「項目：値」を 1 行ずつ（画面の入力欄用）。 */
export const attrsToLines = (attrs: AssetAttrs) =>
  Object.entries(attrs)
    .map(([k, v]) => `${k}：${v}`)
    .join("\n");
export function linesToAttrs(text: string): AssetAttrs {
  const out: AssetAttrs = {};
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*(.+?)\s*[：:]\s*(.*)$/);
    if (m && m[2].trim()) out[m[1]] = m[2].trim();
  }
  return out;
}
/** CSV 用。「項目：値 / 項目：値」。 */
const attrsToCsv = (attrs: AssetAttrs) =>
  Object.entries(attrs)
    .map(([k, v]) => `${k}：${v.replace(/\n/g, " ")}`)
    .join(" / ");
export function csvToAttrs(text: string): AssetAttrs {
  const out: AssetAttrs = {};
  for (const part of text.split(/\s+\/\s+/)) {
    const m = part.match(/^\s*(.+?)\s*[：:]\s*(.*)$/);
    if (m && m[2].trim()) out[m[1]] = m[2].trim();
  }
  return out;
}

/** 利用者の表示（社員につながっていれば氏名、なければ自由記入）。 */
export const holderLabel = (a: { person?: Pick<HrPerson, "name"> | null; holder: string | null }) => a.person?.name ?? a.holder ?? "";

/** 一覧・履歴での名前（管理番号、無ければデバイス名）。 */
export const assetLabel = (a: { assetNo: string | null; name: string | null }) => a.assetNo ?? a.name ?? "";

// ── CSV ───────────────────────────────────────────────────

/** 出力の列。取り込みは見出しの名前で読む（元スプシの見出しも受け付ける。知らない見出しは「その他の項目」に入る）。 */
export const ASSET_COLUMNS = [
  { key: "id", label: "ID", aliases: [] },
  { key: "category", label: "種別", aliases: [] },
  { key: "assetNo", label: "管理番号", aliases: [] },
  { key: "status", label: "状態", aliases: ["利用状況"] },
  { key: "name", label: "デバイス名", aliases: [] },
  { key: "spec", label: "仕様", aliases: ["容量"] },
  { key: "person", label: "利用者（社員）", aliases: [] },
  { key: "holder", label: "利用者（その他）", aliases: [] },
  { key: "holderAny", label: "利用者名", aliases: ["利用者", "貸与者"] }, // 取り込み専用。社員に当たれば社員、なければ「その他」
  { key: "place", label: "利用部門・設置場所", aliases: ["利用部門", "設置場所"] },
  { key: "phone", label: "電話番号", aliases: [] },
  { key: "attrs", label: "その他の項目", aliases: [] },
  { key: "note", label: "備考", aliases: ["メモ"] },
] as const;
type Key = (typeof ASSET_COLUMNS)[number]["key"];
const EXPORT_KEYS: Key[] = ["id", "category", "assetNo", "status", "name", "spec", "person", "holder", "place", "phone", "attrs", "note"];

export type AssetWithPerson = HrAsset & { person: Pick<HrPerson, "name"> | null };
export function assetRows(assets: AssetWithPerson[]) {
  const label = (k: Key) => ASSET_COLUMNS.find((c) => c.key === k)!.label;
  return [
    EXPORT_KEYS.map(label),
    ...assets.map((a) => [
      a.id,
      a.category,
      a.assetNo,
      a.status,
      a.name,
      a.spec,
      a.person?.name,
      a.person ? "" : a.holder,
      a.place,
      a.phone,
      attrsToCsv(assetAttrs(a)),
      a.note,
    ]),
  ];
}

const DASH = /^[-‐ー－]$/;

export type AssetInsert = {
  category: string;
  assetNo?: string;
  status: string;
  name?: string;
  spec?: string;
  personId?: number;
  holder?: string;
  place?: string;
  phone?: string;
  note?: string;
  attrs: AssetAttrs;
};
export type AssetPatch = Partial<{
  category: string;
  assetNo: string;
  status: string;
  name: string;
  spec: string;
  personId: number | null;
  holder: string | null;
  place: string;
  phone: string;
  note: string;
  attrs: AssetAttrs;
}>;

export type AssetStore = {
  createAsset(data: AssetInsert): Promise<HrAsset>;
  updateAsset(id: number, patch: AssetPatch): Promise<HrAsset>;
  audit(e: AuditEntry): Promise<void>;
};

/**
 * 貸与物 CSV を取り込む。見出しは「管理番号」のある行。種別の列が無ければ category を使う。
 * 照合は ID → 管理番号（同じ番号が 1 件だけのとき）。管理番号もデバイス名も無い行は読み飛ばす。見つからなければ追加。
 * 利用者は社員の氏名で探し（同名が 1 人だけ、在籍者を優先）、当たらなければ「その他の利用者」に入れる。空欄は消さない。
 */
export async function importAssets(
  rows: string[][],
  data: { people: HrPerson[]; assets: HrAsset[] },
  opts: { dryRun: boolean; category?: string },
  store: AssetStore,
): Promise<ImportResult> {
  const hIdx = rows.findIndex((r) => r.some((c) => norm(c) === "管理番号"));
  if (hIdx < 0) throw new CsvFormatError("見出しに「管理番号」の列が見つかりません");
  const map = new Map<Key, number>();
  const extra: { i: number; label: string }[] = [];
  rows[hIdx].forEach((h, i) => {
    const n = norm(h);
    if (!n || n === "No" || n === "No.") return;
    const col = ASSET_COLUMNS.find((c) => norm(c.label) === n || (c.aliases as readonly string[]).some((a) => norm(a) === n));
    if (col && !map.has(col.key)) map.set(col.key, i);
    else extra.push({ i, label: h.trim() + (col ? "2" : "") });
  });
  if (!map.has("category") && !opts.category) throw new CsvFormatError("「種別」の列が無いときは、種別を選んでください");
  const get = (r: string[], k: Key) => {
    const i = map.get(k);
    return i == null ? "" : (r[i] ?? "").trim();
  };

  const { people } = data;
  const assets = [...data.assets];
  const result: ImportResult = { created: 0, updated: 0, unchanged: 0, skipped: [], samples: [] };
  const note = (s: string) => {
    if (result.samples.length < 12) result.samples.push(s);
  };
  const seenNo = new Set<string>();
  const findPerson = (name: string) => {
    const same = people.filter((p) => normalizeName(p.name) === normalizeName(name));
    if (same.length <= 1) return same[0] ?? null;
    const active = same.filter((p) => p.status === "ACTIVE");
    return active.length === 1 ? active[0] : null;
  };

  for (const [n, r] of rows.slice(hIdx + 1).entries()) {
    const line = `${hIdx + n + 2}行目`;
    const assetNo = get(r, "assetNo");
    const name = get(r, "name");
    if (!assetNo && !name) continue;
    const category = get(r, "category") || opts.category || "";
    if (!isAssetCategory(category)) {
      result.skipped.push(`${line}: 種別「${category}」が読めません`);
      continue;
    }

    // 利用者：社員の列 → 利用者名（社員に当たれば社員）→ その他
    const personName = get(r, "person") || get(r, "holderAny");
    const person = personName ? findPerson(personName) : null;
    const holder = get(r, "holder") || (!person && personName && !DASH.test(personName) ? personName : "");
    if (get(r, "person") && !person) note(`${line}: 社員「${get(r, "person")}」が見つからないので、その他の利用者に入れました`);

    const attrs: AssetAttrs = csvToAttrs(get(r, "attrs"));
    for (const { i, label } of extra) {
      const v = (r[i] ?? "").trim();
      if (v && !DASH.test(v)) attrs[label] = v;
    }
    const fields = {
      category,
      assetNo: assetNo || undefined,
      status: get(r, "status") ? normalizeStatus(get(r, "status")) : undefined,
      name: name || undefined,
      spec: get(r, "spec") || undefined,
      personId: person?.id,
      holder: holder || undefined,
      place: get(r, "place") || undefined,
      phone: get(r, "phone") && !DASH.test(get(r, "phone")) ? get(r, "phone") : undefined,
      note: get(r, "note") || undefined,
    };

    const id = Number(get(r, "id"));
    const sameNo = assetNo ? assets.filter((a) => a.assetNo === assetNo) : [];
    // 同じ CSV の中で同じ管理番号が 2 回出たら、上の行を書き換えずに別の物として追加する
    const repeated = !id && !!assetNo && seenNo.has(assetNo);
    if (assetNo) seenNo.add(assetNo);
    if (repeated) note(`${line}: 管理番号 ${assetNo} が CSV の中で重複しているので、別の物として追加します`);
    const target = repeated ? undefined : ((id ? assets.find((a) => a.id === id) : undefined) ?? (sameNo.length === 1 ? sameNo[0] : undefined));
    if (!target && !repeated && sameNo.length > 1) {
      result.skipped.push(`${line}: 管理番号 ${assetNo} が台帳に複数あります（ID の列を残してください）`);
      continue;
    }
    const label = `${assetNo || name}${person ? `（${person.name}）` : holder ? `（${holder}）` : ""}`;

    if (!target) {
      result.created++;
      note(`追加: ${category} ${label}`);
      if (!opts.dryRun) {
        const a = await store.createAsset({ ...fields, status: fields.status ?? "保管", attrs });
        assets.push(a);
        await store.audit({ entity: "asset", entityId: a.id, personId: a.personId, action: "追加", summary: `貸与物を追加：${category} ${label}（CSV）` });
      }
      continue;
    }
    const next: AssetPatch = {};
    for (const [k, v] of Object.entries(fields) as [keyof typeof fields, string | number | undefined][]) {
      if (v !== undefined && v !== target[k]) (next as Record<string, unknown>)[k] = v;
    }
    // 社員に当たったら「その他の利用者」は空に、その他に入れたら社員は外す
    if (person && target.holder) next.holder = null;
    if (!person && holder && target.personId) next.personId = null;
    const merged = { ...assetAttrs(target), ...attrs };
    if (JSON.stringify(merged) !== JSON.stringify(assetAttrs(target))) next.attrs = merged;
    if (!Object.keys(next).length) {
      result.unchanged++;
      continue;
    }
    result.updated++;
    note(`更新: ${label}（${Object.keys(next).length} 項目）`);
    if (!opts.dryRun) {
      const a = await store.updateAsset(target.id, next);
      Object.assign(target, a);
      await store.audit({ entity: "asset", entityId: a.id, personId: a.personId, action: "変更", summary: `貸与物を変更：${label}（CSV）` });
    }
  }
  return result;
}
