import { asc, eq } from "drizzle-orm";
import { db, schema } from "@/db/client";
import { ActionForm, Select, Table, Td, Th } from "@/components/ui";
import { deleteAssignment, saveAssignment } from "../actions";

const MONTH_OPTIONS = [1, 2, 3, 4, 5, 6].map((m) => ({ value: m, label: `${m} か月目` }));

/** 担当表（職制がどの会社を、期の何か月目から何か月目まで担当するか）。 */
export async function AssignmentsTab({ periodId, readOnly }: { periodId: number; readOnly: boolean }) {
  const [rows, shokusei, companies] = await Promise.all([
    db.select().from(schema.assignments).where(eq(schema.assignments.periodId, periodId)).orderBy(asc(schema.assignments.id)),
    db.select().from(schema.shokusei).orderBy(asc(schema.shokusei.sortOrder)),
    db.select().from(schema.companies).orderBy(asc(schema.companies.sortOrder)),
  ]);
  const shokuseiOptions = shokusei.map((s) => ({ value: s.id, label: s.name }));
  const companyOptions = companies.map((c) => ({ value: c.id, label: c.name }));

  return (
    <div className="flex flex-col gap-8">
      {rows.length === 0 ? (
        <p className="text-muted">この期の担当はまだありません。</p>
      ) : (
        <Table
          dense
          head={
            <tr>
              <Th>職制</Th>
              <Th>会社</Th>
              <Th>開始</Th>
              <Th>終了</Th>
              <Th />
            </tr>
          }
        >
          {rows.map((a) => {
            const f = `assignment-${a.id}`;
            return (
              <tr key={a.id}>
                <Td><Select form={f} name="shokuseiId" defaultValue={a.shokuseiId} options={shokuseiOptions} disabled={readOnly} className="w-40" /></Td>
                <Td><Select form={f} name="companyId" defaultValue={a.companyId} options={companyOptions} disabled={readOnly} className="w-40" /></Td>
                <Td><Select form={f} name="startMonth" defaultValue={a.startMonth} options={MONTH_OPTIONS} disabled={readOnly} className="w-32" /></Td>
                <Td><Select form={f} name="endMonth" defaultValue={a.endMonth} options={MONTH_OPTIONS} disabled={readOnly} className="w-32" /></Td>
                <Td>
                  {readOnly ? null : (
                    <div className="flex items-center gap-2">
                      <ActionForm id={f} action={saveAssignment}>
                        <input type="hidden" name="id" value={a.id} />
                        <input type="hidden" name="periodId" value={periodId} />
                      </ActionForm>
                      <ActionForm action={deleteAssignment} submitLabel="外す" submitVariant="danger" confirmMessage="この担当を外しますか？">
                        <input type="hidden" name="id" value={a.id} />
                      </ActionForm>
                    </div>
                  )}
                </Td>
              </tr>
            );
          })}
        </Table>
      )}

      {readOnly ? null : (
        <section className="card">
          <h4 className="mb-4">担当を追加</h4>
          <ActionForm action={saveAssignment} submitLabel="追加" className="flex-wrap items-end">
            <input type="hidden" name="periodId" value={periodId} />
            <Select label="職制" name="shokuseiId" options={shokuseiOptions} required className="w-40" />
            <Select label="会社" name="companyId" options={companyOptions} required className="w-40" />
            <Select label="開始" name="startMonth" options={MONTH_OPTIONS} defaultValue={1} className="w-32" />
            <Select label="終了" name="endMonth" options={MONTH_OPTIONS} defaultValue={6} className="w-32" />
          </ActionForm>
        </section>
      )}
    </div>
  );
}
