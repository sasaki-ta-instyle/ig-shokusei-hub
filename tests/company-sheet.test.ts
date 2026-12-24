/**
 * 会社DB（スプレッドシートの写し）の読み取り・照合・数え方・Google アダプタ。
 * フィクスチャは tests/fixtures/company-sheet.json（batchGet と同じ形。日付はシリアル値）。
 */
import { generateKeyPairSync, createVerify } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  ARCHIVE_TAB,
  PROJECT_TAB,
  SHEET_RANGES,
  SheetFormatError,
  TASK_TAB,
  headerKey,
  parseRangeName,
  parseSheet,
  serialToIsoDate,
  type ValueRange,
} from "@/lib/sheets/task-sheet";
import { makeNameMatcher, makeShokuseiMatcher, splitPeople, stripAnnotations } from "@/lib/sheets/names";
import { resolveSheet } from "@/lib/sheets/sync";
import { countByProject, filterTasks, isOverdue, parseTaskFilter } from "@/lib/sheets/view";
import { parseSpreadsheetId, spreadsheetUrl } from "@/lib/sheets/sheet-id";
import {
  SHEETS_READONLY_SCOPE,
  SheetFetchError,
  createGoogleSheetsFetcher,
  sheetsCredentialsFromEnv,
  signServiceAccountJwt,
} from "@/lib/sheets/google-sheets";

const fixture = (): ValueRange[] =>
  JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures/company-sheet.json"), "utf8")).valueRanges;

/** 本番に近いメンバー一覧（在籍中）。 */
const MEMBERS = [
  "佐々木 猛",
  "高際 兼一",
  "和田 賢弥",
  "長谷川 貴一",
  "山田 さとみ",
  "田邉 美菜子",
  "近岡 将",
  "込谷 亮",
  "阿部 安周",
  "高野 莉子",
  "小畠 翠",
  "堀内 恵梨紗",
  "西村",
].map((name, i) => ({ id: i + 1, name }));
const idOf = (name: string) => MEMBERS.find((m) => m.name === name)!.id;

const SHOKUSEI = [
  { id: 1, code: "cr", name: "CR" },
  { id: 2, code: "pr", name: "PR" },
  { id: 6, code: "mkcrm", name: "CRM・本店" },
  { id: 13, code: "mknew", name: "新規・モール" },
  { id: 10, code: "con", name: "コンサルティング" },
];

