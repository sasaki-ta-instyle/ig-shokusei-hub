import { describe, expect, it } from "vitest";
import {
  expectedFromInfra,
  infraLinkMap,
  infraTakeoverError,
  joinDefaults,
  missingAccounts,
  reasonLabel,
  type InfraUses,
  type MissingPerson,
  type ServiceLinks,
} from "@/lib/onoff/infra-accounts";

// サービス：1 Google Workspace（共通）・2 ChatGPT Plus（個人）・3 Figma（職制）・4 SmartHR（旗）・5 Dialpad メビウス・6 Dialpad INSTYLE・7 止めた Notion
const links = infraLinkMap([
  { infraName: "Google Workspace", serviceId: 1 },
  { infraName: "ChatGPT Plus", serviceId: 2 },
  { infraName: "Figma", serviceId: 3 },
  { infraName: "Notion", serviceId: 7 },
]);
const active = new Set([1, 2, 3, 4, 5, 6]);
const SERVICES: ServiceLinks[] = [
  { id: 1, active: true, defaultOnJoin: false, shokuseiIds: [] },
  { id: 2, active: true, defaultOnJoin: false, shokuseiIds: [] },
  { id: 3, active: true, defaultOnJoin: false, shokuseiIds: [] },
  { id: 4, active: true, defaultOnJoin: true, shokuseiIds: [] },
  { id: 5, active: true, defaultOnJoin: false, shokuseiIds: [14, 7] },
  { id: 6, active: true, defaultOnJoin: false, shokuseiIds: [1, 2] },
  { id: 7, active: false, defaultOnJoin: true, shokuseiIds: [14] },
];
const uses = (over: Partial<InfraUses> = {}): InfraUses => ({ common: ["Google Workspace"], personal: [], shokusei: [], ...over });
const labels = (m: Map<number, { kind: string }[]>) => Object.fromEntries([...m].map(([id, rs]) => [id, rs.map((r) => reasonLabel(r as never))]));

describe("expectedFromInfra", () => {
  it("共通・個人・職制のインフラを、付いているサービスに理由つきで", () => {
    const m = expectedFromInfra(uses({ personal: ["ChatGPT Plus"], shokusei: [{ shokusei: "クリエイティブ", tools: ["Figma"] }] }), links, active);
    expect(labels(m)).toEqual({
      1: ["共通「Google Workspace」"],
      2: ["個人のツール「ChatGPT Plus」"],
      3: ["職制「クリエイティブ」のインフラ「Figma」"],
    });
  });
  it("does not expect anything for unlinked infra names or inactive services (fail-closed)", () => {
    const m = expectedFromInfra(uses({ personal: ["Notion", "名前の付いていないツール"] }), links, active);
    expect([...m.keys()]).toEqual([1]);
  });
  it("does not trust service ids missing from the active set", () => {
    expect(expectedFromInfra(uses(), links, new Set()).size).toBe(0);
  });
  it("same tool from two 職制 gives two reasons, one service", () => {
    const m = expectedFromInfra(uses({ common: [], shokusei: [{ shokusei: "A", tools: ["Figma"] }, { shokusei: "B", tools: ["Figma"] }] }), links, active);
    expect(labels(m)).toEqual({ 3: ["職制「A」のインフラ「Figma」", "職制「B」のインフラ「Figma」"] });
  });
});

