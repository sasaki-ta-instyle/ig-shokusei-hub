import { ActionForm, Input, Select, Table, Td, Th } from "@/components/ui";
import { SortTh } from "../_components/SortTh";
import { loadCompaniesSorted } from "../_lib/sorting";
import { BUSINESS_TYPE_OPTIONS } from "@/lib/master-labels";
import { saveCompany } from "../actions";

/** 会社と売上予算（予算は選んでいる期のもの、円）。 */
export async function CompaniesTab({ periodId, readOnly }: { periodId: number; readOnly: boolean }) {
  const { rows: companies, sort } = await loadCompaniesSorted(periodId);
  const sp = { table: "companies", sort, periodId, readOnly } as const;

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
                {readOnly ? null : (
                  <ActionForm id={f} action={saveCompany}>
                    <input type="hidden" name="id" value={c.id} />
                    <input type="hidden" name="periodId" value={periodId} />
                  </ActionForm>
                )}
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
    </div>
  );
}
