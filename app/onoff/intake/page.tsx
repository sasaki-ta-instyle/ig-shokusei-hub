/**
 * 入社情報の受付（ig-onoff の /intake）。現場に配ったフォームから届いた入社情報。確かめて「取り込む」と入社の手続きが始まる。
 * 横に：入社する方を入れて現場に頼む（専用リンク）・現場に配る共通リンク（発行と停止は 管理 → 担当者）。
 */
import Link from "next/link";
import { asc, count, desc, eq } from "drizzle-orm";
import { db, schema } from "@/db/client";
import type { HrIntakeStatus } from "@/db/schema";
import { ActionForm, Card, EmptyState, Input, PageHeader, Select, Tabs } from "@/components/ui";
import { can } from "@/lib/authz";
import { fmtDate, fmtDateTimeJst } from "@/lib/onoff/dates";
import { COMPANIES, EMPLOYMENTS } from "@/lib/onoff/options";
import { Fold, STACK_FORM } from "../_components/ui";
import { requireOnoffPage } from "../_lib/guard";
import { publicUrl } from "../_lib/origin";
import { requestIntake } from "./actions";

const TABS: { key: HrIntakeStatus; label: string }[] = [
  { key: "NEW", label: "未処理" },
  { key: "REQUESTED", label: "依頼中（現場の入力待ち）" },
  { key: "IMPORTED", label: "取り込み済み" },
  { key: "DISMISSED", label: "取り込まない" },
];

export default async function OnoffIntakePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const actor = await requireOnoffPage();
  const sp = await searchParams;
  const status = TABS.find((t) => t.key === sp.status)?.key ?? "NEW";
  const I = schema.hrIntakeSubmissions;
  const K = schema.hrIntakeLinks;
  const [subs, links, counts] = await Promise.all([
    db
      .select({ s: I, linkLabel: K.label, caseName: schema.hrCases.name })
      .from(I)
      .leftJoin(K, eq(K.id, I.linkId))
      .leftJoin(schema.hrCases, eq(schema.hrCases.id, I.caseId))
      .where(eq(I.status, status))
      .orderBy(...(status === "NEW" || status === "REQUESTED" ? [asc(I.joinDate), asc(I.id)] : [desc(I.handledAt), desc(I.id)]))
      .limit(200),
    db.select({ id: K.id, label: K.label, token: K.token }).from(K).where(eq(K.active, true)).orderBy(asc(K.createdAt), asc(K.id)),
    db.select({ status: I.status, n: count() }).from(I).groupBy(I.status),
  ]);
  const n = (s: HrIntakeStatus) => counts.find((c) => c.status === s)?.n ?? 0;
  const linkUrls = await Promise.all(links.map(async (l) => ({ ...l, url: await publicUrl(`/onoff-form/${l.token}`) })));

  return (
    <>
      <PageHeader eyebrow="INTAKE" title="入社情報の受付" description="現場に配ったフォームから届いた入社情報です。内容を確かめて「取り込む」と、入社の手続きが始まります。" />
      <div className="grid grid-cols-[minmax(0,1fr)_340px] items-start gap-6">
        <div className="flex flex-col gap-4">
          <Tabs ariaLabel="状態" active={status} items={TABS.map((t) => ({ key: t.key, label: `${t.label}（${n(t.key)}）`, href: t.key === "NEW" ? "/onoff/intake" : `/onoff/intake?status=${t.key}` }))} />
          {subs.length === 0 ? (
            <EmptyState title={status === "NEW" ? "未処理の入社情報はありません。" : "ありません。"} />
          ) : (
            <ul className="flex flex-col gap-2">
              {subs.map(({ s, linkLabel, caseName }) => (
                <li key={s.id}>
                  <Link href={`/onoff/intake/${s.id}`} className="card flex items-start justify-between gap-4 !py-3 !no-underline hover:bg-surface-2">
                    <span className="flex flex-col gap-1">
                      <span className="font-medium text-text">{s.name}</span>
                      <span className="flex flex-wrap gap-x-3 text-xs text-muted">
                        {s.status === "REQUESTED" ? (
                          <span>
                            依頼 {s.requestedAt ? fmtDateTimeJst(s.requestedAt) : ""}（{s.requestedBy}）
                          </span>
                        ) : (
                          <>
                            <span>入力：{s.submitterName}</span>
                            <span>受付 {fmtDateTimeJst(s.submittedAt)}</span>
                          </>
                        )}
                        <span>{linkLabel ?? "人事から依頼"}</span>
                        {caseName ? <span>→ 案件：{caseName}</span> : null}
                      </span>
                    </span>
                    <span className="shrink-0 text-sm text-text tabular-nums">入社 {fmtDate(s.joinDate)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>

        <aside className="flex flex-col gap-4">
          <Fold title="入社する方を入れて現場に頼む" open={status === "REQUESTED"}>
            <p className="mb-3 text-xs text-muted">氏名・入社日などを人事が入れ、OA 機器・アカウントなど残りを現場に入力してもらう専用リンクを作ります。</p>
            <ActionForm action={requestIntake} submitLabel="依頼リンクを作る" className={`${STACK_FORM} gap-3`}>
              <Input label="氏名（漢字）*" id="req-name" name="name" required />
              <Input label="フリガナ" id="req-kana" name="nameKana" />
              <Input label="ローマ字（名刺用）" id="req-roman" name="nameRoman" />
              <Input label="入社日 *" id="req-join" name="joinDate" type="date" required />
              <Select label="雇用形態 *" id="req-employment" name="employment" required defaultValue="" options={[{ value: "", label: "選んでください", disabled: true }, ...EMPLOYMENTS.map((e) => ({ value: e, label: e }))]} />
              <Select label="所属会社 *" id="req-company" name="company" required defaultValue="" options={[{ value: "", label: "選んでください", disabled: true }, ...COMPANIES.map((c) => ({ value: c, label: c }))]} />
              <Input label="所属（部署・店舗）" id="req-department" name="department" />
            </ActionForm>
          </Fold>

          <Card title="現場に配る共通リンク">
            <p className="mb-3 text-xs text-muted">全員共通の空欄のフォームです。このリンクを現場の担当者に共有してください（ログイン不要。知っている人は誰でも送れます）。</p>
            {linkUrls.length === 0 ? <p className="text-sm text-muted">使えるリンクはありません。</p> : null}
            <ul className="flex flex-col gap-3">
              {linkUrls.map((l) => (
                <li key={l.id} className="flex flex-col gap-1">
                  <strong className="text-sm">{l.label}</strong>
                  <code className="break-all rounded-[var(--r-sm)] bg-bg px-2 py-1 text-xs">{l.url}</code>
                </li>
              ))}
            </ul>
            {can(actor, "onoff.admin", null) ? (
              <p className="mt-3 text-xs">
                <Link href="/onoff/admin/teams#intake-links">リンクを作る・止める</Link>
              </p>
            ) : null}
          </Card>
        </aside>
      </div>
    </>
  );
}
