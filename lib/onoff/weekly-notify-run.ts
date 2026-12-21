/**
 * 週次通知の実行（server only）。期日が今週の日曜までの未完了の手順（進行中の案件）を担当者ごとにまとめ、Slack の DM で送る。
 * 宛先は 担当者、または担当者未定なら担当区分に入っている人。今も入退社を使える（onoff.use）・アーカイブしていない人だけに送り、
 * それ以外の人と Slack ID（members.slack_user_id）の無い人は送らず結果（skipped）に出す。
 */
import "server-only";
import { and, asc, eq, lte } from "drizzle-orm";
import { db, schema } from "@/db/client";
import { todayJst } from "./dates";
import { endOfWeek } from "./schedule";
import { sendSlackDm } from "./slack";
import { buildWeeklyDigests, digestBlockReason } from "./weekly-notify";

export type WeeklyNotifyResult = {
  dryRun: boolean;
  today: string;
  sent: { name: string; count: number }[];
  skipped: { name: string; reason: string }[];
  failed: { name: string; error: string }[];
  preview?: { name: string; slack: boolean; text: string; lines: string[] }[];
};

export async function runWeeklyNotify(opts: { dryRun: boolean; homeUrl: string; token: string | undefined }): Promise<WeeklyNotifyResult> {
  const today = todayJst();
  const T = schema.hrCaseTasks;
  const C = schema.hrCases;
  const M = schema.members;
  const [tasks, members, teamMembers] = await Promise.all([
    db
      .select({ id: T.id, title: T.title, dueDate: T.dueDate, assigneeId: T.assigneeId, teamId: T.teamId, caseKind: C.kind, caseName: C.name })
      .from(T)
      .innerJoin(C, eq(C.id, T.caseId))
      .where(and(eq(T.status, "TODO"), eq(C.status, "ACTIVE"), lte(T.dueDate, endOfWeek(today))))
      .orderBy(asc(T.dueDate), asc(T.caseId), asc(T.sortOrder), asc(T.id)),
    db
      .select({ id: M.id, name: M.name, slackUserId: M.slackUserId, role: M.role, isAdmin: M.isAdmin, isOwner: M.isOwner, isBackoffice: M.isBackoffice, archivedAt: M.archivedAt })
      .from(M)
      .orderBy(asc(M.sortOrder), asc(M.id)),
    db.select().from(schema.hrTeamMembers),
  ]);
  const digests = buildWeeklyDigests(
    tasks.flatMap((t) => (t.dueDate ? [{ ...t, dueDate: t.dueDate }] : [])),
    members.map((m) => ({
      id: m.id,
      name: m.name,
      slackUserId: m.slackUserId,
      teamIds: new Set(teamMembers.filter((x) => x.memberId === m.id).map((x) => x.teamId)),
      blockedReason: digestBlockReason({ ...m, archived: m.archivedAt !== null }),
    })),
    today,
    opts.homeUrl,
  );
  const result: WeeklyNotifyResult = { dryRun: opts.dryRun, today: today.toISOString().slice(0, 10), sent: [], skipped: [], failed: [] };
  if (opts.dryRun) result.preview = digests.filter((d) => !d.blockedReason).map((d) => ({ name: d.name, slack: !!d.slackUserId, text: d.text, lines: d.lines }));
  for (const d of digests) {
    if (d.blockedReason) {
      result.skipped.push({ name: d.name, reason: d.blockedReason });
      continue;
    }
    if (!d.slackUserId) {
      result.skipped.push({ name: d.name, reason: "Slack ID が未登録" });
      continue;
    }
    if (opts.dryRun) continue;
    const r = await sendSlackDm(opts.token!, d.slackUserId, d.text, d.blocks);
    if (r.ok) result.sent.push({ name: d.name, count: d.lines.length });
    else result.failed.push({ name: d.name, error: r.error });
  }
  return result;
}
