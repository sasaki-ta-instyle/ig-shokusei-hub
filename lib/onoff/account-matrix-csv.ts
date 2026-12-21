/**
 * 人ごとの表の CSV（ig-onoff の src/lib/account-matrix-csv.ts を移したもの。読み方は同じ）。
 */
import type { HrAccount, HrAccountStatus, HrPerson, HrService } from "@/db/schema";
import { normalizeName } from "./accounts";
import { cellLabel, type MatrixRow } from "./account-matrix";
import type { AccountInsert, AccountPatch } from "./accounts-csv";
import { normHeader as norm } from "./csv";
import { CsvFormatError, type AuditEntry } from "./types";

/** 人ごとの表 CSV の社員側の列。この後ろにサービスが 1 列ずつ並ぶ。 */
export const MATRIX_PERSON_COLUMNS = ["ID", "氏名", "フリガナ", "在籍状況", "所属会社", "所属・部署", "雇用区分", "メール", "アカウント数"];

export function matrixRows(services: Pick<HrService, "name">[], rows: MatrixRow[]) {
  return [
    [...MATRIX_PERSON_COLUMNS, ...services.map((s) => s.name)],
    ...rows.map(({ person: p, cells, total }) => [
      p.id,
      p.name,
      p.nameKana,
      p.status === "LEFT" ? "退職" : "在籍",
      p.company,
      p.department,
      p.employment,
      p.email,
      total,
      ...cells.map(cellLabel),
    ]),
  ];
}

/** セルの読み方。数字（2 以上）は「その数だけ持っている」で、表からは増減させない。 */
export type CellWant = { kind: "active" } | { kind: "stopped" } | { kind: "none" } | { kind: "count"; n: number } | { kind: "keep" };
export function readCell(v: string, blankIsNone: boolean): CellWant | null {
  const s = v.trim();
  if (!s) return blankIsNone ? { kind: "none" } : { kind: "keep" };
  if (/^[●○〇◯✓✔1１]$/.test(s) || s === "利用中") return { kind: "active" };
  if (s === "停止" || s === "停止中") return { kind: "stopped" };
  if (/^[×✕xX✗－-]$/.test(s) || s === "削除" || s === "削除済み" || s === "なし") return { kind: "none" };
  const n = Number(s.replace(/[０-９]/g, (d) => String.fromCharCode(d.charCodeAt(0) - 0xfee0)));
  if (Number.isInteger(n) && n >= 2) return { kind: "count", n };
  return null;
}

export type MatrixImportResult = { changed: number; unchanged: number; skipped: string[]; samples: string[] };

export type MatrixStore = {
  createAccount(data: AccountInsert): Promise<HrAccount>;
  updateAccount(id: number, patch: AccountPatch): Promise<HrAccount>;
  audit(e: AuditEntry): Promise<void>;
};

/**
 * 人ごとの表 CSV を取り込む。行 = 社員（ID → メール＋氏名 → 氏名が 1 人だけ、の順で探す。見つからない行は読み飛ばす）、
 * 列 = サービス（名前で探す）。セルが表す状態に台帳を合わせる:
 *  - ● … 利用中。無ければ作る（以前の削除済みがあれば利用中に戻す）。停止中なら利用中に
 *  - 停止 … 停止中。無ければ停止中で作る
 *  - 削除 / × … 残っているアカウントを削除済みに
 *  - 2 以上の数字 … 複数持っている（グループアドレスなど）。数が合わないときは知らせるだけ
 *  - 空欄 … 何もしない。blankIsNone なら「削除」と同じ
 * 社員の情報（氏名・所属など）の列は照合にだけ使い、書き換えない（社員一覧 CSV では personColumns に社員の列名を渡す）。
 * dryRun なら保存せずに件数だけ返す。
 */
