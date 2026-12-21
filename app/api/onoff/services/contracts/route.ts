/** 契約ごとの一覧 CSV。GET /api/onoff/services/contracts */
import { contractsCsv } from "@/lib/onoff/exports";
import { requireOnoffApi } from "../../_guard";

export async function GET() {
  await requireOnoffApi();
  return contractsCsv();
}
