/**
 * メンバー台帳の CSV（lib/members/csv-import.ts）：行と人の合わせ方・空のセル・上長の指し方・重なりの検出。
 */
import { describe, expect, it } from "vitest";
import { MEMBER_CSV_HEADER, parseMemberCsv, type MemberCsvContext } from "@/lib/members/csv-import";

const H = MEMBER_CSV_HEADER.join(",");
const ctx: MemberCsvContext = {
  shokusei: [
    { id: 1, code: "cr", name: "クリエイティブ", archived: false },
    { id: 2, code: "pr", name: "PR", archived: false },
    { id: 3, code: "ec", name: "EC・FC", archived: false },
    { id: 9, code: "old", name: "旧職制", archived: true },
  ],
  members: [
    { id: 1, name: "佐々木", email: "sasaki-ta@instyle.group", archived: false, role: "chief", isAdmin: true, primaryShokuseiId: 1, leadMemberId: null, extraShokuseiIds: [] },
    { id: 2, name: "山田", email: null, archived: false, role: "member", isAdmin: false, primaryShokuseiId: 2, leadMemberId: null, extraShokuseiIds: [] },
    { id: 3, name: "退職者", email: "gone@instyle.group", archived: true, role: "member", isAdmin: false, primaryShokuseiId: 2, leadMemberId: null, extraShokuseiIds: [] },
  ],
};
const csv = (...rows: string[]) => [H, ...rows].join("\n");
const row = (cells: Partial<Record<(typeof MEMBER_CSV_HEADER)[number], string>>) => MEMBER_CSV_HEADER.map((h) => cells[h] ?? "").join(",");

