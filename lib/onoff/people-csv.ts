/**
 * 社員一覧 CSV の書き出しと取り込み（ig-onoff の src/lib/people-csv.ts を移したもの。照合の順は同じ）。
 */
import type { EmploymentCategory, HrPerson, HrPersonStatus, HrService } from "@/db/schema";
import { normalizeName } from "./accounts";
import { cellLabel, type MatrixRow } from "./account-matrix";
import { normHeader as norm } from "./csv";
import { isoDate, parseLooseDate as toDate } from "./dates";
import { employmentChangePlan } from "./person-owner";
import { CsvFormatError, type AuditEntry, type ImportResult } from "./types";

/**
 * 社員一覧 CSV の列。出力はこの順で、後ろに「アカウント数」とサービスの列（人ごとの表と同じ ● / 停止 / 数字）が続く。
 * 取り込みは見出しの名前で読む（元の「社員リスト」シートの見出しも受け付ける）。
 */
export const PEOPLE_COLUMNS = [
  { key: "id", label: "ID", aliases: [] },
  { key: "name", label: "氏名", aliases: [] },
  { key: "nameKana", label: "フリガナ", aliases: ["読みカナ", "よみがな", "カナ"] },
  { key: "status", label: "在籍状況", aliases: ["ステータス"] },
  { key: "company", label: "所属会社", aliases: ["分類", "会社"] },
  { key: "department", label: "所属・部署", aliases: ["所属", "部署"] },
  { key: "employment", label: "雇用区分", aliases: ["雇用形態"] },
  { key: "employeeNo", label: "社員番号", aliases: ["SmarthHR社員№", "SmartHR社員№", "SmartHR社員番号", "社員№"] },
  { key: "email", label: "メール", aliases: ["メールアドレス", "Email", "E-Mail"] },
  { key: "emails", label: "ほかのアドレス", aliases: [] },
  { key: "joinDate", label: "入社日", aliases: [] },
  { key: "leaveDate", label: "退職日", aliases: [] },
  { key: "note", label: "メモ", aliases: ["備考"] },
] as const;
type Key = (typeof PEOPLE_COLUMNS)[number]["key"];

export const PERSON_STATUS_LABEL: Record<HrPersonStatus, string> = { ACTIVE: "在籍", LEFT: "退職" };

/** 社員一覧 CSV（全員）。社員の列の後ろに、人ごとの表と同じアカウントの列を付ける。rows は人ごとの表（全員・絞り込みなし）。 */
export function peopleRows(services: Pick<HrService, "name">[], rows: MatrixRow[]) {
  return [
    [...PEOPLE_COLUMNS.map((c) => c.label), "アカウント数", ...services.map((s) => s.name)],
    ...rows.map(({ person: p, cells, total }) => [
      p.id,
      p.name,
      p.nameKana,
      PERSON_STATUS_LABEL[p.status],
      p.company,
      p.department,
      p.employment,
      p.employeeNo,
      p.email,
      p.emails.filter((e) => e !== p.email).join(" "),
      isoDate(p.joinDate),
      isoDate(p.leaveDate),
      p.note,
      total,
      ...cells.map(cellLabel),
    ]),
  ];
}

/** 取り込みで社員の列として扱う見出し（アカウントの列と見分けるため）。 */
export const PEOPLE_HEADER_NAMES = [...PEOPLE_COLUMNS.flatMap((c) => [c.label, ...c.aliases]), "アカウント数"];

/** 見出し行（「氏名」を含む行）を探して、列番号を引く。 */
function headerMap(rows: string[][]) {
  const idx = rows.findIndex((r) => r.some((c) => norm(c) === "氏名"));
  if (idx < 0) return null;
  const map = new Map<Key, number>();
  rows[idx].forEach((h, i) => {
    const n = norm(h);
    const col = PEOPLE_COLUMNS.find((c) => norm(c.label) === n || (c.aliases as readonly string[]).some((a) => norm(a) === n));
    if (col && !map.has(col.key)) map.set(col.key, i);
  });
  return { start: idx + 1, map };
}

