/**
 * Google の ID トークン（JWT）の中身を確かめる純関数。lib/google.ts が使う。テストは tests/google.test.ts。
 * トークンは Google のトークン窓口から TLS で直接受け取ったものだけを渡す前提（署名の検証は省く。
 * Google の OpenID Connect の説明で認められている扱い）。中身の項目はすべてここで確かめる。
 */

export type GoogleIdentity = { sub: string; email: string; name: string | null };

export class GoogleLoginError extends Error {
  constructor(
    /** 画面に出す理由のコード（app/login が文言に変える）。 */
    public readonly code: "domain" | "unverified" | "invalid",
    message: string,
  ) {
    super(message);
    this.name = "GoogleLoginError";
  }
}

const ISSUERS = new Set(["https://accounts.google.com", "accounts.google.com"]);

export function decodeJwtPayload(jwt: string): Record<string, unknown> {
  const parts = jwt.split(".");
  if (parts.length !== 3) throw new GoogleLoginError("invalid", "ID トークンの形が正しくありません");
  try {
    const obj: unknown = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
    if (typeof obj !== "object" || obj === null || Array.isArray(obj)) throw new Error("not object");
    return obj as Record<string, unknown>;
  } catch {
    throw new GoogleLoginError("invalid", "ID トークンを読めません");
  }
}

type ClaimsExpected = { clientId: string; nonce: string; allowedDomain: string; nowSec: number };

/**
 * ID トークンの項目を確かめて、本人の sub・メールを返す。
 * - 発行元が Google、宛先が自分のクライアント、期限内、nonce が一致
 * - メールが確認済み
 * - Workspace のドメイン（hd）とメールのドメインが allowedDomain と一致（個人の Gmail は通さない）
 */
export function verifyGoogleClaims(claims: Record<string, unknown>, expected: ClaimsExpected): GoogleIdentity {
  const { identity, inAllowedDomain } = inspectGoogleClaims(claims, expected);
  const domain = expected.allowedDomain.trim().toLowerCase();
  if (!inAllowedDomain) throw new GoogleLoginError("domain", `@${domain} の Google アカウントだけがログインできます`);
  return identity;
}

/**
 * verifyGoogleClaims と同じ確かめ方で、ドメインだけは断らずに結果を返す（ログインで外部の人を通すかを決めるため。lib/external.ts の decideGoogleLogin）。
 * ドメイン以外（発行元・宛先・期限・nonce・確認済みメール・許可するドメインの設定）は同じく GoogleLoginError を投げる。
 */
export function inspectGoogleClaims(
  claims: Record<string, unknown>,
  expected: ClaimsExpected,
): { identity: GoogleIdentity; inAllowedDomain: boolean } {
  const str = (k: string) => (typeof claims[k] === "string" ? (claims[k] as string) : null);
  if (!ISSUERS.has(str("iss") ?? "")) throw new GoogleLoginError("invalid", "発行元が Google ではありません");
  const aud = claims.aud;
  const audOk = typeof aud === "string" ? aud === expected.clientId : Array.isArray(aud) && aud.includes(expected.clientId);
  if (!audOk) throw new GoogleLoginError("invalid", "宛先のクライアントが違います");
  const exp = claims.exp;
  if (typeof exp !== "number" || exp + 60 < expected.nowSec) throw new GoogleLoginError("invalid", "ID トークンの期限が切れています");
  if (!expected.nonce || str("nonce") !== expected.nonce) throw new GoogleLoginError("invalid", "nonce が一致しません");
  const sub = str("sub");
  const email = str("email")?.trim().toLowerCase() ?? null;
  if (!sub || !email) throw new GoogleLoginError("invalid", "ID トークンにメールがありません");
  if (claims.email_verified !== true && claims.email_verified !== "true") {
    throw new GoogleLoginError("unverified", "メールが確認されていない Google アカウントです");
  }
  const domain = expected.allowedDomain.trim().toLowerCase();
  if (!domain) throw new GoogleLoginError("invalid", "許可するドメインが設定されていません");
  const inAllowedDomain = (str("hd") ?? "").toLowerCase() === domain && email.endsWith(`@${domain}`);
  return { identity: { sub, email, name: str("name") }, inAllowedDomain };
}
