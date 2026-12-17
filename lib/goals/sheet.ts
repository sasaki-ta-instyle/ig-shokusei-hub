/**
 * 目標シートの形（純関数）。goal_sheets.data に入るのは normalizeGoalSheet を通した形だけ。
 * 中身は目標シート（ig-goal-sheet-2026-10-v2）の 4 つの章を移したもの：
 *   personal（個人目標）/ gradeExpectations（グレード表の目安）/ promotion（昇格評価）/ bonus（ボーナス査定）
 * ギャランティ（commitment）・表紙・会社目標・部署目標は持たない。表紙の名前・職制・グレード・期はハブの記録から出す。
 *
 * 誰がどの項目を書くかは GOAL_FIELD_GROUPS（self = 本人 / lead = 上長 / mgmt = 経営評価・上長会）で決め、
 * 保存のときは書ける組の項目だけを mergeGoalSheet で今の値に重ねる（lib/goals/data.ts）。
 */

/**
 * 360度評価の設問数（＝点数の満点）。lib/r360/questions.ts の QUESTION_COUNT と同じ数（tests/goals.test.ts が確かめる）。
 * ここで持つのは、シートの画面（クライアント）に設問の本文（questions.data.ts）を読み込ませないため。
 */
export const R360_QUESTION_COUNT = 111;

// ─── 型 ──────────────────────────────────────────────────────────────

/**
 * SMART 目標の「つなぐ先」：職制ハブがもう測っている数字。職制 PL（その職制の利益）か、プロジェクト（KGI と KPI 達成率）。
 * null = 選ばない。何を選べるかは本人の役割で決まる（lib/goals/links.ts の goalLinkChoices）。
 */
export type GoalLink = { kind: "shokusei"; shokuseiId: number } | { kind: "project"; projectId: number } | null;

export type SmartGoalRow = { link: GoalLink; s: string; m: string; a: string; r: string; t: string; note: string };

export const SL_LEVELS = ["S1", "S2", "S3", "S4"] as const;
export type SlLevel = "" | (typeof SL_LEVELS)[number];

export type PersonalGoal = {
  /** ① 現在地の確認（CURRENT_STATUS_LABELS の順の 3 つの答え）。 */
  currentStatus: string[];
  /** ② SMART 個人目標（3 つ）。 */
  smartGoals: SmartGoalRow[];
  /** ③ SL 理論。 */
  slLevel: SlLevel;
  slNote: string;
  /** ④ ハッピーエンド。 */
  happyEnding: string;
  /** ⑤ 上長から西村さんへ（上長が書く）。 */
  supervisorComment: string;
};

/** グレード表の目安の欄（I と、段ごとに大文字・小文字の 2 つ。' の付くグレードは付かない方と同じ欄）。 */
export const GRADE_EXPECTATION_KEYS = ["I", "N", "n", "S", "s", "T", "t", "Y", "y", "L", "l", "E", "e"] as const;
export type GradeExpectationKey = (typeof GRADE_EXPECTATION_KEYS)[number];
export type GradeExpectations = Record<GradeExpectationKey, string>;

export type Promotion = {
  /**
   * ① VALUE評価を管理者が直した値（'' = 直していない。0〜111、整数か小数 1 桁の文字列）。
   * ふだんの値は保存せず、職制ハブの 360度評価（その期の締めた期の他者評価の平均）から出す（lib/goals/value-score.ts）。
   */
  valueOverride: string;
  /** 直した理由（直した値があるときは必須。lib/goals/score.ts の valueOverrideError）。 */
  valueOverrideNote: string;
  deptGrowthPoint: number;
  personalKpiPoint: number;
  supervisorPoint: number;
  nurturingPoint: number;
  mgmtPoint: number;
};

export type Bonus = {
  canAfford: number;
  hasProfit: number;
  futureProfit: number;
  deptKpiAchieved: number;
  personalKpiAchieved: number;
  supervisorEval: number;
  noSupervisor: boolean;
  valueEval: number;
  reproducibility: number;
  roleAchievement: number;
  difficulty: number;
  mgmtEval: number;
};

export type GoalSheetData = {
  personal: PersonalGoal;
  gradeExpectations: GradeExpectations;
  promotion: Promotion;
  bonus: Bonus;
};

// ─── 決まった文言・範囲 ────────────────────────────────────────────────

export const CURRENT_STATUS_LABELS = ["前回面談で指摘された課題", "それを受けてどう行動したか", "今期の役割・期待（自己認識）"] as const;
export const SMART_GOAL_COUNT = 3;

/** 複数行の入力。 */
export const LONG_TEXT_MAX = 2000;
/** ① VALUE評価を直した理由の上限。 */
export const VALUE_OVERRIDE_NOTE_MAX = 200;

