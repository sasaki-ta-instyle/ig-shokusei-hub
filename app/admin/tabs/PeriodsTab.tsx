import { ActionForm, Badge, Input, Select, Table, Td, Th, SortTh } from "@/components/ui";
import { SHOW_GENERAL_RATIO, showGeneralRatio } from "@/lib/general-ratio";
import type { schema } from "@/db/client";
import { savePeriod, setAdminSort } from "../actions";
import type { SortSpec } from "@/lib/table-sort";

type Period = typeof schema.periods.$inferSelect;

const BASIS_OPTIONS = [
  { value: "ratio", label: "一般比率から" },
  { value: "labor", label: "今の人件費から（仮説）" },
] as const;

/**
 * 期。「今の期」は 1 つだけ。新しい期は今の期の単価・比率・会社 × 職制の比率・予算の出し方を引き継いで作る。
 * 予算の出し方（design.md §4-8 の仮説）：一般比率から = 売上予算 × 一般比率／今の人件費から = 会社の売上予算 × 会社 × 職制の比率（期初に
 * 今の人件費（メンバーの月収・手当・1 人あたりの費用・個人のツールから自動。法定福利費は給与・家賃補助・交通費に掛ける）÷ 人件費の割合 から決める）。
 */
export function PeriodsTab({ periods, sort, readOnly }: { periods: Period[]; sort: SortSpec; readOnly: boolean }) {
  const sp = { action: setAdminSort, table: "periods", sort, readOnly } as const;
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
            <Th>目標シートの入力期限</Th>
            <Th>予算の出し方</Th>
            <Th num>法定福利費（%）</Th>
            <Th num>人件費の割合（%）</Th>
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
                <Input form={f} name="goalDueDate" type="date" defaultValue={p.goalDueDate ?? ""} disabled={readOnly} aria-label="目標シートの入力期限" />
              </Td>
              <Td>
                <Select form={f} name="budgetBasis" options={showGeneralRatio(p.budgetBasis) ? BASIS_OPTIONS : BASIS_OPTIONS.filter((o) => o.value !== "ratio")} defaultValue={p.budgetBasis} disabled={readOnly} aria-label="予算の出し方" />
              </Td>
              <Td num>
                <Input form={f} name="welfarePct" type="number" min={0} max={100} step={0.01} defaultValue={Number(p.welfarePct)} disabled={readOnly} className="w-20 text-right" aria-label="法定福利費の率" />
              </Td>
              <Td num>
                <Input form={f} name="laborSharePct" type="number" min={0.01} max={100} step={0.01} defaultValue={Number(p.laborSharePct)} disabled={readOnly} className="w-20 text-right" aria-label="人件費の割合" />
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
      <p className="text-xs text-muted">
        目標シートの入力期限は任意です。入れた期だけ、まだ目標シートを書いていない人（目標シートを開ける人だけ）に毎朝の Slack で 7 日前・3 日前・当日に知らせ、過ぎたら本人と直属の上長に知らせます。空にすると知らせません。
      </p>
      <p className="text-xs text-muted">
        予算の出し方は仮説（数字は仮）。「今の人件費から」の期は、職制の予算 ＝ 会社の売上予算 × 会社 × 職制の比率（＋ 売上予算 0 の会社は固定額）。比率は期初に「会社 × 職制の比率」タブで、今の人件費（主な職制がその職制のメンバーの月収・家賃補助・交通費 ×（1 ＋ 法定福利費の率）＋ 確定拠出 ＋ 1 人あたりの費用 ＋ 個人のツール を月ごとに足した額。兼務・代理の人は主な職制で数え、グレード I・社員以外の人は数えない）÷ 人件費の割合 を、ログの時間の比で会社に分けてから決めます。比率が未確定の間は、この今の人件費からの額を仮に使います。{SHOW_GENERAL_RATIO ? "一般比率の予算は PL に並べて出し、差を見ます。" : null}
      </p>

      {readOnly ? null : (
        <section className="card">
          <h4 className="mb-4">期を追加</h4>
          <ActionForm action={savePeriod} submitLabel="追加" className="flex-wrap items-end">
            <Input label="コード" name="code" placeholder="2027H1" required className="w-28" />
            <Input label="表示名" name="label" placeholder="2027 上期" required className="w-36" />
            <Input label="開始日" name="startDate" type="date" required />
            <Input label="終了日" name="endDate" type="date" required />
            <Input label="目標シートの入力期限" name="goalDueDate" type="date" />
          </ActionForm>
        </section>
      )}
    </div>
  );
}
