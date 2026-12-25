/**
 * ガントチャート形式のタスク表（Google スプレッドシート）の値 → 会社DB の行（純関数。Google・DB には触れない）。
 * 一覧形式（lib/sheets/task-sheet.ts）と同じ ParsedSheet を返すので、取り込みのあと（写し・画面・職制DB への反映）は同じ。
 *
 * 表の形（タブ「ガントチャート」）：
 * - 6 行目が見出し（カテゴリ・大項目・中項目・小項目・担当・優先度・状態）。その右から 1 列＝1 日のカレンダー
 * - 4 行目の「年度開始日」の右のセルが、カレンダーの最初の列の日付。5 行目はカレンダーの日（数字か、日だけ見せた日付）
 * - 7 行目から：カテゴリの欄だけが埋まった行は区分の見出し（例「<会社名> EC」）。その下が仕事の行
 * - 仕事の行の段階は、カレンダーの開始日のマスに名前を書き、終わりの日までを結合する
 *
 * 読み方：
 * - 区分は、タブ「設定」の「大分類」にあり、かつ会社名で始まる見出しだけ読む（会社に関わる区分だけに絞る）
 * - 大項目＝プロジェクト、中項目＝タスク。大項目の行に担当・状態・段階などがあれば、その行も大項目の名前のタスクにする
 * - 小項目は完了要件、担当の 2 人目以降は作業に関わる人、段階の名前と日付は備考に入れる
 * - 開始・期日は、その行の段階の最初の日と最後の日
 * - ID が無いので、PJ ID・No. は名前から作る（区分の略＋名前の短いハッシュ）。名前を変えると別のものになる
 *
 * fail-closed：タブ・見出し・年度開始日が無い／カレンダーの日がずれている／読む区分が無い／プロジェクトが 0 件なら SheetFormatError。
 */
import type { GridMerge } from "@/lib/org/chart";
import { cellText, headerKey, parseRangeName, serialToIsoDate, SheetFormatError, type ParsedProject, type ParsedSheet, type ParsedTask, type ValueRange } from "./task-sheet";

export const GANTT_TAB = "ガントチャート";
export const GANTT_SETTINGS_TAB = "設定";

/** 読む範囲（タブ全体と、設定タブ）。 */
export const GANTT_RANGES: readonly string[] = [`'${GANTT_TAB}'`, `'${GANTT_SETTINGS_TAB}'!A1:Z`];

/** 見出し行・年度開始日の行・カレンダーの日の行（1 始まり）。 */
export const GANTT_HEADER_ROW = 6;
const START_DATE_ROW = 4;
const DAY_ROW = 5;

const HEADERS = {
  category: "カテゴリ",
  project: "大項目",
  task: "中項目",
  detail: "小項目",
  assignee: "担当",
  priority: "優先度",
  status: "状態",
} as const;
const START_DATE_LABEL = "年度開始日";
const SECTION_SETTING_LABEL = "大分類";

const DAY_MS = 86_400_000;

/** 名前の比べ方：全角・半角をそろえ、空白を 1 つに詰める。 */
function normalize(s: string): string {
  return s.normalize("NFKC").replace(/\s+/g, " ").trim();
}

/** 名前 → 短い ID（FNV-1a・36 進 4 文字・大文字）。同じ名前ならいつも同じ。 */
export function shortHash(s: string): string {
  let h = 0x811c9dc5;
  for (const ch of normalize(s)) {
    h ^= ch.codePointAt(0)!;
    h = Math.imul(h, 0x01000193);
  }
  return ((h >>> 0) % 36 ** 4).toString(36).padStart(4, "0").toUpperCase();
}