/** 点数の項目ごとの取りうる値。 */
const PROMOTION_POINT_RANGE: Record<Exclude<keyof Promotion, "valueOverride" | "valueOverrideNote">, readonly [number, number]> = {
  deptGrowthPoint: [1, 5],
  personalKpiPoint: [1, 5],
  supervisorPoint: [1, 5],
  nurturingPoint: [1, 5],
  mgmtPoint: [1, 5],
};
const BONUS_TOGGLES = [
  "canAfford",
  "hasProfit",
  "futureProfit",
  "deptKpiAchieved",
  "personalKpiAchieved",
  "supervisorEval",
  "valueEval",
  "reproducibility",
  "roleAchievement",
  "difficulty",
  "mgmtEval",
] as const satisfies readonly Exclude<keyof Bonus, "noSupervisor">[];

// ─── 初期値 ───────────────────────────────────────────────────────────

const emptySmartGoal = (): SmartGoalRow => ({ link: null, s: "", m: "", a: "", r: "", t: "", note: "" });

export function createDefaultGoalSheet(): GoalSheetData {
  return {
    personal: {
      currentStatus: CURRENT_STATUS_LABELS.map(() => ""),
      smartGoals: Array.from({ length: SMART_GOAL_COUNT }, emptySmartGoal),
      slLevel: "",
      slNote: "",
      happyEnding: "",
      supervisorComment: "",
    },
    gradeExpectations: Object.fromEntries(GRADE_EXPECTATION_KEYS.map((k) => [k, ""])) as GradeExpectations,
    promotion: {
      valueOverride: "",
      valueOverrideNote: "",
      deptGrowthPoint: 1,
      personalKpiPoint: 1,
      supervisorPoint: 1,
      nurturingPoint: 1,
      mgmtPoint: 1,
    },
    bonus: {
      canAfford: 0,
      hasProfit: 0,
      futureProfit: 0,
      deptKpiAchieved: 0,
      personalKpiAchieved: 0,
      supervisorEval: 0,
      noSupervisor: false,
      valueEval: 0,
      reproducibility: 0,
      roleAchievement: 0,
      difficulty: 0,
      mgmtEval: 0,
    },
  };
}

// ─── 正規化（fail-closed） ─────────────────────────────────────────────

export type NormalizeResult = {
  data: GoalSheetData;
  /** 初期値に戻した・捨てた項目のパス（知らないキー・型違い・長すぎる文字・範囲外）。空なら入力はそのまま通った。 */
  issues: string[];
};

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * 知らない JSON を GoalSheetData にする。知らないキーは捨て、型・長さ・範囲が合わない値は初期値に戻す（どちらも issues に残す）。
 * キーは Object.hasOwn でだけ読む（prototype のキーを拾わない）。
 */
