"use server";
/**
 * 社員（hr_people）の保存。入口で requireOnoff（onoff.use）→ 入力検証（lib/validate）→ 保存と変更履歴（同じトランザクション）。
 * 「職制ハブのメンバー」のひも付けも同じ保存で直す（./hub-link.ts。ほかの社員にひも付いているメンバーは選べない。在籍中のメンバーからは外せない）。
 * ひも付いた社員の名前・メールはメンバーが持ち主（変えようとすると止める）。入社日はここが持ち主で、メンバーの入社日にも写す（lib/members/member-person.ts）。
 */
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db/client";
import type { EmploymentCategory, HrPersonStatus } from "@/db/schema";
import { todayIso } from "@/lib/dates";
import { employmentOn } from "@/lib/pl/wage";
import * as v from "@/lib/validate";
import { importAccountMatrix } from "@/lib/onoff/account-matrix-csv";
import { readCsv } from "@/lib/onoff/csv";
import { todayJst } from "@/lib/onoff/dates";
import { hasServiceColumns, importPeople, PEOPLE_HEADER_NAMES } from "@/lib/onoff/people-csv";
import { loadLedger } from "@/lib/onoff/queries";
import { syncMemberPair } from "@/lib/members/member-person";
import { guardLinkedPersonPatch } from "@/lib/onoff/person-write";
import { makeStore, writeAudit, type Q } from "@/lib/onoff/store";
import { onoffAction, requireOnoff, toActionError, type ActionResult } from "../_lib/guard";
import { csvFile, optDate } from "../_lib/input";
import { auditMemberLink, isMemberLinkConflict, readMemberLink } from "./hub-link";

const NOTE_MAX = 2000;
const LINK_CONFLICT = "そのメンバーはほかの社員にひも付いています。画面を開き直して選び直してください";

/**
 * フォームの値。名前・メールは、職制ハブのメンバーにひも付いた社員のフォームには出さない（メンバーが持ち主）ので、
 * 送られてこなければ undefined（変えない）。送られてきて違っていれば guardLinkedPersonPatch が止める。
 */
function personFields(fd: FormData) {
  const email = fd.has("email") ? (v.optionalText(fd, "email", "メールアドレス", { max: 200 })?.toLowerCase() ?? null) : undefined;
  const extra = (v.optionalText(fd, "emails", "ほかのアドレス", { max: 4000 }) ?? "")
    .split(/[\s,、]+/)
    .map((e) => e.toLowerCase())
    .filter((e) => e.includes("@"));
  return {
    name: fd.has("name") ? v.text(fd, "name", "氏名", { max: 100 }) : undefined,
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
    const { name, email, ...rest } = personFields(fd);
    if (name === undefined) throw new v.ValidationError("氏名を入力してください");
    id = await db.transaction(async (tx) => {
      const memberId = await readMemberLink(tx, fd, null, null);
      const [p] = await tx.insert(schema.hrPeople).values({ ...rest, name, email: email ?? null, memberId }).returning();
      await writeAudit(tx, actor, { entity: "person", entityId: p.id, personId: p.id, action: "追加", summary: `社員を追加：${p.name}` });
      await auditMemberLink(tx, actor, p, null, memberId);
      // ひも付けたら、名前・メールはメンバーの値に、メンバーの入社日は社員の値にそろえる
      if (memberId !== null) await syncMemberPair(tx, memberId);
      return p.id;
    });
  } catch (err) {
    if (isMemberLinkConflict(err)) return { ok: false, error: LINK_CONFLICT };
    return toActionError(err);
  }
  revalidateAll();
  redirect(`/onoff/people/${id}`);
}

export async function updatePerson(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  const actor = await requireOnoff();
  try {
    const id = v.id(fd, "id", "社員");
    const fields = personFields(fd);
    const employmentEffectiveOn = v.optionalText(fd, "employmentEffectiveOn", "雇用区分の適用日", { max: 10 }) === null ? null : v.isoDate(fd, "employmentEffectiveOn", "雇用区分の適用日");
    await db.transaction(async (tx) => {
      const [before] = await tx.select().from(schema.hrPeople).where(eq(schema.hrPeople.id, id)).for("update");
      if (!before) throw new v.ValidationError("社員が見つかりません");
      const memberId = await readMemberLink(tx, fd, id, before.memberId);
      // 持ち主の決まり（名前・メールはメンバー、雇用区分が変わるなら適用日と一緒に職制ハブの雇用区分へ）。今のひも付けで確かめる
      const data = await guardLinkedPersonPatch(tx, before, fields, {
        owned: "reject",
        employmentEffectiveOn,
        missingEffectiveOn: "職制ハブの雇用区分（社員・アルバイト・派遣・業務委託）が変わります。「雇用区分の適用日」を入れてください",
        fix: "選択肢から選び直してください",
        actorId: actor.id,
      });
      const [after] = await tx.update(schema.hrPeople).set({ ...data, memberId }).where(eq(schema.hrPeople.id, id)).returning();
      await writeAudit(tx, actor, {
        entity: "person",
        entityId: id,
        personId: id,
        action: "変更",
        summary: `${after.name}：${before.status !== after.status ? `在籍状況を「${after.status === "LEFT" ? "退職" : "在籍"}」に` : "社員情報を変更"}`,
      });
      await auditMemberLink(tx, actor, { id, name: after.name }, before.memberId, memberId);
      // メンバーの入社日を社員の入社日にそろえる（ひも付けを変えたなら新しい組も）
      if (memberId !== null) await syncMemberPair(tx, memberId);
    });
  } catch (err) {
    if (isMemberLinkConflict(err)) return { ok: false, error: LINK_CONFLICT };
    return toActionError(err);
  }
  revalidateAll();
  return { ok: true, message: "保存しました" };
}

/** メンバー id → 今日の雇用区分（社員 CSV で、ひも付いた社員の雇用区分が変わる行を見分ける）。 */
async function loadEmploymentNow(q: Q): Promise<Map<number, EmploymentCategory>> {
  const E = schema.employmentChanges;
  const rows = await q.select({ memberId: E.memberId, effectiveOn: E.effectiveOn, category: E.category }).from(E);
  const today = todayIso();
  const out = new Map<number, EmploymentCategory>();
  for (const { id } of await q.select({ id: schema.members.id }).from(schema.members)) {
    out.set(id, employmentOn(rows.filter((r) => r.memberId === id), today));
  }
  return out;
}

/** 入社日・名前はメンバー一覧・人のページ・PL にも出るので、入退社の外も作り直す。 */
function revalidateAll() {
  revalidatePath("/", "layout");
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
      const r = await importPeople(rows, { people: before.people, employmentNow: await loadEmploymentNow(tx) }, { dryRun }, store);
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
    if (!dryRun) revalidateAll();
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
