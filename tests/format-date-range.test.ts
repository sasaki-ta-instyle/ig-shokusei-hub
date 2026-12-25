import { describe, expect, it } from "vitest";
import { formatDateRange } from "@/lib/format";

describe("日程の表示（開始 → 終わり）", () => {
  it("両方あれば矢印でつなぐ（日付どうしをくっつけない）", () => {
    expect(formatDateRange("2026-12-22", "2026-12-24")).toBe("12/22 → 12/24");
    expect(formatDateRange("2026-12-22", "2027-01-08", { withYear: true })).toBe("2026/12/22 → 2027/1/8");
  });
  it("片方だけなら矢印を残して、どちら側かを分かるようにする", () => {
    expect(formatDateRange("2026-12-22", null)).toBe("12/22 →");
    expect(formatDateRange(null, "2026-12-24")).toBe("→ 12/24");
  });
  it("どちらも無ければ —", () => {
    expect(formatDateRange(null, undefined)).toBe("—");
  });
});
