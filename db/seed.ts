/**
 * 本番にも入れる初期データ（冪等。何回流しても件数は変わらない）。docs/spec.md §2 seed。
 *   期 1 / 職制 11 / 単価 11 / 会社 11 / 業態比率（5 業態 × 11 職制）/ メンバー 8 / タレント指標の定義 7
 * 既にある行は上書きしない（/admin で直した値を seed で戻さないため）。
 * 予算・担当表・プロジェクトは入れない（開発用は db/fixtures.ts）。
 * 必須 env：DATABASE_URL、SEED_INITIAL_PASSWORD（メンバーの初期パスワード）
 */
import { config } from "dotenv";
config({ path: ".env.local" });
config();

import { and, eq } from "drizzle-orm";
import { closeDb, db, schema } from "./client";
import type { BusinessType, MemberRole, TalentGranularity, TalentUnit, TalentVisibility } from "./schema";
import { hashPassword, validateNewPassword } from "../lib/auth";

export const SEED_PERIOD = {
  code: "2026H2",
  label: "2026 下期",
  startDate: "2026-10-01",
  endDate: "2027-03-31",
  isCurrent: true,
} as const;

export const SEED_SHOKUSEI: readonly { code: string; name: string }[] = [
  { code: "cr", name: "クリエイティブ" },
  { code: "pr", name: "PR" },
  { code: "ec", name: "EC・FC" },
  { code: "hr", name: "人事" },
  { code: "pdt", name: "プロダクト" },
  { code: "mk", name: "マーケティング" },
  { code: "cs", name: "CS" },
  { code: "acc", name: "経理・秘書" },
  { code: "sys", name: "システム" },
  { code: "con", name: "コンサルティング" },
  { code: "sales", name: "セールス" },
];

/** 社内外注の単価（仮、円/時）。他の職制に頼むときの合意金額の初期値にだけ使う（人件費は実際の給与の時給）。 */
export const SEED_HOURLY_RATE = 5000;

/**
 * 勤務ルール（時給と残業の割増の元）。2026 年度は 10:00〜18:00、2027 年度から 10:30〜18:00。
 * 休憩 1 時間・固定残業 11 時間/月・割増 1.25・夏期休暇 3 日・年末年始 12/29〜1/3。
 */
export const SEED_WORK_RULES = [
  { effectiveOn: "2026-04-01", startTime: "10:00", endTime: "18:00" },
  { effectiveOn: "2027-04-01", startTime: "10:30", endTime: "18:00" },
].map((r) => ({
  ...r,
  breakMinutes: 60,
  fixedOvertimeHours: "11",
  overtimePremium: "1.25",
  summerLeaveDays: 3,
  yearEndFrom: "12-29",
  yearEndTo: "01-03",
}));

/** 業態は仮。 */
export const SEED_COMPANIES: readonly { name: string; businessType: BusinessType }[] = [
  { name: "グループ", businessType: "other" },
  { name: "メビウス", businessType: "cosme" },
  { name: "バンプ", businessType: "other" },
  { name: "Provision", businessType: "other" },
  { name: "焼鶏S", businessType: "food" },
  { name: "マルゴット", businessType: "food" },
  { name: "きぬ川", businessType: "food" },
  { name: "カヌレ虓", businessType: "food" },
  { name: "カミーユ", businessType: "food" },
  { name: "テクベン", businessType: "other" },
  { name: "Less", businessType: "other" },
];

/**
 * 業態 × 職制の一般比率（design.md §4-2、すべて仮）。[ratio%, 媒体費%]。
 * 表に無い職制（プロダクト・セールス）と other は 0%。
 */
