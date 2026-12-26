import { ActionForm, Input, Table, Td, Th, SortTh } from "@/components/ui";
import { saveShokusei, setAdminSort } from "../actions";
import { formatYen } from "@/lib/format";
import { getPeriod, loadPayrollByMonth } from "@/lib/pl/queries";
import { payrollTotals } from "@/lib/pl";
import { loadShokuseiSorted } from "../_lib/sorting";
import { deleteArchivedShokusei } from "../delete-actions";
import { DeleteArchivedForm } from "./DeleteArchivedForm";
import { ORG_COLOR_KEYS, ORG_COLOR_LABEL, SHOKUSEI_COLOR_DEFAULT, orgColorClass, shokuseiColorKey } from "@/lib/org/colors";

const COLOR_OPTIONS = [{ value: SHOKUSEI_COLOR_DEFAULT, label: "色なし" }, ...ORG_COLOR_KEYS.map((k) => ({ value: k, label: ORG_COLOR_LABEL[k] }))];

/**
 * 職制と社内外注の単価（選んでいる期のもの）。単価は他の職制に頼むときの合意金額の初期値（見込み時間 × 単価）にだけ使う。
 * 人件費は単価ではなく、メンバーの実際の給与から出した時給で数える（勤務ルールのタブ）。
 * 給与の合計と手当・1 人あたりの費用の合計（予算を今の人件費から出すときに使う。design.md §4-8）は、主な職制がその職制のメンバーの報酬・手当から自動で出す（lib/pl/payroll.ts）。
 * 人数の少ない職制だと個人の給与が分かるので、管理者にだけ出す。
 * Notion は、その職制の公開プロジェクトとタスクを毎朝 Notion の DB（職制ごと）に写すか（lib/notion。Claude・Duet が現状を読むため）。
 * 色は職制の色（組織図の部門の色。lib/org/colors.ts）。サイドバー・職制 DB の見出し・ガントの職制のまとまりに小さく出る。
 * canDelete（archive.delete）の人には、アーカイブした行に「削除」を出す（単価・業態比率・会社 × 職制の比率も一緒に消える）。
 */
