/**
 * 入退社の選択肢の正本（ig-onoff から移したもの）。
 * 元スプレッドシート「Jinjer入社時登録確認」の引用リスト・「制作物 チェックシート」の代表番号から移したもの。
 */
import type { EmploymentCategory } from "@/db/schema";
import { ValidationError } from "@/lib/validate";
import { isoDate } from "./dates";

export const TEAM_KEYS = ["hr", "labor", "ga", "it", "creative"] as const;

export const COMPANIES = [
  "INSTYLE GROUP",
  "メビウス製薬",
  "FINEST",
  "ILLUMS",
  "INSTYLE APPAREL",
  "KANCH",
  "CHICKEN",
  "Bounty of Life",
  "Less. Tokyo Creative",
  "VERITE",
  "DB&BAR",
  "PROBITY",
  "UNDERSTAND",
  "R.S.V.P",
  "X-mobile",
  "Margotto e Baciare",
  "Alouette",
  "LtOVES",
  "TECHNO VENTURE",
  "BIRTHLY",
  "EDGE STYLE",
  "FEARLESS",
  "DIET BUTCHER",
  "INSIDER",
] as const;

/** 会社代表番号（名刺用） */
export const COMPANY_PHONES: Record<string, string> = {
  "INSTYLE GROUP": "050-1744-9241",
  FINEST: "050-1741-5554",
  ILLUMS: "050-1754-1840",
  "INSTYLE APPAREL": "050-1745-6465",
  メビウス製薬: "050-1745-9050 / 050-1726-2480",
  "X-mobile": "050-1754-1655",
  "R.S.V.P": "050-1745-9302",
  VERITE: "03-6885-2400",
};

export const EMPLOYMENTS = [
  "正社員",
  "契約社員",
  "管理監督者",
  "アルバイト週5日",
  "アルバイト週4日",
  "アルバイト週3日",
  "アルバイト週2日",
  "アルバイト週1日",
  "派遣",
  "業務委託",
] as const;
export type Employment = (typeof EMPLOYMENTS)[number];

/**
 * 入退社の雇用区分 → 職制ハブの雇用区分（employment_changes.category）。
 * アルバイト・派遣・業務委託は社員以外（職制 PL で人件費に入れず、社員以外の人件費で持つ）。それ以外は社員。
 * ig-onoff の取り込み（scripts/import-onoff-lib.mjs の EMPLOYMENT_CATEGORY）に同じ表の写しがある（テストで一致を確かめる）。
 */
export const EMPLOYMENT_CATEGORY: Readonly<Record<Employment, EmploymentCategory>> = {
  正社員: "employee",
  契約社員: "employee",
  管理監督者: "employee",
  アルバイト週5日: "non_employee",
  アルバイト週4日: "non_employee",
  アルバイト週3日: "non_employee",
  アルバイト週2日: "non_employee",
  アルバイト週1日: "non_employee",
  派遣: "non_employee",
  業務委託: "non_employee",
};

/**
 * 入退社の雇用区分から職制ハブの雇用区分を決める。選択肢に無い値（古い値など）は決めずに止める。
 * fix は止めるときに添える直し方（既定は案件の画面向け）。
 */
export function employmentCategoryOf(employment: string, fix = "案件の雇用区分を選び直してください"): EmploymentCategory {
  if (!Object.hasOwn(EMPLOYMENT_CATEGORY, employment)) {
    throw new ValidationError(`雇用区分「${employment}」は社員か社員以外かを決められません。${fix}`);
  }
  return EMPLOYMENT_CATEGORY[employment as Employment];
}

/**
 * 「職制ハブに登録する」で入れる雇用区分の行。適用日＝案件の入社日（無ければ today）、区分は employmentCategoryOf。
 * today は日本時間の 'YYYY-MM-DD'。
 */
export function hubEmploymentRow(
  c: { employment: string; joinDate: Date | null },
  today: string,
): { effectiveOn: string; category: EmploymentCategory; note: string } {
  return { effectiveOn: c.joinDate ? isoDate(c.joinDate) : today, category: employmentCategoryOf(c.employment), note: `入社の手続き（${c.employment}）` };
}

/**
 * 社員一覧の初期の並び（会社ごと → 雇用区分の順）。
 * 会社は COMPANIES の順（INSTYLE GROUP が先頭）、載っていない会社はその後ろ、空欄は最後。
 * 雇用区分は 代表取締役 → 役員 → 正社員 → 契約社員など → アルバイト → 派遣・業務委託 → そのほか → 空欄
 */
export function companyRank(company: string | null | undefined) {
  if (!company) return COMPANIES.length + 2;
  const i = (COMPANIES as readonly string[]).indexOf(company);
  return i >= 0 ? i : COMPANIES.length + 1;
}

const EMPLOYMENT_ORDER: [RegExp, number][] = [
  [/代表取締役/, 0],
  [/役員|取締役|監査役/, 1],
  [/正社員/, 2],
  [/管理監督者|契約社員|嘱託/, 3],
  [/アルバイト|パート/, 4],
  [/派遣/, 5],
  [/業務委託/, 6],
];
export function employmentRank(employment: string | null | undefined) {
  if (!employment) return 9;
  return EMPLOYMENT_ORDER.find(([re]) => re.test(employment))?.[1] ?? 8;
}

