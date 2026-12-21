"use server";
/**
 * 社員（hr_people）の保存。入口で requireOnoff（onoff.use）→ 入力検証（lib/validate）→ 保存と変更履歴（同じトランザクション）。
 * 「職制ハブのメンバー」のひも付けも同じ保存で直す（./hub-link.ts。ほかの社員にひも付いているメンバーは選べない）。
 */
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db/client";
import type { HrPersonStatus } from "@/db/schema";
import * as v from "@/lib/validate";
import { importAccountMatrix } from "@/lib/onoff/account-matrix-csv";
import { readCsv } from "@/lib/onoff/csv";
import { todayJst } from "@/lib/onoff/dates";
import { hasServiceColumns, importPeople, PEOPLE_HEADER_NAMES } from "@/lib/onoff/people-csv";
import { loadLedger } from "@/lib/onoff/queries";
import { makeStore, writeAudit } from "@/lib/onoff/store";
import { onoffAction, requireOnoff, revalidateOnoff, toActionError, type ActionResult } from "../_lib/guard";
import { csvFile, optDate } from "../_lib/input";
import { auditMemberLink, isMemberLinkConflict, readMemberLink } from "./hub-link";

const NOTE_MAX = 2000;
const LINK_CONFLICT = "そのメンバーはほかの社員にひも付いています。画面を開き直して選び直してください";

function personFields(fd: FormData) {
  const email = v.optionalText(fd, "email", "メールアドレス", { max: 200 })?.toLowerCase() ?? null;
  const extra = (v.optionalText(fd, "emails", "ほかのアドレス", { max: 4000 }) ?? "")
    .split(/[\s,、]+/)
    .map((e) => e.toLowerCase())
    .filter((e) => e.includes("@"));
  return {
    name: v.text(fd, "name", "氏名", { max: 100 }),
    nameKana: v.optionalText(fd, "nameKana", "フリガナ", { max: 100 }),
    email,
    emails: [...new Set([...(email ? [email] : []), ...extra])],
    company: v.optionalText(fd, "company", "所属会社", { max: 100 }),
    department: v.optionalText(fd, "department", "所属・部署", { max: 100 }),
    employment: v.optionalText(fd, "employment", "雇用区分", { max: 100 }),
    employeeNo: v.optionalText(fd, "employeeNo", "社員番号", { max: 100 }),
    status: v.oneOf<HrPersonStatus>(fd, "status", "在籍状況", ["ACTIVE", "LEFT"]),
    joinDate: optDate(fd, "joinDate", "入社日"),
    leaveDate: optDate(fd, "leaveDate", "退職日"),
    note: v.optionalText(fd, "note", "メモ", { max: NOTE_MAX }),
  };
}

export async function createPerson(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  const actor = await requireOnoff();
  let id: number;
  try {
    const data = personFields(fd);
    id = await db.transaction(async (tx) => {
      const memberId = await readMemberLink(tx, fd, null, null);
      const [p] = await tx.insert(schema.hrPeople).values({ ...data, memberId }).returning();
      await writeAudit(tx, actor, { entity: "person", entityId: p.id, personId: p.id, action: "追加", summary: `社員を追加：${p.name}` });
      await auditMemberLink(tx, actor, p, null, memberId);
      return p.id;
    });
  } catch (err) {
    if (isMemberLinkConflict(err)) return { ok: false, error: LINK_CONFLICT };
    return toActionError(err);
  }
  revalidateOnoff();
  redirect(`/onoff/people/${id}`);
}

export async function updatePerson(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return onoffAction(async (actor) => {
    const id = v.id(fd, "id", "社員");
    const data = personFields(fd);
    try {
      await db.transaction(async (tx) => {
        const [before] = await tx.select().from(schema.hrPeople).where(eq(schema.hrPeople.id, id)).for("update");
        if (!before) throw new v.ValidationError("社員が見つかりません");
        const memberId = await readMemberLink(tx, fd, id, before.memberId);
        await tx.update(schema.hrPeople).set({ ...data, memberId }).where(eq(schema.hrPeople.id, id));
        await writeAudit(tx, actor, {
          entity: "person",
          entityId: id,
          personId: id,
          action: "変更",
          summary: `${data.name}：${before.status !== data.status ? `在籍状況を「${data.status === "LEFT" ? "退職" : "在籍"}」に` : "社員情報を変更"}`,
        });
        await auditMemberLink(tx, actor, { id, name: data.name }, before.memberId, memberId);
      });
    } catch (err) {
      if (isMemberLinkConflict(err)) throw new v.ValidationError(LINK_CONFLICT);
      throw err;
    }
    return "保存しました";
  });
}

/** 社員 CSV の取り込み。サービスの列があれば、人ごとの表と同じ読み方でアカウントも合わせる（社員を先に取り込んでから）。 */
export async function importPeopleCsv(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return onoffAction(async (actor) => {
    const rows = readCsv(await csvFile(fd));
    const dryRun = v.bool(fd, "dryRun");
    const blankIsNone = v.bool(fd, "blankIsNone");
    const today = todayJst();
    const { r, a } = await db.transaction(async (tx) => {
      const store = makeStore(tx, actor);
      const before = await loadLedger(tx);
      const r = await importPeople(rows, { people: before.people }, { dryRun }, store);
      const after = dryRun ? before : await loadLedger(tx);
      const a = hasServiceColumns(rows, after.services)
        ? await importAccountMatrix(rows, after, { dryRun, blankIsNone, personColumns: PEOPLE_HEADER_NAMES, today }, store)
        : null;
      if (!dryRun) {
        await writeAudit(tx, actor, {
          entity: "person",
          action: "CSV 取り込み",
          summary: `社員 CSV を取り込み（社員 追加 ${r.created} / 更新 ${r.updated}${a ? `、アカウント 変更 ${a.changed}` : ""}）`,
        });
      }
      return { r, a };
    });
    const head = dryRun ? "【確認のみ・まだ保存していません】" : "取り込みました。";
    return [
      `${head} 社員：追加 ${r.created} 人 / 更新 ${r.updated} 人 / 変更なし ${r.unchanged} 人${r.skipped.length ? ` / 読み飛ばし ${r.skipped.length} 行` : ""}`,
      ...r.samples,
      ...r.skipped.slice(0, 5),
      ...(a
        ? [
            `アカウント：変更 ${a.changed} 件 / 変更なし ${a.unchanged} 件${a.skipped.length ? ` / 読み飛ばし ${a.skipped.length} 件` : ""}`,
            ...a.samples,
            ...a.skipped.slice(0, 5),
            ...(dryRun && r.created ? ["新しく追加する社員のアカウントは、確認だけのときは数えていません。"] : []),
          ]
        : []),
      ...(dryRun && r.created + r.updated + (a?.changed ?? 0) > 0 ? ["問題なければ「確認だけ」を外してもう一度取り込んでください。"] : []),
    ].join("\n");
  });
}
