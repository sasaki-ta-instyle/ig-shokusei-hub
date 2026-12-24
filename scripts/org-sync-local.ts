/**
 * 組織図の読み込みを、Google の代わりに手元の JSON（spreadsheets.get?includeGridData=true と同じ形。sheets[] を全タブ分）で流す確認用スクリプト。
 * e2e・マニュアル撮影用の DB（名前が _e2e か _manual で終わる）にだけ書く。それ以外の DB・NODE_ENV=production では止まる。
 *
 *   DATABASE_URL=postgres://localhost/ig_shokusei_hub_e2e pnpm exec tsx scripts/org-sync-local.ts --fixture=path/to/grid.json \
 *     [--source=<スプレッドシートの URL>] [--dry-run]
 *
 * --source を渡すと、先に読み込み元（org_chart の spreadsheet_id・sheet_gid）を入れる（ID の値は読まない。中身はフィクスチャ）。
 * タブは読み込み元の gid（無ければ表示中の先頭）で選ぶ。実際の組織図の JSON はリポジトリに入れない。
 */
import fs from "node:fs";
import { closeDb, db, schema } from "@/db/client";
import type { GridSheet } from "@/lib/org/chart";
import { parseOrgSource } from "@/lib/org/source";
import { ORG_CHART_ID, syncOrgChart } from "@/lib/org/sync";

function arg(name: string): string | null {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : null;
}

async function main() {
  if (process.env.NODE_ENV === "production") throw new Error("NODE_ENV=production では動かしません");
  const url = process.env.DATABASE_URL ?? "";
  const dbName = (() => {
    try {
      return new URL(url).pathname.replace(/^\//, "");
    } catch {
      return "";
    }
  })();
  if (!/_(e2e|manual)$/.test(dbName)) throw new Error(`DB 名が _e2e / _manual で終わらないので止めます（${dbName || "DATABASE_URL なし"}）`);
  const fixture = arg("fixture");
  if (!fixture) throw new Error("--fixture=<path> を指定してください");
  const sheets = (JSON.parse(fs.readFileSync(fixture, "utf8")) as { sheets: GridSheet[] }).sheets;

  const sourceArg = arg("source");
  if (sourceArg !== null) {
    const source = parseOrgSource(sourceArg);
    if (!source) throw new Error("--source がスプレッドシートの URL ではありません");
    await db
      .insert(schema.orgChart)
      .values({ id: ORG_CHART_ID, spreadsheetId: source.spreadsheetId, sheetGid: source.gid })
      .onConflictDoUpdate({ target: schema.orgChart.id, set: { spreadsheetId: source.spreadsheetId, sheetGid: source.gid } });
  }

  const result = await syncOrgChart(
    async (_id, pickTab) => {
      const tab = pickTab(sheets.map((s) => s.properties ?? {}));
      const sheet = sheets.find((s) => (s.properties?.sheetId ?? 0) === tab.sheetId);
      if (!sheet) throw new Error("フィクスチャにタブがありません");
      return { ...tab, sheet };
    },
    { dryRun: process.argv.includes("--dry-run") },
  );
  console.log(JSON.stringify(result, null, 2));
  if (!result.ok) process.exitCode = 1;
}

main()
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => closeDb());
