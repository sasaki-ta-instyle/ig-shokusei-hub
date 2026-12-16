/**
 * プロジェクトのプロパティを部分更新（PATCH）。権限は project.editProps（アーカイブは project.archive）。
 * 削除（DELETE）はアーカイブしたものだけ。権限は project.delete。
 */
import { requireActor } from "@/lib/session";
import { handle, readJson, routeId } from "@/app/p/_lib/api";
import { deleteProject, patchProject } from "@/app/p/_lib/mutations";

type Ctx = { params: Promise<{ id: string }> };

export async function PATCH(req: Request, { params }: Ctx) {
  const actor = await requireActor();
  return handle(async () => patchProject(actor, routeId((await params).id, "プロジェクト"), await readJson(req)));
}

export async function DELETE(_req: Request, { params }: Ctx) {
  const actor = await requireActor();
  return handle(async () => deleteProject(actor, routeId((await params).id, "プロジェクト")));
}
