/**
 * 組織図（lib/org/chart.ts）を職制ハブのメンバー・職制に結びつける（純関数）。メンバー・職制は作らない。
 *
 * - 人：括弧書きを外した名前が、在籍メンバーの氏名と完全一致（空白は無視）したときだけ結びつける。
 *   同じ氏名が 2 人以上いる・一致しない（(委)(派) の人など）は文字のまま
 * - 職制：会社DB と同じ照合（名前の一致 → 別名。lib/sheets/names.ts）に、組織図だけの別名を足す
 * - 色：結びついた職制の色が "default" のままなら、その職制が入る部門の色を入れる（手で選んだ色は上書きしない）
 */
import { makeShokuseiMatcher, type ShokuseiForMatch } from "@/lib/sheets/names";
import { SHOKUSEI_COLOR_DEFAULT, type OrgColorKey } from "./colors";
import type { OrgChart, OrgPerson } from "./chart";

/** 組織図の職制の見出しと職制名が違うもの（文字 → 職制の code）。会社DB の別名（lib/sheets/names.ts）に足して使う。 */
export const ORG_SHOKUSEI_ALIASES: Readonly<Record<string, string>> = {
  "組織・労務・総務": "hrga",
};

const squash = (s: string) => s.normalize("NFKC").replace(/\s+/g, "");

/** 氏名の完全一致（空白は無視）。同じ氏名が 2 人以上なら結びつけない。 */
export function makeExactNameMatcher(members: readonly { id: number; name: string }[]): (name: string) => number | null {
  const byName = new Map<string, number[]>();
  for (const m of members) {
    const k = squash(m.name);
    if (k) byName.set(k, [...(byName.get(k) ?? []), m.id]);
  }
  return (name) => {
    const hit = byName.get(squash(name));
    return hit && hit.length === 1 ? hit[0] : null;
  };
}

export function makeOrgShokuseiMatcher(rows: readonly ShokuseiForMatch[]): (label: string) => number | null {
  const base = makeShokuseiMatcher(rows);
  const byCode = new Map(rows.map((r) => [r.code, r.id] as const));
  const aliases = new Map(Object.entries(ORG_SHOKUSEI_ALIASES).map(([k, code]) => [squash(k), code] as const));
  return (label) => {
    const direct = base(label);
    if (direct !== null) return direct;
    const code = aliases.get(squash(label));
    return code !== undefined ? (byCode.get(code) ?? null) : null;
  };
}

export type LinkResult = {
  chart: OrgChart;
  /** 職制ハブに無い職制の見出し（シートの順）。 */
  unmatchedUnits: string[];
  /** 在籍メンバーに結びつかなかった名前の数。 */
  unmatchedPeople: number;
};

export function linkOrgChart(
  chart: OrgChart,
  members: readonly { id: number; name: string }[],
  shokusei: readonly ShokuseiForMatch[],
): LinkResult {
  const memberOf = makeExactNameMatcher(members);
  const shokuseiOf = makeOrgShokuseiMatcher(shokusei);
  let unmatchedPeople = 0;
  const unmatchedUnits: string[] = [];
  const linkPerson = (p: OrgPerson): OrgPerson => {
    const memberId = memberOf(p.displayName);
    if (memberId === null) unmatchedPeople++;
    return { ...p, memberId };
  };
  const linked: OrgChart = {
    top: { ...chart.top, people: chart.top.people.map(linkPerson) },
    divisions: chart.divisions.map((d) => ({
      ...d,
      units: d.units.map((u) => {
        const shokuseiId = shokuseiOf(u.label);
        if (shokuseiId === null && !unmatchedUnits.includes(u.label)) unmatchedUnits.push(u.label);
        return { ...u, shokuseiId, people: u.people.map(linkPerson) };
      }),
    })),
  };
  return { chart: linked, unmatchedUnits, unmatchedPeople };
}

/**
 * 組織図から入れる職制の色。今の色が "default" の職制だけ、入っている部門の色（部門の色が決まっているもの）を入れる。
 * 1 つの職制が色の違う 2 つの部門に出てくるときは、先に出てきた方。
 */
export function colorUpdatesFor(
  chart: OrgChart,
  current: readonly { id: number; color: string }[],
): { id: number; color: OrgColorKey }[] {
  const colorOf = new Map(current.map((s) => [s.id, s.color] as const));
  const out = new Map<number, OrgColorKey>();
  for (const d of chart.divisions) {
    if (d.color === null) continue;
    for (const u of d.units) {
      const id = u.shokuseiId;
      if (id === null || id === undefined || out.has(id)) continue;
      if (colorOf.get(id) !== SHOKUSEI_COLOR_DEFAULT) continue;
      out.set(id, d.color);
    }
  }
  return [...out].map(([id, color]) => ({ id, color }));
}
