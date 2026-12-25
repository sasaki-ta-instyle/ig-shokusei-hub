/**
 * Google Sheets のアダプタ（読むだけ）。会社DB の取り込み（lib/sheets/sync.ts）は SheetFetcher の形だけを知る。
 *
 * - サービスアカウント（ロボット用のアカウント）の JWT（RS256。node:crypto で署名）→ token を取る
 * - スコープは spreadsheets.readonly だけ。Google に送るのは token の取得と、読む GET（会社DB は values:batchGet、
 *   組織図は spreadsheets.get。lib/org/）だけ（書き込みの API は呼ばない。スプレッドシートの共有も「閲覧者」でよい）
 * - env：GOOGLE_SHEETS_SA_EMAIL・GOOGLE_SHEETS_SA_PRIVATE_KEY（PEM。改行は \n と書いてもよい）
 */
import { createSign } from "node:crypto";
import { isSpreadsheetId } from "./sheet-id";
import type { ValueRange } from "./task-sheet";
import type { GridMerge, GridSheet, GridSheetProperties } from "@/lib/org/chart";

export type SheetFetcher = (spreadsheetId: string, ranges: readonly string[]) => Promise<ValueRange[]>;

export type SheetsCredentials = { email: string; privateKey: string };

export const SHEETS_READONLY_SCOPE = "https://www.googleapis.com/auth/spreadsheets.readonly";
export const TOKEN_URL = "https://oauth2.googleapis.com/token";
export const SHEETS_API = "https://sheets.googleapis.com/v4/spreadsheets";

/** 取得の失敗（権限が無い・ID が違う・Google が落ちている など）。message は画面と記録に出す。 */
export class SheetFetchError extends Error {
  constructor(
    message: string,
    readonly status: number | null = null,
  ) {
    super(message);
    this.name = "SheetFetchError";
  }
}

/** env から読む。どちらかが無ければ null（呼ぶ側が 503 にする）。値は外に出さない。 */
export function sheetsCredentialsFromEnv(env: Record<string, string | undefined> = process.env): SheetsCredentials | null {
  const email = env.GOOGLE_SHEETS_SA_EMAIL?.trim();
  const raw = env.GOOGLE_SHEETS_SA_PRIVATE_KEY?.trim();
  if (!email || !raw) return null;
  const privateKey = raw.replace(/^"|"$/g, "").replace(/\\n/g, "\n");
  return { email, privateKey };
}

const b64url = (s: string | Buffer) => Buffer.from(s).toString("base64url");

/** token を取りにいくための署名つき JWT。 */
export function signServiceAccountJwt(creds: SheetsCredentials, nowSec: number = Math.floor(Date.now() / 1000)): string {
  const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = b64url(
    JSON.stringify({ iss: creds.email, scope: SHEETS_READONLY_SCOPE, aud: TOKEN_URL, iat: nowSec, exp: nowSec + 3600 }),
  );
  const input = `${header}.${claims}`;
  let signature: Buffer;
  try {
    signature = createSign("RSA-SHA256").update(input).sign(creds.privateKey);
  } catch {
    throw new SheetFetchError("GOOGLE_SHEETS_SA_PRIVATE_KEY を鍵として読めません");
  }
  return `${input}.${b64url(signature)}`;
}

/** Google のエラー応答から短い文言を取り出す（token などは含まれない）。 */
async function googleMessage(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { error?: { message?: string } | string; error_description?: string };
    const m = typeof body.error === "string" ? (body.error_description ?? body.error) : body.error?.message;
    return (m ?? "").slice(0, 200);
  } catch {
    return "";
  }
}

const TIMEOUT_MS = 20_000;

/** ロボット用のアカウントの token を取る。 */
async function fetchAccessToken(creds: SheetsCredentials, fetchImpl: typeof fetch): Promise<string> {
  const tokenRes = await fetchImpl(TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: signServiceAccountJwt(creds),
    }).toString(),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!tokenRes.ok) {
    throw new SheetFetchError(`Google の認証に失敗しました（${tokenRes.status} ${await googleMessage(tokenRes)}）`, tokenRes.status);
  }
  const token = ((await tokenRes.json()) as { access_token?: string }).access_token;
  if (!token) throw new SheetFetchError("Google の認証の応答に access_token がありません");
  return token;
}

/** スプレッドシートを読めなかったときの文言（403・404 には考えられる理由を添える）。 */
async function readError(res: Response): Promise<SheetFetchError> {
  const hint =
    res.status === 403
      ? "（ロボット用のアカウントがスプレッドシートの閲覧者に入っていない可能性があります）"
      : res.status === 404
        ? "（スプレッドシート ID が違う可能性があります）"
        : "";
  return new SheetFetchError(`スプレッドシートを読めませんでした（${res.status} ${await googleMessage(res)}）${hint}`, res.status);
}

