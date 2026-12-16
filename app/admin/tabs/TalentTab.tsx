/**
 * 管理 → タレント：指標の定義（足す・表示名・見られる範囲・前期と比べるか・並び順・アーカイブ）と CSV 取り込み。
 * 「前期と比べる」は人のページで今期と前期を並べる（遅刻・残業など）。外すと今期だけを出し、過去の値は畳む。
 * 管理者として見ているときだけ出す（lib/talent/access の canEditTalent。AUTH_MODE=open では出さない）。
 * キー・単位・区切りは作ったあと変えない（入っている値と CSV の意味が変わるため）。
 */
import { ActionForm, Input, Select, Table, Td, Th } from "@/components/ui";
import { talentGranularityEnum, talentUnitEnum, talentVisibilityEnum } from "@/db/schema";
import { GRANULARITY_LABEL, UNIT_LABEL, VISIBILITY_LABEL } from "@/lib/talent/metrics";
import { countMetricValues, loadMetricDefinitions } from "@/lib/talent/queries";
import { saveTalentMetric } from "../talent-actions";
import { deleteArchivedTalentMetric } from "../delete-actions";
import { DeleteArchivedForm } from "./DeleteArchivedForm";
import { TalentCsvImport } from "./TalentCsvImport";

const VISIBILITY_OPTIONS = talentVisibilityEnum.enumValues.map((v) => ({ value: v, label: VISIBILITY_LABEL[v] }));

export async function TalentTab({ canDelete }: { canDelete: boolean }) {
  const [metrics, counts] = await Promise.all([loadMetricDefinitions({ includeArchived: true }), countMetricValues()]);
  return (
    <div className="flex flex-col gap-12">
      <section>
        <h3 className="mb-3">指標</h3>
        <Table
          dense
          head={
            <tr>
              <Th>キー</Th>
              <Th>表示名</Th>
              <Th>単位</Th>
              <Th>区切り</Th>
              <Th>見られる範囲</Th>
              <Th>前期と比べる</Th>
              <Th num>並び順</Th>
              <Th num>値の数</Th>
              <Th>アーカイブ</Th>
              <Th />
            </tr>
          }
        >
          {metrics.map((m) => {
            const f = `talent-metric-${m.id}`;
            return (
              <tr key={m.id}>
                <Td className="font-mono text-xs">{m.key}</Td>
                <Td><Input form={f} name="label" defaultValue={m.label} className="w-64" /></Td>
                <Td className="whitespace-nowrap">{UNIT_LABEL[m.unit]}</Td>
                <Td className="whitespace-nowrap">{GRANULARITY_LABEL[m.granularity]}</Td>
                <Td><Select form={f} name="visibility" defaultValue={m.visibility} options={VISIBILITY_OPTIONS} /></Td>
                <Td><input form={f} type="checkbox" name="comparePrevious" defaultChecked={m.comparePrevious} aria-label="前期と比べる" /></Td>
                <Td num><Input form={f} name="sortOrder" type="number" min={0} defaultValue={m.sortOrder} className="w-20 text-right" /></Td>
                <Td num>{counts.get(m.id) ?? 0}</Td>
                <Td><input form={f} type="checkbox" name="archived" defaultChecked={m.archivedAt !== null} aria-label="アーカイブ" /></Td>
                <Td>
                  <div className="flex items-center gap-2">
                    <ActionForm id={f} action={saveTalentMetric}>
                      <input type="hidden" name="id" value={m.id} />
                    </ActionForm>
                    {canDelete && m.archivedAt !== null ? (
                      <DeleteArchivedForm
                        action={deleteArchivedTalentMetric}
                        id={m.id}
                        name={m.label}
                        note={`この指標の値（${counts.get(m.id) ?? 0} 件）も一緒に消えます`}
                      />
                    ) : null}
                  </div>
                </Td>
              </tr>
            );
          })}
        </Table>

        <div className="card mt-6">
          <h4 className="mb-4">指標を追加</h4>
          <ActionForm action={saveTalentMetric} submitLabel="追加" className="flex-wrap items-end">
            <Input label="キー（英小文字・数字・_）" name="key" placeholder="late_count" required className="w-48" />
            <Input label="表示名" name="label" required className="w-56" />
            <Select label="単位" name="unit" options={talentUnitEnum.enumValues.map((u) => ({ value: u, label: UNIT_LABEL[u] }))} />
            <Select label="区切り" name="granularity" options={talentGranularityEnum.enumValues.map((g) => ({ value: g, label: GRANULARITY_LABEL[g] }))} />
            <Select label="見られる範囲" name="visibility" defaultValue="line" options={VISIBILITY_OPTIONS} />
            <label className="flex items-center gap-2 pb-2 text-sm">
              <input type="checkbox" name="comparePrevious" />
              前期と比べる
            </label>
            <Input label="並び順" name="sortOrder" type="number" min={0} defaultValue={Math.max(0, ...metrics.map((m) => m.sortOrder)) + 10} required className="w-20" />
          </ActionForm>
        </div>
      </section>

      <section>
        <h3 className="mb-3">CSV 取り込み</h3>
        <TalentCsvImport metricKeys={metrics.filter((m) => m.archivedAt === null).map((m) => ({ key: m.key, label: m.label, granularity: m.granularity }))} />
      </section>
    </div>
  );
}
