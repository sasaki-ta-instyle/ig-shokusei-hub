/**
 * メンバー台帳の CSV（GET /admin/members/csv）。取り込みと同じ見出しで、在籍中の全員を出す。
 * 書き換えてそのまま 管理 → メンバー の CSV 取り込みに戻せる（雛形を兼ねる）。
 * 入社日・生年月日・MBTI はタレントを入力できる人にだけ出す。グレード・報酬・手当は履歴なので空（入れたい行だけ書く）。
 */
import { asc, isNull } from "drizzle-orm";
import { db, schema } from "@/db/client";
import { assertCan } from "@/lib/authz";
import { csvResponse, type CsvCell } from "@/lib/csv";
import { todayIso } from "@/lib/dates";
import { MEMBER_CSV_HEADER } from "@/lib/members/csv-import";
import { requireActor } from "@/lib/session";
import { canEditTalent } from "@/lib/talent/access";

export async function GET() {
  const actor = await requireActor();
  assertCan(actor, "master.edit", null);
  const talent = canEditTalent(actor);
  const [members, extras, shokusei] = await Promise.all([
    db.select().from(schema.members).where(isNull(schema.members.archivedAt)).orderBy(asc(schema.members.sortOrder), asc(schema.members.id)),
    db.select().from(schema.memberShokusei),
    db.select({ id: schema.shokusei.id, code: schema.shokusei.code }).from(schema.shokusei),
  ]);
  const code = (id: number | null) => shokusei.find((s) => s.id === id)?.code ?? "";
  const leadOf = (id: number | null) => {
    const m = members.find((x) => x.id === id);
    return m ? (m.email ?? m.name) : "";
  };
  const rows: CsvCell[][] = [[...MEMBER_CSV_HEADER]];
  for (const m of members) {
    rows.push([
      m.name,
      m.email ?? "",
      m.role,
      m.isAdmin ? 1 : 0,
      code(m.primaryShokuseiId),
      extras
        .filter((x) => x.memberId === m.id && x.shokuseiId !== m.primaryShokuseiId)
        .map((x) => code(x.shokuseiId))
        .join(";"),
      leadOf(m.leadMemberId),
      talent ? (m.hireDate ?? "") : "",
      talent ? (m.birthDate ?? "") : "",
      talent ? (m.mbti ?? "") : "",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
    ]);
  }
  return csvResponse(rows, `members_${todayIso()}.csv`);
}
