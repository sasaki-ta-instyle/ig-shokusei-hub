/**
 * 人のページの URL（/<handle>）。handle = メールの @ より前を小文字にしたもの（sasaki-ta@instyle.group → sasaki-ta）。
 * app/ 直下のルート名と同じ handle は使えない（そのページが優先されて人のページが開けなくなるため）。
 * 管理 → メンバーの保存で、予約語と他のメンバーとの重複を止める（app/admin/actions.ts）。
 */

const HANDLE = /^[a-z0-9][a-z0-9._-]{0,63}$/;

/** メールから handle。メールが無い・形が合わなければ null（その人のページは無い）。 */
export function handleOf(email: string | null | undefined): string | null {
  if (!email) return null;
  const at = email.indexOf("@");
  if (at <= 0) return null;
  const local = email.slice(0, at).toLowerCase();
  return HANDLE.test(local) ? local : null;
}

/** URL の handle として正しい形か（ルートの引数を DB に渡す前に確かめる）。 */
export function isHandleShape(v: unknown): v is string {
  return typeof v === "string" && HANDLE.test(v);
}

/**
 * app/ 直下のルート（とフレームワークが使うパス）。app/ にフォルダを足したらここにも足す
 * （tests/talent.test.ts が app/ を読んで漏れを確かめる）。
 */
export const RESERVED_HANDLES: ReadonlySet<string> = new Set([
  "360",
  "admin",
  "api",
  "calendar",
  "company",
  "db",
  "gantt",
  "goals",
  "ledger",
  "log",
  "login",
  "onoff",
  "org",
  "onoff-form",
  "p",
  "pl",
  "people",
  "_next",
  "favicon.ico",
  "robots.txt",
  "sitemap.xml",
  "manifest.json",
  "forbidden",
  "unauthorized",
  "not-found",
]);

export function isReservedHandle(handle: string): boolean {
  return RESERVED_HANDLES.has(handle.toLowerCase());
}
