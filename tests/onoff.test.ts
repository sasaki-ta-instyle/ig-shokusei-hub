/**
 * 入退社（lib/onoff）の純関数：CSV の読み書き・取り込みの照合・人ごとの表・突き合わせ（棚卸し）・契約・ひな形・並べ替え。
 * 取り込みは store を偽物にして、呼ばれた中身と回数を見る（dryRun なら一度も呼ばない）。
 */
import { describe, expect, it } from "vitest";
import type { HrAccount, HrAsset, HrPerson, HrService } from "@/db/schema";
import { buildMatrix, cellLabel, readMatrixFilter } from "@/lib/onoff/account-matrix";
import { importAccountMatrix, matrixRows, readCell } from "@/lib/onoff/account-matrix-csv";
import { attrSummary, checkStatus, monthlyCost, nextRenewal, parseFieldDefs, readAttrs, type FieldDef } from "@/lib/onoff/accounts";
import { accountRows, importAccounts, parseAttrs, type AccountInsert, type AccountPatch } from "@/lib/onoff/accounts-csv";
import { HELD_STATUSES, assetInView, assetRows, isHeldStatus, csvToAttrs, importAssets, linesToAttrs, normalizeStatus, type AssetInsert, type AssetPatch } from "@/lib/onoff/assets";
import { contractRows, diffContracts, parseContractCsv } from "@/lib/onoff/contracts";
import { decodeCsv, readCsv, toCsv, unescapeCell } from "@/lib/onoff/csv";
import { isOverdueDue } from "@/lib/onoff/glance";
import { caseBaseLabel, parseDate, parseLooseDate, todayJst } from "@/lib/onoff/dates";
import { hasServiceColumns, importPeople, peopleRows, type PersonInsert, type PersonPatch } from "@/lib/onoff/people-csv";
import { memberLinkError, readPeopleSort, sortPeople } from "@/lib/onoff/people";
import { readAdminCsv, reconcile } from "@/lib/onoff/reconcile";
import { groupServiceAccounts, readServiceSort, sortServiceAccounts } from "@/lib/onoff/service-accounts";
import { planServiceTemplates } from "@/lib/onoff/templates";
import { CsvFormatError, type AuditEntry } from "@/lib/onoff/types";

// ── 行の作り方 ────────────────────────────────────────────

const D = (s: string) => parseDate(s)!;
const T0 = new Date("2026-01-01T00:00:00Z");
const TODAY = D("2026-12-21");

function person(id: number, name: string, over: Partial<HrPerson> = {}): HrPerson {
  return {
    id,
    name,
    nameKana: null,
    email: null,
    emails: [],
    company: null,
    department: null,
    employment: null,
    employeeNo: null,
    status: "ACTIVE",
    joinDate: null,
    leaveDate: null,
    note: null,
    memberId: null,
    createdAt: T0,
    updatedAt: T0,
    ...over,
  };
}

function service(id: number, name: string, over: Partial<HrService> = {}): HrService {
  return {
    id,
    name,
    teamId: 1,
    adminUrl: null,
    seatLimit: null,
    fields: [],
    employments: [],
    companies: [],
    autoTasks: true,
    renewalDate: null,
    billing: null,
    unitPrice: null,
    fixedPrice: null,
    checkedAt: null,
    checkedBy: null,
    note: null,
    active: true,
    sortOrder: id * 10,
    defaultOnJoin: false,
    createdAt: T0,
    updatedAt: T0,
    ...over,
  };
}

function account(id: number, serviceId: number, personId: number | null, over: Partial<HrAccount> = {}): HrAccount {
  return {
    id,
    serviceId,
    personId,
    displayName: `a${id}`,
    loginId: null,
    status: "ACTIVE",
    startedAt: null,
    endedAt: null,
    attrs: {},
    note: null,
    createdByTaskId: null,
    deletedByTaskId: null,
    createdAt: T0,
    updatedAt: T0,
    ...over,
  };
}

function asset(id: number, over: Partial<HrAsset> = {}): HrAsset {
  return {
    id,
    category: "ノートPC",
    assetNo: null,
    status: "保管",
    name: null,
    spec: null,
    personId: null,
    holder: null,
    place: null,
    phone: null,
    attrs: {},
    note: null,
    createdAt: T0,
    updatedAt: T0,
    ...over,
  };
}

/** 呼ばれた中身を貯める偽の store。 */
function fakeStore() {
  let nextId = 1000;
  const calls = {
    createAccount: [] as AccountInsert[],
    updateAccount: [] as { id: number; patch: AccountPatch }[],
    createPerson: [] as PersonInsert[],
    updatePerson: [] as { id: number; patch: PersonPatch }[],
    createAsset: [] as AssetInsert[],
    updateAsset: [] as { id: number; patch: AssetPatch }[],
    audit: [] as AuditEntry[],
  };
  const total = () => Object.values(calls).reduce((n, xs) => n + xs.length, 0);
  return {
    calls,
    total,
    store: {
      createAccount: async (data: AccountInsert) => {
        calls.createAccount.push(data);
        return account(nextId++, data.serviceId, data.personId, { ...data, attrs: data.attrs });
      },
      updateAccount: async (id: number, patch: AccountPatch) => {
        calls.updateAccount.push({ id, patch });
        return account(id, 0, null, patch as Partial<HrAccount>);
      },
      createPerson: async (data: PersonInsert) => {
        calls.createPerson.push(data);
        return person(nextId++, data.name, data as Partial<HrPerson>);
      },
      updatePerson: async (id: number, patch: PersonPatch) => {
        calls.updatePerson.push({ id, patch });
        return person(id, "x", patch as Partial<HrPerson>);
      },
      createAsset: async (data: AssetInsert) => {
        calls.createAsset.push(data);
        return asset(nextId++, data as Partial<HrAsset>);
      },
      updateAsset: async (id: number, patch: AssetPatch) => {
        calls.updateAsset.push({ id, patch });
        return asset(id, patch as Partial<HrAsset>);
      },
      audit: async (e: AuditEntry) => {
        calls.audit.push(e);
      },
    },
  };
}

