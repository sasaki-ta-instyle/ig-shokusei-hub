import { asc } from "drizzle-orm";
import { db, schema } from "@/db/client";
import { ActionForm, Input, Table, Td, Th } from "@/components/ui";
import { deleteWorkRule, saveWorkRule } from "../actions";

/**
 * 勤務ルール。時給（月収 ÷（月の所定時間 ＋ 固定残業 × 割増））と残業の割増に使う。
 * 適用開始日から次のルールの前日まで効く。月の所定時間 = その年度の営業日（土日・祝日・夏期休暇・年末年始を除く）× 1 日の時間 ÷ 12。
 * 管理者だけが見て編集する（master.edit）。
 */
export async function WorkRulesTab() {
  const rules = await db.select().from(schema.workRules).orderBy(asc(schema.workRules.effectiveOn));
  return (
    <div className="flex flex-col gap-8">
      <Table
        dense
        head={
          <tr>
            <Th>適用開始日</Th>
            <Th>始業</Th>
            <Th>終業</Th>
            <Th num>休憩（分）</Th>
            <Th num>固定残業（時間/月）</Th>
            <Th num>残業の割増</Th>
            <Th num>夏期休暇（日/年）</Th>
            <Th>年末年始休暇</Th>
            <Th />
          </tr>
        }
      >
        {rules.map((r) => {
          const f = `work-rule-${r.id}`;
          return (
            <tr key={r.id}>
              <Td><Input form={f} name="effectiveOn" type="date" defaultValue={r.effectiveOn} required aria-label="適用開始日" /></Td>
              <Td><Input form={f} name="startTime" type="time" defaultValue={r.startTime} required className="w-28" aria-label="始業" /></Td>
              <Td><Input form={f} name="endTime" type="time" defaultValue={r.endTime} required className="w-28" aria-label="終業" /></Td>
              <Td num><Input form={f} name="breakMinutes" type="number" min={0} max={600} step={1} defaultValue={r.breakMinutes} required className="w-20 text-right" aria-label="休憩（分）" /></Td>
              <Td num><Input form={f} name="fixedOvertimeHours" type="number" min={0} max={100} step={0.5} defaultValue={Number(r.fixedOvertimeHours)} required className="w-20 text-right" aria-label="固定残業" /></Td>
              <Td num><Input form={f} name="overtimePremium" type="number" min={1} max={9.99} step={0.01} defaultValue={Number(r.overtimePremium)} required className="w-20 text-right" aria-label="残業の割増" /></Td>
              <Td num><Input form={f} name="summerLeaveDays" type="number" min={0} max={30} step={1} defaultValue={r.summerLeaveDays} required className="w-20 text-right" aria-label="夏期休暇" /></Td>
              <Td>
                <span className="flex items-center gap-1">
                  <Input form={f} name="yearEndFrom" defaultValue={r.yearEndFrom} required pattern="\d{2}-\d{2}" className="w-20" aria-label="年末年始休暇の始まり" />
                  <span className="text-muted">〜</span>
                  <Input form={f} name="yearEndTo" defaultValue={r.yearEndTo} required pattern="\d{2}-\d{2}" className="w-20" aria-label="年末年始休暇の終わり" />
                </span>
              </Td>
              <Td>
                <div className="flex items-center gap-2">
                  <ActionForm id={f} action={saveWorkRule}>
                    <input type="hidden" name="id" value={r.id} />
                  </ActionForm>
                  <ActionForm action={deleteWorkRule} submitLabel="削除" submitVariant="danger" confirmMessage={`${r.effectiveOn} からの勤務ルールを削除します。よろしいですか？`}>
                    <input type="hidden" name="id" value={r.id} />
                  </ActionForm>
                </div>
              </Td>
            </tr>
          );
        })}
      </Table>
      <ul className="flex flex-col gap-1 text-xs text-muted">
        <li>時給 = 月収 ÷（月の所定時間 ＋ 固定残業 × 割増）。月収には固定残業代が入っている前提です。</li>
        <li>月の所定時間 = その年度（4 月〜翌 3 月）の営業日 ×（終業 − 始業 − 休憩）÷ 12。営業日は土日・祝日・年末年始休暇を除き、夏期休暇の日数を引きます。</li>
        <li>ログの「うち残業」は時給 × 割増で数えます。人件費には期の法定福利費の率を足します。</li>
        <li>手当（確定拠出・家賃補助・交通費）・1 人あたりの費用・個人のツールは、月額 ÷（月の所定時間 ＋ 固定残業）を時間あたりの額にして、割増なしで足します（法定福利費は家賃補助・交通費にだけ掛けます）。</li>
        <li>ルールは適用開始日から、次のルールの前日まで効きます。同じ適用開始日は 1 つだけです。</li>
      </ul>

      <section className="card">
        <h4 className="mb-4">勤務ルールを追加</h4>
        <ActionForm action={saveWorkRule} submitLabel="追加" className="flex-wrap items-end">
          <Input label="適用開始日" name="effectiveOn" type="date" required />
          <Input label="始業" name="startTime" type="time" defaultValue="10:00" required className="w-28" />
          <Input label="終業" name="endTime" type="time" defaultValue="18:00" required className="w-28" />
          <Input label="休憩（分）" name="breakMinutes" type="number" min={0} max={600} step={1} defaultValue={60} required className="w-24 text-right" />
          <Input label="固定残業（時間/月）" name="fixedOvertimeHours" type="number" min={0} max={100} step={0.5} defaultValue={11} required className="w-24 text-right" />
          <Input label="残業の割増" name="overtimePremium" type="number" min={1} max={9.99} step={0.01} defaultValue={1.25} required className="w-24 text-right" />
          <Input label="夏期休暇（日/年）" name="summerLeaveDays" type="number" min={0} max={30} step={1} defaultValue={3} required className="w-24 text-right" />
          <Input label="年末年始の始まり" name="yearEndFrom" defaultValue="12-29" required pattern="\d{2}-\d{2}" className="w-24" />
          <Input label="年末年始の終わり" name="yearEndTo" defaultValue="01-03" required pattern="\d{2}-\d{2}" className="w-24" />
        </ActionForm>
      </section>
    </div>
  );
}
