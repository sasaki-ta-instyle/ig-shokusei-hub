"use server";
/**
 * 貸与物（hr_assets）。入口で requireOnoff（onoff.use）→ 入力検証 → 保存と変更履歴（同じトランザクション）。
 * 備考・その他の項目は元スプシのまま移している（PIN などが入っていることがある）。パスワード用の欄は足さない。
 */
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db/client";
import type { HrAsset } from "@/db/schema";
import * as v from "@/lib/validate";
import { ASSET_CATEGORIES, ASSET_STATUSES, assetLabel, importAssets, linesToAttrs } from "@/lib/onoff/assets";
import { readCsv } from "@/lib/onoff/csv";
import { loadLedger } from "@/lib/onoff/queries";
import { makeStore, writeAudit, type Q } from "@/lib/onoff/store";
import { onoffAction, requireOnoff, revalidateOnoff, toActionError, type ActionResult } from "../_lib/guard";
import { csvFile } from "../_lib/input";

const T = schema.hrAssets;
const NOTE_MAX = 4000;

async function holderName(q: Q, a: Pick<HrAsset, "personId" | "holder">): Promise<string> {
  if (!a.personId) return a.holder ?? "";
  const [p] = await q.select({ name: schema.hrPeople.name }).from(schema.hrPeople).where(eq(schema.hrPeople.id, a.personId));
  return p?.name ?? "";
}

/** currentStatus：今の状態（CSV で入った一覧に無い状態も、そのままなら保存できるように）。 */
async function assetData(q: Q, fd: FormData, currentStatus?: string) {
  const category = v.oneOf(fd, "category", "種別", ASSET_CATEGORIES);
  const statuses: readonly string[] = currentStatus ? [...ASSET_STATUSES, currentStatus] : ASSET_STATUSES;
  const status = fd.get("status") ? v.oneOf(fd, "status", "状態", statuses) : "保管";
  const personId = v.optionalInt(fd, "personId", "利用者（社員）", { min: 1, max: 2_147_483_647 });
  if (personId) {
    const [p] = await q.select({ id: schema.hrPeople.id }).from(schema.hrPeople).where(eq(schema.hrPeople.id, personId));
    if (!p) throw new v.ValidationError("利用者（社員）が見つかりません");
  }
  const data = {
    category,
    status,
    assetNo: v.optionalText(fd, "assetNo", "管理番号", { max: 100 }),
    name: v.optionalText(fd, "name", "デバイス名", { max: 200 }),
    spec: v.optionalText(fd, "spec", "仕様", { max: 200 }),
    personId,
    holder: personId ? null : v.optionalText(fd, "holder", "利用者（社員以外）", { max: 200 }),
    place: v.optionalText(fd, "place", "利用部門・設置場所", { max: 200 }),
    phone: v.optionalText(fd, "phone", "電話番号", { max: 50 }),
    attrs: linesToAttrs(v.optionalText(fd, "attrs", "その他の項目", { max: NOTE_MAX }) ?? ""),
    note: v.optionalText(fd, "note", "備考", { max: NOTE_MAX }),
  };
  if (!data.assetNo && !data.name) throw new v.ValidationError("管理番号かデバイス名を入れてください");
  return data;
}

export async function createAsset(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  const actor = await requireOnoff();
  let id: number;
  try {
    id = await db.transaction(async (tx) => {
      const data = await assetData(tx, fd);
      const [a] = await tx.insert(T).values(data).returning();
      const who = await holderName(tx, a);
      await writeAudit(tx, actor, {
        entity: "asset",
        entityId: a.id,
        personId: a.personId,
        action: "追加",
        summary: `貸与物を追加：${a.category} ${assetLabel(a)}${who ? `（${who}）` : ""}`,
      });
      return a.id;
    });
  } catch (err) {
    return toActionError(err);
  }
  revalidateOnoff();
  redirect(`/onoff/assets/${id}`);
}

export async function updateAsset(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return onoffAction(async (actor) => {
    const id = v.id(fd, "id", "貸与物");
    await db.transaction(async (tx) => {
      const [before] = await tx.select().from(T).where(eq(T.id, id)).for("update");
      if (!before) throw new v.ValidationError("貸与物が見つかりません");
      const data = await assetData(tx, fd, before.status);
      const [a] = await tx.update(T).set(data).where(eq(T.id, id)).returning();
      const [whoBefore, whoAfter] = [await holderName(tx, before), await holderName(tx, a)];
      const changes = [
        before.status !== a.status ? `状態：${before.status} → ${a.status}` : "",
        whoBefore !== whoAfter ? `利用者：${whoBefore || "なし"} → ${whoAfter || "なし"}` : "",
      ].filter(Boolean);
      await writeAudit(tx, actor, {
        entity: "asset",
        entityId: id,
        personId: a.personId ?? before.personId,
        action: "変更",
        summary: `${assetLabel(a)}：${changes.join("、") || "内容を変更"}`,
      });
      // 利用者が替わったら、前の人の履歴にも残す
      if (before.personId && before.personId !== a.personId) {
        await writeAudit(tx, actor, {
          entity: "asset",
          entityId: id,
          personId: before.personId,
          action: "返却",
          summary: `${assetLabel(a)} を返却（${whoAfter ? `${whoAfter} へ` : "保管へ"}）`,
        });
      }
    });
    return "保存しました";
  });
}

/** 返してもらった：利用者を外して「保管」にする（社員のページ・貸与物のページから）。 */
export async function returnAsset(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return onoffAction(async (actor) => {
    const id = v.id(fd, "id", "貸与物");
    await db.transaction(async (tx) => {
      const [before] = await tx.select().from(T).where(eq(T.id, id)).for("update");
      if (!before) throw new v.ValidationError("貸与物が見つかりません");
      const who = await holderName(tx, before);
      await tx.update(T).set({ status: "保管", personId: null, holder: null }).where(eq(T.id, id));
      await writeAudit(tx, actor, {
        entity: "asset",
        entityId: id,
        personId: before.personId,
        action: "返却",
        summary: `${assetLabel(before)}（${before.category}）を返却：${who || "利用者なし"} → 保管`,
      });
    });
    return "返却にしました";
  });
}

export async function importAssetsCsv(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return onoffAction(async (actor) => {
    const rows = readCsv(await csvFile(fd));
    const dryRun = v.bool(fd, "dryRun");
    const category = fd.get("category") ? v.oneOf(fd, "category", "種別", ASSET_CATEGORIES) : undefined;
    const r = await db.transaction(async (tx) => {
      const { people } = await loadLedger(tx);
      const assets = await tx.select().from(T).orderBy(T.id);
      const r = await importAssets(rows, { people, assets }, { dryRun, category }, makeStore(tx, actor));
      if (!dryRun) await writeAudit(tx, actor, { entity: "asset", action: "CSV 取り込み", summary: `貸与物 CSV を取り込み（追加 ${r.created} / 更新 ${r.updated}）` });
      return r;
    });
    return [
      `${dryRun ? "【確認のみ・まだ保存していません】" : "取り込みました。"} 追加 ${r.created} 件 / 更新 ${r.updated} 件 / 変更なし ${r.unchanged} 件${r.skipped.length ? ` / 読み飛ばし ${r.skipped.length} 行` : ""}`,
      ...r.samples,
      ...r.skipped.slice(0, 8),
      ...(dryRun && r.created + r.updated > 0 ? ["問題なければ「確認だけ」を外してもう一度取り込んでください。"] : []),
    ].join("\n");
  });
}
