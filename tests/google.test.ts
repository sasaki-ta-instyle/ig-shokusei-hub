import { describe, expect, it } from "vitest";
import { decodeJwtPayload, GoogleLoginError, verifyGoogleClaims } from "@/lib/google-claims";
import { buildIcal, foldLine } from "@/lib/ical";
import { missingGoogleEnv, parseAuthMode, requiresSession } from "@/lib/auth-mode";

const NOW = 1_800_000_000;
const expected = { clientId: "cid.apps.googleusercontent.com", nonce: "n1", allowedDomain: "instyle.group", nowSec: NOW };
const good = {
  iss: "https://accounts.google.com",
  aud: "cid.apps.googleusercontent.com",
  exp: NOW + 3600,
  nonce: "n1",
  sub: "123",
  email: "Sasaki-TA@instyle.group",
  email_verified: true,
  hd: "instyle.group",
  name: "佐々木",
};

function code(fn: () => unknown): string | null {
  try {
    fn();
    return null;
  } catch (e) {
    return e instanceof GoogleLoginError ? e.code : "other";
  }
}

describe("Google の ID トークン確認", () => {
  it("正しいトークンは通り、メールは小文字にする", () => {
    expect(verifyGoogleClaims(good, expected)).toEqual({ sub: "123", email: "sasaki-ta@instyle.group", name: "佐々木" });
  });
  it("個人の Gmail・別ドメインの Workspace は通さない（hd もメールも見る）", () => {
    expect(code(() => verifyGoogleClaims({ ...good, hd: undefined, email: "a@gmail.com" }, expected))).toBe("domain");
    expect(code(() => verifyGoogleClaims({ ...good, hd: "other.com", email: "a@other.com" }, expected))).toBe("domain");
    expect(code(() => verifyGoogleClaims({ ...good, hd: "instyle.group", email: "a@other.com" }, expected))).toBe("domain");
    expect(code(() => verifyGoogleClaims({ ...good, hd: undefined }, expected))).toBe("domain");
  });
  it("未確認メール・宛先違い・期限切れ・nonce 違い・発行元違いは通さない", () => {
    expect(code(() => verifyGoogleClaims({ ...good, email_verified: false }, expected))).toBe("unverified");
    expect(code(() => verifyGoogleClaims({ ...good, aud: "other" }, expected))).toBe("invalid");
    expect(code(() => verifyGoogleClaims({ ...good, exp: NOW - 3600 }, expected))).toBe("invalid");
    expect(code(() => verifyGoogleClaims({ ...good, nonce: "x" }, expected))).toBe("invalid");
    expect(code(() => verifyGoogleClaims({ ...good, iss: "https://evil.example" }, expected))).toBe("invalid");
    expect(code(() => verifyGoogleClaims(good, { ...expected, allowedDomain: "" }))).toBe("invalid");
  });
  it("JWT の中身を読む。壊れた形は invalid", () => {
    const jwt = `x.${Buffer.from(JSON.stringify(good)).toString("base64url")}.y`;
    expect(decodeJwtPayload(jwt).sub).toBe("123");
    expect(code(() => decodeJwtPayload("abc"))).toBe("invalid");
    expect(code(() => decodeJwtPayload("a.!!!.c"))).toBe("invalid");
  });
});

describe("AUTH_MODE=google", () => {
  it("google はセッション必須、open は不要", () => {
    expect(parseAuthMode("google")).toBe("google");
    expect(requiresSession("google")).toBe(true);
    expect(requiresSession("password")).toBe(true);
    expect(requiresSession("open")).toBe(false);
  });
  it("足りない env の名前だけを返す", () => {
    expect(missingGoogleEnv({})).toEqual(["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GOOGLE_ALLOWED_DOMAIN", "APP_ORIGIN", "TOKEN_ENC_KEY"]);
    expect(
      missingGoogleEnv({ GOOGLE_CLIENT_ID: "a", GOOGLE_CLIENT_SECRET: "b", GOOGLE_ALLOWED_DOMAIN: "c", APP_ORIGIN: "d", TOKEN_ENC_KEY: " " }),
    ).toEqual(["TOKEN_ENC_KEY"]);
  });
});

describe("iCal フィード", () => {
  it("終日の予定（翌日終わり）・文字のエスケープ・URL", () => {
    const ics = buildIcal({
      name: "職制ハブ",
      now: new Date("2026-12-08T00:00:00Z"),
      events: [{ uid: "t1@x", date: "2026-12-31", summary: "締切, A; B", url: "https://e.x/p/1" }],
    });
    expect(ics).toContain("DTSTART;VALUE=DATE:20261231\r\n");
    expect(ics).toContain("DTEND;VALUE=DATE:20270101\r\n");
    expect(ics).toContain("SUMMARY:締切\\, A\; B\r\n");
    expect(ics).toContain("URL:https://e.x/p/1\r\n");
    expect(ics.startsWith("BEGIN:VCALENDAR\r\n")).toBe(true);
    expect(ics.endsWith("END:VCALENDAR\r\n")).toBe(true);
  });
  it("75 オクテットで折り返し、日本語の途中では切らない", () => {
    const folded = foldLine(`SUMMARY:${"あ".repeat(60)}`);
    for (const l of folded.split("\r\n")) expect(Buffer.byteLength(l, "utf8")).toBeLessThanOrEqual(75);
    expect(folded.split("\r\n").map((l, i) => (i === 0 ? l : l.slice(1))).join("")).toBe(`SUMMARY:${"あ".repeat(60)}`);
  });
});
