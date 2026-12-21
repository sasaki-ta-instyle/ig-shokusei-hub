/**
 * アカウント一覧 CSV の書き出しと取り込み（ig-onoff の src/lib/accounts-csv.ts を移したもの。判定は同じ）。
 * 取り込みは台帳の今の中身（services / people / accounts）を受け取り、保存は store を通す（dryRun なら呼ばない）。
 */
import type { HrAccount, HrAccountStatus, HrPerson, HrService } from "@/db/schema";
import { attrsOf, normalizeName, serviceFields, type Attrs, type FieldDef } from "./accounts";
import { normHeader as norm } from "./csv";
import { isoDate, parseLooseDate as toDate, sameDate } from "./dates";
import { CsvFormatError, type AuditEntry, type ImportResult } from "./types";

/** アカウント一覧 CSV の列。出力はこの順。取り込みは見出しの名前で読む。 */
export const ACCOUNT_COLUMNS = [
  { key: "id", label: "ID", aliases: [] },
  { key: "service", label: "サービス", aliases: ["サービス名"] },
  { key: "person", label: "社員", aliases: ["氏名", "社員名"] },
  { key: "personStatus", label: "社員の在籍状況", aliases: [] }, // 出力のみ（取り込みでは読まない）
  { key: "displayName", label: "表示名", aliases: ["名前"] },
  { key: "loginId", label: "メール / ID", aliases: ["メール", "メールアドレス", "ID / メール", "ログインID", "ユーザーID"] },
  { key: "status", label: "状態", aliases: ["ステータス"] },
  { key: "startedAt", label: "開始日", aliases: ["作成日"] },
  { key: "endedAt", label: "終了日", aliases: ["削除日"] },
  { key: "attrs", label: "サービス固有の項目", aliases: [] },
  { key: "note", label: "メモ", aliases: ["備考"] },
] as const;
type Key = (typeof ACCOUNT_COLUMNS)[number]["key"];

const STATUS_LABEL: Record<HrAccountStatus, string> = { ACTIVE: "利用中", STOPPED: "停止中", DELETED: "削除済み" };
const STATUSES = Object.keys(STATUS_LABEL) as HrAccountStatus[];

/**
 * CSV 用の「項目名：値 / 項目名：値」。複数選択は「、」でつなぐ
 * （画面の attrSummary は「・」だが、「人事・労務」「【P】紙・TV」のように値に「・」が入るため）。
 */
function attrCsv(fields: FieldDef[], attrs: Attrs) {
  return fields
    .map((f) => {
      const v = Object.hasOwn(attrs, f.key) ? attrs[f.key] : undefined;
      const text = Array.isArray(v) ? v.join("、") : (v ?? "");
      return text ? `${f.label}：${text}` : "";
    })
    .filter(Boolean)
    .join(" / ");
}

export type AccountWithRefs = HrAccount & { service: HrService; person: Pick<HrPerson, "name" | "status"> | null };

export function accountRows(accounts: AccountWithRefs[]) {
  return [
    ACCOUNT_COLUMNS.map((c) => c.label),
    ...accounts.map((a) => [
      a.id,
      a.service.name,
      a.person?.name,
      a.person ? (a.person.status === "LEFT" ? "退職" : "在籍") : "",
      a.displayName,
      a.loginId,
      STATUS_LABEL[a.status],
      isoDate(a.startedAt),
      isoDate(a.endedAt),
      attrCsv(serviceFields(a.service), attrsOf(a)),
      a.note,
    ]),
  ];
}

/** 見出し行（「サービス」か「表示名」を含む行）を探して、列番号を引く。 */
function headerMap(rows: string[][]) {
  const idx = rows.findIndex((r) => r.some((c) => ["サービス", "サービス名", "表示名"].includes(norm(c))));
  if (idx < 0) return null;
  const map = new Map<Key, number>();
  rows[idx].forEach((h, i) => {
    const n = norm(h);
    const col = ACCOUNT_COLUMNS.find((c) => norm(c.label) === n || (c.aliases as readonly string[]).some((a) => norm(a) === n));
    if (col && !map.has(col.key)) map.set(col.key, i);
  });
  return { start: idx + 1, map };
}

/** 「項目名：値 / 項目名：値」を読む（attrCsv と同じ形。複数選択は「、」区切り）。知らない項目名は返す。 */
export function parseAttrs(fields: FieldDef[], text: string): { attrs: Attrs; unknown: string[] } {
  const attrs: Attrs = {};
  const unknown: string[] = [];
  // 区切りは前後に空白のある「 / 」だけ（値の中の「IG_Creative/PR」などは切らない）
  for (const part of text.split(/\s+\/\s+/).map((x) => x.trim()).filter(Boolean)) {
    const m = part.match(/^(.+?)[：:]\s*(.*)$/);
    const f = m && fields.find((x) => norm(x.label) === norm(m[1]));
    if (!m || !f) {
      unknown.push(m ? m[1] : part);
      continue;
    }
    const v = m[2].trim();
    if (!v) continue;
    attrs[f.key] = f.type === "multi" ? v.split(/[、,]/).map((s) => s.trim()).filter(Boolean) : v;
  }
  return { attrs, unknown };
}

