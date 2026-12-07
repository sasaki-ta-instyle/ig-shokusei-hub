/** プロジェクト本文（BlockNote JSON）を保存（PUT）。権限は project.editContent。 */
import { requireActor } from "@/lib/session";
import { handle, readJson, routeId } from "@/app/p/_lib/api";
import { saveProjectBody } from "@/app/p/_lib/mutations";

type Ctx = { params: Promise<{ id: string }> };

export async function PUT(req: Request, { params }: Ctx) {
  const actor = await requireActor();
  return handle(async () => saveProjectBody(actor, routeId((await params).id, "プロジェクト"), await readJson(req)));
}
