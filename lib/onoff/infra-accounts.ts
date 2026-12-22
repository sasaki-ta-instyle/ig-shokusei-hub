/**
 * 職制ハブのインフラ（共通のツール・個人のツール・職制インフラ）と入退社のサービスのつながり（純関数・DB 非依存）。
 * docs/onoff.md「入社の既定と作るアカウント」。
 *
 * - サービスにはインフラの名前を付ける（hr_service_infra。名前ごとに 1 つのサービス）
 * - 入社の既定（joinDefaults）＝ インフラから期待するサービス ＋「入社のときに最初から選ぶ」＋ 主な職制で選ぶサービス
 * - 作るアカウント（missingAccounts）＝ インフラから期待するサービス − 利用中のアカウント。旗・職制で選ぶサービスは入れない
 * - 使っていないサービス・名前の付いていないインフラ・アーカイブ済みのメンバーは何も期待しない（黙って既定に寄せない）
 */

/** 期待する理由。 */
export type InfraReason =
  | { kind: "common"; tool: string }
  | { kind: "personal"; tool: string }
  | { kind: "shokusei"; tool: string; shokusei: string }
  | { kind: "flag" }
  | { kind: "primaryShokusei"; shokusei: string };

/** 一人が今使っているインフラ（今日効いている・額が 0 でない名前）。 */
export type InfraUses = {
  /** 共通のツール（1 人あたりの費用）。全員に掛かる。 */
  common: readonly string[];
  /** 個人のツール（member_tools）。 */
  personal: readonly string[];
  /** その人のいる職制（主・兼務）の職制インフラ。 */
  shokusei: readonly { shokusei: string; tools: readonly string[] }[];
};

/** サービス側の設定。 */
export type ServiceLinks = {
  id: number;
  active: boolean;
  defaultOnJoin: boolean;
  /** この職制が主な職制の人は入社のときに選ぶ。 */
  shokuseiIds: readonly number[];
};

export function reasonLabel(r: InfraReason): string {
  switch (r.kind) {
    case "common":
      return `共通「${r.tool}」`;
    case "personal":
      return `個人のツール「${r.tool}」`;
    case "shokusei":
      return `職制「${r.shokusei}」のインフラ「${r.tool}」`;
    case "flag":
      return "入社のときに最初から選ぶ";
    case "primaryShokusei":
      return `職制「${r.shokusei}」`;
  }
}

/** インフラの名前 → サービス id（hr_service_infra の行から）。同じ名前が 2 つあれば止める（DB の一意制約と同じ）。 */
export function infraLinkMap(rows: readonly { infraName: string; serviceId: number }[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const r of rows) {
    if (out.has(r.infraName)) throw new Error(`infra-accounts: duplicate infra name ${r.infraName}`);
    out.set(r.infraName, r.serviceId);
  }
  return out;
}

function push(map: Map<number, InfraReason[]>, id: number, r: InfraReason) {
  const list = map.get(id);
  if (list) {
    if (!list.some((x) => reasonLabel(x) === reasonLabel(r))) list.push(r);
  } else map.set(id, [r]);
}

/**
 * インフラから期待するサービス（理由つき）。名前の付いていないインフラ・使っていないサービスは入れない。
 * activeServiceIds に無いサービス id はすべて使っていない扱い（知らない id を通さない）。
 */
export function expectedFromInfra(uses: InfraUses, links: ReadonlyMap<string, number>, activeServiceIds: ReadonlySet<number>): Map<number, InfraReason[]> {
  const out = new Map<number, InfraReason[]>();
  const add = (name: string, r: InfraReason) => {
    const id = links.get(name);
    if (id === undefined || !activeServiceIds.has(id)) return;
    push(out, id, r);
  };
  for (const tool of uses.common) add(tool, { kind: "common", tool });
  for (const tool of uses.personal) add(tool, { kind: "personal", tool });
  for (const s of uses.shokusei) for (const tool of s.tools) add(tool, { kind: "shokusei", tool, shokusei: s.shokusei });
  return out;
}

/**
 * 入社の案件で最初からチェックを入れるサービス（理由つき）。
 *  infra: expectedFromInfra の結果（メンバーにひも付いていない人なら共通のツールだけ）
 *  primaryShokusei: 主な職制（ひも付いたメンバーの主な職制、無ければ案件で選んだ職制、どちらも無ければ null）。兼務の職制は見ない
 * 会社・雇用区分の条件はここでは見ない（画面で serviceApplies と重ねる）。
 */
export function joinDefaults(input: {
  infra: ReadonlyMap<number, readonly InfraReason[]>;
  services: readonly ServiceLinks[];
  primaryShokusei: { id: number; name: string } | null;
}): Map<number, InfraReason[]> {
  const active = new Set(input.services.filter((s) => s.active).map((s) => s.id));
  const out = new Map<number, InfraReason[]>();
  for (const [id, reasons] of input.infra) if (active.has(id)) for (const r of reasons) push(out, id, r);
  for (const s of input.services) {
    if (!s.active) continue;
    if (s.defaultOnJoin) push(out, s.id, { kind: "flag" });
    if (input.primaryShokusei && s.shokuseiIds.includes(input.primaryShokusei.id)) push(out, s.id, { kind: "primaryShokusei", shokusei: input.primaryShokusei.name });
  }
  return out;
}

export type MissingPerson = {
  personId: number;
  personName: string;
  personActive: boolean;
  memberArchived: boolean;
  uses: InfraUses;
  /** 利用中（ACTIVE）のアカウントのサービス。 */
  activeServiceIds: ReadonlySet<number>;
};

export type MissingLine = { personId: number; personName: string; serviceId: number; reasons: InfraReason[] };

/**
 * 作るアカウント：在籍中でアーカイブしていないメンバーにひも付いた社員ごとに、インフラから期待するサービス − 利用中のアカウント。
 * 「入社のときに最初から選ぶ」・職制で選ぶサービスは入れない（インフラにだけ従う）。並びは people の順 → serviceOrder の順。
 */
export function missingAccounts(input: {
  people: readonly MissingPerson[];
  links: ReadonlyMap<string, number>;
  activeServiceIds: ReadonlySet<number>;
  serviceOrder: readonly number[];
}): MissingLine[] {
  const rank = new Map(input.serviceOrder.map((id, i) => [id, i]));
  const out: MissingLine[] = [];
  for (const p of input.people) {
    if (!p.personActive || p.memberArchived) continue;
    const expected = expectedFromInfra(p.uses, input.links, input.activeServiceIds);
    const lines = [...expected]
      .filter(([id]) => !p.activeServiceIds.has(id))
      .sort(([a], [b]) => (rank.get(a) ?? Number.MAX_SAFE_INTEGER) - (rank.get(b) ?? Number.MAX_SAFE_INTEGER) || a - b);
    for (const [serviceId, reasons] of lines) out.push({ personId: p.personId, personName: p.personName, serviceId, reasons });
  }
  return out;
}

/**
 * サービスに付けるインフラの名前の確かめ。ほかのサービスに付いている名前は取らない（先にそちらで外す）。
 * 返すのは問題の文言（無ければ null）。
 */
export function infraTakeoverError(
  names: readonly string[],
  serviceId: number | null,
  linked: ReadonlyMap<string, { serviceId: number; serviceName: string }>,
): string | null {
  const taken = names.flatMap((n) => {
    const l = linked.get(n);
    return l && l.serviceId !== serviceId ? [`「${n}」はサービス「${l.serviceName}」に付いています`] : [];
  });
  return taken.length ? `${taken.join("。")}。先にそちらのサービスで外してください` : null;
}
