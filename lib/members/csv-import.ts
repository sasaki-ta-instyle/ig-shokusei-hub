/**
 * メンバー台帳の CSV 取り込み（純関数）。読んで確かめ、行ごとの「どう変えるか」を返すだけ。
 * 書き込みは app/admin/member-csv-actions.ts が 1 トランザクションで行う。1 行でも誤りがあれば何も返さない（全部入るか、何も入らないか）。
 *
 * 見出し: MEMBER_CSV_HEADER（名前・メール・役割・管理者・主な職制・兼務・上長 → 入社日〜報酬）
 * - 行と人の対応：メールが一致する人 → 無ければ、名前が一致してメールが空の人（メールを足す）→ 無ければ新しい人
 * - 空のセルは「そこは触らない」（新しい人は既定値）。兼務・上長を外すときは「-」
 * - 職制はコード（pr）か名前（PR）、兼務は「;」区切り。上長はメールか名前（同じ CSV の新しい人も指せる）
 * - 入社日〜報酬は タレントの基本情報 CSV と同じ決まり（lib/talent/csv-import.ts の parseTalentCells）
 * - 手当（dc_monthly・housing_monthly・commute_monthly）は allowance_effective_on の日から効く行として足す（同じ人・同じ日は上書き）。
 *   3 つのうちどれかを入れたら適用日は必須、適用日だけは入れられない。空のセルはその日に効いている今の額のまま（無ければ 0）
 */
import type { MemberRole } from "@/db/schema";
import { parseCsv } from "@/lib/csv";
import { isIsoDate } from "@/lib/dates";
import type { Allowance } from "@/lib/pl/wage";
import { handleOf, isReservedHandle } from "@/lib/talent/handle";
import { isTalentEmpty, newTalentSeen, parseTalentCells, type TalentCells, type TalentFields } from "@/lib/talent/csv-import";

export const MEMBER_CSV_HEADER = [
  "name",
  "email",
  "role",
  "is_admin",
  "primary_shokusei",
  "extra_shokusei",
  "lead",
  "hire_date",
  "birth_date",
  "mbti",
  "grade",
  "grade_effective_on",
  "monthly_salary",
  "annual_salary",
  "last_bonus",
  "salary_effective_on",
  "dc_monthly",
  "housing_monthly",
  "commute_monthly",
  "allowance_effective_on",
] as const;

/** 画面の説明用（列 → 中身）。 */
export const MEMBER_CSV_HELP: Record<(typeof MEMBER_CSV_HEADER)[number], string> = {
  name: "名前（新しい人は必須・ほかの人と重ならない）",
  email: "メール（新しい人は必須。Google ログインと人のページの URL に使う）",
  role: "職制長 / 上長 / メンバー（chief / lead / member でも可）",
  is_admin: "管理者なら 1、外すなら 0",
  primary_shokusei: "主な職制（コード pr か名前 PR）",
  extra_shokusei: "兼務（; 区切り。外すときは -）",
  lead: "上長（三人組の長）のメールか名前。外すときは -",
  hire_date: "入社日 2026-04-01",
  birth_date: "生年月日 1990-04-01",
  mbti: "INTJ / INTJ-A の形",
  grade: "グレード（grade_effective_on と揃えて）",
  grade_effective_on: "グレードの適用日",
  monthly_salary: "月収（円）",
  annual_salary: "年収（円）",
  last_bonus: "前回ボーナス（円）。もらっていない人は空（画面は「-」）。月収・年収と同じ行に",
  salary_effective_on: "報酬の適用日（月収・年収と揃えて）",
  dc_monthly: "確定拠出（会社負担・円/月）",
  housing_monthly: "家賃補助（円/月）",
  commute_monthly: "交通費（円/月）",
  allowance_effective_on: "手当の適用日（手当を 1 つでも入れたら必須。空の手当は今の額のまま）",
};

