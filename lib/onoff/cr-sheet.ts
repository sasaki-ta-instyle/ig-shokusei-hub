/**
 * 名刺・マグネットの一覧（ig-onoff の src/lib/cr-sheet.ts。元スプシ「制作物 チェックシート」の置き換え）。純関数。
 * 入社の案件を 1 行ずつ並べ、CR チームが名刺・マグネット・ポータルに使う情報と、関係する手順の期日・状態をまとめて見せる。
 * 手順はひな形のやることの名前で探す（手順ひな形の名前を大きく変えると拾えなくなる）。
 */
import type { HrCase, HrTaskStatus } from "@/db/schema";
import type { CsvCell } from "./csv";
import { fmtDate, isoDate } from "./dates";
import { COMPANY_PHONES } from "./options";

export const CR_STEPS = [
  { key: "handoff", label: "CR へ連携", match: /CR\s*チームへ連携|制作チームへ連携/ },
  { key: "dialpad", label: "Dialpad 発番", match: /Dialpad を発行/ },
  { key: "magnet", label: "マグネット・マグカップ", match: /マグネット/ },
  { key: "card", label: "名刺", match: /名刺を作成/ },
  { key: "portal", label: "ポータル掲載", match: /ポータルに社員紹介/ },
] as const;
export type CrStepKey = (typeof CR_STEPS)[number]["key"];

export type CrStep = { status: HrTaskStatus; due: Date | null } | null;
export type CrRow = { c: HrCase; steps: Record<CrStepKey, CrStep>; phone: string };

/** 会社代表番号（名刺用）。載っていない会社は空。 */
export const companyPhone = (company: string) => (Object.hasOwn(COMPANY_PHONES, company) ? COMPANY_PHONES[company] : "");

export function crRows(cases: { c: HrCase; tasks: { title: string; status: HrTaskStatus; dueDate: Date | null }[] }[]): CrRow[] {
  return cases.map(({ c, tasks }) => {
    const steps = Object.fromEntries(
      CR_STEPS.map((s) => {
        const t = tasks.find((x) => s.match.test(x.title));
        return [s.key, t ? { status: t.status, due: t.dueDate } : null];
      }),
    ) as Record<CrStepKey, CrStep>;
    return { c, steps, phone: companyPhone(c.company) };
  });
}

/** 画面の手順の欄（済 / 対象外 / 期日 / 未定 / —）。 */
export const stepLabel = (s: CrStep, withYear = false) =>
  !s ? "—" : s.status === "DONE" ? "済" : s.status === "NA" ? "対象外" : s.due ? fmtDate(s.due, withYear) : "未定";

export function crSheetCsv(rows: CrRow[]): CsvCell[][] {
  return [
    [
      "入社日", "氏名", "フリガナ", "氏名（英字）", "雇用形態", "カラー", "所属（名刺のロゴ）", "担当", "アドレス", "Dialpad 個人番号", "会社代表番号",
      ...CR_STEPS.flatMap((s) => [`${s.label}（期日）`, `${s.label}（状態）`]),
      "案件の状態",
    ],
    ...rows.map(({ c, steps, phone }) => [
      isoDate(c.joinDate), c.name, c.nameKana, c.nameRoman, c.employment, c.color, c.company, c.department, (c.email ?? "").replace(/\n/g, " "),
      c.dialpad, phone,
      ...CR_STEPS.flatMap((s) => {
        const st = steps[s.key];
        return [isoDate(st?.due), !st ? "" : st.status === "DONE" ? "済" : st.status === "NA" ? "対象外" : "未"];
      }),
      c.status === "DONE" ? "完了" : "進行中",
    ]),
  ];
}
