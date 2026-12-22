"use server";
/**
 * サービス・アカウント・契約・棚卸し・標準セット。入口で requireOnoff（onoff.use）→ 入力検証 → 保存と変更履歴（同じトランザクション）。
 * 文言は ig-onoff と同じ。
 */
import { redirect } from "next/navigation";
import { and, eq, inArray, ne } from "drizzle-orm";
import { db, schema } from "@/db/client";
import type { HrAccountStatus, HrService } from "@/db/schema";
import * as v from "@/lib/validate";
import { importAccountMatrix } from "@/lib/onoff/account-matrix-csv";
import { ACCOUNT_STATUS, ACCOUNT_STATUSES, nextRenewal, parseFieldDefs, readAttrs, serviceFields } from "@/lib/onoff/accounts";
import { importAccounts } from "@/lib/onoff/accounts-csv";
import { BILLINGS, diffContracts, parseContractCsv, type ContractInput } from "@/lib/onoff/contracts";
import { readCsv } from "@/lib/onoff/csv";
import { isoDate, todayJst } from "@/lib/onoff/dates";
import { COMPANIES, EMPLOYMENTS } from "@/lib/onoff/options";
import { infraTakeoverError } from "@/lib/onoff/infra-accounts";
import { loadInfraNameOptions } from "@/lib/onoff/infra-load";
import { loadLedger } from "@/lib/onoff/queries";
import { readAdminCsv, reconcile, type ReconcileOutcome } from "@/lib/onoff/reconcile";
import { ensureServiceTemplates, makeStore, writeAudit, type OnoffActor, type Q } from "@/lib/onoff/store";
import { CsvFormatError } from "@/lib/onoff/types";
import { onoffAction, requireOnoff, revalidateOnoff, toActionError, type ActionResult } from "../_lib/guard";
import { csvFile, optDate, optNonNegInt, textList } from "../_lib/input";

const S = schema.hrServices;
const A = schema.hrAccounts;
const NOTE_MAX = 2000;
const DRY = "【確認のみ・まだ保存していません】";
const DONE = "取り込みました。";
const AGAIN = "問題なければ「確認だけ」を外してもう一度取り込んでください。";

// ── サービス ─────────────────────────────────────────────