export const SEED_RATIOS: Record<Exclude<BusinessType, "other">, Record<string, [number, number]>> = {
  cosme: { mk: [19, 15], cr: [4, 0], pr: [1.5, 0], ec: [4, 0], cs: [2, 0], hr: [1, 0], acc: [1, 0], sys: [1, 0], con: [1, 0] },
  food: { mk: [2.5, 2], cr: [2, 0], pr: [0.5, 0], ec: [0.5, 0], cs: [0, 0], hr: [1.5, 0], acc: [1, 0], sys: [0.5, 0], con: [1, 0] },
  apparel: { mk: [7, 5], cr: [3, 0], pr: [1, 0], ec: [4, 0], cs: [1, 0], hr: [1, 0], acc: [1, 0], sys: [1, 0], con: [1, 0] },
  invest: { mk: [1, 1], cr: [0.5, 0], pr: [0.5, 0], ec: [0, 0], cs: [0.5, 0], hr: [1, 0], acc: [1, 0], sys: [0.5, 0], con: [1, 0] },
};

export const SEED_MEMBERS: readonly { name: string; role: MemberRole; isAdmin?: boolean }[] = [
  { name: "佐々木", role: "chief", isAdmin: true },
  { name: "山田", role: "member" },
  { name: "町田", role: "member" },
  { name: "柏木", role: "member" },
  { name: "中野", role: "member" },
  { name: "田邉", role: "member" },
  { name: "堀内", role: "member" },
  { name: "近岡", role: "member" },
];

/** タレント指標の定義（管理 → タレントで足す・直す・アーカイブできる）。 */
export const SEED_TALENT_METRICS: readonly {
  key: string;
  label: string;
  unit: TalentUnit;
  granularity: TalentGranularity;
  visibility: TalentVisibility;
  comparePrevious: boolean;
}[] = [
  { key: "review_360", label: "360評価", unit: "score", granularity: "half", visibility: "line", comparePrevious: false },
  { key: "dinner_attendance", label: "食事会の出席率", unit: "percent", granularity: "month", visibility: "line", comparePrevious: false },
  { key: "event_attendance", label: "イベントの出席率", unit: "percent", granularity: "month", visibility: "line", comparePrevious: false },
  { key: "bento_order", label: "お弁当の注文率", unit: "percent", granularity: "month", visibility: "line", comparePrevious: false },
  { key: "late_count", label: "遅刻回数", unit: "count", granularity: "month", visibility: "line", comparePrevious: true },
  { key: "overtime_hours", label: "残業時間", unit: "hours", granularity: "month", visibility: "line", comparePrevious: true },
  { key: "flex_ticket_count", label: "フレックスチケットの使用回数", unit: "count", granularity: "half", visibility: "line", comparePrevious: false },
  { key: "telework_ticket_count", label: "テレワークチケットの使用回数", unit: "count", granularity: "half", visibility: "line", comparePrevious: false },
  { key: "paid_leave_usage", label: "有休消化率", unit: "percent", granularity: "half", visibility: "line", comparePrevious: false },
  // 値はサンクスカードのシステムから出す予定
  { key: "thanks_sent_count", label: "ありがとうを送った回数", unit: "count", granularity: "month", visibility: "line", comparePrevious: true },
  { key: "thanks_received_count", label: "ありがとうを貰った回数", unit: "count", granularity: "month", visibility: "line", comparePrevious: true },
];

const BUSINESS_TYPES: readonly BusinessType[] = ["cosme", "food", "apparel", "invest", "other"];

function ratioFor(type: BusinessType, code: string): [number, number] {
  if (type === "other") return [0, 0];
  const row = SEED_RATIOS[type];
  return Object.hasOwn(row, code) ? row[code] : [0, 0];
}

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
      await tx.insert(schema.members).values({
        name: m.name,
        role: m.role,
        isAdmin: m.isAdmin ?? false,
        passwordHash: hashPassword(initialPassword),
        sortOrder: (i + 1) * 10,
      });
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
  });

  const counts = await Promise.all(
    (
      [
        ["periods", schema.periods],
        ["shokusei", schema.shokusei],
        ["shokusei_rates", schema.shokuseiRates],
        ["work_rules", schema.workRules],
        ["companies", schema.companies],
        ["ratios", schema.ratios],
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
