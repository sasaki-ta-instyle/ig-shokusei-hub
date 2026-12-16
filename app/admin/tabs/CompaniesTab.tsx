import { ActionForm, Input, Select, Table, Td, Th, SortTh } from "@/components/ui";
import { loadBrandsByCompany, loadCompaniesSorted } from "../_lib/sorting";
import { BUSINESS_TYPE_OPTIONS } from "@/lib/master-labels";
import { saveBrand, saveCompany, setAdminSort } from "../actions";
import { deleteArchivedBrand, deleteArchivedCompany } from "../delete-actions";
import { DeleteArchivedForm } from "./DeleteArchivedForm";

/**
 * 会社と売上予算（予算は選んでいる期のもの、円）と、その下のブランド・プロジェクト。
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
            <SortTh {...sp} column="archived">アーカイブ</SortTh>
            <Th />
          </tr>
        }
      >
        {companies.map((c) => {
          const f = `company-${c.id}`;
          return (
            <tr key={c.id}>
              <Td><Input form={f} name="name" defaultValue={c.name} disabled={readOnly} className="w-40" /></Td>
              <Td>
                <Select form={f} name="businessType" defaultValue={c.businessType} options={BUSINESS_TYPE_OPTIONS} disabled={readOnly} className="w-44" />
              </Td>
              <Td num>
                <Input form={f} name="salesBudget" type="number" min={0} step={1} defaultValue={c.salesBudget} disabled={readOnly} className="w-44 text-right" />
              </Td>
              <Td num><Input form={f} name="sortOrder" type="number" min={0} defaultValue={c.sortOrder} disabled={readOnly} className="w-20 text-right" /></Td>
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
          <ActionForm action={saveCompany} submitLabel="追加" className="flex-wrap items-end">
            <input type="hidden" name="periodId" value={periodId} />
            <Input label="会社" name="name" required className="w-40" />
            <Select label="業態" name="businessType" options={BUSINESS_TYPE_OPTIONS} defaultValue="other" className="w-44" />
            <Input label="半期の売上予算（円）" name="salesBudget" type="number" min={0} defaultValue={0} required className="w-44" />
            <Input label="並び順" name="sortOrder" type="number" min={0} defaultValue={(Math.max(0, ...companies.map((x) => x.sortOrder)) + 10)} required className="w-20" />
          </ActionForm>
        </section>
      )}

      <BrandsSection companies={companies} brands={brands} readOnly={readOnly} canDelete={canDelete} />
    </div>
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
                <Select form={f} name="companyId" defaultValue={b.companyId} options={companyOptions(b.companyId)} disabled={readOnly} className="w-56" aria-label="会社" />
              </Td>
              <Td><Input form={f} name="name" defaultValue={b.name} disabled={readOnly} className="w-56" aria-label="ブランド・プロジェクト" /></Td>
              <Td num><Input form={f} name="sortOrder" type="number" min={0} defaultValue={b.sortOrder} disabled={readOnly} className="w-20 text-right" aria-label="並び順" /></Td>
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
          <ActionForm action={saveBrand} submitLabel="追加" className="flex-wrap items-end">
            <Select label="会社" name="companyId" options={activeCompanies.map((c) => ({ value: c.id, label: c.name }))} placeholder="選んでください" required className="w-56" />
            <Input label="ブランド・プロジェクト" name="name" required className="w-56" />
            <Input label="並び順" name="sortOrder" type="number" min={0} defaultValue={10} required className="w-20" />
          </ActionForm>
        </section>
      )}
    </section>
  );
}
