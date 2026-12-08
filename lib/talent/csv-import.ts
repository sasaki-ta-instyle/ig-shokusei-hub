/**
 * タレントの CSV 取り込み（純関数）。読んで確かめるだけで、書き込みは呼び出し側（app/admin/talent-actions.ts）が 1 トランザクションで行う。
 * 1 行でも誤りがあれば何も返さず、行番号つきの誤りの一覧を返す（全部入るか、何も入らないか）。
 *
 * 指標    : email,metric_key,period,value,note
 * 基本情報: email,hire_date,birth_date,mbti,grade,grade_effective_on,monthly_salary,annual_salary,salary_effective_on
 *           空のセルは「そこは触らない」。grade と grade_effective_on、月収・年収と salary_effective_on は揃えて入れる。
 */
import type { TalentGranularity, TalentUnit } from "@/db/schema";
import { parseCsv } from "@/lib/csv";
import { isIsoDate } from "@/lib/dates";
import { isGrade } from "./grades";
import { parseMbti } from "./mbti";
import { isPeriodKey, parseMetricValue } from "./metrics";

export const CSV_KINDS = ["metrics", "basic"] as const;
export type CsvKind = (typeof CSV_KINDS)[number];

export const CSV_HEADERS: Record<CsvKind, readonly string[]> = {
  metrics: ["email", "metric_key", "period", "value", "note"],
  basic: ["email", "hire_date", "birth_date", "mbti", "grade", "grade_effective_on", "monthly_salary", "annual_salary", "salary_effective_on"],
};

export const CSV_KIND_LABEL: Record<CsvKind, string> = { metrics: "指標", basic: "基本情報（入社日・生年月日・MBTI・グレード・報酬）" };

export type ImportContext = {
  /** 在籍中のメンバー（email は小文字で照合する）。 */
  members: readonly { id: number; email: string | null }[];
  metrics: readonly { id: number; key: string; unit: TalentUnit; granularity: TalentGranularity; archived: boolean }[];
};

export type MetricRow = { memberId: number; metricId: number; periodKey: string; value: string; note: string | null };
export type BasicRow = {
  memberId: number;
  hireDate: string | null;
  birthDate: string | null;
  mbti: string | null;
  grade: { grade: string; effectiveOn: string } | null;
  salary: { monthly: number; annual: number; effectiveOn: string } | null;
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
      errors.push(`${at}：期間は ${metric.granularity === "month" ? "2026-11 の形（月ごと）" : "2026H2 の形（半期ごと）"}で入れてください`);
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
    rows.push({ memberId: mid, metricId: metric.id, periodKey: period, value: v.value, note: note === "" ? null : note });
  }
  return errors.length > 0 ? { ok: false, errors } : { ok: true, rows };
}

export function parseBasicCsv(text: string, ctx: ImportContext): ImportResult<BasicRow> {
  const table = readTable(text, "basic");
  if (!table.ok) return table;
  const memberId = memberLookup(ctx);
  const errors: string[] = [];
  const rows: BasicRow[] = [];
  const seenGrade = new Set<string>();
  const seenSalary = new Set<string>();
  const seenHire = new Set<number>();
  const seenBirth = new Set<number>();
  const seenMbti = new Set<number>();
  for (const [line, [email, hireDate, birthDate, mbtiRaw, grade, gradeOn, monthly, annual, salaryOn]] of table.rows) {
    const at = `${line} 行目`;
    const before = errors.length;
    const mid = memberId(email);
    if (mid === null) {
      errors.push(`${at}：メール ${email || "（空）"} のメンバーがいません`);
      continue;
    }
    if (hireDate !== "" && !isIsoDate(hireDate)) errors.push(`${at}：入社日は 2026-04-01 の形で入れてください`);
    if (hireDate !== "") {
      if (seenHire.has(mid)) errors.push(`${at}：同じ人の入社日がほかの行にもあります`);
      seenHire.add(mid);
    }
    if (birthDate !== "") {
      if (!isIsoDate(birthDate) || birthDate < "1900-01-01") errors.push(`${at}：生年月日は 1990-04-01 の形で入れてください`);
      if (seenBirth.has(mid)) errors.push(`${at}：同じ人の生年月日がほかの行にもあります`);
      seenBirth.add(mid);
    }
    const mbti = parseMbti(mbtiRaw);
    if (!mbti.ok) errors.push(`${at}：${mbti.error}`);
    if (mbtiRaw !== "") {
      if (seenMbti.has(mid)) errors.push(`${at}：同じ人の MBTI がほかの行にもあります`);
      seenMbti.add(mid);
    }

    let g: BasicRow["grade"] = null;
    if ((grade === "") !== (gradeOn === "")) {
      errors.push(`${at}：グレードと grade_effective_on はどちらも入れるか、どちらも空にしてください`);
    } else if (grade !== "") {
      if (!isGrade(grade)) errors.push(`${at}：グレード ${grade} はありません`);
      if (!isIsoDate(gradeOn)) errors.push(`${at}：grade_effective_on は 2026-04-01 の形で入れてください`);
      const k = `${mid}:${gradeOn}`;
      if (seenGrade.has(k)) errors.push(`${at}：同じ人・同じ日のグレードがほかの行にもあります`);
      seenGrade.add(k);
      g = { grade, effectiveOn: gradeOn };
    }

    let sal: BasicRow["salary"] = null;
    const salaryCells = [monthly, annual, salaryOn];
    if (salaryCells.some((c) => c !== "") && salaryCells.some((c) => c === "")) {
      errors.push(`${at}：月収・年収・salary_effective_on は 3 つとも入れるか、3 つとも空にしてください`);
    } else if (monthly !== "") {
      const m = salary(monthly);
      const a = salary(annual);
      if (m === null) errors.push(`${at}：月収は 0 以上の整数（円）で入れてください`);
      if (a === null) errors.push(`${at}：年収は 0 以上の整数（円）で入れてください`);
      if (!isIsoDate(salaryOn)) errors.push(`${at}：salary_effective_on は 2026-04-01 の形で入れてください`);
      const k = `${mid}:${salaryOn}`;
      if (seenSalary.has(k)) errors.push(`${at}：同じ人・同じ日の報酬がほかの行にもあります`);
      seenSalary.add(k);
      if (m !== null && a !== null) sal = { monthly: m, annual: a, effectiveOn: salaryOn };
    }

    if (hireDate === "" && birthDate === "" && mbtiRaw === "" && g === null && sal === null && errors.length === before) {
      errors.push(`${at}：入れる値がありません`);
    }
    if (errors.length === before) rows.push({
        memberId: mid,
        hireDate: hireDate === "" ? null : hireDate,
        birthDate: birthDate === "" ? null : birthDate,
        mbti: mbti.ok ? mbti.value : null,
        grade: g,
        salary: sal,
      });
  }
  return errors.length > 0 ? { ok: false, errors } : { ok: true, rows };
}
