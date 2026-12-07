/**
 * DB に置く秘密（Google の refresh token）を AES-256-GCM で暗号化する。
 * 鍵は env `TOKEN_ENC_KEY`（32 バイトを base64 で）。無い・長さ違いは例外（暗号化せずに保存しない）。
 * 形式: v1.<iv>.<tag>.<本文>（すべて base64url）
 */
import "server-only";
import crypto from "node:crypto";

function key(): Buffer {
  const raw = process.env.TOKEN_ENC_KEY;
  if (!raw) throw new Error("TOKEN_ENC_KEY が未設定です（32 バイトを base64 で）");
  const k = Buffer.from(raw, "base64");
  if (k.length !== 32) throw new Error("TOKEN_ENC_KEY は 32 バイト（base64）にしてください");
  return k;
}

export function sealSecret(plain: string): string {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", key(), iv);
  const body = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return ["v1", iv.toString("base64url"), c.getAuthTag().toString("base64url"), body.toString("base64url")].join(".");
}

/** 復号できなければ null（鍵を変えた・壊れている）。 */
export function openSecret(sealed: string | null | undefined): string | null {
  if (!sealed) return null;
  const parts = sealed.split(".");
  if (parts.length !== 4 || parts[0] !== "v1") return null;
  try {
    const d = crypto.createDecipheriv("aes-256-gcm", key(), Buffer.from(parts[1], "base64url"));
    d.setAuthTag(Buffer.from(parts[2], "base64url"));
    return Buffer.concat([d.update(Buffer.from(parts[3], "base64url")), d.final()]).toString("utf8");
  } catch {
    return null;
  }
}
