/**
 * 本番にも入れる初期データ（冪等。何回流しても件数は変わらない）。docs/spec.md §2 seed。
 *   期 1 / 職制 13 / 単価 13 / 会社 37 / ブランド 15 / 業態比率（7 業態 × 13 職制）/ 今の期の担当表 125 / メンバー 8 / タレント指標の定義 9
 * 一覧は db/seed-data.ts。既にある行は上書きしない（/admin で直した値を seed で戻さないため）。
 * 予算・プロジェクトは入れない（開発用は db/fixtures.ts）。
 * 必須 env：DATABASE_URL、SEED_INITIAL_PASSWORD（メンバーの初期パスワード）
 */
import { config } from "dotenv";
config({ path: ".env.local" });
config();

import { and, eq } from "drizzle-orm";
import { closeDb, db, schema } from "./client";
import { BUSINESS_TYPES } from "../lib/master-labels";
import {
  SEED_ASSIGNMENTS,
  SEED_BRANDS,
  SEED_COMPANIES,
  SEED_HOURLY_RATE,
  SEED_MEMBERS,
  SEED_PERIOD,
  SEED_SHOKUSEI,
  SEED_TALENT_METRICS,
  SEED_WORK_RULES,
  ratioFor,
} from "./seed-data";
import { hashPassword, validateNewPassword } from "../lib/auth";
import { ensureMemberPerson } from "../lib/members/member-person";

