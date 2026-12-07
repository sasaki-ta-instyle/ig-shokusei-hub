/** タスクの並べ替え（POST { ids }）。権限は project.editContent。 */
import { requireActor } from "@/lib/session";
import { handle, readJson, routeId } from "@/app/p/_lib/api";
import { reorderTasks } from "@/app/p/_lib/mutations";

type Ctx = { params: Promise<{ id: string }> };

export async function POST(req: Request, { params }: Ctx) {
  const actor = await requireActor();
  return handle(async () => reorderTasks(actor, routeId((await params).id, "プロジェクト"), await readJson(req)));
}
