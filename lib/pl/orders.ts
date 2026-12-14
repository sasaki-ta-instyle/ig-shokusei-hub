/**
 * 社内外注（オーダー）の集計。
 * - 依頼元 = タスクが属するプロジェクトの職制（TaskIn.requesterShokuseiId）
 * - 受け手 = receiver_shokusei_id（null か依頼元と同じなら自職制内。お金は動かない）
 * - 検収済み（accepted_at あり）で支払い確定。未検収は依頼元の「約束済み」（中止したものは除く）
 */
import type { TaskIn } from "./types";

export function isInternalOrder(t: TaskIn): boolean {
  return t.receiverShokuseiId !== null && t.receiverShokuseiId !== t.requesterShokuseiId;
}

const amountOf = (t: TaskIn) => t.orderAmount ?? 0;

/** 社内売上：受け手としてその職制が受けた、検収済みのオーダー金額の合計。 */
export function internalSales(tasks: readonly TaskIn[], shokuseiId: number): number {
  return tasks
    .filter((t) => isInternalOrder(t) && t.receiverShokuseiId === shokuseiId && t.acceptedAt !== null)
    .reduce((s, t) => s + amountOf(t), 0);
}

/** 社内外注：依頼元としてその職制が他職制に頼んだ、検収済みのオーダー金額の合計。 */
export function internalOrders(tasks: readonly TaskIn[], shokuseiId: number): number {
  return tasks
    .filter((t) => isInternalOrder(t) && t.requesterShokuseiId === shokuseiId && t.acceptedAt !== null)
    .reduce((s, t) => s + amountOf(t), 0);
}

/** 社内外注の約束済み：依頼元として頼んだが、まだ検収していない金額の合計（中止したものは除く）。 */
export function internalOrdersCommitted(tasks: readonly TaskIn[], shokuseiId: number): number {
  return tasks
    .filter((t) => isInternalOrder(t) && t.requesterShokuseiId === shokuseiId && t.acceptedAt === null && !t.canceled)
    .reduce((s, t) => s + amountOf(t), 0);
}

// ─── 再依頼（2 次受け・3 次受け）とプロジェクト内のお金の流れ ─────────────

/**
 * 依頼元の職制。
 * - プロジェクトのタスクを他職制に頼む（1 段目）：依頼元 = プロジェクトの職制（元請け）
 * - 受けたオーダーの一部をさらに別の職制に頼む（再依頼）：依頼元 = 親タスクの受け手
 * 再依頼の親は必ずオーダー（receiver あり）なので、親の受け手があればそれ、無ければプロジェクトの職制。
 */
export function requesterOf(projectShokuseiId: number, parentReceiverShokuseiId: number | null): number {
  return parentReceiverShokuseiId ?? projectShokuseiId;
}

/** 「2 次受け」などの立場の名前（元請け = 1 次）。 */
export function tierLabel(tier: number): string {
  return tier <= 1 ? "元請け" : `${tier} 次受け`;
}

/** プロジェクトのタスク（お金の流れに要る列だけ）。 */
export type FlowTaskIn = {
  id: number;
  parentTaskId: number | null;
  receiverShokuseiId: number | null;
  orderAmount: number | null;
  acceptedAt: string | null;
  canceled: boolean;
};

/** 依頼 1 本。tier = 受け手が何次受けか（元請け = 1 次、元請けから頼まれた職制 = 2 次、その再依頼 = 3 次…）。 */
export type FlowEdge = {
  taskId: number;
  parentTaskId: number | null;
  tier: number;
  requesterShokuseiId: number;
  receiverShokuseiId: number;
  amount: number | null;
  accepted: boolean;
  canceled: boolean;
};

/** 職制ごとのこのプロジェクトでの受け・出し（検収済み = PL の実績、未検収 = 約束済み）。 */
export type FlowParty = {
  shokuseiId: number;
  /** いちばん浅い立場（1 = 元請け）。null = 依頼の線に乗らず、ログだけある職制。 */
  tier: number | null;
  receivedAccepted: number;
  receivedOpen: number;
  orderedAccepted: number;
  orderedOpen: number;
  /** 承認済みログの人件費（呼ぶ側が渡したもの）。 */
  laborCost: number;
  /** 受けた（検収済み）− 頼んだ（検収済み）− 人件費。元請けは予算から出すので多くはマイナス。 */
  net: number;
};

export type ProjectOrderFlow = { edges: FlowEdge[]; parties: FlowParty[] };