/** CSV のサービスの列（社員の列でない見出しのうち、サービス名と同じもの）があるか。 */
export function hasServiceColumns(rows: string[][], services: Pick<HrService, "name">[]): boolean {
  const header = rows.find((row) => row.some((c) => norm(c) === "氏名")) ?? [];
  return header.some((h) => services.some((s) => s.name === h.trim()));
}

export type PersonFields = {
  name: string;
  nameKana?: string;
  company?: string;
  department?: string;
  employment?: string;
  employeeNo?: string;
  email?: string;
  status?: HrPersonStatus;
  joinDate?: Date;
  leaveDate?: Date;
  note?: string;
};
export type PersonInsert = PersonFields & { emails: string[] };
export type PersonPatch = Partial<PersonFields> & { emails: string[] };

export type PeopleStore = {
  createPerson(data: PersonInsert): Promise<HrPerson>;
  updatePerson(id: number, patch: PersonPatch): Promise<HrPerson>;
  audit(e: AuditEntry): Promise<void>;
};

/**
 * 社員 CSV を取り込む。照合は ID → 職制ハブにひも付いた社員の主なアドレス → メール＋氏名 → 社員番号＋氏名 → 氏名（同名が 1 人だけのとき）の順。
 * 職制ハブにひも付いた社員の氏名・メールは変えない（メンバーが持つ）。職制ハブの雇用区分（社員・アルバイト・派遣・業務委託）が変わる行は取り込まない（社員のページで適用日と一緒に）。
 * employmentNow はメンバー id → 今日の雇用区分（無いメンバーは、雇用区分が変わる行を取り込まない）。
 * 空欄のセルは既存の値を消さない。変えた人ごとに変更履歴を残す。dryRun なら保存せずに件数だけ返す。
 */
