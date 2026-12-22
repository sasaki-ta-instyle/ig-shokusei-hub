"use server";
/**
 * 管理 → メンバー の CSV 取り込み（メンバー台帳 ＋ 入社日・生年月日・MBTI・グレード・報酬・手当）。
 * 「確かめる」で行ごとの変わる項目を見せ、「取り込む」で 1 トランザクションで書く（1 行でも誤りがあれば何も書かない）。
 * 権限：メンバーは master.edit、入社日〜報酬・手当の列に値があるときは canEditTalent も要る。
 * 解釈は lib/members/csv-import.ts（純関数）、入社日〜報酬の書き込みは lib/talent/write.ts。
 * 新しい人には社員台帳（入退社）の行も作る。入社日の持ち主は社員なので、社員のいる人の入社日は社員と同じ値だけ通す。
 */
import { randomBytes } from "node:crypto";
import { revalidatePath } from "next/cache";
import { and, eq, isNull, max, sql } from "drizzle-orm";
import { db, schema } from "@/db/client";
import { hashPassword } from "@/lib/auth";
import { assertCan } from "@/lib/authz";
import { requireActor } from "@/lib/session";
import { parseMemberCsv, type MemberPlan } from "@/lib/members/csv-import";
import type { Allowance } from "@/lib/pl";
import { assertTalent, canEditTalent } from "@/lib/talent/access";
import { loadPersonJoinDates, newTalentWriteCounts, writeTalentFields } from "@/lib/talent/write";
import { ensureMemberPerson, syncMemberPair } from "@/lib/members/member-person";
import { hireDateOwnerErrors } from "@/lib/onoff/person-owner";
import { applyGlobalOrder } from "./_lib/sorting";

export type MemberCsvState =
  | { ok: true; applied: boolean; message: string; rows: { line: number; name: string; isNew: boolean; changes: string[] }[] }
  | { ok: false; errors: string[] }
  | null;

const MAX_CSV_BYTES = 1_000_000;

class Abort extends Error {}

async function readText(fd: FormData): Promise<string | { error: string }> {
  const file = fd.get("file");
  let text = "";
  if (file instanceof File && file.size > 0) {
    if (file.size > MAX_CSV_BYTES) return { error: "ファイルが大きすぎます（1MB まで）" };
    text = await file.text();
  } else {
    const raw = fd.get("text");
    text = typeof raw === "string" ? raw : "";
  }
  if (text.length > MAX_CSV_BYTES) return { error: "CSV が長すぎます（1MB まで）" };
  if (text.trim() === "") return { error: "CSV を貼り付けるか、ファイルを選んでください" };
  return text;
}

