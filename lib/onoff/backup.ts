/**
 * バックアップ用スプレッドシートに書く表（ig-onoff の src/lib/backup.ts の組み立て部分）。純関数。
 * スプシの Apps Script（ig-onoff の scripts/backup-apps-script.gs）が毎晩 /api/onoff/cron/backup-data から取りに来る。
 * 返す形は ig-onoff と同じ { at, sheets: { タブ名: string[][] } }（Apps Script は URL を変えるだけでよい）。
 * 現場フォームのトークン（hr_intake_links.token・request_token・hr_cases.intake_token）は載せない。
 */
import type { HrAccount, HrCase, HrCaseTask, HrPerson, HrService } from "@/db/schema";
import { ACCOUNT_STATUS, attrSummary, attrsOf, serviceFields } from "./accounts";
import { assetRows, type AssetWithPerson } from "./assets";
import { CASE_KIND, CASE_STATUS, TASK_STATUS } from "./cases";
import { isoDate } from "./dates";
import { INPUT_KEYS, JINJER_FIELDS, type InputKey } from "./options";
import { PERSON_STATUS_LABEL } from "./people-csv";

export const SHEET_CASES = "入社・退職者";
export const SHEET_TASKS = "手順";
export const SHEET_PEOPLE = "社員";
export const SHEET_ACCOUNTS = "アカウント";
export const SHEET_ASSETS = "貸与物";
export const SHEET_INFO = "更新情報";

/** JST の "YYYY-MM-DD HH:mm"（ig-onoff のスプシと同じ形）。 */
function jstDateTime(d: Date | null | undefined): string {
  if (!d) return "";
  return new Date(d.getTime() + 9 * 3600_000).toISOString().slice(0, 16).replace("T", " ");
}

export type BackupInput = {
  cases: (HrCase & { tasks: Pick<HrCaseTask, "status" | "dueDate">[] })[];
  tasks: (HrCaseTask & { caseKind: HrCase["kind"]; caseName: string; caseStatus: HrCase["status"]; teamName: string; assigneeName: string | null; doneByName: string | null })[];
  people: HrPerson[];
  accounts: (HrAccount & { service: HrService; person: Pick<HrPerson, "name" | "status"> | null })[];
  assets: AssetWithPerson[];
};

const INPUT_KEY_LIST = Object.keys(INPUT_KEYS) as InputKey[];

/** タブ名 → 表。値はすべて文字列。caseUrl は案件 id → 案件のページの URL。 */
export function backupSheets(d: BackupInput, caseUrl: (id: number) => string, today: Date, now: Date): Record<string, string[][]> {
  const caseRows: string[][] = [
    [
      "ID", "種別", "状態", "氏名", "フリガナ", "ローマ字", "所属会社", "担当・部署", "雇用区分", "カラー",
      "入社日", "最終出勤日", "退職日",
      ...INPUT_KEY_LIST.map((k) => INPUT_KEYS[k]),
      "完了 / 手順数", "期限切れ", "メモ",
      ...JINJER_FIELDS.map((f) => `Jinjer：${f.label}`),
      "登録日時", "更新日時", "URL",
    ],
    ...d.cases.map((c) => {
      const live = c.tasks.filter((t) => t.status !== "NA");
      const done = live.filter((t) => t.status === "DONE").length;
      const overdue = live.filter((t) => t.status === "TODO" && t.dueDate && t.dueDate < today).length;
      const jinjer = c.jinjer && typeof c.jinjer === "object" && !Array.isArray(c.jinjer) ? (c.jinjer as Record<string, unknown>) : {};
      const jv = (k: string) => (Object.hasOwn(jinjer, k) && typeof jinjer[k] === "string" ? (jinjer[k] as string) : "");
      return [
        String(c.id), CASE_KIND[c.kind], CASE_STATUS[c.status], c.name, c.nameKana ?? "", c.nameRoman ?? "",
        c.company, c.department ?? "", c.employment, c.color ?? "",
        isoDate(c.joinDate), isoDate(c.lastWorkDate), isoDate(c.leaveDate),
        ...INPUT_KEY_LIST.map((k) => c[k] ?? ""),
        `${done} / ${live.length}`, String(overdue), c.note ?? "",
        ...JINJER_FIELDS.map((f) => jv(f.key)),
        jstDateTime(c.createdAt), jstDateTime(c.updatedAt), caseUrl(c.id),
      ];
    }),
  ];

  const taskRows: string[][] = [
    ["案件ID", "種別", "氏名", "案件の状態", "タイミング", "期日", "担当区分", "大項目", "やること", "完了の条件", "状態", "担当者", "完了日時", "完了者", "メモ", "期日を手で変更"],
    ...d.tasks.map((t) => [
      String(t.caseId), CASE_KIND[t.caseKind], t.caseName, CASE_STATUS[t.caseStatus], t.timing, isoDate(t.dueDate),
      t.teamName, t.category ?? "", t.title, t.doneCondition ?? "",
      TASK_STATUS[t.status], t.assigneeName ?? "", jstDateTime(t.doneAt), t.doneByName ?? "", t.note ?? "",
      t.dueOverridden ? "はい" : "",
    ]),
  ];

  const peopleRows: string[][] = [
    ["ID", "氏名", "フリガナ", "在籍状況", "所属会社", "所属・部署", "雇用区分", "社員番号", "メール", "ほかのアドレス", "入社日", "退職日", "メモ"],
    ...d.people.map((p) => [
      String(p.id), p.name, p.nameKana ?? "", PERSON_STATUS_LABEL[p.status], p.company ?? "", p.department ?? "", p.employment ?? "",
      p.employeeNo ?? "", p.email ?? "", p.emails.filter((e) => e !== p.email).join(" "), isoDate(p.joinDate), isoDate(p.leaveDate), p.note ?? "",
    ]),
  ];

  const accountRows: string[][] = [
    ["サービス", "社員", "社員の在籍状況", "表示名", "メール / ID", "状態", "開始日", "終了日", "サービス固有の項目", "メモ"],
    ...d.accounts.map((a) => [
      a.service.name, a.person?.name ?? "", a.person ? PERSON_STATUS_LABEL[a.person.status] : "", a.displayName, a.loginId ?? "",
      ACCOUNT_STATUS[a.status], isoDate(a.startedAt), isoDate(a.endedAt), attrSummary(serviceFields(a.service), attrsOf(a)), a.note ?? "",
    ]),
  ];

  const assetTable = assetRows(d.assets).map((r) => r.map((x) => (x == null ? "" : String(x))));

  const infoRows: string[][] = [
    ["最終転記", jstDateTime(now)],
    ["入社・退職者", `${d.cases.length} 件`],
    ["手順", `${d.tasks.length} 件`],
    ["社員", `${d.people.length} 人`],
    ["アカウント", `${d.accounts.length} 件`],
    ["貸与物", `${d.assets.length} 件`],
    ["", ""],
    ["このスプレッドシートは職制ハブ（入退社）から毎日自動で上書きされます。ここで編集した内容は次の転記で消えます。", ""],
  ];

  return {
    [SHEET_CASES]: caseRows,
    [SHEET_TASKS]: taskRows,
    [SHEET_PEOPLE]: peopleRows,
    [SHEET_ACCOUNTS]: accountRows,
    [SHEET_ASSETS]: assetTable,
    [SHEET_INFO]: infoRows,
  };
}
