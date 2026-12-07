/** タスクの部分更新（PATCH）・削除（DELETE）。権限は project.editContent。 */
import { requireActor } from "@/lib/session";
import { handle, readJson, routeId } from "@/app/p/_lib/api";
import { deleteTask, patchTask } from "@/app/p/_lib/mutations";

type Ctx = { params: Promise<{ id: string }> };

export async function PATCH(req: Request, { params }: Ctx) {
  const actor = await requireActor();
  return handle(async () => patchTask(actor, routeId((await params).id, "タスク"), await readJson(req)));
}

export async function DELETE(_req: Request, { params }: Ctx) {
  const actor = await requireActor();
  return handle(async () => deleteTask(actor, routeId((await params).id, "タスク")));
}
