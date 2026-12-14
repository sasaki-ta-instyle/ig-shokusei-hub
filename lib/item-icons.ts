/**
 * プロジェクト・タスクに付けられるアイコン（Phosphor Icons のうち、仕事の種類が分かるものに絞った一覧）。
 * DB には下のキー（kebab-case）だけを入れる。表示の対応は components/ui/ItemIcon.tsx。
 * 足すときは、ここに 1 行と ItemIcon.tsx の対応に 1 行（型で書き漏れが分かる）。
 */
export const ITEM_ICONS = [
  { key: "star", label: "注目" },
  { key: "flag", label: "目標" },
  { key: "target", label: "KPI" },
  { key: "rocket", label: "ローンチ" },
  { key: "lightbulb", label: "アイデア" },
  { key: "chart-line-up", label: "数字" },
  { key: "currency-jpy", label: "お金" },
  { key: "briefcase", label: "案件" },
  { key: "handshake", label: "取引" },
  { key: "storefront", label: "店舗" },
  { key: "shopping-cart", label: "EC" },
  { key: "package", label: "商品" },
  { key: "flask", label: "開発" },
  { key: "drop", label: "化粧品" },
  { key: "fork-knife", label: "飲食" },
  { key: "t-shirt", label: "ファッション" },
  { key: "palette", label: "デザイン" },
  { key: "pen-nib", label: "アートディレクション" },
  { key: "pencil-simple-line", label: "執筆" },
  { key: "camera", label: "撮影" },
  { key: "video-camera", label: "動画" },
  { key: "image", label: "画像" },
  { key: "browser", label: "Web・LP" },
  { key: "device-mobile", label: "アプリ" },
  { key: "code", label: "開発（コード）" },
  { key: "megaphone", label: "PR・広告" },
  { key: "newspaper", label: "リリース" },
  { key: "instagram-logo", label: "SNS" },
  { key: "envelope-simple", label: "メール" },
  { key: "presentation-chart", label: "プレゼン" },
  { key: "file-text", label: "資料" },
  { key: "calendar-check", label: "イベント" },
  { key: "chats-circle", label: "会議" },
  { key: "users-three", label: "チーム" },
  { key: "user-plus", label: "採用" },
  { key: "graduation-cap", label: "育成" },
  { key: "scales", label: "制度" },
  { key: "gear", label: "仕組み" },
  { key: "magnifying-glass", label: "調査" },
  { key: "check-circle", label: "確認" },
  { key: "truck", label: "物流" },
  { key: "buildings", label: "会社" },
] as const;

export type ItemIconKey = (typeof ITEM_ICONS)[number]["key"];

const KEYS: ReadonlySet<string> = new Set(ITEM_ICONS.map((i) => i.key));

export function isItemIcon(x: unknown): x is ItemIconKey {
  return typeof x === "string" && KEYS.has(x);
}

export function itemIconLabel(key: ItemIconKey): string {
  return ITEM_ICONS.find((i) => i.key === key)!.label;
}
