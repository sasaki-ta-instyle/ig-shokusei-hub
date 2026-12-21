/** 貸与物 CSV。GET /api/onoff/assets/export?c=<種別>（無ければすべて。知らない種別は 400）。 */
import { assetsCsv } from "@/lib/onoff/exports";
import { requireOnoffApi } from "../../_guard";

export async function GET(req: Request) {
  await requireOnoffApi();
  const c = new URL(req.url).searchParams.get("c");
  return (await assetsCsv(c || null)) ?? Response.json({ error: "種別の指定が正しくありません" }, { status: 400 });
}
