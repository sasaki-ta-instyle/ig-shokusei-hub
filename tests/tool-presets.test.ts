import { describe, expect, it } from "vitest";
import { TOOL_PRESETS } from "@/lib/pl/tool-presets";

describe("よく使うツールの一覧", () => {
  it("名前が重ならず、保存できる長さ（40 字）に収まる", () => {
    const names = TOOL_PRESETS.map((p) => p.name);
    expect(new Set(names).size).toBe(names.length);
    for (const n of names) expect(n.length).toBeLessThanOrEqual(40);
  });
  it("月額は正の整数", () => {
    for (const p of TOOL_PRESETS) expect(Number.isInteger(p.monthlyAmount) && p.monthlyAmount > 0).toBe(true);
  });
  it("全員共通の 1 人あたりの費用（Google Workspace・Slack・Claude）は入れない", () => {
    for (const p of TOOL_PRESETS) expect(p.name).not.toMatch(/Google Workspace|Slack|Claude/);
  });
});
