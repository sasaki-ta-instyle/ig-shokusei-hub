import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";

export type DbClient = NodePgDatabase<typeof schema>;

const globalForDb = globalThis as unknown as {
  __pgPool?: Pool;
  __db?: DbClient;
};

function getPool(): Pool {
  if (globalForDb.__pgPool) return globalForDb.__pgPool;
  if (!process.env.DATABASE_URL) {
    throw new Error("DATABASE_URL is not set");
  }
  // ConoHa Postgres も開発 DB も 127.0.0.1 / localhost で受けるので SSL は使わない。
  const url = process.env.DATABASE_URL;
  const isLocal = url.includes("localhost") || url.includes("127.0.0.1");
  const pool = new Pool({
    connectionString: url,
    ssl: isLocal ? undefined : { rejectUnauthorized: false },
  });
  globalForDb.__pgPool = pool;
  return pool;
}

function getDb(): DbClient {
  if (globalForDb.__db) return globalForDb.__db;
  const client = drizzle(getPool(), { schema });
  globalForDb.__db = client;
  return client;
}

/** 初回アクセス時に接続する（import しただけでは DATABASE_URL を要求しない）。 */
export const db = new Proxy({} as DbClient, {
  get(_target, prop, receiver) {
    const real = getDb();
    const value = Reflect.get(real, prop, receiver);
    return typeof value === "function" ? value.bind(real) : value;
  },
}) as DbClient;

/** スクリプト（seed / fixtures）の終わりに呼ぶ。 */
export async function closeDb(): Promise<void> {
  if (globalForDb.__pgPool) {
    await globalForDb.__pgPool.end();
    globalForDb.__pgPool = undefined;
    globalForDb.__db = undefined;
  }
}

export { schema };
