import { describe, expect, it, vi } from "vitest";
import { createNotionClient, notionPageId, selectName } from "@/lib/notion/client";
import { PROJECT_SCHEMA, planSync, projectProps, propsHash, taskProps, taskSchema, type ProjectExportIn, type TaskExportIn } from "@/lib/notion/export";

const project = (over: Partial<ProjectExportIn> = {}): ProjectExportIn => ({
  id: 1,
  name: "サンプル企画",
  shokusei: "PR",
  company: "サンプル社",
  brand: null,
  status: "progress",
  owner: "Aさん",
  members: ["Cさん", "Bさん"],
  startDate: "2026-12-01",
  endDate: "2027-01-31",
  kgi: null,
  progressNote: "順調",
  taskTotal: 3,
  taskDone: 1,
  taskOverdue: 0,
  nextDue: "2027-01-05",
  updatedOn: "2026-12-20",
  url: "https://example.com/hub/p/1",
  ...over,
});
const task = (over: Partial<TaskExportIn> = {}): TaskExportIn => ({
  id: 10,
  projectId: 1,
  title: "下調べ",
  shokusei: "PR",
  parentTitle: null,
  assignee: "Bさん",
  status: "doing",
  startDate: null,
  dueDate: "2027-01-05",
  completedAt: null,
  receiverShokusei: null,
  updatedOn: "2026-12-20",
  url: "https://example.com/hub/p/1",
  ...over,
});

describe("Notion への写しの中身（lib/notion/export）", () => {
  it("プロジェクトの列：ステータスは日本語、メンバーは並べ替え、期間は開始〜終了", () => {
    const p = projectProps(project());
    expect(Object.keys(p).sort()).toEqual(Object.keys(PROJECT_SCHEMA).sort());
    expect(p["ステータス"]).toEqual({ type: "select", name: "進捗あり" });
    expect(p["メンバー"]).toEqual({ type: "multi", names: ["Bさん", "Cさん"] });
    expect(p["期間"]).toEqual({ type: "date", start: "2026-12-01", end: "2027-01-31" });
  });

  it("円・工数・ログの列は持たない", () => {
    const keys = [...Object.keys(PROJECT_SCHEMA), ...Object.keys(taskSchema("x"))].join(",");
    expect(keys).not.toMatch(/円|金額|予算|工数|時間|ログ|人件費/);
  });

  it("タスクの列：プロジェクトのページにつなぐ。期日だけならその日", () => {
    const t = taskProps(task(), "page-1");
    expect(t["プロジェクト"]).toEqual({ type: "relation", pageIds: ["page-1"] });
    expect(t["期間"]).toEqual({ type: "date", start: "2027-01-05", end: null });
    expect(taskProps(task(), null)["プロジェクト"]).toEqual({ type: "relation", pageIds: [] });
  });

  it("planSync：無ければ作る・中身が変われば直す・同じなら書かない・写さなくなった行はゴミ箱", () => {
    const a = { localId: 1, props: projectProps(project()) };
    const b = { localId: 2, props: projectProps(project({ id: 2 })) };
    const plan = planSync(
      [a, b],
      [
        { localId: 1, pageId: "p1", hash: propsHash(a.props) },
        { localId: 2, pageId: "p2", hash: "old" },
        { localId: 3, pageId: "p3", hash: "x" },
      ],
    );
    expect(plan.unchanged).toBe(1);
    expect(plan.update.map((u) => u.pageId)).toEqual(["p2"]);
    expect(plan.archive.map((u) => u.pageId)).toEqual(["p3"]);
    expect(planSync([a], []).create.map((c) => c.localId)).toEqual([1]);
  });
});

describe("Notion のアダプタ（lib/notion/client）", () => {
  it("notionPageId：URL・ハイフン付きから 32 桁", () => {
    expect(notionPageId("https://www.notion.so/ws/Hub-Cafe-0123456789abcdef0123456789abcdef?pvs=4")).toBe("0123456789abcdef0123456789abcdef");
    expect(notionPageId("01234567-89ab-cdef-0123-456789abcdef")).toBe("0123456789abcdef0123456789abcdef");
    expect(notionPageId("nope")).toBeNull();
    expect(notionPageId(undefined)).toBeNull();
  });
  it("selectName：カンマは使えないので置き換える", () => {
    expect(selectName("A,B")).toBe("A、B");
  });
  it("ページが消されていれば updatePage は missing を返す（呼ぶ側で作り直す）", async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ code: "object_not_found", message: "x" }), { status: 404 }));
    const port = createNotionClient("t", fetchImpl as unknown as typeof fetch);
    expect(await port.updatePage("p", {})).toBe("missing");
  });
  it("429 は待ってやり直す", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(new Response("{}", { status: 429, headers: { "retry-after": "0.01" } }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: "new" }), { status: 200 }));
    const port = createNotionClient("t", fetchImpl as unknown as typeof fetch);
    expect(await port.createPage("db", {})).toBe("new");
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });
});
