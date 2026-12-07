"use server";
/**
 * カレンダー連携の操作（自分の分だけ）。
 * - iCal フィードの URL を発行・作り直す（作り直すと古い URL は使えなくなる）
 * - Google カレンダーの接続を外す（保存している refresh token を消す。Google 側の許可は Google アカウントの設定から外せる）
 */
import crypto from "node:crypto";
import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db/client";
import { requireActor } from "@/lib/session";

export type CalendarSyncResult = { ok: true } | { ok: false; error: string };

export async function issueCalendarFeedToken(): Promise<CalendarSyncResult> {
  const actor = await requireActor();
  const token = crypto.randomBytes(32).toString("base64url");
  await db.update(schema.members).set({ calendarFeedToken: token }).where(eq(schema.members.id, actor.id));
  revalidatePath("/calendar");
  return { ok: true };
}

export async function disconnectGoogleCalendar(): Promise<CalendarSyncResult> {
  const actor = await requireActor();
  await db.update(schema.members).set({ googleRefreshToken: null }).where(eq(schema.members.id, actor.id));
  revalidatePath("/calendar");
  return { ok: true };
}
