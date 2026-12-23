/** 相談中の依頼を、中身を変えずにもう一度頼む（POST）。依頼元（タスクの中身を持つ人）だけ。 */
import { requireActor } from "@/lib/session";
import { handle, routeId } from "@/app/p/_lib/api";
import { resendOrder } from "@/app/p/_lib/mutations";

type Ctx = { params: Promise<{ id: string }> };

export async function POST(_req: Request, { params }: Ctx) {
  const actor = await requireActor();
  return handle(async () => resendOrder(actor, routeId((await params).id, "タスク")));
}