export type MemberCsvContext = {
  members: readonly {
    id: number;
    name: string;
    email: string | null;
    archived: boolean;
    role: MemberRole;
    isAdmin: boolean;
    primaryShokuseiId: number | null;
    leadMemberId: number | null;
    extraShokuseiIds: readonly number[];
  }[];
  shokusei: readonly { id: number; code: string; name: string; archived: boolean }[];
  /** 既にいる人の手当の履歴（空のセルを今の額で埋めるため）。省略は手当なし。 */
  allowances?: ReadonlyMap<number, readonly Allowance[]>;
};

/** 上長の指し方：触らない / 外す / 既にいる人 / 同じ CSV の行（新しい人も含む。行のキー = 小文字のメールか名前）。 */
export type LeadRef = { kind: "keep" } | { kind: "none" } | { kind: "member"; id: number } | { kind: "row"; key: string };

export type MemberPlan = {
  line: number;
  /** 既にいる人なら id、新しい人なら null。 */
  memberId: number | null;
  /** 行どうしで上長を指すときのキー（小文字のメール、無ければ名前）。 */
  key: string;
  name: string;
  /** 既にいる人で、変えないなら undefined。 */
  set: {
    name?: string;
    email?: string;
    role?: MemberRole;
    isAdmin?: boolean;
    primaryShokuseiId?: number;
  };
  /** 兼務（null = 触らない）。主な職制は除いてある。 */
  extraShokuseiIds: number[] | null;
  lead: LeadRef;
  /** 入社日〜報酬（null = その列はすべて空）。 */
  talent: TalentFields | null;
  /** 手当（null = 手当の列はすべて空）。 */
  allowance: Allowance | null;
  /** 画面の確認用：変わる項目の名前。 */
  changes: string[];
};

export type MemberCsvResult = { ok: true; plans: MemberPlan[] } | { ok: false; errors: string[] };

const ROLE_WORDS: Record<string, MemberRole> = {
  chief: "chief",
  職制長: "chief",
  lead: "lead",
  上長: "lead",
  member: "member",
  メンバー: "member",
};
const TRUE_WORDS = new Set(["1", "true", "yes", "y", "◯", "○", "管理者"]);
const FALSE_WORDS = new Set(["0", "false", "no", "n", "×", "-"]);
const CLEAR = "-";
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const NAME_MAX = 40;
const ALLOWANCE_MAX = 2_000_000_000;

function yen(raw: string): number | null {
  const s = raw.replace(/,/g, "");
  if (!/^\d{1,10}$/.test(s)) return null;
  const n = Number(s);
  return n <= ALLOWANCE_MAX ? n : null;
}