describe("parseSheet（スプレッドシートの値 → 行）", () => {
  it("プロジェクト・タスク一覧・完了・停止を数える（PJ ID が空の行・2 回目の PJ ID は飛ばす。No. が空でもタスクがあれば読む）", () => {
    const r = parseSheet(fixture());
    expect(r.projects.map((p) => p.pjId)).toEqual(["Z1", "N1", "C1", "P1"]);
    expect(r.tasks.filter((t) => !t.inArchiveTab).map((t) => t.taskNo)).toEqual(["T001", "T002", "T003", "T004", "", "T005", "T006", "T007"]);
    expect(r.tasks.filter((t) => t.inArchiveTab).map((t) => t.taskNo)).toEqual(["D001"]);
    expect(r.tasks.filter((t) => t.pjId === null).map((t) => t.taskNo)).toEqual(["T002"]);
    expect(r.warnings).toContain(`${PROJECT_TAB} 10 行目：PJ ID「Z1」が 2 回目なので読みませんでした`);
    expect(r.warnings).toContain(`${PROJECT_TAB}：PJ ID が空の行 1 件は読みませんでした`);
    expect(r.warnings).toContain(`${TASK_TAB}：No. が空のタスクが 1 件あります（No. なしで読みました）`);
    expect(r.tasks.find((t) => t.title === "No. のない行")).toMatchObject({ taskNo: "", pjId: "N1" });
    expect(r.warnings).toContain(`${TASK_TAB} 12 行目：PJ ID「N9」がプロジェクト一覧にありません`);
  });

  it("列は見出しの文字で引く（件数の列は読まない）・中身の形", () => {
    const r = parseSheet(fixture());
    expect(r.projects[1]).toEqual({
      pjId: "N1",
      division: "①新規",
      name: "広告の立て直し",
      goal: "CPA が目標に収まっている",
      ownerName: "高野",
      shokuseiLabel: "新規/モール",
      status: null,
      sortOrder: 1,
    });
    const t1 = r.tasks[0];
    expect(t1).toMatchObject({
      taskNo: "T001",
      pjId: "Z1",
      title: "タグを外す",
      doneCriteria: "外部への送信が止まった",
      assigneeName: "高際",
      collaboratorsText: "高野、赤松",
      priority: "高",
      startDate: "2026-09-15",
      dueDate: "2026-09-25",
      status: "進行中",
      delayText: "遅れ",
      note: "メモ",
      baselineDue: "2026-09-20",
      dueEnteredBy: null,
      inArchiveTab: false,
    });
    expect(r.tasks[1].dueEnteredBy).toBe("赤松");
    expect(r.tasks.find((t) => t.taskNo === "D001")).toMatchObject({ dueDate: "2026-09-15", status: "完了", inArchiveTab: true, dueEnteredBy: null });
  });

  it("範囲外の日付（6693879）と文字の日付（#VALUE!）は null にして警告を残す", () => {
    const r = parseSheet(fixture());
    expect(r.tasks.find((t) => t.taskNo === "T003")!.dueDate).toBeNull();
    expect(r.tasks.find((t) => t.taskNo === "T004")!.dueDate).toBeNull();
    expect(r.tasks.find((t) => t.taskNo === "T004")!.baselineDue).toBeNull();
    expect(r.warnings).toContain(`${TASK_TAB} 7 行目「期日」：日付として範囲外の値（6693879）なので空にしました`);
    expect(r.warnings).toContain(`${TASK_TAB} 8 行目「期日」：日付として読めない値（#VALUE!）なので空にしました`);
    expect(r.warnings).toContain(`${TASK_TAB} 8 行目「基準の期日」：日付として読めない値（#VALUE!）なので空にしました`);
  });

  it("見出しが欠けたら SheetFormatError（写しを消さないため、行を返さない）", () => {
    const broken = fixture();
    broken[1].values![3] = broken[1].values![3].map((h) => (h === "担当（完了させる人・1名）" ? "担当者" : h));
    expect(() => parseSheet(broken)).toThrow(SheetFormatError);
    expect(() => parseSheet(broken)).toThrow("「タスク一覧」の 4 行目に見出し「担当」が見つかりません");
  });

  it("タブが無い・プロジェクトが 0 件・期日の記入者が無い・見出しが二重なら SheetFormatError", () => {
    expect(() => parseSheet(fixture().filter((r) => parseRangeName(r.range)!.tab !== ARCHIVE_TAB))).toThrow("タブ「完了・停止」が読めませんでした");
    const empty = fixture();
    empty[0].values = empty[0].values!.slice(0, 4);
    expect(() => parseSheet(empty)).toThrow("「プロジェクト一覧」にプロジェクトが 1 件もありません");
    const noEnteredBy = fixture();
    noEnteredBy[1].values![3][0] = "";
    expect(() => parseSheet(noEnteredBy)).toThrow("見出し「期日の記入者」が見つかりません");
    const twice = fixture();
    twice[0].values![3][6] = "状態（もう一つ）";
    expect(() => parseSheet(twice)).toThrow("見出し「状態」が 2 つあります");
  });

  it("見出しの括弧書き（説明）が変わっても読める", () => {
    const edited = fixture();
    edited[0].values![3][4] = "責任者（1名）";
    expect(parseSheet(edited).projects[0].ownerName).toBe("赤松");
  });

  it("範囲の名前・見出し・シリアル値", () => {
    expect(parseRangeName("'タスク一覧'!A1:P314")).toEqual({ tab: "タスク一覧", startRow: 1 });
    expect(parseRangeName("'O''Brien'!B3:C")).toEqual({ tab: "O'Brien", startRow: 3 });
    expect(headerKey("期日の記入者")).toBe("期日の記入者");
    expect(headerKey("基準の期日（計画）")).toBe("基準の期日");
    expect(serialToIsoDate(36526)).toBe("2000-01-01");
    expect(serialToIsoDate(73415)).toBe("2100-12-31");
    expect(serialToIsoDate(36525)).toBeNull();
    expect(serialToIsoDate(6693879)).toBeNull();
    expect(serialToIsoDate(46280.75)).toBe("2026-09-15");
    expect(SHEET_RANGES).toEqual(["'プロジェクト一覧'!A1:Z", "'タスク一覧'!A1:Z", "'完了・停止'!A1:Z"]);
  });
});

