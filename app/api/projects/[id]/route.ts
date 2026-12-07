/** プロジェクトのプロパティを部分更新（PATCH）。権限は project.editProps（アーカイブは project.archive）。 */
import { requireActor } from "@/lib/session";
import { handle, readJson, routeId } from "@/app/p/_lib/api";
import { patchProject } from "@/app/p/_lib/mutations";

type Ctx = { params: Promise<{ id: string }> };

export async function PATCH(req: Request, { params }: Ctx) {
  const actor = await requireActor();
  return handle(async () => patchProject(actor, routeId((await params).id, "プロジェクト"), await readJson(req)));
}
