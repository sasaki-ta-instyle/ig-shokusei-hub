/**
 * 職制ハブのインフラとサービスのつながりの読み込み（server only）。判定は lib/onoff/infra-accounts.ts の純関数。
 * 「今日効いている」は PL と同じく、名前ごとに今日までの最新の行で額が 0 でないもの（lib/pl/wage.ts の perHeadItemsOn）。
 * 職制インフラ・主な職制は、アーカイブしていない職制のものだけ。
 */
import "server-only";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { schema } from "@/db/client";
import { todayIso } from "@/lib/dates";
import { perHeadItemsOn, type PerHeadCost } from "@/lib/pl/wage";
import { TOOL_PRESETS } from "@/lib/pl/tool-presets";
import { expectedFromInfra, infraLinkMap, missingAccounts, type InfraReason, type InfraUses, type MissingLine, type ServiceLinks } from "./infra-accounts";
import type { Q } from "./store";

const S = schema.hrServices;
const SI = schema.hrServiceInfra;
const SS = schema.hrServiceShokusei;
const M = schema.members;
const P = schema.hrPeople;

/** 今日効いている名前（額が 0 でない）。 */
const namesOn = (rows: readonly PerHeadCost[], today: string) => perHeadItemsOn(rows, today).map((r) => r.name);

export type ServiceLinksRow = ServiceLinks & { name: string; infraNames: string[] };

/** サービスの設定（すべてのサービス。使っていないものも）とインフラの名前のつながり。 */
export async function loadServiceLinks(q: Q): Promise<{ services: ServiceLinksRow[]; links: Map<string, number>; activeIds: Set<number>; order: number[] }> {
  const [services, infra, shokusei] = await Promise.all([
    q.select({ id: S.id, name: S.name, active: S.active, defaultOnJoin: S.defaultOnJoin }).from(S).orderBy(asc(S.sortOrder), asc(S.id)),
    q.select({ infraName: SI.infraName, serviceId: SI.serviceId }).from(SI).orderBy(asc(SI.infraName)),
    q.select({ serviceId: SS.serviceId, shokuseiId: SS.shokuseiId }).from(SS),
  ]);
  const byService = new Map<number, number[]>();
  for (const r of shokusei) byService.set(r.serviceId, [...(byService.get(r.serviceId) ?? []), r.shokuseiId]);
  return {
    services: services.map((s) => ({ ...s, shokuseiIds: byService.get(s.id) ?? [], infraNames: infra.filter((x) => x.serviceId === s.id).map((x) => x.infraName) })),
    links: infraLinkMap(infra),
    activeIds: new Set(services.filter((s) => s.active).map((s) => s.id)),
    order: services.map((s) => s.id),
  };
}

/** 共通のツール（1 人あたりの費用）のうち今日効いている名前。 */
export async function loadCommonTools(q: Q, today = todayIso()): Promise<string[]> {
  const T = schema.perHeadCosts;
  return namesOn(await q.select({ name: T.name, effectiveOn: T.effectiveOn, monthlyAmount: T.monthlyAmount }).from(T), today);
}

export type MemberInfra = { personal: string[]; shokusei: { id: number; name: string; tools: string[] }[]; primary: { id: number; name: string } | null };

