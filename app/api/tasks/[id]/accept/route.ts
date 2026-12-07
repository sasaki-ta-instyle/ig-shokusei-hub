/** 検収（POST）・検収の取り消し（DELETE）。権限は task.accept（依頼元職制）。 */
import { requireActor } from "@/lib/session";
import { handle, routeId } from "@/app/p/_lib/api";
import { acceptTask } from "@/app/p/_lib/mutations";

type Ctx = { params: Promise<{ id: string }> };

export async function POST(_req: Request, { params }: Ctx) {
  const actor = await requireActor();
  return handle(async () => acceptTask(actor, routeId((await params).id, "タスク"), true));
}

export async function DELETE(_req: Request, { params }: Ctx) {
  const actor = await requireActor();
  return handle(async () => acceptTask(actor, routeId((await params).id, "タスク"), false));
}
