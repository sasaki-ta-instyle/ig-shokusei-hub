/**
 * 毎朝の Slack DM（職制ハブ全体の通知）の組み立て。純関数。
 * 通知の種類（入退社の手順・プロジェクト・タスク …）は 1 つずつ DigestProvider として lib/notify/providers/ に置き、
 * lib/notify/registry.ts の PROVIDERS に 1 行足すと、メッセージに節が 1 つ増える。
 * 1 人に 1 通。節は PROVIDERS の順、節の中は段の順（期限切れ → 今日まで → 3日後 → 7日後。lib/notify/reminder.ts）、同じ段なら sortKey 順。
 * 期限切れの行は赤丸と「期限切れ N日」、ほかの段は見出し（今日まで・3日後・7日後）の下に並べる。
 * 送らないもの（アーカイブ済みの人・その種類を受け取れない人・見られないプロジェクト）は落とし、理由を skipped に出す（名前は出さない）。
 */
import type { MemberRole } from "@/db/schema";
import { fmtDate, isoDate } from "@/lib/onoff/dates";
import { isYearEndHoliday, ruleOn, type WorkRule } from "@/lib/pl/wage";
import { isOffDay } from "@/lib/onoff/schedule";
import type { DueStage, NotifyDayFn } from "./reminder";

/** 通知を受け取りうるメンバー（アーカイブ済みも含めて渡し、ここで落とす）。 */
export type NotifyMember = {
  id: number;
  name: string;
  slackUserId: string | null;
  role: MemberRole;
  isAdmin: boolean;
  isOwner: boolean;
  isBackoffice: boolean;
  archived: boolean;
  /** 職制（主 ＋ 兼務）。 */
  shokuseiIds: readonly number[];
  /** 直属の上長（members.lead_member_id）。期限切れを上長にも知らせるときに使う。 */
  leadMemberId: number | null;
  /** 外部の人（members.is_external）。通知はどの種類も送らない（buildDigests が落とす）。無い = 社員。 */
  isExternal?: boolean;
};

/** 外部の人を落とすときの理由（dryRun の skipped に出る）。 */
export const EXTERNAL_SKIP_REASON = "外部の人には送らない";

export type DigestItem = {
  recipientMemberId: number;
  /** 同じものの重なりを消す鍵（節の中で一意。例 "project:12"）。主と職制長のように 2 つの理由で同じ人に当たっても 1 行だけ。 */
  key: string;
  /** 1 行の中身（Slack の記号は組み立てで逃がす）。 */
  line: string;
  url?: string;
  /** 段（期限切れ N日 / 今日まで / 3日後 / 7日後）。節の中はこの順に並べ、期限切れには赤丸を付ける。 */
  stage: DueStage;
  /** 並び（段のあと）。 */
  sortKey: string;
  /** この人が見てよいか（プロジェクトの非公開など）。無い = だれでもよい。false の行は送らず、名前を出さずに skipped に数だけ出す。 */
  visibleTo?: (m: NotifyMember) => boolean;
};

export type NotifyContext = {
  /** 今日（日本時間）の UTC 0 時。 */
  today: Date;
  /** 送る日か（勤務ルール込み）。7 日前・3 日前の繰り上げと、営業日の数え方に使う。 */
  isNotifyDay: NotifyDayFn;
  members: readonly NotifyMember[];
  /** アプリ内のパス（basePath なし）→ 絶対 URL。 */
  url: (path: string) => string;
};

export type DigestProvider = {
  key: string;
  /** 節の見出し。 */
  title: string;
  /** この種類を受け取れない理由（受け取れるなら null）。無い = だれでも受け取れる。 */
  blockReason?: (m: NotifyMember) => string | null;
  collect(ctx: NotifyContext): Promise<DigestItem[]>;
};

/** lines は Slack に出す形（段の見出し行を含む）。count は行（もの）の数、overdue はそのうち期限切れの数。 */
export type DigestSection = { key: string; title: string; lines: string[]; count: number; overdue: number };

export type Digest = {
  memberId: number;
  name: string;
  slackUserId: string | null;
  text: string;
  sections: DigestSection[];
  blocks: unknown[];
};

export type DigestSkip = { memberId: number; name: string; reason: string };