/** メンバーごとの個人のツール・いる職制（主・兼務）の職制インフラ・主な職制。 */
export async function loadMemberInfra(q: Q, memberIds: readonly number[], today = todayIso()): Promise<Map<number, MemberInfra>> {
  const out = new Map<number, MemberInfra>();
  if (!memberIds.length) return out;
  const MT = schema.memberTools;
  const ST = schema.shokuseiTools;
  const K = schema.shokusei;
  const ids = [...memberIds];
  const [members, extra, tools, shokuseiRows] = await Promise.all([
    q.select({ id: M.id, primary: M.primaryShokuseiId }).from(M).where(inArray(M.id, ids)),
    q.select({ memberId: schema.memberShokusei.memberId, shokuseiId: schema.memberShokusei.shokuseiId }).from(schema.memberShokusei).where(inArray(schema.memberShokusei.memberId, ids)),
    q.select({ memberId: MT.memberId, name: MT.name, effectiveOn: MT.effectiveOn, monthlyAmount: MT.monthlyAmount }).from(MT).where(inArray(MT.memberId, ids)),
    q.select({ id: K.id, name: K.name }).from(K).where(isNull(K.archivedAt)).orderBy(asc(K.sortOrder), asc(K.id)),
  ]);
  const live = new Map(shokuseiRows.map((s) => [s.id, s.name]));
  const shokuseiTools = live.size
    ? await q.select({ shokuseiId: ST.shokuseiId, name: ST.name, effectiveOn: ST.effectiveOn, monthlyAmount: ST.monthlyAmount }).from(ST).where(inArray(ST.shokuseiId, [...live.keys()]))
    : [];
  const toolsByShokusei = new Map<number, string[]>();
  for (const id of live.keys()) toolsByShokusei.set(id, namesOn(shokuseiTools.filter((t) => t.shokuseiId === id), today));
  for (const m of members) {
    const sids = [...new Set([m.primary, ...extra.filter((x) => x.memberId === m.id).map((x) => x.shokuseiId)])].filter(
      (id): id is number => id !== null && live.has(id),
    );
    out.set(m.id, {
      personal: namesOn(tools.filter((t) => t.memberId === m.id), today),
      shokusei: sids.map((id) => ({ id, name: live.get(id)!, tools: toolsByShokusei.get(id) ?? [] })),
      primary: m.primary !== null && live.has(m.primary) ? { id: m.primary, name: live.get(m.primary)! } : null,
    });
  }
  return out;
}

export function usesOf(common: readonly string[], m: MemberInfra | undefined): InfraUses {
  return { common, personal: m?.personal ?? [], shokusei: (m?.shokusei ?? []).map((s) => ({ shokusei: s.name, tools: s.tools })) };
}

/** サービスの設定で選べるインフラの名前（今ある名前すべて＋よく使うツール＋付いている名前）と、その種類。 */
export async function loadInfraNameOptions(q: Q): Promise<{ name: string; kinds: string[] }[]> {
  const kinds = new Map<string, Set<string>>();
  const add = (name: string, kind: string) => {
    const n = name.trim();
    if (!n) return;
    if (!kinds.has(n)) kinds.set(n, new Set());
    kinds.get(n)!.add(kind);
  };
  // サービスの保存（トランザクション）からも呼ぶので 1 つずつ
  const ph = await q.selectDistinct({ name: schema.perHeadCosts.name }).from(schema.perHeadCosts);
  const mt = await q.selectDistinct({ name: schema.memberTools.name }).from(schema.memberTools);
  const st = await q.selectDistinct({ name: schema.shokuseiTools.name }).from(schema.shokuseiTools);
  const linked = await q.select({ name: SI.infraName }).from(SI);
  for (const r of ph) add(r.name, "共通");
  for (const r of mt) add(r.name, "個人");
  for (const r of st) add(r.name, "職制");
  for (const t of TOOL_PRESETS) add(t.name, "よく使う");
  for (const r of linked) if (!kinds.has(r.name)) add(r.name, "今は登録なし");
  return [...kinds].map(([name, k]) => ({ name, kinds: [...k] })).sort((a, b) => a.name.localeCompare(b.name, "ja"));
}

export type MissingRow = MissingLine & { serviceName: string };

/** 作るアカウント（在籍中・アーカイブしていないメンバーにひも付いた社員）。 */
export async function loadMissingAccounts(q: Q, today = todayIso()): Promise<MissingRow[]> {
  const people = await q
    .select({ id: P.id, name: P.name, memberId: M.id, archivedAt: M.archivedAt })
    .from(P)
    .innerJoin(M, eq(M.id, P.memberId))
    .where(and(eq(P.status, "ACTIVE"), isNull(M.archivedAt)))
    .orderBy(asc(M.sortOrder), asc(M.id));
  if (!people.length) return [];
  const links = await loadServiceLinks(q);
  if (!links.links.size) return [];
  const [common, infra, accounts] = await Promise.all([
    loadCommonTools(q, today),
    loadMemberInfra(q, people.map((p) => p.memberId), today),
    q
      .select({ personId: schema.hrAccounts.personId, serviceId: schema.hrAccounts.serviceId })
      .from(schema.hrAccounts)
      .where(and(eq(schema.hrAccounts.status, "ACTIVE"), inArray(schema.hrAccounts.personId, people.map((p) => p.id)))),
  ]);
  const lines = missingAccounts({
    people: people.map((p) => ({
      personId: p.id,
      personName: p.name,
      personActive: true,
      memberArchived: p.archivedAt !== null,
      uses: usesOf(common, infra.get(p.memberId)),
      activeServiceIds: new Set(accounts.filter((a) => a.personId === p.id).map((a) => a.serviceId)),
    })),
    links: links.links,
    activeServiceIds: links.activeIds,
    serviceOrder: links.order,
  });
  const names = new Map(links.services.map((s) => [s.id, s.name]));
  return lines.map((l) => ({ ...l, serviceName: names.get(l.serviceId) ?? "" }));
}