const MAX_TIER = 20;

/**
 * プロジェクト内の依頼の木を、依頼 1 本ずつ（edges）と職制ごとの集計（parties）にする。
 * 中止した依頼は edges には残す（canceled）が、金額には数えない。
 */
export function projectOrderFlow(
  projectShokuseiId: number,
  tasks: readonly FlowTaskIn[],
  laborByShokusei: ReadonlyMap<number, number> = new Map(),
): ProjectOrderFlow {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const tierCache = new Map<number, number>();
  const tierOf = (t: FlowTaskIn, depth = 0): number => {
    const hit = tierCache.get(t.id);
    if (hit !== undefined) return hit;
    if (depth > MAX_TIER) throw new Error(`projectOrderFlow: task ${t.id} の再依頼が深すぎます（循環の疑い）`);
    const parent = t.parentTaskId !== null ? byId.get(t.parentTaskId) : undefined;
    const tier = parent && parent.receiverShokuseiId !== null ? tierOf(parent, depth + 1) + 1 : 2;
    tierCache.set(t.id, tier);
    return tier;
  };

  const edges: FlowEdge[] = [];
  for (const t of tasks) {
    if (t.receiverShokuseiId === null) continue;
    const parent = t.parentTaskId !== null ? byId.get(t.parentTaskId) : undefined;
    const requester = requesterOf(projectShokuseiId, parent?.receiverShokuseiId ?? null);
    if (requester === t.receiverShokuseiId) continue; // 自職制内（お金は動かない）
    edges.push({
      taskId: t.id,
      parentTaskId: t.parentTaskId,
      tier: tierOf(t),
      requesterShokuseiId: requester,
      receiverShokuseiId: t.receiverShokuseiId,
      amount: t.orderAmount,
      accepted: t.acceptedAt !== null,
      canceled: t.canceled,
    });
  }

  const parties = new Map<number, FlowParty>();
  const party = (id: number, tier: number | null) => {
    const p = parties.get(id) ?? {
      shokuseiId: id,
      tier,
      receivedAccepted: 0,
      receivedOpen: 0,
      orderedAccepted: 0,
      orderedOpen: 0,
      laborCost: 0,
      net: 0,
    };
    if (tier !== null) p.tier = p.tier === null ? tier : Math.min(p.tier, tier);
    parties.set(id, p);
    return p;
  };
  party(projectShokuseiId, 1);
  for (const e of edges) {
    const req = party(e.requesterShokuseiId, e.tier - 1);
    const rec = party(e.receiverShokuseiId, e.tier);
    if (e.canceled && !e.accepted) continue;
    const amount = e.amount ?? 0;
    if (e.accepted) {
      req.orderedAccepted += amount;
      rec.receivedAccepted += amount;
    } else {
      req.orderedOpen += amount;
      rec.receivedOpen += amount;
    }
  }
  for (const [id, labor] of laborByShokusei) party(id, null).laborCost += labor;
  for (const p of parties.values()) p.net = p.receivedAccepted - p.orderedAccepted - p.laborCost;
  const rank = (t: number | null) => t ?? Number.MAX_SAFE_INTEGER;
  const order = [...parties.values()].sort((a, b) => rank(a.tier) - rank(b.tier) || a.shokuseiId - b.shokuseiId);
  return { edges, parties: order };
}

/**
 * 受けた額を、見込み時間の比で分ける（上から割る）。parts[0] は受けた職制の自分の分で、端数と残りを持つ。
 * 他の分は 円未満を切り捨て。見込みが全部 0 なら全額を自分の分にする。
 * 例：50 万を EC 10h・PR 20h・CR 5h で分ける → PR 285,714 / CR 71,428 / EC 142,858。
 */
export function splitByHours(total: number, hours: readonly number[]): number[] {
  if (!Number.isInteger(total) || total < 0) throw new Error(`splitByHours: total must be a non-negative integer (${total})`);
  if (hours.length === 0) throw new Error("splitByHours: needs at least the receiver's own part");
  if (hours.some((h) => !Number.isFinite(h) || h < 0)) throw new Error("splitByHours: hours must be non-negative");
  const sum = hours.reduce((a, b) => a + b, 0);
  if (sum === 0) return hours.map((_, i) => (i === 0 ? total : 0));
  const others = hours.slice(1).map((h) => Math.floor((total * h) / sum));
  return [total - others.reduce((a, b) => a + b, 0), ...others];
}
