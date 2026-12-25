import { describe, expect, it } from "vitest";
import { parseGanttSheet, shortHash } from "@/lib/sheets/gantt-sheet";
import { readTaskSheet } from "@/lib/sheets/read-task-sheet";
import { resolveSheet } from "@/lib/sheets/sync";
import { SheetFormatError, type ValueRange } from "@/lib/sheets/task-sheet";

// 架空の会社「ACME」のガントチャート。カレンダーは H 列（7）から、年度開始日 2026-04-01（シリアル 46113）
const START = 46113;
const H = 7;
const head = ["カテゴリ", "大項目", "中項目", "小項目", "担当", "優先度", "状態", "水", "木", "金", "土"];
function gantt(rows: unknown[][]): ValueRange {
  return {
    range: "'ガントチャート'!A1:K40",
    values: [
      ["ACME タスク"],
      ["", "集計"],
      ["", "色の意味"],
      ["", "年度開始日", START, "", "", "", "", "4月"],
      ["", "", "", "", "", "", "", 1, 2, 3, 4],
      head,
      ...rows,
    ],
  };
}
const settings: ValueRange = {
  range: "'設定'!A1:Z20",
  values: [["担当", "優先度", "状態", "", "大分類（参考）"], ["甲", "高", "未着手", "", "ACME EC"], ["乙", "中", "進行中", "", "ACME 法人"], ["", "", "", "", "その他"]],
};
const rows = [
  ["ACME EC"],
  ["EC", "広告", "", "", "甲", "高", "完了", "検討", "", "公開"], // 大項目だけの行 → プロジェクト＋同名タスク
  ["EC", "春の仕入れ"], // 見出しのような大項目 → プロジェクトだけ
  ["EC", "", "候補を絞る", "3 月納品を前提に", "乙\n甲", "中", "未着手", "", "作業"],
  ["EC", "", "予算", "", "甲", "中", "進行中"],
  ["法人"], // 中身の無い行
  ["ACME 法人"],
  ["法人", "覚書", "リーガルチェック", "", "", "高", "完了"],
  ["ACME外 その他"], // 会社の外 → 読まない
  ["その他", "私用", "", "", "甲", "低", "未着手"],
  ["ACME　つぶやき"], // 設定の大分類に無い → 読まない
  ["EC", "思いつき"],
];
// 「検討」を 7〜8 列（4/1〜4/2）に結合、「作業」を 8〜10 列（4/2〜4/4）に結合（行は 0 始まり）
const merges = [
  { startRowIndex: 7, endRowIndex: 8, startColumnIndex: H, endColumnIndex: H + 2 },
  { startRowIndex: 9, endRowIndex: 10, startColumnIndex: H + 1, endColumnIndex: H + 4 },
];