const FIELDS: FieldDef[] = [
  { key: "role", label: "権限", type: "select", options: ["管理者", "一般"] },
  { key: "teams", label: "チーム", type: "multi", options: ["人事・労務", "CR"] },
  { key: "memo", label: "社員番号", type: "text" },
];

// ── CSV ───────────────────────────────────────────────────

describe("入退社 CSV の読み書き", () => {
  it("出力で ' を付けた危ないセルは、取り込みで元に戻る（往復で変わらない）", () => {
    const cells = ["=SUM(A1)", "-5", "+81", "@x", "ふつう", "'そのまま"];
    const back = readCsv(new TextEncoder().encode(toCsv([cells])))[0];
    expect(back).toEqual(cells);
  });

  it("' の次が危ない文字でなければ ' を消さない", () => {
    expect(unescapeCell("'abc")).toBe("'abc");
    expect(unescapeCell("'=1")).toBe("=1");
  });

  it("Shift_JIS の CSV も読める", () => {
    // 「氏名」を Shift_JIS で
    const sjis = new Uint8Array([0x8e, 0x81, 0x96, 0xbc]);
    expect(decodeCsv(sjis)).toBe("氏名");
  });

  it("閉じていない \" は利用者向けのエラーにする", () => {
    expect(() => readCsv(new TextEncoder().encode('a,"b\n'))).toThrow(CsvFormatError);
  });

  it("CSV の日付は 2026/1/5 も読む。存在しない日は null", () => {
    expect(parseLooseDate("2026/1/5")?.toISOString()).toBe("2026-01-05T00:00:00.000Z");
    expect(parseLooseDate("2026-02-30")).toBeNull();
    expect(parseDate("2026-1-5")).toBeNull();
  });

  it("今日は日本時間で決める", () => {
    expect(todayJst(Date.parse("2026-12-20T15:30:00Z")).toISOString()).toBe("2026-12-21T00:00:00.000Z");
  });
});

// ── アカウント ─────────────────────────────────────────────

describe("サービス固有の項目", () => {
  it("項目定義：名前の無い行を捨て、key を振り、重なりに _ を足す。読めない JSON は空", () => {
    const defs = parseFieldDefs(JSON.stringify([{ label: " 権限 ", type: "select", options: [" A ", ""] }, { label: "" }, { key: "k", label: "x" }, { key: "k", label: "y", type: "bad" }]), 0);
    expect(defs).toEqual([
      { key: "f00", label: "権限", type: "select", options: ["A"] },
      { key: "k", label: "x", type: "text" },
      { key: "k_", label: "y", type: "text" },
    ]);
    expect(parseFieldDefs("{")).toEqual([]);
    expect(parseFieldDefs('{"a":1}')).toEqual([]);
  });

  it("フォームから読む（複数選ぶは配列、空は入れない）", () => {
    const fd = new FormData();
    fd.set("attr.role", " 管理者 ");
    fd.append("attr.teams", "CR");
    fd.append("attr.teams", "人事・労務");
    fd.set("attr.memo", "");
    expect(readAttrs(FIELDS, fd)).toEqual({ role: "管理者", teams: ["CR", "人事・労務"] });
  });

  it("CSV の「項目：値 / 項目：値」を読む。無い項目は unknown に、複数は「、」区切り", () => {
    const r = parseAttrs(FIELDS, "権限：一般 / チーム：人事・労務、CR / 部署：営業");
    expect(r.attrs).toEqual({ role: "一般", teams: ["人事・労務", "CR"] });
    expect(r.unknown).toEqual(["部署"]);
  });

  it("画面の要約は項目の順", () => {
    expect(attrSummary(FIELDS, { teams: ["CR"], role: "一般" })).toContain("一般");
  });
});

