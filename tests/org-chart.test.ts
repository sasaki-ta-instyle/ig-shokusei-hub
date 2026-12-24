/**
 * 組織図（lib/org/）：シートの読み取り・メンバーと職制への結びつけ・職制の色・読み込み元の URL・Google のアダプタ。
 * フィクスチャは架空の名前で、このファイルの中で組み立てる（実際の組織図はリポジトリに入れない）。
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { OrgChartParseError, parseOrgChart, parsePersonName, pickOrgTab, type GridCell, type GridMerge, type GridSheet } from "@/lib/org/chart";
import { colorUpdatesFor, linkOrgChart, makeExactNameMatcher } from "@/lib/org/link";
import { ORG_COLOR_KEYS, divisionColorKey, isOrgColorKey, orgColorClass, shokuseiColorKey } from "@/lib/org/colors";
import { orgSheetUrl, parseOrgSource } from "@/lib/org/source";
import { createGoogleSheetsGridFetcher, quoteSheetTitle } from "@/lib/sheets/google-sheets";
import { generateKeyPairSync } from "node:crypto";

// ─── フィクスチャ ─────────────────────────────────────────────────

type C = [row: number, col: number, value: string, extra?: { note?: string; fill?: string }];
const rgb = (hex: string) => ({
  red: parseInt(hex.slice(1, 3), 16) / 255,
  green: parseInt(hex.slice(3, 5), 16) / 255,
  blue: parseInt(hex.slice(5, 7), 16) / 255,
});
function sheetOf(cells: C[], merges: [r0: number, c0: number, c1: number][], props: GridSheet["properties"] = { sheetId: 7, title: "組織図" }): GridSheet {
  const rows: { values: GridCell[] }[] = [];
  for (const [r, c, v, x] of cells) {
    while (rows.length <= r) rows.push({ values: [] });
    const vals = rows[r].values;
    while (vals.length <= c) vals.push({});
    vals[c] = {
      formattedValue: v,
      ...(x?.note ? { note: x.note } : {}),
      ...(x?.fill ? { effectiveFormat: { backgroundColor: rgb(x.fill) } } : {}),
    };
  }
  const m: GridMerge[] = merges.map(([r0, c0, c1]) => ({ startRowIndex: r0, endRowIndex: r0 + 1, startColumnIndex: c0, endColumnIndex: c1 }));
  return { properties: props, merges: m, data: [{ rowData: rows }] };
}

const LEAD = { fill: "#D0E0E3" };
/** 部門 3（経理・秘書 1 列 / 人事 2 職制 / セールス 1 職制）。 */
function sample(): GridSheet {
  return sheetOf(
    [
      [1, 1, "GROUP TOP\n山川 太郎", { fill: "#000000" }],
      [3, 9, "   "], // 空白だけのセルは読まない
      [5, 1, "経理・秘書", { fill: "#93C47D" }],
      [5, 4, "人事", { fill: "#FF9900" }],
      [5, 10, "セールス\t\t", { fill: "#8E7CC3" }],
      [6, 1, "クライアント\n会社/ブランド/プロジェクト"],
      [6, 4, "クライアント\n会社/ブランド/プロジェクト"],
      [6, 10, "クライアント\n会社/ブランド/プロジェクト"],
      [7, 1, "Aアパレル\nB食品"],
      [7, 4, "C化粧品"],
      [7, 10, "D不動産\nE証券\n"],
      [9, 1, "サービス"],
      [9, 4, "サービス"],
      [9, 7, "サービス"],
      [9, 10, "サービス"],
      [10, 1, "経理\n経理代行"],
      [10, 4, "新卒採用\n中途採用"],
      [10, 7, "労務\n総務"],
      [10, 10, "営業"],
      [12, 1, "経理・秘書", { fill: "#666666" }],
      [12, 4, "採用・教育", { fill: "#666666" }],
      [12, 7, "組織・労務・総務", { fill: "#666666" }],
      [12, 10, "不動産・投資", { fill: "#666666" }],
      [13, 1, "海野 花子", { ...LEAD, note: "★経理・秘書職制リーダー\n\nA社\n- 経理" }],
      [13, 4, "森 次郎（代理）", { ...LEAD, note: "★人事職制リーダー代理" }],
      [13, 7, "空田 三郎 (兼)", LEAD], // 塗りだけ（★なし）
      [13, 10, "林 四郎", { note: "★セールス職制リーダー" }], // ★だけ（塗りなし）
      [14, 1, "川口 五月", { note: "B食品\n- 経理" }],
      [14, 7, "谷  六花(兼)", { note: "C化粧品\n- 労務" }],
      // 15 行目は空き
      [16, 1, "野原 七海 (委)"],
      [16, 4, "星 八雲（派）"],
      [16, 10, "月 九(外)"],
    ],
    [
      [1, 1, 12],
      [5, 1, 3],
      [5, 4, 9],
      [5, 10, 13],
      [6, 1, 3],
      [6, 4, 9],
      [6, 10, 13],
      [7, 1, 3],
      [7, 4, 9],
      [7, 10, 13],
      [9, 1, 3],
      [9, 4, 6],
      [9, 7, 9],
      [9, 10, 12],
      [10, 1, 3],
      [10, 4, 6],
      [10, 7, 9],
      [10, 10, 12],
      [12, 1, 3],
      [12, 4, 6],
      [12, 7, 9],
      [12, 10, 12],
    ],
  );
}

