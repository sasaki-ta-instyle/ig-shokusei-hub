import { describe, expect, it } from "vitest";
import { defaultOwnerId, ownerCandidates } from "@/app/p/_lib/owners";

const m = (id: number, role: string, shokuseiIds: number[], leadMemberId: number | null = null) => ({
  id,
  name: `m${id}`,
  role,
  shokuseiIds,
  leadMemberId,
});

describe("ownerCandidates（主の候補は上長を先に）", () => {
  const all = [m(1, "chief", [1]), m(2, "member", [1], 1), m(3, "member", [1], 5), m(4, "member", [2]), m(5, "member", [1, 2])];
  it("職制長・上長・だれかの上長になっている人を上長に分け、ほかのメンバーを後ろにする", () => {
    const { leads, others } = ownerCandidates(all, 1);
    expect(leads.map((x) => x.id)).toEqual([1, 5]);
    expect(others.map((x) => x.id)).toEqual([2, 3]);
  });
  it("職制に所属していない人は候補に入れない", () => {
    const { leads, others } = ownerCandidates(all, 1);
    expect([...leads, ...others].some((x) => x.id === 4)).toBe(false);
  });
});

describe("defaultOwnerId", () => {
  it("作る人が上長ならその人", () => expect(defaultOwnerId([{ id: 1 }, { id: 5 }], 5)).toBe(5));
  it("作る人が上長でなければ（管理者など）候補の先頭", () => expect(defaultOwnerId([{ id: 1 }, { id: 5 }], 9)).toBe(1));
  it("候補がいなければ作る人", () => expect(defaultOwnerId([], 9)).toBe(9));
});
