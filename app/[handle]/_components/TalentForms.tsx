"use client";
/**
 * 人のページの入力フォーム（クライアント）。渡ってくるのはサーバが見せてよいと判定したものだけ。
 * グレード表の目安の月収（lib/talent/grades の確定案、適用日で決まる）は、入力の初期値に使う。
 */
import { useState } from "react";
import { ActionForm, Input, Select, Table, Td, Textarea, Th } from "@/components/ui";
import { formatDate, formatYen } from "@/lib/format";
import { GRADES, gradeMonthlySalary, isPayUndisclosed } from "@/lib/talent/grades";
import { GRANULARITY_LABEL, PERIOD_EXAMPLE, UNIT_LABEL, formatMetricValue, periodLabel } from "@/lib/talent/metrics";
import { bonusPeriodKey } from "@/lib/talent/history";
import type { TalentGranularity, TalentUnit } from "@/db/schema";
import { DATE_INPUT_MAX } from "@/lib/dates";
import {
  addAllowance,
  addCompensation,
  addGradeChange,
  addLeadNote,
  addMemberTool,
  deleteAllowance,
  deleteMemberTool,
  deleteCompensation,
  deleteLeadNote,
  deleteMetricValue,
  saveMetricValue,
  updateCompensation,
  updateLeadNote,
} from "../actions";

/** グレードの選択肢。目安の月収は適用日のもの。 */
/** 目安の表記。月収のあとの [] 内は年収（月収の 12 倍）。グレード表の書き方に合わせる。 */
function guideLabel(monthly: number): string {
  return `${formatYen(monthly)} [${formatYen(monthly * 12)}]`;
}

function gradeOptions(onDate: string) {
  return GRADES.map((g) => {
    const ref = gradeMonthlySalary(g.key, onDate);
    return { value: g.key, label: ref !== null ? `${g.key}（目安 ${guideLabel(ref)}）` : g.key };
  });
}

/** 入力途中の日付でも落ちないように、YYYY-MM-DD のときだけ目安を引く。 */
function guideSalary(grade: string | null, onDate: string): number | null {
  return grade && /^\d{4}-\d{2}-\d{2}$/.test(onDate) ? gradeMonthlySalary(grade, onDate) : null;
}

export function GradeChangeForm({ memberId, today, currentGrade }: { memberId: number; today: string; currentGrade: string | null }) {
  const [grade, setGrade] = useState(currentGrade ?? "");
  const [effectiveOn, setEffectiveOn] = useState(today);
  const ref = guideSalary(grade, effectiveOn);
  const options = gradeOptions(/^\d{4}-\d{2}-\d{2}$/.test(effectiveOn) ? effectiveOn : today);
  return (
    <ActionForm action={addGradeChange} submitLabel="グレードを記録" className="flex-wrap items-end">
      <input type="hidden" name="memberId" value={memberId} />
      <Select id="grade-grade" label="グレード" name="grade" value={grade} onChange={(e) => setGrade(e.target.value)} options={options} placeholder="選んでください" required />
      <Input id="grade-effectiveOn" label="適用日" name="effectiveOn" type="date" value={effectiveOn} onChange={(e) => setEffectiveOn(e.target.value)} required />
      <Input id="grade-note" label="メモ（任意）" name="note" className="w-56" />
      <span className="pb-2 text-xs text-muted">{!grade ? "" : ref ? `目安の月収 ${guideLabel(ref)}（[] 内は年収）` : "目安の月収なし"}</span>
    </ActionForm>
  );
}

export function CompensationForm({ memberId, today, currentGrade }: { memberId: number; today: string; currentGrade: string | null }) {
  // グレード I は月収・年収を明かさずボーナスも出ない（表示は一律「-」）ので、報酬は記録しない
  if (isPayUndisclosed(currentGrade)) {
    return <p className="text-sm text-muted">グレード {currentGrade} は月収・年収を明かさない・ボーナスも出ないグレードなので、報酬は記録しません（表示は一律「-」）。</p>;
  }
  return <CompensationFields memberId={memberId} today={today} currentGrade={currentGrade} />;
}

