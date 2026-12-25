/**
 * 会社DB の取り込みを、Google の代わりに手元の JSON（batchGet と同じ形。ガントチャート形式は tabs に結合も）で流す確認用スクリプト。
 * e2e・マニュアル撮影用の DB（名前が _e2e か _manual で終わる）にだけ書く。それ以外の DB・NODE_ENV=production では止まる。
 *
 *   DATABASE_URL=postgres://localhost/ig_shokusei_hub_e2e pnpm exec tsx scripts/sheet-sync-local.ts --company=2 --fixture=path/to/values.json [--dry-run] [--force]
 *   DATABASE_URL=postgres://localhost/ig_shokusei_hub_e2e pnpm exec tsx scripts/sheet-sync-local.ts --company=2 --links-only [--force]
 *
 * --links-only は写しを入れ替えず、今の写しのまま職制DB への反映（仮想プロジェクトとオーダーの追いかけ）だけを流す。
 * --force は大きく崩れた日の守りを越える（管理者の「今すぐ読み込む」と同じ）。
 *
 * 会社のタスク表のスプレッドシート ID（companies.task_sheet_id）は先に入れておく（ID の値は読まない。中身はフィクスチャ）。
 */
import fs from "node:fs";
import { closeDb } from "@/db/client";
import { syncCompanySheet } from "@/lib/sheets/sync";
import { reconcileCompanyLinks } from "@/lib/sheets/link-apply";
import { parseRangeName, type ValueRange } from "@/lib/sheets/task-sheet";
import type { SheetTab } from "@/lib/sheets/google-sheets";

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
  const companyId = Number(arg("company"));
  const force = process.argv.includes("--force");
  if (process.argv.includes("--links-only")) {
    if (!Number.isInteger(companyId) || companyId <= 0) throw new Error("--company=<id> を指定してください");
    const links = await reconcileCompanyLinks(companyId, { force });
    console.log(JSON.stringify(links, null, 2));
    if (links.status === "failed") process.exitCode = 1;
    return;
  }
  const fixture = arg("fixture");
  if (!Number.isInteger(companyId) || companyId <= 0 || !fixture) throw new Error("--company=<id> --fixture=<path> を指定してください");
  // フィクスチャ：{ valueRanges, tabs? }。tabs が無ければ valueRanges のタブ名を並べる（結合なし）
  const data = JSON.parse(fs.readFileSync(fixture, "utf8")) as { valueRanges: ValueRange[]; tabs?: SheetTab[] };
  const ranges = data.valueRanges;
  const tabs = data.tabs ?? ranges.map((r) => ({ title: parseRangeName(r.range)?.tab ?? "", merges: [] }));
  const result = await syncCompanySheet(companyId, { values: async () => ranges, tabs: async () => tabs }, { dryRun: process.argv.includes("--dry-run"), forceLinks: force });
  console.log(JSON.stringify(result, null, 2));
  if (!result.ok) process.exitCode = 1;
}

main()
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => closeDb());