export function normalizeGoalSheet(raw: unknown): NormalizeResult {
  const def = createDefaultGoalSheet();
  const issues: string[] = [];
  const note = (path: string) => issues.push(path);

  const root = asObject(raw, "", note);
  unknownKeys(root, ["personal", "gradeExpectations", "promotion", "bonus"], "", note);

  // personal
  const p = asObject(get(root, "personal"), "personal", note);
  unknownKeys(p, ["currentStatus", "smartGoals", "slLevel", "slNote", "happyEnding", "supervisorComment"], "personal", note);
  const statusIn = get(p, "currentStatus");
  const currentStatus = def.personal.currentStatus.map((d, i) =>
    statusIn === undefined ? d : str(Array.isArray(statusIn) ? statusIn[i] : undefined, LONG_TEXT_MAX, `personal.currentStatus.${i}`, note, d),
  );
  if (statusIn !== undefined && (!Array.isArray(statusIn) || statusIn.length > CURRENT_STATUS_LABELS.length)) note("personal.currentStatus");
  const goalsIn = get(p, "smartGoals");
  if (goalsIn !== undefined && (!Array.isArray(goalsIn) || goalsIn.length > SMART_GOAL_COUNT)) note("personal.smartGoals");
  const smartGoals = def.personal.smartGoals.map((d, i) => {
    const rowIn = Array.isArray(goalsIn) ? goalsIn[i] : undefined;
    if (rowIn === undefined) return d;
    const path = `personal.smartGoals.${i}`;
    const row = asObject(rowIn, path, note);
    unknownKeys(row, ["link", "s", "m", "a", "r", "t", "note"], path, note);
    return {
      link: goalLink(get(row, "link"), `${path}.link`, note),
      s: str(get(row, "s"), LONG_TEXT_MAX, `${path}.s`, note, ""),
      m: str(get(row, "m"), LONG_TEXT_MAX, `${path}.m`, note, ""),
      a: str(get(row, "a"), LONG_TEXT_MAX, `${path}.a`, note, ""),
      r: str(get(row, "r"), LONG_TEXT_MAX, `${path}.r`, note, ""),
      t: str(get(row, "t"), LONG_TEXT_MAX, `${path}.t`, note, ""),
      note: str(get(row, "note"), LONG_TEXT_MAX, `${path}.note`, note, ""),
    };
  });
  const slRaw = get(p, "slLevel");
  let slLevel: SlLevel = "";
  if (slRaw !== undefined) {
    if (slRaw === "" || (typeof slRaw === "string" && (SL_LEVELS as readonly string[]).includes(slRaw))) slLevel = slRaw as SlLevel;
    else note("personal.slLevel");
  }
  const personal: PersonalGoal = {
    currentStatus,
    smartGoals,
    slLevel,
    slNote: str(get(p, "slNote"), LONG_TEXT_MAX, "personal.slNote", note, ""),
    happyEnding: str(get(p, "happyEnding"), LONG_TEXT_MAX, "personal.happyEnding", note, ""),
    supervisorComment: str(get(p, "supervisorComment"), LONG_TEXT_MAX, "personal.supervisorComment", note, ""),
  };

  // gradeExpectations
  const g = asObject(get(root, "gradeExpectations"), "gradeExpectations", note);
  unknownKeys(g, GRADE_EXPECTATION_KEYS, "gradeExpectations", note);
  const gradeExpectations = Object.fromEntries(
    GRADE_EXPECTATION_KEYS.map((k) => [k, str(get(g, k), LONG_TEXT_MAX, `gradeExpectations.${k}`, note, "")]),
  ) as GradeExpectations;

  // promotion
  const pr = asObject(get(root, "promotion"), "promotion", note);
  const pointKeys = Object.keys(PROMOTION_POINT_RANGE) as (keyof typeof PROMOTION_POINT_RANGE)[];
  unknownKeys(pr, ["valueOverride", "valueOverrideNote", ...pointKeys], "promotion", note);
  const promotion = { ...def.promotion };
  const vo = str(get(pr, "valueOverride"), 10, "promotion.valueOverride", note, "").trim();
  if (vo === "" || isValueOverride(vo)) promotion.valueOverride = vo;
  else note("promotion.valueOverride");
  promotion.valueOverrideNote = str(get(pr, "valueOverrideNote"), VALUE_OVERRIDE_NOTE_MAX, "promotion.valueOverrideNote", note, "").trim();
  for (const k of pointKeys) {
    const [min, max] = PROMOTION_POINT_RANGE[k];
    promotion[k] = intIn(get(pr, k), min, max, `promotion.${k}`, note, def.promotion[k]);
  }

  // bonus
  const b = asObject(get(root, "bonus"), "bonus", note);
  unknownKeys(b, [...BONUS_TOGGLES, "noSupervisor"], "bonus", note);
  const bonus = { ...def.bonus };
  for (const k of BONUS_TOGGLES) bonus[k] = intIn(get(b, k), 0, 1, `bonus.${k}`, note, 0);
  const ns = get(b, "noSupervisor");
  if (ns !== undefined) {
    if (typeof ns === "boolean") bonus.noSupervisor = ns;
    else note("bonus.noSupervisor");
  }

  return { data: { personal, gradeExpectations, promotion, bonus }, issues };
}

/** ① VALUE評価を直した値：0〜111（360度評価の設問数）、整数か小数 1 桁。 */
export function isValueOverride(s: string): boolean {
  if (!/^\d{1,3}(\.\d)?$/.test(s)) return false;
  const n = Number(s);
  return n >= 0 && n <= R360_QUESTION_COUNT;
}

const isPositiveId = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v > 0;

/** つなぐ先。無い・null は null。形が合わない（知らない kind・id が正の整数でない・余計なキー）は issue にして null。 */
function goalLink(v: unknown, path: string, note: (p: string) => void): GoalLink {
  if (v === undefined || v === null) return null;
  if (isObj(v)) {
    const keys = Object.keys(v);
    const kind = get(v, "kind");
    if (kind === "shokusei" && keys.length === 2 && isPositiveId(get(v, "shokuseiId"))) return { kind, shokuseiId: get(v, "shokuseiId") as number };
    if (kind === "project" && keys.length === 2 && isPositiveId(get(v, "projectId"))) return { kind, projectId: get(v, "projectId") as number };
  }
  note(path);
  return null;
}

/** つなぐ先を 1 つの文字にする（選択肢の value・同じかどうかの比べ）。null は ""。 */
export function goalLinkKey(link: GoalLink): string {
  if (link === null) return "";
  return link.kind === "shokusei" ? `shokusei:${link.shokuseiId}` : `project:${link.projectId}`;
}

