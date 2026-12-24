/**
 * 会社DB の取り込みを、Google の代わりに手元の JSON（batchGet と同じ形）で流す確認用スクリプト。
 * e2e・マニュアル撮影用の DB（名前が _e2e か _manual で終わる）にだけ書く。それ以外の DB・NODE_ENV=production では止まる。
 *
 *   DATABASE_URL=postgres://localhost/ig_shokusei_hub_e2e pnpm exec tsx scripts/sheet-sync-local.ts --company=2 --fixture=path/to/values.json [--dry-run]
 *
 * 会社のタスク表のスプレッドシート ID（companies.task_sheet_id）は先に入れておく（ID の値は読まない。中身はフィクスチャ）。
 */
import fs from "node:fs";
import { closeDb } from "@/db/client";
import { syncCompanySheet } from "@/lib/sheets/sync";
import type { ValueRange } from "@/lib/sheets/task-sheet";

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
  const fixture = arg("fixture");
  if (!Number.isInteger(companyId) || companyId <= 0 || !fixture) throw new Error("--company=<id> --fixture=<path> を指定してください");
  const ranges = (JSON.parse(fs.readFileSync(fixture, "utf8")) as { valueRanges: ValueRange[] }).valueRanges;
  const result = await syncCompanySheet(companyId, async () => ranges, { dryRun: process.argv.includes("--dry-run") });
  console.log(JSON.stringify(result, null, 2));
  if (!result.ok) process.exitCode = 1;
}

main()
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => closeDb());
