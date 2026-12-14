import { describe, expect, it } from "vitest";
import { formatYearMonth } from "@/lib/format";

describe("formatYearMonth（グレード・ボーナスの日付は年と月だけ）", () => {
  it("日を落とす", () => {
    expect(formatYearMonth("2025-10-01")).toBe("2025/10");
    expect(formatYearMonth("2026-04-15")).toBe("2026/4");
  });
  it("空・不正は —", () => {
    expect(formatYearMonth(null)).toBe("—");
    expect(formatYearMonth("x")).toBe("—");
  });
});