function CompensationFields({ memberId, today, currentGrade }: { memberId: number; today: string; currentGrade: string | null }) {
  const [effectiveOn, setEffectiveOn] = useState(today);
  const ref = guideSalary(currentGrade, effectiveOn);
  const initial = guideSalary(currentGrade, today);
  const [monthly, setMonthly] = useState(initial !== null ? String(initial) : "");
  const [annual, setAnnual] = useState(initial !== null ? String(initial * 12) : "");
  const [monthlyTouched, setMonthlyTouched] = useState(false);
  const [annualTouched, setAnnualTouched] = useState(false);
  return (
    <ActionForm action={addCompensation} submitLabel="報酬を記録" className="flex-wrap items-end">
      <input type="hidden" name="memberId" value={memberId} />
      <Input
        id="comp-monthlySalary"
        label="月収（円）"
        name="monthlySalary"
        type="number"
        min={0}
        step={1}
        value={monthly}
        onChange={(e) => {
          setMonthly(e.target.value);
          setMonthlyTouched(true);
          if (!annualTouched && /^\d+$/.test(e.target.value)) setAnnual(String(Number(e.target.value) * 12));
        }}
        required
        className="w-36 text-right"
      />
      <Input
        id="comp-annualSalary"
        label="年収（円）"
        name="annualSalary"
        type="number"
        min={0}
        step={1}
        value={annual}
        onChange={(e) => {
          setAnnual(e.target.value);
          setAnnualTouched(true);
        }}
        required
        className="w-40 text-right"
      />
      <Input id="comp-lastBonus" label="前回ボーナス（円・任意）" name="lastBonus" type="number" min={0} step={1} placeholder="なしなら空" className="w-40 text-right" />
      <Input
        id="comp-effectiveOn"
        label="適用日"
        name="effectiveOn"
        type="date" max={DATE_INPUT_MAX}
        value={effectiveOn}
        onChange={(e) => {
          setEffectiveOn(e.target.value);
          // 月収を手で直していなければ、適用日の目安に入れ直す（2027.4 から表が変わるため）
          const next = guideSalary(currentGrade, e.target.value);
          if (!monthlyTouched && next !== null) {
            setMonthly(String(next));
            if (!annualTouched) setAnnual(String(next * 12));
          }
        }}
        required
      />
      <Input id="comp-note" label="メモ（任意）" name="note" className="w-48" />
      <span className="pb-2 text-xs text-muted">ボーナスは適用日の直前に終わった期のもの（12 月なら上期）として出します。{ref !== null ? `現グレード ${currentGrade} の適用日の目安は月収 ${guideLabel(ref)}（[] 内は年収。グレード表の確定案）` : "現グレードの目安がありません"}</span>
    </ActionForm>
  );
}

/**
 * 報酬の行の一覧（管理者の「入力・訂正する」の枠）。行ごとに「直す」（その下に入力行が開く）と「消す」。
 * その日にグレード I だった行（hidden）は金額を受け取らず「-」だけ出し、直すは出さない（消すだけ）。
 */
export type CompensationRow =
  | { id: number; effectiveOn: string; hidden: true }
  | { id: number; effectiveOn: string; hidden: false; monthlySalary: number; annualSalary: number; lastBonus: number | null; note: string | null };

export function CompensationHistory({ memberId, rows, editable }: { memberId: number; rows: CompensationRow[]; editable: boolean }) {
  return (
    <Table dense head={<tr><Th>適用日</Th><Th num>月収</Th><Th num>年収</Th><Th num>前回ボーナス</Th>{editable ? <Th /> : null}</tr>}>
      {rows.map((r) => (
        <CompensationHistoryRow key={r.id} memberId={memberId} row={r} editable={editable} />
      ))}
    </Table>
  );
}