// ─── 読み取り ─────────────────────────────────────────────────────

describe("parseOrgChart", () => {
  it("いちばん上・部門（結合の範囲と色）・クライアント・職制・サービスを読む", () => {
    const r = parseOrgChart(sample());
    expect(r.top).toEqual({ label: "GROUP TOP", people: [{ displayName: "山川 太郎", suffix: null, isLeader: false, note: null }] });
    expect(r.divisions.map((d) => [d.name, d.color, d.sheetColor, d.clients])).toEqual([
      ["経理・秘書", "keiri", "#93C47D", ["Aアパレル", "B食品"]],
      ["人事", "jinji", "#FF9900", ["C化粧品"]],
      ["セールス", "sales", "#8E7CC3", ["D不動産", "E証券"]],
    ]);
    // 職制は、部門の結合の範囲に職制の列が入っている部門に入る
    expect(r.divisions.map((d) => d.units.map((u) => [u.label, u.services]))).toEqual([
      [["経理・秘書", ["経理", "経理代行"]]],
      [
        ["採用・教育", ["新卒採用", "中途採用"]],
        ["組織・労務・総務", ["労務", "総務"]],
      ],
      [["不動産・投資", ["営業"]]],
    ]);
  });

  it("人：空いた行の下も読む・添え字（全角・半角・空白のゆれ）・リーダー・メモ", () => {
    const r = parseOrgChart(sample());
    const people = (d: number, u: number) => r.divisions[d].units[u].people;
    expect(people(0, 0)).toEqual([
      { displayName: "海野 花子", suffix: null, isLeader: true, note: "★経理・秘書職制リーダー\n\nA社\n- 経理" },
      { displayName: "川口 五月", suffix: null, isLeader: false, note: "B食品\n- 経理" },
      { displayName: "野原 七海", suffix: "委", isLeader: false, note: null },
    ]);
    expect(people(1, 0).map((p) => [p.displayName, p.suffix, p.isLeader])).toEqual([
      ["森 次郎", "代理", true],
      ["星 八雲", "派", false],
    ]);
    expect(people(1, 1).map((p) => [p.displayName, p.suffix, p.isLeader])).toEqual([
      ["空田 三郎", "兼", true],
      ["谷 六花", "兼", false],
    ]);
    expect(people(2, 0).map((p) => [p.displayName, p.suffix, p.isLeader])).toEqual([
      ["林 四郎", null, true],
      ["月 九", "外", false],
    ]);
  });

  it("★と塗りの片方だけの人・知らない添え字は warnings に出す", () => {
    const { warnings } = parseOrgChart(sample());
    expect(warnings).toEqual([
      "リーダーの塗りがあるがメモに★が無い人をリーダーにしました（組織・労務・総務：空田 三郎）",
      "メモに★があるがリーダーの塗りが無い人をリーダーにしました（不動産・投資：林 四郎）",
      "知らない添え字「(外)」をそのまま出しています（不動産・投資：月 九）",
    ]);
  });

  it("職制の見出しが無い部門は、部門の名前の職制を 1 つ置いて人を読む", () => {
    const s = sample();
    // セールスの職制の見出しを消す
    s.data![0].rowData![12].values![10] = {};
    const r = parseOrgChart(s);
    expect(r.divisions[2].units.map((u) => [u.label, u.people.map((p) => p.displayName)])).toEqual([["セールス", ["林 四郎", "月 九"]]]);
  });

  it("知らない部門は色なし（null）で、warnings に出す", () => {
    const s = sample();
    s.data![0].rowData![5].values![10] = { formattedValue: "新部門" };
    const r = parseOrgChart(s);
    expect(r.divisions[2].color).toBeNull();
    expect(r.warnings).toContain("部門「新部門」の色が決まっていません（職制ハブの色の一覧に無い部門です）");
  });

  it("fail-closed：GROUP TOP・サービスが無い、職制が読めないときは例外", () => {
    const noTop = sample();
    noTop.data![0].rowData![1].values![1] = {};
    expect(() => parseOrgChart(noTop)).toThrow(OrgChartParseError);
    expect(() => parseOrgChart(noTop)).toThrow("「GROUP TOP」のセルが見つかりません");

    const noService = sample();
    for (const c of [1, 4, 7, 10]) noService.data![0].rowData![9].values![c] = {};
    expect(() => parseOrgChart(noService)).toThrow("「サービス」の見出しが見つかりません");

    const onlyTop = sheetOf([[1, 1, "GROUP TOP\n山川 太郎"], [9, 1, "サービス"]], []);
    expect(() => parseOrgChart(onlyTop)).toThrow(OrgChartParseError);

    expect(() => parseOrgChart({})).toThrow(OrgChartParseError);
  });

  it("parsePersonName：括弧書きを外し、名前の無いセルは null", () => {
    expect(parsePersonName("山田 一（兼）(代理)")).toEqual({ displayName: "山田 一", suffix: "兼・代理", unknownSuffixes: [] });
    expect(parsePersonName("  山田　一 ")).toEqual({ displayName: "山田 一", suffix: null, unknownSuffixes: [] });
    expect(parsePersonName("(委)")).toBeNull();
  });
});

