"use client";
/**
 * 目標シートの 4 つの章（個人目標・グレード表・昇格評価・ボーナス査定）。入力はこのコンポーネントが持ち、
 * 「保存」で全体を JSON にして Server Action（app/goals/actions.ts）へ送る。サーバは書ける組の項目だけを保存する。
 * 書けない項目は入力欄を出さず、値を文字で出す（オーナーは全部が文字になる）。
 * 円（グレードの月給・ボーナスの支給額）はサーバが talent.viewCompensation を確かめたときだけ渡す（showMoney / salary）。
 * SMART 目標のつなぐ先の数字（linkViews）と採点の目安（hints）はサーバが見ている人の権限で作ったものを出すだけ（円は入っているときだけ出す）。
 * ① VALUE評価の値（valueScore）はサーバが 360度評価から出したもの。見られない人には visible: false が来て「—」だけを出す。
 * 評価の対象（evaluated）と直属上司（supervisorName）はサーバが入社日・上長の登録から出したもの。どちらも入力欄にしない。
 */
import { useState, type ReactNode } from "react";
import Link from "next/link";
import { ArrowRight, ArrowSquareOut, CheckSquare, Square } from "@phosphor-icons/react";
import { ActionForm, Badge, Card, Input, Table, Td, Textarea, Th } from "@/components/ui";
import { formatManAuto } from "@/lib/format";
import type { GoalHints, GoalLinkView, LinkChoices } from "@/lib/goals/links";
import {
  CURRENT_STATUS_LABELS,
  LONG_TEXT_MAX,
  VALUE_OVERRIDE_NOTE_MAX,
  goalFieldGroup,
  goalLinkKey,
  parseGoalLinkKey,
  type Bonus,
  type GoalLink,
  type GoalSheetData,
} from "@/lib/goals/sheet";
import {
  BONUS_GATE_POINTS,
  BONUS_YEN_PER_POINT,
  PROMOTION_GATE_YES,
  R360_QUESTION_COUNT,
  bonusScore,
  formatValueScore,
  promotionGate,
  promotionJudgement,
  promotionJudgementText,
  valueOverrideError,
  valueOverrideOf,
  visibleValueScore,
  type PlanAchievement,
  type TenurePointValue,
  type ValueScoreView,
} from "@/lib/goals/score";
import {
  BONUS_INTRO,
  BONUS_MGMT,
  BONUS_PHASE1,
  BONUS_PHASE2_AFTER_SUPERVISOR,
  BONUS_PHASE2_BEFORE_SUPERVISOR,
  BONUS_SUPERVISOR,
  PROMOTION_ITEMS,
  SL_OPTIONS,
  SL_URL,
  SMART_FIELDS,
  SMART_URL,
  TENURE_ITEM,
  TIER_NAMES,
  expectationKeyOf,
  type PointOption,
} from "@/lib/goals/labels";
import { saveGoalSheet } from "../actions";

export type GoalPerms = { self: boolean; lead: boolean; mgmt: boolean };
/** ② 在籍期間（入社日から出した点と、添える日付。hireDate が null なら入社日が未登録）。 */
export type TenureInfo = { point: TenurePointValue; hireDate: string | null; asOf: string };
/** グレード表の 1 行。salary は円を出せるときだけ（それ以外は null）。 */
export type GradeRow = { key: string; tier: string; salary: number | null };

