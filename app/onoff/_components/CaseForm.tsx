"use client";
/**
 * 入社・退職の登録と基本情報の編集（ig-onoff の CaseForm）。
 * 登録（kindEditable）では種別を切り替えられ、退職は社員一覧から選べる（選ぶと氏名・会社などを写す）。
 * 入社の「作るアカウント」は、職制ハブのインフラ（共通・個人・職制）・「入社のときに最初から選ぶ」・主な職制から既定を出し（lib/onoff/infra-accounts.ts の joinDefaults）、
 * 会社・雇用区分の条件に合うものだけチェックする。標準セットや手で変えたらそれを使う。入社でも職制ハブにいる人を選べる（選ぶとその人の個人のツール・職制で既定を出す）。
 * ひも付いた人がいないときは、ここで選んだ職制を主な職制として使い、案件にも残す（hr_cases.shokusei_id）。
 */
import { useRef, useState } from "react";
import { ActionForm, Input, Select, Textarea } from "@/components/ui";
import type { HrCaseKind } from "@/db/schema";
import { joinDefaults, reasonLabel } from "@/lib/onoff/infra-accounts";
import type { JoinDefaultsData } from "@/lib/onoff/infra-load";
import { COLORS, COMPANIES, EMPLOYMENTS } from "@/lib/onoff/options";
import type { CaseFormValues } from "./case-form-values";
import type { ActionResult } from "../_lib/guard";

export type ServiceOption = { id: number; name: string; employments: string[]; companies: string[] };
export type SetOption = { id: number; name: string; serviceIds: number[] };
export type PersonOption = { id: number; name: string; nameKana: string | null; company: string | null; department: string | null; employment: string | null };

const serviceApplies = (s: ServiceOption, company: string, employment: string) =>
  (!s.employments.length || s.employments.includes(employment)) && (!s.companies.length || s.companies.includes(company));

