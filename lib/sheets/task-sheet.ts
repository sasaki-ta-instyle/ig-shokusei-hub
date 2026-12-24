/**
 * 会社のタスク表（Google スプレッドシート）の値 → 会社DB の行（純関数。Google・DB には触れない）。
 * 読むタブは「プロジェクト一覧」「タスク一覧」「完了・停止」。見出しは 4 行目、データは 5 行目から。
 * 列は位置ではなく見出しの文字で引く（括弧書きの説明は外して比べるので、説明を書き換えても読める）。
 *
 * fail-closed：タブ・必要な見出しが無い／見出しが二重／プロジェクトが 0 件なら SheetFormatError を投げる
 * （呼ぶ側は今の写しを消さずに失敗を記録する。lib/sheets/sync.ts）。
 * 行の中の読めない値（日付として読めない・範囲外）は null にして warnings に残す。
 */

/** batchGet の 1 範囲（Sheets API の ValueRange と同じ形）。 */
export type ValueRange = { range: string; majorDimension?: string; values?: unknown[][] };

export class SheetFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SheetFormatError";
  }
}

export const PROJECT_TAB = "プロジェクト一覧";
export const TASK_TAB = "タスク一覧";
export const ARCHIVE_TAB = "完了・停止";

/** 見出し行（1 始まり）。データはこの次の行から。 */
export const HEADER_ROW = 4;

/** 読む範囲。見出しで列を引くので、列が足されても拾えるよう Z 列まで読む。 */
export const SHEET_RANGES: readonly string[] = [PROJECT_TAB, TASK_TAB, ARCHIVE_TAB].map((t) => `'${t}'!A1:Z`);

/** 見出し（括弧書きを外した形）。 */
const PROJECT_HEADERS = {
  pjId: "PJ ID",
  division: "大分類",
  name: "中分類",
  goal: "ゴール",
  owner: "責任者",
  shokusei: "職制",
  status: "状態",
} as const;

const TASK_HEADERS = {
  taskNo: "No.",
  division: "大分類",
  project: "中分類",
  pjId: "PJ ID",
  title: "タスク",
  doneCriteria: "完了要件",
  assignee: "担当",
  collaborators: "作業に関わる人",
  priority: "優先度",
  startDate: "開始",
  dueDate: "期日",
  status: "状態",
  delay: "遅れ",
  note: "備考",
  baselineDue: "基準の期日",
} as const;

/** タスク一覧だけにある列。 */
const DUE_ENTERED_BY = "期日の記入者";

export type ParsedProject = {
  pjId: string;
  division: string | null;
  name: string;
  goal: string | null;
  ownerName: string | null;
  shokuseiLabel: string | null;
  status: string | null;
  sortOrder: number;
};

export type ParsedTask = {
  taskNo: string;
  pjId: string | null;
  title: string;
  doneCriteria: string | null;
  assigneeName: string | null;
  collaboratorsText: string | null;
  priority: string | null;
  startDate: string | null;
  dueDate: string | null;
  status: string | null;
  delayText: string | null;
  note: string | null;
  baselineDue: string | null;
  dueEnteredBy: string | null;
  inArchiveTab: boolean;
  sortOrder: number;
};

export type ParsedSheet = { projects: ParsedProject[]; tasks: ParsedTask[]; warnings: string[] };