export async function ShokuseiTab({ periodId, readOnly, canDelete }: { periodId: number; readOnly: boolean; canDelete: boolean }) {
  const { rows: list, sort } = await loadShokuseiSorted(periodId);
  const period = readOnly ? null : await getPeriod(periodId);
  const payrolls = period ? await Promise.all(list.map((s) => loadPayrollByMonth(s.id, period))) : [];
  const sp = { action: setAdminSort, table: "shokusei", sort, periodId, readOnly } as const;

  return (
    <div className="flex flex-col gap-8">
      <Table
        dense
        head={
          <tr>
            <SortTh {...sp} column="code">コード</SortTh>
            <SortTh {...sp} column="name">名前</SortTh>
            <Th>色</Th>
            <SortTh {...sp} column="hourlyRate" num>社内外注の単価（円/時）</SortTh>
            {readOnly ? null : <Th num>給与の合計（期・自動）</Th>}
            {readOnly ? null : <Th num>手当・ツール（期・自動）</Th>}
            <SortTh {...sp} column="sortOrder" num>並び順</SortTh>
            <Th>Notion に写す</Th>
            <SortTh {...sp} column="archived">アーカイブ</SortTh>
            <Th />
          </tr>
        }
      >
        {list.map((s, i) => {
          const f = `shokusei-${s.id}`;
          const totals = payrolls[i] ? payrollTotals(payrolls[i]) : null;
          return (
            <tr key={s.id}>
              <Td><Input form={f} name="code" defaultValue={s.code} disabled={readOnly} className="min-w-24" /></Td>
              <Td><Input form={f} name="name" defaultValue={s.name} disabled={readOnly} className="min-w-36" /></Td>
              <Td>
                <span className="flex items-center gap-2">
                  <span className={`org-dot ${orgColorClass(shokuseiColorKey(s.color))}`} aria-hidden style={shokuseiColorKey(s.color) ? undefined : { visibility: "hidden" }} />
                  <select form={f} name="color" defaultValue={shokuseiColorKey(s.color) ?? SHOKUSEI_COLOR_DEFAULT} disabled={readOnly} className="select min-w-44 shrink-0" aria-label={`${s.name} の色`}>
                    {COLOR_OPTIONS.map((o) => (
                      <option key={o.value} value={o.value}>{o.label}</option>
                    ))}
                  </select>
                </span>
              </Td>
              <Td num>
                <Input form={f} name="hourlyRate" type="number" min={0} step={1} defaultValue={s.hourlyRate ?? ""} placeholder="未登録" disabled={readOnly} className="min-w-28 text-right" />
              </Td>
              {readOnly ? null : (
                <Td num className={totals ? undefined : "text-muted"}>{totals ? formatYen(totals.salary) : "未登録"}</Td>
              )}
              {readOnly ? null : (
                <Td num className={totals ? undefined : "text-muted"}>{totals ? formatYen(totals.allowance + totals.unwelfared) : "—"}</Td>
              )}
              <Td num><Input form={f} name="sortOrder" type="number" min={0} defaultValue={s.sortOrder} disabled={readOnly} className="min-w-20 text-right" /></Td>
              <Td>
                <input form={f} type="hidden" name="notionField" value="1" />
                <input form={f} type="checkbox" name="notionSync" defaultChecked={s.notionSync} disabled={readOnly} aria-label={`${s.name} を Notion に写す`} />
              </Td>
              <Td>
                <input form={f} type="checkbox" name="archived" defaultChecked={s.archivedAt !== null} disabled={readOnly} aria-label="アーカイブ" />
              </Td>
              <Td>
                <div className="flex items-center gap-2">
                  {readOnly ? null : (
                    <ActionForm id={f} action={saveShokusei}>
                      <input type="hidden" name="id" value={s.id} />
                      <input type="hidden" name="periodId" value={periodId} />
                    </ActionForm>
                  )}
                  {canDelete && s.archivedAt !== null ? (
                    <DeleteArchivedForm action={deleteArchivedShokusei} id={s.id} name={s.name} note="社内外注の単価・業態比率・会社 × 職制の比率も一緒に消えます" />
                  ) : null}
                </div>
              </Td>
            </tr>
          );
        })}
      </Table>
      {readOnly ? null : (
        <p className="text-xs text-muted">
          給与の合計は、主な職制がこの職制のメンバーの月収（報酬の履歴）を期の 6 か月分、月ごとに足した額です（法定福利費を含めない）。手当・ツールは、同じメンバーの確定拠出・家賃補助・交通費と個人のツール、管理 → 1 人あたりの費用 の月額を月ごとに足した額です（職制インフラは社外支出なので入りません）。兼務・代理の人は主な職制の方で数え、グレード I（社長）と雇用区分が社員以外（アルバイト・派遣・業務委託）の人は人件費ではなく社員以外の人件費（社外支出に種類「派遣・業務委託・アルバイト・社長」で入れる）で持つので数えません。報酬は人のページか CSV で、手当・個人のツールは人のページの「個人インフラ」で入れます。PL ではこれに法定福利費（給与・家賃補助・交通費に掛ける）を足した人件費を、予算が下回らない最低限の額として出し、予算の出し方を「今の人件費から」にした期は人件費の割合で割った額を予算にします。管理者にだけ表示しています。
        </p>
      )}

      <p className="text-xs text-muted">
        Notion に写す：チェックした職制の公開プロジェクトとタスクを、毎朝 8:00 に Notion の「職制名｜プロジェクト」「職制名｜タスク」に写します。Claude・Duet がプロジェクトの現状を読むためのもので、Notion 側は見るだけです（直しても次の朝に戻ります）。非公開のプロジェクト・円・工数・ログは写しません。チェックを外すと、その職制の Notion のページはゴミ箱に入ります。
      </p>

      {readOnly ? null : (
        <section className="card">
          <h4 className="mb-4">職制を追加</h4>
          <ActionForm action={saveShokusei} submitLabel="追加" className="flex-wrap">
            <input type="hidden" name="periodId" value={periodId} />
            <Input label="コード" name="code" placeholder="pr" required />
            <Input label="名前" name="name" required />
            <Input label="社内外注の単価（円/時）" name="hourlyRate" type="number" min={0} defaultValue={5000} required />
            <Input label="並び順" name="sortOrder" type="number" min={0} defaultValue={(Math.max(0, ...list.map((x) => x.sortOrder)) + 10)} required />
          </ActionForm>
        </section>
      )}
    </div>
  );
}