/** goalLinkKey の逆。"" は null。形が合わなければ undefined。 */
export function parseGoalLinkKey(key: string): GoalLink | undefined {
  if (key === "") return null;
  const m = /^(shokusei|project):([1-9]\d{0,9})$/.exec(key);
  if (!m) return undefined;
  const id = Number(m[2]);
  if (!Number.isSafeInteger(id)) return undefined;
  return m[1] === "shokusei" ? { kind: "shokusei", shokuseiId: id } : { kind: "project", projectId: id };
}

function get(o: Obj, key: string): unknown {
  return Object.hasOwn(o, key) ? o[key] : undefined;
}

function asObject(v: unknown, path: string, note: (p: string) => void): Obj {
  if (v === undefined) return {};
  if (isObj(v)) return v;
  note(path || "(root)");
  return {};
}

function unknownKeys(o: Obj, allowed: readonly string[], path: string, note: (p: string) => void): void {
  for (const k of Object.keys(o)) if (!allowed.includes(k)) note(path ? `${path}.${k}` : k);
}

function str(v: unknown, max: number, path: string, note: (p: string) => void, fallback: string): string {
  if (v === undefined) return fallback;
  if (typeof v !== "string" || v.length > max) {
    note(path);
    return fallback;
  }
  return v;
}

function intIn(v: unknown, min: number, max: number, path: string, note: (p: string) => void, fallback: number): number {
  if (v === undefined) return fallback;
  if (typeof v !== "number" || !Number.isInteger(v) || v < min || v > max) {
    note(path);
    return fallback;
  }
  return v;
}

// ─── 誰がどの項目を書くか ───────────────────────────────────────────────

/** self = 本人が書く項目 / lead = 上長が書く項目（「上長」「直属上司」）/ mgmt = 経営評価（上長会で議論して決める）。 */
export const GOAL_FIELD_GROUPS = ["self", "lead", "mgmt"] as const;
export type GoalFieldGroup = (typeof GOAL_FIELD_GROUPS)[number];

type FieldPath =
  | { section: "personal"; key: keyof PersonalGoal }
  | { section: "gradeExpectations"; key: GradeExpectationKey }
  | { section: "promotion"; key: keyof Promotion }
  | { section: "bonus"; key: keyof Bonus };

const f = <S extends FieldPath["section"]>(section: S, keys: readonly Extract<FieldPath, { section: S }>["key"][]): FieldPath[] =>
  keys.map((key) => ({ section, key }) as FieldPath);

/** 項目 → 組。どの項目もちょうど 1 つの組に入る（tests/goals.test.ts が確かめる）。 */
export const GOAL_FIELDS: Record<GoalFieldGroup, readonly FieldPath[]> = {
  self: [
    ...f("personal", ["currentStatus", "smartGoals", "slLevel", "slNote", "happyEnding"]),
    ...f("gradeExpectations", GRADE_EXPECTATION_KEYS),
    ...f("promotion", ["deptGrowthPoint", "personalKpiPoint", "nurturingPoint"]),
    ...f("bonus", ["deptKpiAchieved", "personalKpiAchieved", "valueEval", "reproducibility", "roleAchievement", "difficulty"]),
  ],
  lead: [...f("personal", ["supervisorComment"]), ...f("promotion", ["supervisorPoint"]), ...f("bonus", ["supervisorEval", "noSupervisor"])],
  // 財務ゲート ①〜③（会社にお金と利益があるか）は会社の判断なので経営評価と同じ組
  // ① VALUE評価を直した値と理由も、上長会で決めることなので経営評価の組（ふだんの値は 360度評価から出し、誰も書かない）
  mgmt: [
    ...f("promotion", ["valueOverride", "valueOverrideNote", "mgmtPoint"]),
    ...f("bonus", ["canAfford", "hasProfit", "futureProfit", "mgmtEval"]),
  ],
};

/** 項目の組（画面がどの欄を入力にするかもこれで決める）。 */
export function goalFieldGroup(section: FieldPath["section"], key: string): GoalFieldGroup {
  const g = GOAL_FIELD_GROUPS.find((group) => GOAL_FIELDS[group].some((p) => p.section === section && p.key === key));
  if (!g) throw new Error(`目標シートの項目ではありません: ${section}.${key}`);
  return g;
}

/**
 * stored（今の値）に、incoming のうち allowed の組の項目だけを重ねる。ほかの項目は stored のまま。
 * どちらも normalizeGoalSheet を通した値を渡す。
 */
export function mergeGoalSheet(stored: GoalSheetData, incoming: GoalSheetData, allowed: ReadonlySet<GoalFieldGroup>): GoalSheetData {
  const out = structuredClone(stored);
  for (const group of GOAL_FIELD_GROUPS) {
    if (!allowed.has(group)) continue;
    for (const path of GOAL_FIELDS[group]) {
      const src = incoming[path.section] as Record<string, unknown>;
      (out[path.section] as Record<string, unknown>)[path.key] = structuredClone(src[path.key]);
    }
  }
  return out;
}