export function createGoogleSheetsFetcher(creds: SheetsCredentials, fetchImpl: typeof fetch = fetch): SheetFetcher {
  return async (spreadsheetId, ranges) => {
    if (!isSpreadsheetId(spreadsheetId)) throw new SheetFetchError("スプレッドシート ID の形が正しくありません");

    const token = await fetchAccessToken(creds, fetchImpl);

    const q = new URLSearchParams();
    for (const r of ranges) q.append("ranges", r);
    q.set("majorDimension", "ROWS");
    q.set("valueRenderOption", "UNFORMATTED_VALUE");
    q.set("dateTimeRenderOption", "SERIAL_NUMBER");
    const res = await fetchImpl(`${SHEETS_API}/${encodeURIComponent(spreadsheetId)}/values:batchGet?${q.toString()}`, {
      method: "GET",
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) throw await readError(res);
    const body = (await res.json()) as { valueRanges?: ValueRange[] };
    if (!Array.isArray(body.valueRanges)) throw new SheetFetchError("スプレッドシートの応答に valueRanges がありません");
    return body.valueRanges;
  };
}

// ─── 会社DB のタスク表：タブの一覧と結合（形の見分けとガントチャートの段階に使う） ──────────

/** タブの名前と、そのタブの結合（セルの中身は読まない）。 */
export type SheetTab = { title: string; merges: GridMerge[] };
export type SheetTabsFetcher = (spreadsheetId: string) => Promise<SheetTab[]>;

/** 会社DB のタスク表の読み口（lib/sheets/read-task-sheet.ts）。values＝batchGet、tabs＝タブの一覧と結合。 */
export type TaskSheetSource = { values: SheetFetcher; tabs: SheetTabsFetcher };

export function createGoogleSheetsTabsFetcher(creds: SheetsCredentials, fetchImpl: typeof fetch = fetch): SheetTabsFetcher {
  return async (spreadsheetId) => {
    if (!isSpreadsheetId(spreadsheetId)) throw new SheetFetchError("スプレッドシート ID の形が正しくありません");
    const token = await fetchAccessToken(creds, fetchImpl);
    const q = new URLSearchParams({ fields: "sheets(properties(title),merges)" });
    const res = await fetchImpl(`${SHEETS_API}/${encodeURIComponent(spreadsheetId)}?${q.toString()}`, {
      method: "GET",
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) throw await readError(res);
    const body = (await res.json()) as { sheets?: GridSheet[] };
    if (!Array.isArray(body.sheets)) throw new SheetFetchError("スプレッドシートの応答に sheets がありません");
    return body.sheets.map((s) => ({ title: s.properties?.title ?? "", merges: s.merges ?? [] }));
  };
}

export function createGoogleTaskSheetSource(creds: SheetsCredentials, fetchImpl: typeof fetch = fetch): TaskSheetSource {
  return { values: createGoogleSheetsFetcher(creds, fetchImpl), tabs: createGoogleSheetsTabsFetcher(creds, fetchImpl) };
}

// ─── 組織図（lib/org/）：1 タブをセルの書式・メモ・結合ごと読む ──────────

/**
 * 組織図の読み込み。タブの一覧 → 選んだタブのセル（値・メモ・塗り）と結合を読む。
 * pickTab は lib/org/chart.ts の pickOrgTab（gid の指定・表示中の先頭）。
 */
export type GridFetcher = (
  spreadsheetId: string,
  pickTab: (tabs: GridSheetProperties[]) => { sheetId: number; title: string },
) => Promise<{ title: string; sheetId: number; sheet: GridSheet }>;

/** 組織図で読む範囲（列 CZ = 104 列・80 行）。 */
export const ORG_GRID_RANGE = "A1:CZ80";
const ORG_GRID_FIELDS =
  "sheets(properties(sheetId,title,index,hidden),merges,data(startRow,startColumn,rowData(values(formattedValue,note,effectiveFormat.backgroundColor))))";

/** タブの名前を範囲の書き方にする（' は '' に）。 */
export function quoteSheetTitle(title: string): string {
  return `'${title.replace(/'/g, "''")}'`;
}

export function createGoogleSheetsGridFetcher(creds: SheetsCredentials, fetchImpl: typeof fetch = fetch): GridFetcher {
  return async (spreadsheetId, pickTab) => {
    if (!isSpreadsheetId(spreadsheetId)) throw new SheetFetchError("スプレッドシート ID の形が正しくありません");
    const token = await fetchAccessToken(creds, fetchImpl);
    const get = async (q: URLSearchParams) => {
      const res = await fetchImpl(`${SHEETS_API}/${encodeURIComponent(spreadsheetId)}?${q.toString()}`, {
        method: "GET",
        headers: { authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!res.ok) throw await readError(res);
      const body = (await res.json()) as { sheets?: GridSheet[] };
      if (!Array.isArray(body.sheets)) throw new SheetFetchError("スプレッドシートの応答に sheets がありません");
      return body.sheets;
    };

    const tabs = await get(new URLSearchParams({ fields: "sheets.properties(sheetId,title,index,hidden)" }));
    const tab = pickTab(tabs.map((t) => t.properties ?? {}));
    const q = new URLSearchParams({ includeGridData: "true", fields: ORG_GRID_FIELDS });
    q.append("ranges", `${quoteSheetTitle(tab.title)}!${ORG_GRID_RANGE}`);
    const sheets = await get(q);
    const sheet = sheets.find((x) => (x.properties?.sheetId ?? 0) === tab.sheetId) ?? sheets[0];
    if (!sheet) throw new SheetFetchError("スプレッドシートの応答にタブがありません");
    return { title: tab.title, sheetId: tab.sheetId, sheet };
  };
}
