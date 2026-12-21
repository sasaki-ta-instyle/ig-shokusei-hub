/**
 * 入社情報 1 件（ig-onoff の /intake/[id]）。現場が入れた内容を確かめ、直して「入社として取り込む」。依頼中ならこの人専用のリンクを出す。
 */
import Link from "next/link";
import { notFound } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { db, schema } from "@/db/client";
import { ActionForm, ButtonLink, Card, Input, PageHeader, Select, Textarea } from "@/components/ui";
import { loadCreatableServices } from "@/lib/onoff/case-queries";
import { fmtDate, isoDate } from "@/lib/onoff/dates";
import { intakeDataOf, intakeLines } from "@/lib/onoff/intake";
import { COLORS, COMPANIES, EMPLOYMENTS } from "@/lib/onoff/options";
import { BackLink, STACK_FORM } from "../../_components/ui";
import { requireOnoffPage } from "../../_lib/guard";
import { publicUrl } from "../../_lib/origin";
import { dismissIntake, importIntake, reopenIntake } from "../actions";

export default async function OnoffIntakeDetailPage({ params }: { params: Promise<{ id: string }> }) {
  await requireOnoffPage();
  const { id: raw } = await params;
  if (!/^\d{1,9}$/.test(raw)) notFound();
  const id = Number(raw);
  const I = schema.hrIntakeSubmissions;
  const C = schema.hrCases;
  const [row] = await db
    .select({ s: I, linkLabel: schema.hrIntakeLinks.label })
    .from(I)
    .leftJoin(schema.hrIntakeLinks, eq(schema.hrIntakeLinks.id, I.linkId))
    .where(eq(I.id, id));
  if (!row) notFound();
  const sub = row.s;
  const d = intakeDataOf(sub.data);
  const open = sub.status === "NEW" || sub.status === "REQUESTED";
  const [services, sameName] = await Promise.all([
    loadCreatableServices(),
    db.select({ id: C.id, joinDate: C.joinDate }).from(C).where(and(eq(C.kind, "JOIN"), eq(C.name, sub.name))),
  ]);
  const requestUrl = sub.requestToken && open ? await publicUrl(`/onoff-form/${sub.requestToken}`) : null;
  const companies = [...new Set([d.company, ...COMPANIES])].filter(Boolean);
  const employments = [...new Set([d.employment, ...EMPLOYMENTS])].filter(Boolean);

  return (
    <>
      <BackLink>
        <Link href="/onoff/intake">← 入社情報の受付</Link>
      </BackLink>
      <PageHeader
        title={sub.name}
        description={`入社 ${fmtDate(sub.joinDate, true)}・${
          sub.status === "REQUESTED" ? `現場の入力待ち（${sub.requestedBy} さんが依頼）` : `入力 ${sub.submitterName} さん（${row.linkLabel ?? `${sub.requestedBy} さんの依頼`}）`
        }`}
        actions={
          open ? (
            <ActionForm action={dismissIntake} submitLabel={sub.status === "REQUESTED" ? "依頼を取り消す" : "取り込まない（重複・テストなど）"} submitVariant="secondary">
              <input type="hidden" name="id" value={sub.id} />
            </ActionForm>
          ) : (
            <>
              {sub.caseId ? <ButtonLink href={`/onoff/cases/${sub.caseId}`}>取り込んだ案件を開く</ButtonLink> : null}
              {sub.status === "DISMISSED" ? (
                <ActionForm action={reopenIntake} submitLabel="未処理に戻す" submitVariant="secondary">
                  <input type="hidden" name="id" value={sub.id} />
                </ActionForm>
              ) : null}
            </>
          )
        }
      />

      <div className="grid grid-cols-[minmax(0,1fr)_340px] items-start gap-6">
        <div className="flex flex-col gap-4">
          {requestUrl ? (
            <Card title="現場に送るリンク（この人専用）">
              <p className="mb-2 text-xs text-muted">入社する方の欄は入力済みで、OA 機器・アカウント・Slack などを現場に入れてもらいます。取り込むまでは、現場が送り直すと上書きされます。</p>
              <code className="block break-all rounded-[var(--r-sm)] bg-bg px-2 py-1 text-xs">{requestUrl}</code>
            </Card>
          ) : null}
          {sameName.length > 0 && open ? (
            <p className="notice notice-error">
              同じ名前の入社の案件がすでにあります（
              {sameName.map((c, i) => (
                <span key={c.id}>
                  {i ? "・" : ""}
                  <Link href={`/onoff/cases/${c.id}`}>{fmtDate(c.joinDate, true)}</Link>
                </span>
              ))}
              ）。重複していないか確かめてください。
            </p>
          ) : null}
          {open ? (
            <Card title="確認して取り込む">
              {sub.status === "REQUESTED" ? <p className="mb-3 text-xs text-muted">まだ現場から届いていません。待たずに取り込むこともできます。</p> : null}
              <ActionForm action={importIntake} submitLabel="入社として取り込む" className={`${STACK_FORM} gap-4`}>
                <input type="hidden" name="id" value={sub.id} />
                <div className="grid grid-cols-3 gap-4">
                  <Input label="氏名 *" id="imp-name" name="name" required defaultValue={sub.name} />
                  <Input label="フリガナ" id="imp-kana" name="nameKana" defaultValue={d.nameKana} />
                  <Input label="ローマ字" id="imp-roman" name="nameRoman" defaultValue={d.nameRoman} />
                  <Input label="入社日 *" id="imp-join" name="joinDate" type="date" required defaultValue={isoDate(sub.joinDate)} />
                  <Select label="所属会社 *" id="imp-company" name="company" required defaultValue={d.company} options={companies.map((c) => ({ value: c, label: c }))} />
                  <Input label="担当・部署" id="imp-department" name="department" defaultValue={d.department} />
                  <Select label="雇用区分 *" id="imp-employment" name="employment" required defaultValue={d.employment} options={employments.map((e) => ({ value: e, label: e }))} />
                  <Select label="カラー" id="imp-color" name="color" defaultValue="" options={[{ value: "", label: "—" }, ...COLORS.map((c) => ({ value: c, label: c }))]} />
                </div>
                <fieldset className="flex flex-col gap-2">
                  <legend className="field-label">作るアカウント（現場の希望にチェック済み）</legend>
                  <div className="flex flex-wrap gap-x-4 gap-y-2">
                    {services.map((s) => (
                      <label key={s.id} className="flex items-center gap-2 text-sm">
                        <input type="checkbox" name="serviceIds" value={s.id} defaultChecked={d.serviceIds.includes(s.id)} /> {s.name}
                      </label>
                    ))}
                  </div>
                </fieldset>
                <Textarea
                  label="メモ（人事用）"
                  id="imp-note"
                  name="note"
                  hint="OA 機器・名刺・Slack・グループアドレス・必要なツール・連絡事項は案件のメモに自動で入り、PC・名刺・Slack の手順にも反映します。"
                />
              </ActionForm>
            </Card>
          ) : (
            <p className="notice">{sub.status === "IMPORTED" ? "取り込み済みです。" : "取り込まない扱いにしました。"}</p>
          )}
        </div>

        <aside>
          <Card title="現場が入力した内容">
            <dl className="flex flex-col gap-2 text-sm">
              {intakeLines(d).map(([k, x]) => (
                <div key={k}>
                  <dt className="text-xs text-muted">{k}</dt>
                  <dd className="whitespace-pre-wrap">{x}</dd>
                </div>
              ))}
            </dl>
          </Card>
        </aside>
      </div>
    </>
  );
}