/** Slack の mrkdwn で意味を持つ & < > を逃がす。 */
export function slackEscape(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/**
 * 送る日か。土日・祝日と、勤務ルールの年末年始休暇（yearEndFrom〜yearEndTo）は送らない。
 * その日に効く勤務ルールが無ければ、年末年始休暇は無いものとして土日・祝日だけで決める。
 */
export function isNotifyDay(today: Date, rules: readonly WorkRule[]): boolean {
  if (isOffDay(today)) return false;
  const date = isoDate(today);
  const rule = ruleOn(rules, date);
  return !(rule && isYearEndHoliday(date, rule));
}

const MAX_LINES = 30;
/** Slack の section の text は 3000 字まで。見出しの分を残す。 */
const MAX_CHARS = 2800;

/**
 * 段の並び（0 = 期限切れ）と見出し。期限切れは行ごとに赤丸と日数を付けるので見出しなし。
 * open（期日の無いもの）は期限切れのすぐ後に見出しなしで並べる（期日の段の見出しの下に紛れないように）。
 */
function stageOrder(s: DueStage): number {
  switch (s.kind) {
    case "overdue":
      return 0;
    case "open":
      return 1;
    case "today":
      return 2;
    case "before":
      return s.days === 3 ? 3 : 4;
  }
}
const STAGE_HEADING = ["", "", "今日まで", "3日後", "7日後"] as const;

/** 見出し行か（行の数に入れない）。 */
const isHeading = (l: string) => l.startsWith("_");

function sectionText(s: DigestSection): string {
  // 閉じの * のすぐ後ろが全角の「（」だと Slack が太字にせず * がそのまま出るので、半角スペースを挟む
  const head = `*${slackEscape(s.title)}* （${s.count}件${s.overdue ? `・うち期限切れ ${s.overdue}件` : ""}）`;
  let body = "";
  let shown = 0;
  for (const l of s.lines) {
    if (shown >= MAX_LINES || head.length + body.length + l.length + 1 > MAX_CHARS) break;
    body += `\n${l}`;
    if (!isHeading(l)) shown++;
  }
  const rest = s.count - shown;
  return `${head}${body}${rest ? `\n…ほか ${rest}件` : ""}`;
}

/** 1 行の Slack の形。期限切れは赤丸と日数を前に付ける。リンクの URL も & < > を逃がす（クエリの & を Slack の記号と取り違えさせない）。 */
function itemLine(it: DigestItem): string {
  const body = it.url ? `<${slackEscape(it.url)}|${slackEscape(it.line)}>` : slackEscape(it.line);
  return it.stage.kind === "overdue" ? `:red_circle: *期限切れ ${it.stage.days}日*　${body}` : `• ${body}`;
}

/**
 * 節ごとの行を人ごとにまとめる。返すのは 行のある・送ってよい人の分だけ（members の順）と、落とした理由。
 */
export function buildDigests(
  sections: readonly { provider: Pick<DigestProvider, "key" | "title" | "blockReason">; items: readonly DigestItem[] }[],
  members: readonly NotifyMember[],
  today: Date,
  homeUrl: string,
): { digests: Digest[]; skipped: DigestSkip[] } {
  const byId = new Map(members.map((m) => [m.id, m]));
  const skipped = new Map<string, DigestSkip>();
  const hidden = new Map<string, { m: NotifyMember; title: string; n: number }>();
  const skip = (m: NotifyMember, reason: string) => skipped.set(`${m.id}\u0000${reason}`, { memberId: m.id, name: m.name, reason });
  /** memberId → 節 key → 行の key → item */
  const got = new Map<number, Map<string, Map<string, DigestItem>>>();

  for (const { provider, items } of sections) {
    for (const it of items) {
      const m = byId.get(it.recipientMemberId);
      if (!m) continue; // 宛先がメンバーにいない（消えた人）。送り先が無いので落とす
      if (m.archived) {
        skip(m, "アーカイブ済み");
        continue;
      }
      // 外部の人には Slack の DM を送らない（宛先の決まりで当たっても、ここで落とす）
      if (m.isExternal === true) {
        skip(m, EXTERNAL_SKIP_REASON);
        continue;
      }
      const blocked = provider.blockReason?.(m) ?? null;
      if (blocked) {
        skip(m, `${provider.title}：${blocked}`);
        continue;
      }
      if (it.visibleTo && !it.visibleTo(m)) {
        const k = `${m.id}\u0000${provider.key}`;
        const h = hidden.get(k) ?? { m, title: provider.title, n: 0 };
        h.n++;
        hidden.set(k, h);
        continue;
      }
      let per = got.get(m.id);
      if (!per) got.set(m.id, (per = new Map()));
      let sec = per.get(provider.key);
      if (!sec) per.set(provider.key, (sec = new Map()));
      if (!sec.has(it.key)) sec.set(it.key, it);
    }
  }
  for (const { m, title, n } of hidden.values()) skip(m, `${title}：見られないもの ${n}件は送らない`);

  const digests: Digest[] = [];
  for (const m of members) {
    const per = got.get(m.id);
    if (!per) continue;
    const secs: DigestSection[] = [];
    for (const { provider } of sections) {
      const sec = per.get(provider.key);
      if (!sec || secs.some((s) => s.key === provider.key)) continue;
      const items = [...sec.values()].sort((a, b) => stageOrder(a.stage) - stageOrder(b.stage) || (a.sortKey < b.sortKey ? -1 : a.sortKey > b.sortKey ? 1 : 0));
      const lines: string[] = [];
      let group = -1;
      for (const it of items) {
        const g = stageOrder(it.stage);
        if (g !== group && STAGE_HEADING[g]) lines.push(`_${STAGE_HEADING[g]}_`);
        group = g;
        lines.push(itemLine(it));
      }
      secs.push({ key: provider.key, title: provider.title, lines, count: items.length, overdue: items.filter((it) => it.stage.kind === "overdue").length });
    }
    if (!secs.length) continue;
    const total = secs.reduce((s, x) => s + x.count, 0);
    const overdue = secs.reduce((s, x) => s + x.overdue, 0);
    const text = `${fmtDate(today)}の確認：${total}件${overdue ? `（うち期限切れ ${overdue}件）` : ""}`;
    const blocks = [
      { type: "section", text: { type: "mrkdwn", text: `*${text}*` } },
      ...secs.map((s) => ({ type: "section", text: { type: "mrkdwn", text: sectionText(s) } })),
      {
        type: "actions",
        elements: [{ type: "button", text: { type: "plain_text", text: "職制ハブを開く", emoji: true }, url: homeUrl, style: "primary" }],
      },
    ];
    digests.push({ memberId: m.id, name: m.name, slackUserId: m.slackUserId, text, sections: secs, blocks });
  }
  return { digests, skipped: [...skipped.values()] };
}
