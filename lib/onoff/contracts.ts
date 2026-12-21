/**
 * 契約ごとの一覧・まとめて入れる（画面の表 / CSV）の純関数（ig-onoff の src/lib/contracts.ts から DB を外したもの）。
 */
import type { HrService, HrTeam } from "@/db/schema";
import { daysUntil, monthlyCost } from "./accounts";
import { normHeader as norm } from "./csv";
import { isoDate, parseLooseDate } from "./dates";
import { CsvFormatError } from "./types";

/** 契約ごとの一覧の 1 行。 */
export type ContractRow = {
  s: HrService & { team: HrTeam };
  active: number;
  stopped: number;
  /** 契約数 − 使っている数（利用中＋停止中）。契約数が無ければ null。マイナスは超過。 */
  free: number | null;
  monthly: number | null;
  yearly: number | null;
  daysLeft: number | null;
};

/** services は使っているサービスを表示順で。更新日の近い順に並べ替える（更新日が無いものは後ろ、その中は表示順）。 */
export function contractRows(
  services: (HrService & { team: HrTeam })[],
  count: (serviceId: number, status: "ACTIVE" | "STOPPED") => number,
  today: Date,
): ContractRow[] {
  const rows = services.map((s) => {
    const active = count(s.id, "ACTIVE");
    const stopped = count(s.id, "STOPPED");
    const monthly = monthlyCost(s, active);
    return {
      s,
      active,
      stopped,
      free: s.seatLimit != null ? s.seatLimit - active - stopped : null,
      monthly,
      yearly: monthly != null ? monthly * 12 : null,
      daysLeft: s.renewalDate ? daysUntil(s.renewalDate, today) : null,
    };
  });
  return rows.sort((a, b) => (a.daysLeft ?? Infinity) - (b.daysLeft ?? Infinity));
}

export function contractCsv(rows: ContractRow[]) {
  return [
    ["サービス", "担当区分", "支払い", "更新日", "更新まで（日）", "契約数", "利用中", "停止中", "空き（マイナスは超過）", "1アカウントの月額", "固定の月額", "月額（概算）", "年額（概算）", "棚卸し日", "対象の会社", "メモ"],
    ...rows.map((r) => [
      r.s.name,
      r.s.team.name,
      r.s.billing,
      isoDate(r.s.renewalDate),
      r.daysLeft,
      r.s.seatLimit,
      r.active,
      r.stopped,
      r.free,
      r.s.unitPrice,
      r.s.fixedPrice,
      r.monthly,
      r.yearly,
      isoDate(r.s.checkedAt),
      r.s.companies.join("・"),
      r.s.note,
    ]),
  ];
}

// ── まとめて入れる（画面の表 / CSV） ─────────────────────────

export type ContractInput = {
  billing: string | null;
  renewalDate: Date | null;
  seatLimit: number | null;
  unitPrice: number | null;
  fixedPrice: number | null;
  checkedAt: Date | null;
};
export const CONTRACT_LABELS: Record<keyof ContractInput, string> = {
  billing: "支払い",
  renewalDate: "更新日",
  seatLimit: "契約数",
  unitPrice: "1アカウントの月額",
  fixedPrice: "固定の月額",
  checkedAt: "棚卸し日",
};
export const BILLINGS = ["月払い", "年払い"] as const;
const CONTRACT_KEYS = Object.keys(CONTRACT_LABELS) as (keyof ContractInput)[];
const isDateKey = (k: keyof ContractInput) => k === "renewalDate" || k === "checkedAt";
const show = (k: keyof ContractInput, v: unknown) => (v == null || v === "" ? "なし" : isDateKey(k) ? isoDate(v as Date) : String(v));

export type ContractChange = { service: HrService; diff: (keyof ContractInput)[]; summary: string; data: Partial<ContractInput> };

