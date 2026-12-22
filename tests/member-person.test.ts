/**
 * 職制ハブのメンバーと社員台帳（hr_people）を 1 人 1 行で持つ決まり（lib/onoff/person-owner.ts）。
 * - 名前・メールはメンバー、入社日・在籍・雇用区分は社員が持ち主
 * - アーカイブしていないメンバーには社員がちょうど 1 人（メンバーを作る書き込み口は必ず社員を用意する。DB の members_have_person でも止める）
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { HrPerson } from "@/db/schema";
import { importPeople, type PeopleStore } from "@/lib/onoff/people-csv";
import {
  employmentChangePlan,
  employmentCategoryOrNull,
  hireDateOwnerErrors,
  linkReleaseError,
  memberOwnedChangeError,
  memberPersonViolationMessage,
  newPersonForMember,
  pairSync,
  personLeftPatch,
} from "@/lib/onoff/person-owner";

const D = (s: string) => new Date(`${s}T00:00:00Z`);
const T0 = new Date("2026-01-01T00:00:00Z");

function person(id: number, name: string, over: Partial<HrPerson> = {}): HrPerson {
  return {
    id, name, nameKana: null, email: null, emails: [], company: null, department: null, employment: null, employeeNo: null,
    status: "ACTIVE", joinDate: null, leaveDate: null, note: null, memberId: null, createdAt: T0, updatedAt: T0, ...over,
  };
}

describe("名前・メールはメンバーが持ち主", () => {
  const m = { name: "見本 太郎", email: "taro@instyle.group" };
  it("送られてこない・同じ値（メールは大文字小文字を問わない）は通す", () => {
    expect(memberOwnedChangeError(m, {})).toBeNull();
    expect(memberOwnedChangeError(m, { name: "見本 太郎", email: "Taro@Instyle.group" })).toBeNull();
  });
  it("does not let the person form change a linked member's name or email（違う値は止める）", () => {
    expect(memberOwnedChangeError(m, { name: "見本 花子" })).toBe("名前は職制ハブのメンバー（見本 太郎）で直します");
    expect(memberOwnedChangeError(m, { email: null })).toMatch(/^メールは/);
    expect(memberOwnedChangeError(m, { name: "x", email: "x@instyle.group" })).toMatch(/^名前・メールは/);
  });
});

describe("組のそろえ方（pairSync）", () => {
  const member = { name: "見本 太郎", email: "taro@instyle.group", hireDate: "2024-04-01" };
  it("名前・主なアドレスはメンバーの値、照合用アドレスにメンバーのメールを足す（ほかのアドレスは残す）", () => {
    const d = pairSync({ name: "見本太郎", email: "old@x.jp", emails: ["old@x.jp"], joinDate: D("2024-04-01") }, member);
    expect(d.person).toEqual({ name: "見本 太郎", email: "taro@instyle.group", emails: ["old@x.jp", "taro@instyle.group"] });
    expect(d.member).toBeNull();
  });
  it("入社日は社員が持ち主：メンバーの入社日を社員の値にする", () => {
    const d = pairSync({ name: "見本 太郎", email: "taro@instyle.group", emails: ["taro@instyle.group"], joinDate: D("2025-10-01") }, member);
    expect(d.person).toBeNull();
    expect(d.member).toEqual({ hireDate: "2025-10-01" });
  });
  it("社員の入社日が空ならメンバーの値を社員に入れる（消さない）", () => {
    const d = pairSync({ name: "見本 太郎", email: "taro@instyle.group", emails: ["taro@instyle.group"], joinDate: null }, member);
    expect(d.person).toEqual({ joinDate: D("2024-04-01") });
    expect(d.member).toBeNull();
  });
  it("そろっていれば何もしない。どちらも入社日なしも同じ", () => {
    expect(pairSync({ name: "a", email: null, emails: [], joinDate: null }, { name: "a", email: null, hireDate: null })).toEqual({ person: null, member: null });
  });
});

describe("雇用区分の文字を変えたとき", () => {
  it("同じ文字・空にした・同じ区分（正社員 → 契約社員）は行を足さない", () => {
    expect(employmentChangePlan("正社員", "正社員", "employee")).toEqual({ kind: "none" });
    expect(employmentChangePlan("正社員", undefined, "employee")).toEqual({ kind: "none" });
    expect(employmentChangePlan("正社員", null, "employee")).toEqual({ kind: "none" });
    expect(employmentChangePlan("正社員", "契約社員", "employee")).toEqual({ kind: "none" });
  });
  it("区分が変われば change（適用日と一緒に 1 行）", () => {
    expect(employmentChangePlan("正社員", "アルバイト週3日", "employee")).toEqual({ kind: "change", category: "non_employee" });
    expect(employmentChangePlan(null, "正社員", "non_employee")).toEqual({ kind: "change", category: "employee" });
  });
  it("選択肢に無い値・プロトタイプのキーは unknown（保存を止める）", () => {
    for (const bad of ["役員", "constructor", "__proto__"]) expect(employmentChangePlan("正社員", bad, "employee")).toEqual({ kind: "unknown", text: bad });
    expect(employmentCategoryOrNull("toString")).toBeNull();
  });
});

describe("ひも付けを変えてよいか", () => {
  it("在籍中のメンバーからは外せない・付け替えられない", () => {
    expect(linkReleaseError({ name: "見本", archived: false }, null, 5)).toMatch(/ひも付けは変えられません/);
    expect(linkReleaseError({ name: "見本", archived: false }, 6, 5)).toMatch(/変えられません/);
  });
  it("今のまま・ひも付いていない・アーカイブ済みのメンバーからは通す", () => {
    expect(linkReleaseError({ name: "見本", archived: false }, 5, 5)).toBeNull();
    expect(linkReleaseError(null, 5, null)).toBeNull();
    expect(linkReleaseError({ name: "見本", archived: true }, null, 5)).toBeNull();
  });
});

describe("メンバーを作ったときの社員", () => {
  it("名前・メール（小文字）・主な職制の名前・入社日・在籍", () => {
    expect(newPersonForMember({ id: 9, name: "見本", email: "Mihon@instyle.group", hireDate: "2026-12-01" }, "PR")).toEqual({
      name: "見本", email: "Mihon@instyle.group", emails: ["mihon@instyle.group"], department: "PR", status: "ACTIVE", joinDate: D("2026-12-01"), memberId: 9,
    });
    expect(newPersonForMember({ id: 9, name: "見本", email: null, hireDate: null }, null)).toMatchObject({ emails: [], joinDate: null, department: null });
  });
});

describe("退職の手順でアーカイブしたときの社員", () => {
  const c = { leaveDate: D("2027-01-31"), lastWorkDate: D("2027-01-20") };
  it("退職にし、退職日が空なら案件の退職日 → 最終出勤日 → 今日", () => {
    expect(personLeftPatch({ status: "ACTIVE", leaveDate: null }, c, D("2026-12-22"))).toEqual({ status: "LEFT", leaveDate: D("2027-01-31") });
    expect(personLeftPatch({ status: "ACTIVE", leaveDate: null }, { leaveDate: null, lastWorkDate: D("2027-01-20") }, D("2026-12-22"))).toEqual({ status: "LEFT", leaveDate: D("2027-01-20") });
    expect(personLeftPatch({ status: "ACTIVE", leaveDate: null }, { leaveDate: null, lastWorkDate: null }, D("2026-12-22"))).toEqual({ status: "LEFT", leaveDate: D("2026-12-22") });
  });
  it("入っている退職日は変えない。もう退職で退職日もあれば何もしない", () => {
    expect(personLeftPatch({ status: "ACTIVE", leaveDate: D("2027-02-28") }, c, D("2026-12-22"))).toEqual({ status: "LEFT", leaveDate: D("2027-02-28") });
    expect(personLeftPatch({ status: "LEFT", leaveDate: D("2027-02-28") }, c, D("2026-12-22"))).toBeNull();
  });
});

describe("CSV の入社日", () => {
  const join = new Map<number, string | null>([[1, "2024-04-01"], [2, null]]);
  it("社員のいるメンバーは、空か社員の入社日と同じ値だけ通す", () => {
    expect(hireDateOwnerErrors([{ label: "a", memberId: 1, hireDate: "2024-04-01" }, { label: "b", memberId: 1, hireDate: null }], join)).toEqual([]);
    expect(hireDateOwnerErrors([{ label: "2 行目", memberId: 1, hireDate: "2025-01-01" }], join)).toEqual(["2 行目：入社日は入退社の社員のページで直します（社員の入社日は 2024-04-01）"]);
    expect(hireDateOwnerErrors([{ label: "b", memberId: 2, hireDate: "2025-01-01" }], join)[0]).toMatch(/未登録/);
  });
  it("新しい人・社員のいないメンバーは通す（作る社員の入社日になる）", () => {
    expect(hireDateOwnerErrors([{ label: "a", memberId: null, hireDate: "2025-01-01" }, { label: "b", memberId: 7, hireDate: "2025-01-01" }], join)).toEqual([]);
  });
});

describe("DB の members_have_person", () => {
  it("言い換えるのはこの制約だけ", () => {
    expect(memberPersonViolationMessage({ code: "23514", constraint: "members_have_person" })).toMatch(/ひも付きます/);
    expect(memberPersonViolationMessage({ cause: { code: "23514", constraint: "members_have_person" } })).toMatch(/ひも付きます/);
    expect(memberPersonViolationMessage({ code: "23514", constraint: "other" })).toBeNull();
    expect(memberPersonViolationMessage(new Error("x"))).toBeNull();
  });
  it("マイグレーションに遅延の制約トリガがある（メンバー側と社員側）", () => {
    const sql = readFileSync(path.resolve(__dirname, "../db/migrations/0039_member_people.sql"), "utf8");
    expect(sql).toMatch(/CREATE CONSTRAINT TRIGGER "members_have_person"\s+AFTER INSERT OR UPDATE OF "archived_at" ON "members"\s+DEFERRABLE INITIALLY DEFERRED/);
    expect(sql).toMatch(/CREATE CONSTRAINT TRIGGER "hr_people_keep_member_person"\s+AFTER UPDATE OF "member_id" OR DELETE ON "hr_people"\s+DEFERRABLE INITIALLY DEFERRED/);
  });
});

describe("メンバーを作る書き込み口は社員を用意する", () => {
  /** members に行を足すコード（INSERT）がある場所と、そこで社員を用意している証拠。 */
  const ROOTS = ["app", "lib", "db", "scripts"];
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const full = path.join(dir, name);
      if (statSync(full).isDirectory()) {
        if (name !== "migrations" && name !== "node_modules") walk(full);
      } else if (/\.(ts|tsx|mjs)$/.test(name)) files.push(full);
    }
  };
  for (const r of ROOTS) walk(path.resolve(__dirname, "..", r));
  const insertsMembers = (src: string) =>
    /insert\(schema\.members\)/.test(src) || (/const M = schema\.members/.test(src) && /insert\(M\)/.test(src)) || /INSERT INTO "?members"?\s*\(/i.test(src);
  const rel = (f: string) => path.relative(path.resolve(__dirname, ".."), f);
  /** 自分では社員を作らず、呼ぶ側が社員にひも付けるところ（呼ぶ側とその証拠）。 */
  const DELEGATED: Record<string, { caller: string; proof: RegExp[] }> = {
    "lib/members/hub-member.ts": { caller: "app/onoff/cases/hub-actions.ts", proof: [/createHubMember\(tx, input\)/, /set\(\{ memberId: m\.id/, /syncMemberPair\(tx, m\.id\)/] },
  };

  it("does not create a member without a person（INSERT のある場所はすべて ensureMemberPerson か、呼ぶ側のひも付けを持つ）", () => {
    const found = files.filter((f) => insertsMembers(readFileSync(f, "utf8"))).map(rel).sort();
    expect(found.length).toBeGreaterThan(0);
    for (const f of found) {
      const src = readFileSync(path.resolve(__dirname, "..", f), "utf8");
      if (Object.hasOwn(DELEGATED, f)) {
        const d = DELEGATED[f];
        const caller = readFileSync(path.resolve(__dirname, "..", d.caller), "utf8");
        for (const re of d.proof) expect(caller, `${d.caller} ${re}`).toMatch(re);
      } else {
        expect(src, f).toMatch(/ensureMemberPerson\(/);
      }
    }
    expect(found).toEqual(["app/admin/actions.ts", "app/admin/member-csv-actions.ts", "db/fixtures.ts", "db/seed.ts", "lib/members/hub-member.ts"]);
  });
});

describe("社員 CSV：職制ハブにひも付いた社員", () => {
  const H = ["ID", "氏名", "メール", "雇用区分", "入社日"];
  function store() {
    const updates: { id: number; patch: Record<string, unknown> }[] = [];
    const s: PeopleStore = {
      createPerson: async (data) => person(999, data.name, data as Partial<HrPerson>),
      updatePerson: async (id, patch) => {
        updates.push({ id, patch: patch as Record<string, unknown> });
        return person(id, "x");
      },
      audit: async () => {},
    };
    return { s, updates };
  }
  const linked = person(1, "見本 太郎", { email: "taro@instyle.group", emails: ["taro@instyle.group"], memberId: 10, employment: "正社員" });

  it("主なアドレスだけで同じ人とみなし、氏名・メールは変えずに入社日だけ写す", async () => {
    const f = store();
    const r = await importPeople([H, ["", "見本太郎（旧姓）", "taro@instyle.group", "正社員", "2024/4/1"]], { people: [linked], employmentNow: new Map([[10, "employee"]]) }, { dryRun: false }, f.s);
    expect(r.created).toBe(0);
    expect(f.updates).toEqual([{ id: 1, patch: { joinDate: D("2024-04-01"), emails: ["taro@instyle.group"] } }]);
    expect(r.samples.join("\n")).toMatch(/氏名・メールは職制ハブのメンバーのまま/);
  });
  it("雇用区分の社員 / 社員以外が変わる行は取り込まない（適用日が要る）。今の区分が分からないときも", async () => {
    for (const employmentNow of [new Map([[10, "employee" as const]]), undefined]) {
      const f = store();
      const r = await importPeople([H, ["1", "見本 太郎", "", "アルバイト週3日", ""]], { people: [linked], employmentNow }, { dryRun: false }, f.s);
      expect(f.updates).toEqual([]);
      expect(r.skipped).toEqual(["2行目: 見本 太郎 さんの雇用区分は社員のページで適用日と一緒に直してください"]);
    }
  });
  it("同じ区分の言い換え（正社員 → 契約社員）は取り込む", async () => {
    const f = store();
    await importPeople([H, ["1", "見本 太郎", "", "契約社員", ""]], { people: [linked], employmentNow: new Map([[10, "employee"]]) }, { dryRun: false }, f.s);
    expect(f.updates).toEqual([{ id: 1, patch: { employment: "契約社員", emails: ["taro@instyle.group"] } }]);
  });
});
