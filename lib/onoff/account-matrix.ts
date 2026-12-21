/**
 * 人ごとのアカウント一覧（行 = 社員、列 = サービス）の純関数（ig-onoff の src/lib/account-matrix.ts から DB を外したもの）。
 * 絞り込みの読み取り・表の組み立て・セルの表示。DB から引くのは lib/onoff/queries.ts の loadAccountMatrix。
 */
import type { HrAccountStatus, HrPerson, HrService } from "@/db/schema";

export type MatrixFilter = { status: "ACTIVE" | "LEFT" | "all"; company: string; q: string; onlyWithAccounts: boolean };

export function readMatrixFilter(sp: Record<string, string | string[] | undefined>): MatrixFilter {
  const one = (k: string) => {
    const v = Object.hasOwn(sp, k) ? sp[k] : undefined;
    return typeof v === "string" ? v.trim() : "";
  };
  const st = one("status");
  return {
    status: st === "LEFT" ? "LEFT" : st === "all" ? "all" : "ACTIVE",
    company: one("company"),
    q: one("q"),
    onlyWithAccounts: one("has") === "1",
  };
}

/** 絞り込み（在籍状況・会社・名前など・削除されていないアカウントがある人だけ）に合う社員か。 */
export function matchesMatrixFilter(p: HrPerson, liveCount: number, f: MatrixFilter): boolean {
  if (f.status !== "all" && p.status !== f.status) return false;
  if (f.company && p.company !== f.company) return false;
  if (f.q) {
    const q = f.q.toLowerCase();
    const hit = [p.name, p.nameKana, p.email, p.department].some((v) => (v ?? "").toLowerCase().includes(q));
    if (!hit) return false;
  }
  if (f.onlyWithAccounts && liveCount === 0) return false;
  return true;
}

export type MatrixCell = { count: number; stopped: boolean };
export type MatrixRow = { person: HrPerson; cells: MatrixCell[]; total: number };

/**
 * 表を組み立てる。services は表示順（使っているものだけ）、liveAccounts は削除済み以外。
 * people は並べた順のまま使う（在籍状況 → 会社 → フリガナ。lib/onoff/queries.ts が SQL で並べる）。
 */
export function buildMatrix(
  services: Pick<HrService, "id">[],
  people: HrPerson[],
  liveAccounts: { personId: number | null; serviceId: number; status: HrAccountStatus }[],
  f: MatrixFilter,
): MatrixRow[] {
  const byPerson = new Map<number, { serviceId: number; status: HrAccountStatus }[]>();
  for (const a of liveAccounts) {
    if (a.personId == null || a.status === "DELETED") continue;
    const list = byPerson.get(a.personId) ?? [];
    list.push(a);
    byPerson.set(a.personId, list);
  }
  return people
    .filter((p) => matchesMatrixFilter(p, byPerson.get(p.id)?.length ?? 0, f))
    .map((p) => {
      const mine = byPerson.get(p.id) ?? [];
      const cells = services.map((s) => {
        const xs = mine.filter((a) => a.serviceId === s.id);
        return { count: xs.length, stopped: xs.length > 0 && xs.every((a) => a.status === "STOPPED") };
      });
      return { person: p, cells, total: mine.length };
    });
}

/** セルの表示。グループアドレスのように 1 人が複数持つものは件数、それ以外は ●。 */
export function cellLabel(c: MatrixCell): string {
  if (!c.count) return "";
  if (c.stopped) return "停止";
  return c.count > 1 ? String(c.count) : "●";
}