describe("名前・職制の照合（メンバーは作らない）", () => {
  const match = makeNameMatcher(MEMBERS);

  it("姓が一人だけ一致すればその人。括弧書き（代理・業務委託）は外す", () => {
    expect(match("佐々木（代理）")).toBe(idOf("佐々木 猛"));
    expect(match("高野")).toBe(idOf("高野 莉子"));
    expect(match("小畠(業務委託)")).toBe(idOf("小畠 翠"));
    expect(match("西村")).toBe(idOf("西村"));
    expect(match("佐々木猛")).toBe(idOf("佐々木 猛"));
    expect(match("佐々木　猛")).toBe(idOf("佐々木 猛"));
  });

  it("在籍していない・人でない名前は一致しない（赤松・石井・日谷・会議で決定）", () => {
    for (const n of ["赤松", "石井", "日谷", "会議で決定", "Amazonコンサル", ""]) expect(match(n), n).toBeNull();
    expect(match(null)).toBeNull();
  });

  it("姓が二人に一致するときはどちらにもしない", () => {
    const m = makeNameMatcher([...MEMBERS, { id: 99, name: "高野 太郎" }]);
    expect(m("高野")).toBeNull();
    expect(m("高野 太郎")).toBe(99);
  });

  it("作業に関わる人は 、 , ， / ・ と空白で区切る（括弧の中の・では切らない）", () => {
    expect(splitPeople("高野、赤松")).toEqual(["高野", "赤松"]);
    expect(splitPeople("和田・小畠・高野")).toEqual(["和田", "小畠", "高野"]);
    expect(splitPeople("山田,")).toEqual(["山田"]);
    expect(splitPeople("小畠（具体・費用・販促）/Amazonコンサル")).toEqual(["小畠", "Amazonコンサル"]);
    expect(splitPeople("佐々木 堀内，近岡")).toEqual(["佐々木", "堀内", "近岡"]);
    expect(splitPeople(null)).toEqual([]);
    expect(stripAnnotations("佐々木（代理")).toBe("佐々木");
  });

  it("職制は「/」を「・」にそろえて名前で、合わなければ別名で引く", () => {
    const s = makeShokuseiMatcher(SHOKUSEI);
    expect(s("新規/モール")).toBe(13);
    expect(s("CRM/本店")).toBe(6);
    expect(s("コンサルティング")).toBe(10);
    expect(s("クリエイティブ")).toBe(1);
    expect(s("PR・広報")).toBe(2);
    expect(s("どこか")).toBeNull();
    expect(s(null)).toBeNull();
  });

  it("resolveSheet：一致した人の id・関わる人（重複なし）・未一致の名前と職制の一覧", () => {
    const r = resolveSheet(7, parseSheet(fixture()), MEMBERS, SHOKUSEI);
    expect(r.projects.find((p) => p.pjId === "C1")).toMatchObject({ companyId: 7, ownerMemberId: idOf("佐々木 猛"), shokuseiId: 1 });
    expect(r.projects.find((p) => p.pjId === "P1")).toMatchObject({ ownerMemberId: null, ownerName: "会議で決定", shokuseiId: 2 });
    expect(r.tasks.find((t) => t.taskNo === "T001")).toMatchObject({ assigneeMemberId: idOf("高際 兼一"), collaboratorMemberIds: [idOf("高野 莉子")] });
    expect(r.tasks.find((t) => t.taskNo === "T002")!.assigneeMemberId).toBe(idOf("佐々木 猛"));
    expect(r.tasks.find((t) => t.taskNo === "T003")!.collaboratorMemberIds).toEqual([idOf("和田 賢弥"), idOf("近岡 将")]);
    expect(r.tasks.find((t) => t.taskNo === "T007")).toMatchObject({ assigneeMemberId: null, collaboratorMemberIds: [idOf("小畠 翠")] });
    expect(r.counts).toMatchObject({ projects: 4, tasks: 8, archivedTasks: 1, tasksWithoutProject: 1 });
    expect([...r.counts.unmatchedNames].sort()).toEqual(["Amazonコンサル", "会議で決定", "日谷", "石井", "赤松"].sort());
    expect(r.counts.unmatchedShokusei).toEqual([]);
  });
});

