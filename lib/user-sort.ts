/** 人ごとに覚える表の並び（職制 DB など）。保存先は table_sorts（キー `<表>@<メンバー id>`）。 */
import "server-only";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db/client";
import { parseUserSort, userSortKey, type SortSpec, type UserSortTable } from "@/lib/table-sort";

export async function getUserSort(table: UserSortTable, memberId: number): Promise<SortSpec> {
  const [row] = await db.select().from(schema.tableSorts).where(eq(schema.tableSorts.tableKey, userSortKey(table, memberId))).limit(1);
  return parseUserSort(table, row);
}
