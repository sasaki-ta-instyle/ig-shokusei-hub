import { describe, expect, it } from "vitest";
import { inNotifyOnly, parseNotifyOnly } from "@/lib/notify/only";

describe("notify: NOTIFY_ONLY", () => {
  it("sends to everyone when unset or blank", () => {
    expect(parseNotifyOnly(undefined)).toBeNull();
    expect(parseNotifyOnly(" , ")).toBeNull();
    expect(inNotifyOnly(null, "a@x.jp")).toBe(true);
    expect(inNotifyOnly(null, null)).toBe(true);
  });

  it("sends only to listed handles (case and spaces ignored)", () => {
    const only = parseNotifyOnly(" Sasaki-ta, kashiwagi ");
    expect(inNotifyOnly(only, "sasaki-ta@instyle.group")).toBe(true);
    expect(inNotifyOnly(only, "KASHIWAGI@instyle.group")).toBe(true);
    expect(inNotifyOnly(only, "sasaki@instyle.group")).toBe(false);
  });

  it("does not send to a member without email when a list is set", () => {
    expect(inNotifyOnly(parseNotifyOnly("a"), null)).toBe(false);
    expect(inNotifyOnly(parseNotifyOnly("a"), "@x.jp")).toBe(false);
  });
});
