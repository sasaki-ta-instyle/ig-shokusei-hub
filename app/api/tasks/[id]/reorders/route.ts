/** 分担する（POST { selfHours, rows }）：受けたオーダーを自分の分と別の職制への再依頼に分け、受けた額を見込み時間の比で割る。権限は親タスクの受け手（task.workReceived）。 */
import { requireActor } from "@/lib/session";
import { handle, readJson, routeId } from "@/app/p/_lib/api";
import { splitOrder } from "@/app/p/_lib/mutations";

type Ctx = { params: Promise<{ id: string }> };

export async function POST(req: Request, { params }: Ctx) {
  const actor = await requireActor();
  return handle(async () => splitOrder(actor, routeId((await params).id, "タスク"), await readJson(req)));
}
