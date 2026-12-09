/**
 * 全データを表ごとの CSV にして zip で返す（管理者だけ）。GET /admin/export
 * 未ログイン 401 / 管理者以外 403。パスワードのハッシュ・トークン・セッションは入れない（lib/export/tables.ts）。
 */
import { zipSync, strToU8 } from "fflate";
import { db } from "@/db/client";
import { assertCan } from "@/lib/authz";
import { requireActor } from "@/lib/session";
import { tableToCsv } from "@/lib/export/csv";
import { listExportTables } from "@/lib/export/tables";
import { sql } from "drizzle-orm";

export const dynamic = "force-dynamic";

const quote = (id: string) => `"${id.replace(/"/g, '""')}"`;

function jstParts(now: Date) {
  const j = new Date(now.getTime() + 9 * 60 * 60 * 1000).toISOString(); // 2026-12-09T12:34:56.000Z
  return { date: j.slice(0, 10), time: j.slice(11, 16) };
}

export async function GET() {
  const actor = await requireActor();
  assertCan(actor, "master.edit", null);

  const tables = listExportTables();
  const files: Record<string, Uint8Array> = {};
  const counts: { name: string; count: number }[] = [];
  for (const t of tables) {
    const cols = t.columns.map(quote).join(", ");
    const res = await db.execute(sql.raw(`select ${cols} from ${quote(t.name)} order by 1`));
    const rows = res.rows as Record<string, unknown>[];
    files[`${t.name}.csv`] = strToU8(tableToCsv(t.columns, rows));
    counts.push({ name: t.name, count: rows.length });
  }

  const now = new Date();
  const { date, time } = jstParts(now);
  const readme = [
    "ig-shokusei-hub（職制ハブ）全データの書き出し",
    `書き出した日時（日本時間）: ${date} ${time}`,
    "",
    "表ごとに 1 つの CSV です（UTF-8、Excel でそのまま開けます）。",
    ...counts.map((c) => `- ${c.name}.csv: ${c.count} 行`),
    "",
    "パスワードのハッシュ・各種トークン・ログイン中のセッションは入っていません。",
    "これは中身を見るための書き出しです。元に戻せるバックアップは、ConoHa のオブジェクトストレージにある毎日の暗号化ダンプです。",
    "",
  ].join("\r\n");
  files["README.txt"] = strToU8(readme);

  const filename = `ig-shokusei-hub_${date.replace(/-/g, "")}-${time.replace(":", "")}.zip`;
  const body = zipSync(files);
  return new Response(new Uint8Array(body), {
    headers: {
      "content-type": "application/zip",
      "content-disposition": `attachment; filename="${filename}"`,
      "cache-control": "no-store",
    },
  });
}
