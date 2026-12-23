/** 頼まれた依頼に返事をする（POST { response: "receive" | "return", note?, assigneeMemberId? }）。権限は task.respondOrder（受け手の職制長・上長）。 */
import { requireActor } from "@/lib/session";
import { handle, readJson, routeId } from "@/app/p/_lib/api";
import { respondOrder } from "@/app/p/_lib/mutations";

type Ctx = { params: Promise<{ id: string }> };

export async function POST(req: Request, { params }: Ctx) {
  const actor = await requireActor();
  return handle(async () => respondOrder(actor, routeId((await params).id, "タスク"), await readJson(req)));
}
