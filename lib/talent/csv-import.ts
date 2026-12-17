/**
 * タレントの CSV 取り込み（純関数）。読んで確かめるだけで、書き込みは呼び出し側（app/admin/talent-actions.ts）が 1 トランザクションで行う。
 * 1 行でも誤りがあれば何も返さず、行番号つきの誤りの一覧を返す（全部入るか、何も入らないか）。
 *
 * 指標    : email,metric_key,period,value,note
 * 基本情報: email,hire_date,birth_date,mbti,grade,grade_effective_on,monthly_salary,annual_salary,last_bonus,salary_effective_on
 *           空のセルは「そこは触らない」。grade と grade_effective_on、月収・年収と salary_effective_on は揃えて入れる。
 *           last_bonus（前回ボーナス）は報酬の行の一部：報酬を入れる行で空なら「もらっていない」（null、画面は「-」）。報酬の無い行には入れられない。
 *           グレード I（isPayUndisclosed）は月収・年収を明かさないので報酬は空のままでよく、ボーナスは出ないので last_bonus は入れられない。
 */
import type { TalentGranularity, TalentUnit } from "@/db/schema";
import { parseCsv } from "@/lib/csv";
import { isIsoDate } from "@/lib/dates";
import { isGrade, isPayUndisclosed } from "./grades";
import { parseMbti } from "./mbti";
import { isPeriodKey, parseMetricValue, periodFormatError } from "./metrics";

export const CSV_KINDS = ["metrics", "basic"] as const;
export type CsvKind = (typeof CSV_KINDS)[number];

export const CSV_HEADERS: Record<CsvKind, readonly string[]> = {
  metrics: ["email", "metric_key", "period", "value", "note"],
  basic: ["email", "hire_date", "birth_date", "mbti", "grade", "grade_effective_on", "monthly_salary", "annual_salary", "last_bonus", "salary_effective_on"],
};

export const CSV_KIND_LABEL: Record<CsvKind, string> = { metrics: "指標", basic: "基本情報（入社日・生年月日・MBTI・グレード・報酬）" };

export type ImportContext = {
  /** 在籍中のメンバー（email は小文字で照合する）。 */
  members: readonly { id: number; email: string | null }[];
  metrics: readonly { id: number; key: string; unit: TalentUnit; granularity: TalentGranularity; archived: boolean }[];
};

/** total は単位 ratio の分母（それ以外は null）。 */
export type MetricRow = { memberId: number; metricId: number; periodKey: string; value: string; total: string | null; note: string | null };
export type BasicRow = {
  memberId: number;
  hireDate: string | null;
  birthDate: string | null;
  mbti: string | null;
  grade: { grade: string; effectiveOn: string } | null;
  /** lastBonus = 前回ボーナス。null はもらっていない。 */
  salary: { monthly: number; annual: number; lastBonus: number | null; effectiveOn: string } | null;
};

export type ImportResult<T> = { ok: true; rows: T[] } | { ok: false; errors: string[] };

const NOTE_MAX = 200;
const SALARY_MAX = 2_000_000_000;

/** 表を読み、見出しを確かめ、空行を除いたデータ行を [行番号, セル] で返す。 */
function readTable(text: string, kind: CsvKind): { ok: true; rows: [number, string[]][] } | { ok: false; errors: string[] } {
  let table: string[][];
  try {
    table = parseCsv(text);
  } catch {
    return { ok: false, errors: ["CSV の形が正しくありません（\" が閉じていません）"] };
  }
  const header = (table[0] ?? []).map((h) => h.trim().toLowerCase());
  const expected = CSV_HEADERS[kind];
  if (header.length !== expected.length || header.some((h, i) => h !== expected[i])) {
    return { ok: false, errors: [`1 行目の見出しは「${expected.join(",")}」にしてください`] };
  }
  const rows: [number, string[]][] = [];
  const errors: string[] = [];
  table.slice(1).forEach((cells, i) => {
    const line = i + 2;
    if (cells.every((c) => c.trim() === "")) return;
    if (cells.length !== expected.length) {
      errors.push(`${line} 行目：列の数が ${cells.length} です（${expected.length} 列にしてください）`);
      return;
    }
    rows.push([line, cells.map((c) => c.trim())]);
  });
  if (errors.length > 0) return { ok: false, errors };
  if (rows.length === 0) return { ok: false, errors: ["取り込む行がありません"] };
  return { ok: true, rows };
}