function CompensationHistoryRow({ memberId, row, editable }: { memberId: number; row: CompensationRow; editable: boolean }) {
  const [editing, setEditing] = useState(false);
  const f = `comp-row-${row.id}`;
  return (
    <>
      <tr>
        <Td className="tabular-nums whitespace-nowrap">{formatDate(row.effectiveOn, { withYear: true })}</Td>
        <Td num>{row.hidden ? "-" : formatYen(row.monthlySalary)}</Td>
        <Td num>{row.hidden ? "-" : formatYen(row.annualSalary)}</Td>
        <Td num>{row.hidden || row.lastBonus === null ? "-" : `${formatYen(row.lastBonus)}（${periodLabel(bonusPeriodKey(row.effectiveOn))}）`}</Td>
        {editable ? (
          <Td>
            <div className="flex items-center justify-end gap-2">
              {row.hidden ? null : (
                <button type="button" className="btn btn-sm btn-ghost" aria-expanded={editing} onClick={() => setEditing((x) => !x)}>
                  {editing ? "閉じる" : "直す"}
                </button>
              )}
              <ActionForm action={deleteCompensation} submitLabel="消す" submitVariant="secondary" confirmMessage="この報酬の行を消します。よろしいですか？">
                <input type="hidden" name="memberId" value={memberId} />
                <input type="hidden" name="id" value={row.id} />
              </ActionForm>
            </div>
          </Td>
        ) : null}
      </tr>
      {editing && !row.hidden ? (
        <tr>
          <Td colSpan={5}>
            <ActionForm id={f} action={updateCompensation} submitLabel="この行を直す" className="flex-wrap items-end" onSuccess={() => setEditing(false)}>
              <input type="hidden" name="memberId" value={memberId} />
              <input type="hidden" name="id" value={row.id} />
              <Input id={`${f}-effectiveOn`} label="適用日" name="effectiveOn" type="date" defaultValue={row.effectiveOn} required />
              <Input id={`${f}-monthlySalary`} label="月収（円）" name="monthlySalary" type="number" min={0} step={1} defaultValue={row.monthlySalary} required className="w-32 text-right" />
              <Input id={`${f}-annualSalary`} label="年収（円）" name="annualSalary" type="number" min={0} step={1} defaultValue={row.annualSalary} required className="w-36 text-right" />
              <Input id={`${f}-lastBonus`} label="前回ボーナス（任意）" name="lastBonus" type="number" min={0} step={1} defaultValue={row.lastBonus ?? ""} placeholder="なしなら空" className="w-32 text-right" />
              <Input id={`${f}-note`} label="メモ（任意）" name="note" defaultValue={row.note ?? ""} className="w-40" />
            </ActionForm>
          </Td>
        </tr>
      ) : null}
    </>
  );
}

/** 手当（確定拠出・家賃補助・交通費の月額）を適用日ごとに足す。0 の手当は 0 のまま入れる（やめるときも 0 の行）。 */
export function AllowanceForm({ memberId, today }: { memberId: number; today: string }) {
  return (
    <ActionForm action={addAllowance} submitLabel="手当を記録" className="flex-wrap items-end">
      <input type="hidden" name="memberId" value={memberId} />
      <Input id="allowance-dcMonthly" label="確定拠出（会社負担・円/月）" name="dcMonthly" type="number" min={0} step={1} defaultValue={0} required className="w-36 text-right" />
      <Input id="allowance-housingMonthly" label="家賃補助（円/月）" name="housingMonthly" type="number" min={0} step={1} defaultValue={0} required className="w-36 text-right" />
      <Input id="allowance-commuteMonthly" label="交通費（円/月）" name="commuteMonthly" type="number" min={0} step={1} defaultValue={0} required className="w-36 text-right" />
      <Input id="allowance-effectiveOn" label="適用日" name="effectiveOn" type="date" defaultValue={today} required />
    </ActionForm>
  );
}

export type AllowanceRow = { id: number; effectiveOn: string; dcMonthly: number; housingMonthly: number; commuteMonthly: number };

/** 手当の履歴。editable なら行ごとに「消す」。 */
export function AllowanceHistory({ memberId, rows, editable }: { memberId: number; rows: AllowanceRow[]; editable: boolean }) {
  return (
    <Table dense head={<tr><Th>適用日</Th><Th num>確定拠出</Th><Th num>家賃補助</Th><Th num>交通費</Th>{editable ? <Th /> : null}</tr>}>
      {rows.map((r) => (
        <tr key={r.id}>
          <Td className="tabular-nums whitespace-nowrap">{formatDate(r.effectiveOn, { withYear: true })}</Td>
          <Td num>{formatYen(r.dcMonthly)}</Td>
          <Td num>{formatYen(r.housingMonthly)}</Td>
          <Td num>{formatYen(r.commuteMonthly)}</Td>
          {editable ? (
            <Td>
              <div className="flex justify-end">
                <ActionForm action={deleteAllowance} submitLabel="消す" submitVariant="secondary" confirmMessage="この手当の行を消します。よろしいですか？">
                  <input type="hidden" name="memberId" value={memberId} />
                  <input type="hidden" name="id" value={r.id} />
                </ActionForm>
              </div>
            </Td>
          ) : null}
        </tr>
      ))}
    </Table>
  );
}

/** 人ごとのツールを足す（名前・月額・適用日）。 */
export function MemberToolForm({ memberId, today }: { memberId: number; today: string }) {
  return (
    <ActionForm action={addMemberTool} submitLabel="ツールを記録" className="flex-wrap items-end">
      <input type="hidden" name="memberId" value={memberId} />
      <Input id="tool-name" label="名前" name="name" required maxLength={40} placeholder="ChatGPT" className="w-48" />
      <Input id="tool-monthlyAmount" label="月額（円）" name="monthlyAmount" type="number" min={0} step={1} required className="w-32 text-right" />
      <Input id="tool-effectiveOn" label="適用日" name="effectiveOn" type="date" defaultValue={today} required />
    </ActionForm>
  );
}

