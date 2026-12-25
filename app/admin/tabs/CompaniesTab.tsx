import { and, asc, eq, gte, isNull, lte } from "drizzle-orm";
import { db, schema } from "@/db/client";
import { ActionForm, Input, Select, Table, Td, Th, SortTh } from "@/components/ui";
import { monthLabel, periodMonths } from "@/lib/pl";
import { loadBrandsByCompany, loadCompaniesSorted } from "../_lib/sorting";
import { BUSINESS_TYPE_OPTIONS } from "@/lib/master-labels";
import { saveBrand, saveCompany, saveCompanyDb, saveCompanySalesActuals, setAdminSort } from "../actions";
import { deleteArchivedBrand, deleteArchivedCompany } from "../delete-actions";
import { DeleteArchivedForm } from "./DeleteArchivedForm";

/**
 * 会社と売上予算（予算は選んでいる期のもの、円）と、月ごとの売上の実績、その下のブランド・プロジェクト。
 * タスク表のスプレッドシート ID を入れた会社は、会社DB（/company/[id]。毎朝 8:00 にスプレッドシートを写す）に出る。
 * 売上予算・実績はグループの未公開の財務情報なので、このタブ（管理者と職制長だけが開ける）の外には出さない。
 * canDelete（archive.delete）の人には、アーカイブした行に「削除」を出す。
 */
export async function CompaniesTab({ periodId, readOnly, canDelete }: { periodId: number; readOnly: boolean; canDelete: boolean }) {
  const [{ rows: companies, sort }, brands] = await Promise.all([loadCompaniesSorted(periodId), loadBrandsByCompany()]);
  const sp = { action: setAdminSort, table: "companies", sort, periodId, readOnly } as const;

  return (
    <div className="flex flex-col gap-8">
      <Table
        dense
        head={
          <tr>
            <SortTh {...sp} column="name">会社</SortTh>
            <SortTh {...sp} column="businessType">業態</SortTh>
            <SortTh {...sp} column="salesBudget" num>半期の売上予算（円）</SortTh>
            <SortTh {...sp} column="sortOrder" num>並び順</SortTh>
            <Th>タスク表のスプレッドシート ID</Th>
            <SortTh {...sp} column="archived">アーカイブ</SortTh>
            <Th />
          </tr>
        }
      >
        {companies.map((c) => {
          const f = `company-${c.id}`;
          return (
            <tr key={c.id}>
              <Td><Input form={f} name="name" defaultValue={c.name} disabled={readOnly} /></Td>
              <Td>
                <Select form={f} name="businessType" defaultValue={c.businessType} options={BUSINESS_TYPE_OPTIONS} disabled={readOnly} />
              </Td>
              <Td num>
                <Input form={f} name="salesBudget" type="number" min={0} step={1} defaultValue={c.salesBudget} disabled={readOnly} className="text-right" />
              </Td>
              <Td num><Input form={f} name="sortOrder" type="number" min={0} defaultValue={c.sortOrder} disabled={readOnly} className="text-right" /></Td>
              <Td>
                <Input
                  form={f}
                  name="taskSheetId"
                  defaultValue={c.taskSheetId ?? ""}
                  disabled={readOnly}
                  placeholder="URL か ID を貼る"
                 
                  aria-label={`${c.name} のタスク表のスプレッドシート ID`}
                />
              </Td>
              <Td>
                <input form={f} type="checkbox" name="archived" defaultChecked={c.archivedAt !== null} disabled={readOnly} aria-label="アーカイブ" />
              </Td>
              <Td>
                <div className="flex items-center gap-2">
                  {readOnly ? null : (
                    <ActionForm id={f} action={saveCompany}>
                      <input type="hidden" name="id" value={c.id} />
                      <input type="hidden" name="periodId" value={periodId} />
                    </ActionForm>
                  )}
                  {canDelete && c.archivedAt !== null ? <DeleteArchivedForm action={deleteArchivedCompany} id={c.id} name={c.name} /> : null}
                </div>
              </Td>
            </tr>
          );
        })}
      </Table>

      {readOnly ? null : (
        <section className="card">
          <h4 className="mb-4">会社を追加</h4>
          <ActionForm action={saveCompany} submitLabel="追加" className="flex-wrap">
            <input type="hidden" name="periodId" value={periodId} />
            <Input label="会社" name="name" required />
            <Select label="業態" name="businessType" options={BUSINESS_TYPE_OPTIONS} defaultValue="other" />
            <Input label="半期の売上予算（円）" name="salesBudget" type="number" min={0} defaultValue={0} required />
            <Input label="並び順" name="sortOrder" type="number" min={0} defaultValue={(Math.max(0, ...companies.map((x) => x.sortOrder)) + 10)} required />
            <Input label="タスク表のスプレッドシート ID（任意）" name="taskSheetId" placeholder="URL か ID を貼る" />
          </ActionForm>
        </section>
      )}

      <CompanyDbSection companies={companies} readOnly={readOnly} />

      <SalesActualsSection periodId={periodId} companies={companies} readOnly={readOnly} />

      <BrandsSection companies={companies} brands={brands} readOnly={readOnly} canDelete={canDelete} />
    </div>
  );
}