async function main() {
  const initialPassword = process.env.SEED_INITIAL_PASSWORD;
  const pwError = validateNewPassword(initialPassword);
  if (!initialPassword || pwError) {
    throw new Error(`SEED_INITIAL_PASSWORD が未設定か不正です（${pwError ?? "未設定"}）。seed を止めます。`);
  }

  await db.transaction(async (tx) => {
    // 期
    await tx.insert(schema.periods).values(SEED_PERIOD).onConflictDoNothing({ target: schema.periods.code });
    const [period] = await tx.select().from(schema.periods).where(eq(schema.periods.code, SEED_PERIOD.code));

    // 職制
    await tx
      .insert(schema.shokusei)
      .values(SEED_SHOKUSEI.map((s, i) => ({ ...s, sortOrder: (i + 1) * 10 })))
      .onConflictDoNothing({ target: schema.shokusei.code });
    const shokuseiRows = await tx.select().from(schema.shokusei);
    const shokuseiByCode = new Map(shokuseiRows.map((s) => [s.code, s]));

    // 勤務ルール（同じ適用開始日があれば触らない）
    await tx.insert(schema.workRules).values(SEED_WORK_RULES).onConflictDoNothing({ target: schema.workRules.effectiveOn });

    // 社内外注の単価
    await tx
      .insert(schema.shokuseiRates)
      .values(
        SEED_SHOKUSEI.map((s) => ({
          shokuseiId: shokuseiByCode.get(s.code)!.id,
          periodId: period.id,
          hourlyRate: SEED_HOURLY_RATE,
        })),
      )
      .onConflictDoNothing();

    // 会社
    await tx
      .insert(schema.companies)
      .values(SEED_COMPANIES.map((c, i) => ({ ...c, sortOrder: (i + 1) * 10 })))
      .onConflictDoNothing({ target: schema.companies.name });

    // ブランド・プロジェクト（会社は名前で引く）
    const companyIdOf = new Map((await tx.select().from(schema.companies)).map((c) => [c.name, c.id]));
    const brandValues = SEED_BRANDS.flatMap(({ company, names }) => {
      const companyId = companyIdOf.get(company);
      if (companyId === undefined) throw new Error(`会社 ${company} がありません`);
      return names.map((name, i) => ({ companyId, name, sortOrder: (i + 1) * 10 }));
    });
    await tx.insert(schema.brands).values(brandValues).onConflictDoNothing({ target: [schema.brands.companyId, schema.brands.name] });

    // 業態比率
    const ratioValues = BUSINESS_TYPES.flatMap((type) =>
      SEED_SHOKUSEI.map((s) => {
        const [ratio, media] = ratioFor(type, s.code);
        return {
          businessType: type,
          shokuseiId: shokuseiByCode.get(s.code)!.id,
          periodId: period.id,
          ratioPct: String(ratio),
          mediaPct: String(media),
        };
      }),
    );
    await tx.insert(schema.ratios).values(ratioValues).onConflictDoNothing();

    // メンバー（既存の人のパスワードは触らない）
    for (const [i, m] of SEED_MEMBERS.entries()) {
      const [existing] = await tx
        .select({ id: schema.members.id })
        .from(schema.members)
        .where(eq(schema.members.name, m.name))
        .limit(1);
      if (existing) continue;
      const [row] = await tx
        .insert(schema.members)
        .values({
          name: m.name,
          role: m.role,
          isAdmin: m.isAdmin ?? false,
          passwordHash: hashPassword(initialPassword),
          sortOrder: (i + 1) * 10,
        })
        .returning({ id: schema.members.id });
      // メンバーには社員台帳の行がいつも 1 つある（lib/members/member-person.ts）
      await ensureMemberPerson(tx, row.id, { id: null, name: "seed" });
    }

    // タレント指標の定義（既にある key は触らない）
    await tx
      .insert(schema.talentMetrics)
      .values(SEED_TALENT_METRICS.map((m, i) => ({ ...m, sortOrder: (i + 1) * 10 })))
      .onConflictDoNothing({ target: schema.talentMetrics.key });

    // is_current は 1 件だけ
    const current = await tx.select().from(schema.periods).where(eq(schema.periods.isCurrent, true));
    if (current.length === 0) {
      await tx.update(schema.periods).set({ isCurrent: true }).where(and(eq(schema.periods.id, period.id)));
    }

    // 今の期の担当表（同じ職制・会社・期の行があれば足さない）。一覧の職制・会社が無ければ止める
    const [currentPeriod] = await tx.select().from(schema.periods).where(eq(schema.periods.isCurrent, true));
    const shokuseiIdOf = new Map((await tx.select().from(schema.shokusei)).map((s) => [s.code, s.id]));
    const companyIdNow = new Map((await tx.select().from(schema.companies)).map((c) => [c.name, c.id]));
    const existing = new Set(
      (await tx.select().from(schema.assignments).where(eq(schema.assignments.periodId, currentPeriod.id))).map(
        (a) => `${a.shokuseiId}:${a.companyId}`,
      ),
    );
    const assignmentValues = SEED_ASSIGNMENTS.flatMap(({ code, companies }) => {
      const shokuseiId = shokuseiIdOf.get(code);
      if (shokuseiId === undefined) throw new Error(`担当表の職制 ${code} がありません`);
      return companies.map((name) => {
        const companyId = companyIdNow.get(name);
        if (companyId === undefined) throw new Error(`担当表の会社 ${name} がありません`);
        return { shokuseiId, companyId, periodId: currentPeriod.id, startMonth: 1, endMonth: 6 };
      });
    }).filter((a) => !existing.has(`${a.shokuseiId}:${a.companyId}`));
    if (assignmentValues.length > 0) await tx.insert(schema.assignments).values(assignmentValues);
  });

  const counts = await Promise.all(
    (
      [
        ["periods", schema.periods],
        ["shokusei", schema.shokusei],
        ["shokusei_rates", schema.shokuseiRates],
        ["work_rules", schema.workRules],
        ["companies", schema.companies],
        ["brands", schema.brands],
        ["ratios", schema.ratios],
        ["assignments", schema.assignments],
        ["members", schema.members],
        ["talent_metrics", schema.talentMetrics],
      ] as const
    ).map(async ([name, table]) => `${name}=${(await db.select().from(table)).length}`),
  );
  console.log(`seed done: ${counts.join(" ")}`);
}

main()
  .then(() => closeDb())
  .catch(async (err) => {
    console.error(err instanceof Error ? err.message : err);
    await closeDb();
    process.exit(1);
  });
