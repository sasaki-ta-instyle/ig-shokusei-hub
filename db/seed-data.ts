/**
 * seed の中身（DB に触らない一覧だけ。投入は db/seed.ts）。tests/seed-data.test.ts から読む。
 */
import type { BusinessType, MemberRole, TalentGranularity, TalentUnit, TalentVisibility } from "./schema";

export const SEED_PERIOD = {
  code: "2026H2",
  label: "2026 下期",
  startDate: "2026-10-01",
  endDate: "2027-03-31",
  isCurrent: true,
} as const;

/** 職制（本番と同じコード・名前・並び）。人事は採用・教育（hrta）と労務・総務（hrga）、マーケは CRM・本店（mkcrm）と新規・モール（mknew）に分かれる。 */
export const SEED_SHOKUSEI: readonly { code: string; name: string }[] = [
  { code: "acc", name: "経理・秘書" },
  { code: "hrta", name: "採用・教育" },
  { code: "hrga", name: "労務・総務" },
  { code: "sys", name: "システム" },
  { code: "con", name: "コンサルティング" },
  { code: "cr", name: "CR" },
  { code: "pdt", name: "プロダクト" },
  { code: "pr", name: "PR・広報" },
  { code: "ec", name: "EC・FC" },
  { code: "mkcrm", name: "CRM・本店" },
  { code: "mknew", name: "新規・モール" },
  { code: "cs", name: "CS" },
  { code: "sales", name: "セールス" },
];

/** 社内外注の単価（仮、円/時）。他の職制に頼むときの合意金額の初期値にだけ使う（人件費は実際の給与の時給）。 */
export const SEED_HOURLY_RATE = 5000;

/**
 * 勤務ルール（時給と残業の割増の元）。2026 年度は 10:00〜18:00、2027 年度から 10:30〜18:00。
 * 休憩 1 時間・固定残業 11 時間/月・割増 1.25・夏期休暇 3 日・年末年始 12/29〜1/3。
 */
export const SEED_WORK_RULES = [
  { effectiveOn: "2026-04-01", startTime: "10:00", endTime: "18:00" },
  { effectiveOn: "2027-04-01", startTime: "10:30", endTime: "18:00" },
].map((r) => ({
  ...r,
  breakMinutes: 60,
  fixedOvertimeHours: "11",
  overtimePremium: "1.25",
  summerLeaveDays: 3,
  yearEndFrom: "12-29",
  yearEndTo: "01-03",
}));

/**
 * 会社（組織図の取引先一覧の順。sort_order は 10, 20, …）。migration 0022 と同じ一覧、業態は migration 0024 と同じ
 * （tests/seed-data.test.ts で突き合わせる）。旧マスタの「バンプ」は INSTYLE PUBLISHING のブランドになったので入れない。
 */
export const SEED_COMPANIES: readonly { name: string; businessType: BusinessType }[] = [
  { name: "インスタイル", businessType: "consult" },
  { name: "crossover innovation", businessType: "media" },
  { name: "Cloud", businessType: "other" },
  { name: "Japan Venture Capital", businessType: "invest" },
  { name: "Provision", businessType: "food" },
  { name: "鮨 とみ田", businessType: "food" },
  { name: "GLOBAL NETWORKS", businessType: "media" },
  { name: "ALL TO ZERO", businessType: "other" },
  { name: "TRICRUX", businessType: "other" },
  { name: "INSTYLE GROUP", businessType: "consult" },
  { name: "INSTYLE PUBLISHING", businessType: "media" },
  { name: "AIR RACE JAPAN", businessType: "media" },
  { name: "X GAMES", businessType: "media" },
  { name: "PROBITY", businessType: "apparel" },
  { name: "VERITE", businessType: "invest" },
  { name: "WSI", businessType: "consult" },
  { name: "RSVP", businessType: "media" },
  { name: "LtOVES", businessType: "other" },
  { name: "OUTLIER", businessType: "consult" },
  { name: "PSC", businessType: "other" },
  { name: "AWAI", businessType: "cosme" },
  { name: "TECHNO VENTURE", businessType: "invest" },
  { name: "メビウス製薬", businessType: "cosme" },
  { name: "UNDERSTAND", businessType: "consult" },
  { name: "SO MOVE", businessType: "consult" },
  { name: "ZINZIBU", businessType: "other" },
  { name: "ILLUMS", businessType: "apparel" },
  { name: "Margotto e Baciare", businessType: "food" },
  { name: "FEARLESS", businessType: "consult" },
  { name: "BED j.w. FORD", businessType: "apparel" },
  { name: "DIET BUTCHER", businessType: "apparel" },
  { name: "Nombre Premier", businessType: "consult" },
  { name: "emeth", businessType: "apparel" },
  { name: "きぬ川", businessType: "food" },
  { name: "焼鶏S", businessType: "food" },
  { name: "Camille", businessType: "food" },
  { name: "虓", businessType: "food" },
];