describe("月額・棚卸し・更新日", () => {
  it("月額 = 固定 + 単価 × 契約数（無ければ利用中の数）。単価も固定も無ければ null", () => {
    expect(monthlyCost({ unitPrice: 1000, fixedPrice: 500, seatLimit: 10 }, 3)).toBe(10500);
    expect(monthlyCost({ unitPrice: 1000, fixedPrice: null, seatLimit: null }, 3)).toBe(3000);
    expect(monthlyCost({ unitPrice: null, fixedPrice: null, seatLimit: 5 }, 3)).toBeNull();
  });

  it("棚卸し：一度もしていない・180 日以上前は要棚卸し", () => {
    expect(checkStatus({ checkedAt: null }, TODAY).stale).toBe(true);
    expect(checkStatus({ checkedAt: D("2026-06-24") }, TODAY).stale).toBe(true); // 180 日前
    expect(checkStatus({ checkedAt: D("2026-06-25") }, TODAY).stale).toBe(false); // 179 日前
  });

  it("更新日を進める：年払いは 1 年、それ以外は 1 か月", () => {
    expect(nextRenewal(D("2026-03-31"), "年払い").toISOString().slice(0, 10)).toBe("2027-03-31");
    expect(nextRenewal(D("2026-01-15"), "月払い").toISOString().slice(0, 10)).toBe("2026-02-15");
    expect(nextRenewal(D("2026-01-15"), null).toISOString().slice(0, 10)).toBe("2026-02-15");
  });
});

describe("アカウント CSV の取り込み", () => {
  const canva = service(1, "Canva", { fields: FIELDS });
  const slack = service(2, "Slack");
  const taro = person(1, "山田 太郎", { email: "taro@x.jp", emails: ["taro@x.jp"] });
  const hanako = person(2, "佐藤 花子");
  const data = () => ({
    services: [canva, slack],
    people: [taro, hanako],
    accounts: [account(10, 1, 1, { displayName: "山田 太郎", loginId: "taro@x.jp" }), account(11, 2, 2, { displayName: "佐藤 花子" })],
  });
  const H = ["ID", "サービス", "社員", "表示名", "メール / ID", "状態", "開始日", "終了日", "サービス固有の項目", "メモ"];

  it("確認だけなら store を一度も呼ばず、件数だけ返す", async () => {
    const f = fakeStore();
    const r = await importAccounts([H, ["", "Canva", "佐藤 花子", "", "", "利用中", "", "", "", ""], ["10", "Canva", "", "", "", "削除済み", "", "", "", ""]], data(), { dryRun: true, today: TODAY }, f.store);
    expect(r).toMatchObject({ created: 1, updated: 1, unchanged: 0 });
    expect(f.total()).toBe(0);
  });

  it("ID で当てて削除済みにすると、終了日が空なら今日を入れる", async () => {
    const f = fakeStore();
    await importAccounts([H, ["10", "Canva", "", "", "", "削除済み", "", "", "", ""]], data(), { dryRun: false, today: TODAY }, f.store);
    expect(f.calls.updateAccount).toEqual([{ id: 10, patch: { status: "DELETED", endedAt: TODAY } }]);
    expect(f.calls.audit[0]).toMatchObject({ entity: "account", entityId: 10, action: "削除済みに" });
  });

  it("同じサービスのメール / ID で当てる。空欄のセルは消さない", async () => {
    const f = fakeStore();
    const r = await importAccounts([H, ["", "Canva", "", "", "TARO@x.jp", "", "", "", "", ""]], data(), { dryRun: false, today: TODAY }, f.store);
    expect(r).toMatchObject({ created: 0, updated: 1 });
    expect(f.calls.updateAccount[0]).toEqual({ id: 10, patch: { loginId: "TARO@x.jp" } });
  });

  it("新しく追加するとき：社員を氏名で探し、メールは社員のアドレス", async () => {
    const f = fakeStore();
    await importAccounts([H, ["", "Slack", "山田太郎", "", "", "", "2026/4/1", "", "", ""]], data(), { dryRun: false, today: TODAY }, f.store);
    expect(f.calls.createAccount[0]).toMatchObject({ serviceId: 2, personId: 1, displayName: "山田 太郎", loginId: "taro@x.jp", status: "ACTIVE", startedAt: D("2026-04-01") });
  });

  it("登録されていないサービス・読めない状態の行は読み飛ばす", async () => {
    const f = fakeStore();
    const r = await importAccounts([H, ["", "Zoom", "山田 太郎", "", "", "", "", "", "", ""], ["", "Canva", "山田 太郎", "", "", "使ってる", "", "", "", ""]], data(), { dryRun: false, today: TODAY }, f.store);
    expect(r.skipped).toHaveLength(2);
    expect(r.skipped[0]).toContain("Zoom");
    expect(f.total()).toBe(0);
  });

  it("ID がほかのサービスのものなら読み飛ばす", async () => {
    const f = fakeStore();
    const r = await importAccounts([H, ["11", "Canva", "", "", "", "停止中", "", "", "", ""]], data(), { dryRun: false, today: TODAY }, f.store);
    expect(r.skipped[0]).toContain("サービス欄と合いません");
    expect(f.total()).toBe(0);
  });

  it("候補が複数で決められない行は読み飛ばす（固有の項目で 1 件に絞れれば当てる）", async () => {
    const d = data();
    d.accounts.push(account(12, 1, 1, { displayName: "山田 太郎", attrs: { role: "一般" } }), account(13, 1, 1, { displayName: "山田 太郎", attrs: { role: "管理者" } }));
    d.accounts[0] = account(10, 1, null, { displayName: "共有", loginId: "share@x.jp" });
    const f = fakeStore();
    const r = await importAccounts(
      [H, ["", "Canva", "山田 太郎", "", "", "停止中", "", "", "", ""], ["", "Canva", "山田 太郎", "", "", "停止中", "", "", "権限：管理者", ""]],
      d,
      { dryRun: false, today: TODAY },
      f.store,
    );
    expect(r.skipped).toHaveLength(1);
    expect(f.calls.updateAccount).toEqual([{ id: 13, patch: { status: "STOPPED" } }]);
  });

  it("サービスの列が無いときは onlyServiceId が要る", async () => {
    const f = fakeStore();
    await expect(importAccounts([["表示名"], ["x"]], data(), { dryRun: true, today: TODAY }, f.store)).rejects.toThrow(CsvFormatError);
    const r = await importAccounts([["表示名"], ["新しい人"]], data(), { dryRun: true, onlyServiceId: 2, today: TODAY }, f.store);
    expect(r.created).toBe(1);
  });

  it("出力 → 取り込みで変化なし（往復）", async () => {
    const d = data();
    const rows = accountRows(d.accounts.map((a) => ({ ...a, service: a.serviceId === 1 ? canva : slack, person: d.people.find((p) => p.id === a.personId) ?? null })));
    const csv = readCsv(new TextEncoder().encode(toCsv(rows)));
    const f = fakeStore();
    const r = await importAccounts(csv, d, { dryRun: false, today: TODAY }, f.store);
    expect(r).toMatchObject({ created: 0, updated: 0, unchanged: 2 });
    expect(f.total()).toBe(0);
  });
});

