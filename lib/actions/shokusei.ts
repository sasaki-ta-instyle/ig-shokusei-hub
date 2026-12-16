"use server";
/**
 * サイドバーの「職制 DB」から職制を追加・名前変更・アーカイブする（管理者だけ。権限は master.edit）。
 * - 追加：全ての期に社内外注の単価（仮 5,000 円/時）を入れる。他の職制に頼むときの合意金額の初期値に使う
 * - アーカイブ（archived_at）にする（行を消すのは 管理 → 職制 の「削除」。lib/archive-delete.ts）。プロジェクト・ログ・PL が職制を参照しているので行は消さない。
 *   戻すときは 管理 → 職制 で「アーカイブ」を外す
 * 単価・並び順・コードの変更は /admin の職制タブで行う。
 */
import { revalidatePath } from "next/cache";
import { and, eq, isNull, sql } from "drizzle-orm";
import { db, schema } from "@/db/client";
import { assertCan } from "@/lib/authz";
import { requireActor } from "@/lib/session";
import * as v from "@/lib/validate";
import { applyGlobalOrder } from "@/app/admin/_lib/sorting";

export type ShokuseiActionResult = { ok: true; code: string } | { ok: false; error: string };

/** 追加した職制に入れる仮の社内外注の単価（db/seed.ts の SEED_HOURLY_RATE と同じ値）。 */
const DEFAULT_HOURLY_RATE = 5000;
const CODE_RE = /^[a-z][a-z0-9]{0,15}$/;

async function run(fn: () => Promise<string>): Promise<ShokuseiActionResult> {
  const actor = await requireActor();
  assertCan(actor, "master.edit", null);
  try {
    const code = await fn();
    await applyGlobalOrder("shokusei"); // 管理画面で覚えた並び（名前順など）に合わせる
    revalidatePath("/", "layout");
    return { ok: true, code };
  } catch (err) {
    if (err instanceof v.ValidationError) return { ok: false, error: err.message };
    const pg = (err as { code?: string; cause?: { code?: string } }).code ?? (err as { cause?: { code?: string } }).cause?.code;
    if (pg === "23505") return { ok: false, error: "同じコードの職制がすでにあります（アーカイブ済みを含む）" };
    throw err;
  }
}

function cleanName(raw: unknown): string {
  if (typeof raw !== "string") throw new v.ValidationError("名前を入力してください");
  const name = raw.trim();
  if (!name) throw new v.ValidationError("名前を入力してください");
  if (name.length > 40) throw new v.ValidationError("名前は 40 文字以内で入力してください");
  return name;
}

function cleanId(raw: unknown): number {
  if (typeof raw !== "number" || !Number.isInteger(raw) || raw <= 0) throw new v.ValidationError("職制が正しくありません");
  return raw;
}

export async function addShokusei(input: { name: unknown; code: unknown }): Promise<ShokuseiActionResult> {
  return run(async () => {
    const name = cleanName(input.name);
    if (typeof input.code !== "string") throw new v.ValidationError("コードを入力してください");
    const code = input.code.trim().toLowerCase();
    if (!CODE_RE.test(code)) throw new v.ValidationError("コードは英小文字で始まる英小文字・数字 16 文字以内です（例: pr）");

    await db.transaction(async (tx) => {
      const [{ maxOrder }] = await tx
        .select({ maxOrder: sql<number>`coalesce(max(${schema.shokusei.sortOrder}), 0)` })
        .from(schema.shokusei);
      const [row] = await tx
        .insert(schema.shokusei)
        .values({ code, name, sortOrder: Number(maxOrder) + 10 })
        .returning({ id: schema.shokusei.id });
      const periods = await tx.select({ id: schema.periods.id }).from(schema.periods);
      if (periods.length > 0) {
        await tx
          .insert(schema.shokuseiRates)
          .values(periods.map((p) => ({ shokuseiId: row.id, periodId: p.id, hourlyRate: DEFAULT_HOURLY_RATE })))
          .onConflictDoNothing();
      }
    });
    return code;
  });
}

export async function renameShokusei(input: { id: unknown; name: unknown }): Promise<ShokuseiActionResult> {
  return run(async () => {
    const id = cleanId(input.id);
    const name = cleanName(input.name);
    const [row] = await db
      .update(schema.shokusei)
      .set({ name })
      .where(and(eq(schema.shokusei.id, id), isNull(schema.shokusei.archivedAt)))
      .returning({ code: schema.shokusei.code });
    if (!row) throw new v.ValidationError("職制が見つかりません");
    return row.code;
  });
}

export async function archiveShokusei(input: { id: unknown }): Promise<ShokuseiActionResult> {
  return run(async () => {
    const id = cleanId(input.id);
    const [row] = await db
      .update(schema.shokusei)
      .set({ archivedAt: new Date() })
      .where(and(eq(schema.shokusei.id, id), isNull(schema.shokusei.archivedAt)))
      .returning({ code: schema.shokusei.code });
    if (!row) throw new v.ValidationError("職制が見つかりません");
    return row.code;
  });
}