function memberLookup(ctx: ImportContext) {
  const byEmail = new Map<string, number>();
  for (const m of ctx.members) if (m.email) byEmail.set(m.email.toLowerCase(), m.id);
  return (email: string) => byEmail.get(email.toLowerCase()) ?? null;
}

function salary(raw: string): number | null {
  const s = raw.replace(/,/g, "");
  if (!/^\d{1,10}$/.test(s)) return null;
  const n = Number(s);
  return n <= SALARY_MAX ? n : null;
}

export function parseMetricsCsv(text: string, ctx: ImportContext): ImportResult<MetricRow> {
  const table = readTable(text, "metrics");
  if (!table.ok) return table;
  const memberId = memberLookup(ctx);
  const metricByKey = new Map(ctx.metrics.map((m) => [m.key, m]));
  const errors: string[] = [];
  const rows: MetricRow[] = [];
  const seen = new Set<string>();
  for (const [line, [email, key, period, value, note]] of table.rows) {
    const at = `${line} 行目`;
    const mid = memberId(email);
    if (mid === null) {
      errors.push(`${at}：メール ${email || "（空）"} のメンバーがいません`);
      continue;
    }
    const metric = metricByKey.get(key);
    if (!metric) {
      errors.push(`${at}：指標 ${key || "（空）"} がありません`);
      continue;
    }
    if (metric.archived) {
      errors.push(`${at}：指標 ${key} はアーカイブ済みです`);
      continue;
    }
    if (!isPeriodKey(metric.granularity, period)) {
      errors.push(`${at}：${periodFormatError(metric.granularity)}`);
      continue;
    }
    const v = parseMetricValue(metric.unit, value);
    if (!v.ok) {
      errors.push(`${at}：値は${v.error}`);
      continue;
    }
    if (note.length > NOTE_MAX) {
      errors.push(`${at}：メモが長すぎます（${NOTE_MAX} 文字まで）`);
      continue;
    }
    const dupKey = `${mid}:${metric.id}:${period}`;
    if (seen.has(dupKey)) {
      errors.push(`${at}：同じ人・指標・期間の行がほかにもあります`);
      continue;
    }
    seen.add(dupKey);
    rows.push({ memberId: mid, metricId: metric.id, periodKey: period, value: v.value, total: v.total, note: note === "" ? null : note });
  }
  return errors.length > 0 ? { ok: false, errors } : { ok: true, rows };
}

/** 基本情報（入社日〜報酬）のセル。メンバー台帳の CSV（lib/members/csv-import.ts）も同じ並びで使う。 */
export type TalentCells = {
  hireDate: string;
  birthDate: string;
  mbti: string;
  grade: string;
  gradeOn: string;
  monthly: string;
  annual: string;
  bonus: string;
  salaryOn: string;
};

export type TalentFields = Omit<BasicRow, "memberId">;

/** 同じ人の重複を見るための集合（キーはメンバー id か、まだ id の無い新しい人ならメール）。 */
export type TalentSeen = { hire: Set<string>; birth: Set<string>; mbti: Set<string>; grade: Set<string>; salary: Set<string> };

export function newTalentSeen(): TalentSeen {
  return { hire: new Set(), birth: new Set(), mbti: new Set(), grade: new Set(), salary: new Set() };
}

export function isTalentEmpty(c: TalentCells): boolean {
  return Object.values(c).every((v) => v === "");
}

/**
 * 基本情報のセルを確かめる。誤りは errors に足し、誤りが無ければ値を返す（空のセルは null =「触らない」）。
 * at は「3 行目」などの位置、who は同じ人の重複を見るキー。
 */