function addDays(iso: string, n: number): string {
  return new Date(Date.parse(`${iso}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
}

function monthDay(iso: string): string {
  return `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`;
}

type Rows = { startRow: number; values: unknown[][] };

function rowsOf(ranges: readonly ValueRange[], tab: string): Rows {
  const found = ranges.filter((r) => parseRangeName(r.range)?.tab === tab);
  if (found.length !== 1) throw new SheetFormatError(`タブ「${tab}」が読めませんでした`);
  return { startRow: parseRangeName(found[0].range)!.startRow, values: found[0].values ?? [] };
}

/** 1 始まりの行番号の行（無ければ空）。 */
function rowAt(r: Rows, row: number): readonly unknown[] {
  return r.values[row - r.startRow] ?? [];
}

/** 設定タブの「大分類」の列の値（見出しは 1 行目）。 */
function sectionSettings(ranges: readonly ValueRange[]): Set<string> {
  const r = rowsOf(ranges, GANTT_SETTINGS_TAB);
  const header = rowAt(r, 1);
  const col = header.findIndex((h) => headerKey(h) === SECTION_SETTING_LABEL);
  if (col < 0) throw new SheetFormatError(`「${GANTT_SETTINGS_TAB}」の 1 行目に見出し「${SECTION_SETTING_LABEL}」が見つかりません`);
  const out = new Set<string>();
  for (let row = 2; row < r.startRow + r.values.length; row += 1) {
    const v = cellText(rowAt(r, row)[col]);
    if (v) out.add(normalize(v));
  }
  return out;
}

/**
 * 区分を読むか：設定の大分類にあり、会社名＋空白で始まる。
 * 返すのは区分の略（会社名を外した残り。例「EC」）。読まない区分は null。
 */
function sectionCode(heading: string, allowed: ReadonlySet<string>, companyName: string): string | null {
  const h = normalize(heading);
  const prefix = `${normalize(companyName)} `;
  if (!allowed.has(h) || !h.startsWith(prefix)) return null;
  return h.slice(prefix.length).trim() || null;
}

type Stage = { name: string; start: string; end: string };

/**
 * ガントチャート形式の値と、そのタブの結合 → プロジェクトとタスク。
 * companyName は区分の見出しの頭（会社に関わる区分だけ読む）。
 */
export function parseGanttSheet(ranges: readonly ValueRange[], merges: readonly GridMerge[], companyName: string): ParsedSheet {
  const warnings: string[] = [];
  const g = rowsOf(ranges, GANTT_TAB);
  if (g.startRow !== 1) throw new SheetFormatError(`タブ「${GANTT_TAB}」は 1 行目から読みます`);

  // 見出し → 列
  const header = rowAt(g, GANTT_HEADER_ROW);
  const col = {} as Record<keyof typeof HEADERS, number>;
  const missing: string[] = [];
  for (const [key, label] of Object.entries(HEADERS) as [keyof typeof HEADERS, string][]) {
    const at = header.flatMap((h, i) => (headerKey(h) === label ? [i] : []));
    if (at.length === 0) missing.push(label);
    else if (at.length > 1) throw new SheetFormatError(`「${GANTT_TAB}」の見出し「${label}」が 2 つあります`);
    else col[key] = at[0];
  }
  if (missing.length > 0) throw new SheetFormatError(`「${GANTT_TAB}」の ${GANTT_HEADER_ROW} 行目に見出し「${missing.join("」「")}」が見つかりません`);
  const calendarStart = Math.max(...Object.values(col)) + 1;

  // カレンダーの最初の日
  const startRow = rowAt(g, START_DATE_ROW);
  const labelAt = startRow.findIndex((v) => headerKey(v) === START_DATE_LABEL);
  const origin = labelAt >= 0 && typeof startRow[labelAt + 1] === "number" ? serialToIsoDate(startRow[labelAt + 1] as number) : null;
  if (origin === null) throw new SheetFormatError(`「${GANTT_TAB}」の ${START_DATE_ROW} 行目に「${START_DATE_LABEL}」の日付が見つかりません`);
  const firstDay = rowAt(g, DAY_ROW)[calendarStart];
  // 5 行目は日の数字か、日付（シリアル値を日だけ見せている）のどちらか
  const firstDayOk = firstDay === Number(origin.slice(8, 10)) || (typeof firstDay === "number" && serialToIsoDate(firstDay) === origin);
  if (!firstDayOk) {
    throw new SheetFormatError(`「${GANTT_TAB}」のカレンダーの最初の列の日（${String(firstDay ?? "空")}）が「${START_DATE_LABEL}」と合いません`);
  }
  const dateOf = (c: number) => addDays(origin, c - calendarStart);

  // 結合の終わり（行・列 → 最後の列）。0 始まり
  const mergeEnd = new Map<string, number>();
  for (const m of merges) {
    const r0 = m.startRowIndex ?? 0;
    const c0 = m.startColumnIndex ?? 0;
    if ((m.endRowIndex ?? r0 + 1) - r0 !== 1) continue; // 縦の結合は段階ではない
    mergeEnd.set(`${r0}:${c0}`, (m.endColumnIndex ?? c0 + 1) - 1);
  }

  const allowed = sectionSettings(ranges);
  const projects: ParsedProject[] = [];
  const projectOf = new Map<string, ParsedProject>();
  const tasks: ParsedTask[] = [];
  const usedPj = new Set<string>();
  const usedTaskNo = new Set<string>();
  const seenSections = new Set<string>();
  let section: string | null = null;
  let code: string | null = null;
  let current: ParsedProject | null = null;
  let orphan = 0;

  const uniqueId = (base: string, used: Set<string>) => {
    let id = base;
    for (let n = 2; used.has(id); n += 1) id = `${base}-${n}`;
    used.add(id);
    return id;
  };

  for (let row = GANTT_HEADER_ROW + 1; row < g.startRow + g.values.length; row += 1) {
    const cells = rowAt(g, row);
    const text = (key: keyof typeof HEADERS) => cellText(cells[col[key]]);
    const [category, projectName, taskName, detail, assignee, priority, status] = (Object.keys(HEADERS) as (keyof typeof HEADERS)[]).map(text);
    const stages: Stage[] = [];
    for (let c = calendarStart; c < cells.length; c += 1) {
      const name = cellText(cells[c]);
      if (!name) continue;
      const end = mergeEnd.get(`${row - 1}:${c}`) ?? c;
      stages.push({ name, start: dateOf(c), end: dateOf(end) });
    }

    // 区分の見出し：カテゴリだけが埋まり、会社名で始まる
    if (category && !projectName && !taskName && !detail && !assignee && !priority && !status && stages.length === 0 && normalize(category).startsWith(normalize(companyName))) {
      section = normalize(category);
      code = sectionCode(category, allowed, companyName);
      if (code) seenSections.add(section);
      current = null;
      continue;
    }
    if (!code || section === null) continue;

    if (projectName) {
      const key = `${section}\u0000${normalize(projectName)}`;
      let p = projectOf.get(key);
      if (!p) {
        p = {
          pjId: uniqueId(`${code}-${shortHash(projectName)}`, usedPj),
          division: section,
          name: projectName,
          goal: null,
          ownerName: null,
          shokuseiLabel: null,
          status: null,
          sortOrder: projects.length,
        };
        projects.push(p);
        projectOf.set(key, p);
      }
      current = p;
    }
    const ownRow = !!(assignee || priority || status || detail || stages.length > 0);
    // 大項目だけの行（中項目なし）：担当・状態はプロジェクトにも写す
    if (projectName && current) {
      if (!current.ownerName && assignee) current.ownerName = assignee.split(/\r?\n/)[0].trim() || null;
      if (!current.status && !taskName && status) current.status = status;
    }
    const title = taskName ?? (projectName && ownRow ? projectName : null);
    if (!title) continue;
    if (!current) {
      orphan += 1;
      continue;
    }
    const people = (assignee ?? "").split(/\r?\n|[、,，]/).map((s) => s.trim()).filter(Boolean);
    stages.sort((a, b) => a.start.localeCompare(b.start));
    tasks.push({
      taskNo: uniqueId(`${current.pjId}-${shortHash(title)}`, usedTaskNo),
      pjId: current.pjId,
      title,
      doneCriteria: detail,
      assigneeName: people[0] ?? null,
      collaboratorsText: people.length > 1 ? people.slice(1).join("、") : null,
      priority,
      startDate: stages.length > 0 ? stages[0].start : null,
      dueDate: stages.length > 0 ? stages.reduce((m, s) => (s.end > m ? s.end : m), stages[0].end) : null,
      status,
      delayText: null,
      note: stages.length > 0 ? stages.map((s) => `${s.name}（${monthDay(s.start)}${s.end !== s.start ? `→${monthDay(s.end)}` : ""}）`).join("・") : null,
      baselineDue: null,
      dueEnteredBy: null,
      inArchiveTab: false,
      sortOrder: tasks.length,
    });
  }

  if (orphan > 0) warnings.push(`${GANTT_TAB}：大項目の無い中項目 ${orphan} 件は読みませんでした`);
  if (seenSections.size === 0) {
    throw new SheetFormatError(`「${GANTT_TAB}」に、設定の大分類にあって「${companyName}」で始まる区分の見出しがありません`);
  }
  if (projects.length === 0) throw new SheetFormatError(`「${GANTT_TAB}」にプロジェクト（大項目）が 1 件もありません`);
  return { projects, tasks, warnings };
}
