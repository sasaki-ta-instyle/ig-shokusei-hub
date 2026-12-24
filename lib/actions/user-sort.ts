"use server";
/** 職制 DB・会社DB などの表で見出しを押したとき：自分の並びとして覚える（同じ列なら向きを反転）。他の人の並びは変えない。 */
import { revalidatePath } from "next/cache";
import { db, schema } from "@/db/client";
import { requireActor } from "@/lib/session";
import { isUserSortColumn, isUserSortTable, nextSort, userSortKey } from "@/lib/table-sort";
import { getUserSort } from "@/lib/user-sort";

export async function setUserSort(input: { table: unknown; column: unknown }): Promise<{ ok: true } | { ok: false; error: string }> {
  const actor = await requireActor();
  if (!isUserSortTable(input.table)) return { ok: false, error: "表が正しくありません" };
  const table = input.table;
  if (!isUserSortColumn(table, input.column)) return { ok: false, error: "列が正しくありません" };
  // 「既定」（sortOrder）は作った順そのものなので逆順にしない
  const next = input.column === "sortOrder" ? { column: "sortOrder", dir: "asc" as const } : nextSort(await getUserSort(table, actor.id), input.column);
  await db
    .insert(schema.tableSorts)
    .values({ tableKey: userSortKey(table, actor.id), columnKey: next.column, dir: next.dir })
    .onConflictDoUpdate({ target: schema.tableSorts.tableKey, set: { columnKey: next.column, dir: next.dir, updatedAt: new Date() } });
  revalidatePath("/db/[code]", "page");
  revalidatePath("/gantt");
  revalidatePath("/company/[id]", "page");
  return { ok: true };
}