export async function importMemberCsv(_prev: MemberCsvState, fd: FormData): Promise<MemberCsvState> {
  const actor = await requireActor();
  assertCan(actor, "master.edit", null);
  const apply = fd.get("mode") === "apply";
  const text = await readText(fd);
  if (typeof text !== "string") return { ok: false, errors: [text.error] };

  const [members, extras, shokusei, allowanceRows] = await Promise.all([
    db.select().from(schema.members),
    db.select().from(schema.memberShokusei),
    db.select({ id: schema.shokusei.id, code: schema.shokusei.code, name: schema.shokusei.name, archivedAt: schema.shokusei.archivedAt }).from(schema.shokusei),
    db
      .select({
        memberId: schema.memberAllowances.memberId,
        effectiveOn: schema.memberAllowances.effectiveOn,
        dcMonthly: schema.memberAllowances.dcMonthly,
        housingMonthly: schema.memberAllowances.housingMonthly,
        commuteMonthly: schema.memberAllowances.commuteMonthly,
      })
      .from(schema.memberAllowances),
  ]);
  const allowances = new Map<number, Allowance[]>();
  for (const { memberId, ...a } of allowanceRows) allowances.set(memberId, [...(allowances.get(memberId) ?? []), a]);
  const r = parseMemberCsv(text, {
    members: members.map((m) => ({
      id: m.id,
      name: m.name,
      email: m.email,
      archived: m.archivedAt !== null,
      role: m.role,
      isAdmin: m.isAdmin,
      primaryShokuseiId: m.primaryShokuseiId,
      leadMemberId: m.leadMemberId,
      extraShokuseiIds: extras.filter((x) => x.memberId === m.id).map((x) => x.shokuseiId),
    })),
    shokusei: shokusei.map((s) => ({ id: s.id, code: s.code, name: s.name, archived: s.archivedAt !== null })),
    allowances,
  });
  if (!r.ok) return { ok: false, errors: r.errors };
  // 入社日は入退社の社員が持ち主（社員の入社日と違う値は止める。新しい人は作る社員の入社日になる）
  const hireErrors = hireDateOwnerErrors(
    r.plans.map((p) => ({ label: `${p.line} 行目（${p.name}）`, memberId: p.memberId, hireDate: p.talent?.hireDate ?? null })),
    await loadPersonJoinDates(db),
  );
  if (hireErrors.length) return { ok: false, errors: hireErrors };
  // 入社日〜報酬・手当はタレントの入力権限（AUTH_MODE=open では閉じる）
  if (r.plans.some((p) => p.talent !== null || p.allowance !== null)) assertTalent(canEditTalent(actor));

  const rows = r.plans.map((p) => ({ line: p.line, name: p.name, isNew: p.memberId === null, changes: p.changes }));
  const created = rows.filter((x) => x.isNew).length;
  const updated = rows.filter((x) => !x.isNew && x.changes.length > 0).length;
  const same = rows.length - created - updated;
  const summary = `新しい人 ${created}・変わる人 ${updated}・変わらない人 ${same}`;
  if (!apply) return { ok: true, applied: false, message: `確かめました（まだ書き込んでいません）：${summary}`, rows };

  try {
    await db.transaction(async (tx) => {
      const idOf = new Map<string, number>();
      const [{ m }] = await tx.select({ m: max(schema.members.sortOrder) }).from(schema.members);
      let order = m ?? 0;
      for (const p of r.plans) idOf.set(p.key, p.memberId ?? (await insertMember(tx, p, (order += 10))));
      for (const p of r.plans) {
        const id = idOf.get(p.key)!;
        if (p.memberId !== null) await updateMember(tx, p);
        if (p.extraShokuseiIds !== null) {
          await tx.delete(schema.memberShokusei).where(eq(schema.memberShokusei.memberId, id));
          if (p.extraShokuseiIds.length > 0) {
            await tx.insert(schema.memberShokusei).values(p.extraShokuseiIds.map((shokuseiId) => ({ memberId: id, shokuseiId })));
          }
        }
        if (p.lead.kind !== "keep") {
          const leadMemberId = p.lead.kind === "none" ? null : p.lead.kind === "member" ? p.lead.id : idOf.get(p.lead.key)!;
          await tx.update(schema.members).set({ leadMemberId }).where(eq(schema.members.id, id));
        }
        if (p.talent) await writeTalentFields(tx, id, p.talent, actor.id, newTalentWriteCounts());
        if (p.allowance) {
          const { effectiveOn, dcMonthly, housingMonthly, commuteMonthly } = p.allowance;
          await tx
            .insert(schema.memberAllowances)
            .values({ memberId: id, effectiveOn, dcMonthly, housingMonthly, commuteMonthly, createdBy: actor.id })
            .onConflictDoUpdate({
              target: [schema.memberAllowances.memberId, schema.memberAllowances.effectiveOn],
              set: { dcMonthly, housingMonthly, commuteMonthly },
            });
        }
      }
      // 社員台帳（入退社）とそろえる：新しい人には社員を作り、名前・メールを変えた人は社員にも写す（lib/members/member-person.ts）
      for (const p of r.plans) {
        const id = idOf.get(p.key)!;
        const [m] = await tx.select({ archivedAt: schema.members.archivedAt }).from(schema.members).where(eq(schema.members.id, id));
        if (m?.archivedAt) await syncMemberPair(tx, id);
        else await ensureMemberPerson(tx, id, actor);
      }
      // 管理者が 0 人になると誰もマスタを直せなくなるので止める
      const [{ n }] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(schema.members)
        .where(and(eq(schema.members.isAdmin, true), isNull(schema.members.archivedAt)));
      if (n === 0) throw new Abort("管理者が 1 人もいなくなるため取り込めません");
    });
  } catch (err) {
    if (err instanceof Abort) return { ok: false, errors: [err.message] };
    const code = (err as { code?: string }).code ?? (err as { cause?: { code?: string } }).cause?.code;
    if (code === "23505") return { ok: false, errors: ["名前かメールがほかの人と重なりました（取り込みの途中でほかの人が変えた可能性があります）。もう一度確かめてください"] };
    throw err;
  }
  await applyGlobalOrder("members");
  revalidatePath("/", "layout");
  return { ok: true, applied: true, message: `取り込みました：${summary}`, rows };
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * 新しい人。パスワードは誰にも知らせない乱数（Google ログインでは使わない。パスワードでログインさせるときは編集から再設定する）。
 */
async function insertMember(tx: Tx, p: MemberPlan, sortOrder: number): Promise<number> {
  const [row] = await tx
    .insert(schema.members)
    .values({
      name: p.set.name!,
      email: p.set.email!,
      role: p.set.role!,
      isAdmin: p.set.isAdmin ?? false,
      primaryShokuseiId: p.set.primaryShokuseiId!,
      passwordHash: hashPassword(randomBytes(32).toString("base64url")),
      sortOrder,
    })
    .returning({ id: schema.members.id });
  return row.id;
}

async function updateMember(tx: Tx, p: MemberPlan) {
  const id = p.memberId!;
  if (Object.keys(p.set).length === 0) return;
  // メールが変わったら、前のメールの人として持っていた Google カレンダーの接続とセッションを捨てる（saveMember と同じ）
  const emailChanged = p.set.email !== undefined;
  await tx
    .update(schema.members)
    .set({ ...p.set, ...(emailChanged ? { googleRefreshToken: null } : {}) })
    .where(eq(schema.members.id, id));
  if (emailChanged) await tx.delete(schema.sessions).where(eq(schema.sessions.memberId, id));
}
