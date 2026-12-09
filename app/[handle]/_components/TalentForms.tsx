"use client";
/**
 * 人のページの入力フォーム（クライアント）。渡ってくるのはサーバが見せてよいと判定したものだけ。
 * グレード表の目安月給は会社の公開の表（目標シートと同じ）で、入力の初期値に使う。
 */
import { useState } from "react";
import { ActionForm, Input, Select, Textarea } from "@/components/ui";
import { formatYen } from "@/lib/format";
import { GRADES, gradeMonthlySalary, isPayUndisclosed } from "@/lib/talent/grades";
import { GRANULARITY_LABEL, UNIT_LABEL } from "@/lib/talent/metrics";
import type { TalentGranularity, TalentUnit } from "@/db/schema";
import { addCompensation, addGradeChange, addLeadNote, deleteLeadNote, saveMetricValue, updateLeadNote } from "../actions";

const GRADE_OPTIONS = GRADES.map((g) => ({ value: g.key, label: g.monthlySalary ? `${g.key}（目安 ${formatYen(g.monthlySalary)}）` : g.key }));

export function GradeChangeForm({ memberId, today, currentGrade }: { memberId: number; today: string; currentGrade: string | null }) {
  const [grade, setGrade] = useState(currentGrade ?? "e'");
  const ref = gradeMonthlySalary(grade);
  return (
    <ActionForm action={addGradeChange} submitLabel="グレードを記録" className="flex-wrap items-end">
      <input type="hidden" name="memberId" value={memberId} />
      <Select label="グレード" name="grade" value={grade} onChange={(e) => setGrade(e.target.value)} options={GRADE_OPTIONS} />
      <Input label="適用日" name="effectiveOn" type="date" defaultValue={today} required />
      <Input label="メモ（任意）" name="note" className="w-56" />
      <span className="pb-2 text-xs text-muted">{ref ? `目安の月給 ${formatYen(ref)}` : "目安の月給なし"}</span>
    </ActionForm>
  );
}

export function CompensationForm({ memberId, today, currentGrade }: { memberId: number; today: string; currentGrade: string | null }) {
  const ref = currentGrade ? gradeMonthlySalary(currentGrade) : null;
  const [monthly, setMonthly] = useState(ref !== null ? String(ref) : "");
  const [annual, setAnnual] = useState(ref !== null ? String(ref * 12) : "");
  const [annualTouched, setAnnualTouched] = useState(false);
  return (
    <ActionForm action={addCompensation} submitLabel="報酬を記録" className="flex-wrap items-end">
      <input type="hidden" name="memberId" value={memberId} />
      <Input
        label="月収（円）"
        name="monthlySalary"
        type="number"
        min={0}
        step={1}
        value={monthly}
        onChange={(e) => {
          setMonthly(e.target.value);
          if (!annualTouched && /^\d+$/.test(e.target.value)) setAnnual(String(Number(e.target.value) * 12));
        }}
        required
        className="w-36 text-right"
      />
      <Input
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
      {isPayUndisclosed(currentGrade) ? null : (
        <Input label="前回ボーナス（円・任意）" name="lastBonus" type="number" min={0} step={1} placeholder="なしなら空" className="w-40 text-right" />
      )}
      <Input label="適用日" name="effectiveOn" type="date" defaultValue={today} required />
      <Input label="メモ（任意）" name="note" className="w-48" />
      <span className="pb-2 text-xs text-muted">{ref !== null ? `現グレード ${currentGrade} の目安から入れています` : "現グレードの目安がありません"}</span>
    </ActionForm>
  );
}

export type MetricOption = { id: number; label: string; unit: TalentUnit; granularity: TalentGranularity; currentKey: string };

export function MetricValueForm({ memberId, metrics }: { memberId: number; metrics: MetricOption[] }) {
  const [metricId, setMetricId] = useState(metrics[0]?.id ?? 0);
  const m = metrics.find((x) => x.id === metricId) ?? metrics[0];
  if (!m) return <p className="text-sm text-muted">入れられる指標がありません（管理 → タレントで足せます）</p>;
  return (
    <ActionForm action={saveMetricValue} submitLabel="値を保存" className="flex-wrap items-end">
      <input type="hidden" name="memberId" value={memberId} />
      <Select
        label="指標"
        name="metricId"
        value={m.id}
        onChange={(e) => setMetricId(Number(e.target.value))}
        options={metrics.map((x) => ({ value: x.id, label: x.label }))}
      />
      <Input
        key={`${m.id}-period`}
        label={`期間（${GRANULARITY_LABEL[m.granularity]}）`}
        name="periodKey"
        defaultValue={m.currentKey}
        placeholder={m.granularity === "month" ? "2026-11" : "2026H2"}
        required
        className="w-28"
      />
      <Input key={`${m.id}-value`} label={`値（${UNIT_LABEL[m.unit]}）`} name="value" inputMode="decimal" required className="w-28 text-right" />
      <Input label="メモ（任意）" name="note" className="w-48" />
    </ActionForm>
  );
}

const NOTE_HINT = "日付・場面・何があったかを事実で書く。『他責』のような評価の言葉ではなく、見たこと・聞いたことを書く";

export function LeadNoteForm({ memberId, today }: { memberId: number; today: string }) {
  return (
    <ActionForm action={addLeadNote} submitLabel="メモを残す" className="flex-col !items-stretch">
      <input type="hidden" name="memberId" value={memberId} />
      <div className="grid grid-cols-[160px_240px] gap-4">
        <Input label="日付" name="occurredOn" type="date" defaultValue={today} required />
        <Input label="場面" name="scene" placeholder="会議 / 日常業務 / 1on1 / 顧客対応 など" maxLength={40} required />
      </div>
      <Textarea label="事実" name="fact" rows={3} maxLength={2000} required hint={NOTE_HINT} />
    </ActionForm>
  );
}

export function LeadNoteEditForm({ note }: { note: { id: number; occurredOn: string; scene: string; fact: string } }) {
  return (
    <div className="flex flex-col gap-3">
      <ActionForm action={updateLeadNote} submitLabel="直す" className="flex-col !items-stretch">
        <input type="hidden" name="id" value={note.id} />
        <div className="grid grid-cols-[160px_240px] gap-4">
          <Input label="日付" name="occurredOn" type="date" defaultValue={note.occurredOn} required />
          <Input label="場面" name="scene" defaultValue={note.scene} maxLength={40} required />
        </div>
        <Textarea label="事実" name="fact" rows={3} defaultValue={note.fact} maxLength={2000} required hint={NOTE_HINT} />
      </ActionForm>
      <ActionForm action={deleteLeadNote} submitLabel="このメモを消す" submitVariant="danger" confirmMessage="このメモを消します。よろしいですか？">
        <input type="hidden" name="id" value={note.id} />
      </ActionForm>
    </div>
  );
}
