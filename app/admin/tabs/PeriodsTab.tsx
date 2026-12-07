import { ActionForm, Badge, Input, Table, Td, Th } from "@/components/ui";
import type { schema } from "@/db/client";
import { savePeriod } from "../actions";
import { SortTh } from "../_components/SortTh";
import type { SortSpec } from "@/lib/table-sort";

type Period = typeof schema.periods.$inferSelect;

/** 期。「今の期」は 1 つだけ。新しい期は今の期の単価・比率を引き継いで作る。 */
export function PeriodsTab({ periods, sort, readOnly }: { periods: Period[]; sort: SortSpec; readOnly: boolean }) {
  const sp = { table: "periods", sort, readOnly } as const;
  return (
    <div className="flex flex-col gap-8">
      <Table
        dense
        head={
          <tr>
            <SortTh {...sp} column="code">コード</SortTh>
            <SortTh {...sp} column="label">表示名</SortTh>
            <SortTh {...sp} column="startDate">開始日</SortTh>
            <SortTh {...sp} column="endDate">終了日</SortTh>
            <SortTh {...sp} column="isCurrent">今の期</SortTh>
            <Th />
          </tr>
        }
      >
        {periods.map((p) => {
          const f = `period-${p.id}`;
          return (
            <tr key={p.id}>
              <Td><Input form={f} name="code" defaultValue={p.code} disabled={readOnly} className="w-28" /></Td>
              <Td><Input form={f} name="label" defaultValue={p.label} disabled={readOnly} className="w-36" /></Td>
              <Td><Input form={f} name="startDate" type="date" defaultValue={p.startDate} disabled={readOnly} /></Td>
              <Td><Input form={f} name="endDate" type="date" defaultValue={p.endDate} disabled={readOnly} /></Td>
              <Td>
                {readOnly ? (
                  p.isCurrent ? <Badge tone="info">今の期</Badge> : null
                ) : (
                  <label className="flex items-center gap-2 text-sm">
                    <input form={f} type="checkbox" name="isCurrent" defaultChecked={p.isCurrent} />
                    今の期
                  </label>
                )}
              </Td>
              <Td>
                {readOnly ? null : (
                  <ActionForm id={f} action={savePeriod}>
                    <input type="hidden" name="id" value={p.id} />
                  </ActionForm>
                )}
              </Td>
            </tr>
          );
        })}
      </Table>

      {readOnly ? null : (
        <section className="card">
          <h4 className="mb-4">期を追加</h4>
          <ActionForm action={savePeriod} submitLabel="追加" className="flex-wrap items-end">
            <Input label="コード" name="code" placeholder="2027H1" required className="w-28" />
            <Input label="表示名" name="label" placeholder="2027 上期" required className="w-36" />
            <Input label="開始日" name="startDate" type="date" required />
            <Input label="終了日" name="endDate" type="date" required />
          </ActionForm>
        </section>
      )}
    </div>
  );
}
