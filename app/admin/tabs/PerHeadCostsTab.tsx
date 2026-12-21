import { asc } from "drizzle-orm";
import { db, schema } from "@/db/client";
import { ActionForm, Input, Table, Td, Th } from "@/components/ui";
import { formatYen } from "@/lib/format";
import { perHeadTotalOn } from "@/lib/pl";
import { todayIso } from "@/lib/dates";
import { deletePerHeadCost, savePerHeadCost } from "../actions";

/**
 * 1 人あたりの費用（全員に掛かるツールなどの月額）。名前ごとに、適用開始日から次の行の前日まで効く。やめるときは 0 の行を足す。
 * 人件費に入り、ログの時間に応じて職制に付く（lib/pl/wage.ts の上乗せ・payroll.ts）。法定福利費は掛けない。
 * 単価そのものは給与ではないので職制長も見られる（master.view）。編集は管理者だけ（master.edit）。
 */
export async function PerHeadCostsTab({ readOnly }: { readOnly: boolean }) {
  const rows = await db.select().from(schema.perHeadCosts).orderBy(asc(schema.perHeadCosts.name), asc(schema.perHeadCosts.effectiveOn));
  const today = todayIso();
  const total = perHeadTotalOn(
    rows.map((r) => ({ name: r.name, effectiveOn: r.effectiveOn, monthlyAmount: r.monthlyAmount })),
    today,
  );
  return (
    <div className="flex flex-col gap-8">
      <p className="text-sm text-muted">全員に掛かるツールなどの月額。人件費に入り、ログの時間に応じて職制に付く。法定福利費は掛けない。</p>
      {rows.length === 0 ? (
        <p className="text-sm text-muted">まだありません。</p>
      ) : (
        <Table
          dense
          head={
            <tr>
              <Th>名前</Th>
              <Th>適用開始日</Th>
              <Th num>月額（円/人）</Th>
              {readOnly ? null : <Th />}
            </tr>
          }
        >
          {rows.map((r) => {
            const f = `per-head-${r.id}`;
            return (
              <tr key={r.id}>
                <Td>
                  <Input form={f} name="name" defaultValue={r.name} required maxLength={40} disabled={readOnly} className="w-48" aria-label="名前" />
                </Td>
                <Td>
                  <Input form={f} name="effectiveOn" type="date" defaultValue={r.effectiveOn} required disabled={readOnly} aria-label="適用開始日" />
                </Td>
                <Td num>
                  <Input form={f} name="monthlyAmount" type="number" min={0} step={1} defaultValue={r.monthlyAmount} required disabled={readOnly} className="w-32 text-right" aria-label="月額" />
                </Td>
                {readOnly ? null : (
                  <Td>
                    <div className="flex items-center gap-2">
                      <ActionForm id={f} action={savePerHeadCost}>
                        <input type="hidden" name="id" value={r.id} />
                      </ActionForm>
                      <ActionForm action={deletePerHeadCost} submitLabel="削除" submitVariant="danger" confirmMessage={`${r.name}（${r.effectiveOn} から）を削除します。よろしいですか？`}>
                        <input type="hidden" name="id" value={r.id} />
                      </ActionForm>
                    </div>
                  </Td>
                )}
              </tr>
            );
          })}
        </Table>
      )}
      <ul className="flex flex-col gap-1 text-xs text-muted">
        <li>今日効いている合計：1 人あたり月 {formatYen(total)}</li>
        <li>名前ごとに、適用開始日から次の行の前日まで効きます。額を変えるときは新しい適用開始日の行を足し、やめるときは 0 円の行を足します。</li>
        <li>ログ 1 時間あたり 月額 ÷（月の所定時間 ＋ 固定残業）を人件費に足します（割増・法定福利費は掛けません）。社長（グレード I）と社員以外（アルバイト・派遣・業務委託）の人には足しません。</li>
      </ul>

      {readOnly ? null : (
        <section className="card">
          <h4 className="mb-4">1 人あたりの費用を追加</h4>
          <ActionForm action={savePerHeadCost} submitLabel="追加" className="flex-wrap items-end">
            <Input label="名前" name="name" required maxLength={40} placeholder="Google Workspace" className="w-48" />
            <Input label="適用開始日" name="effectiveOn" type="date" defaultValue={today} required />
            <Input label="月額（円/人）" name="monthlyAmount" type="number" min={0} step={1} required className="w-32 text-right" />
          </ActionForm>
        </section>
      )}
    </div>
  );
}
