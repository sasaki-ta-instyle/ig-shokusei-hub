// 本番サーバ（ConoHa）でマイグレーションを流すためのスクリプト。
// ConoHa の Postgres は 127.0.0.1 でしか受けないので、GitHub のランナーからは届かない。
// そのため deploy-prod.yml が release ディレクトリに db/migrations とこのファイルを置き、
// サーバ上で `node scripts/migrate.mjs` を実行する。tsx を使わない素の Node で動かす。
// ローカルでは `pnpm migrate`（db/migrate.ts）を使う。中身は同じ。
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import path from "node:path";
import { fileURLToPath } from "node:url";

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is not set");
  process.exit(1);
}
const isLocal = url.includes("localhost") || url.includes("127.0.0.1");
const pool = new pg.Pool({
  connectionString: url,
  ssl: isLocal ? undefined : { rejectUnauthorized: false },
});
const here = path.dirname(fileURLToPath(import.meta.url));
const migrationsFolder = path.resolve(here, "../db/migrations");

try {
  console.log(`running migrations from ${migrationsFolder} …`);
  await migrate(drizzle(pool), { migrationsFolder });
  console.log("migrations complete.");
} catch (err) {
  console.error(err);
  process.exitCode = 1;
} finally {
  await pool.end();
}