/**
 * 会社DB（タスク表のスプレッドシート ID が入っていてアーカイブしていない会社）の並びと見られる職制。
 * 並びはサイドバーの「会社 DB」の順（小さい順、同じなら会社の並び順）。見られる職制を選ばなければ社員は全員見られる。
 * 選んだら、自職制（兼務も）がそのどれかに入っている人と、管理者・代表だけが見られる（lib/authz の company.view）。
 */
async function CompanyDbSection({
  companies,
  readOnly,
}: {
  companies: { id: number; name: string; taskSheetId: string | null; archivedAt: Date | null; dbSortOrder: number; dbViewerShokuseiIds: number[]; dbDefaultShokuseiId: number | null; sortOrder: number }[];
  readOnly: boolean;
}) {
  const dbs = companies
    .filter((c) => c.taskSheetId !== null && c.archivedAt === null)
    .sort((a, b) => a.dbSortOrder - b.dbSortOrder || a.sortOrder - b.sortOrder || a.id - b.id);
  if (dbs.length === 0) return null;
  const shokusei = await db
    .select({ id: schema.shokusei.id, name: schema.shokusei.name })
    .from(schema.shokusei)
    .where(isNull(schema.shokusei.archivedAt))
    .orderBy(asc(schema.shokusei.sortOrder), asc(schema.shokusei.id));
  return (
    <section className="card">
      <h4 className="mb-2">会社DB</h4>
      <p className="mb-4 text-sm text-muted">並びはメニューの「会社 DB」の順です。見られる職制を選ばなければ、全員が見られます。職制が無いときの職制は、表に職制が書かれていないプロジェクトの職制として、次の読み込みから使います。</p>
      <Table
        dense
        head={
          <tr>
            <Th>会社</Th>
            <Th num>並び</Th>
            <Th>見られる職制</Th>
            <Th>職制が無いときの職制</Th>
            <Th />
          </tr>
        }
      >
        {dbs.map((c) => {
          const f = `company-db-${c.id}`;
          return (
            <tr key={c.id}>
              <Td className="whitespace-nowrap">{c.name}</Td>
              <Td num>
                <Input form={f} name="dbSortOrder" type="number" min={0} defaultValue={c.dbSortOrder} disabled={readOnly} className="text-right" aria-label={`${c.name} の会社DB の並び`} />
              </Td>
              <Td>
                <fieldset className="flex flex-wrap gap-x-4 gap-y-1">
                  <legend className="sr-only">{c.name} の会社DB を見られる職制</legend>
                  {shokusei.map((s) => (
                    <label key={s.id} className="flex items-center gap-2 text-sm">
                      <input form={f} type="checkbox" name="viewerShokuseiIds" value={s.id} defaultChecked={c.dbViewerShokuseiIds.includes(s.id)} disabled={readOnly} />
                      {s.name}
                    </label>
                  ))}
                </fieldset>
              </Td>
              <Td>
                <Select
                  form={f}
                  name="defaultShokuseiId"
                  defaultValue={c.dbDefaultShokuseiId ?? ""}
                  placeholder="なし"
                  options={shokusei.map((s) => ({ value: String(s.id), label: s.name }))}
                  disabled={readOnly}
                  aria-label={`${c.name} の職制が無いときの職制`}
                />
              </Td>
              <Td>
                {readOnly ? null : (
                  <ActionForm id={f} action={saveCompanyDb}>
                    <input type="hidden" name="id" value={c.id} />
                  </ActionForm>
                )}
              </Td>
            </tr>
          );
        })}
      </Table>
    </section>
  );
}

/**
 * ブランド・プロジェクト（会社の下の 1 段）。プロジェクトはプロパティで、会社のブランドを 1 つ選べる。
 * 並びは会社の並び → ブランドの並び順。会社の選択肢はアーカイブしていない会社（行の今の会社はアーカイブ済みでも出す）。
 */
