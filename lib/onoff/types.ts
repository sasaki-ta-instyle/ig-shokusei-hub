/**
 * 入退社の純関数どうしで共有する形。DB に書く処理（取り込みの保存・履歴）は呼び出し側が渡す（lib/onoff/store.ts）。
 * 取り込みの関数は dryRun のときは書き込みを 1 回も呼ばない。
 */

/** 変更履歴 1 行（hr_audit_logs。操作者は書き込み側が付ける）。 */
export type AuditEntry = {
  entity: "account" | "service" | "person" | "asset" | "task" | "case" | "intake" | "template" | "team" | "intakeLink";
  entityId?: number | null;
  personId?: number | null;
  serviceId?: number | null;
  action: string;
  summary: string;
};

/** 取り込みの結果（画面にそのまま出す）。 */
export type ImportResult = { created: number; updated: number; unchanged: number; skipped: string[]; samples: string[] };

/** CSV の形が読めない（見出しが無い・種別の指定が要る など）。文言はそのまま利用者に出す。 */
export class CsvFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CsvFormatError";
  }
}
