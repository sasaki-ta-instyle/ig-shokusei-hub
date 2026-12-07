import { asc, eq } from "drizzle-orm";
import { db, schema } from "@/db/client";
import { ActionForm, Table, Td, Th } from "@/components/ui";
import { BUSINESS_TYPE_LABEL, BUSINESS_TYPES } from "@/lib/master-labels";
import { saveRatios } from "../actions";

const FORM_ID = "ratios-form";

/**
 * 業態比率（職制 × 業態、%）。媒体費は比率の内数で、職制の利益に入れない預かり分。
 * 表全体を 1 回で保存する。
 */
export async function RatiosTab({ periodId, readOnly }: { periodId: number; readOnly: boolean }) {
  const [shokusei, ratios] = await Promise.all([
    db.select().from(schema.shokusei).orderBy(asc(schema.shokusei.sortOrder), asc(schema.shokusei.id)),
    db.select().from(schema.ratios).where(eq(schema.ratios.periodId, periodId)),
  ]);
  const cell = (type: string, sid: number) => ratios.find((r) => r.businessType === type && r.shokuseiId === sid);

  return (
    <div className="flex flex-col gap-4">
      <p className="text-muted">
        上段＝売上予算に対する比率、下段＝そのうちの媒体費（預かり分）。単位は %、小数点以下 2 桁まで。
      </p>
      <Table
        dense
        head={
          <tr>
            <Th>職制</Th>
            {BUSINESS_TYPES.map((t) => (
              <Th key={t} num>{BUSINESS_TYPE_LABEL[t]}</Th>
            ))}
          </tr>
        }
      >
        {shokusei.map((s) => (
          <tr key={s.id}>
            <Td className="whitespace-nowrap">{s.name}</Td>
            {BUSINESS_TYPES.map((t) => {
              const r = cell(t, s.id);
              return (
                <Td key={t} num>
                  <div className="flex flex-col items-end gap-1">
                    <input
                      form={FORM_ID}
                      name={`r_${t}_${s.id}`}
                      aria-label={`${s.name} ${BUSINESS_TYPE_LABEL[t]} 比率`}
                      className="input w-20 text-right"
                      type="number"
                      min={0}
                      max={100}
                      step={0.01}
                      defaultValue={r ? Number(r.ratioPct) : 0}
                      disabled={readOnly}
                    />
                    <input
                      form={FORM_ID}
                      name={`m_${t}_${s.id}`}
                      aria-label={`${s.name} ${BUSINESS_TYPE_LABEL[t]} 媒体費`}
                      className="input w-20 text-right text-xs"
                      type="number"
                      min={0}
                      max={100}
                      step={0.01}
                      defaultValue={r ? Number(r.mediaPct) : 0}
                      disabled={readOnly}
                    />
                  </div>
                </Td>
              );
            })}
          </tr>
        ))}
      </Table>
      {readOnly ? null : (
        <ActionForm id={FORM_ID} action={saveRatios} submitLabel="比率を保存">
          <input type="hidden" name="periodId" value={periodId} />
        </ActionForm>
      )}
    </div>
  );
}