describe("ガントチャート形式の会社DB", () => {
  const parsed = parseGanttSheet([gantt(rows), settings], merges, "ACME");

  it("会社名で始まり設定の大分類にある区分だけ。大項目＝プロジェクト", () => {
    expect(parsed.projects.map((p) => [p.division, p.name])).toEqual([
      ["ACME EC", "広告"],
      ["ACME EC", "春の仕入れ"],
      ["ACME 法人", "覚書"],
    ]);
    expect(parsed.projects[0].pjId).toBe(`EC-${shortHash("広告")}`);
    expect(parsed.projects[2].pjId).toMatch(/^法人-[0-9A-Z]{4}$/);
  });

  it("中項目＝タスク。大項目だけの行に中身があればその行もタスク", () => {
    expect(parsed.tasks.map((t) => [t.pjId, t.title])).toEqual([
      [parsed.projects[0].pjId, "広告"],
      [parsed.projects[1].pjId, "候補を絞る"],
      [parsed.projects[1].pjId, "予算"],
      [parsed.projects[2].pjId, "リーガルチェック"],
    ]);
    expect(parsed.projects[0]).toMatchObject({ ownerName: "甲", status: "完了" });
    expect(parsed.projects[2].status).toBeNull(); // 状態は中項目（タスク）のもの
  });

  it("段階の最初の日と最後の日（結合の終わり）が開始と期日。段階は備考に", () => {
    const ad = parsed.tasks[0];
    expect(ad).toMatchObject({ startDate: "2026-04-01", dueDate: "2026-04-03", note: "検討（4/1→4/2）・公開（4/3）", status: "完了" });
    const pick = parsed.tasks[1];
    expect(pick).toMatchObject({ startDate: "2026-04-02", dueDate: "2026-04-04", doneCriteria: "3 月納品を前提に", assigneeName: "乙", collaboratorsText: "甲" });
    expect(parsed.tasks[2]).toMatchObject({ startDate: null, dueDate: null, note: null });
  });

  it("No. は名前から決まり、行を動かしても変わらない", () => {
    const moved = parseGanttSheet([gantt([rows[0], rows[2], rows[4], rows[3], rows[1], ...rows.slice(5)]), settings], [], "ACME");
    const no = (p: typeof parsed, title: string) => p.tasks.find((t) => t.title === title)!.taskNo;
    expect(no(moved, "予算")).toBe(no(parsed, "予算"));
    expect(no(moved, "広告")).toBe(no(parsed, "広告"));
  });

  it("職制の欄が無いので、会社の「職制が無いときの職制」を入れる（今ある職制のときだけ）", () => {
    const shokusei = [{ id: 11, code: "ec", name: "EC・FC" }];
    expect(parsed.projects.every((p) => p.shokuseiLabel === null)).toBe(true);
    expect(resolveSheet(1, parsed, [], shokusei, 11).projects.map((p) => p.shokuseiId)).toEqual(parsed.projects.map(() => 11));
    expect(resolveSheet(1, parsed, [], shokusei, null).projects.every((p) => p.shokuseiId === null)).toBe(true);
    expect(resolveSheet(1, parsed, [], shokusei, 99).projects.every((p) => p.shokuseiId === null)).toBe(true);
  });

  it("見出し・年度開始日・区分が無ければ止める（fail-closed）", () => {
    expect(() => parseGanttSheet([gantt(rows), { range: "'設定'!A1:Z", values: [["担当"]] }], [], "ACME")).toThrow(SheetFormatError);
    expect(() => parseGanttSheet([gantt(rows), settings], [], "OTHER")).toThrow("区分の見出しがありません");
    const broken = gantt(rows);
    broken.values![3] = ["", "年度開始日", "", ""];
    expect(() => parseGanttSheet([broken, settings], [], "ACME")).toThrow("年度開始日");
    const shifted = gantt(rows);
    shifted.values![4] = ["", "", "", "", "", "", "", 2, 3];
    expect(() => parseGanttSheet([shifted, settings], [], "ACME")).toThrow("合いません");
    // 5 行目が日付（シリアル値）でも読める。1 日ずれていれば止める
    const serials = gantt(rows);
    serials.values![4] = ["", "", "", "", "", "", "", START, START + 1];
    expect(parseGanttSheet([serials, settings], [], "ACME").projects).toHaveLength(3);
    serials.values![4] = ["", "", "", "", "", "", "", START + 1];
    expect(() => parseGanttSheet([serials, settings], [], "ACME")).toThrow("合いません");
  });

  it("タブで形を見分ける（一覧が無くガントチャートがあればガントチャート形式）", async () => {
    const got = await readTaskSheet(
      { tabs: async () => [{ title: "使い方", merges: [] }, { title: "ガントチャート", merges }, { title: "設定", merges: [] }], values: async () => [gantt(rows), settings] },
      "x",
      "ACME",
    );
    expect(got.projects).toHaveLength(3);
    await expect(readTaskSheet({ tabs: async () => [{ title: "シート1", merges: [] }], values: async () => [] }, "x", "ACME")).rejects.toThrow("見つかりません");
  });
});