// ── 人ごとの表 ─────────────────────────────────────────────

describe("人ごとの表", () => {
  const svcs = [service(1, "Canva"), service(2, "Slack")];
  const taro = person(1, "山田 太郎", { company: "A社" });
  const jiro = person(2, "山田 次郎", { status: "LEFT", company: "B社" });

  it("絞り込みの読み取り（知らない値は既定）", () => {
    expect(readMatrixFilter({ status: "LEFT", company: " A社 ", has: "1" })).toEqual({ status: "LEFT", company: "A社", q: "", onlyWithAccounts: true });
    expect(readMatrixFilter({ status: "x", constructor: "1" }).status).toBe("ACTIVE");
  });

  it("セル：1 件 ●、複数は数、すべて停止なら「停止」、削除済みは数えない", () => {
    const rows = buildMatrix(
      svcs,
      [taro, jiro],
      [
        { personId: 1, serviceId: 1, status: "ACTIVE" },
        { personId: 1, serviceId: 2, status: "ACTIVE" },
        { personId: 1, serviceId: 2, status: "STOPPED" },
        { personId: 2, serviceId: 1, status: "STOPPED" },
        { personId: 2, serviceId: 2, status: "DELETED" },
        { personId: null, serviceId: 1, status: "ACTIVE" },
      ],
      { status: "all", company: "", q: "", onlyWithAccounts: false },
    );
    expect(rows.map((r) => r.cells.map(cellLabel))).toEqual([
      ["●", "2"],
      ["停止", ""],
    ]);
    expect(rows.map((r) => r.total)).toEqual([3, 1]);
  });

  it("セルの読み方", () => {
    expect(readCell("●", false)).toEqual({ kind: "active" });
    expect(readCell("１", false)).toEqual({ kind: "active" });
    expect(readCell("停止", false)).toEqual({ kind: "stopped" });
    expect(readCell("×", false)).toEqual({ kind: "none" });
    expect(readCell("3", false)).toEqual({ kind: "count", n: 3 });
    expect(readCell("", false)).toEqual({ kind: "keep" });
    expect(readCell("", true)).toEqual({ kind: "none" });
    expect(readCell("たぶん", false)).toBeNull();
  });

  it("取り込み：● で作る・× で削除済み・削除済みがあれば戻す。確認だけなら呼ばない", async () => {
    const accounts = [account(10, 1, 1, { status: "ACTIVE" }), account(11, 2, 2, { status: "DELETED", updatedAt: new Date("2026-02-01T00:00:00Z") })];
    const rows = [
      ["ID", "氏名", "Canva", "Slack"],
      ["1", "山田 太郎", "×", "●"],
      ["2", "山田 次郎", "", "停止"],
    ];
    const dry = fakeStore();
    const r0 = await importAccountMatrix(rows, { services: svcs, people: [taro, jiro], accounts }, { dryRun: true, blankIsNone: false, today: TODAY }, dry.store);
    expect(r0.changed).toBe(3);
    expect(dry.total()).toBe(0);

    const f = fakeStore();
    await importAccountMatrix(rows, { services: svcs, people: [taro, jiro], accounts }, { dryRun: false, blankIsNone: false, today: TODAY }, f.store);
    expect(f.calls.updateAccount).toEqual([
      { id: 10, patch: { status: "DELETED", endedAt: TODAY } },
      { id: 11, patch: { status: "STOPPED", endedAt: null } },
    ]);
    expect(f.calls.createAccount).toEqual([
      { serviceId: 2, personId: 1, displayName: "山田 太郎", loginId: null, status: "ACTIVE", startedAt: TODAY, endedAt: null, attrs: {}, note: null },
    ]);
    expect(f.calls.audit).toHaveLength(3);
  });

  it("取り込み：見つからない人の行は読み飛ばす。サービスの列が無ければ止める", async () => {
    const f = fakeStore();
    const r = await importAccountMatrix([["氏名", "Canva"], ["だれか", "●"]], { services: svcs, people: [taro], accounts: [] }, { dryRun: false, blankIsNone: false, today: TODAY }, f.store);
    expect(r.skipped).toHaveLength(1);
    await expect(importAccountMatrix([["氏名", "Zoom"]], { services: svcs, people: [taro], accounts: [] }, { dryRun: true, blankIsNone: false, today: TODAY }, f.store)).rejects.toThrow(
      CsvFormatError,
    );
  });

  it("出力 → 取り込みで変化なし（往復）", async () => {
    const accounts = [account(10, 1, 1), account(11, 2, 1), account(12, 2, 1), account(13, 1, 2, { status: "STOPPED" })];
    const matrix = buildMatrix(svcs, [taro, jiro], accounts, { status: "all", company: "", q: "", onlyWithAccounts: false });
    const csv = readCsv(new TextEncoder().encode(toCsv(matrixRows(svcs, matrix))));
    const f = fakeStore();
    const r = await importAccountMatrix(csv, { services: svcs, people: [taro, jiro], accounts }, { dryRun: false, blankIsNone: true, today: TODAY }, f.store);
    expect(r.changed).toBe(0);
    expect(f.total()).toBe(0);
  });
});

