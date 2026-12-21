/**
 * 棚卸し：サービスの管理画面から書き出した利用者 CSV と台帳を比べる（ig-onoff の reconcileServiceCsv の判定部分）。
 * メールアドレスの列は自動で探す（メールが一番多く入っている列）。台帳側は削除済み以外のアカウントの メール / ID と、紐づく社員のアドレスで照合する。
 */
import { EMAIL_RE } from "./accounts";

export type ReconcileLedgerAccount = {
  id: number;
  displayName: string;
  loginId: string | null;
  person: { email: string | null; emails: string[] } | null;
};
export type ReconcilePerson = { id: number; name: string; email: string | null; emails: string[] };

export type ReconcileOutcome = {
  matched: number;
  onlyLedger: { id: number; name: string; loginId: string | null }[];
  onlyCsv: { email: string; name: string; personId: number | null; personName: string | null }[];
};

/** 管理画面 CSV からメール → 名前（名前の列が見つからなければ空）。メールの列が無ければ null。 */
export function readAdminCsv(rows: string[][]): Map<string, string> | null {
  const counts = new Map<number, number>();
  for (const r of rows) r.forEach((c, i) => EMAIL_RE.test(c) && counts.set(i, (counts.get(i) ?? 0) + 1));
  const col = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
  if (col == null) return null;
  const header = rows.find((r) => !EMAIL_RE.test(r[col] ?? "")) ?? [];
  const nameCol = header.findIndex((h) => /名前|氏名|name|表示名|ユーザー名/i.test(h) && !/mail|メール/i.test(h));
  const csv = new Map<string, string>();
  for (const r of rows) {
    const m = (r[col] ?? "").toLowerCase().match(EMAIL_RE);
    if (m) csv.set(m[0], nameCol >= 0 ? (r[nameCol] ?? "").trim() : "");
  }
  return csv;
}

/** 台帳（削除済み以外）と管理画面 CSV を比べる。 */
export function reconcile(csv: Map<string, string>, accounts: ReconcileLedgerAccount[], people: ReconcilePerson[]): ReconcileOutcome {
  const seen = new Set<string>();
  const onlyLedger: ReconcileOutcome["onlyLedger"] = [];
  let matched = 0;
  for (const a of accounts) {
    const keys = [a.loginId?.toLowerCase(), ...(a.person?.emails ?? []), a.person?.email?.toLowerCase()].filter((k): k is string => !!k);
    const hit = keys.find((k) => csv.has(k));
    if (hit) {
      matched++;
      seen.add(hit);
    } else onlyLedger.push({ id: a.id, name: a.displayName, loginId: a.loginId });
  }
  const onlyCsv = [...csv]
    .filter(([e]) => !seen.has(e))
    .map(([email, name]) => {
      const p = people.find((x) => x.email === email || x.emails.includes(email));
      return { email, name, personId: p?.id ?? null, personName: p?.name ?? null };
    });
  return { matched, onlyLedger, onlyCsv };
}