export type MemberToolRow = { id: number; name: string; effectiveOn: string; monthlyAmount: number };

/**
 * 人ごとのツールの履歴。editable なら、今効いている行に「やめる」（今日で 0 の行を足す）、各行に「消す」（間違えた行）。
 * current = 今効いている行の id（やめるボタンを出す行）。
 */
export function MemberToolHistory({
  memberId,
  rows,
  currentIds,
  editable,
  today,
}: {
  memberId: number;
  rows: MemberToolRow[];
  currentIds: number[];
  editable: boolean;
  today: string;
}) {
  return (
    <Table dense head={<tr><Th>名前</Th><Th>適用日</Th><Th num>月額</Th>{editable ? <Th /> : null}</tr>}>
      {rows.map((r) => (
        <tr key={r.id}>
          <Td>{r.name}</Td>
          <Td className="tabular-nums whitespace-nowrap">{formatDate(r.effectiveOn, { withYear: true })}</Td>
          <Td num>{r.monthlyAmount === 0 ? "やめた（0 円）" : formatYen(r.monthlyAmount)}</Td>
          {editable ? (
            <Td>
              <div className="flex justify-end gap-2">
                {currentIds.includes(r.id) && r.monthlyAmount > 0 && r.effectiveOn < today ? (
                  <ActionForm action={addMemberTool} submitLabel="やめる" submitVariant="secondary" confirmMessage={`${r.name} を今日（${today}）でやめます。よろしいですか？`}>
                    <input type="hidden" name="memberId" value={memberId} />
                    <input type="hidden" name="name" value={r.name} />
                    <input type="hidden" name="monthlyAmount" value={0} />
                    <input type="hidden" name="effectiveOn" value={today} />
                  </ActionForm>
                ) : null}
                <ActionForm action={deleteMemberTool} submitLabel="消す" submitVariant="secondary" confirmMessage={`${r.name}（${r.effectiveOn} から）の行を消します。よろしいですか？`}>
                  <input type="hidden" name="memberId" value={memberId} />
                  <input type="hidden" name="id" value={r.id} />
                </ActionForm>
              </div>
            </Td>
          ) : null}
        </tr>
      ))}
    </Table>
  );
}

