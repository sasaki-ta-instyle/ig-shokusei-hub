/**
 * スプレッドシートの名前・職制の文字 → ハブのメンバー・職制（純関数）。
 * メンバーは絶対に作らない。一致しない名前は文字のまま残す（「会議で決定」「Amazonコンサル」など人でないものも）。
 *
 * 名前の照合（担当・責任者・作業に関わる人）：
 *   1. 括弧書き（「（代理）」「（業務委託）」など）を外す
 *   2. 在籍中のメンバーで、氏名が完全一致（空白は無視）→ その人
 *   3. 姓（members.name の空白の前。空白の無い名前は名前全体）が一人だけ一致 → その人
 *   4. 複数一致・不一致 → member なし
 */

export type MemberForMatch = { id: number; name: string };
export type ShokuseiForMatch = { id: number; code: string; name: string };

/** 括弧書き（全角・半角）を外して前後の空白を取る。 */
export function stripAnnotations(name: string): string {
  return name
    .replace(/[（(][^）)]*[）)]/g, "")
    .replace(/[（(].*$/, "") // 閉じていない括弧の後ろ
    .trim();
}

const squash = (s: string) => s.normalize("NFKC").replace(/\s+/g, "");

/** 姓：氏名の空白（全角・半角）の前。空白が無ければ名前全体。 */
export function surnameOf(fullName: string): string {
  const parts = fullName.normalize("NFKC").trim().split(/\s+/);
  return parts[0] ?? "";
}

export type NameMatcher = (raw: string | null) => number | null;

/** 在籍中のメンバー（archived_at が null のものだけを渡す）から照合関数を作る。 */
export function makeNameMatcher(members: readonly MemberForMatch[]): NameMatcher {
  const byFull = new Map<string, number[]>();
  const bySurname = new Map<string, number[]>();
  for (const m of members) {
    const full = squash(m.name);
    if (full) byFull.set(full, [...(byFull.get(full) ?? []), m.id]);
    const sur = squash(surnameOf(m.name));
    if (sur) bySurname.set(sur, [...(bySurname.get(sur) ?? []), m.id]);
  }
  return (raw) => {
    if (raw === null) return null;
    const key = squash(stripAnnotations(raw));
    if (!key) return null;
    const full = byFull.get(key);
    if (full && full.length === 1) return full[0];
    if (full && full.length > 1) return null;
    const sur = bySurname.get(key);
    return sur && sur.length === 1 ? sur[0] : null;
  };
}

/** 「作業に関わる人」を一人ずつに分ける。括弧書きを先に外してから 、 , ， / ・ と空白で区切る。 */
export function splitPeople(text: string | null): string[] {
  if (text === null) return [];
  return text
    .replace(/[（(][^）)]*[）)]/g, "")
    .split(/[、,，/／・\s]+/)
    .map((s) => s.trim())
    .filter((s) => s !== "");
}

/**
 * シートの職制の文字と職制名が違うもの（文字 → 職制の code）。シートの書き方が増えたらここに 1 行足す。
 * 「/」は照合の前に「・」にそろえるので、ここには書かない。
 */
export const SHOKUSEI_ALIASES: Readonly<Record<string, string>> = {
  クリエイティブ: "cr",
  "PR・広報": "pr",
};

const normalizeShokusei = (s: string) => s.normalize("NFKC").replace(/[/／]/g, "・").replace(/\s+/g, "").trim();

/** 職制の文字 → 職制 id。名前の一致 → 別名の順。合わなければ null。 */
export function makeShokuseiMatcher(rows: readonly ShokuseiForMatch[]): (label: string | null) => number | null {
  const byName = new Map(rows.map((r) => [normalizeShokusei(r.name), r.id] as const));
  const byCode = new Map(rows.map((r) => [r.code, r.id] as const));
  const aliases = new Map(Object.entries(SHOKUSEI_ALIASES).map(([k, code]) => [normalizeShokusei(k), code] as const));
  return (label) => {
    if (label === null) return null;
    const key = normalizeShokusei(label);
    if (!key) return null;
    const direct = byName.get(key);
    if (direct !== undefined) return direct;
    const code = aliases.get(key);
    return code !== undefined ? (byCode.get(code) ?? null) : null;
  };
}