// ── 社員 ──────────────────────────────────────────────────

describe("社員 CSV の取り込み", () => {
  const H = ["ID", "氏名", "フリガナ", "在籍状況", "所属会社", "社員番号", "メール", "入社日"];
  const base = () => [person(1, "山田 太郎", { email: "taro@x.jp", emails: ["taro@x.jp"], employeeNo: "7" }), person(2, "鈴木 一郎"), person(3, "鈴木 一郎")];

  it("見出しの上にタイトル行があっても読む。確認だけなら呼ばない", async () => {
    const f = fakeStore();
    const r = await importPeople([["社員リスト"], H, ["", "新人 さん", "", "在籍", "", "", "", "2027/4/1"]], { people: base() }, { dryRun: true }, f.store);
    expect(r.created).toBe(1);
    expect(f.total()).toBe(0);
  });

  it("メール＋氏名で当てる。メールが同じでも氏名が違えば別の人", async () => {
    const f = fakeStore();
    const r = await importPeople(
      [H, ["", "山田 太郎", "ヤマダ タロウ", "", "", "", "taro@x.jp", ""], ["", "山田 花子", "", "", "", "", "taro@x.jp", ""]],
      { people: base() },
      { dryRun: false },
      f.store,
    );
    expect(r).toMatchObject({ created: 1, updated: 1 });
    expect(f.calls.updatePerson[0]).toMatchObject({ id: 1, patch: { nameKana: "ヤマダ タロウ" } });
    expect(f.calls.createPerson[0]).toMatchObject({ name: "山田 花子", emails: ["taro@x.jp"] });
  });

  it("社員番号＋氏名で当てる（.0 は落とす）。同名が複数で手がかりが無ければ追加になる", async () => {
    const f = fakeStore();
    const r = await importPeople([H, ["", "山田太郎", "", "退職", "", "7.0", "", ""], ["", "鈴木 一郎", "", "", "", "", "", ""]], { people: base() }, { dryRun: false }, f.store);
    expect(f.calls.updatePerson[0]).toMatchObject({ id: 1, patch: { status: "LEFT" } });
    expect(f.calls.audit[0].summary).toContain("退職");
    expect(r.created).toBe(1);
  });

  it("休職はメモに「休職中」。氏名が長すぎる行は読み飛ばす", async () => {
    const f = fakeStore();
    const r = await importPeople([H, ["1", "山田 太郎", "", "休職", "", "", "", ""], ["", "あ".repeat(41), "", "", "", "", "", ""]], { people: base() }, { dryRun: false }, f.store);
    // 在籍のままなので状態は差分に入らない
    expect(f.calls.updatePerson[0].patch).toEqual({ note: "休職中", emails: ["taro@x.jp"] });
    expect(r.skipped).toHaveLength(1);
  });

  it("「氏名」が無ければ止める", async () => {
    await expect(importPeople([["名前"]], { people: [] }, { dryRun: true }, fakeStore().store)).rejects.toThrow(CsvFormatError);
  });

  it("出力 → 取り込みで変化なし（往復）。サービスの列があれば見分ける", async () => {
    const people = base();
    const svcs = [service(1, "Canva")];
    const matrix = buildMatrix(svcs, people, [], { status: "all", company: "", q: "", onlyWithAccounts: false });
    const csv = readCsv(new TextEncoder().encode(toCsv(peopleRows(svcs, matrix))));
    expect(hasServiceColumns(csv, svcs)).toBe(true);
    expect(hasServiceColumns(csv, [service(9, "Zoom")])).toBe(false);
    const f = fakeStore();
    const r = await importPeople(csv, { people }, { dryRun: false }, f.store);
    expect(r).toMatchObject({ created: 0, updated: 0, unchanged: 3 });
    expect(f.total()).toBe(0);
  });
});

