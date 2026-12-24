/**
 * 段階 2 の Route Handler の共通処理（サーバ専用）。
 * - 入口で requireActor（未ログイン 401）→ 各ハンドラで assertCan（拒否 403）
 * - 入力は JSON。lib/validate の ValidationError → 400、DB の制約違反 → 409/400
 */
import "server-only";
import { NextResponse } from "next/server";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { db, schema } from "@/db/client";
import * as v from "@/lib/validate";

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export async function readJson(req: Request): Promise<Record<string, unknown>> {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    throw new v.ValidationError("送られた内容を読めませんでした");
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw new v.ValidationError("送られた内容の形が正しくありません");
  }
  return body as Record<string, unknown>;
}

/** 知らない項目が 1 つでもあれば拒否（fail-closed）。 */
export function assertKnownKeys(src: Record<string, unknown>, allowed: ReadonlySet<string>) {
  for (const k of Object.keys(src)) {
    if (!allowed.has(k)) throw new v.ValidationError(`知らない項目があります（${k}）`);
  }
}

/** ハンドラを包む。forbidden() / unauthorized() / notFound() は Next にそのまま渡す。 */
export async function handle(fn: () => Promise<unknown>): Promise<NextResponse> {
  try {
    const data = await fn();
    return NextResponse.json(data ?? { ok: true });
  } catch (err) {
    if (err instanceof v.ValidationError) return NextResponse.json({ error: err.message }, { status: 400 });
    if (err instanceof HttpError) return NextResponse.json({ error: err.message }, { status: err.status });
    const code = (err as { code?: string }).code ?? (err as { cause?: { code?: string } }).cause?.code;
    if (code === "23503") return NextResponse.json({ error: "ほかのデータから使われているため変更できません" }, { status: 409 });
    if (code === "23514") return NextResponse.json({ error: "値の範囲が正しくありません" }, { status: 400 });
    if (code === "23505") return NextResponse.json({ error: "同じ値がすでにあります" }, { status: 409 });
    throw err;
  }
}

export function routeId(raw: string, label: string): number {
  return v.id({ id: raw }, "id", label);
}

/** JSON の id 配列（重複は落とす）。 */
export function idArray(src: Record<string, unknown>, name: string, label: string, opts: { max?: number } = {}): number[] {
  const raw = Object.hasOwn(src, name) ? src[name] : undefined;
  if (!Array.isArray(raw)) throw new v.ValidationError(`${label}の値が正しくありません`);
  if (raw.length > (opts.max ?? 500)) throw new v.ValidationError(`${label}が多すぎます`);
  const out = raw.map((x) => {
    if (typeof x !== "number" || !Number.isSafeInteger(x) || x <= 0) throw new v.ValidationError(`${label}の値が正しくありません`);
    return x;
  });
  return [...new Set(out)];
}

/** 任意の日付（null / "" は null）。 */
export function optionalDate(src: Record<string, unknown>, name: string, label: string): string | null {
  const raw = Object.hasOwn(src, name) ? src[name] : undefined;
  if (raw === null || raw === undefined || raw === "") return null;
  return v.isoDate(src, name, label);
}

/** 任意の URL（http / https のみ）。 */
export function optionalUrl(src: Record<string, unknown>, name: string, label: string): string | null {
  const s = v.optionalText(src, name, label, { max: 2000 });
  if (s === null) return null;
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    throw new v.ValidationError(`${label}は http(s):// から始まる URL で入力してください`);
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") {
    throw new v.ValidationError(`${label}は http(s):// から始まる URL で入力してください`);
  }
  return s;
}

/**
 * 有効（アーカイブしていない）メンバーか。
 * 外部の人（members.is_external）は、opts.externalShokuseiId を渡したとき（職制DB のプロジェクトのメンバー・自職制のタスクの担当）だけ、
 * その職制が見てよい職制DB（external_access）に入っている人を通す。渡さないところ（主・提案・受けたオーダーの担当など）では外部の人を通さない。
 */
export async function assertActiveMembers(ids: readonly number[], opts: { externalShokuseiId?: number } = {}) {
  if (ids.length === 0) return;
  const rows = await db
    .select({ id: schema.members.id, isExternal: schema.members.isExternal })
    .from(schema.members)
    .where(and(inArray(schema.members.id, [...ids]), isNull(schema.members.archivedAt)));
  if (rows.length !== new Set(ids).size) throw new v.ValidationError("メンバーが見つかりません");
  const externals = rows.filter((r) => r.isExternal).map((r) => r.id);
  if (externals.length === 0) return;
  if (opts.externalShokuseiId === undefined) throw new v.ValidationError("外部の人はここでは選べません");
  const allowed = await db
    .select({ memberId: schema.externalAccess.memberId })
    .from(schema.externalAccess)
    .where(and(inArray(schema.externalAccess.memberId, externals), eq(schema.externalAccess.shokuseiId, opts.externalShokuseiId)));
  if (new Set(allowed.map((a) => a.memberId)).size !== externals.length) {
    throw new v.ValidationError("外部の人は、見てよい職制DB にこの職制が入っている人だけ選べます（管理 → メンバー）");
  }
}

/** BlockNote のドキュメント（ブロックの配列）。大きさの上限つき。 */
export function blockNoteBody(src: Record<string, unknown>, name = "body"): unknown[] {
  const raw = Object.hasOwn(src, name) ? src[name] : undefined;
  if (!Array.isArray(raw)) throw new v.ValidationError("本文の形が正しくありません");
  for (const b of raw) {
    if (typeof b !== "object" || b === null || typeof (b as { type?: unknown }).type !== "string") {
      throw new v.ValidationError("本文の形が正しくありません");
    }
  }
  if (JSON.stringify(raw).length > 2_000_000) throw new v.ValidationError("本文が大きすぎます");
  return raw;
}