export function GoalSheetEditor({
  memberId,
  periodCode,
  initial,
  perms,
  showMoney,
  grade,
  gradeRows,
  salaryAsOf,
  tenure,
  valueScore,
  evaluated,
  supervisorName,
  linkChoices,
  linkViews,
  hints,
}: {
  memberId: number;
  periodCode: string;
  initial: GoalSheetData;
  /** 選べるつなぐ先。本人の欄を書けるときだけ（ほかは null）。 */
  linkChoices: LinkChoices | null;
  /** 保存されているつなぐ先の今の数字（行の順）。 */
  linkViews: GoalLinkView[];
  hints: GoalHints;
  perms: GoalPerms;
  showMoney: boolean;
  grade: string | null;
  gradeRows: GradeRow[];
  salaryAsOf: string;
  tenure: TenureInfo;
  /** ① VALUE評価の 360度評価の値（見られない人には visible: false）。 */
  valueScore: ValueScoreView;
  /** その期に評価するか（lib/goals/eligibility.ts の evaluatedIn。null = 入社日が無く判定できない。対象として数える）。 */
  evaluated: boolean | null;
  /** 直属上司の名前。null = 不在（⑥ はブランク、⑪ は 2 倍）。 */
  supervisorName: string | null;
}) {
  const [data, setData] = useState<GoalSheetData>(initial);
  const canSave = perms.self || perms.lead || perms.mgmt;

  const setPersonal = <K extends keyof GoalSheetData["personal"]>(k: K, v: GoalSheetData["personal"][K]) =>
    setData((d) => ({ ...d, personal: { ...d.personal, [k]: v } }));
  const setPromotion = <K extends keyof GoalSheetData["promotion"]>(k: K, v: GoalSheetData["promotion"][K]) =>
    setData((d) => ({ ...d, promotion: { ...d.promotion, [k]: v } }));
  const setBonus = <K extends keyof Bonus>(k: K, v: Bonus[K]) => setData((d) => ({ ...d, bonus: { ...d.bonus, [k]: v } }));

  const writers = [perms.self ? "本人の欄" : null, perms.lead ? "上長の欄" : null, perms.mgmt ? "経営評価" : null].filter(Boolean).join("・");

  return (
    <div className="flex flex-col gap-6">
      <PersonalSection
        data={data.personal}
        self={perms.self}
        lead={perms.lead}
        set={setPersonal}
        links={{ choices: linkChoices, views: linkViews, saved: initial.personal.smartGoals.map((g) => goalLinkKey(g.link)) }}
      />
      <GradeSection
        grade={grade}
        rows={gradeRows}
        showMoney={showMoney}
        salaryAsOf={salaryAsOf}
        expectations={data.gradeExpectations}
        editable={perms.self}
        onChange={(k, v) => setData((d) => ({ ...d, gradeExpectations: { ...d.gradeExpectations, [k]: v } }))}
      />
      <PromotionSection
        memberId={memberId}
        data={data.promotion}
        tenure={tenure}
        valueScore={valueScore}
        evaluated={evaluated}
        perms={perms}
        set={setPromotion}
        hints={hints}
      />
      <BonusSection data={data.bonus} perms={perms} showMoney={showMoney} evaluated={evaluated} supervisorName={supervisorName} set={setBonus} hints={hints} />

      {canSave ? (
        <div className="sticky bottom-0 z-10 -mx-2 rounded-[var(--r)] bg-surface-2 px-4 py-3">
          <ActionForm action={saveGoalSheet} submitLabel="保存" className="flex-wrap">
            <input type="hidden" name="memberId" value={memberId} />
            <input type="hidden" name="periodCode" value={periodCode} />
            <input type="hidden" name="data" value={JSON.stringify(data)} />
            <span className="text-xs text-muted">書ける欄：{writers}</span>
          </ActionForm>
        </div>
      ) : null}
    </div>
  );
}

// ─── 部品 ─────────────────────────────────────────────────────────────

function SubHeading({ children, link }: { children: ReactNode; link?: { href: string; label: string } }) {
  return (
    <div className="mb-3 flex flex-wrap items-baseline gap-3">
      <h4 className="text-sm font-semibold">{children}</h4>
      {link ? (
        <a href={link.href} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs text-muted underline">
          {link.label}
          <ArrowSquareOut size={12} aria-hidden />
        </a>
      ) : null}
    </div>
  );
}

function Help({ children }: { children: ReactNode }) {
  return <p className="mb-3 text-xs text-muted">{children}</p>;
}

/** 書けるなら入力欄、書けないなら文字。 */
function TextValue({
  editable,
  value,
  onChange,
  placeholder,
  multiline = true,
  max = LONG_TEXT_MAX,
  rows = 2,
  label,
}: {
  editable: boolean;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  multiline?: boolean;
  max?: number;
  rows?: number;
  label?: string;
}) {
  if (!editable) return <p className="whitespace-pre-wrap text-sm">{value.trim() === "" ? "—" : value}</p>;
  if (!multiline)
    return <Input aria-label={label} value={value} maxLength={max} placeholder={placeholder ?? "—"} onChange={(e) => onChange(e.target.value)} />;
  return <Textarea aria-label={label} value={value} maxLength={max} rows={rows} placeholder={placeholder ?? "—"} onChange={(e) => onChange(e.target.value)} />;
}