describe("社員一覧の並べ替え", () => {
  it("既定は 会社の順 → 雇用区分 → フリガナ", () => {
    const rows = [
      { ...person(1, "b", { company: "株式会社メビウス製薬", employment: "正社員", nameKana: "ビ" }), accountCount: 0 },
      { ...person(2, "a", { company: "株式会社メビウス製薬", employment: "代表取締役", nameKana: "エ" }), accountCount: 0 },
    ];
    expect(sortPeople(rows, readPeopleSort(undefined), 1).map((p) => p.id)).toEqual([2, 1]);
  });

  it("空欄はいつも下。アカウント数の 0 は値として並ぶ", () => {
    const rows = [
      { ...person(1, "a", { department: null }), accountCount: 0 },
      { ...person(2, "b", { department: "人事" }), accountCount: 2 },
    ];
    expect(sortPeople(rows, "department", -1).map((p) => p.id)).toEqual([2, 1]);
    expect(sortPeople(rows, "accounts", 1).map((p) => p.id)).toEqual([1, 2]);
    expect(readPeopleSort("__proto__")).toBe("company");
  });
});

// ── 貸与物 ─────────────────────────────────────────────────

describe("貸与物", () => {
  it("人が持っている状態はリースも含み、一覧の「貸与」の枠と同じ", () => {
    expect([...HELD_STATUSES].sort()).toEqual(["リース", "利用中", "利用予定"].sort());
    for (const s of ["利用中", "利用予定", "リース", "保管", "廃棄予定", "廃棄済み", "譲渡", "故障", "使用不可", "返却済み"]) {
      expect(isHeldStatus(s)).toBe(assetInView("lent", s));
    }
  });
  it("does not treat stored or disposed assets as held（保管・廃棄・返却済みは返してもらう対象にしない）", () => {
    for (const s of ["保管", "廃棄済み", "返却済み", "故障"]) expect(isHeldStatus(s)).toBe(false);
  });
  it("枠：貸与・保管以外はすべて「廃棄」の枠", () => {
    expect(assetInView("lent", "リース")).toBe(true);
    expect(assetInView("stock", "保管")).toBe(true);
    expect(assetInView("gone", "故障")).toBe(true);
    expect(assetInView("gone", "利用中")).toBe(false);
    expect(normalizeStatus("保管中")).toBe("保管");
    expect(normalizeStatus("")).toBe("保管");
  });

  it("その他の項目：「項目：値」の行・CSV の「 / 」区切り", () => {
    expect(linesToAttrs("PIN：1234\nIP: 10.0.0.1\n空：")).toEqual({ PIN: "1234", IP: "10.0.0.1" });
    expect(csvToAttrs("PIN：1234 / IP：10.0.0.1")).toEqual({ PIN: "1234", IP: "10.0.0.1" });
  });

  const people = [person(1, "山田 太郎"), person(2, "鈴木 一郎", { status: "LEFT" }), person(3, "鈴木 一郎")];
  const H = ["No", "管理番号", "利用状況", "デバイス名", "利用者", "F-Secure"];

  it("元スプシの形を読む：利用者は社員に当て（同名なら在籍者）、知らない見出しはその他の項目に。確認だけなら呼ばない", async () => {
    const rows = [H, ["1", "IS-1", "保管中", "MacBook Air", "鈴木 一郎", "●"], ["2", "IS-2", "利用中", "iPhone", "会議室", "-"]];
    const dry = fakeStore();
    expect((await importAssets(rows, { people, assets: [] }, { dryRun: true, category: "ノートPC" }, dry.store)).created).toBe(2);
    expect(dry.total()).toBe(0);

    const f = fakeStore();
    await importAssets(rows, { people, assets: [] }, { dryRun: false, category: "ノートPC" }, f.store);
    expect(f.calls.createAsset[0]).toMatchObject({ category: "ノートPC", assetNo: "IS-1", status: "保管", personId: 3, attrs: { "F-Secure": "●" } });
    expect(f.calls.createAsset[1]).toMatchObject({ holder: "会議室", attrs: {} });
    expect(f.calls.createAsset[1].personId).toBeUndefined();
  });

  it("種別の列も種別の指定も無ければ止める。読めない種別は読み飛ばす", async () => {
    await expect(importAssets([["管理番号"], ["x"]], { people, assets: [] }, { dryRun: true }, fakeStore().store)).rejects.toThrow(CsvFormatError);
    const r = await importAssets([["種別", "管理番号"], ["冷蔵庫", "x"]], { people, assets: [] }, { dryRun: true }, fakeStore().store);
    expect(r.skipped).toHaveLength(1);
  });

  it("管理番号で当てる。社員に当たったら「その他の利用者」は空に。台帳に同じ番号が複数なら読み飛ばす", async () => {
    const assets = [asset(1, { assetNo: "IS-1", holder: "倉庫" }), asset(2, { assetNo: "IS-9" }), asset(3, { assetNo: "IS-9" })];
    const f = fakeStore();
    const r = await importAssets([["種別", "管理番号", "利用者（社員）"], ["ノートPC", "IS-1", "山田太郎"], ["ノートPC", "IS-9", ""]], { people, assets }, { dryRun: false }, f.store);
    expect(f.calls.updateAsset).toEqual([{ id: 1, patch: { personId: 1, holder: null } }]);
    expect(r.skipped[0]).toContain("複数");
  });

  it("CSV の中で同じ管理番号が 2 回出たら、2 回目は別の物として追加", async () => {
    const f = fakeStore();
    const r = await importAssets([["種別", "管理番号"], ["ノートPC", "IS-1"], ["ノートPC", "IS-1"]], { people, assets: [] }, { dryRun: false }, f.store);
    expect(r.created).toBe(2);
  });

  it("出力 → 取り込みで変化なし（往復。備考の PIN もそのまま）", async () => {
    const assets = [
      asset(1, { assetNo: "IS-1", status: "利用中", personId: 1, attrs: { PIN: "0000" }, note: "PIN 1234" }),
      asset(2, { assetNo: "IS-2", category: "携帯電話", holder: "会議室", phone: "090-0000-0000" }),
    ];
    const csv = readCsv(new TextEncoder().encode(toCsv(assetRows(assets.map((a) => ({ ...a, person: a.personId === 1 ? { name: "山田 太郎" } : null }))))));
    const f = fakeStore();
    const r = await importAssets(csv, { people, assets }, { dryRun: false }, f.store);
    expect(r).toMatchObject({ created: 0, updated: 0, unchanged: 2 });
  });
});

