/**
 * 目標シートの見出し・選択肢・説明（目標シート ig-goal-sheet-2026-10-v2 の各フォームの文言を移したもの）。
 * 画面（app/goals/_components/GoalSheetEditor.tsx）からだけ使う。文言を直すときはここだけを直す。
 */
import { EVALUATION_START_RULE } from "./eligibility";
import type { Bonus, GradeExpectationKey, Promotion, SlLevel, SmartGoalRow } from "./sheet";

export const SMART_FIELDS: readonly { key: Exclude<keyof SmartGoalRow, "link" | "note">; letter: string; label: string; placeholder: string }[] = [
  { key: "s", letter: "S", label: "Specific（具体的）", placeholder: "何を達成するか、具体的に" },
  { key: "m", letter: "M", label: "Measurable（測定可能）", placeholder: "達成度を測る数値・指標" },
  { key: "a", letter: "A", label: "Achievable（達成可能）", placeholder: "現実的に到達可能な水準か" },
  { key: "r", letter: "R", label: "Relevant（関連性）", placeholder: "部署目標・自分の役割との関連" },
  { key: "t", letter: "T", label: "Time-bound（期限）", placeholder: "〇月末・期中マイルストーンなど" },
];

export const SL_OPTIONS: readonly { value: Exclude<SlLevel, "">; title: string; desc: string }[] = [
  { value: "S1", title: "S1｜指示型", desc: "高指示・低支援。何を・いつまでに・どうやるかを具体的に指示してもらう段階。" },
  { value: "S2", title: "S2｜コーチ型", desc: "高指示・高支援。指示を受けつつ理由や背景も共有し、納得して進める段階。" },
  { value: "S3", title: "S3｜支援型", desc: "低指示・高支援。やり方は任され、判断に迷うときに上長が支援する段階。" },
  { value: "S4", title: "S4｜委任型", desc: "低指示・低支援。目的だけ共有して、進め方も意思決定も自分で完結させる段階。" },
];

export const SMART_URL = "https://www.dodadsj.com/content/20240206_smart/";
export const SL_URL = "https://www.earthship-c.com/leadership/situational-leadership-theory/";

/** グレード表の段の名前（目標シートの GRADE_TABLE の tierName）。 */
export const TIER_NAMES: Readonly<Record<string, string>> = {
  I: "INDEPENDENT and IDEAL",
  N: "NO RULES and NEVER SAY NEVER",
  S: "STRATEGIC",
  T: "TACTICAL",
  Y: "YEARNING",
  L: "LOYALTY",
  E: "ENTRY",
};

/** グレード → 目安の欄（' を落とす）。 */
export function expectationKeyOf(grade: string): GradeExpectationKey {
  return grade.replace("'", "") as GradeExpectationKey;
}

export type PointOption = { pt: number; label: string };

const MGMT_OPTIONS: readonly PointOption[] = [
  { pt: 1, label: "低い" },
  { pt: 2, label: "やや低い" },
  { pt: 3, label: "標準" },
  { pt: 4, label: "高い" },
  { pt: 5, label: "非常に高い" },
];

/** ② 在籍期間（入社日から出すので選ばない）。 */
export const TENURE_ITEM = { title: "② 在籍期間", range: "0〜1pt", help: "期の終わりの日に入社から1年経過→1pt　未経過→0pt" } as const;

