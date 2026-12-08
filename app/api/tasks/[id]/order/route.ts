/** 他の職制に頼む（PUT { receiverShokuseiId, assigneeMemberId, orderAmount }）・取り消す（DELETE）。権限は依頼元（app/p/_lib/task-perms.ts の own）。 */
import { requireActor } from "@/lib/session";
import { handle, readJson, routeId } from "@/app/p/_lib/api";
import { cancelTaskOrder, setTaskOrder } from "@/app/p/_lib/mutations";

type Ctx = { params: Promise<{ id: string }> };

export async function PUT(req: Request, { params }: Ctx) {
  const actor = await requireActor();
  return handle(async () => setTaskOrder(actor, routeId((await params).id, "タスク"), await readJson(req)));
}

export async function DELETE(_req: Request, { params }: Ctx) {
  const actor = await requireActor();
  return handle(async () => cancelTaskOrder(actor, routeId((await params).id, "タスク")));
}