// ── 契約 ──────────────────────────────────────────────────

describe("契約", () => {
  const team = { id: 1, key: "it", name: "情シス", defaultAssigneeId: null, sortOrder: 0 };
  const svcs = [service(1, "Canva", { renewalDate: D("2027-01-10"), seatLimit: 5, unitPrice: 1000 }), service(2, "Slack"), service(3, "Zoom", { renewalDate: D("2026-12-25") })];

  it("一覧は更新日の近い順（無いものは後ろ）。空き = 契約数 −（利用中＋停止中）", () => {
    const counts: Record<string, number> = { "1:ACTIVE": 4, "1:STOPPED": 2 };
    const rows = contractRows(
      svcs.map((s) => ({ ...s, team })),
      (id, st) => counts[`${id}:${st}`] ?? 0,
      TODAY,
    );
    expect(rows.map((r) => r.s.name)).toEqual(["Zoom", "Canva", "Slack"]);
    expect(rows[1]).toMatchObject({ free: -1, monthly: 5000, yearly: 60000, daysLeft: 20 });
  });

  it("CSV：空欄は今の値を残す。読めない値の行・知らないサービスは読み飛ばす", () => {
    const { inputs, skipped } = parseContractCsv(
      [
        ["サービス", "支払い", "更新日", "契約数", "1アカウントの月額", "棚卸し日"],
        ["Canva", "年払い", "", "10", "1,200円", "2026/12/1"],
        ["Slack", "週払い", "", "", "", ""],
        ["Zoom", "", "", "-1", "", ""],
        ["Teams", "", "", "", "", ""],
      ],
      svcs,
    );
    expect([...inputs.entries()]).toEqual([[1, { billing: "年払い", seatLimit: 10, unitPrice: 1200, checkedAt: D("2026-12-01") }]]);
    expect(skipped).toHaveLength(3);
  });

  it("変わった項目だけを拾う", () => {
    const changes = diffContracts(
      svcs,
      new Map([
        [1, { seatLimit: 5, unitPrice: 900, renewalDate: D("2027-01-10") }],
        [2, { billing: null }],
      ]),
    );
    expect(changes).toHaveLength(1);
    expect(changes[0].diff).toEqual(["unitPrice"]);
    expect(changes[0].summary).toBe("1アカウントの月額 1000 → 900");
  });
});

// ── 棚卸し ─────────────────────────────────────────────────

describe("棚卸し（管理画面の CSV との突き合わせ）", () => {
  it("メールが一番多い列と、名前らしい見出しの列を使う。メールの列が無ければ null", () => {
    const csv = readAdminCsv([
      ["表示名", "Email", "メモ"],
      ["山田", "Taro@x.jp", "a@b.c"],
      ["佐藤", "hanako@x.jp", ""],
    ]);
    expect([...(csv ?? new Map())]).toEqual([
      ["taro@x.jp", "山田"],
      ["hanako@x.jp", "佐藤"],
    ]);
    expect(readAdminCsv([["名前"], ["山田"]])).toBeNull();
  });

  it("台帳のメール / ID と社員のアドレスで照合し、片方にだけあるものを出す", () => {
    const csv = new Map([
      ["taro@x.jp", "山田"],
      ["old@x.jp", ""],
      ["new@x.jp", "新人"],
    ]);
    const r = reconcile(
      csv,
      [
        { id: 1, displayName: "山田", loginId: null, person: { email: "taro@x.jp", emails: [] } },
        { id: 2, displayName: "退職者", loginId: "gone@x.jp", person: null },
      ],
      [
        { id: 9, name: "古い人", email: null, emails: ["old@x.jp"] },
      ],
    );
    expect(r.matched).toBe(1);
    expect(r.onlyLedger).toEqual([{ id: 2, name: "退職者", loginId: "gone@x.jp" }]);
    expect(r.onlyCsv).toEqual([
      { email: "old@x.jp", name: "", personId: 9, personName: "古い人" },
      { email: "new@x.jp", name: "新人", personId: null, personName: null },
    ]);
  });
});

// ── サービスのページの並べ方 ───────────────────────────────