export async function importAccountMatrix(
  rows: string[][],
  data: { services: HrService[]; people: HrPerson[]; accounts: HrAccount[] },
  opts: { dryRun: boolean; blankIsNone: boolean; personColumns?: string[]; today: Date },
  store: MatrixStore,
): Promise<MatrixImportResult> {
  const hIdx = rows.findIndex((r) => r.some((c) => norm(c) === "氏名"));
  if (hIdx < 0) throw new CsvFormatError("見出しに「氏名」の列が見つかりません");
  const header = rows[hIdx].map(norm);
  const col = (label: string) => header.indexOf(norm(label));
  const [idCol, nameCol, mailCol] = [col("ID"), col("氏名"), col("メール")];

  const { services, people } = data;
  const serviceCols = header
    .map((h, i) => ({ i, service: services.find((s) => norm(s.name) === h) }))
    .filter((x): x is { i: number; service: HrService } => !!x.service);
  if (!serviceCols.length) throw new CsvFormatError("見出しにサービスの列が見つかりません（サービス名をそのまま見出しにしてください）");

  const result: MatrixImportResult = { changed: 0, unchanged: 0, skipped: [], samples: [] };
  const note = (s: string) => {
    if (result.samples.length < 12) result.samples.push(s);
  };
  const known = new Set([...MATRIX_PERSON_COLUMNS, ...(opts.personColumns ?? [])].map(norm).concat(""));
  const unknownCols = header.filter((h, i) => !known.has(h) && !serviceCols.some((c) => c.i === i));
  if (unknownCols.length) note(`サービスに無い列は読み飛ばしました（${unknownCols.join("・")}）`);

  const byId = new Map(people.map((p) => [p.id, p]));
  const serviceIds = new Set(serviceCols.map((c) => c.service.id));
  const accounts = data.accounts.filter((a) => serviceIds.has(a.serviceId)).map((a) => ({ ...a }));
  const today = opts.today;

  const findPerson = (r: string[]): HrPerson | undefined => {
    const id = idCol >= 0 ? Number(r[idCol]) : 0;
    if (id && byId.has(id)) return byId.get(id);
    const name = nameCol >= 0 ? (r[nameCol] ?? "").trim() : "";
    if (!name) return undefined;
    const email = mailCol >= 0 ? (r[mailCol] ?? "").trim().toLowerCase() : "";
    const same = people.filter((p) => normalizeName(p.name) === normalizeName(name));
    const byMail = email ? same.filter((p) => p.email === email || p.emails.includes(email)) : [];
    if (byMail.length === 1) return byMail[0];
    return same.length === 1 ? same[0] : undefined;
  };

  const log = (p: HrPerson, serviceId: number, action: string, summary: string, entityId?: number) =>
    store.audit({ entity: "account", entityId, personId: p.id, serviceId, action, summary: `${summary}（CSV）` });

  for (const [n, r] of rows.slice(hIdx + 1).entries()) {
    const line = `${hIdx + n + 2}行目`;
    if (r.every((c) => !c.trim())) continue;
    const p = findPerson(r);
    if (!p) {
      result.skipped.push(`${line}: 社員「${(r[nameCol] ?? "").trim()}」が見つからないか、同じ名前の人が複数います（ID の列を残してください）`);
      continue;
    }
    for (const { i, service: s } of serviceCols) {
      const want = readCell(r[i] ?? "", opts.blankIsNone);
      if (!want) {
        result.skipped.push(`${line} ${s.name}: 「${r[i]}」が読めません（● / 停止 / 削除 / 空欄）`);
        continue;
      }
      if (want.kind === "keep") continue;
      const mine = accounts.filter((a) => a.serviceId === s.id && a.personId === p.id);
      const live = mine.filter((a) => a.status !== "DELETED");
      const label = `${p.name} の ${s.name}`;

      if (want.kind === "count") {
        if (live.length !== want.n) note(`${line}: ${label} は表で ${want.n} 件、台帳で ${live.length} 件です。数の増減はサービスごとの一覧で直してください`);
        else result.unchanged++;
        continue;
      }

      if (want.kind === "none") {
        if (!live.length) {
          result.unchanged++;
          continue;
        }
        result.changed++;
        note(`削除済みに: ${label}${live.length > 1 ? `（${live.length} 件）` : ""}`);
        if (!opts.dryRun) {
          for (const a of live) {
            await store.updateAccount(a.id, { status: "DELETED", endedAt: a.endedAt ?? today });
            await log(p, s.id, "削除済みに", `${label}：${a.status === "STOPPED" ? "停止中" : "利用中"} → 削除済み`, a.id);
            a.status = "DELETED";
          }
        }
        continue;
      }

      const status: HrAccountStatus = want.kind === "active" ? "ACTIVE" : "STOPPED";
      const ja = status === "ACTIVE" ? "利用中" : "停止中";
      // ● は「1 件でも利用中なら」そのまま、停止 は「すべて停止中なら」そのまま（出力時の表示と同じ判定）
      const ok = status === "ACTIVE" ? live.some((a) => a.status === "ACTIVE") : live.length > 0 && live.every((a) => a.status === "STOPPED");
      if (ok) {
        result.unchanged++;
        continue;
      }
      result.changed++;
      if (live.length) {
        const targets = live.filter((a) => a.status !== status);
        note(`${ja}に: ${label}${targets.length > 1 ? `（${targets.length} 件）` : ""}`);
        if (!opts.dryRun) {
          for (const a of targets) {
            await store.updateAccount(a.id, { status });
            await log(p, s.id, `${ja}に`, `${label}：${a.status === "ACTIVE" ? "利用中" : "停止中"} → ${ja}`, a.id);
            a.status = status;
          }
        }
        continue;
      }
      const revived = [...mine].sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())[0];
      note(`${revived ? `${ja}に戻す` : `追加（${ja}）`}: ${label}`);
      if (opts.dryRun) continue;
      if (revived) {
        await store.updateAccount(revived.id, { status, endedAt: null });
        revived.status = status;
        await log(p, s.id, `${ja}に`, `${label}：削除済み → ${ja}`, revived.id);
      } else {
        const a = await store.createAccount({
          serviceId: s.id,
          personId: p.id,
          displayName: p.name,
          loginId: p.email,
          status,
          startedAt: today,
          endedAt: null,
          attrs: {},
          note: null,
        });
        accounts.push({ ...a });
        await log(p, s.id, "作成", `${label} アカウントを追加`, a.id);
      }
    }
  }
  return result;
}