function BrandsSection({
  companies,
  brands,
  readOnly,
  canDelete,
}: {
  companies: { id: number; name: string; archivedAt: Date | null }[];
  brands: Awaited<ReturnType<typeof loadBrandsByCompany>>;
  readOnly: boolean;
  canDelete: boolean;
}) {
  const activeCompanies = companies.filter((c) => c.archivedAt === null);
  const companyOptions = (currentId: number | null) =>
    companies
      .filter((c) => c.archivedAt === null || c.id === currentId)
      .map((c) => ({ value: c.id, label: c.archivedAt === null ? c.name : `${c.name}（アーカイブ）` }));

  return (
    <section className="flex flex-col gap-4" aria-label="ブランド・プロジェクト">
      <h3>ブランド・プロジェクト</h3>
      <Table
        dense
        head={
          <tr>
            <Th>会社</Th>
            <Th>ブランド・プロジェクト</Th>
            <Th num>並び順</Th>
            <Th>アーカイブ</Th>
            <Th />
          </tr>
        }
      >
        {brands.map((b) => {
          const f = `brand-${b.id}`;
          return (
            <tr key={b.id}>
              <Td>
                <Select form={f} name="companyId" defaultValue={b.companyId} options={companyOptions(b.companyId)} disabled={readOnly} aria-label="会社" />
              </Td>
              <Td><Input form={f} name="name" defaultValue={b.name} disabled={readOnly} aria-label="ブランド・プロジェクト" /></Td>
              <Td num><Input form={f} name="sortOrder" type="number" min={0} defaultValue={b.sortOrder} disabled={readOnly} className="text-right" aria-label="並び順" /></Td>
              <Td>
                <input form={f} type="checkbox" name="archived" defaultChecked={b.archivedAt !== null} disabled={readOnly} aria-label="アーカイブ" />
              </Td>
              <Td>
                <div className="flex items-center gap-2">
                  {readOnly ? null : (
                    <ActionForm id={f} action={saveBrand}>
                      <input type="hidden" name="id" value={b.id} />
                    </ActionForm>
                  )}
                  {canDelete && b.archivedAt !== null ? <DeleteArchivedForm action={deleteArchivedBrand} id={b.id} name={b.name} /> : null}
                </div>
              </Td>
            </tr>
          );
        })}
      </Table>

      {readOnly ? null : (
        <section className="card">
          <h4 className="mb-4">ブランド・プロジェクトを追加</h4>
          <ActionForm action={saveBrand} submitLabel="追加" className="flex-wrap">
            <Select label="会社" name="companyId" options={activeCompanies.map((c) => ({ value: c.id, label: c.name }))} placeholder="選んでください" required />
            <Input label="ブランド・プロジェクト" name="name" required />
            <Input label="並び順" name="sortOrder" type="number" min={0} defaultValue={10} required />
          </ActionForm>
        </section>
      )}
    </section>
  );
}

/**
 * 月ごとの売上の実績（選んでいる期の 6 か月）。代行（会社の売上 × 率）の代行売上の元。
 * 空欄 = 未入力（代行売上は 0 円で、終わった月なら PL に「未入力の月」と出る）。0 と入れた月とは別。
 * 会社の行は、アーカイブしていない会社と、この期に実績の入っているアーカイブした会社。
 */
async function SalesActualsSection({
  periodId,
  companies,
  readOnly,
}: {
  periodId: number;
  companies: { id: number; name: string; archivedAt: Date | null }[];
  readOnly: boolean;
}) {
  const [period] = await db.select().from(schema.periods).where(eq(schema.periods.id, periodId));
  if (!period) return null;
  const months = periodMonths(period.startDate, period.endDate);
  const rows = await db
    .select({ companyId: schema.companySalesActuals.companyId, month: schema.companySalesActuals.month, amount: schema.companySalesActuals.amount })
    .from(schema.companySalesActuals)
    .where(and(gte(schema.companySalesActuals.month, `${months[0]}-01`), lte(schema.companySalesActuals.month, `${months[months.length - 1]}-01`)));
  const amountOf = (companyId: number, month: string) => rows.find((r) => r.companyId === companyId && r.month.slice(0, 7) === month)?.amount;
  const shown = companies.filter((c) => c.archivedAt === null || rows.some((r) => r.companyId === c.id));

  return (
    <section className="flex flex-col gap-4" aria-label="売上の実績">
      <div className="flex flex-wrap items-baseline gap-3">
        <h3>売上の実績（月ごと）</h3>
        <span className="text-sm text-muted">
          {period.label}。代行（会社の売上 × 率）の代行売上の元になります。空欄は未入力（その月の代行売上は 0 円）
          {readOnly ? "。職制長は閲覧だけです" : ""}
        </span>
      </div>
      <Table
        dense
        head={
          <tr>
            <Th>会社</Th>
            {months.map((m) => (
              <Th key={m} num>{monthLabel(m)}（円）</Th>
            ))}
            <Th />
          </tr>
        }
      >
        {shown.map((c) => {
          const f = `sales-actual-${c.id}`;
          return (
            <tr key={c.id}>
              <Td>{c.archivedAt === null ? c.name : `${c.name}（アーカイブ）`}</Td>
              {months.map((m) => (
                <Td key={m} num>
                  <Input
                    form={f}
                    name={`m_${m}`}
                    type="number"
                    min={0}
                    step={1}
                    defaultValue={amountOf(c.id, m) ?? ""}
                    disabled={readOnly}
                    className="text-right"
                    aria-label={`${c.name} ${monthLabel(m)}の売上の実績`}
                  />
                </Td>
              ))}
              <Td>
                {readOnly ? null : (
                  <ActionForm id={f} action={saveCompanySalesActuals}>
                    <input type="hidden" name="companyId" value={c.id} />
                    <input type="hidden" name="periodId" value={periodId} />
                  </ActionForm>
                )}
              </Td>
            </tr>
          );
        })}
      </Table>
    </section>
  );
}
