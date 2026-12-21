/**
 * プロジェクトの見られる範囲の判定に使う ProjectRef を、まとめて読む（DB を読む。プロバイダの collect から呼ぶ）。
 * 中身は画面と同じ（app/p/_lib/data.ts の refOf ・ loadTaskRefs）。
 */
import { inArray } from "drizzle-orm";
import type { ProjectRef } from "@/lib/authz";

export async function loadProjectRefs(projects: readonly { id: number; shokuseiId: number; isPrivate: boolean }[]): Promise<Map<number, ProjectRef>> {
  const out = new Map<number, ProjectRef>();
  if (!projects.length) return out;
  const { db, schema } = await import("@/db/client");
  const { loadTaskRefs, refOf } = await import("@/app/p/_lib/data");
  const ids = [...new Set(projects.map((p) => p.id))];
  const [pm, refs] = await Promise.all([db.select().from(schema.projectMembers).where(inArray(schema.projectMembers.projectId, ids)), loadTaskRefs(ids)]);
  for (const p of projects) {
    if (out.has(p.id)) continue;
    out.set(
      p.id,
      refOf({
        shokuseiId: p.shokuseiId,
        isPrivate: p.isPrivate,
        memberIds: pm.filter((x) => x.projectId === p.id).map((x) => x.memberId),
        taskAssigneeIds: refs.assignees.get(p.id) ?? [],
        orderReceiverShokuseiIds: (refs.receivers.get(p.id) ?? []).filter((sid) => sid !== p.shokuseiId),
      }),
    );
  }
  return out;
}