describe("サービスのページの並べ方", () => {
  const fields: FieldDef[] = [
    { key: "co", label: "会社", type: "select", options: ["B社", "A社"] },
    { key: "no", label: "社員番号", type: "text" },
  ];
  const row = (displayName: string, attrs: Record<string, string>, status: "ACTIVE" | "DELETED" = "ACTIVE") => ({ displayName, attrs, status, person: null });

  it("既定は「会社・テナント」の項目。選択肢の順 → 社員番号 → 名前、空欄と削除済みは下。見出しでまとめる", () => {
    const key = readServiceSort(undefined, fields);
    expect(key).toBe("attr:co");
    const sorted = sortServiceAccounts([row("c", { co: "A社", no: "2" }), row("x", {}), row("a", { co: "A社", no: "10" }), row("b", { co: "B社" }), row("d", { co: "B社" }, "DELETED")], fields, key);
    expect(sorted.map((r) => r.displayName)).toEqual(["b", "c", "a", "x", "d"]);
    expect(groupServiceAccounts(sorted, fields, key).map((g) => [g.label, g.items.length])).toEqual([
      ["B社", 1],
      ["A社", 2],
      ["（未入力）", 1],
      ["削除済み", 1],
    ]);
    expect(readServiceSort("attr:zzz", [])).toBe("name");
    expect(groupServiceAccounts(sorted, fields, "name")).toHaveLength(1);
  });
});

// ── 手順ひな形 ─────────────────────────────────────────────

describe("サービスの入社・退職の手順ひな形", () => {
  const s = { id: 5, name: "Canva", teamId: 2, employments: ["正社員"], companies: [], autoTasks: true, active: true };

  it("無ければ作成（3営業日前）と削除（退職日の翌日）を足す。並び順は最大 + 10 から", () => {
    const plan = planServiceTemplates(s, [], 40);
    expect(plan.active).toBe(true);
    expect(plan.create.map((t) => [t.serviceAction, t.kind, t.anchor, t.offsetDays, t.businessDays, t.title, t.sortOrder])).toEqual([
      ["CREATE", "JOIN", "JOIN_DATE", -3, true, "Canva のアカウントを作成する", 60],
      ["DELETE", "LEAVE", "LEAVE_DATE", 1, false, "Canva のアカウントを削除する", 70],
    ]);
    expect(plan.create[0].employments).toEqual(["正社員"]);
    expect(plan.create[1].employments).toEqual([]);
  });

  it("あれば足さず、作成手順の条件だけ合わせる", () => {
    const plan = planServiceTemplates(s, ["CREATE", "DELETE"], 40);
    expect(plan.create).toEqual([]);
    expect(plan.syncCreate).toEqual({ employments: ["正社員"], companies: [] });
  });

  it("自動作成をやめた・使っていないサービスは、ひな形を使わない状態に", () => {
    expect(planServiceTemplates({ ...s, autoTasks: false }, ["CREATE"], 0)).toEqual({ create: [], syncCreate: null, active: false });
    expect(planServiceTemplates({ ...s, active: false }, [], 0).active).toBe(false);
  });
});

describe("案件の基準日の表示", () => {
  it("入社は入社日、退職は最終出勤と退職日", () => {
    expect(caseBaseLabel({ kind: "JOIN", joinDate: D("2026-04-01"), lastWorkDate: null, leaveDate: null })).toBe("入社 2026/4/1（水）");
    expect(caseBaseLabel({ kind: "LEAVE", joinDate: null, lastWorkDate: D("2026-03-20"), leaveDate: D("2026-03-31") })).toBe("最終出勤 2026/3/20（金） / 退職 2026/3/31（火）");
  });
});

describe("社員と職制ハブのメンバーのひも付け", () => {
  const m = { name: "見本 太郎", archived: false };
  it("外す・今のまま・まだ誰ともひも付いていない在籍中のメンバーは通す", () => {
    expect(memberLinkError(null, 5, null, null, 1)).toBeNull();
    expect(memberLinkError(5, 5, { ...m, archived: true }, { id: 1, name: "見本 太郎" }, 1)).toBeNull();
    expect(memberLinkError(5, null, m, null, 1)).toBeNull();
    expect(memberLinkError(5, null, m, { id: 1, name: "見本 太郎" }, 1)).toBeNull();
  });
  it("does not link a member already linked to another person（ほかの社員にひも付いているメンバーは止める）", () => {
    expect(memberLinkError(5, null, m, { id: 2, name: "別の人" }, 1)).toMatch(/社員「別の人」にひも付いています/);
    expect(memberLinkError(5, null, m, { id: 2, name: "別の人" }, null)).toMatch(/ひも付いています/);
  });
  it("does not link a missing or archived member（いない・アーカイブ済みのメンバーは止める）", () => {
    expect(memberLinkError(5, null, null, null, 1)).toBe("職制ハブのメンバーが見つかりません");
    expect(memberLinkError(5, 3, { ...m, archived: true }, null, 1)).toMatch(/アーカイブ済み/);
  });
});

describe("一目の次の期日", () => {
  it("今日より前だけ期限切れ。今日・先・期日なしは期限切れにしない", () => {
    const today = new Date(Date.UTC(2026, 11, 21));
    expect(isOverdueDue(new Date(Date.UTC(2026, 11, 20)), today)).toBe(true);
    expect(isOverdueDue(today, today)).toBe(false);
    expect(isOverdueDue(new Date(Date.UTC(2026, 11, 22)), today)).toBe(false);
    expect(isOverdueDue(null, today)).toBe(false);
  });
});
