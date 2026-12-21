/**
 * 入社・退職者（ig-onoff の /cases）。1 人 1 枚。種別（すべて・入社・退職）と状態（進行中・完了・中止）で絞る。
 * 進行中は基準日の近い順、それ以外は新しい順。
 */
import Link from "next/link";
import { and, eq, inArray } from "drizzle-orm";
import { db, schema } from "@/db/client";
import type { HrCaseKind, HrCaseStatus } from "@/db/schema";
import { ButtonLink, EmptyState, PageHeader, Tabs } from "@/components/ui";
import { CASE_KIND, CASE_STATUS, CASE_STATUSES, caseBaseTime, caseProgress } from "@/lib/onoff/cases";
import { caseBaseLabel, todayJst } from "@/lib/onoff/dates";
import { Bar } from "../_components/ui";
import { requireOnoffPage } from "../_lib/guard";

type SP = Record<string, string | string[] | undefined>;

export default async function OnoffCasesPage({ searchParams }: { searchParams: Promise<SP> }) {
  await requireOnoffPage();
  const sp = await searchParams;
  const kind: HrCaseKind | null = sp.kind === "JOIN" || sp.kind === "LEAVE" ? sp.kind : null;
  const status: HrCaseStatus = CASE_STATUSES.find((s) => s === sp.status) ?? "ACTIVE";
  const C = schema.hrCases;
  const T = schema.hrCaseTasks;
  const cases = await db
    .select()
    .from(C)
    .where(and(eq(C.status, status), kind ? eq(C.kind, kind) : undefined));
  const tasks = cases.length
    ? await db.select({ caseId: T.caseId, status: T.status, dueDate: T.dueDate }).from(T).where(inArray(T.caseId, cases.map((c) => c.id)))
    : [];
  const today = todayJst();
  cases.sort((a, b) => (status === "ACTIVE" ? caseBaseTime(a) - caseBaseTime(b) : caseBaseTime(b) - caseBaseTime(a)) || a.id - b.id);

  const q = (p: { kind?: string | null; status?: string | null }) => {
    const s = new URLSearchParams();
    const next = { kind, status: status === "ACTIVE" ? null : status, ...p };
    for (const [k, x] of Object.entries(next)) if (x) s.set(k, x);
    const str = s.toString();
    return str ? `/onoff/cases?${str}` : "/onoff/cases";
  };

  return (
    <>
      <PageHeader
        eyebrow="CASES"
        title="入社・退職者"
        description="1 人 1 枚。開くと、その人の手続きを担当区分の区別なく時系列で確認できます。"
        actions={
          <>
            <ButtonLink href="/onoff/cases/cr-sheet">名刺・マグネットの一覧</ButtonLink>
            <ButtonLink href="/onoff/cases/new" variant="primary">
              入社・退職を登録
            </ButtonLink>
          </>
        }
      />
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <Tabs
          ariaLabel="種別"
          active={kind ?? "all"}
          items={[
            { key: "all", label: "すべて", href: q({ kind: null }) },
            { key: "JOIN", label: "入社", href: q({ kind: "JOIN" }) },
            { key: "LEAVE", label: "退職", href: q({ kind: "LEAVE" }) },
          ]}
        />
        <Tabs ariaLabel="状態" active={status} items={CASE_STATUSES.map((s) => ({ key: s, label: CASE_STATUS[s], href: q({ status: s === "ACTIVE" ? null : s }) }))} />
      </div>

      {cases.length === 0 ? (
        <EmptyState title="該当する人はいません。" action={<ButtonLink href="/onoff/cases/new">入社・退職を登録</ButtonLink>} />
      ) : (
        <div className="grid grid-cols-3 gap-4">
          {cases.map((c) => {
            const p = caseProgress(tasks.filter((t) => t.caseId === c.id), today);
            return (
              <Link key={c.id} href={`/onoff/cases/${c.id}`} className="card flex flex-col gap-3 !no-underline hover:bg-surface-2">
                <div className="flex items-center justify-between gap-2">
                  <span className={`badge ${c.kind === "JOIN" ? "badge-info" : "badge-warning"}`}>{CASE_KIND[c.kind]}</span>
                  {p.overdue > 0 ? <span className="badge badge-error">期限切れ {p.overdue}</span> : null}
                </div>
                <div>
                  <div className="text-lg font-semibold text-text">{c.name}</div>
                  <div className="text-xs text-muted">
                    {c.company}
                    {c.department ? `・${c.department}` : ""}・{c.employment}
                  </div>
                </div>
                <div className="text-sm text-text">{caseBaseLabel(c)}</div>
                <div className="flex flex-col gap-1">
                  <Bar pct={p.pct} />
                  <div className="text-xs text-muted">
                    {p.done} / {p.total} 完了（{p.pct}%）
                  </div>
                </div>
              </Link>
            );
          })}
        </div>
      )}
    </>
  );
}