/** 会社の下のブランド・プロジェクト（会社ごとに組織図の順。sort_order は 10, 20, …）。migration 0022 と同じ一覧。 */
export const SEED_BRANDS: readonly { company: string; names: readonly string[] }[] = [
  { company: "Provision", names: ["品品"] },
  { company: "INSTYLE GROUP", names: ["43F"] },
  { company: "INSTYLE PUBLISHING", names: ["BUMP OF CHICKEN", "ニック式英会話", "IGアプリ", "Kick Stone"] },
  { company: "PSC", names: ["silk soda"] },
  { company: "メビウス製薬", names: ["SIMIUS", "TRIPURE", "UPTIS", "STYLE HOMME", "DR.SAITO"] },
  { company: "FEARLESS", names: ["Sedai Coffee"] },
  { company: "emeth", names: ["SUBU/Beyond Basics"] },
  { company: "焼鶏S", names: ["らーめん茂治"] },
];

/** 人事の比率は採用・教育（hrta）と労務・総務（hrga）がそれぞれ同じ値を持つ（どちらも自分の PL を持つ。値は仮）。 */
const hr = (v: [number, number]) => ({ hrta: v, hrga: v });

/**
 * 業態 × 職制の一般比率（design.md §4-2、すべて仮）。[ratio%, 媒体費%]。キーは職制コード。
 * マーケの比率は CRM・本店（mkcrm）が持つ。表に無い職制（プロダクト・新規・モール・セールス）と、
 * consult・media（これまで other＝0% だった会社。区分を分けても予算は変えない）・other は 0%。
 */
export const SEED_RATIOS: Record<Exclude<BusinessType, "other">, Record<string, [number, number]>> = {
  cosme: { mkcrm: [19, 15], cr: [4, 0], pr: [1.5, 0], ec: [4, 0], cs: [2, 0], ...hr([1, 0]), acc: [1, 0], sys: [1, 0], con: [1, 0] },
  food: { mkcrm: [2.5, 2], cr: [2, 0], pr: [0.5, 0], ec: [0.5, 0], cs: [0, 0], ...hr([1.5, 0]), acc: [1, 0], sys: [0.5, 0], con: [1, 0] },
  apparel: { mkcrm: [7, 5], cr: [3, 0], pr: [1, 0], ec: [4, 0], cs: [1, 0], ...hr([1, 0]), acc: [1, 0], sys: [1, 0], con: [1, 0] },
  consult: {},
  media: {},
  invest: { mkcrm: [1, 1], cr: [0.5, 0], pr: [0.5, 0], ec: [0, 0], cs: [0.5, 0], ...hr([1, 0]), acc: [1, 0], sys: [0.5, 0], con: [1, 0] },
};

/** 業態比率の 1 マス。表に無い組み合わせは 0%。 */
export function ratioFor(type: BusinessType, code: string): [number, number] {
  if (type === "other") return [0, 0];
  const row = SEED_RATIOS[type];
  return Object.hasOwn(row, code) ? row[code] : [0, 0];
}

const HR_CLIENTS = ["Camille", "FEARLESS", "ILLUMS", "INSTYLE GROUP", "LtOVES", "Margotto e Baciare", "Provision", "VERITE", "きぬ川", "メビウス製薬", "焼鶏S"];
const CR_CLIENTS = ["AWAI", "INSTYLE PUBLISHING", "メビウス製薬", "INSTYLE GROUP", "Margotto e Baciare", "PSC", "TECHNO VENTURE"];
const MK_CLIENTS = ["AWAI", "メビウス製薬"];

/**
 * 今の期の担当表（組織図の「クライアント」。ブランドは会社に寄せる）。期の 1〜6 か月目。migration 0024 と同じ一覧
 * （tests/seed-data.test.ts で突き合わせる）。DX は担当なし。組織図の KETO SHOT は会社・ブランドに無いので入れない。
 */