/** 変わった項目だけを拾う（保存はしない）。 */
export function diffContracts(services: HrService[], inputs: Map<number, Partial<ContractInput>>): ContractChange[] {
  const out: ContractChange[] = [];
  for (const s of services) {
    const input = inputs.get(s.id);
    if (!input) continue;
    const diff = CONTRACT_KEYS.filter((k) => {
      if (!Object.hasOwn(input, k)) return false;
      const a = s[k];
      const b = input[k];
      return isDateKey(k) ? isoDate(a as Date | null) !== isoDate(b as Date | null) : (a ?? null) !== (b ?? null);
    });
    if (!diff.length) continue;
    const summary = diff.map((k) => `${CONTRACT_LABELS[k]} ${show(k, s[k])} → ${show(k, input[k])}`).join("、");
    out.push({ service: s, diff, summary, data: Object.fromEntries(diff.map((k) => [k, input[k] ?? null])) as Partial<ContractInput> });
  }
  return out;
}

const num = (v: string) => {
  const t = v.replace(/[,，円¥￥\s]/g, "");
  if (!t) return undefined;
  const n = Number(t);
  return Number.isFinite(n) ? Math.round(n) : NaN;
};

/**
 * 契約一覧 CSV（contractCsv の形）を読む。サービスは名前で探す。空欄のセルは今の値を残す。
 * 読む列：支払い（月払い / 年払い）・更新日・契約数・1アカウントの月額・固定の月額・棚卸し日。
 */
export function parseContractCsv(rows: string[][], services: HrService[]): { inputs: Map<number, Partial<ContractInput>>; skipped: string[] } {
  const hIdx = rows.findIndex((r) => r.some((c) => norm(c) === "サービス"));
  if (hIdx < 0) throw new CsvFormatError("見出しに「サービス」の列が見つかりません");
  const col = (label: string) => rows[hIdx].findIndex((c) => norm(c) === norm(label));
  const c = {
    name: col("サービス"),
    billing: col("支払い"),
    renewalDate: col("更新日"),
    seatLimit: col("契約数"),
    unitPrice: col("1アカウントの月額"),
    fixedPrice: col("固定の月額"),
    checkedAt: col("棚卸し日"),
  };
  const inputs = new Map<number, Partial<ContractInput>>();
  const skipped: string[] = [];
  for (const [i, r] of rows.slice(hIdx + 1).entries()) {
    const line = `${hIdx + i + 2}行目`;
    const name = (r[c.name] ?? "").trim();
    if (!name) continue;
    const s = services.find((x) => norm(x.name) === norm(name));
    if (!s) {
      skipped.push(`${line}: サービス「${name}」が見つかりません`);
      continue;
    }
    const get = (k: number) => (k >= 0 ? (r[k] ?? "").trim() : "");
    const input: Partial<ContractInput> = {};
    const billing = get(c.billing);
    if (billing) {
      if (billing !== "月払い" && billing !== "年払い") {
        skipped.push(`${line}: 支払い「${billing}」は 月払い / 年払い で書いてください`);
        continue;
      }
      input.billing = billing;
    }
    if (get(c.renewalDate)) {
      const d = parseLooseDate(get(c.renewalDate));
      if (!d) {
        skipped.push(`${line}: 更新日「${get(c.renewalDate)}」が読めません`);
        continue;
      }
      input.renewalDate = d;
    }
    if (get(c.checkedAt)) {
      const d = parseLooseDate(get(c.checkedAt));
      if (!d) {
        skipped.push(`${line}: 棚卸し日「${get(c.checkedAt)}」が読めません`);
        continue;
      }
      input.checkedAt = d;
    }
    let bad = false;
    for (const k of ["seatLimit", "unitPrice", "fixedPrice"] as const) {
      const v = num(get(c[k]));
      if (v === undefined) continue;
      if (Number.isNaN(v) || v < 0 || v > 2_147_483_647) {
        skipped.push(`${line}: ${CONTRACT_LABELS[k]}「${get(c[k])}」が読めません`);
        bad = true;
        break;
      }
      input[k] = v;
    }
    if (!bad && Object.keys(input).length) inputs.set(s.id, input);
  }
  return { inputs, skipped };
}
