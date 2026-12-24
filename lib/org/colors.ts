/**
 * 職制の色（spec「組織図」の職制の色）。組織図のスプレッドシートの部門の色を、職制ハブのデザインのトークンとして取り込んだもの。
 *
 * - 色の値の正本は app/globals.css の `--color-org-<key>`（塗り）と `--color-org-<key>-fg`（その上の文字）。ここには値を書かない
 * - ここはキーの一覧（選べる色・並び）と、部門の名前 → キーの対応だけを持つ（定義は 1 か所）
 * - shokusei.color は "default"（色なし。今までどおりの見た目）か、このキーのどれか
 * - 画面は orgColorClass() のクラス（`org-c-<key>`）を付け、`.org-dot` などが `--org` / `--org-fg` を使う
 */

export const ORG_COLOR_KEYS = ["keiri", "jinji", "system", "consulting", "creative", "pr", "ec", "marketing", "cs", "sales"] as const;
export type OrgColorKey = (typeof ORG_COLOR_KEYS)[number];

/** shokusei.color の「色なし」。 */
export const SHOKUSEI_COLOR_DEFAULT = "default";

/** 管理画面の選択肢に出す名前（組織図の部門の名前と色の呼び名）。 */
export const ORG_COLOR_LABEL: Readonly<Record<OrgColorKey, string>> = {
  keiri: "経理・秘書（緑）",
  jinji: "人事（オレンジ）",
  system: "システム（グレー）",
  consulting: "コンサルティング（紺）",
  creative: "クリエイティブ（青緑）",
  pr: "PR（ピンク）",
  ec: "EC・FC（青）",
  marketing: "マーケティング（黄）",
  cs: "CS（赤）",
  sales: "セールス（紫）",
};

const KEY_SET: ReadonlySet<string> = new Set(ORG_COLOR_KEYS);

export function isOrgColorKey(v: unknown): v is OrgColorKey {
  return typeof v === "string" && KEY_SET.has(v);
}

/** shokusei.color の値 → 色のキー。"default"・知らない値は null（色なし）。 */
export function shokuseiColorKey(color: string | null | undefined): OrgColorKey | null {
  return isOrgColorKey(color) ? color : null;
}

/** 色のクラス。色なしは ""（何も付けない = 今までどおり）。 */
export function orgColorClass(key: OrgColorKey | null | undefined): string {
  return key && isOrgColorKey(key) ? `org-c-${key}` : "";
}

/**
 * 組織図の部門の名前 → 色のキー。シートの部門が増えたり名前が変わったら、ここに 1 行足して globals.css に色を足す。
 * 照合は NFKC・空白（タブを含む）を外してから。
 */
const DIVISION_COLOR: Readonly<Record<string, OrgColorKey>> = {
  "経理・秘書": "keiri",
  人事: "jinji",
  システム: "system",
  コンサルティング: "consulting",
  クリエイティブ: "creative",
  PR: "pr",
  "EC・FC": "ec",
  マーケティング: "marketing",
  CS: "cs",
  セールス: "sales",
};

const normalize = (s: string) => s.normalize("NFKC").replace(/\s+/g, "");
const DIVISION_BY_KEY = new Map(Object.entries(DIVISION_COLOR).map(([name, key]) => [normalize(name), key] as const));

/** 部門の名前 → 色のキー。知らない部門は null。 */
export function divisionColorKey(divisionName: string): OrgColorKey | null {
  return DIVISION_BY_KEY.get(normalize(divisionName)) ?? null;
}