/** 見出しの比べ方：全角・半角をそろえ（NFKC）、括弧書きより後ろを外し、空白を詰める。 */
export function headerKey(v: unknown): string {
  const s = typeof v === "string" ? v.normalize("NFKC") : "";
  return s.replace(/\(.*$/s, "").replace(/\s+/g, " ").trim();
}

/** 範囲の文字（'タブ'!A1:Z51）→ タブ名と始まりの行。 */
export function parseRangeName(range: string): { tab: string; startRow: number } | null {
  const bang = range.lastIndexOf("!");
  if (bang < 0) return null;
  let tab = range.slice(0, bang);
  if (tab.startsWith("'") && tab.endsWith("'")) tab = tab.slice(1, -1).replace(/''/g, "'");
  const m = /^[A-Z]+(\d+)/.exec(range.slice(bang + 1));
  return { tab, startRow: m ? Number(m[1]) : 1 };
}

/** セル → 文字（前後の空白を外す。空は null）。 */
export function cellText(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  if (typeof v === "string") {
    const s = v.trim();
    return s === "" ? null : s;
  }
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  return null;
}

/** Sheets の日付のシリアル値の起点（1899-12-30）。 */
const SERIAL_EPOCH_MS = Date.UTC(1899, 11, 30);
const DAY_MS = 86_400_000;
/** 日付として受け付ける範囲（2000-01-01〜2100-12-31）。外れたら打ち間違いとみなす。 */
const SERIAL_MIN = 36526;
const SERIAL_MAX = 73415;

/** シリアル値 → 'YYYY-MM-DD'。範囲外は null。 */
export function serialToIsoDate(n: number): string | null {
  if (!Number.isFinite(n)) return null;
  const day = Math.floor(n);
  if (day < SERIAL_MIN || day > SERIAL_MAX) return null;
  return new Date(SERIAL_EPOCH_MS + day * DAY_MS).toISOString().slice(0, 10);
}

type Warn = (msg: string) => void;

/** 日付のセル。空は null。数字（シリアル値）以外・範囲外は null にして警告する。 */
function cellDate(v: unknown, where: string, warn: Warn): string | null {
  if (v === null || v === undefined || (typeof v === "string" && v.trim() === "")) return null;
  if (typeof v === "number") {
    const iso = serialToIsoDate(v);
    if (iso === null) warn(`${where}：日付として範囲外の値（${v}）なので空にしました`);
    return iso;
  }
  warn(`${where}：日付として読めない値（${String(v).slice(0, 40)}）なので空にしました`);
  return null;
}

/** タブの見出し行から、見出し → 列番号。必要な見出しが無い・二重なら SheetFormatError。 */
function columnsOf<K extends string>(
  tab: string,
  header: readonly unknown[],
  wanted: Readonly<Record<K, string>>,
  optional: readonly string[] = [],
): Record<K, number> & Record<string, number | undefined> {
  const positions = new Map<string, number[]>();
  header.forEach((h, i) => {
    const k = headerKey(h);
    if (k) positions.set(k, [...(positions.get(k) ?? []), i]);
  });
  const out: Record<string, number> = {};
  const missing: string[] = [];
  for (const [key, label] of Object.entries(wanted) as [K, string][]) {
    const at = positions.get(label);
    if (!at) missing.push(label);
    else if (at.length > 1) throw new SheetFormatError(`「${tab}」の見出し「${label}」が 2 つあります`);
    else out[key] = at[0];
  }
  if (missing.length > 0) {
    throw new SheetFormatError(`「${tab}」の ${HEADER_ROW} 行目に見出し「${missing.join("」「")}」が見つかりません`);
  }
  for (const label of optional) {
    const at = positions.get(label);
    if (at && at.length === 1) out[label] = at[0];
  }
  return out as Record<K, number> & Record<string, number | undefined>;
}

type Tab = { tab: string; header: readonly unknown[]; rows: { row: number; cells: readonly unknown[] }[] };

function tabOf(ranges: readonly ValueRange[], tab: string): Tab {
  const found = ranges.filter((r) => parseRangeName(r.range)?.tab === tab);
  if (found.length !== 1) throw new SheetFormatError(`タブ「${tab}」が読めませんでした`);
  const r = found[0];
  const startRow = parseRangeName(r.range)!.startRow;
  const values = r.values ?? [];
  const headerAt = HEADER_ROW - startRow;
  if (headerAt < 0) throw new SheetFormatError(`タブ「${tab}」の読む範囲が ${HEADER_ROW} 行目より下から始まっています`);
  const header = values[headerAt] ?? [];
  const rows = values.slice(headerAt + 1).map((cells, i) => ({ row: startRow + headerAt + 1 + i, cells: cells ?? [] }));
  return { tab, header, rows };
}

const hasContent = (cells: readonly unknown[]) => cells.some((c) => cellText(c) !== null);

/**
 * batchGet の値 → プロジェクトとタスク。
 * - プロジェクト：PJ ID が空の行は飛ばす。同じ PJ ID の 2 行目以降は飛ばして警告。0 件なら SheetFormatError
 * - タスク：「タスク」が空の行は飛ばす（中身のある行は件数を警告）。No. が空でもタスクがあれば読む（No. は空のまま、件数を警告）。
 *   PJ ID がプロジェクト一覧に無いものは警告
 * - 件数の列（未完了のタスク など）は読まない（ハブで数える。lib/sheets/view.ts）
 */
export function parseSheet(ranges: readonly ValueRange[]): ParsedSheet {
  const warnings: string[] = [];
  const warn: Warn = (m) => warnings.push(m);

  // ── プロジェクト一覧
  const pTab = tabOf(ranges, PROJECT_TAB);
  const pc = columnsOf(PROJECT_TAB, pTab.header, PROJECT_HEADERS);
  const projects: ParsedProject[] = [];
  const seenPj = new Set<string>();
  let projectNoId = 0;
  for (const { row, cells } of pTab.rows) {
    const pjId = cellText(cells[pc.pjId]);
    if (!pjId) {
      if (hasContent(cells)) projectNoId += 1;
      continue;
    }
    if (seenPj.has(pjId)) {
      warn(`${PROJECT_TAB} ${row} 行目：PJ ID「${pjId}」が 2 回目なので読みませんでした`);
      continue;
    }
    seenPj.add(pjId);
    projects.push({
      pjId,
      division: cellText(cells[pc.division]),
      name: cellText(cells[pc.name]) ?? "",
      goal: cellText(cells[pc.goal]),
      ownerName: cellText(cells[pc.owner]),
      shokuseiLabel: cellText(cells[pc.shokusei]),
      status: cellText(cells[pc.status]),
      sortOrder: projects.length,
    });
  }
  if (projectNoId > 0) warn(`${PROJECT_TAB}：PJ ID が空の行 ${projectNoId} 件は読みませんでした`);
  if (projects.length === 0) throw new SheetFormatError(`「${PROJECT_TAB}」にプロジェクトが 1 件もありません`);

  // ── タスク一覧・完了・停止（列は同じ。タスク一覧だけ「期日の記入者」がある）
  const tasks: ParsedTask[] = [];
  const seenNo = new Set<string>();
  for (const [tabName, inArchiveTab] of [
    [TASK_TAB, false],
    [ARCHIVE_TAB, true],
  ] as const) {
    const t = tabOf(ranges, tabName);
    const c = columnsOf(tabName, t.header, TASK_HEADERS, inArchiveTab ? [] : [DUE_ENTERED_BY]);
    if (!inArchiveTab && c[DUE_ENTERED_BY] === undefined) {
      throw new SheetFormatError(`「${tabName}」の ${HEADER_ROW} 行目に見出し「${DUE_ENTERED_BY}」が見つかりません`);
    }
    let noNumber = 0;
    let noTitle = 0;
    for (const { row, cells } of t.rows) {
      const taskNo = cellText(cells[c.taskNo]) ?? "";
      const title = cellText(cells[c.title]);
      if (!title) {
        if (hasContent(cells)) noTitle += 1;
        continue;
      }
      if (!taskNo) noNumber += 1;
      else {
        if (seenNo.has(taskNo)) warn(`${tabName} ${row} 行目：No.「${taskNo}」がほかの行と同じです`);
        seenNo.add(taskNo);
      }
      const pjId = cellText(cells[c.pjId]);
      if (pjId && !seenPj.has(pjId)) warn(`${tabName} ${row} 行目：PJ ID「${pjId}」がプロジェクト一覧にありません`);
      const where = (col: string) => `${tabName} ${row} 行目「${col}」`;
      tasks.push({
        taskNo,
        pjId,
        title,
        doneCriteria: cellText(cells[c.doneCriteria]),
        assigneeName: cellText(cells[c.assignee]),
        collaboratorsText: cellText(cells[c.collaborators]),
        priority: cellText(cells[c.priority]),
        startDate: cellDate(cells[c.startDate], where(TASK_HEADERS.startDate), warn),
        dueDate: cellDate(cells[c.dueDate], where(TASK_HEADERS.dueDate), warn),
        status: cellText(cells[c.status]),
        delayText: cellText(cells[c.delay]),
        note: cellText(cells[c.note]),
        baselineDue: cellDate(cells[c.baselineDue], where(TASK_HEADERS.baselineDue), warn),
        dueEnteredBy: inArchiveTab ? null : cellText(cells[c[DUE_ENTERED_BY]!]),
        inArchiveTab,
        sortOrder: tasks.length,
      });
    }
    if (noNumber > 0) warn(`${tabName}：No. が空のタスクが ${noNumber} 件あります（No. なしで読みました）`);
    if (noTitle > 0) warn(`${tabName}：「タスク」が空の行 ${noTitle} 件は読みませんでした`);
  }

  return { projects, tasks, warnings };
}