describe("pickOrgTab", () => {
  const tabs = [
    { sheetId: 0, title: "旧", index: 0, hidden: true },
    { sheetId: 11, title: "下書き", index: 2 },
    { sheetId: 4, title: "今", index: 1 },
  ];
  it("gid の指定があればそのタブ（非表示でも）", () => {
    expect(pickOrgTab(tabs, 0)).toEqual({ sheetId: 0, title: "旧" });
    expect(pickOrgTab(tabs, 11)).toEqual({ sheetId: 11, title: "下書き" });
  });
  it("指定が無ければ表示中のタブの先頭（並びの順）", () => {
    expect(pickOrgTab(tabs, null)).toEqual({ sheetId: 4, title: "今" });
  });
  it("指定のタブが無い・表示中のタブが無いときは例外", () => {
    expect(() => pickOrgTab(tabs, 99)).toThrow("指定のタブ（gid=99）がスプレッドシートにありません");
    expect(() => pickOrgTab([{ sheetId: 0, title: "旧", hidden: true }], null)).toThrow("表示中のタブがありません");
  });
});

const withoutWarnings = (r: ReturnType<typeof parseOrgChart>) => ({ top: r.top, divisions: r.divisions });

// ─── 結びつけ ─────────────────────────────────────────────────────

const MEMBERS = [
  { id: 1, name: "海野 花子" },
  { id: 2, name: "森　次郎" }, // 全角の空白
  { id: 3, name: "空田 三郎" },
  { id: 4, name: "谷 六花" },
  { id: 5, name: "林 四郎" },
  { id: 6, name: "林 四郎" }, // 同じ氏名が 2 人
  { id: 7, name: "川口 五" }, // 「川口 五月」とは別人（前方一致では結びつけない）
  { id: 8, name: "山川 太郎" },
];
const SHOKUSEI = [
  { id: 10, code: "acc", name: "経理・秘書" },
  { id: 11, code: "hrta", name: "採用・教育" },
  { id: 12, code: "hrga", name: "労務・総務" },
  { id: 13, code: "cr", name: "CR" },
];

