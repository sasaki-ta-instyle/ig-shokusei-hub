/** 名刺・マグネットの一覧 CSV。GET /api/onoff/cases/cr-sheet（?done=1 で完了した入社も含める）。 */
import { loadCrSheet } from "@/lib/onoff/case-queries";
import { crSheetCsv } from "@/lib/onoff/cr-sheet";
import { csvResponse } from "@/lib/onoff/csv";
import { isoDate, todayJst } from "@/lib/onoff/dates";
import { requireOnoffApi } from "../../_guard";

export async function GET(req: Request) {
  await requireOnoffApi();
  const rows = await loadCrSheet(new URL(req.url).searchParams.get("done") === "1");
  return csvResponse(crSheetCsv(rows), `名刺・マグネット_${isoDate(todayJst())}.csv`);
}
