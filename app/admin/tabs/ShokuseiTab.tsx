import { asc, eq } from "drizzle-orm";
import { db, schema } from "@/db/client";
import { ActionForm, Input, Table, Td, Th } from "@/components/ui";
import { saveShokusei } from "../actions";

/** 職制と社内時間単価（単価は選んでいる期のもの）。 */
export async function ShokuseiTab({ periodId, readOnly }: { periodId: number; readOnly: boolean }) {
  const [list, rates] = await Promise.all([
    db.select().from(schema.shokusei).orderBy(asc(schema.shokusei.sortOrder), asc(schema.shokusei.id)),
    db.select().from(schema.shokuseiRates).where(eq(schema.shokuseiRates.periodId, periodId)),
  ]);
  const rateOf = (id: number) => rates.find((r) => r.shokuseiId === id)?.hourlyRate;

  return (
    <div className="flex flex-col gap-8">
      <Table
        dense
        head={
          <tr>
            <Th>コード</Th>
            <Th>名前</Th>
            <Th num>社内時間単価（円）</Th>
            <Th num>並び順</Th>
            <Th>アーカイブ</Th>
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
                <Input form={f} name="hourlyRate" type="number" min={0} step={1} defaultValue={rateOf(s.id) ?? ""} placeholder="未登録" disabled={readOnly} className="w-32 text-right" />
              </Td>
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
        <section className="card">
          <h4 className="mb-4">職制を追加</h4>
          <ActionForm action={saveShokusei} submitLabel="追加" className="flex-wrap items-end">
            <input type="hidden" name="periodId" value={periodId} />
            <Input label="コード" name="code" placeholder="pr" required className="w-24" />
            <Input label="名前" name="name" required className="w-40" />
            <Input label="社内時間単価（円）" name="hourlyRate" type="number" min={0} defaultValue={5000} required className="w-32" />
            <Input label="並び順" name="sortOrder" type="number" min={0} defaultValue={(list.length + 1) * 10} required className="w-20" />
          </ActionForm>
        </section>
      )}
    </div>
  );
}
