/** 人ごとの表 CSV（画面と同じ絞り込み：status / company / q / has）。GET /api/onoff/accounts/by-person */
import { accountMatrixCsv } from "@/lib/onoff/exports";
import { requireOnoffApi } from "../../_guard";

export async function GET(req: Request) {
  await requireOnoffApi();
  const url = new URL(req.url);
  const sp: Record<string, string> = Object.create(null);
  for (const k of ["status", "company", "q", "has"]) {
    const v = url.searchParams.get(k);
    if (v !== null) sp[k] = v.slice(0, 100);
  }
  return accountMatrixCsv(sp);
}