export async function importPeople(
  rows: string[][],
  data: { people: HrPerson[]; employmentNow?: ReadonlyMap<number, EmploymentCategory> },
  opts: { dryRun: boolean },
  store: PeopleStore,
): Promise<ImportResult> {
  const h = headerMap(rows);
  if (!h || !h.map.has("name")) throw new CsvFormatError("見出しに「氏名」の列が見つかりません");
  const get = (r: string[], k: Key) => {
    const i = h.map.get(k);
    return i == null ? "" : (r[i] ?? "").trim();
  };
  const people = [...data.people];
  const byId = new Map(people.map((p) => [p.id, p]));
  const result: ImportResult = { created: 0, updated: 0, unchanged: 0, skipped: [], samples: [] };

  for (const [n, r] of rows.slice(h.start).entries()) {
    const name = get(r, "name").replace(/\u3000/g, " ");
    if (!name) continue;
    if (name.length > 40) {
      result.skipped.push(`${h.start + n + 1}行目: 氏名が長すぎます`);
      continue;
    }
    const email = get(r, "email").toLowerCase().match(/[\w.+-]+@[\w-]+(\.[\w-]+)+/)?.[0] ?? "";
    const statusText = get(r, "status");
    const fields: PersonFields = {
      name,
      nameKana: get(r, "nameKana").replace(/\u3000/g, " ") || undefined,
      company: get(r, "company") || undefined,
      department: get(r, "department") || undefined,
      employment: get(r, "employment") || undefined,
      employeeNo: get(r, "employeeNo").replace(/\.0$/, "") || undefined,
      email: email || undefined,
      status: statusText === "退職" ? "LEFT" : statusText ? "ACTIVE" : undefined,
      joinDate: toDate(get(r, "joinDate")) ?? undefined,
      leaveDate: toDate(get(r, "leaveDate")) ?? undefined,
      note: [get(r, "note"), statusText === "休職" ? "休職中" : ""].filter(Boolean).join(" ") || undefined,
    };
    const extra = get(r, "emails").toLowerCase().split(/[\s,、]+/).filter((e) => e.includes("@"));

    const id = Number(get(r, "id"));
    const sameName = (p: HrPerson) => normalizeName(p.name) === normalizeName(name);
    // 社員番号は会社ごとに振られていて重なり、メールも別人で同じものが入っていることがある。
    // どちらも氏名が一致したときだけ同じ人とみなす
    // 職制ハブにひも付いた社員の主なアドレスはメンバーのログインのメールなので、それだけで同じ人とみなす（氏名はメンバーの名前で、CSV と違うことがある）
    const target =
      (id ? byId.get(id) : undefined) ||
      (email ? people.find((p) => p.memberId !== null && p.email?.toLowerCase() === email) : undefined) ||
      (email ? people.find((p) => (p.emails.includes(email) || p.email === email) && sameName(p)) : undefined) ||
      (fields.employeeNo ? people.find((p) => p.employeeNo === fields.employeeNo && sameName(p)) : undefined) ||
      (() => {
        const same = people.filter(sameName);
        return same.length === 1 ? same[0] : undefined;
      })();

    if (!target) {
      result.created++;
      if (result.samples.length < 8) result.samples.push(`追加: ${name}`);
      if (!opts.dryRun) {
        const p = await store.createPerson({ ...fields, emails: [...new Set([...(email ? [email] : []), ...extra])] });
        people.push(p);
        await store.audit({ entity: "person", entityId: p.id, personId: p.id, action: "追加", summary: `社員を追加：${p.name}（CSV）` });
      }
      continue;
    }
    const line = h.start + n + 1;
    let changes = (Object.entries(fields) as [keyof PersonFields, string | Date | undefined][]).filter(([k, v]) => {
      if (v === undefined) return false;
      const cur = target[k];
      return cur instanceof Date ? cur.getTime() !== (v as Date).getTime() : cur !== v;
    });
    // 職制ハブにひも付いた社員：氏名・メールはメンバーが持つので変えない。職制ハブの雇用区分が変わるなら、その行は取り込まない（適用日が要る）
    if (target.memberId !== null) {
      const owned = changes.filter(([k]) => k === "name" || k === "email");
      if (owned.length) {
        changes = changes.filter(([k]) => k !== "name" && k !== "email");
        if (result.samples.length < 8) result.samples.push(`${line}行目: ${target.name} さんの氏名・メールは職制ハブのメンバーのまま（CSV の値は使いません）`);
      }
      // 今の区分が分からないときは、雇用区分が変わる行を取り込まない（社員とみなして通さない）
      const current = data.employmentNow?.get(target.memberId);
      const plan = current === undefined
        ? fields.employment !== undefined && fields.employment !== target.employment ? { kind: "unknown" } : { kind: "none" }
        : employmentChangePlan(target.employment, fields.employment, current);
      if (plan.kind !== "none") {
        result.skipped.push(`${line}行目: ${target.name} さんの雇用区分は社員のページで適用日と一緒に直してください`);
        continue;
      }
    }
    const emails = [...new Set([...target.emails, ...(email ? [email] : []), ...extra])];
    if (!changes.length && emails.length === target.emails.length) {
      result.unchanged++;
      continue;
    }
    result.updated++;
    const what = changes.map(([k]) => PEOPLE_COLUMNS.find((c) => c.key === k)?.label).join("・") || "アドレス";
    if (result.samples.length < 8) result.samples.push(`更新: ${target.name}（${what}）`);
    if (!opts.dryRun) {
      await store.updatePerson(target.id, { ...(Object.fromEntries(changes) as Partial<PersonFields>), emails });
      const statusChange = fields.status && fields.status !== target.status ? `・在籍状況を「${PERSON_STATUS_LABEL[fields.status]}」に` : "";
      await store.audit({ entity: "person", entityId: target.id, personId: target.id, action: "変更", summary: `${fields.name}：${what}を変更${statusChange}（CSV）` });
    }
  }
  return result;
}
