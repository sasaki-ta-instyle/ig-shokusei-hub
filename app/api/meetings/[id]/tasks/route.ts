/** 決定事項をタスクにする（POST { tasks: [{ title, assigneeMemberId?, dueDate? }] }）。権限は project.editContent。 */
import { requireActor } from "@/lib/session";
import { handle, readJson, routeId } from "@/app/p/_lib/api";
import { createTasksFromMeeting } from "@/app/p/_lib/mutations";

type Ctx = { params: Promise<{ id: string }> };

export async function POST(req: Request, { params }: Ctx) {
  const actor = await requireActor();
  return handle(async () => createTasksFromMeeting(actor, routeId((await params).id, "議事録"), await readJson(req)));
}
