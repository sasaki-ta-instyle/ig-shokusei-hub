/** プロジェクト・タスクのアイコン：一覧のキーだけを通す（DB に知らない値を入れない）。 */
import { describe, expect, it } from "vitest";
import { ITEM_ICONS, isItemIcon, itemIconLabel } from "@/lib/item-icons";

describe("アイコンの一覧", () => {
  it("一覧のキーは通る。キーとラベルは重ならない", () => {
    for (const i of ITEM_ICONS) expect(isItemIcon(i.key)).toBe(true);
    expect(new Set(ITEM_ICONS.map((i) => i.key)).size).toBe(ITEM_ICONS.length);
    expect(itemIconLabel("palette")).toBe("デザイン");
  });
  it("does not accept unknown keys, prototype keys or non-strings", () => {
    for (const x of ["", "Palette", "constructor", "__proto__", "toString", "<svg>", null, undefined, 1, {}]) {
      expect(isItemIcon(x)).toBe(false);
    }
  });
});
