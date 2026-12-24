/**
 * 組織図の読み込み元（管理画面に貼るスプレッドシートの URL）→ スプレッドシート ID とタブ（gid）。純関数。
 * ID だけを貼られたらタブは指定なし（表示中のタブの先頭を読む）。
 */
import { parseSpreadsheetId, spreadsheetUrl } from "@/lib/sheets/sheet-id";

export type OrgSource = { spreadsheetId: string; gid: number | null };

const GID = /[?#&]gid=(\d{1,10})(?:[&#]|$)/;

export function parseOrgSource(input: string): OrgSource | null {
  const spreadsheetId = parseSpreadsheetId(input);
  if (!spreadsheetId) return null;
  const m = GID.exec(input.trim());
  const gid = m ? Number(m[1]) : null;
  return { spreadsheetId, gid: gid !== null && Number.isSafeInteger(gid) && gid <= 2_147_483_647 ? gid : null };
}

/** スプレッドシートを開く URL（タブの指定があればそのタブ）。 */
export function orgSheetUrl(source: OrgSource): string {
  return source.gid === null ? spreadsheetUrl(source.spreadsheetId) : `${spreadsheetUrl(source.spreadsheetId)}#gid=${source.gid}`;
}