/** ひな形の対象条件でよく使うまとまり */
export const EMPLOYMENT_GROUPS: Record<string, string[]> = {
  直接雇用: EMPLOYMENTS.filter((e) => e !== "派遣" && e !== "業務委託"),
  社員: ["正社員", "管理監督者"],
  "派遣・業務委託": ["派遣", "業務委託"],
};

export const COLORS = ["白", "黄色", "緑", "紫", "対象外"] as const;

/** タスク上で入力させる案件の値 */
export const INPUT_KEYS = {
  email: "会社アドレス",
  dialpad: "Dialpad 個人番号",
  pcAssetNo: "PC 管理番号",
} as const;
export type InputKey = keyof typeof INPUT_KEYS;

/**
 * 手順で職制ハブを動かす（ひな形・手順の input_key に入れる）。案件の値を入力させる INPUT_KEYS とは別。
 * hubMember＝入社で職制ハブのメンバーを作る、hubArchive＝退職でアーカイブする。
 */
export const HUB_KEYS = {
  hubMember: "職制ハブに登録",
  hubArchive: "職制ハブのアーカイブ",
} as const;
export type HubKey = keyof typeof HUB_KEYS;
/** 種別ごとに使える職制ハブの操作。 */
export const HUB_KEY_KIND: Record<HubKey, "JOIN" | "LEAVE"> = { hubMember: "JOIN", hubArchive: "LEAVE" };
/** ひな形の「手順の中で入力させる値」に選べるもの。 */
export const TEMPLATE_INPUT_KEYS: Record<InputKey | HubKey, string> = { ...INPUT_KEYS, ...HUB_KEYS };
export const isHubKey = (k: string | null): k is HubKey => k !== null && Object.hasOwn(HUB_KEYS, k);

const AFFILIATION_GROUPS = [
  "ms_新規", "ms_CRM", "ms_マーケ企画", "ms_EC", "ms_CS", "ms_情報システム", "ms_商品企画", "ms_商品開発・管理",
  "ms_基幹shopify移行", "ms_管理", "less_事業推進", "probity_事業推進", "psc_店舗本部", "psc_代官山店", "psc_EC運営",
  "Illums_店舗本部", "Illums_青山店", "Illums_法人営業", "Illums_EC運営",
  "ia_生産管理", "ia_EC運営", "ia_営業", "ia_店舗運営部", "ia_代官山店", "ia_アトレ吉祥寺店", "ia_たまプラーザ店",
  "ia_流山店", "ia_小倉店", "ia_新潟店", "ig_全体経理", "ig_全体人事/労務", "ig_全体人事労務", "ig_総務",
  "bump_店舗運営", "bump_EC運営", "bump_CS", "BOL_店舗", "CK_店舗", "KNC_店舗", "対象外",
];

/** Jinjer 登録項目。options が無いものは自由入力 */
export const JINJER_FIELDS: { key: string; label: string; options?: string[]; hint?: string }[] = [
  { key: "group", label: "所属グループ", options: AFFILIATION_GROUPS },
  { key: "mainClock", label: "メイン打刻グループ", options: AFFILIATION_GROUPS },
  { key: "subClock", label: "サブ打刻グループ", hint: "カンマ区切り" },
  { key: "position", label: "役職", options: ["対象外", "設定なし", "店舗店長", "リーダー", "部長"] },
  { key: "roleClock", label: "ロール（打刻）", options: ["勤怠従業員", "部署の勤怠承認者", "シフト登録", "勤怠管理者権限", "対象外"] },
  { key: "roleExpense", label: "ロール（経費）", options: ["経理従業員", "経理承認(編集可)", "経理承認(編集不可)", "対象外"] },
  { key: "roleWf", label: "ロール（WF）", options: ["承認(編集可)", "承認(編集不可)", "回覧", "対象外"] },
  { key: "weeklyHours", label: "週所定労働時間", hint: "例: 40" },
  { key: "workStyle", label: "勤務形態", options: ["通常", "変形労働時間制", "管理監督者", "対象外"] },
  { key: "workRule", label: "就業規則", options: ["土日祝休み", "店舗（FNT・IL・IA）", "店舗（BOＬ）", "店舗（CKN・KNC）", "対象外"] },
  { key: "leaveRule", label: "年次有給休暇設定", options: ["正社員・週5日P/A", "P/A（週4日）", "P/A（週3日）", "P/A（週2日）", "P/A（週1日）", "IA一斉付与", "KANCH用", "対象外"] },
  { key: "schedule", label: "基本スケジュール", options: ["平日：IG_本社／土日祝：所定休", "平日：設定なし／土日祝：所定休", "設定なし", "対象外"] },
  { key: "scheduleTemplate", label: "スケジュール雛形", options: ["IG", "FL", "IL", "BOL", "CK", "IA", "KNC", "対象外"] },
];

/** 正社員の既定値（元シートで一番多い組み合わせ） */
export const JINJER_DEFAULTS: Record<string, string> = {
  position: "対象外",
  roleClock: "勤怠従業員",
  roleExpense: "経理従業員",
  roleWf: "承認(編集可)",
  weeklyHours: "40",
  workStyle: "通常",
  workRule: "土日祝休み",
  leaveRule: "正社員・週5日P/A",
  schedule: "平日：IG_本社／土日祝：所定休",
  scheduleTemplate: "IG",
};
