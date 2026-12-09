import { describe, expect, it } from "vitest";
import { trioGroupsOf } from "@/lib/talent/trio";

// 1 = 職制長、2 = 上長（上長は 1）、3・4 = 2 の部下、5 = 上長なし、6〜9 = 5 人の組（上長 6）
const members = [
  { id: 1, leadMemberId: null },
  { id: 2, leadMemberId: 1 },
  { id: 3, leadMemberId: 2 },
  { id: 4, leadMemberId: 2 },
  { id: 5, leadMemberId: null },
  { id: 6, leadMemberId: null },
  { id: 7, leadMemberId: 6 },
  { id: 8, leadMemberId: 6 },
  { id: 9, leadMemberId: 6 },
  { id: 10, leadMemberId: 6 },
];

describe("trioGroupsOf（三人組。人数は組による）", () => {
  it("メンバーは上長の組（同じ上長の人たちと）", () => {
    expect(trioGroupsOf(3, members)).toEqual([{ leaderId: 2, memberIds: [3, 4] }]);
  });

  it("上長は自分が長の組。自分にも上長がいればその組も（自分の組が先）", () => {
    expect(trioGroupsOf(2, members)).toEqual([
      { leaderId: 2, memberIds: [3, 4] },
      { leaderId: 1, memberIds: [2] },
    ]);
  });

  it("3 人に限らない（上長 ＋ 4 人 = 5 人の組）", () => {
    expect(trioGroupsOf(9, members)).toEqual([{ leaderId: 6, memberIds: [7, 8, 9, 10] }]);
  });

  it("上長も部下もいなければ空。上長が一覧に無い（アーカイブ済み）組は出さない", () => {
    expect(trioGroupsOf(5, members)).toEqual([]);
    expect(trioGroupsOf(3, members.filter((m) => m.id !== 2))).toEqual([]);
    expect(trioGroupsOf(99, members)).toEqual([]);
  });
});
