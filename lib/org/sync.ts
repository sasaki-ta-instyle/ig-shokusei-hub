/**
 * 組織図の読み込み：スプレッドシート「組織図」の 1 タブ → org_chart（1 行）。管理者が「読み直す」を押したときだけ動く。
 * Google には GridFetcher（lib/sheets/google-sheets.ts）越しにだけ触れる。テストやローカルの確認ではフィクスチャを返す fetcher を渡す。
 *
 * - 組織図の入れ替えと職制の色（"default" のままの職制だけ）の書き込みは 1 トランザクション
 * - fail-closed：読み込み元が無い・取得の失敗・読み取りの失敗（lib/org/chart.ts の OrgChartParseError）・書き込みの失敗のときは、
 *   前の組織図に触れず ok = false と error だけを書く（dryRun のときは何も書かない）
 * - メンバー・職制は作らない。職制のプロジェクト・PL・通知・会社DB には書かない
 */
import { and, eq, isNull } from "drizzle-orm";
import { activeEmployees } from "@/lib/members/scope";
import { db as defaultDb, schema, type DbClient } from "@/db/client";
import type { GridFetcher } from "@/lib/sheets/google-sheets";
import { ORG_COLOR_LABEL, SHOKUSEI_COLOR_DEFAULT } from "./colors";
import { parseOrgChart, pickOrgTab, type OrgChart } from "./chart";
import { colorUpdatesFor, linkOrgChart } from "./link";

export const ORG_CHART_ID = 1;

export type OrgSyncResult =
  | {
      ok: true;
      dryRun: boolean;
      title: string;
      divisions: number;
      units: number;
      people: number;
      /** 色を入れた職制（名前と色）。 */
      colored: { name: string; color: string }[];
      warnings: string[];
    }
  | { ok: false; dryRun: boolean; error: string };

/** 組織図に入っている人の数（いちばん上の人を含む）。 */
export function countPeople(chart: OrgChart): number {
  return chart.top.people.length + chart.divisions.reduce((n, d) => n + d.units.reduce((m, u) => m + u.people.length, 0), 0);
}

export async function syncOrgChart(
  fetcher: GridFetcher,
  opts: { dryRun?: boolean; now?: Date } = {},
  q: DbClient = defaultDb,
): Promise<OrgSyncResult> {
  const dryRun = opts.dryRun === true;
  const now = opts.now ?? new Date();
  const [source] = await q.select().from(schema.orgChart).where(eq(schema.orgChart.id, ORG_CHART_ID));
  if (!source?.spreadsheetId) return { ok: false, dryRun, error: "組織図のスプレッドシートが設定されていません" };

  const fail = async (error: string): Promise<OrgSyncResult> => {
    if (!dryRun) {
      await q.update(schema.orgChart).set({ syncedAt: now, ok: false, error }).where(eq(schema.orgChart.id, ORG_CHART_ID));
    }
    return { ok: false, dryRun, error };
  };

  let fetched: Awaited<ReturnType<GridFetcher>>;
  let parsed: ReturnType<typeof parseOrgChart>;
  try {
    fetched = await fetcher(source.spreadsheetId, (tabs) => pickOrgTab(tabs, source.sheetGid));
    parsed = parseOrgChart(fetched.sheet);
  } catch (err) {
    return fail(err instanceof Error ? err.message : String(err));
  }

  const [members, shokusei] = await Promise.all([
    // 組織図に結びつけるのは社員だけ（外部の人の名前が組織図に一致しても結ばない）
    q.select({ id: schema.members.id, name: schema.members.name }).from(schema.members).where(activeEmployees()),
    q
      .select({ id: schema.shokusei.id, code: schema.shokusei.code, name: schema.shokusei.name, color: schema.shokusei.color })
      .from(schema.shokusei)
      .where(isNull(schema.shokusei.archivedAt)),
  ]);
  const { warnings: parseWarnings, ...chartOnly } = parsed;
  const linked = linkOrgChart(chartOnly, members, shokusei);
  const warnings = [...parseWarnings];
  if (linked.unmatchedUnits.length > 0) warnings.push(`職制ハブに無い職制（色・リンクなしで出します）：${linked.unmatchedUnits.join("、")}`);
  const updates = colorUpdatesFor(linked.chart, shokusei);
  const nameOf = new Map(shokusei.map((s) => [s.id, s.name] as const));
  const colored = updates.map((u) => ({ name: nameOf.get(u.id) ?? String(u.id), color: ORG_COLOR_LABEL[u.color] }));
  const summary = {
    ok: true as const,
    dryRun,
    title: fetched.title,
    divisions: linked.chart.divisions.length,
    units: linked.chart.divisions.reduce((n, d) => n + d.units.length, 0),
    people: countPeople(linked.chart),
    colored,
    warnings,
  };
  if (dryRun) return summary;

  try {
    await q.transaction(async (tx) => {
      await tx
        .update(schema.orgChart)
        .set({ chart: linked.chart, sheetTitle: fetched.title, syncedAt: now, ok: true, error: null, lastOkAt: now, warnings })
        .where(eq(schema.orgChart.id, ORG_CHART_ID));
      for (const u of updates) {
        // 読んでから書くまでに手で色を選ばれたら、そちらを残す
        await tx
          .update(schema.shokusei)
          .set({ color: u.color })
          .where(and(eq(schema.shokusei.id, u.id), eq(schema.shokusei.color, SHOKUSEI_COLOR_DEFAULT)));
      }
    });
  } catch (err) {
    console.error("[org-sync] 書き込みに失敗", err);
    return fail(`組織図の書き込みに失敗しました（${err instanceof Error ? err.message.slice(0, 200) : "不明なエラー"}）`);
  }
  return summary;
}

/** 画面が読むもの。読み込み元が無ければ null。 */
export async function loadOrgChart(q: DbClient = defaultDb) {
  const [row] = await q.select().from(schema.orgChart).where(eq(schema.orgChart.id, ORG_CHART_ID));
  if (!row) return null;
  return {
    ...row,
    chart: (row.chart ?? null) as OrgChart | null,
    warnings: Array.isArray(row.warnings) ? (row.warnings as unknown[]).filter((w): w is string => typeof w === "string") : [],
  };
}