describe("会社DB の数え方と絞り込み", () => {
  const today = "2026-10-01";
  const resolved = resolveSheet(7, parseSheet(fixture()), MEMBERS, SHOKUSEI).tasks.map((t) => ({
    pjId: t.pjId ?? null,
    status: t.status ?? null,
    dueDate: t.dueDate ?? null,
    inArchiveTab: t.inArchiveTab,
    assigneeMemberId: t.assigneeMemberId ?? null,
    assigneeName: t.assigneeName ?? null,
    taskNo: t.taskNo,
  }));

  it("PJ ごとの 未完了 / 期日切れ / 期日なし（着手待ちを除く）。完了・停止と完了・停止タブは数えない", () => {
    const c = countByProject(resolved, today);
    expect(c.get("Z1")).toEqual({ open: 1, overdue: 1, noDue: 0 });
    expect(c.get("N1")).toEqual({ open: 4, overdue: 0, noDue: 3 });
    expect(c.get("C1")).toBeUndefined();
  });

  it("期日切れは期日 < 今日 かつ 完了・停止でない", () => {
    expect(isOverdue({ status: "進行中", dueDate: "2026-09-30", inArchiveTab: false }, today)).toBe(true);
    expect(isOverdue({ status: "進行中", dueDate: today, inArchiveTab: false }, today)).toBe(false);
    expect(isOverdue({ status: "完了", dueDate: "2026-09-30", inArchiveTab: false }, today)).toBe(false);
    expect(isOverdue({ status: "進行中", dueDate: "2026-09-30", inArchiveTab: true }, today)).toBe(false);
  });

  it("既定は完了・停止を隠す。担当は自分・メンバー・一致しない名前で、PJ は PJ ID か PJなし", () => {
    const nos = (f: Parameters<typeof parseTaskFilter>[0], actor = idOf("高野 莉子")) => filterTasks(resolved, parseTaskFilter(f), actor).map((t) => t.taskNo);
    expect(nos({})).toEqual(["T001", "T002", "T003", "T004", "", "T006", "T007"]);
    expect(nos({ status: "all" })).toHaveLength(9);
    expect(nos({ status: "完了" })).toEqual(["T005", "D001"]);
    expect(nos({ assignee: "me" })).toEqual(["T003", "", "T006"]);
    expect(nos({ assignee: String(idOf("高際 兼一")) })).toEqual(["T001"]);
    expect(nos({ assignee: "name:石井" })).toEqual(["T004"]);
    expect(nos({ pj: "none" })).toEqual(["T002"]);
    expect(nos({ pj: "N1", status: "all" })).toEqual(["T003", "T004", "", "T005", "T006"]);
  });

  it("知らない担当の値は何も出さない（黙って全部を出さない）", () => {
    expect(filterTasks(resolved, parseTaskFilter({ assignee: "__proto__" }), 1)).toEqual([]);
  });
});

describe("スプレッドシート ID", () => {
  const ID = "1MlsGTsV3ZHZIbH4Jv7iP7OVw8Kkf3KLUIycuqdfqVSM";
  it("ID か URL から ID を取り出す。形の違うものは null", () => {
    expect(parseSpreadsheetId(ID)).toBe(ID);
    expect(parseSpreadsheetId(` https://docs.google.com/spreadsheets/d/${ID}/edit?gid=854510628#gid=854510628 `)).toBe(ID);
    expect(parseSpreadsheetId(`https://docs.google.com/spreadsheets/d/${ID}`)).toBe(ID);
    expect(parseSpreadsheetId("abc")).toBeNull();
    expect(parseSpreadsheetId("https://example.com/x")).toBeNull();
    expect(parseSpreadsheetId(`${ID}/../x`)).toBeNull();
    expect(spreadsheetUrl(ID)).toBe(`https://docs.google.com/spreadsheets/d/${ID}/edit`);
  });
});

