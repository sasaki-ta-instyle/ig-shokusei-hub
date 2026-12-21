/**
 * 週次の Slack DM の中身（ig-onoff の src/lib/weekly-notify.ts の組み立て部分）。純関数。
 * 担当者ごとに「期限切れ」と「今週が期日」の未完了の手順を送る。担当者未定の手順は、その担当区分に入っている全員に送る。
 * 送るのは lib/onoff/weekly-notify-run.ts（Slack は lib/onoff/slack.ts）。
 */
import type { HrCaseKind } from "@/db/schema";
import { fmtDate } from "./dates";

export type DigestTask = {
  id: number;
  title: string;
  dueDate: Date;
  assigneeId: number | null;
  teamId: number;
  caseKind: HrCaseKind;
  caseName: string;
};

export type DigestMember = { id: number; name: string; slackUserId: string | null; teamIds: ReadonlySet<number> };

export type Digest = {
  memberId: number;
  name: string;
  slackUserId: string | null;
  text: string;
  lines: string[];
  blocks: unknown[];
};

const MAX_LINES = 30;

/** tasks は 期日 ≤ 今週の日曜・未完了・進行中の案件のもの（期日順）。手順の無い人には作らない。 */
export function buildWeeklyDigests(tasks: readonly DigestTask[], members: readonly DigestMember[], today: Date, homeUrl: string): Digest[] {
  const out: Digest[] = [];
  for (const m of members) {
    const mine = tasks.filter((t) => t.assigneeId === m.id || (t.assigneeId === null && m.teamIds.has(t.teamId)));
    if (!mine.length) continue;
    const lines = mine.map((t) => {
      const overdue = t.dueDate < today;
      return `${overdue ? ":red_circle: " : "• "}${fmtDate(t.dueDate)}　${t.title}（${t.caseKind === "JOIN" ? "入社" : "退職"}・${t.caseName}）`;
    });
    const overdueCount = mine.filter((t) => t.dueDate < today).length;
    const text = `今週の入退社手続き：${mine.length}件${overdueCount ? `（うち期限切れ ${overdueCount}件）` : ""}`;
    const body = `${lines.slice(0, MAX_LINES).join("\n")}${lines.length > MAX_LINES ? `\n…ほか ${lines.length - MAX_LINES}件` : ""}`;
    const blocks = [
      { type: "section", text: { type: "mrkdwn", text: `*${text}*\n${body}` } },
      {
        type: "actions",
        elements: [{ type: "button", text: { type: "plain_text", text: "今週やることを開く", emoji: true }, url: homeUrl, style: "primary" }],
      },
    ];
    out.push({ memberId: m.id, name: m.name, slackUserId: m.slackUserId, text, lines, blocks });
  }
  return out;
}
