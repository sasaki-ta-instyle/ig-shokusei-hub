/** 議事録の部分更新（PATCH：タイトル・日時・参加者・本文）・削除（DELETE）。権限は project.editContent。 */
import { requireActor } from "@/lib/session";
import { handle, readJson, routeId } from "@/app/p/_lib/api";
import { deleteMeeting, patchMeeting } from "@/app/p/_lib/mutations";

type Ctx = { params: Promise<{ id: string }> };

export async function PATCH(req: Request, { params }: Ctx) {
  const actor = await requireActor();
  return handle(async () => patchMeeting(actor, routeId((await params).id, "議事録"), await readJson(req)));
}

export async function DELETE(_req: Request, { params }: Ctx) {
  const actor = await requireActor();
  return handle(async () => deleteMeeting(actor, routeId((await params).id, "議事録")));
}