describe("joinDefaults（入社の既定）", () => {
  const infra = expectedFromInfra(uses({ personal: ["ChatGPT Plus"] }), links, active);
  it("インフラ＋入社のときに最初から選ぶ＋主な職制（使っていないサービスは除く）", () => {
    const m = joinDefaults({ infra, services: SERVICES, primaryShokusei: { id: 14, name: "プロダクト" } });
    expect(labels(m)).toEqual({
      1: ["共通「Google Workspace」"],
      2: ["個人のツール「ChatGPT Plus」"],
      4: ["入社のときに最初から選ぶ"],
      5: ["職制「プロダクト」"],
    });
  });
  it("主な職制で Dialpad はちょうど 1 つ", () => {
    const mebius = joinDefaults({ infra: new Map(), services: SERVICES, primaryShokusei: { id: 7, name: "CS" } });
    const instyle = joinDefaults({ infra: new Map(), services: SERVICES, primaryShokusei: { id: 1, name: "クリエイティブ" } });
    expect([mebius.has(5), mebius.has(6)]).toEqual([true, false]);
    expect([instyle.has(5), instyle.has(6)]).toEqual([false, true]);
  });
  it("does not pre-tick by a concurrent-only 職制 (only the primary one counts)", () => {
    // 主な職制はクリエイティブ（INSTYLE）、兼務で CS（メビウス）。兼務は joinDefaults に渡らない
    const m = joinDefaults({ infra: new Map(), services: SERVICES, primaryShokusei: { id: 1, name: "クリエイティブ" } });
    expect(m.has(5)).toBe(false);
    expect(m.has(6)).toBe(true);
  });
  it("no 職制 → no 職制-based default", () => {
    const m = joinDefaults({ infra: new Map(), services: SERVICES, primaryShokusei: null });
    expect([...m.keys()]).toEqual([4]);
  });
  it("drops infra reasons for services not in the service list as active", () => {
    const m = joinDefaults({ infra: new Map([[7, [{ kind: "common" as const, tool: "Notion" }]]]), services: SERVICES, primaryShokusei: null });
    expect(m.has(7)).toBe(false);
  });
});

describe("missingAccounts（作るアカウント）", () => {
  const person = (over: Partial<MissingPerson> = {}): MissingPerson => ({
    personId: 1,
    personName: "架空 一",
    personActive: true,
    memberArchived: false,
    uses: uses({ personal: ["ChatGPT Plus"], shokusei: [{ shokusei: "クリエイティブ", tools: ["Figma"] }] }),
    activeServiceIds: new Set([1]),
    ...over,
  });
  it("インフラから期待するサービス − 利用中のアカウント（サービスの並び順）", () => {
    const lines = missingAccounts({ people: [person()], links, activeServiceIds: active, serviceOrder: [3, 2, 1] });
    expect(lines.map((l) => [l.personId, l.serviceId, l.reasons.map(reasonLabel)])).toEqual([
      [1, 3, ["職制「クリエイティブ」のインフラ「Figma」"]],
      [1, 2, ["個人のツール「ChatGPT Plus」"]],
    ]);
  });
  it("disappears once the account is active", () => {
    expect(missingAccounts({ people: [person({ activeServiceIds: new Set([1, 2, 3]) })], links, activeServiceIds: active, serviceOrder: [] })).toEqual([]);
  });
  it("does not expect flag-only or 職制-picked services (SmartHR, Dialpad)", () => {
    const lines = missingAccounts({ people: [person({ activeServiceIds: new Set() })], links, activeServiceIds: active, serviceOrder: [] });
    expect(lines.map((l) => l.serviceId).sort()).toEqual([1, 2, 3]);
  });
  it("leaves out archived members and people who left", () => {
    expect(missingAccounts({ people: [person({ memberArchived: true }), person({ personId: 2, personActive: false })], links, activeServiceIds: active, serviceOrder: [] })).toEqual([]);
  });
  it("no link → nothing expected; inactive service → nothing expected", () => {
    const p = person({ activeServiceIds: new Set(), uses: { common: [], personal: ["Notion", "Canva"], shokusei: [] } });
    expect(missingAccounts({ people: [p], links, activeServiceIds: active, serviceOrder: [] })).toEqual([]);
    expect(missingAccounts({ people: [person({ activeServiceIds: new Set() })], links: new Map(), activeServiceIds: active, serviceOrder: [] })).toEqual([]);
  });
});

describe("infraLinkMap / infraTakeoverError", () => {
  it("throws on a duplicated infra name", () => {
    expect(() => infraLinkMap([{ infraName: "X", serviceId: 1 }, { infraName: "X", serviceId: 2 }])).toThrow();
  });
  it("blocks taking a name linked to another service, allows its own", () => {
    const linked = new Map([["Figma", { serviceId: 3, serviceName: "Figma" }]]);
    expect(infraTakeoverError(["Figma"], 3, linked)).toBeNull();
    expect(infraTakeoverError(["Figma", "Slack"], 9, linked)).toMatch(/「Figma」はサービス「Figma」に付いています/);
    expect(infraTakeoverError(["Figma"], null, linked)).not.toBeNull();
  });
});