describe("Google Sheets アダプタ（読むだけ）", () => {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  const creds = { email: "robot@example.iam.gserviceaccount.com", privateKey: pem };
  const ID = "1MlsGTsV3ZHZIbH4Jv7iP7OVw8Kkf3KLUIycuqdfqVSM";

  it("env：どちらかが無ければ null。鍵の \\n は改行に戻す", () => {
    expect(sheetsCredentialsFromEnv({})).toBeNull();
    expect(sheetsCredentialsFromEnv({ GOOGLE_SHEETS_SA_EMAIL: "a@b" })).toBeNull();
    const c = sheetsCredentialsFromEnv({ GOOGLE_SHEETS_SA_EMAIL: " a@b ", GOOGLE_SHEETS_SA_PRIVATE_KEY: "-----BEGIN-----\\nabc\\n-----END-----" });
    expect(c).toEqual({ email: "a@b", privateKey: "-----BEGIN-----\nabc\n-----END-----" });
  });

  it("JWT は RS256 で署名し、スコープは spreadsheets.readonly だけ", () => {
    const jwt = signServiceAccountJwt(creds, 1_800_000_000);
    const [h, c, s] = jwt.split(".");
    expect(JSON.parse(Buffer.from(h, "base64url").toString())).toEqual({ alg: "RS256", typ: "JWT" });
    const claims = JSON.parse(Buffer.from(c, "base64url").toString());
    expect(claims).toEqual({ iss: creds.email, scope: SHEETS_READONLY_SCOPE, aud: "https://oauth2.googleapis.com/token", iat: 1_800_000_000, exp: 1_800_003_600 });
    expect(createVerify("RSA-SHA256").update(`${h}.${c}`).verify(publicKey, Buffer.from(s, "base64url"))).toBe(true);
  });

  it("Google に送るのは token の取得（POST）と values:batchGet（GET）だけ", async () => {
    const calls: { url: string; method: string; body?: string; auth?: string }[] = [];
    const fake: typeof fetch = async (input, init) => {
      const url = String(input);
      calls.push({ url, method: init?.method ?? "GET", body: init?.body ? String(init.body) : undefined, auth: (init?.headers as Record<string, string>)?.authorization });
      if (url.startsWith("https://oauth2.googleapis.com/token")) return Response.json({ access_token: "tok" });
      return Response.json({ valueRanges: fixture() });
    };
    const got = await createGoogleSheetsFetcher(creds, fake)(ID, SHEET_RANGES);
    expect(got).toHaveLength(3);
    expect(calls.map((c) => c.method)).toEqual(["POST", "GET"]);
    expect(new URLSearchParams(calls[0].body).get("grant_type")).toBe("urn:ietf:params:oauth:grant-type:jwt-bearer");
    const u = new URL(calls[1].url);
    expect(`${u.origin}${u.pathname}`).toBe(`https://sheets.googleapis.com/v4/spreadsheets/${ID}/values:batchGet`);
    expect(u.searchParams.getAll("ranges")).toEqual([...SHEET_RANGES]);
    expect(u.searchParams.get("valueRenderOption")).toBe("UNFORMATTED_VALUE");
    expect(u.searchParams.get("dateTimeRenderOption")).toBe("SERIAL_NUMBER");
    expect(calls[1].auth).toBe("Bearer tok");
  });

  it("権限が無い（403）・ID の形が違うときは SheetFetchError（Google には送らない）", async () => {
    const fake: typeof fetch = async (input) =>
      String(input).includes("oauth2") ? Response.json({ access_token: "tok" }) : Response.json({ error: { message: "The caller does not have permission" } }, { status: 403 });
    await expect(createGoogleSheetsFetcher(creds, fake)(ID, SHEET_RANGES)).rejects.toThrow(SheetFetchError);
    await expect(createGoogleSheetsFetcher(creds, fake)(ID, SHEET_RANGES)).rejects.toThrow("閲覧者に入っていない");
    let called = 0;
    const counting: typeof fetch = async () => {
      called += 1;
      return Response.json({});
    };
    await expect(createGoogleSheetsFetcher(creds, counting)("../evil", SHEET_RANGES)).rejects.toThrow("スプレッドシート ID の形が正しくありません");
    expect(called).toBe(0);
  });
});
