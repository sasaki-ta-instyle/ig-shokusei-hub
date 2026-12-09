/**
 * 基本情報（入社日・生年月日・MBTI・グレード・報酬）の書き込み（サーバ専用）。
 * タレントの CSV とメンバー台帳の CSV の両方がここを通す。値が null の項目は触らない。
 * グレード・報酬は同じ人・同じ適用日なら上書き。権限の確認は呼ぶ側（canEditTalent）。
 */
import "server-only";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db/client";
import type { TalentFields } from "./csv-import";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export type TalentWriteCounts = { hire: number; birth: number; mbti: number; grade: number; salary: number };

export function newTalentWriteCounts(): TalentWriteCounts {
  return { hire: 0, birth: 0, mbti: 0, grade: 0, salary: 0 };
}

export async function writeTalentFields(tx: Tx, memberId: number, f: TalentFields, actorId: number, counts: TalentWriteCounts) {
  const set: Partial<typeof schema.members.$inferInsert> = {};
  if (f.hireDate) {
    set.hireDate = f.hireDate;
    counts.hire++;
  }
  if (f.birthDate) {
    set.birthDate = f.birthDate;
    counts.birth++;
  }
  if (f.mbti) {
    set.mbti = f.mbti;
    counts.mbti++;
  }
  if (Object.keys(set).length > 0) await tx.update(schema.members).set(set).where(eq(schema.members.id, memberId));
  if (f.grade) {
    await tx
      .insert(schema.gradeChanges)
      .values({ memberId, grade: f.grade.grade, effectiveOn: f.grade.effectiveOn, createdBy: actorId })
      .onConflictDoUpdate({ target: [schema.gradeChanges.memberId, schema.gradeChanges.effectiveOn], set: { grade: f.grade.grade } });
    counts.grade++;
  }
  if (f.salary) {
    await tx
      .insert(schema.compensationRecords)
      .values({ memberId, monthlySalary: f.salary.monthly, annualSalary: f.salary.annual, lastBonus: f.salary.lastBonus, effectiveOn: f.salary.effectiveOn, createdBy: actorId })
      .onConflictDoUpdate({
        target: [schema.compensationRecords.memberId, schema.compensationRecords.effectiveOn],
        set: { monthlySalary: f.salary.monthly, annualSalary: f.salary.annual, lastBonus: f.salary.lastBonus },
      });
    counts.salary++;
  }
}