/** サービスの設定の画面に出す、インフラの名前・職制の選択肢（ほかのサービスに付いているものは名前つき）。 */
export type ServiceFormLinks = {
  infraOptions: { name: string; kinds: string[]; otherService: string | null }[];
  infraNames: string[];
  shokuseiOptions: { id: number; name: string; otherServices: string[] }[];
  shokuseiIds: number[];
};

export async function loadServiceFormLinks(q: Q, serviceId: number | null): Promise<ServiceFormLinks> {
  const K = schema.shokusei;
  const [options, linked, picks, shokusei] = await Promise.all([
    loadInfraNameOptions(q),
    q.select({ name: SI.infraName, serviceId: SI.serviceId, serviceName: S.name }).from(SI).innerJoin(S, eq(S.id, SI.serviceId)),
    q.select({ serviceId: SS.serviceId, shokuseiId: SS.shokuseiId, serviceName: S.name }).from(SS).innerJoin(S, eq(S.id, SS.serviceId)),
    q.select({ id: K.id, name: K.name, archivedAt: K.archivedAt }).from(K).orderBy(asc(K.sortOrder), asc(K.id)),
  ]);
  const mine = picks.filter((p) => p.serviceId === serviceId).map((p) => p.shokuseiId);
  return {
    infraOptions: options.map((o) => {
      const l = linked.find((x) => x.name === o.name);
      return { ...o, otherService: l && l.serviceId !== serviceId ? l.serviceName : null };
    }),
    infraNames: linked.filter((x) => x.serviceId === serviceId).map((x) => x.name),
    shokuseiOptions: shokusei
      .filter((k) => k.archivedAt === null || mine.includes(k.id))
      .map((k) => ({ id: k.id, name: k.name, otherServices: picks.filter((p) => p.shokuseiId === k.id && p.serviceId !== serviceId).map((p) => p.serviceName) })),
    shokuseiIds: mine,
  };
}

/** 入社の登録で既定のチェックを出す材料（画面で lib/onoff/infra-accounts.ts の joinDefaults に渡す）。 */
export type JoinDefaultsData = {
  services: ServiceLinks[];
  /** メンバーにひも付いていない人：共通のツールだけ。 */
  common: [number, InfraReason[]][];
  /** 職制ハブにいる人（アーカイブしていないメンバーにひも付いた社員）。社員 id ごと。 */
  people: { personId: number; name: string; nameKana: string | null; company: string | null; department: string | null; employment: string | null; infra: [number, InfraReason[]][]; primary: { id: number; name: string } | null }[];
  /** 案件で選べる職制（アーカイブしていない）。 */
  shokusei: { id: number; name: string }[];
};

export async function loadJoinDefaults(q: Q, today = todayIso()): Promise<JoinDefaultsData> {
  const K = schema.shokusei;
  const [links, common, people, shokusei] = await Promise.all([
    loadServiceLinks(q),
    loadCommonTools(q, today),
    q
      .select({ personId: P.id, name: P.name, nameKana: P.nameKana, company: P.company, department: P.department, employment: P.employment, memberId: M.id })
      .from(P)
      .innerJoin(M, eq(M.id, P.memberId))
      .where(isNull(M.archivedAt))
      .orderBy(asc(M.sortOrder), asc(M.id)),
    q.select({ id: K.id, name: K.name }).from(K).where(isNull(K.archivedAt)).orderBy(asc(K.sortOrder), asc(K.id)),
  ]);
  const infra = await loadMemberInfra(q, people.map((p) => p.memberId), today);
  const expected = (uses: InfraUses) => [...expectedFromInfra(uses, links.links, links.activeIds)];
  return {
    services: links.services.map(({ id, active, defaultOnJoin, shokuseiIds }) => ({ id, active, defaultOnJoin, shokuseiIds })),
    common: expected(usesOf(common, undefined)),
    people: people.map(({ memberId, ...p }) => ({ ...p, infra: expected(usesOf(common, infra.get(memberId))), primary: infra.get(memberId)?.primary ?? null })),
    shokusei,
  };
}
