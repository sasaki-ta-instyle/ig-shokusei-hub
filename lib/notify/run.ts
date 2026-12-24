/**
 * 毎朝の通知の実行（server only）。PROVIDERS ごとに行を集め、1 人 1 通にまとめて Slack の DM で送る。
 * 宛先は members.slack_user_id。空なら送るときにメールアドレスで Slack から引いて覚える（見つからなければ skipped）。
 * 種類ごとの読み込みが失敗したら、その種類は載せずに errors に出し、ほかの種類は送る。
 */
import "server-only";
import { and, asc, eq, isNull } from "drizzle-orm";
import { db, schema } from "@/db/client";
import { isoDate } from "@/lib/onoff/dates";
import { lookupSlackUserId, sendSlackDm } from "@/lib/slack";
import { buildDigests, isNotifyDay, type DigestItem, type DigestProvider, type NotifyMember } from "./digest";
import type { WorkRule } from "@/lib/pl/wage";
import { inNotifyOnly, NOT_IN_NOTIFY_ONLY } from "./only";
import { PROVIDERS } from "./registry";

export type NotifyResult = {
  dryRun: boolean;
  today: string;
  sent: { name: string; count: number }[];
  skipped: { name: string; reason: string }[];
  failed: { name: string; error: string }[];
  errors: { provider: string; error: string }[];
  preview?: { name: string; slack: boolean; text: string; sections: { title: string; lines: string[] }[] }[];
};

export async function runNotify(opts: {
  dryRun: boolean;
  today: Date;
  /** 勤務ルール（年末年始休暇。7 日前・3 日前の繰り上げと営業日の数え方に使う）。 */
  rules: readonly WorkRule[];
  url: (path: string) => string;
  token: string | undefined;
  /** 送る相手を絞るとき（lib/notify/only の parseNotifyOnly）。null なら全員。 */
  only?: ReadonlySet<string> | null;
  providers?: readonly DigestProvider[];
}): Promise<NotifyResult> {
  const M = schema.members;
  const [rows, extra] = await Promise.all([
    db
      .select({ id: M.id, name: M.name, email: M.email, slackUserId: M.slackUserId, role: M.role, isAdmin: M.isAdmin, isOwner: M.isOwner, isBackoffice: M.isBackoffice, primaryShokuseiId: M.primaryShokuseiId, leadMemberId: M.leadMemberId, archivedAt: M.archivedAt, isExternal: M.isExternal })
      .from(M)
      .orderBy(asc(M.sortOrder), asc(M.id)),
    db.select().from(schema.memberShokusei),
  ]);
  const members: NotifyMember[] = rows.map((m) => {
    const sids = new Set(extra.filter((x) => x.memberId === m.id).map((x) => x.shokuseiId));
    if (m.primaryShokuseiId !== null) sids.add(m.primaryShokuseiId);
    return { id: m.id, name: m.name, slackUserId: m.slackUserId, role: m.role, isAdmin: m.isAdmin, isOwner: m.isOwner, isBackoffice: m.isBackoffice, archived: m.archivedAt !== null, shokuseiIds: [...sids], leadMemberId: m.leadMemberId, isExternal: m.isExternal };
  });
  const ctx = { today: opts.today, isNotifyDay: (d: Date) => isNotifyDay(d, opts.rules), members, url: opts.url };
  const result: NotifyResult = { dryRun: opts.dryRun, today: isoDate(opts.today), sent: [], skipped: [], failed: [], errors: [] };
  const sections: { provider: DigestProvider; items: DigestItem[] }[] = [];
  for (const provider of opts.providers ?? PROVIDERS) {
    try {
      sections.push({ provider, items: await provider.collect(ctx) });
    } catch (err) {
      result.errors.push({ provider: provider.key, error: err instanceof Error ? err.message : String(err) });
    }
  }
  const built = buildDigests(sections, members, opts.today, opts.url("/"));
  result.skipped.push(...built.skipped.map((s) => ({ name: s.name, reason: s.reason })));
  const emailOf = new Map(rows.map((m) => [m.id, m.email]));
  const only = opts.only ?? null;
  const digests = built.digests.filter((d) => {
    if (inNotifyOnly(only, emailOf.get(d.memberId) ?? null)) return true;
    result.skipped.push({ name: d.name, reason: NOT_IN_NOTIFY_ONLY });
    return false;
  });
  if (opts.dryRun) result.preview = digests.map((d) => ({ name: d.name, slack: !!d.slackUserId, text: d.text, sections: d.sections.map((s) => ({ title: s.title, lines: s.lines })) }));
  for (const d of digests) {
    let slackUserId = d.slackUserId;
    if (!slackUserId && !opts.dryRun && opts.token) {
      const email = emailOf.get(d.memberId) ?? null;
      slackUserId = email ? await lookupSlackUserId(opts.token, email) : null;
      if (slackUserId) await db.update(M).set({ slackUserId }).where(and(eq(M.id, d.memberId), isNull(M.slackUserId)));
    }
    if (!slackUserId) {
      result.skipped.push({ name: d.name, reason: opts.dryRun ? "Slack ID が未登録（送るときにメールで引く）" : "Slack ID が見つからない" });
      continue;
    }
    if (opts.dryRun) continue;
    const r = await sendSlackDm(opts.token!, slackUserId, d.text, d.blocks);
    const count = d.sections.reduce((s, x) => s + x.count, 0);
    if (r.ok) result.sent.push({ name: d.name, count });
    else result.failed.push({ name: d.name, error: r.error });
  }
  return result;
}
