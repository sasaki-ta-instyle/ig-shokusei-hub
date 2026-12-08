/** 再依頼（POST { title, receiverShokuseiId, assigneeMemberId, orderAmount, dueDate }）：受けたオーダーの一部を別の職制に頼む。権限は親タスクの受け手（task.workReceived）。 */
import { requireActor } from "@/lib/session";
import { handle, readJson, routeId } from "@/app/p/_lib/api";
import { createReorder } from "@/app/p/_lib/mutations";

type Ctx = { params: Promise<{ id: string }> };

export async function POST(req: Request, { params }: Ctx) {
  const actor = await requireActor();
  return handle(async () => createReorder(actor, routeId((await params).id, "タスク"), await readJson(req)));
}