describe("linkOrgChart", () => {
  it("氏名の完全一致（空白は無視）だけ結びつける。同じ氏名が 2 人・一致しない人は文字のまま", () => {
    const chart = withoutWarnings(parseOrgChart(sample()));
    const r = linkOrgChart(chart, MEMBERS, SHOKUSEI);
    const ids = r.chart.divisions.flatMap((d) => d.units.flatMap((u) => u.people.map((p) => [p.displayName, p.memberId])));
    expect(ids).toEqual([
      ["海野 花子", 1],
      ["川口 五月", null],
      ["野原 七海", null],
      ["森 次郎", 2],
      ["星 八雲", null],
      ["空田 三郎", 3],
      ["谷 六花", 4],
      ["林 四郎", null],
      ["月 九", null],
    ]);
    expect(r.chart.top.people[0].memberId).toBe(8);
    expect(r.unmatchedPeople).toBe(5);
  });

  it("職制：名前の一致と別名（組織・労務・総務 → hrga）。ハブに無い職制は null で unmatchedUnits に", () => {
    const chart = withoutWarnings(parseOrgChart(sample()));
    const r = linkOrgChart(chart, MEMBERS, SHOKUSEI);
    expect(r.chart.divisions.flatMap((d) => d.units.map((u) => [u.label, u.shokuseiId]))).toEqual([
      ["経理・秘書", 10],
      ["採用・教育", 11],
      ["組織・労務・総務", 12],
      ["不動産・投資", null],
    ]);
    expect(r.unmatchedUnits).toEqual(["不動産・投資"]);
  });

  it("会社DB と同じ別名（クリエイティブ → cr）も使う", () => {
    const chart = {
      top: { label: "GROUP TOP", people: [] },
      divisions: [{ name: "クリエイティブ", color: "creative" as const, sheetColor: null, clients: [], units: [{ label: "クリエイティブ", services: [], people: [] }] }],
    };
    expect(linkOrgChart(chart, [], SHOKUSEI).chart.divisions[0].units[0].shokuseiId).toBe(13);
  });

  it("makeExactNameMatcher は名字だけでは結びつけない", () => {
    const m = makeExactNameMatcher(MEMBERS);
    expect(m("海野")).toBeNull();
    expect(m("海野花子")).toBe(1);
  });
});

describe("colorUpdatesFor", () => {
  it("色が default の職制だけ、入っている部門の色を入れる（手で選んだ色は上書きしない）", () => {
    const chart = withoutWarnings(parseOrgChart(sample()));
    const linked = linkOrgChart(chart, MEMBERS, SHOKUSEI).chart;
    const updates = colorUpdatesFor(linked, [
      { id: 10, color: "default" },
      { id: 11, color: "pr" }, // 手で選んだ色
      { id: 12, color: "default" },
      { id: 13, color: "default" }, // 組織図に出てこない
    ]);
    expect(updates).toEqual([
      { id: 10, color: "keiri" },
      { id: 12, color: "jinji" },
    ]);
  });
});

// ─── 色 ───────────────────────────────────────────────────────────

describe("職制の色", () => {
  it("キーは定義の 1 か所だけで、知らない値・prototype のキーは色なし", () => {
    expect(ORG_COLOR_KEYS).toHaveLength(10);
    expect(shokuseiColorKey("default")).toBeNull();
    expect(shokuseiColorKey("__proto__")).toBeNull();
    expect(shokuseiColorKey("toString")).toBeNull();
    expect(shokuseiColorKey("cs")).toBe("cs");
    expect(isOrgColorKey("constructor")).toBe(false);
    expect(orgColorClass(null)).toBe("");
    expect(orgColorClass("ec")).toBe("org-c-ec");
  });

  it("部門の名前 → 色（空白・タブは無視）", () => {
    expect(divisionColorKey("PR\t\t\t")).toBe("pr");
    expect(divisionColorKey("EC・FC")).toBe("ec");
    expect(divisionColorKey("新部門")).toBeNull();
  });

  it("globals.css にすべてのキーの色・文字の色・クラスがある（値の正本は CSS）", () => {
    const css = fs.readFileSync(path.resolve(__dirname, "../app/globals.css"), "utf8");
    for (const k of ORG_COLOR_KEYS) {
      expect(css).toMatch(new RegExp(`--color-org-${k}:\\s*#[0-9a-f]{6};`));
      expect(css).toMatch(new RegExp(`--color-org-${k}-fg:`));
      expect(css).toContain(`.org-c-${k} {`);
    }
  });
});

// ─── 読み込み元 ───────────────────────────────────────────────────

describe("parseOrgSource", () => {
  const ID = "1AbCdEfGhIjKlMnOpQrStUvWxYz_0123456789-ab";
  it("URL の #gid= / ?gid= からタブを取り出す", () => {
    expect(parseOrgSource(`https://docs.google.com/spreadsheets/d/${ID}/edit?gid=620745983#gid=620745983`)).toEqual({ spreadsheetId: ID, gid: 620745983 });
    expect(parseOrgSource(`https://docs.google.com/spreadsheets/d/${ID}/edit#gid=0`)).toEqual({ spreadsheetId: ID, gid: 0 });
  });
  it("ID だけ・gid の無い URL はタブの指定なし", () => {
    expect(parseOrgSource(ID)).toEqual({ spreadsheetId: ID, gid: null });
    expect(parseOrgSource(`https://docs.google.com/spreadsheets/d/${ID}/edit`)).toEqual({ spreadsheetId: ID, gid: null });
  });
  it("スプレッドシートの URL でないものは null", () => {
    expect(parseOrgSource("https://example.com/?gid=1")).toBeNull();
    expect(parseOrgSource("")).toBeNull();
  });
  it("開く URL はタブの指定を残す", () => {
    expect(orgSheetUrl({ spreadsheetId: ID, gid: 5 })).toBe(`https://docs.google.com/spreadsheets/d/${ID}/edit#gid=5`);
    expect(orgSheetUrl({ spreadsheetId: ID, gid: null })).toBe(`https://docs.google.com/spreadsheets/d/${ID}/edit`);
  });
});

