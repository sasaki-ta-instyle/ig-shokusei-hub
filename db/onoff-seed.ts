/**
 * 入退社（/onoff）の初期データ：担当区分 5 つと手順ひな形（db/onoff-seed-data.ts）。開発・検証用（ローカル）。
 * 担当区分とひな形は hr_teams が空のときだけ入れる（1 度入れたら何もしない。管理画面で直した内容を戻さない）。
 * 職制ハブの手順（HUB_TEMPLATES）は、同じ input_key のひな形が無いときだけ足す（あとから入った手順を既存の環境にも入れるため）。1 トランザクション。
 * 個人のデータ（社員・案件・アカウント）は入れない。NODE_ENV=production では止める。
 *   pnpm onoff:seed
 */
import { config } from "dotenv";
config({ path: ".env.local" });
config();

import { count, eq } from "drizzle-orm";
import { closeDb, db, schema } from "./client";
import { HUB_TEMPLATES, TEMPLATES, type TemplateSeed } from "./onoff-seed-data";

const TEAMS = [
  { key: "hr", name: "人事" },
  { key: "labor", name: "労務" },
  { key: "ga", name: "総務" },
  { key: "it", name: "情シス" },
  { key: "creative", name: "CR" },
];

async function main() {
  if (process.env.NODE_ENV === "production") throw new Error("onoff:seed は本番では使えません（担当区分・ひな形は管理画面で作ってください）");
  const result = await db.transaction(async (tx) => {
    const out = { teams: 0, templates: 0, hub: 0 };
    const [{ n }] = await tx.select({ n: count() }).from(schema.hrTeams);
    if (n === 0) {
      const inserted = await tx
        .insert(schema.hrTeams)
        .values(TEAMS.map((t, i) => ({ ...t, sortOrder: i })))
        .returning({ id: schema.hrTeams.id });
      out.teams = inserted.length;
    }
    const teams = await tx.select({ id: schema.hrTeams.id, key: schema.hrTeams.key }).from(schema.hrTeams);
    const teamId = new Map(teams.map((t) => [t.key, t.id]));
    const row = (t: TemplateSeed, sortOrder: number) => {
      const id = teamId.get(t.team);
      if (!id) throw new Error(`unknown team: ${t.team}（${t.key}）`);
      return {
        kind: t.kind,
        teamId: id,
        timing: t.timing,
        category: t.category ?? null,
        title: t.title,
        doneCondition: t.doneCondition ?? null,
        anchor: t.anchor,
        offsetDays: t.offsetDays,
        businessDays: t.businessDays ?? false,
        employments: t.employments ?? [],
        companies: t.companies ?? [],
        inputKey: t.inputKey ?? null,
        note: t.note ?? null,
        sortOrder,
        active: t.active ?? true,
      };
    };
    if (out.teams > 0) {
      await tx.insert(schema.hrTaskTemplates).values(TEMPLATES.map((t, i) => row(t, (i + 1) * 10)));
      out.templates = TEMPLATES.length;
    }
    for (const [i, t] of HUB_TEMPLATES.entries()) {
      const [have] = await tx.select({ id: schema.hrTaskTemplates.id }).from(schema.hrTaskTemplates).where(eq(schema.hrTaskTemplates.inputKey, t.inputKey!));
      if (have) continue;
      await tx.insert(schema.hrTaskTemplates).values(row(t, (TEMPLATES.length + i + 1) * 10));
      out.hub++;
    }
    return out;
  });
  console.log(`入れました：担当区分 ${result.teams}・手順ひな形 ${result.templates}・職制ハブの手順 ${result.hub}（0 はもうあるので入れていない）`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => closeDb());
