/**
 * メンバーを読むときの範囲（drizzle の where の部品）。外部の人（members.is_external）を社員の集計に入れないための 1 か所。
 *
 * - activeEmployees()：在籍中の社員（アーカイブしていない・外部でない）。メンバー一覧・360・目標・PL・台帳・通知・組織図の結びつけ・
 *   担当や上長の候補など「社員の集計」はこれで読む
 * - employeesOnly()：外部でない（アーカイブは問わない）。アーカイブ済みも含めて社員だけを読むとき
 * - loginableMembers(today)：ログイン・セッションを通してよい人（アーカイブしていない・社員か、期限内の外部の人）。lib/external.ts の loginAllowed と同じ線
 *
 * 外部の人がプロジェクトのメンバー・担当として付いている表示（名前と「外部」バッジ）は、この範囲を使わずに読む。
 */
import { and, eq, gte, isNull, or, type SQL } from "drizzle-orm";
import * as schema from "@/db/schema";

export function employeesOnly(): SQL {
  return eq(schema.members.isExternal, false);
}

export function activeEmployees(): SQL {
  return and(isNull(schema.members.archivedAt), eq(schema.members.isExternal, false))!;
}

/** today は日本時間の 'YYYY-MM-DD'（lib/dates の todayIso）。 */
export function loginableMembers(today: string): SQL {
  return and(
    isNull(schema.members.archivedAt),
    or(eq(schema.members.isExternal, false), isNull(schema.members.externalExpiresOn), gte(schema.members.externalExpiresOn, today)),
  )!;
}