// ─── Google のアダプタ（偽の fetch） ──────────────────────────────

describe("createGoogleSheetsGridFetcher", () => {
  const ID = "1AbCdEfGhIjKlMnOpQrStUvWxYz_0123456789-ab";
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const creds = { email: "robot@example.iam.gserviceaccount.com", privateKey: privateKey.export({ type: "pkcs8", format: "pem" }).toString() };

  function fakeFetch(handler: (url: URL, init: RequestInit) => Response) {
    const calls: { url: URL; init: RequestInit }[] = [];
    const f = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(String(input));
      calls.push({ url, init: init ?? {} });
      if (url.hostname === "oauth2.googleapis.com") return new Response(JSON.stringify({ access_token: "tok" }), { status: 200 });
      return handler(url, init ?? {});
    }) as typeof fetch;
    return { f, calls };
  }

  it("token の取得（POST）と spreadsheets.get（GET）2 回だけ。タブの名前は範囲の書き方で引用する", async () => {
    const grid = sample();
    const { f, calls } = fakeFetch((url) =>
      url.searchParams.get("includeGridData") === "true"
        ? new Response(JSON.stringify({ sheets: [{ ...grid, properties: { sheetId: 7, title: "組織図's" } }] }), { status: 200 })
        : new Response(JSON.stringify({ sheets: [{ properties: { sheetId: 3, title: "旧", index: 0, hidden: true } }, { properties: { sheetId: 7, title: "組織図's", index: 1 } }] }), { status: 200 }),
    );
    const got = await createGoogleSheetsGridFetcher(creds, f)(ID, (tabs) => pickOrgTab(tabs, null));
    expect(got.title).toBe("組織図's");
    expect(got.sheetId).toBe(7);
    expect(parseOrgChart(got.sheet).divisions).toHaveLength(3);
    expect(calls.map((c) => c.init.method)).toEqual(["POST", "GET", "GET"]);
    expect(calls.slice(1).every((c) => `${c.url.origin}${c.url.pathname}` === `https://sheets.googleapis.com/v4/spreadsheets/${ID}`)).toBe(true);
    expect(calls[2].url.searchParams.getAll("ranges")).toEqual(["'組織図''s'!A1:CZ80"]);
    expect(calls[2].url.searchParams.get("fields")).toContain("note");
    expect(calls.slice(1).every((c) => (c.init.headers as Record<string, string>).authorization === "Bearer tok")).toBe(true);
  });

  it("403 は閲覧者に入っていない可能性を添えて例外。タブが選べないときも例外（読みにいかない）", async () => {
    const denied = fakeFetch(() => new Response(JSON.stringify({ error: { message: "denied" } }), { status: 403 }));
    await expect(createGoogleSheetsGridFetcher(creds, denied.f)(ID, (t) => pickOrgTab(t, null))).rejects.toThrow("閲覧者に入っていない");

    const tabsOnly = fakeFetch(() => new Response(JSON.stringify({ sheets: [{ properties: { sheetId: 1, title: "A" } }] }), { status: 200 }));
    await expect(createGoogleSheetsGridFetcher(creds, tabsOnly.f)(ID, (t) => pickOrgTab(t, 9))).rejects.toThrow("gid=9");
    expect(tabsOnly.calls).toHaveLength(2); // token とタブの一覧だけ
  });

  it("ID の形でないものは Google に投げない", async () => {
    const { f, calls } = fakeFetch(() => new Response("{}"));
    await expect(createGoogleSheetsGridFetcher(creds, f)("bad id", (t) => pickOrgTab(t, null))).rejects.toThrow("ID の形");
    expect(calls).toHaveLength(0);
  });

  it("quoteSheetTitle", () => {
    expect(quoteSheetTitle("a'b")).toBe("'a''b'");
  });
});