/** 昇格・昇給 ③〜⑦（画面の並び順。② は TENURE_ITEM）。 */
export const PROMOTION_ITEMS: readonly {
  key: Exclude<keyof Promotion, "valueOverride" | "valueOverrideNote">;
  title: string;
  range: string;
  help?: string;
  options: readonly PointOption[];
}[] = [
  {
    key: "deptGrowthPoint",
    title: "③ 所属部署の成長度",
    range: "1〜5pt",
    options: [
      { pt: 1, label: "成長なし" },
      { pt: 2, label: "〜+11%未満" },
      { pt: 3, label: "〜+22%未満" },
      { pt: 4, label: "〜+33%未満" },
      { pt: 5, label: "+33%以上" },
    ],
  },
  {
    key: "personalKpiPoint",
    title: "④ 個人KPI達成度",
    range: "1〜5pt",
    options: [
      { pt: 1, label: "未達成" },
      { pt: 2, label: "〜+11%未満" },
      { pt: 3, label: "〜+22%未満" },
      { pt: 4, label: "〜+33%未満" },
      { pt: 5, label: "+33%以上" },
    ],
  },
  {
    key: "supervisorPoint",
    title: "⑤ 直属上司評価",
    range: "1〜5pt",
    options: [
      { pt: 1, label: "時期尚早" },
      { pt: 2, label: "概ね達成" },
      { pt: 3, label: "昇格水準" },
      { pt: 4, label: "明確" },
      { pt: 5, label: "2段階以上" },
    ],
  },
  { key: "nurturingPoint", title: "⑥ 育成・昇進循環", range: "1〜5pt", help: "人を育て組織を前に進めたか", options: MGMT_OPTIONS },
  {
    key: "mgmtPoint",
    title: "⑦ 経営評価（上長会）",
    range: "1〜5pt（上長会で議論して決める）",
    help: "ハッピーエンドへの近づき・SMART達成・ユートピア行動",
    options: MGMT_OPTIONS,
  },
];

type BonusToggleKey = keyof Bonus;

/** ボーナス Phase 1（財務ゲート）。 */
export const BONUS_PHASE1: readonly { key: BonusToggleKey; label: string; desc: string }[] = [
  { key: "canAfford", label: "① 今支給できる金がある", desc: "支給しても事業継続・資金繰り・将来投資に支障なし" },
  { key: "hasProfit", label: "② 今利益が出ている", desc: "実質的に利益あり（一時的・帳尻合わせ的な黒字は0）" },
  { key: "futureProfit", label: "③ 将来も利益が出る見込みがある", desc: "受注・事業構造・契約状況から継続的利益が合理的に見込める" },
];

/** ボーナス Phase 2（個人評価）。⑥ と ⑪ は上司不在（上長の登録から出す）の扱いがあるので画面側で組み立てる。 */
export const BONUS_PHASE2_BEFORE_SUPERVISOR: readonly { key: BonusToggleKey; label: string; desc: string }[] = [
  { key: "deptKpiAchieved", label: "④ 部署KPI達成", desc: "期初設定・合意した主要KPIを達成している" },
  { key: "personalKpiAchieved", label: "⑤ 個人KPI達成", desc: "個人KPI達成、または未達でもそれを補う明確な成果あり" },
];
export const BONUS_SUPERVISOR = { key: "supervisorEval", label: "⑥ 直属上司評価", desc: "当期の貢献度を総合的に見て明確に評価できる" } as const;
export const BONUS_PHASE2_AFTER_SUPERVISOR: readonly { key: BonusToggleKey; label: string; desc: string }[] = [
  { key: "valueEval", label: "⑦ 360°評価（バリュー）", desc: "バリュー体現が一貫。違反や評価の大きな割れなし" },
  { key: "reproducibility", label: "⑧ 再現性・継続性", desc: "プロセス・仕組みとして説明でき今後も再現可能" },
  { key: "roleAchievement", label: "⑨ 役割に対する達成度", desc: "立場・役割・等級として期待された水準を満たしている" },
  { key: "difficulty", label: "⑩ 負荷・難易度", desc: "人員不足・逆風など高い難易度の中で成果を出した" },
];
export const BONUS_MGMT = {
  key: "mgmtEval",
  label: "⑪ 経営評価（上長会）",
  desc: "①〜⑩踏まえ、ボーナス支給が会社・組織・将来にとって妥当か、上長会で議論して決める。⑥（直属上司評価）が存在しない場合、本項目は重み2倍として扱う",
} as const;

/** ボーナスの説明（対象は評価の対象期の決まりから出す。lib/goals/eligibility.ts）。 */
export const BONUS_INTRO = `評価期間に4ヶ月以上いる人が対象です。${EVALUATION_START_RULE}。各項目をクリックして採点してください。`;
