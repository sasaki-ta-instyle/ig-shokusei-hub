import { describe, expect, it } from "vitest";
import { parseAuthMode } from "@/lib/auth-mode";

describe("AUTH_MODE", () => {
  it("password / open を受け付ける", () => {
    expect(parseAuthMode("password")).toBe("password");
    expect(parseAuthMode("open")).toBe("open");
  });
  it("無い・空・知らない値は例外（勝手に open にしない）", () => {
    expect(() => parseAuthMode(undefined)).toThrow();
    expect(() => parseAuthMode("")).toThrow();
    expect(() => parseAuthMode("OPEN")).toThrow();
    expect(() => parseAuthMode("none")).toThrow();
  });
});