export function CaseForm({
  action,
  caseId,
  initial,
  submitLabel,
  kindEditable,
  people,
  initialPersonId,
  services,
  sets,
  joinData,
  shokuseiOptions,
}: {
  action: (prev: ActionResult, fd: FormData) => Promise<ActionResult>;
  /** 編集のとき（hidden の id）。 */
  caseId?: number;
  initial: CaseFormValues;
  submitLabel: string;
  kindEditable: boolean;
  people?: PersonOption[];
  initialPersonId?: number;
  services?: ServiceOption[];
  sets?: SetOption[];
  /** 入社の既定の材料（登録のときだけ）。 */
  joinData?: JoinDefaultsData;
  /** 編集で入社の職制を直せるとき（職制ハブにいる人の案件では渡さない）。アーカイブ済みでも今の値は含める。 */
  shokuseiOptions?: { id: number; name: string }[];
}) {
  const joinPeople: PersonOption[] = (joinData?.people ?? []).map((p) => ({ id: p.personId, name: p.name, nameKana: p.nameKana, company: p.company, department: p.department, employment: p.employment }));
  const fromPerson = initialPersonId ? (initial.kind === "JOIN" ? joinPeople : people)?.find((p) => p.id === initialPersonId) : undefined;
  const init: CaseFormValues = fromPerson
    ? {
        ...initial,
        name: fromPerson.name,
        nameKana: fromPerson.nameKana ?? "",
        company: fromPerson.company ?? "",
        department: fromPerson.department ?? "",
        employment: fromPerson.employment ?? initial.employment,
      }
    : initial;
  const [kind, setKind] = useState<HrCaseKind>(init.kind);
  const [company, setCompany] = useState(init.company);
  const [employment, setEmployment] = useState(init.employment);
  const [joinPersonId, setJoinPersonId] = useState<number | null>(initial.kind === "JOIN" && fromPerson ? fromPerson.id : null);
  const [caseShokuseiId, setCaseShokuseiId] = useState<number | null>(initial.shokuseiId ? Number(initial.shokuseiId) : null);
  // 作るアカウント：インフラ・旗・主な職制から既定を出し（会社・雇用区分の条件に合うものだけ）、手で変えたらそれを使う
  const [picked, setPicked] = useState<Set<number> | null>(null);
  const joinPerson = joinData?.people.find((p) => p.personId === joinPersonId) ?? null;
  const caseShokusei = joinData?.shokusei.find((k) => k.id === caseShokuseiId) ?? null;
  const reasons = joinData
    ? joinDefaults({ infra: new Map(joinPerson ? joinPerson.infra : joinData.common), services: joinData.services, primaryShokusei: joinPerson ? joinPerson.primary : caseShokusei })
    : new Map<number, never[]>();
  const defaults = new Set((services ?? []).filter((s) => reasons.has(s.id) && serviceApplies(s, company, employment)).map((s) => s.id));
  const chosen = picked ?? defaults;
  const toggle = (id: number) => {
    const next = new Set(chosen);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setPicked(next);
  };
  const box = useRef<HTMLDivElement>(null);
  // 退職者を社員一覧から選んだら、氏名・会社などを写す
  const pickPerson = (id: string, list: PersonOption[] | undefined) => {
    const p = list?.find((x) => String(x.id) === id);
    const form = box.current?.closest("form");
    if (!p || !form) return;
    const set = (name: string, x: string | null) => {
      const el = form.elements.namedItem(name) as HTMLInputElement | HTMLSelectElement | null;
      if (el && x) el.value = x;
    };
    set("name", p.name);
    set("nameKana", p.nameKana);
    set("company", p.company);
    set("department", p.department);
    set("employment", p.employment);
    if (p.company) setCompany(p.company);
    if (p.employment) setEmployment(p.employment);
  };
  const companies = !init.company || (COMPANIES as readonly string[]).includes(init.company) ? [...COMPANIES] : [init.company, ...COMPANIES];
  const employments = (EMPLOYMENTS as readonly string[]).includes(init.employment) ? [...EMPLOYMENTS] : [init.employment, ...EMPLOYMENTS];
  const colors = !init.color || (COLORS as readonly string[]).includes(init.color) ? [...COLORS] : [init.color, ...COLORS];
  const f = (n: string) => `case-${caseId ?? "new"}-${n}`;

  return (
    <ActionForm action={action} submitLabel={submitLabel} className="flex-col !items-stretch gap-4 [&>button]:self-start">
      <div ref={box} hidden />
      {caseId ? <input type="hidden" name="id" value={caseId} /> : null}
      {kindEditable ? (
        <fieldset>
          <legend className="field-label">種別</legend>
          <div className="flex gap-2">
            {(["JOIN", "LEAVE"] as const).map((k) => (
              <button key={k} type="button" className={`btn btn-sm ${kind === k ? "btn-primary" : "btn-secondary"}`} aria-pressed={kind === k} onClick={() => setKind(k)}>
                {k === "JOIN" ? "入社" : "退職"}
              </button>
            ))}
          </div>
          <input type="hidden" name="kind" value={kind} />
        </fieldset>
      ) : null}

      {kindEditable && kind === "LEAVE" && people ? (
        <Select
          label="社員一覧から選ぶ"
          id={f("personId")}
          name="personId"
          defaultValue={initialPersonId ?? ""}
          onChange={(e) => pickPerson(e.target.value, people)}
          options={[
            { value: "", label: "一覧にいない人（下に入力）" },
            ...people.map((p) => ({ value: p.id, label: `${p.name}（${[p.company, p.employment].filter(Boolean).join("・")}）` })),
          ]}
        />
      ) : null}
      {kindEditable && kind === "LEAVE" && people ? <p className="-mt-2 text-xs text-muted">選ぶと、その人が持っているアカウントの削除手順が自動で入ります。</p> : null}

      {kindEditable && kind === "JOIN" && joinData ? (
        <div className="grid grid-cols-2 gap-4">
          <Select
            label="職制ハブにいる人"
            id={f("joinPersonId")}
            name="personId"
            defaultValue={joinPersonId ?? ""}
            onChange={(e) => {
              setJoinPersonId(e.target.value ? Number(e.target.value) : null);
              pickPerson(e.target.value, joinPeople);
            }}
            options={[{ value: "", label: "新しく入る人（下に入力）" }, ...joinPeople.map((p) => ({ value: p.id, label: p.name }))]}
          />
          {joinPerson ? (
            <p className="self-end pb-2 text-sm text-muted">主な職制：{joinPerson.primary?.name ?? "なし"}</p>
          ) : (
            <Select
              label="職制（決まっていれば）"
              id={f("caseShokusei")}
              name="shokuseiId"
              defaultValue={initial.shokuseiId}
              onChange={(e) => setCaseShokuseiId(e.target.value ? Number(e.target.value) : null)}
              options={[{ value: "", label: "—" }, ...joinData.shokusei.map((k) => ({ value: k.id, label: k.name }))]}
            />
          )}
          <p className="col-span-2 -mt-2 text-xs text-muted">
            職制ハブにいる人を選ぶと、その人の個人のツール・職制から作るアカウントを選びます。新しく入る人は、職制を選ぶと職制で決まるアカウント（Dialpad など）を選びます。
          </p>
        </div>
      ) : null}

      {!kindEditable && kind === "JOIN" && shokuseiOptions ? (
        <div className="flex flex-col gap-1">
          <Select
            label="職制（決まっていれば）"
            id={f("caseShokusei")}
            name="shokuseiId"
            defaultValue={init.shokuseiId}
            options={[{ value: "", label: "—" }, ...shokuseiOptions.map((k) => ({ value: k.id, label: k.name }))]}
          />
          <p className="text-xs text-muted">手順「職制ハブに登録する」の主な職制の初期値になります。</p>
        </div>
      ) : null}

      <div className="grid grid-cols-3 gap-4">
        <Input label="氏名 *" id={f("name")} name="name" required defaultValue={init.name} placeholder="例: 山田 花子" />
        <Input label="フリガナ" id={f("nameKana")} name="nameKana" defaultValue={init.nameKana} />
        <Input label="ローマ字" id={f("nameRoman")} name="nameRoman" defaultValue={init.nameRoman} placeholder="YAMADA HANAKO" />
      </div>

      <div className="grid grid-cols-3 gap-4">
        <Select
          label="所属会社 *"
          id={f("company")}
          name="company"
          required
          defaultValue={init.company}
          onChange={(e) => setCompany(e.target.value)}
          options={[{ value: "", label: "選んでください", disabled: true }, ...companies.map((c) => ({ value: c, label: c }))]}
        />
        <Input label="担当・部署" id={f("department")} name="department" defaultValue={init.department} placeholder="例: CRM" />
        <Select
          label="雇用区分 *"
          id={f("employment")}
          name="employment"
          required
          defaultValue={init.employment}
          onChange={(e) => setEmployment(e.target.value)}
          options={employments.map((e) => ({ value: e, label: e }))}
        />
      </div>

      <div className="grid grid-cols-3 gap-4">
        {kind === "JOIN" ? (
          <>
            <Input label="入社日（発令日） *" id={f("joinDate")} name="joinDate" type="date" required defaultValue={init.joinDate} />
            <Select label="カラー" id={f("color")} name="color" defaultValue={init.color} options={[{ value: "", label: "—" }, ...colors.map((c) => ({ value: c, label: c }))]} />
          </>
        ) : (
          <>
            <Input label="最終出勤日" id={f("lastWorkDate")} name="lastWorkDate" type="date" defaultValue={init.lastWorkDate} />
            <Input label="退職日" id={f("leaveDate")} name="leaveDate" type="date" defaultValue={init.leaveDate} hint="どちらか片方でも登録できます" />
          </>
        )}
      </div>

      {kindEditable && kind === "JOIN" && services && services.length > 0 ? (
        <fieldset className="flex flex-col gap-2">
          <legend className="field-label">作るアカウント</legend>
          <input type="hidden" name="servicesChosen" value="1" />
          {sets && sets.length > 0 ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-muted">標準セット：</span>
              {sets.map((st) => (
                <button key={st.id} type="button" className="btn btn-sm btn-secondary" onClick={() => setPicked(new Set(st.serviceIds))}>
                  {st.name}
                </button>
              ))}
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => setPicked(null)}>
                既定に戻す
              </button>
            </div>
          ) : null}
          <div className="flex flex-wrap gap-x-4 gap-y-2">
            {services.map((sv) => (
              <label key={sv.id} className="flex items-center gap-2 text-sm">
                <input type="checkbox" name="serviceIds" value={sv.id} checked={chosen.has(sv.id)} onChange={() => toggle(sv.id)} /> {sv.name}
                {defaults.has(sv.id) ? <span className="text-xs text-muted">{(reasons.get(sv.id) ?? []).map(reasonLabel).join("・")}</span> : null}
              </label>
            ))}
          </div>
          <span className="text-xs text-muted">
            最初にチェックが入るのは、職制ハブのインフラ（共通・個人・職制）と、サービスで「入社のときに最初から選ぶ」にしたものです（会社・雇用区分の条件に合うものだけ）。チェックしたサービスだけ「アカウントを作成する」手順が入ります（{chosen.size} 件）。あとから案件のページでも足せます。
          </span>
        </fieldset>
      ) : null}

      <Textarea label="メモ" id={f("note")} name="note" defaultValue={init.note} />
    </ActionForm>
  );
}