/** 指標カードの「これまでの値」の 1 行。管理者は値・メモを直す、値を消すができる（期間は変えない。変えるなら消して入れ直す）。 */
export function MetricValueItem({
  memberId,
  metric,
  value,
  editable,
}: {
  memberId: number;
  metric: { id: number; unit: TalentUnit };
  /** total は保存した分母、shownTotal は画面に出す分母（有休は付与表から出す。lib/talent/paid-leave.ts）。 */
  value: { id: number; periodKey: string; value: number; total: number | null; shownTotal: number | null; note: string | null };
  editable: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const f = `metric-${metric.id}-${value.periodKey}`;
  return (
    <li className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-muted">{periodLabel(value.periodKey)}</span>
        <span className="flex items-center gap-2">
          <span className="tabular-nums">{formatMetricValue(metric.unit, value.value, value.shownTotal)}</span>
          {editable ? (
            <button type="button" className="btn btn-sm btn-ghost" aria-expanded={editing} onClick={() => setEditing((x) => !x)}>
              {editing ? "閉じる" : "直す"}
            </button>
          ) : null}
        </span>
      </div>
      {editable && editing ? (
        <div className="flex flex-col gap-2 rounded-[var(--r-sm)] bg-surface-2 p-3">
          <ActionForm id={f} action={saveMetricValue} submitLabel="直す" className="flex-wrap items-end" onSuccess={() => setEditing(false)}>
            <input type="hidden" name="memberId" value={memberId} />
            <input type="hidden" name="metricId" value={metric.id} />
            <input type="hidden" name="periodKey" value={value.periodKey} />
            <Input
              id={`${f}-value`}
              label={`値（${UNIT_LABEL[metric.unit]}）`}
              name="value"
              inputMode="decimal"
              defaultValue={metric.unit === "ratio" && value.total !== null ? `${value.value}/${value.total}` : String(value.value)}
              placeholder={metric.unit === "ratio" ? RATIO_EXAMPLE : undefined}
              required
              className="w-24 text-right"
            />
            <Input id={`${f}-note`} label="メモ（任意）" name="note" defaultValue={value.note ?? ""} className="w-36" />
          </ActionForm>
          <ActionForm action={deleteMetricValue} submitLabel="この値を消す" submitVariant="danger" confirmMessage={`${periodLabel(value.periodKey)}の値を消します。よろしいですか？`}>
            <input type="hidden" name="memberId" value={memberId} />
            <input type="hidden" name="id" value={value.id} />
          </ActionForm>
        </div>
      ) : null}
    </li>
  );
}

/** ◯/◯ の入れ方の例（消化/付与）。付与を省くと、有休は付与表の日数で出す（lib/talent/paid-leave.ts）。 */
const RATIO_EXAMPLE = "3/10";

export type MetricOption ={ id: number; label: string; unit: TalentUnit; granularity: TalentGranularity; currentKey: string };

export function MetricValueForm({ memberId, metrics }: { memberId: number; metrics: MetricOption[] }) {
  const [metricId, setMetricId] = useState(metrics[0]?.id ?? 0);
  const m = metrics.find((x) => x.id === metricId) ?? metrics[0];
  if (!m) return <p className="text-sm text-muted">入れられる指標がありません（管理 → タレントで足せます）</p>;
  return (
    <ActionForm action={saveMetricValue} submitLabel="値を保存" className="flex-wrap items-end">
      <input type="hidden" name="memberId" value={memberId} />
      <Select
        id="metric-metricId"
        label="指標"
        name="metricId"
        value={m.id}
        onChange={(e) => setMetricId(Number(e.target.value))}
        options={metrics.map((x) => ({ value: x.id, label: x.label }))}
      />
      <Input
        key={`${m.id}-period`}
        id="metric-periodKey"
        label={`期間（${GRANULARITY_LABEL[m.granularity]}）`}
        name="periodKey"
        defaultValue={m.currentKey}
        placeholder={PERIOD_EXAMPLE[m.granularity]}
        required
        className="w-28"
      />
      <Input key={`${m.id}-value`} id="metric-value" label={`値（${UNIT_LABEL[m.unit]}）`} name="value" inputMode="decimal" placeholder={m.unit === "ratio" ? RATIO_EXAMPLE : undefined} required className="w-28 text-right" />
      {/* 指標を切り替えたら前の指標のメモを持ち越さない */}
      <Input key={`${m.id}-note`} id="metric-note" label="メモ（任意）" name="note" className="w-48" />
    </ActionForm>
  );
}

const NOTE_HINT = "日付・場面・何があったかを事実で書く。『他責』のような評価の言葉ではなく、見たこと・聞いたことを書く";

export function LeadNoteForm({ memberId, today }: { memberId: number; today: string }) {
  return (
    <ActionForm action={addLeadNote} submitLabel="メモを残す" className="flex-col !items-stretch">
      <input type="hidden" name="memberId" value={memberId} />
      <div className="grid grid-cols-[160px_240px] gap-4">
        <Input id="note-new-occurredOn" label="日付" name="occurredOn" type="date" defaultValue={today} required />
        <Input id="note-new-scene" label="場面" name="scene" placeholder="会議 / 日常業務 / 1on1 / 顧客対応 など" maxLength={40} required />
      </div>
      <Textarea id="note-new-fact" label="事実" name="fact" rows={3} maxLength={2000} required hint={NOTE_HINT} />
    </ActionForm>
  );
}

export function LeadNoteEditForm({ note }: { note: { id: number; occurredOn: string; scene: string; fact: string } }) {
  return (
    <div className="flex flex-col gap-3">
      <ActionForm action={updateLeadNote} submitLabel="直す" className="flex-col !items-stretch">
        <input type="hidden" name="id" value={note.id} />
        <div className="grid grid-cols-[160px_240px] gap-4">
          <Input label="日付" id={`note-${note.id}-occurredOn`} name="occurredOn" type="date" defaultValue={note.occurredOn} required />
          <Input label="場面" id={`note-${note.id}-scene`} name="scene" defaultValue={note.scene} maxLength={40} required />
        </div>
        <Textarea id={`note-${note.id}-fact`} label="事実" name="fact" rows={3} defaultValue={note.fact} maxLength={2000} required hint={NOTE_HINT} />
      </ActionForm>
      <ActionForm action={deleteLeadNote} submitLabel="このメモを消す" submitVariant="danger" confirmMessage="このメモを消します。よろしいですか？">
        <input type="hidden" name="id" value={note.id} />
      </ActionForm>
    </div>
  );
}
