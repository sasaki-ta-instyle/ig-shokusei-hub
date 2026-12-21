/** 社員一覧 CSV（全員・アカウントの列つき）。GET /api/onoff/people/export */
import { peopleCsv } from "@/lib/onoff/exports";
import { requireOnoffApi } from "../../_guard";

export async function GET() {
  await requireOnoffApi();
  return peopleCsv();
}