describe("parseMemberCsv", () => {
  it("メールが空の既存の人には名前で合わせてメールを足す。新しい人は必須項目つきで作り、同じ CSV の人を上長に指せる", () => {
    const r = parseMemberCsv(
      csv(
        row({ name: "山田", email: "yamada@instyle.group", lead: "lead-x@instyle.group", mbti: "infp-t", hire_date: "2024-04-01" }),
        row({ name: "上長X", email: "Lead-X@instyle.group", role: "上長", primary_shokusei: "PR", extra_shokusei: "ec;クリエイティブ" }),
      ),
      ctx,
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const [yamada, leadX] = r.plans;
    expect(yamada.memberId).toBe(2);
    expect(yamada.set).toEqual({ email: "yamada@instyle.group" });
    expect(yamada.lead).toEqual({ kind: "row", key: "lead-x@instyle.group" });
    expect(yamada.talent).toMatchObject({ hireDate: "2024-04-01", mbti: "INFP-T" });
    expect(yamada.changes).toEqual(["メール", "入社日", "MBTI", "上長"]);
    expect(leadX.memberId).toBeNull();
    expect(leadX.set).toEqual({ name: "上長X", email: "lead-x@instyle.group", role: "lead", primaryShokuseiId: 2 });
    expect(leadX.extraShokuseiIds).toEqual([3, 1]);
  });

  it("空のセルは触らない。同じ値は変更に数えない（書き出した台帳をそのまま戻しても何も変わらない）", () => {
    const r = parseMemberCsv(csv(row({ name: "佐々木", email: "sasaki-ta@instyle.group", role: "chief", is_admin: "1", primary_shokusei: "cr" })), ctx);
    expect(r.ok && r.plans[0]).toMatchObject({ memberId: 1, set: {}, extraShokuseiIds: null, lead: { kind: "keep" }, talent: null, changes: [] });
  });

  it("前回ボーナスは報酬と同じ行で入れ、空ならもらっていない（null）", () => {
    const r = parseMemberCsv(
      csv(
        row({ name: "山田", monthly_salary: "400000", annual_salary: "5600000", last_bonus: "800000", salary_effective_on: "2026-04-01" }),
        row({ name: "佐々木", monthly_salary: "500000", annual_salary: "6000000", salary_effective_on: "2026-04-01" }),
      ),
      ctx,
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.plans[0].talent?.salary).toEqual({ monthly: 400000, annual: 5600000, lastBonus: 800000, effectiveOn: "2026-04-01" });
    expect(r.plans[1].talent?.salary).toEqual({ monthly: 500000, annual: 6000000, lastBonus: null, effectiveOn: "2026-04-01" });
    expect(r.plans[1].changes).toEqual(["報酬"]);
  });

  it("「-」で兼務・上長を外す（今あるときだけ変更になる）", () => {
    const c: MemberCsvContext = {
      ...ctx,
      members: ctx.members.map((m) => (m.id === 2 ? { ...m, leadMemberId: 1, extraShokuseiIds: [3] } : m)),
    };
    const r = parseMemberCsv(csv(row({ name: "山田", extra_shokusei: "-", lead: "-" })), c);
    expect(r.ok && r.plans[0]).toMatchObject({ extraShokuseiIds: [], lead: { kind: "none" }, changes: ["兼務", "上長"] });
  });

  it("誤りは行番号つきでまとめて返し、1 行でもあれば何も返さない", () => {
    const r = parseMemberCsv(
      csv(
        row({ name: "新人", email: "new@instyle.group" }), // 役割・主な職制なし
        row({ name: "誰か", email: "people@instyle.group", role: "member", primary_shokusei: "zz" }), // 予約語の URL・無い職制
        row({ name: "退職者", email: "gone@instyle.group" }), // アーカイブ済み
        row({ name: "佐々木", email: "other@instyle.group" }), // 同じ名前で別のメール
        row({ name: "山田", role: "社長", is_admin: "maybe", primary_shokusei: "old" }),
      ),
      ctx,
    );
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.errors).toEqual([
      "2 行目：新しい人には役割を入れてください",
      "2 行目：新しい人には主な職制を入れてください",
      "3 行目：職制 zz がありません",
      "4 行目：退職者 さんはアーカイブ済みです（管理 → メンバーで戻してから取り込んでください）",
      "5 行目：佐々木 さんは別のメール（sasaki-ta@instyle.group）で登録されています。同じ人ならメールを揃えてください",
      "6 行目：役割は 職制長 / 上長 / メンバー のどれかにしてください（社長）",
      "6 行目：管理者は 1 か 0 で入れてください（maybe）",
      "6 行目：職制 old はアーカイブ済みです",
    ]);
  });

  it("取り込み後の名前・メール・人のページの URL の重なりと、自分を上長にする行を止める", () => {
    const r = parseMemberCsv(
      csv(
        row({ name: "A", email: "people@instyle.group", role: "member", primary_shokusei: "pr" }),
        row({ name: "B", email: "sasaki-ta@other.jp", role: "member", primary_shokusei: "pr" }),
        row({ name: "佐々木", lead: "佐々木" }),
      ),
      ctx,
    );
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.errors).toEqual([
      "2 行目：メールの @ より前「people」は画面の URL と同じなので使えません",
      "3 行目：メールの @ より前「sasaki-ta」が 佐々木 さんと同じです（人のページの URL が重なります）",
      // 重なりは両側の行に出す（どちらを直してもよいので）
      "4 行目：メールの @ より前「sasaki-ta」が B さんと同じです（人のページの URL が重なります）",
      "4 行目：自分を上長にはできません",
    ]);
  });

  it("見出しが違えば読まない。グレードと適用日は揃えて入れる（タレント CSV と同じ決まり）", () => {
    expect(parseMemberCsv("name,email\n山田,a@b.jp", ctx)).toEqual({ ok: false, errors: [`1 行目の見出しは「${H}」にしてください`] });
    const r = parseMemberCsv(csv(row({ name: "山田", grade: "T" })), ctx);
    expect(r).toEqual({ ok: false, errors: ["2 行目：グレードと grade_effective_on はどちらも入れるか、どちらも空にしてください"] });
  });
});
