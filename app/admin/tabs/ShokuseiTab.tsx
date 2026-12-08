import { ActionForm, Input, Table, Td, Th, SortTh } from "@/components/ui";
import { saveShokusei, setAdminSort } from "../actions";
import { loadShokuseiSorted } from "../_lib/sorting";

/**
 * 職制と社内時間単価（単価は選んでいる期のもの）。
 * 給与の合計（予算を今の人件費から出すときに使う。design.md §4-8）は人数の少ない職制だと個人の給与が分かるので、管理者にだけ出す。
 */
export async function ShokuseiTab({ periodId, readOnly }: { periodId: number; readOnly: boolean }) {
  const { rows: list, sort } = await loadShokuseiSorted(periodId);
  const sp = { action: setAdminSort, table: "shokusei", sort, periodId, readOnly } as const;

  return (
    <div className="flex flex-col gap-8">
      <Table
        dense
        head={
          <tr>
            <SortTh {...sp} column="code">コード</SortTh>
            <SortTh {...sp} column="name">名前</SortTh>
            <SortTh {...sp} column="hourlyRate" num>社内時間単価（円）</SortTh>
            {readOnly ? null : <Th num>給与の合計（円・期）</Th>}
            <SortTh {...sp} column="sortOrder" num>並び順</SortTh>
            <SortTh {...sp} column="archived">アーカイブ</SortTh>
            <Th />
          </tr>
        }
      >
        {list.map((s) => {
          const f = `shokusei-${s.id}`;
          return (
            <tr key={s.id}>
              <Td><Input form={f} name="code" defaultValue={s.code} disabled={readOnly} className="w-24" /></Td>
              <Td><Input form={f} name="name" defaultValue={s.name} disabled={readOnly} className="w-40" /></Td>
              <Td num>
                <Input form={f} name="hourlyRate" type="number" min={0} step={1} defaultValue={s.hourlyRate ?? ""} placeholder="未登録" disabled={readOnly} className="w-32 text-right" />
              </Td>
              {readOnly ? null : (
                <Td num>
                  <Input form={f} name="baseSalary" type="number" min={0} step={1} defaultValue={s.baseSalary ?? ""} placeholder="未登録" className="w-36 text-right" aria-label={`${s.name}の給与の合計`} />
                </Td>
              )}
              <Td num><Input form={f} name="sortOrder" type="number" min={0} defaultValue={s.sortOrder} disabled={readOnly} className="w-20 text-right" /></Td>
              <Td>
                <input form={f} type="checkbox" name="archived" defaultChecked={s.archivedAt !== null} disabled={readOnly} aria-label="アーカイブ" />
              </Td>
              <Td>
                {readOnly ? null : (
                  <ActionForm id={f} action={saveShokusei}>
                    <input type="hidden" name="id" value={s.id} />
                    <input type="hidden" name="periodId" value={periodId} />
                  </ActionForm>
                )}
              </Td>
            </tr>
          );
        })}
      </Table>
      {readOnly ? null : (
        <p className="text-xs text-muted">
          給与の合計は、その期（6 か月）にこの職制で払う給与の合計です（法定福利費を含めない。兼務の人はおおよその時間の比で分けて入れる）。予算の出し方を「今の人件費から」にした期は、これに法定福利費を足して人件費の割合で割った額が予算になります。管理者にだけ表示しています。
        </p>
      )}

      {readOnly ? null : (
        <section className="card">
          <h4 className="mb-4">職制を追加</h4>
          <ActionForm action={saveShokusei} submitLabel="追加" className="flex-wrap items-end">
            <input type="hidden" name="periodId" value={periodId} />
            <Input label="コード" name="code" placeholder="pr" required className="w-24" />
            <Input label="名前" name="name" required className="w-40" />
            <Input label="社内時間単価（円）" name="hourlyRate" type="number" min={0} defaultValue={5000} required className="w-32" />
            <Input label="並び順" name="sortOrder" type="number" min={0} defaultValue={(Math.max(0, ...list.map((x) => x.sortOrder)) + 10)} required className="w-20" />
          </ActionForm>
        </section>
      )}
    </div>
  );
}