export function parseTalentCells(at: string, who: string, c: TalentCells, seen: TalentSeen, errors: string[]): TalentFields | null {
  const before = errors.length;
  if (c.hireDate !== "") {
    if (!isIsoDate(c.hireDate)) errors.push(`${at}：入社日は 2026-04-01 の形で入れてください`);
    if (seen.hire.has(who)) errors.push(`${at}：同じ人の入社日がほかの行にもあります`);
    seen.hire.add(who);
  }
  if (c.birthDate !== "") {
    if (!isIsoDate(c.birthDate) || c.birthDate < "1900-01-01") errors.push(`${at}：生年月日は 1990-04-01 の形で入れてください`);
    if (seen.birth.has(who)) errors.push(`${at}：同じ人の生年月日がほかの行にもあります`);
    seen.birth.add(who);
  }
  const mbti = parseMbti(c.mbti);
  if (!mbti.ok) errors.push(`${at}：${mbti.error}`);
  if (c.mbti !== "") {
    if (seen.mbti.has(who)) errors.push(`${at}：同じ人の MBTI がほかの行にもあります`);
    seen.mbti.add(who);
  }

  let g: BasicRow["grade"] = null;
  if ((c.grade === "") !== (c.gradeOn === "")) {
    errors.push(`${at}：グレードと grade_effective_on はどちらも入れるか、どちらも空にしてください`);
  } else if (c.grade !== "") {
    if (!isGrade(c.grade)) errors.push(`${at}：グレード ${c.grade} はありません`);
    if (!isIsoDate(c.gradeOn)) errors.push(`${at}：grade_effective_on は 2026-04-01 の形で入れてください`);
    const k = `${who}:${c.gradeOn}`;
    if (seen.grade.has(k)) errors.push(`${at}：同じ人・同じ日のグレードがほかの行にもあります`);
    seen.grade.add(k);
    g = { grade: c.grade, effectiveOn: c.gradeOn };
  }

  let sal: BasicRow["salary"] = null;
  const salaryCells = [c.monthly, c.annual, c.salaryOn];
  if (salaryCells.some((x) => x !== "") && salaryCells.some((x) => x === "")) {
    errors.push(`${at}：月収・年収・salary_effective_on は 3 つとも入れるか、3 つとも空にしてください`);
  } else if (c.monthly === "" && c.bonus !== "") {
    errors.push(`${at}：前回ボーナスは 月収・年収・salary_effective_on と同じ行に入れてください`);
  } else if (c.monthly !== "") {
    const m = salary(c.monthly);
    const a = salary(c.annual);
    const b = c.bonus === "" ? null : salary(c.bonus);
    if (m === null) errors.push(`${at}：月収は 0 以上の整数（円）で入れてください`);
    if (a === null) errors.push(`${at}：年収は 0 以上の整数（円）で入れてください`);
    if (c.bonus !== "" && b === null) errors.push(`${at}：前回ボーナスは 0 以上の整数（円）で入れてください（もらっていなければ空）`);
    if (c.bonus !== "" && isPayUndisclosed(c.grade)) errors.push(`${at}：グレード ${c.grade} はボーナスが出ないので、前回ボーナスは空にしてください`);
    if (!isIsoDate(c.salaryOn)) errors.push(`${at}：salary_effective_on は 2026-04-01 の形で入れてください`);
    const k = `${who}:${c.salaryOn}`;
    if (seen.salary.has(k)) errors.push(`${at}：同じ人・同じ日の報酬がほかの行にもあります`);
    seen.salary.add(k);
    if (m !== null && a !== null) sal = { monthly: m, annual: a, lastBonus: b, effectiveOn: c.salaryOn };
  }
  if (errors.length !== before) return null;
  return {
    hireDate: c.hireDate === "" ? null : c.hireDate,
    birthDate: c.birthDate === "" ? null : c.birthDate,
    mbti: mbti.ok ? mbti.value : null,
    grade: g,
    salary: sal,
  };
}

export function parseBasicCsv(text: string, ctx: ImportContext): ImportResult<BasicRow> {
  const table = readTable(text, "basic");
  if (!table.ok) return table;
  const memberId = memberLookup(ctx);
  const errors: string[] = [];
  const rows: BasicRow[] = [];
  const seen = newTalentSeen();
  for (const [line, [email, hireDate, birthDate, mbti, grade, gradeOn, monthly, annual, bonus, salaryOn]] of table.rows) {
    const at = `${line} 行目`;
    const mid = memberId(email);
    if (mid === null) {
      errors.push(`${at}：メール ${email || "（空）"} のメンバーがいません`);
      continue;
    }
    const cells: TalentCells = { hireDate, birthDate, mbti, grade, gradeOn, monthly, annual, bonus, salaryOn };
    if (isTalentEmpty(cells)) {
      errors.push(`${at}：入れる値がありません`);
      continue;
    }
    const f = parseTalentCells(at, String(mid), cells, seen, errors);
    if (f) rows.push({ memberId: mid, ...f });
  }
  return errors.length > 0 ? { ok: false, errors } : { ok: true, rows };
}