const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export type AccountInsert = {
  serviceId: number;
  personId: number | null;
  displayName: string;
  loginId: string | null;
  status: HrAccountStatus;
  startedAt: Date | null;
  endedAt: Date | null;
  attrs: Attrs;
  note: string | null;
};
export type AccountPatch = Partial<Omit<AccountInsert, "serviceId">>;

export type AccountStore = {
  createAccount(data: AccountInsert): Promise<HrAccount>;
  updateAccount(id: number, patch: AccountPatch): Promise<HrAccount>;
  audit(e: AuditEntry): Promise<void>;
};

const PATCH_LABEL: Record<keyof AccountPatch, string> = {
  personId: "社員",
  displayName: "表示名",
  loginId: "メール / ID",
  status: "状態",
  startedAt: "開始日",
  endedAt: "終了日",
  attrs: "固有の項目",
  note: "メモ",
};

/**
 * アカウント CSV を取り込む。サービスは名前で引く（無いサービスの行は読み飛ばす。サービスの追加は画面から）。
 * 照合は ID → 同じサービスのメール / ID → 同じサービスの同じ社員 → 同じサービスの表示名。候補が複数なら固有の項目で絞り、
 * それでも決まらない行は読み飛ばす。どれにも当たらなければ新しく追加する。空欄のセルは既存の値を消さない。
 * onlyServiceId を渡すとそのサービスの行だけを読む（サービス列が無くてもよい）。dryRun なら保存せずに件数だけ返す。
 */
