/**
 * 会社のタスク表を読む（形を見分けて、一覧形式かガントチャート形式の読み方に回す）。
 * - タブ「プロジェクト一覧」がある → 一覧形式（lib/sheets/task-sheet.ts）
 * - 無くてタブ「ガントチャート」がある → ガントチャート形式（lib/sheets/gantt-sheet.ts。会社名で始まる区分だけ）
 * - どちらも無い → SheetFormatError
 * どちらも同じ ParsedSheet を返すので、取り込みのあと（lib/sheets/sync.ts）は形を知らない。
 */
import { GANTT_RANGES, GANTT_TAB, parseGanttSheet } from "./gantt-sheet";
import type { TaskSheetSource } from "./google-sheets";
import { parseSheet, PROJECT_TAB, SHEET_RANGES, SheetFormatError, type ParsedSheet } from "./task-sheet";

export async function readTaskSheet(source: TaskSheetSource, spreadsheetId: string, companyName: string): Promise<ParsedSheet> {
  const tabs = await source.tabs(spreadsheetId);
  if (tabs.some((t) => t.title === PROJECT_TAB)) return parseSheet(await source.values(spreadsheetId, SHEET_RANGES));
  const gantt = tabs.find((t) => t.title === GANTT_TAB);
  if (gantt) return parseGanttSheet(await source.values(spreadsheetId, GANTT_RANGES), gantt.merges, companyName);
  throw new SheetFormatError(`タブ「${PROJECT_TAB}」か「${GANTT_TAB}」が見つかりません`);
}