export function parseMemberCsv(text: string, ctx: MemberCsvContext): MemberCsvResult {
  let table: string[][];
  try {
    table = parseCsv(text);
  } catch {
    return { ok: false, errors: ["CSV の形が正しくありません（\" が閉じていません）"] };
  }
  const header = (table[0] ?? []).map((h) => h.trim().toLowerCase());
  const expected = MEMBER_CSV_HEADER;
  if (header.length !== expected.length || header.some((h, i) => h !== expected[i])) {
    return { ok: false, errors: [`1 行目の見出しは「${expected.join(",")}」にしてください`] };
  }

  const errors: string[] = [];
  const byEmail = new Map<string, MemberCsvContext["members"][number]>();
  const byName = new Map<string, MemberCsvContext["members"][number]>();
  for (const m of ctx.members) {
    if (m.email) byEmail.set(m.email.toLowerCase(), m);
    byName.set(m.name, m);
  }
  const shokuseiOf = (raw: string): { id: number; archived: boolean } | null => {
    const lc = raw.toLowerCase();
    return ctx.shokusei.find((s) => s.code.toLowerCase() === lc) ?? ctx.shokusei.find((s) => s.name === raw) ?? null;
  };

  type Draft = { plan: MemberPlan; leadRaw: string; at: string; finalEmail: string | null; finalName: string };
  const drafts: Draft[] = [];
  const seenTalent = newTalentSeen();
  const seenMembers = new Set<number>();

  table.slice(1).forEach((rawCells, i) => {
    const line = i + 2;
    const at = `${line} 行目`;
    if (rawCells.every((c) => c.trim() === "")) return;
    if (rawCells.length !== expected.length) {
      errors.push(`${at}：列の数が ${rawCells.length} です（${expected.length} 列にしてください）`);
      return;
    }
    const c = rawCells.map((x) => x.trim());
    const [name, emailRaw, roleRaw, adminRaw, primaryRaw, extraRaw, leadRaw] = c;
    const [hireDate, birthDate, mbti, grade, gradeOn, monthly, annual, bonus, salaryOn] = c.slice(7, 16);
    const [dcRaw, housingRaw, commuteRaw, allowanceOnRaw] = c.slice(16);
    const email = emailRaw.toLowerCase();
    const before = errors.length;

    // 行 → 既にいる人
    let existing: MemberCsvContext["members"][number] | null = null;
    if (email !== "") {
      if (!EMAIL_RE.test(email)) errors.push(`${at}：メールの形が正しくありません（${emailRaw}）`);
      existing = byEmail.get(email) ?? null;
      if (!existing && name !== "") {
        const sameName = byName.get(name);
        if (sameName && sameName.email) {
          errors.push(`${at}：${name} さんは別のメール（${sameName.email}）で登録されています。同じ人ならメールを揃えてください`);
          return;
        }
        existing = sameName ?? null;
      }
    } else if (name !== "") {
      existing = byName.get(name) ?? null;
      if (!existing) errors.push(`${at}：新しい人にはメールを入れてください（${name}）`);
    } else {
      errors.push(`${at}：名前かメールを入れてください`);
      return;
    }
    if (existing?.archived) {
      errors.push(`${at}：${existing.name} さんはアーカイブ済みです（管理 → メンバーで戻してから取り込んでください）`);
      return;
    }
    if (existing) {
      if (seenMembers.has(existing.id)) errors.push(`${at}：${existing.name} さんの行がほかにもあります`);
      seenMembers.add(existing.id);
    }
    const isNew = existing === null;

    const plan: MemberPlan = {
      line,
      memberId: existing?.id ?? null,
      key: email !== "" ? email : name,
      name: name || existing?.name || "",
      set: {},
      extraShokuseiIds: null,
      lead: { kind: "keep" },
      talent: null,
      allowance: null,
      changes: [],
    };

    // 名前
    if (name !== "" && name.length > NAME_MAX) errors.push(`${at}：名前が長すぎます（${NAME_MAX} 文字まで）`);
    if (isNew && name === "") errors.push(`${at}：新しい人には名前を入れてください`);
    if (name !== "" && name !== existing?.name) {
      plan.set.name = name;
      plan.changes.push(isNew ? "新しい人" : "名前");
    }
    // メール
    if (email !== "" && email !== (existing?.email ?? "").toLowerCase()) {
      plan.set.email = email;
      if (!isNew) plan.changes.push("メール");
    }
    // 役割
    if (roleRaw !== "") {
      const role = Object.hasOwn(ROLE_WORDS, roleRaw.toLowerCase()) ? ROLE_WORDS[roleRaw.toLowerCase()] : Object.hasOwn(ROLE_WORDS, roleRaw) ? ROLE_WORDS[roleRaw] : null;
      if (!role) errors.push(`${at}：役割は 職制長 / 上長 / メンバー のどれかにしてください（${roleRaw}）`);
      else if (role !== existing?.role) {
        plan.set.role = role;
        if (!isNew) plan.changes.push("役割");
      }
    } else if (isNew) errors.push(`${at}：新しい人には役割を入れてください`);
    // 管理者
    if (adminRaw !== "") {
      const lc = adminRaw.toLowerCase();
      const want = TRUE_WORDS.has(lc) ? true : FALSE_WORDS.has(lc) ? false : null;
      if (want === null) errors.push(`${at}：管理者は 1 か 0 で入れてください（${adminRaw}）`);
      else if (want !== (existing?.isAdmin ?? false)) {
        plan.set.isAdmin = want;
        if (!isNew) plan.changes.push("管理者");
      }
    }
    // 主な職制
    let primaryId: number | null = existing?.primaryShokuseiId ?? null;
    if (primaryRaw !== "") {
      const s = shokuseiOf(primaryRaw);
      if (!s) errors.push(`${at}：職制 ${primaryRaw} がありません`);
      else if (s.archived) errors.push(`${at}：職制 ${primaryRaw} はアーカイブ済みです`);
      else {
        primaryId = s.id;
        if (s.id !== existing?.primaryShokuseiId) {
          plan.set.primaryShokuseiId = s.id;
          if (!isNew) plan.changes.push("主な職制");
        }
      }
    } else if (isNew) errors.push(`${at}：新しい人には主な職制を入れてください`);
    // 兼務
    const sameSet = (a: readonly number[], b: readonly number[]) => a.length === b.length && a.every((x) => b.includes(x));
    const curExtra = (existing?.extraShokuseiIds ?? []).filter((x) => x !== primaryId);
    if (extraRaw === CLEAR) {
      if (!sameSet([], curExtra)) {
        plan.extraShokuseiIds = [];
        if (!isNew) plan.changes.push("兼務");
      }
    } else if (extraRaw !== "") {
      const ids: number[] = [];
      for (const part of extraRaw.split(/[;；|]/).map((x) => x.trim()).filter(Boolean)) {
        const s = shokuseiOf(part);
        if (!s) errors.push(`${at}：兼務の職制 ${part} がありません`);
        else if (s.archived) errors.push(`${at}：兼務の職制 ${part} はアーカイブ済みです`);
        else if (s.id !== primaryId && !ids.includes(s.id)) ids.push(s.id);
      }
      if (!sameSet(ids, curExtra)) {
        plan.extraShokuseiIds = ids;
        if (!isNew) plan.changes.push("兼務");
      }
    } else if (primaryId !== null && curExtra.length !== (existing?.extraShokuseiIds ?? []).length) {
      // 主な職制を兼務にしていた人：兼務から主な職制を外す（同じ職制を二重に持たない）
      plan.extraShokuseiIds = curExtra;
    }
    // 入社日〜報酬
    const talentCells: TalentCells = { hireDate, birthDate, mbti, grade, gradeOn, monthly, annual, bonus, salaryOn };
    if (!isTalentEmpty(talentCells)) {
      plan.talent = parseTalentCells(at, existing ? `m${existing.id}` : `n${plan.key}`, talentCells, seenTalent, errors);
      if (plan.talent) {
        const t = plan.talent;
        if (t.hireDate) plan.changes.push("入社日");
        if (t.birthDate) plan.changes.push("生年月日");
        if (t.mbti) plan.changes.push("MBTI");
        if (t.grade) plan.changes.push("グレード");
        if (t.salary) plan.changes.push("報酬");
      }
    }
    // 手当
    const amounts = [dcRaw, housingRaw, commuteRaw];
    if (amounts.some((x) => x !== "") || allowanceOnRaw !== "") {
      if (amounts.every((x) => x === "")) {
        errors.push(`${at}：allowance_effective_on だけでは入れられません（dc_monthly・housing_monthly・commute_monthly のどれかと一緒に）`);
      } else if (!isIsoDate(allowanceOnRaw)) {
        errors.push(`${at}：手当を入れるときは allowance_effective_on を 2026-04-01 の形で入れてください`);
      } else {
        const labels = ["確定拠出", "家賃補助", "交通費"];
        const parsed = amounts.map((x, i) => {
          if (x === "") return null;
          const n = yen(x);
          if (n === null) errors.push(`${at}：${labels[i]}は 0 以上の整数（円）で入れてください`);
          return n;
        });
        // その日に効いている今の手当（effective_on ≤ 適用日で最も新しい行。lib/pl/wage の allowanceOn と同じ。画面に祝日データを持ち込まないよう、ここで引く）
        const current = (existing ? (ctx.allowances?.get(existing.id) ?? []) : [])
          .filter((a) => a.effectiveOn <= allowanceOnRaw)
          .reduce<Allowance | null>((best, a) => (best === null || a.effectiveOn > best.effectiveOn ? a : best), null);
        plan.allowance = {
          effectiveOn: allowanceOnRaw,
          dcMonthly: parsed[0] ?? current?.dcMonthly ?? 0,
          housingMonthly: parsed[1] ?? current?.housingMonthly ?? 0,
          commuteMonthly: parsed[2] ?? current?.commuteMonthly ?? 0,
        };
        plan.changes.push("手当");
      }
    }
    if (errors.length !== before) return;
    drafts.push({
      plan,
      leadRaw,
      at,
      finalEmail: plan.set.email ?? existing?.email?.toLowerCase() ?? null,
      finalName: plan.set.name ?? existing?.name ?? name,
    });
  });
  if (errors.length > 0) return { ok: false, errors };
  if (drafts.length === 0) return { ok: false, errors: ["取り込む行がありません"] };

  // 名前・メール（人のページの URL）が、取り込み後に他の人と重ならないか
  const rowMemberIds = new Set(drafts.map((d) => d.plan.memberId).filter((x): x is number => x !== null));
  const finalPeople = [
    ...ctx.members.filter((m) => !rowMemberIds.has(m.id)).map((m) => ({ at: null as string | null, name: m.name, email: m.email?.toLowerCase() ?? null })),
    ...drafts.map((d) => ({ at: d.at, name: d.finalName, email: d.finalEmail })),
  ];
  for (const d of drafts) {
    const others = finalPeople.filter((p) => p.at !== d.at);
    if (others.some((p) => p.name === d.finalName)) errors.push(`${d.at}：名前 ${d.finalName} がほかの人と重なります`);
    if (d.finalEmail) {
      if (others.some((p) => p.email === d.finalEmail)) errors.push(`${d.at}：メール ${d.finalEmail} がほかの人と重なります`);
      const handle = handleOf(d.finalEmail);
      if (handle !== null) {
        if (isReservedHandle(handle)) errors.push(`${d.at}：メールの @ より前「${handle}」は画面の URL と同じなので使えません`);
        const clash = others.find((p) => handleOf(p.email) === handle && p.email !== d.finalEmail);
        if (clash) errors.push(`${d.at}：メールの @ より前「${handle}」が ${clash.name} さんと同じです（人のページの URL が重なります）`);
      }
    }
  }

  // 上長：メールか名前で、取り込み後の人を指す（同じ CSV の行を先に見る）
  for (const d of drafts) {
    const raw = d.leadRaw;
    if (raw === "") continue;
    const cur = d.plan.memberId !== null ? (ctx.members.find((m) => m.id === d.plan.memberId)?.leadMemberId ?? null) : null;
    if (raw === CLEAR) {
      if (cur !== null) {
        d.plan.lead = { kind: "none" };
        d.plan.changes.push("上長");
      }
      continue;
    }
    const lc = raw.toLowerCase();
    const row = drafts.find((x) => x.finalEmail === lc || x.finalName === raw);
    if (row) {
      if (row === d) {
        errors.push(`${d.at}：自分を上長にはできません`);
        continue;
      }
      if (row.plan.memberId !== null && row.plan.memberId === cur) continue;
      d.plan.lead = row.plan.memberId !== null ? { kind: "member", id: row.plan.memberId } : { kind: "row", key: row.plan.key };
    } else {
      const m = byEmail.get(lc) ?? byName.get(raw);
      if (!m) {
        errors.push(`${d.at}：上長 ${raw} が見つかりません（メールか名前で）`);
        continue;
      }
      if (m.archived) {
        errors.push(`${d.at}：上長 ${m.name} さんはアーカイブ済みです`);
        continue;
      }
      if (m.id === d.plan.memberId) {
        errors.push(`${d.at}：自分を上長にはできません`);
        continue;
      }
      if (m.id === cur) continue;
      d.plan.lead = { kind: "member", id: m.id };
    }
    if (d.plan.memberId !== null) d.plan.changes.push("上長");
  }
  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, plans: drafts.map((d) => d.plan) };
}