export const SEED_ASSIGNMENTS: readonly { code: string; companies: readonly string[] }[] = [
  {
    code: "acc",
    companies: [
      "AIR RACE JAPAN", "ALL TO ZERO", "AWAI", "BED j.w. FORD", "Camille", "Cloud", "crossover innovation", "DIET BUTCHER",
      "emeth", "FEARLESS", "GLOBAL NETWORKS", "ILLUMS", "INSTYLE GROUP", "INSTYLE PUBLISHING", "Japan Venture Capital", "LtOVES",
      "Margotto e Baciare", "Nombre Premier", "OUTLIER", "PROBITY", "Provision", "PSC", "RSVP", "SO MOVE", "TECHNO VENTURE",
      "TRICRUX", "UNDERSTAND", "VERITE", "WSI", "X GAMES", "ZINZIBU", "インスタイル", "きぬ川", "メビウス製薬", "焼鶏S", "鮨 とみ田",
    ],
  },
  { code: "hrta", companies: HR_CLIENTS },
  { code: "hrga", companies: HR_CLIENTS },
  { code: "sys", companies: ["ILLUMS", "Nombre Premier", "メビウス製薬"] },
  {
    code: "con",
    companies: ["AWAI", "BED j.w. FORD", "INSTYLE PUBLISHING", "Camille", "ILLUMS", "LtOVES", "Margotto e Baciare", "OUTLIER", "きぬ川", "メビウス製薬", "焼鶏S"],
  },
  { code: "cr", companies: CR_CLIENTS },
  { code: "pdt", companies: CR_CLIENTS },
  {
    code: "pr",
    companies: ["INSTYLE GROUP", "Margotto e Baciare", "Provision", "TECHNO VENTURE", "VERITE", "X GAMES", "きぬ川", "メビウス製薬", "焼鶏S", "虓"],
  },
  {
    code: "ec",
    companies: [
      "AWAI", "BED j.w. FORD", "INSTYLE PUBLISHING", "Camille", "DIET BUTCHER", "emeth", "ILLUMS", "INSTYLE GROUP", "LtOVES",
      "Margotto e Baciare", "PROBITY", "Provision", "PSC", "VERITE", "きぬ川", "メビウス製薬", "焼鶏S",
    ],
  },
  { code: "mkcrm", companies: MK_CLIENTS },
  { code: "mknew", companies: MK_CLIENTS },
  { code: "cs", companies: MK_CLIENTS },
  { code: "sales", companies: ["DIET BUTCHER", "emeth", "ILLUMS", "LtOVES", "VERITE", "WSI"] },
];

export const SEED_MEMBERS: readonly { name: string; role: MemberRole; isAdmin?: boolean }[] = [
  { name: "佐々木", role: "chief", isAdmin: true },
  { name: "山田", role: "member" },
  { name: "町田", role: "member" },
  { name: "柏木", role: "member" },
  { name: "中野", role: "member" },
  { name: "田邉", role: "member" },
  { name: "堀内", role: "member" },
  { name: "近岡", role: "member" },
];

/** タレント指標の定義（管理 → タレントで足す・直す・アーカイブできる）。 */
export const SEED_TALENT_METRICS: readonly {
  key: string;
  label: string;
  unit: TalentUnit;
  granularity: TalentGranularity;
  visibility: TalentVisibility;
  comparePrevious: boolean;
}[] = [
  { key: "review_360", label: "360度評価", unit: "score", granularity: "half", visibility: "line", comparePrevious: false },
  { key: "overtime_hours", label: "残業時間", unit: "hours", granularity: "month", visibility: "line", comparePrevious: true },
  { key: "late_count", label: "遅刻回数", unit: "count", granularity: "month", visibility: "line", comparePrevious: true },
  { key: "flex_ticket_count", label: "フレックスチケットの使用回数", unit: "count", granularity: "half", visibility: "line", comparePrevious: false },
  { key: "telework_ticket_count", label: "テレワークチケットの使用回数", unit: "count", granularity: "half", visibility: "line", comparePrevious: false },
  { key: "paid_leave_usage", label: "有休消化率", unit: "percent", granularity: "half", visibility: "line", comparePrevious: false },
  // 値はサンクスカードのシステムから出す予定
  { key: "thanks_sent_count", label: "ありがとうを送った回数", unit: "count", granularity: "month", visibility: "line", comparePrevious: true },
  { key: "thanks_received_count", label: "ありがとうを貰った回数", unit: "count", granularity: "month", visibility: "line", comparePrevious: true },
  // イベントの出席率は食事会も含める（食事会の出席率は 0018、お弁当の注文率は 0019 でアーカイブ済み）
  { key: "event_attendance", label: "イベントの出席率", unit: "percent", granularity: "month", visibility: "line", comparePrevious: false },
];