function PointSelector({ value, options, editable, onChange, label }: { value: number; options: readonly PointOption[]; editable: boolean; onChange: (v: number) => void; label: string }) {
  if (!editable) {
    const o = options.find((x) => x.pt === value);
    return (
      <p className="text-sm">
        <span className="tabular-nums mr-2 text-muted">{value}pt</span>
        {o?.label ?? "—"}
      </p>
    );
  }
  return (
    <div className="flex flex-wrap gap-2" role="group" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.pt}
          type="button"
          aria-pressed={value === o.pt}
          className={`btn btn-sm ${value === o.pt ? "btn-primary" : "btn-secondary"}`}
          onClick={() => onChange(o.pt)}
        >
          <span className="tabular-nums opacity-70">{o.pt}pt</span>
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** 0 / 1 の項目（ボーナス）。 */
function Toggle({
  value,
  editable,
  onChange,
  label,
  desc,
  hint,
}: {
  value: number;
  editable: boolean;
  onChange: (v: number) => void;
  label: string;
  desc?: string;
  /** 採点の目安（保存しない）。 */
  hint?: ReactNode;
}) {
  const on = value === 1;
  const body = (
    <>
      {on ? <CheckSquare size={24} weight="fill" aria-hidden className="shrink-0" /> : <Square size={24} aria-hidden className="shrink-0 text-muted" />}
      <span className="min-w-0 flex-1">
        <span className={`block text-sm ${on ? "font-semibold" : ""}`}>{label}</span>
        {desc ? <span className="mt-1 block text-xs text-muted">{desc}</span> : null}
        {hint ? <span className="mt-1 block text-xs text-muted">{hint}</span> : null}
      </span>
      <span className={`tabular-nums shrink-0 text-xs font-semibold ${on ? "" : "text-muted"}`}>{on ? "1pt" : "0pt"}</span>
    </>
  );
  const cls = "flex w-full items-start gap-4 rounded-[var(--r)] bg-surface-2 px-4 py-3 text-left";
  if (!editable) return <div className={cls}>{body}</div>;
  return (
    <button type="button" aria-pressed={on} className={`${cls} cursor-pointer transition-colors duration-150 hover:bg-surface-3`} onClick={() => onChange(on ? 0 : 1)}>
      {body}
    </button>
  );
}

function ItemBox({ title, range, help, hint, children }: { title: string; range?: string; help?: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <div className="rounded-[var(--r)] bg-surface-2 px-4 py-3">
      <p className="mb-2 text-sm font-semibold">
        {title}
        {range ? <span className="ml-2 font-normal text-muted">{range}</span> : null}
      </p>
      {help ? <p className="mb-3 text-xs text-muted">{help}</p> : null}
      {children}
      {hint ? <p className="mt-2 text-xs text-muted">{hint}</p> : null}
    </div>
  );
}

// ─── 個人目標 ─────────────────────────────────────────────────────────

function PersonalSection({
  data,
  self,
  lead,
  set,
  links,
}: {
  data: GoalSheetData["personal"];
  self: boolean;
  lead: boolean;
  set: <K extends keyof GoalSheetData["personal"]>(k: K, v: GoalSheetData["personal"][K]) => void;
  /** saved = 保存されているつなぐ先（goalLinkKey。views と同じ行の順）。 */
  links: { choices: LinkChoices | null; views: GoalLinkView[]; saved: string[] };
}) {
  return (
    <Card title="個人目標 記入シート">
      <SubHeading>① 現在地の確認</SubHeading>
      <div className="mb-6">
        <Table head={<tr><Th className="w-1/4">項目</Th><Th>内容・記入欄</Th></tr>}>
          {CURRENT_STATUS_LABELS.map((label, i) => (
            <tr key={label}>
              <Td className="align-top text-sm font-medium">{label}</Td>
              <Td>
                <TextValue
                  editable={self}
                  label={label}
                  value={data.currentStatus[i] ?? ""}
                  placeholder="記入してください"
                  onChange={(v) => set("currentStatus", data.currentStatus.map((x, j) => (j === i ? v : x)))}
                />
              </Td>
            </tr>
          ))}
        </Table>
      </div>

      <SubHeading link={{ href: SMART_URL, label: "SMARTの法則とは" }}>② SMART個人目標</SubHeading>
      <div className="mb-6 flex flex-col gap-4">
        {data.smartGoals.map((row, i) => {
          const update = <K extends keyof typeof row>(k: K, v: (typeof row)[K]) =>
            set("smartGoals", data.smartGoals.map((r, j) => (j === i ? { ...r, [k]: v } : r)));
          const view = links.views[i] ?? { kind: "none" };
          const savedKey = links.saved[i] ?? "";
          return (
            <div key={i} className="rounded-[var(--r)] bg-surface-2 px-4 py-4">
              <p className="mb-3 text-xs font-semibold text-muted">目標 {i + 1}</p>
              <div className="flex flex-col gap-2">
                <FieldRow label="つなぐ先">
                  <LinkField
                    editable={self && links.choices !== null}
                    choices={links.choices}
                    value={row.link}
                    savedKey={savedKey}
                    savedView={view}
                    onChange={(v) => update("link", v)}
                  />
                </FieldRow>
                {SMART_FIELDS.map((fld) => (
                  <FieldRow
                    key={fld.key}
                    label={
                      <>
                        <span className="inline-block w-4 font-bold">{fld.letter}</span>
                        <span className="font-medium text-muted">{fld.label}</span>
                      </>
                    }
                  >
                    <TextValue editable={self} rows={1} label={fld.label} value={row[fld.key]} placeholder={fld.placeholder} onChange={(v) => update(fld.key, v)} />
                  </FieldRow>
                ))}
                <FieldRow label={<span className="font-medium text-muted">備考・補足など</span>}>
                  <TextValue editable={self} rows={1} label="備考・補足など" value={row.note} placeholder="備考・補足など" onChange={(v) => update("note", v)} />
                </FieldRow>
              </div>
              <LinkResult view={goalLinkKey(row.link) === savedKey ? view : null} changed={goalLinkKey(row.link) !== savedKey} />
            </div>
          );
        })}
      </div>

      <SubHeading link={{ href: SL_URL, label: "SL理論とは" }}>③ SL理論</SubHeading>
      <Help>
        今期の自分が S1〜S4 のどこに属するかを<strong>上長と握って</strong>選択してください。期中の関わり方（指示／支援の量）の認識を揃えるためのものです。
      </Help>
      <div className="mb-3 grid grid-cols-2 gap-2" role="radiogroup" aria-label="SL理論">
        {SL_OPTIONS.map((opt) => {
          const selected = data.slLevel === opt.value;
          const inner = (
            <span className="block">
              <span className={`mb-1 block text-sm font-semibold ${selected ? "" : "text-muted"}`}>{opt.title}</span>
              <span className="block text-xs text-muted">{opt.desc}</span>
            </span>
          );
          const cls = `flex gap-3 rounded-[var(--r)] px-4 py-3 ${selected ? "bg-surface-3" : "bg-surface-2"}`;
          return self ? (
            <label key={opt.value} className={`${cls} cursor-pointer transition-colors duration-150`}>
              <input type="radio" name="slLevel" value={opt.value} checked={selected} onChange={() => set("slLevel", opt.value)} className="mt-1" />
              {inner}
            </label>
          ) : (
            <div key={opt.value} className={cls} aria-current={selected ? "true" : undefined}>
              {selected ? <Badge tone="info">選択</Badge> : null}
              {inner}
            </div>
          );
        })}
      </div>
      <div className="mb-6">
        <TextValue editable={self} rows={3} label="SL理論のメモ" value={data.slNote} placeholder="上長と握った内容・理由・期中の関わり方の希望など（任意）" onChange={(v) => set("slNote", v)} />
      </div>

      <SubHeading>④ あなたが考えるハッピーエンド</SubHeading>
      <Help>
        個人の中長期ゴール（キャリア・年収・ライフ・成し遂げたい状態）を言葉にしてください。半期ごとに <strong>労働分配率と比べてどうか</strong>・<strong>会社目標とリンクしているか</strong> の 2 軸で確認します。今の時点での素直な絵姿で構いません。
      </Help>
      <div className="mb-6">
        <TextValue
          editable={self}
          rows={4}
          label="ハッピーエンド"
          value={data.happyEnding}
          placeholder="例：3 年後に〇〇の役割を担っていたい／年収 ◯◯ 万円／家族と△△ できる状態、など。会社目標とどこで重なるかも一緒に。"
          onChange={(v) => set("happyEnding", v)}
        />
      </div>

      <SubHeading>⑤ 上長から西村さんへ</SubHeading>
      <Help>ここは本人ではなく上長が記入します。</Help>
      <TextValue editable={lead} rows={4} label="上長から西村さんへ" value={data.supervisorComment} placeholder="上長が記入。期初の期待・SL の合意・コメントなど" onChange={(v) => set("supervisorComment", v)} />
    </Card>
  );
}

function FieldRow({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[160px_1fr] items-start gap-3">
      <div className="pt-2 text-xs font-semibold">{label}</div>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

// ─── つなぐ先 ─────────────────────────────────────────────────────────

const STALE_LABEL = "選べなくなった項目";

const ACHIEVEMENT: Record<PlanAchievement, { label: string; tone: "success" | "warning" | "muted" }> = {
  achieved: { label: "達成", tone: "success" },
  missed: { label: "未達", tone: "warning" },
  noPlan: { label: "目標未確定", tone: "muted" },
};

const formatGrowth = (pct: number) => `${pct > 0 ? "+" : pct < 0 ? "−" : "±"}${Math.abs(pct).toLocaleString("ja-JP", { maximumFractionDigits: 1 })}%`;
const formatRate = (rate: number) => `${Math.round(rate * 100)}%`;

/** つないだ先の名前（選択肢・読むだけの表示）。 */
function linkViewName(view: GoalLinkView): string {
  switch (view.kind) {
    case "none":
      return "選ばない";
    case "shokusei":
      return `職制PL：${view.name}`;
    case "project":
      return view.name;
    case "hiddenProject":
      return "見られないプロジェクト";
    case "missing":
      return "見つからない項目";
  }
}

/** つなぐ先。本人は選ぶ（人を率いる人は職制PLとプロジェクト、メンバーはプロジェクトだけ）。ほかの人は名前を読むだけ。 */
function LinkField({
  editable,
  choices,
  value,
  savedKey,
  savedView,
  onChange,
}: {
  editable: boolean;
  choices: LinkChoices | null;
  value: GoalLink;
  savedKey: string;
  savedView: GoalLinkView;
  onChange: (v: GoalLink) => void;
}) {
  const stale = savedView.kind !== "none" && !savedView.selectable;
  if (!editable || !choices) {
    if (value === null) return <p className="pt-2 text-sm">—</p>;
    return (
      <p className="pt-2 text-sm">
        {linkViewName(savedView)}
        {stale ? <span className="ml-2 text-xs text-muted">{STALE_LABEL}</span> : null}
      </p>
    );
  }
  return (
    <select
      className="select"
      aria-label="つなぐ先"
      value={goalLinkKey(value)}
      onChange={(e) => {
        const link = parseGoalLinkKey(e.target.value);
        if (link !== undefined) onChange(link);
      }}
    >
      <option value="">選ばない</option>
      {stale && savedKey !== "" ? <option value={savedKey}>{`${linkViewName(savedView)}（${STALE_LABEL}）`}</option> : null}
      {choices.shokusei.length > 0 ? (
        <optgroup label="職制PL">
          {choices.shokusei.map((c) => (
            <option key={c.id} value={goalLinkKey({ kind: "shokusei", shokuseiId: c.id })}>
              {c.name}
            </option>
          ))}
        </optgroup>
      ) : null}
      <optgroup label="プロジェクト">
        {choices.projects.length > 0 ? (
          choices.projects.map((c) => (
            <option key={c.id} value={goalLinkKey({ kind: "project", projectId: c.id })}>
              {c.name}
            </option>
          ))
        ) : (
          <option value="none" disabled>
            選べるプロジェクトがありません
          </option>
        )}
      </optgroup>
    </select>
  );
}

/** つないだ先の今の数字（保存されているつなぐ先の分。選び直したら保存するまで出さない）。 */
function LinkResult({ view, changed }: { view: GoalLinkView | null; changed: boolean }) {
  if (changed) return <p className="mt-3 text-xs text-muted">保存すると、つないだ先の今の数字が出ます</p>;
  if (!view || view.kind === "none") return null;
  const stale = !view.selectable ? <Badge tone="muted">{STALE_LABEL}</Badge> : null;
  const box = "mt-3 flex flex-col gap-1 rounded-[var(--r)] bg-surface px-4 py-3 text-sm";
  switch (view.kind) {
    case "shokusei": {
      const a = ACHIEVEMENT[view.achievement];
      return (
        <div className={box} aria-label="つないだ先の今の数字">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold">職制PL　{view.name}</span>
            <Badge tone={a.tone}>{a.label}</Badge>
            {stale}
          </div>
          {view.actualProfit !== null ? (
            <p className="tabular-nums text-xs text-muted">
              期初目標の利益 {view.planProfit !== null ? formatManAuto(view.planProfit) : "—"}　今の実績の利益 {formatManAuto(view.actualProfit)}
            </p>
          ) : null}
          <p className="tabular-nums text-xs text-muted">{view.growthPct !== null ? `前年同期比 ${formatGrowth(view.growthPct)}` : "前年の実績が無いため前年同期比は出せません"}</p>
        </div>
      );
    }
    case "project":
      return (
        <div className={box} aria-label="つないだ先の今の数字">
          <div className="flex flex-wrap items-center gap-2">
            {view.canOpen ? (
              <Link href={`/p/${view.id}`} className="font-semibold underline underline-offset-4">
                {view.name}
              </Link>
            ) : (
              <span className="font-semibold">{view.name}</span>
            )}
            {stale}
          </div>
          <p className="text-xs text-muted">KGI：{view.kgi?.trim() ? view.kgi : "未記入"}</p>
          <p className="text-xs text-muted">KGIの結果：{view.kgiResult?.trim() ? view.kgiResult : "未記入"}</p>
          <p className="tabular-nums text-xs text-muted">
            KPI達成率：{view.kpiRate !== null ? `${formatRate(view.kpiRate)}（判定 ${view.kpiJudged} 件）` : "判定なし"}
          </p>
        </div>
      );
    case "hiddenProject":
      return (
        <div className={box}>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-muted">見られないプロジェクト</span>
            {stale}
          </div>
        </div>
      );
    case "missing":
      return (
        <div className={box}>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-muted">つないだ先が見つかりません</span>
            {stale}
          </div>
        </div>
      );
  }
}

// ─── 採点の目安（保存しない） ───────────────────────────────────────────

function growthHint(h: GoalHints): string {
  if (!h.growth) return "目安：所属の職制が無いため出せません";
  const g = h.growth;
  if (g.pct === null || g.band === null) return "目安：前年の実績が無いため出せません";
  const yen = g.currentProfit !== null && g.lastYearProfit !== null ? `（今期 ${formatManAuto(g.currentProfit)}・前年 ${formatManAuto(g.lastYearProfit)}）` : "";
  const label = PROMOTION_ITEMS.find((i) => i.key === "deptGrowthPoint")?.options.find((o) => o.pt === g.band)?.label ?? "";
  return `目安：${h.shokuseiName ?? ""} 前年同期比 ${formatGrowth(g.pct)}${yen} → ${g.band}pt ${label}`;
}

function personalKpiHint(h: GoalHints): string {
  const k = h.personalKpi;
  return k.rate !== null ? `目安：タスクのKPI達成率 ${formatRate(k.rate)}（判定 ${k.judged} 件）` : "目安：判定済みのタスクがありません";
}

function deptKpiHint(h: GoalHints): string {
  if (!h.deptKpi) return "目安：所属の職制が無いため出せません";
  const d = h.deptKpi;
  const yen = d.actualProfit !== null ? `（期初目標の利益 ${d.planProfit !== null ? formatManAuto(d.planProfit) : "—"}・今の実績 ${formatManAuto(d.actualProfit)}）` : "";
  return `目安：${ACHIEVEMENT[d.achievement].label}${yen}`;
}

// ─── グレード表 ───────────────────────────────────────────────────────

function GradeSection({
  grade,
  rows,
  showMoney,
  salaryAsOf,
  expectations,
  editable,
  onChange,
}: {
  grade: string | null;
  rows: GradeRow[];
  showMoney: boolean;
  salaryAsOf: string;
  expectations: GoalSheetData["gradeExpectations"];
  editable: boolean;
  onChange: (k: keyof GoalSheetData["gradeExpectations"], v: string) => void;
}) {
  // 段ごとにまとめる（GRADES の並びのまま）
  const tiers: { tier: string; rows: GradeRow[] }[] = [];
  for (const r of rows) {
    const last = tiers[tiers.length - 1];
    if (last && last.tier === r.tier) last.rows.push(r);
    else tiers.push({ tier: r.tier, rows: [r] });
  }
  return (
    <Card title="グレード表">
      <Help>各グレードに求める目安を入力してください。今のグレードをハイライト表示します。</Help>
      {grade ? (
        <div className="mb-4 inline-flex items-center gap-3 rounded-[var(--r)] bg-surface-2 px-4 py-2">
          <span className="text-sm text-muted">今のグレード</span>
          <span className="font-display text-base font-bold">{grade}</span>
        </div>
      ) : null}
      <Table
        head={
          <tr>
            <Th className="w-12" />
            <Th className="w-28" />
            <Th className="w-20 text-center!">グレード</Th>
            {showMoney ? <Th num className="w-32">月給合計（円/月）</Th> : null}
            <Th>各人が各クラスに求める目安</Th>
          </tr>
        }
      >
        {tiers.flatMap((t) =>
          t.rows.map((r, i) => {
            const selected = r.key === grade;
            const single = t.rows.length === 1;
            // ' 付きは付かない方と同じ欄（2 行で 1 つ）。I は 1 行で 1 つ
            const showExpectation = single || i % 2 === 0;
            const eKey = expectationKeyOf(r.key);
            const sel = selected ? "[&>td]:bg-surface-3! font-semibold" : "";
            return (
              <tr key={r.key} className={sel}>
                {i === 0 ? (
                  <Td rowSpan={t.rows.length} className="bg-surface-2! text-center align-middle font-display text-lg font-bold">
                    {t.tier}
                  </Td>
                ) : null}
                {i === 0 ? (
                  <Td rowSpan={t.rows.length} className="bg-surface-2! align-middle text-xs text-muted">
                    {TIER_NAMES[t.tier] ?? ""}
                  </Td>
                ) : null}
                <Td className="text-center whitespace-nowrap">
                  {single ? <span className="text-xs">社長</span> : r.key}
                </Td>
                {showMoney ? <Td num className="whitespace-nowrap">{r.salary !== null ? r.salary.toLocaleString("ja-JP") : "—"}</Td> : null}
                {showExpectation ? (
                  <Td rowSpan={single ? 1 : 2} className="align-top">
                    <TextValue
                      editable={editable}
                      label={`${eKey}に求める目安`}
                      value={expectations[eKey] ?? ""}
                      placeholder={`${eKey}に求める目安・行動基準`}
                      onChange={(v) => onChange(eKey, v)}
                    />
                  </Td>
                ) : null}
              </tr>
            );
          }),
        )}
      </Table>
      {showMoney ? <p className="mt-3 text-xs text-muted">※ 月給は {salaryAsOf} 時点の目安</p> : null}
    </Card>
  );
}

// ─── 昇格評価 ─────────────────────────────────────────────────────────

function PromotionSection({
  memberId,
  data,
  tenure,
  valueScore,
  evaluated,
  perms,
  set,
  hints,
}: {
  memberId: number;
  data: GoalSheetData["promotion"];
  tenure: TenureInfo;
  valueScore: ValueScoreView;
  evaluated: boolean | null;
  perms: GoalPerms;
  set: <K extends keyof GoalSheetData["promotion"]>(k: K, v: GoalSheetData["promotion"][K]) => void;
  hints: GoalHints;
}) {
  const score = visibleValueScore(valueScore, data);
  const judgement = promotionJudgement(data, tenure.point, score, evaluated);
  const editableOf = (key: (typeof PROMOTION_ITEMS)[number]["key"]) => perms[goalFieldGroup("promotion", key)];
  return (
    <Card title="昇格・昇給 採点シート">
      <Help>評価期間ごとに実施。合計11ポイント以上で昇格・昇給対象。</Help>

      <div className="mb-4">
        <ItemBox
          title="① VALUE評価（ゲート条件）"
          help={`360度評価（他者評価の平均）が${R360_QUESTION_COUNT}問中${PROMOTION_GATE_YES}問以上のみ昇格可。${PROMOTION_GATE_YES}問未満は昇格不可で終了。`}
        >
          {valueScore.visible ? (
            <ValueScoreField
              memberId={memberId}
              view={valueScore}
              data={data}
              score={score}
              editable={perms[goalFieldGroup("promotion", "valueOverride")]}
              set={set}
            />
          ) : (
            <p className="text-sm">—</p>
          )}
        </ItemBox>
      </div>

      <div className="flex flex-col gap-3">
        <ItemBox title={TENURE_ITEM.title} range={TENURE_ITEM.range} help={TENURE_ITEM.help}>
          <p className="text-sm">
            <span className="tabular-nums font-semibold">{tenure.point ?? 0}pt</span>
            <span className="ml-2 text-muted">
              {tenure.hireDate === null
                ? "入社日が未登録のため 0pt で数えています"
                : `入社日 ${tenure.hireDate}・${tenure.asOf} 時点で${tenure.point === 1 ? "1年以上" : "1年未経過"}`}
            </span>
          </p>
        </ItemBox>
        {PROMOTION_ITEMS.map((item) => (
          <ItemBox
            key={item.key}
            title={item.title}
            range={item.range}
            help={item.help}
            hint={item.key === "deptGrowthPoint" ? growthHint(hints) : item.key === "personalKpiPoint" ? personalKpiHint(hints) : undefined}
          >
            <PointSelector label={item.title} value={data[item.key]} options={item.options} editable={editableOf(item.key)} onChange={(v) => set(item.key, v)} />
          </ItemBox>
        ))}
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-4 rounded-[var(--r)] bg-surface-3 px-4 py-4">
        <div>
          <p className="text-xs text-muted">合計ポイント（②〜⑦）</p>
          <p className="tabular-nums font-display text-3xl leading-none font-bold">
            {judgement.total}
            <span className="ml-1 text-base font-normal">pt</span>
          </p>
        </div>
        <Badge tone={judgement.kind === "eligible" ? "success" : judgement.kind === "gateFailed" ? "error" : "muted"}>{promotionJudgementText(judgement)}</Badge>
      </div>
    </Card>
  );
}

/** ① の値（360度評価・管理者が直した値）と、管理者が直す欄。見られる人にだけ出す。 */
function ValueScoreField({
  memberId,
  view,
  data,
  score,
  editable,
  set,
}: {
  memberId: number;
  view: Extract<ValueScoreView, { visible: true }>;
  data: GoalSheetData["promotion"];
  score: number | null;
  editable: boolean;
  set: <K extends keyof GoalSheetData["promotion"]>(k: K, v: GoalSheetData["promotion"][K]) => void;
}) {
  const auto = view.auto;
  const overridden = valueOverrideOf(data) !== null;
  const gate = promotionGate(score);
  const autoText = auto ? `${formatValueScore(auto.score)}（他者 ${auto.peerCount} 人）` : "なし";
  const error = editable ? valueOverrideError(data) : null;
  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        {score === null ? (
          <p className="text-sm text-muted">360度評価の結果がまだありません</p>
        ) : (
          <p className="text-sm">
            <span className="text-muted">{overridden ? "直した値" : "他者評価の平均"}</span>
            <span className="tabular-nums ml-2 font-display text-xl font-semibold">{formatValueScore(score)}</span>
            {!overridden && auto ? <span className="ml-2 text-muted">（他者 {auto.peerCount} 人）</span> : null}
          </p>
        )}
        {overridden ? <Badge tone="warning">管理者が直した値</Badge> : null}
        {gate.known ? <Badge tone={gate.pass ? "success" : "error"}>{gate.pass ? "ゲート通過" : `昇格不可（${PROMOTION_GATE_YES}問未満）`}</Badge> : null}
        <span className="flex-1" />
        {auto ? (
          <Link href={`/360/results/${auto.cycleId}/${memberId}`} className="btn btn-secondary btn-sm">
            360度評価の結果
            <ArrowRight size={16} aria-hidden />
          </Link>
        ) : null}
      </div>
      {overridden ? (
        <div className="mt-2 flex flex-col gap-1">
          <p className="tabular-nums text-xs text-muted">自動：{autoText}</p>
          {!editable && data.valueOverrideNote ? <p className="whitespace-pre-wrap text-sm">理由：{data.valueOverrideNote}</p> : null}
        </div>
      ) : null}
      {editable ? (
        <div className="mt-4 grid grid-cols-[160px_1fr] items-start gap-3">
          <Input
            label={`直した値（0〜${R360_QUESTION_COUNT}）`}
            id="goal-valueOverride"
            type="number"
            min="0"
            max={R360_QUESTION_COUNT}
            step="0.1"
            value={data.valueOverride}
            placeholder="—"
            onChange={(e) => set("valueOverride", e.target.value)}
          />
          <Input
            label="理由"
            id="goal-valueOverrideNote"
            maxLength={VALUE_OVERRIDE_NOTE_MAX}
            value={data.valueOverrideNote}
            placeholder="直すときだけ入れる"
            error={error}
            onChange={(e) => set("valueOverrideNote", e.target.value)}
          />
        </div>
      ) : null}
    </>
  );
}

// ─── ボーナス査定 ─────────────────────────────────────────────────────

function BonusSection({
  data,
  perms,
  showMoney,
  evaluated,
  supervisorName,
  set,
  hints,
}: {
  data: Bonus;
  perms: GoalPerms;
  showMoney: boolean;
  evaluated: boolean | null;
  supervisorName: string | null;
  set: <K extends keyof Bonus>(k: K, v: Bonus[K]) => void;
  hints: GoalHints;
}) {
  const noSupervisor = supervisorName === null;
  const s = bonusScore(data, { noSupervisor, evaluated });
  return (
    <Card title="ボーナス評価 採点シート">
      <Help>{BONUS_INTRO}</Help>

      <div className="mb-4 rounded-[var(--r)] bg-surface-2 px-4 py-4">
        <p className="mb-1 text-sm font-bold">Phase 1：財務ゲート</p>
        <Help>合計3未満でボーナス0。3以上のみPhase 2へ。</Help>
        <div className="flex flex-col gap-2">
          {BONUS_PHASE1.map((t) => (
            <Toggle key={t.key} value={data[t.key]} editable={perms[goalFieldGroup("bonus", t.key)]} onChange={(v) => set(t.key, v)} label={t.label} desc={t.desc} />
          ))}
        </div>
        <div className="mt-3 flex items-center gap-3">
          <span className="tabular-nums font-display text-xl font-bold">
            {s.phase1}/{BONUS_GATE_POINTS}
          </span>
          <Badge tone={s.phase1Pass ? "success" : "error"}>{s.phase1Pass ? "Phase 2へ進む" : "ボーナス0（3未満）"}</Badge>
        </div>
      </div>

      <div className={`mb-4 rounded-[var(--r)] bg-surface-2 px-4 py-4 ${s.phase1Pass ? "" : "pointer-events-none opacity-50"}`}>
        <p className="mb-1 text-sm font-bold">Phase 2：個人評価</p>
        <Help>各項目 0または1。迷ったら0。</Help>
        <div className="flex flex-col gap-2">
          {BONUS_PHASE2_BEFORE_SUPERVISOR.map((t) => (
            <Toggle
              key={t.key}
              value={data[t.key]}
              editable={perms[goalFieldGroup("bonus", t.key)]}
              onChange={(v) => set(t.key, v)}
              label={t.label}
              desc={t.desc}
              hint={t.key === "deptKpiAchieved" ? deptKpiHint(hints) : undefined}
            />
          ))}
          <p className="px-4 py-1 text-sm text-muted">{noSupervisor ? "直属上司：不在（⑥ は空欄、⑪ は 2 倍）" : `直属上司：${supervisorName}`}</p>
          {noSupervisor ? (
            <div className="rounded-[var(--r)] bg-surface px-4 py-3 text-sm text-muted">⑥ 直属上司評価 ― 上司不在のためブランク（⑪に重み 2 倍として加算）</div>
          ) : (
            <Toggle value={data.supervisorEval} editable={perms.lead} onChange={(v) => set("supervisorEval", v)} label={BONUS_SUPERVISOR.label} desc={BONUS_SUPERVISOR.desc} />
          )}
          {BONUS_PHASE2_AFTER_SUPERVISOR.map((t) => (
            <Toggle key={t.key} value={data[t.key]} editable={perms[goalFieldGroup("bonus", t.key)]} onChange={(v) => set(t.key, v)} label={t.label} desc={t.desc} />
          ))}
          <Toggle
            value={data.mgmtEval}
            editable={perms.mgmt}
            onChange={(v) => set("mgmtEval", v)}
            label={`${BONUS_MGMT.label}${noSupervisor ? "（上司不在のため重み2倍）" : ""}`}
            desc={BONUS_MGMT.desc}
          />
        </div>
      </div>

      <div className="rounded-[var(--r)] bg-surface-3 px-4 py-4">
        <p className="mb-2 text-xs text-muted">{showMoney ? "支給額計算（獲得ポイント × 11万円）" : "獲得ポイント"}</p>
        <div className="flex flex-wrap items-baseline gap-3">
          <span className="tabular-nums font-display text-3xl font-bold">
            {s.points ?? "—"}
            {s.points !== null ? <span className="ml-1 text-base font-normal">pt</span> : null}
          </span>
          {showMoney ? (
            <>
              <span className="text-xl text-muted">×</span>
              <span className="text-xl text-muted">{BONUS_YEN_PER_POINT / 10_000}万円</span>
              <span className="text-xl text-muted">=</span>
              <span className="tabular-nums font-display text-3xl font-bold">{s.amount.toLocaleString("ja-JP")}円</span>
            </>
          ) : null}
        </div>
        {!s.evaluated ? (
          <p className="mt-2 text-sm text-error">この期は評価の対象外のため、ボーナスは0円です。</p>
        ) : !s.phase1Pass ? (
          <p className="mt-2 text-sm text-error">Phase 1を通過していないためボーナスは0円です。</p>
        ) : null}
      </div>
    </Card>
  );
}