export async function importAccounts(
  rows: string[][],
  data: { services: HrService[]; people: HrPerson[]; accounts: HrAccount[] },
  opts: { dryRun: boolean; onlyServiceId?: number; today: Date },
  store: AccountStore,
): Promise<ImportResult> {
  const h = headerMap(rows);
  if (!h) throw new CsvFormatError("見出しに「サービス」か「表示名」の列が見つかりません");
  if (!h.map.has("service") && !opts.onlyServiceId) throw new CsvFormatError("見出しに「サービス」の列が見つかりません");
  const get = (r: string[], k: Key) => {
    const i = h.map.get(k);
    return i == null ? "" : (r[i] ?? "").trim();
  };

  const { services, people } = data;
  const accounts = [...data.accounts];
  const byId = new Map(accounts.map((a) => [a.id, a]));
  const today = opts.today;
  const result: ImportResult = { created: 0, updated: 0, unchanged: 0, skipped: [], samples: [] };
  const note = (s: string) => {
    if (result.samples.length < 10) result.samples.push(s);
  };

  /** 社員欄の名前（とメール）から社員を 1 人に絞る。絞れなければ null。 */
  const findPerson = (name: string, email: string) => {
    const same = people.filter((p) => normalizeName(p.name) === normalizeName(name));
    if (same.length <= 1) return same[0] ?? null;
    const byMail = same.filter((p) => email && (p.email === email || p.emails.includes(email)));
    if (byMail.length === 1) return byMail[0];
    const active = same.filter((p) => p.status === "ACTIVE");
    return active.length === 1 ? active[0] : null;
  };

  for (const [n, r] of rows.slice(h.start).entries()) {
    const line = `${h.start + n + 1}行目`;
    if (r.every((c) => !c.trim())) continue;

    const serviceName = get(r, "service");
    const service = serviceName
      ? services.find((s) => norm(s.name) === norm(serviceName))
      : services.find((s) => s.id === opts.onlyServiceId);
    if (!service) {
      result.skipped.push(`${line}: サービス「${serviceName}」が登録されていません`);
      continue;
    }
    if (opts.onlyServiceId && service.id !== opts.onlyServiceId) continue;

    const personName = get(r, "person");
    const loginId = get(r, "loginId");
    const email = loginId.toLowerCase().match(/[\w.+-]+@[\w-]+(\.[\w-]+)+/)?.[0] ?? "";
    const person = personName ? findPerson(personName, email) : null;

    const statusText = get(r, "status");
    const status = STATUSES.find((k) => STATUS_LABEL[k] === statusText);
    if (statusText && !status) {
      result.skipped.push(`${line}: 状態「${statusText}」が読めません（利用中 / 停止中 / 削除済み）`);
      continue;
    }
    const fields = serviceFields(service);
    const parsed = parseAttrs(fields, get(r, "attrs"));
    if (parsed.unknown.length) note(`${line}: ${service.name} に無い項目は読み飛ばしました（${parsed.unknown.join("・")}）`);

    const inService = accounts.filter((a) => a.serviceId === service.id);
    const id = Number(get(r, "id"));
    const displayName = get(r, "displayName");
    // 同じ人が同じサービスに複数持つこと（グループアドレスなど）があるので、候補が複数なら固有の項目が合うものに絞る
    const fits = (a: HrAccount) => Object.entries(parsed.attrs).every(([k, v]) => sameJson(attrsOf(a)[k], v));
    let ambiguous = false;
    const pick = (xs: HrAccount[]) => {
      if (xs.length <= 1) return xs[0];
      const narrowed = Object.keys(parsed.attrs).length ? xs.filter(fits) : [];
      if (narrowed.length === 1) return narrowed[0];
      ambiguous = true;
      return undefined;
    };
    const target =
      (id ? byId.get(id) : undefined) ||
      (loginId ? pick(inService.filter((a) => a.loginId?.toLowerCase() === loginId.toLowerCase())) : undefined) ||
      (person ? pick(inService.filter((a) => a.personId === person.id)) : undefined) ||
      (displayName ? pick(inService.filter((a) => normalizeName(a.displayName) === normalizeName(displayName))) : undefined);
    if (!target && ambiguous) {
      result.skipped.push(`${line}: ${service.name} に当てはまるアカウントが複数あり、どれか決められません（ID の列を残してください）`);
      continue;
    }
    if (target && target.serviceId !== service.id) {
      result.skipped.push(`${line}: ID ${id} は ${services.find((s) => s.id === target.serviceId)?.name} のアカウントです（サービス欄と合いません）`);
      continue;
    }

    // 同名の社員がいて絞れないとき。今つながっている社員と同じ名前なら、そのままにするので知らせない
    const linked = target?.personId ? people.find((p) => p.id === target.personId) : null;
    if (personName && !person && normalizeName(linked?.name ?? "") !== normalizeName(personName)) {
      note(`${line}: 社員「${personName}」を 1 人に絞れなかったので、社員にはつなげません`);
    }

    const startedAt = toDate(get(r, "startedAt"));
    const endedAt = toDate(get(r, "endedAt"));
    const memo = get(r, "note");

    if (!target) {
      const name = displayName || person?.name || personName || loginId;
      if (!name) {
        result.skipped.push(`${line}: 社員・表示名・メール / ID のどれかを入れてください`);
        continue;
      }
      const s = status ?? "ACTIVE";
      const insert: AccountInsert = {
        serviceId: service.id,
        personId: person?.id ?? null,
        displayName: name,
        loginId: loginId || person?.email || null,
        status: s,
        startedAt,
        endedAt: endedAt ?? (s === "DELETED" ? today : null),
        attrs: parsed.attrs,
        note: memo || null,
      };
      result.created++;
      note(`追加: ${name} の ${service.name}`);
      if (!opts.dryRun) {
        const a = await store.createAccount(insert);
        accounts.push(a);
        await store.audit({ entity: "account", entityId: a.id, personId: a.personId, serviceId: service.id, action: "作成", summary: `${a.displayName} の ${service.name} アカウントを追加（CSV）` });
      }
      continue;
    }

    const next: AccountPatch = {};
    if (person && person.id !== target.personId) next.personId = person.id;
    if (displayName && displayName !== target.displayName) next.displayName = displayName;
    if (loginId && loginId !== target.loginId) next.loginId = loginId;
    if (status && status !== target.status) {
      next.status = status;
      if (status === "DELETED" && !target.endedAt && !endedAt) next.endedAt = today;
      if (status !== "DELETED" && target.status === "DELETED" && !endedAt) next.endedAt = null;
    }
    if (startedAt && !sameDate(startedAt, target.startedAt)) next.startedAt = startedAt;
    if (endedAt && !sameDate(endedAt, target.endedAt)) next.endedAt = endedAt;
    const attrs = { ...attrsOf(target), ...parsed.attrs };
    if (!sameJson(attrs, attrsOf(target))) next.attrs = attrs;
    if (memo && memo !== target.note) next.note = memo;

    const keys = Object.keys(next) as (keyof AccountPatch)[];
    if (!keys.length) {
      result.unchanged++;
      continue;
    }
    result.updated++;
    const what = [...new Set(keys.map((k) => PATCH_LABEL[k]))].join("・");
    note(`更新: ${target.displayName} の ${service.name}（${what}${next.status ? `：${STATUS_LABEL[target.status]} → ${STATUS_LABEL[next.status]}` : ""}）`);
    if (!opts.dryRun) {
      const a = await store.updateAccount(target.id, next);
      Object.assign(target, a);
      await store.audit({
        entity: "account",
        entityId: a.id,
        personId: a.personId,
        serviceId: service.id,
        action: next.status ? `${STATUS_LABEL[next.status]}に` : "変更",
        summary: `${a.displayName} の ${service.name}：${what}を変更（CSV）`,
      });
    }
  }
  return result;
}
