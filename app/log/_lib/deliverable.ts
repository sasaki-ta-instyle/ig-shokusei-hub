/**
 * 成果物リンク（design.md §6：必須。無いときは理由）。
 * リンクは work_logs.deliverable_url、無いときの理由は work_logs.no_deliverable_reason に入る（どちらか一方）。
 */
export type Deliverable = { kind: "url"; url: string } | { kind: "reason"; reason: string } | { kind: "none" };

export function isHttpUrl(v: string): boolean {
  try {
    const u = new URL(v);
    return u.protocol === "https:" || u.protocol === "http:";
  } catch {
    return false;
  }
}

export function parseDeliverable(row: { deliverableUrl: string | null; noDeliverableReason: string | null }): Deliverable {
  if (row.deliverableUrl && isHttpUrl(row.deliverableUrl)) return { kind: "url", url: row.deliverableUrl };
  if (row.noDeliverableReason) return { kind: "reason", reason: row.noDeliverableReason };
  return { kind: "none" };
}
