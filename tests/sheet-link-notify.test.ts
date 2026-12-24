/**
 * 会社DB から職制DB への反映を止めた知らせ（lib/notify/providers/company-links.ts。spec §10・§11）。名前は架空。
 */
import { describe, expect, it } from "vitest";
import { buildDigests, type NotifyMember } from "@/lib/notify/digest";
import { companyLinkBlockReason, companyLinkItems, companyLinksProvider } from "@/lib/notify/providers/company-links";

const mem = (id: number, over: Partial<NotifyMember> = {}): NotifyMember => ({
  id,
  name: `M${id}`,
  slackUserId: `U${id}`,
  role: "member",
  isAdmin: false,
  isOwner: false,
  isBackoffice: false,
  archived: false,
  shokuseiIds: [1],
  leadMemberId: null,
  ...over,
});
const today = new Date(Date.UTC(2027, 0, 5));

describe("company_links（反映を止めた会社）", () => {
  const members = [mem(1, { isAdmin: true, role: "chief" }), mem(2, { role: "chief" }), mem(3), mem(4, { isAdmin: true, isExternal: true })];
  const items = companyLinkItems([{ companyId: 7, companyName: "架空商事", affected: 6 }], members, (id) => `https://example.test/company/${id}`);

  it("管理者にだけ、1 社 1 行で件数と会社DB のページへのリンクを載せる", () => {
    const { digests } = buildDigests([{ provider: companyLinksProvider, items }], members, today, "https://example.test");
    expect(digests.map((d) => d.memberId)).toEqual([1]);
    expect(digests[0].sections[0].key).toBe("company_links");
    expect(digests[0].sections[0].lines.join("\n")).toContain("架空商事：会社DB が大きく変わったので、職制DB への反映を止めました（6 件）");
  });

  it("does not send to chiefs or members who are not admins, nor to external people", () => {
    expect(companyLinkBlockReason(mem(2, { role: "chief" }))).not.toBeNull();
    expect(items.map((i) => i.recipientMemberId)).toEqual([1, 4]); // 外部の人は buildDigests が落とす
  });
});
