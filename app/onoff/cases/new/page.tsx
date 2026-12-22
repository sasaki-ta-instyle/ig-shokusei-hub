/**
 * 入社・退職を登録（ig-onoff の /cases/new）。?kind=LEAVE&person=<社員 id> で社員のページから退職を始められる。
 * 入社でも職制ハブにいる人（?person=<社員 id>）を選べる。作るアカウントの既定は lib/onoff/infra-load.ts の loadJoinDefaults。
 */
import { asc, eq, sql } from "drizzle-orm";
import { db, schema } from "@/db/client";
import { Card, PageHeader } from "@/components/ui";
import { loadAccountSets, loadCreatableServices } from "@/lib/onoff/case-queries";
import { loadJoinDefaults } from "@/lib/onoff/infra-load";
import { CaseForm } from "../../_components/CaseForm";
import { EMPTY_CASE } from "../../_components/case-form-values";
import { requireOnoffPage } from "../../_lib/guard";
import { createCase } from "../actions";

export default async function OnoffNewCasePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireOnoffPage();
  const sp = await searchParams;
  const kind = sp.kind === "LEAVE" ? "LEAVE" : "JOIN";
  const personId = typeof sp.person === "string" && /^\d{1,9}$/.test(sp.person) ? Number(sp.person) : undefined;
  const P = schema.hrPeople;
  const [services, sets, joinData, people] = await Promise.all([
    loadCreatableServices(),
    loadAccountSets(),
    loadJoinDefaults(db),
    db
      .select({ id: P.id, name: P.name, nameKana: P.nameKana, company: P.company, department: P.department, employment: P.employment })
      .from(P)
      .where(eq(P.status, "ACTIVE"))
      .orderBy(sql`${P.company} asc nulls last`, sql`${P.nameKana} asc nulls last`, asc(P.id)),
  ]);
  return (
    <>
      <PageHeader
        eyebrow="NEW CASE"
        title="入社・退職を登録"
        description="登録すると、雇用区分と所属会社に合った手順が期日つきで並びます。期日は入社日・最終出勤日・退職日から自動で計算します。"
      />
      <Card className="max-w-4xl">
        <CaseForm
          action={createCase}
          initial={{ ...EMPTY_CASE, kind }}
          submitLabel="登録して手順を作る"
          kindEditable
          people={people}
          initialPersonId={personId}
          services={services}
          sets={sets}
          joinData={joinData}
        />
      </Card>
    </>
  );
}
