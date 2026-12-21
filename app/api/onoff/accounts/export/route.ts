/** アカウント一覧 CSV。GET /api/onoff/accounts/export?service=<id>（無ければ全サービス。知らない id は 404、形が違えば 400）。 */
import { accountsCsv } from "@/lib/onoff/exports";
import { readIdParam, requireOnoffApi } from "../../_guard";

export async function GET(req: Request) {
  await requireOnoffApi();
  const serviceId = readIdParam(new URL(req.url), "service");
  if (serviceId === undefined) return Response.json({ error: "サービスの指定が正しくありません" }, { status: 400 });
  return (await accountsCsv(serviceId)) ?? Response.json({ error: "サービスが見つかりません" }, { status: 404 });
}
