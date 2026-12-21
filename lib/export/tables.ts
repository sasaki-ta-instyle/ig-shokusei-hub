/**
 * 全データ書き出しの対象表と列。Drizzle のスキーマから全表を拾い、除外（表・列）だけを明示する。
 * 除外名がスキーマに無ければ例外（改名で秘密の列が黙って出てしまうのを防ぐ）。
 */
import { is } from "drizzle-orm";
import { getTableConfig, PgTable } from "drizzle-orm/pg-core";
import * as schema from "@/db/schema";

/**
 * 書き出さない表：ログイン中のセッションと、360度評価の表。
 * 360 は誰が誰にどう答えたかを管理者にも出さない（結果は人数と平均だけ）ので、評価者が分かる表を CSV に載せない。
 * 結果の数字は締めたときに talent_metric_values（review_360）に入り、そちらは書き出される。
 */
export const EXCLUDED_TABLES: readonly string[] = [
  "sessions",
  "r360_groups",
  "r360_group_members",
  "r360_cycles",
  "r360_cycle_people",
  "r360_assignments",
  "r360_answers",
];

/**
 * 書き出さない列（表名 → 列名。パスワードのハッシュ・各種トークン）。
 * 入退社の現場フォームのトークンは、知っていればログインなしでフォームを開ける URL の一部なので出さない。
 */
export const EXCLUDED_COLUMNS: Readonly<Record<string, readonly string[]>> = {
  members: ["password_hash", "calendar_feed_token", "google_refresh_token"],
  hr_cases: ["intake_token"],
  hr_intake_links: ["token"],
  hr_intake_submissions: ["request_token"],
};

export type ExportTable = { name: string; columns: string[] };

export function listExportTables(
  tables: readonly PgTable[] = schemaTables(),
  excludedTables: readonly string[] = EXCLUDED_TABLES,
  excludedColumns: Readonly<Record<string, readonly string[]>> = EXCLUDED_COLUMNS,
): ExportTable[] {
  const configs = tables.map((t) => getTableConfig(t));
  const names = new Set(configs.map((c) => c.name));
  for (const t of excludedTables) {
    if (!names.has(t)) throw new Error(`export: excluded table not in schema: ${t}`);
  }
  for (const [t, cols] of Object.entries(excludedColumns)) {
    const cfg = configs.find((c) => c.name === t);
    if (!cfg) throw new Error(`export: excluded columns for unknown table: ${t}`);
    const have = new Set(cfg.columns.map((c) => c.name));
    for (const col of cols) {
      if (!have.has(col)) throw new Error(`export: excluded column not in schema: ${t}.${col}`);
    }
  }
  const skip = new Set(excludedTables);
  return configs
    .filter((c) => !skip.has(c.name))
    .map((c) => {
      const ex = new Set(Object.hasOwn(excludedColumns, c.name) ? excludedColumns[c.name] : []);
      return { name: c.name, columns: c.columns.map((col) => col.name).filter((n) => !ex.has(n)) };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** スキーマが export しているすべての表（enum などは除く）。 */
export function schemaTables(): PgTable[] {
  const values: unknown[] = Object.values(schema);
  return values.filter((v): v is PgTable => is(v, PgTable));
}
