/**
 * 認証の下回り：パスワード（scrypt）と DB セッション（cookie `igsh_session`）。
 * 共通 admin パスワードは持たない。各メンバーの password_hash だけで認証する。
 * 「誰が何をしてよいか」は lib/authz.ts、「今だれか」は lib/session.ts。
 */
import crypto from "node:crypto";
import { and, eq, gt } from "drizzle-orm";
import { db, schema } from "@/db/client";
import { todayIso } from "@/lib/dates";
import { loginableMembers } from "@/lib/members/scope";

export const SESSION_COOKIE = "igsh_session";
export const SESSION_MAX_AGE_SEC = 60 * 60 * 24 * 30; // 30 日

export const PASSWORD_MIN_LENGTH = 8;

export function hashPassword(plain: string): string {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(plain, salt, 64);
  return `scrypt$${salt.toString("base64url")}$${hash.toString("base64url")}`;
}

export function verifyPassword(plain: unknown, stored: string | null | undefined): boolean {
  if (typeof plain !== "string" || plain.length === 0 || !stored) return false;
  const parts = stored.split("$");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  let salt: Buffer;
  let expected: Buffer;
  try {
    salt = Buffer.from(parts[1], "base64url");
    expected = Buffer.from(parts[2], "base64url");
  } catch {
    return false;
  }
  if (expected.length === 0) return false;
  let got: Buffer;
  try {
    got = crypto.scryptSync(plain, salt, expected.length);
  } catch {
    return false;
  }
  return got.length === expected.length && crypto.timingSafeEqual(got, expected);
}

/** パスワードの形式チェック。問題があれば日本語の理由、OK なら null。 */
export function validateNewPassword(plain: unknown): string | null {
  if (typeof plain !== "string") return "パスワードを入力してください";
  if (plain.length < PASSWORD_MIN_LENGTH) return `パスワードは ${PASSWORD_MIN_LENGTH} 文字以上にしてください`;
  if (plain.length > 200) return "パスワードが長すぎます";
  return null;
}

/** メンバー id とパスワードを照合する。アーカイブ済みメンバーと、期限を過ぎた外部の人は通さない。 */
export async function authenticateMember(memberId: number, plain: unknown): Promise<boolean> {
  if (!Number.isInteger(memberId) || memberId <= 0) return false;
  const [m] = await db
    .select({ passwordHash: schema.members.passwordHash })
    .from(schema.members)
    .where(and(eq(schema.members.id, memberId), loginableMembers(todayIso())))
    .limit(1);
  if (!m) {
    // タイミング差で存在有無が分からないよう、ダミー照合を 1 回走らせる
    verifyPassword(plain, "scrypt$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA");
    return false;
  }
  return verifyPassword(plain, m.passwordHash);
}

export async function setMemberPassword(memberId: number, newPlain: string): Promise<void> {
  await db
    .update(schema.members)
    .set({ passwordHash: hashPassword(newPlain) })
    .where(eq(schema.members.id, memberId));
  // パスワードを変えたら既存のセッションは全部切る
  await db.delete(schema.sessions).where(eq(schema.sessions.memberId, memberId));
}

export async function createSession(memberId: number): Promise<string> {
  const id = crypto.randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + SESSION_MAX_AGE_SEC * 1000);
  await db.insert(schema.sessions).values({ id, memberId, expiresAt });
  return id;
}

export async function deleteSession(id: string): Promise<void> {
  if (!id) return;
  await db.delete(schema.sessions).where(eq(schema.sessions.id, id));
}

/**
 * 有効なセッションならメンバー id を返し、last_seen_at を更新する。
 * 期限切れ・アーカイブ済みメンバー・期限を過ぎた外部の人は null。
 */
export async function resolveSession(id: string | null | undefined): Promise<number | null> {
  if (!id || id.length > 100) return null;
  const [row] = await db
    .select({ memberId: schema.sessions.memberId })
    .from(schema.sessions)
    .innerJoin(schema.members, eq(schema.members.id, schema.sessions.memberId))
    .where(
      and(
        eq(schema.sessions.id, id),
        gt(schema.sessions.expiresAt, new Date()),
        loginableMembers(todayIso()),
      ),
    )
    .limit(1);
  if (!row) return null;
  try {
    await db
      .update(schema.sessions)
      .set({ lastSeenAt: new Date() })
      .where(eq(schema.sessions.id, id));
  } catch {
    // last_seen はベストエフォート
  }
  return row.memberId;
}

export function readCookie(req: Request, name: string): string | null {
  const raw = req.headers.get("cookie") ?? "";
  for (const part of raw.split(/;\s*/)) {
    const eqAt = part.indexOf("=");
    if (eqAt > 0 && part.slice(0, eqAt) === name) {
      try {
        return decodeURIComponent(part.slice(eqAt + 1));
      } catch {
        return null;
      }
    }
  }
  return null;
}

/** cookie の Path は basePath に合わせる（同じドメインの他アプリに送らない）。 */
export function cookiePath(): string {
  return process.env.NEXT_PUBLIC_BASE_PATH || "/";
}

export function sessionCookieOptions(maxAgeSec: number = SESSION_MAX_AGE_SEC) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    path: cookiePath(),
    maxAge: maxAgeSec,
  };
}