function serviceData(fd: FormData) {
  const billing = v.optionalText(fd, "billing", "支払い", { max: 10 });
  if (billing !== null && !(BILLINGS as readonly string[]).includes(billing)) throw new v.ValidationError("支払いの値が正しくありません");
  const adminUrl = v.optionalText(fd, "adminUrl", "管理画面の URL", { max: 500 });
  if (adminUrl !== null && !/^https?:\/\//i.test(adminUrl)) throw new v.ValidationError("管理画面の URL は https:// から入れてください");
  return {
    name: v.text(fd, "name", "サービス名", { max: 100 }),
    teamId: v.id(fd, "teamId", "担当区分"),
    adminUrl,
    seatLimit: optNonNegInt(fd, "seatLimit", "契約アカウント総数"),
    fields: parseFieldDefs(v.optionalText(fd, "fields", "このサービスだけの項目", { max: 20_000 }) ?? "[]"),
    employments: textList(fd, "employments", "雇用区分", EMPLOYMENTS),
    companies: textList(fd, "companies", "会社", COMPANIES),
    autoTasks: v.bool(fd, "autoTasks"),
    defaultOnJoin: v.bool(fd, "defaultOnJoin"),
    renewalDate: optDate(fd, "renewalDate", "次の更新日"),
    billing,
    unitPrice: optNonNegInt(fd, "unitPrice", "1アカウントあたりの月額"),
    fixedPrice: optNonNegInt(fd, "fixedPrice", "人数によらない月額"),
    note: v.optionalText(fd, "note", "メモ", { max: NOTE_MAX }),
  };
}

/**
 * 職制ハブのインフラの名前・入社のときに選ぶ職制を保存する（今の付け方を消して入れ直す）。変更履歴に足す文言を返す（変わらなければ空）。
 * 名前は今ある名前・よく使うツール・このサービスに付いている名前だけ。ほかのサービスに付いている名前は取らない。
 * 職制はアーカイブしていない職制か、このサービスにもう付いている職制だけ。
 */
async function saveServiceLinks(q: Q, serviceId: number, fd: FormData): Promise<string> {
  const SI = schema.hrServiceInfra;
  const SS = schema.hrServiceShokusei;
  const K = schema.shokusei;
  if (fd.get("linksShown") !== "1") throw new v.ValidationError("画面を開き直してからもう一度保存してください");
  const names = textList(fd, "infraNames", "職制ハブのインフラ");
  const shokuseiIds = v.idList(fd, "shokuseiIds", "入社のときに選ぶ職制");
  // トランザクションの中なので 1 つずつ（同じ接続で並べない）
  const options = await loadInfraNameOptions(q);
  const linkedRows = await q.select({ name: SI.infraName, serviceId: SI.serviceId, serviceName: S.name }).from(SI).innerJoin(S, eq(S.id, SI.serviceId)).for("update", { of: SI });
  const beforeShokusei = await q.select({ id: SS.shokuseiId }).from(SS).where(eq(SS.serviceId, serviceId));
  const shokuseiRows = await q.select({ id: K.id, name: K.name, archivedAt: K.archivedAt }).from(K);
  const known = new Set(options.map((o) => o.name));
  const unknown = names.filter((n) => !known.has(n));
  if (unknown.length) throw new v.ValidationError(`職制ハブに無いインフラの名前です：${unknown.join("・")}`);
  const linked = new Map(linkedRows.map((r) => [r.name, { serviceId: r.serviceId, serviceName: r.serviceName }]));
  const err = infraTakeoverError(names, serviceId, linked);
  if (err) throw new v.ValidationError(err);
  const had = new Set(beforeShokusei.map((r) => r.id));
  const shokuseiName = new Map(shokuseiRows.map((r) => [r.id, r.name]));
  for (const id of shokuseiIds) {
    const k = shokuseiRows.find((r) => r.id === id);
    if (!k || (k.archivedAt !== null && !had.has(id))) throw new v.ValidationError("入社のときに選ぶ職制が見つかりません");
  }
  const beforeNames = linkedRows.filter((r) => r.serviceId === serviceId).map((r) => r.name);
  await q.delete(SI).where(eq(SI.serviceId, serviceId));
  if (names.length) await q.insert(SI).values(names.map((infraName) => ({ infraName, serviceId })));
  await q.delete(SS).where(eq(SS.serviceId, serviceId));
  if (shokuseiIds.length) await q.insert(SS).values(shokuseiIds.map((shokuseiId) => ({ serviceId, shokuseiId })));
  const same = (a: readonly (string | number)[], b: readonly (string | number)[]) => a.length === b.length && a.every((x) => b.includes(x));
  const parts: string[] = [];
  if (!same(beforeNames, names)) parts.push(`職制ハブのインフラ：${names.join("・") || "なし"}`);
  if (!same([...had], shokuseiIds)) parts.push(`入社のときに選ぶ職制：${shokuseiIds.map((id) => shokuseiName.get(id)).join("・") || "なし"}`);
  return parts.join("／");
}

async function assertNoSameName(q: Q, name: string, exceptId?: number) {
  const [dup] = await q.select({ id: S.id }).from(S).where(eq(S.name, name));
  if (dup && dup.id !== exceptId) throw new v.ValidationError("同じ名前のサービスがあります");
}

export async function createService(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  const actor = await requireOnoff();
  let id: number;
  try {
    const data = serviceData(fd);
    id = await db.transaction(async (tx) => {
      await assertNoSameName(tx, data.name);
      const [s] = await tx.insert(S).values(data).returning();
      await ensureServiceTemplates(tx, s);
      const links = await saveServiceLinks(tx, s.id, fd);
      await writeAudit(tx, actor, { entity: "service", entityId: s.id, serviceId: s.id, action: "追加", summary: `サービスを追加：${s.name}${links ? `（${links}）` : ""}` });
      return s.id;
    });
  } catch (err) {
    return toActionError(err);
  }
  revalidateOnoff();
  redirect(`/onoff/services/${id}`);
}

export async function updateService(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return onoffAction(async (actor) => {
    const id = v.id(fd, "id", "サービス");
    const data = { ...serviceData(fd), active: v.bool(fd, "active") };
    await db.transaction(async (tx) => {
      await assertNoSameName(tx, data.name, id);
      const [before] = await tx.select({ defaultOnJoin: S.defaultOnJoin }).from(S).where(eq(S.id, id)).for("update");
      if (!before) throw new v.ValidationError("サービスが見つかりません");
      const [s] = await tx.update(S).set(data).where(eq(S.id, id)).returning();
      if (!s) throw new v.ValidationError("サービスが見つかりません");
      await ensureServiceTemplates(tx, s);
      const links = await saveServiceLinks(tx, s.id, fd);
      const notes = [
        s.active ? "" : "使っていないに",
        before.defaultOnJoin !== s.defaultOnJoin ? `入社のときに最初から選ぶ：${s.defaultOnJoin ? "する" : "しない"}` : "",
        links,
      ].filter(Boolean);
      await writeAudit(tx, actor, {
        entity: "service",
        entityId: s.id,
        serviceId: s.id,
        action: "変更",
        summary: `サービスの設定を変更：${s.name}${notes.length ? `（${notes.join("／")}）` : ""}`,
      });
    });
    return "保存しました。入社・退職の手順にも反映しました（これから登録する人から）";
  });
}

// ── アカウント ───────────────────────────────────────────

async function loadService(q: Q, id: number): Promise<HrService> {
  const [s] = await q.select().from(S).where(eq(S.id, id));
  if (!s) throw new v.ValidationError("サービスが見つかりません");
  return s;
}

async function accountData(q: Q, service: HrService, fd: FormData) {
  const personId = v.optionalInt(fd, "personId", "社員", { min: 1, max: 2_147_483_647 });
  const [person] = personId ? await q.select().from(schema.hrPeople).where(eq(schema.hrPeople.id, personId)) : [];
  const loginId = v.optionalText(fd, "loginId", "メール / ID", { max: 200 });
  return {
    personId: person?.id ?? null,
    displayName: v.optionalText(fd, "displayName", "表示名", { max: 200 }) || person?.name || loginId || "",
    loginId: loginId ?? person?.email ?? null,
    status: fd.get("status") ? v.oneOf<HrAccountStatus>(fd, "status", "状態", ACCOUNT_STATUSES) : ("ACTIVE" as const),
    startedAt: optDate(fd, "startedAt", "開始日"),
    endedAt: optDate(fd, "endedAt", "終了日"),
    attrs: readAttrs(serviceFields(service), fd),
    note: v.optionalText(fd, "note", "メモ", { max: NOTE_MAX }),
  };
}

/** アカウントを足す（サービスのページ・社員のページから。serviceId はフォームで渡す）。 */
export async function createAccount(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return onoffAction(async (actor) => {
    const serviceId = v.id(fd, "serviceId", "サービス");
    await db.transaction(async (tx) => {
      const s = await loadService(tx, serviceId);
      const data = await accountData(tx, s, fd);
      if (!data.displayName) throw new v.ValidationError("社員を選ぶか、名前・ID を入れてください");
      const [a] = await tx.insert(A).values({ ...data, serviceId }).returning();
      await writeAudit(tx, actor, {
        entity: "account",
        entityId: a.id,
        personId: a.personId,
        serviceId,
        action: "作成",
        summary: `${a.displayName} の ${s.name} アカウントを追加`,
      });
    });
    return "追加しました";
  });
}

export async function updateAccount(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return onoffAction(async (actor) => {
    const id = v.id(fd, "id", "アカウント");
    await db.transaction(async (tx) => {
      const [a] = await tx.select().from(A).where(eq(A.id, id)).for("update");
      if (!a) throw new v.ValidationError("アカウントが見つかりません");
      const s = await loadService(tx, a.serviceId);
      const data = await accountData(tx, s, fd);
      if (!data.displayName) throw new v.ValidationError("名前・ID を入れてください");
      await tx.update(A).set(data).where(eq(A.id, id));
      const moved = a.status !== data.status;
      await writeAudit(tx, actor, {
        entity: "account",
        entityId: id,
        personId: data.personId,
        serviceId: a.serviceId,
        action: moved ? `${ACCOUNT_STATUS[data.status]}に` : "変更",
        summary: `${data.displayName} の ${s.name}${moved ? `：${ACCOUNT_STATUS[a.status]} → ${ACCOUNT_STATUS[data.status]}` : " の内容を変更"}`,
      });
    });
    return "保存しました";
  });
}

/** まとめて状態を変える（削除済みにするときは終了日に今日を入れる。もとから入っていれば残す）。 */
async function setAccountStatus(tx: Q, actor: OnoffActor, accountIds: number[], status: HrAccountStatus): Promise<number> {
  if (!accountIds.length) return 0;
  const rows = await tx
    .select({ a: A, serviceName: S.name })
    .from(A)
    .innerJoin(S, eq(S.id, A.serviceId))
    .where(inArray(A.id, accountIds));
  const today = todayJst();
  let n = 0;
  for (const { a, serviceName } of rows) {
    if (a.status === status) continue;
    n++;
    await tx
      .update(A)
      .set({ status, endedAt: status === "DELETED" ? (a.endedAt ?? today) : null })
      .where(eq(A.id, a.id));
    await writeAudit(tx, actor, {
      entity: "account",
      entityId: a.id,
      personId: a.personId,
      serviceId: a.serviceId,
      action: `${ACCOUNT_STATUS[status]}に`,
      summary: `${a.displayName} の ${serviceName}：${ACCOUNT_STATUS[a.status]} → ${ACCOUNT_STATUS[status]}（一括）`,
    });
  }
  return n;
}

/** 選んだアカウントの状態をまとめて変える（サービスのページの一覧から）。 */
export async function bulkAccountStatus(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return onoffAction(async (actor) => {
    const ids = v.idList(fd, "accountIds", "アカウント");
    const status = fd.get("bulkStatus") ? v.oneOf<HrAccountStatus>(fd, "bulkStatus", "変更後の状態", ACCOUNT_STATUSES) : null;
    if (!ids.length || !status) throw new v.ValidationError("アカウントと変更後の状態を選んでください");
    await db.transaction((tx) => setAccountStatus(tx, actor, ids, status));
    return `${ids.length} 件を「${ACCOUNT_STATUS[status]}」にしました`;
  });
}

/** 退職者の消し忘れをまとめて片付ける：選んだ社員の削除されていないアカウントをすべて削除済みにする。 */
export async function bulkDeletePersonAccounts(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return onoffAction(async (actor) => {
    const personIds = v.idList(fd, "personIds", "社員");
    if (!personIds.length) throw new v.ValidationError("社員を選んでください");
    const n = await db.transaction(async (tx) => {
      const ids = (await tx.select({ id: A.id }).from(A).where(and(inArray(A.personId, personIds), ne(A.status, "DELETED")))).map((a) => a.id);
      await setAccountStatus(tx, actor, ids, "DELETED");
      return ids.length;
    });
    return `${personIds.length} 人の ${n} 件を削除済みにしました`;
  });
}

// ── CSV の取り込み ───────────────────────────────────────

export async function importAccountsCsv(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return onoffAction(async (actor) => {
    const rows = readCsv(await csvFile(fd));
    const dryRun = v.bool(fd, "dryRun");
    const onlyServiceId = v.optionalInt(fd, "serviceId", "サービス", { min: 1, max: 2_147_483_647 }) ?? undefined;
    const r = await db.transaction(async (tx) => {
      const r = await importAccounts(rows, await loadLedger(tx), { dryRun, onlyServiceId, today: todayJst() }, makeStore(tx, actor));
      if (!dryRun) {
        await writeAudit(tx, actor, {
          entity: "account",
          serviceId: onlyServiceId ?? null,
          action: "CSV 取り込み",
          summary: `アカウント CSV を取り込み（追加 ${r.created} / 更新 ${r.updated}）`,
        });
      }
      return r;
    });
    return [
      `${dryRun ? DRY : DONE} 追加 ${r.created} 件 / 更新 ${r.updated} 件 / 変更なし ${r.unchanged} 件${r.skipped.length ? ` / 読み飛ばし ${r.skipped.length} 行` : ""}`,
      ...r.samples,
      ...r.skipped.slice(0, 8),
      ...(dryRun && r.created + r.updated > 0 ? [AGAIN] : []),
    ].join("\n");
  });
}

export async function importAccountMatrixCsv(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return onoffAction(async (actor) => {
    const rows = readCsv(await csvFile(fd));
    const dryRun = v.bool(fd, "dryRun");
    const blankIsNone = v.bool(fd, "blankIsNone");
    const r = await db.transaction(async (tx) => {
      const r = await importAccountMatrix(rows, await loadLedger(tx), { dryRun, blankIsNone, today: todayJst() }, makeStore(tx, actor));
      if (!dryRun) await writeAudit(tx, actor, { entity: "account", action: "CSV 取り込み", summary: `人ごとの表 CSV を取り込み（変更 ${r.changed}）` });
      return r;
    });
    return [
      `${dryRun ? DRY : DONE} 変更 ${r.changed} 件 / 変更なし ${r.unchanged} 件${r.skipped.length ? ` / 読み飛ばし ${r.skipped.length} 件` : ""}`,
      ...r.samples,
      ...r.skipped.slice(0, 8),
      ...(dryRun && r.changed > 0 ? [AGAIN] : []),
    ].join("\n");
  });
}

// ── 契約情報をまとめて入れる ─────────────────────────────

/** 変わった項目だけ保存して、サービスごとに履歴を残す。返り値は「サービス名：変更内容」。 */
async function saveContractInputs(tx: Q, actor: OnoffActor, inputs: Map<number, Partial<ContractInput>>, dryRun: boolean, via: string) {
  if (!inputs.size) return [];
  const services = await tx.select().from(S).where(inArray(S.id, [...inputs.keys()]));
  const changes = diffContracts(services, inputs);
  if (!dryRun) {
    for (const c of changes) {
      const data: Partial<HrService> = { ...c.data };
      if (c.diff.includes("checkedAt")) data.checkedBy = c.data.checkedAt ? actor.name : null;
      await tx.update(S).set(data).where(eq(S.id, c.service.id));
      await writeAudit(tx, actor, {
        entity: "service",
        entityId: c.service.id,
        serviceId: c.service.id,
        action: "契約",
        summary: `${c.service.name} の契約を変更：${c.summary}${via}`,
      });
    }
  }
  return changes.map((c) => `${c.service.name}：${c.summary}`);
}

/** 契約ごとの一覧の表から。入力欄の name は c.<serviceId>.<項目>。 */
export async function saveContractsTable(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return onoffAction(async (actor) => {
    const inputs = new Map<number, Partial<ContractInput>>();
    for (const id of new Set(v.idList(fd, "ids", "サービス"))) {
      const billing = v.optionalText(fd, `c.${id}.billing`, "支払い", { max: 10 });
      inputs.set(id, {
        billing: billing === "月払い" || billing === "年払い" ? billing : null,
        renewalDate: optDate(fd, `c.${id}.renewalDate`, "更新日"),
        seatLimit: optNonNegInt(fd, `c.${id}.seatLimit`, "契約数"),
        unitPrice: optNonNegInt(fd, `c.${id}.unitPrice`, "1アカウントの月額"),
        fixedPrice: optNonNegInt(fd, `c.${id}.fixedPrice`, "固定の月額"),
        checkedAt: optDate(fd, `c.${id}.checkedAt`, "棚卸し日"),
      });
    }
    const changed = await db.transaction((tx) => saveContractInputs(tx, actor, inputs, false, ""));
    return changed.length ? `${changed.length} 件のサービスを保存しました\n${changed.join("\n")}` : "変更はありませんでした";
  });
}

export async function importContractsCsv(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return onoffAction(async (actor) => {
    const rows = readCsv(await csvFile(fd));
    const dryRun = v.bool(fd, "dryRun");
    const r = await db.transaction(async (tx) => {
      const { inputs, skipped } = parseContractCsv(rows, await tx.select().from(S));
      return { changed: await saveContractInputs(tx, actor, inputs, dryRun, "（CSV）"), skipped };
    });
    return [
      `${dryRun ? DRY : DONE} 変更 ${r.changed.length} 件${r.skipped.length ? ` / 読み飛ばし ${r.skipped.length} 行` : ""}`,
      ...r.changed.slice(0, 15),
      ...r.skipped.slice(0, 8),
      ...(dryRun && r.changed.length ? [AGAIN] : []),
    ].join("\n");
  });
}

// ── 契約の更新・棚卸し ───────────────────────────────────

/** 更新日を次の周期（年払いなら 1 年後、それ以外は 1 か月後）に進める。 */
export async function markServiceRenewed(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return onoffAction(async (actor) => {
    const id = v.id(fd, "id", "サービス");
    const next = await db.transaction(async (tx) => {
      const s = await loadService(tx, id);
      if (!s.renewalDate) throw new v.ValidationError("更新日が入っていません");
      const d = nextRenewal(s.renewalDate, s.billing);
      await tx.update(S).set({ renewalDate: d }).where(eq(S.id, id));
      await writeAudit(tx, actor, { entity: "service", entityId: id, serviceId: id, action: "更新済み", summary: `${s.name} の契約を更新済みに（次回 ${isoDate(d)}）` });
      return d;
    });
    return `次回 ${isoDate(next)} にしました`;
  });
}

/** 棚卸し（管理画面の利用者一覧と台帳を突き合わせた）日を残す。日付が空なら今日。 */
export async function markServiceChecked(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return onoffAction(async (actor) => {
    const id = v.id(fd, "id", "サービス");
    const d = optDate(fd, "checkedAt", "棚卸し日") ?? todayJst();
    await db.transaction(async (tx) => {
      const s = await loadService(tx, id);
      await tx.update(S).set({ checkedAt: d, checkedBy: actor.name }).where(eq(S.id, id));
      await writeAudit(tx, actor, { entity: "service", entityId: id, serviceId: id, action: "棚卸し", summary: `${s.name} を棚卸ししました（${isoDate(d)}）` });
    });
    return "棚卸ししました";
  });
}

// ── 標準セット（入社時に作るアカウントの組み合わせ） ─────────

export async function saveAccountSet(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return onoffAction(async (actor) => {
    const id = v.optionalInt(fd, "id", "セット", { min: 1, max: 2_147_483_647 });
    const name = v.text(fd, "name", "セットの名前", { max: 100 });
    const serviceIds = v.idList(fd, "serviceIds", "サービス");
    const T = schema.hrAccountSets;
    await db.transaction(async (tx) => {
      const [dup] = await tx.select({ id: T.id }).from(T).where(eq(T.name, name));
      if (dup && dup.id !== id) throw new v.ValidationError("同じ名前のセットがあります");
      const [set] = id
        ? await tx.update(T).set({ name, serviceIds }).where(eq(T.id, id)).returning()
        : await tx.insert(T).values({ name, serviceIds }).returning();
      if (!set) throw new v.ValidationError("セットが見つかりません");
      await writeAudit(tx, actor, { entity: "service", action: "標準セット", summary: `標準セット「${name}」を${id ? "変更" : "追加"}（${serviceIds.length} サービス）` });
    });
    return "保存しました";
  });
}

export async function deleteAccountSet(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return onoffAction(async (actor) => {
    const id = v.id(fd, "id", "セット");
    const T = schema.hrAccountSets;
    await db.transaction(async (tx) => {
      const [set] = await tx.delete(T).where(eq(T.id, id)).returning();
      if (!set) throw new v.ValidationError("セットが見つかりません");
      await writeAudit(tx, actor, { entity: "service", action: "標準セット", summary: `標準セット「${set.name}」を削除` });
    });
    return "削除しました";
  });
}

// ── 棚卸し：管理画面の CSV との突き合わせ ─────────────────

export type ReconcileResult = (ReconcileOutcome & { serviceId: number }) | { error: string } | null;

/** サービスの管理画面から書き出した利用者 CSV と台帳を比べる（保存はしない）。 */
export async function reconcileServiceCsv(_prev: ReconcileResult, fd: FormData): Promise<ReconcileResult> {
  await requireOnoff();
  try {
    const serviceId = v.id(fd, "serviceId", "サービス");
    const csv = readAdminCsv(readCsv(await csvFile(fd)));
    if (!csv) return { error: "メールアドレスの列が見つかりません" };
    const P = schema.hrPeople;
    const [accounts, people] = await Promise.all([
      db
        .select({ id: A.id, displayName: A.displayName, loginId: A.loginId, personEmail: P.email, personEmails: P.emails })
        .from(A)
        .leftJoin(P, eq(P.id, A.personId))
        .where(and(eq(A.serviceId, serviceId), ne(A.status, "DELETED"))),
      db.select({ id: P.id, name: P.name, email: P.email, emails: P.emails }).from(P),
    ]);
    const ledger = accounts.map((a) => ({
      id: a.id,
      displayName: a.displayName,
      loginId: a.loginId,
      person: a.personEmails ? { email: a.personEmail, emails: a.personEmails } : null,
    }));
    return { serviceId, ...reconcile(csv, ledger, people) };
  } catch (err) {
    if (err instanceof v.ValidationError || err instanceof CsvFormatError) return { error: err.message };
    throw err;
  }
}

/** 突き合わせで「管理画面にだけある」と出たものを台帳に足す。 */
export async function addAccountsFromReconcile(
  serviceId: number,
  entries: { email: string; name: string; personId: number | null }[],
): Promise<ActionResult> {
  const actor = await requireOnoff();
  try {
    if (!Number.isSafeInteger(serviceId) || serviceId <= 0) throw new v.ValidationError("サービスが正しくありません");
    if (!Array.isArray(entries) || entries.length > 1000) throw new v.ValidationError("追加するものが正しくありません");
    const clean = entries.map((e) => {
      const email = typeof e?.email === "string" ? e.email.trim().toLowerCase() : "";
      const name = typeof e?.name === "string" ? e.name.trim() : "";
      const personId = e?.personId == null ? null : Number(e.personId);
      if (!email || email.length > 200 || name.length > 200 || (personId !== null && !(Number.isSafeInteger(personId) && personId > 0))) {
        throw new v.ValidationError("追加するものが正しくありません");
      }
      return { email, name, personId };
    });
    await db.transaction(async (tx) => {
      const s = await loadService(tx, serviceId);
      for (const e of clean) {
        const [a] = await tx
          .insert(A)
          .values({ serviceId, personId: e.personId, displayName: e.name || e.email, loginId: e.email, status: "ACTIVE", note: "管理画面の CSV との突き合わせで追加" })
          .returning();
        await writeAudit(tx, actor, {
          entity: "account",
          entityId: a.id,
          personId: e.personId,
          serviceId,
          action: "作成",
          summary: `${a.displayName} の ${s.name} アカウントを追加（突き合わせ）`,
        });
      }
    });
  } catch (err) {
    return toActionError(err);
  }
  revalidateOnoff();
  return { ok: true, message: `${entries.length} 件を台帳に追加しました` };
}

/** 突き合わせで「台帳にだけある」と出たものをまとめて削除済み / 停止中にする。 */
export async function setReconcileStatus(accountIds: number[], status: "STOPPED" | "DELETED"): Promise<ActionResult> {
  const actor = await requireOnoff();
  try {
    if (!Array.isArray(accountIds) || accountIds.length > 1000 || !accountIds.every((x) => Number.isSafeInteger(x) && x > 0)) {
      throw new v.ValidationError("アカウントが正しくありません");
    }
    if (status !== "STOPPED" && status !== "DELETED") throw new v.ValidationError("状態が正しくありません");
    await db.transaction((tx) => setAccountStatus(tx, actor, accountIds, status));
  } catch (err) {
    return toActionError(err);
  }
  revalidateOnoff();
  return { ok: true, message: `${accountIds.length} 件を「${ACCOUNT_STATUS[status]}」にしました` };
}
