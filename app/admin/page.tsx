/**
 * /admin マスタ（spec §5）：期 / 職制と単価 / 会社と売上予算 / 会社 × 職制の比率 / 業態比率 / 担当表 / メンバー / 勤務ルール / 1 人あたりの費用 / タレント
 * 勤務ルール（時給と残業の割増の元）は管理者だけ（master.edit）にタブを出す。
 * admin は編集、chief は閲覧のみ、それ以外は 403。保存は ./actions.ts（毎回 assertCan）。
 * タレント（指標の定義・CSV 取り込み）は人事のデータなので、編集できる人（lib/talent/access の canEditTalent）にだけタブを出す。保存は ./talent-actions.ts。
 * 組織図（読み込み元の設定と読み直し）は管理者だけ（master.edit）にタブを出す。保存は ./org-actions.ts。
 * 360度評価（期の運用）は lib/talent/access の canAdminR360（r360.admin）の人にだけタブを出す。保存は ./r360-actions.ts。
 * タブ・期は URL（?tab= / ?period= / 360度評価の期は ?cycle=）に持つ。
 */
import { SHOW_GENERAL_RATIO } from "@/lib/general-ratio";
import { asc, isNotNull } from "drizzle-orm";
import { DownloadSimple } from "@phosphor-icons/react/dist/ssr";
import { db, schema } from "@/db/client";
import { Badge, PageHeader, Tabs } from "@/components/ui";
import { assertCan, can } from "@/lib/authz";
import { requireActorPage } from "@/lib/session";
import { withBasePath } from "@/lib/base-path";
import { AssignmentsTab } from "./tabs/AssignmentsTab";
import { CompaniesTab } from "./tabs/CompaniesTab";
import { CompanyRatiosTab } from "./tabs/CompanyRatiosTab";
import { MembersTab } from "./tabs/MembersTab";
import { PeriodsTab } from "./tabs/PeriodsTab";
import { RatiosTab } from "./tabs/RatiosTab";
import { ShokuseiTab } from "./tabs/ShokuseiTab";
import { TalentTab } from "./tabs/TalentTab";
import { WorkRulesTab } from "./tabs/WorkRulesTab";
import { PerHeadCostsTab } from "./tabs/PerHeadCostsTab";
import { R360Tab } from "./tabs/R360Tab";
import { OrgChartTab } from "./tabs/OrgChartTab";
import { canAdminR360, canEditTalent } from "@/lib/talent/access";
import { companiesWithSheet } from "@/lib/sheets/queries";
import { loadMembersSorted, loadPeriodsSorted } from "./_lib/sorting";
import { loadEmploymentRows } from "@/lib/members/employment";
import { employmentOn, gradeOn } from "@/lib/pl/wage";
import { isPayUndisclosed } from "@/lib/talent/grades";
import { todayIso } from "@/lib/dates";

const ALL_TABS = [
  { key: "periods", label: "期" },
  { key: "shokusei", label: "職制と社内外注の単価" },
  { key: "companies", label: "会社と売上予算" },
  { key: "companyRatios", label: "会社 × 職制の比率" },
  { key: "ratios", label: "業態比率" },
  { key: "assignments", label: "担当表" },
  { key: "members", label: "メンバー" },
  { key: "workRules", label: "勤務ルール" },
  { key: "perHead", label: "1 人あたりの費用" },
  { key: "talent", label: "タレント" },
  { key: "r360", label: "360度評価" },
  { key: "org", label: "組織図" },
] as const;
type TabKey = (typeof ALL_TABS)[number]["key"];
// 業態比率は一般比率の入力なので、一般比率を出さない設定（lib/general-ratio.ts）のときはタブごと外す
const TABS = ALL_TABS.filter((t) => SHOW_GENERAL_RATIO || t.key !== "ratios");
const PERIOD_TABS: ReadonlySet<TabKey> = new Set(["shokusei", "companies", "companyRatios", "ratios", "assignments"]);

function hrefOf(tab: TabKey, periodId: number | null) {
  const q = new URLSearchParams({ tab });
  if (periodId !== null && PERIOD_TABS.has(tab)) q.set("period", String(periodId));
  return `/admin?${q.toString()}`;
}

export default async function AdminPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string | string[]; period?: string | string[]; cycle?: string | string[] }>;
}) {
  const actor = await requireActorPage();
  assertCan(actor, "master.view", null);
  const readOnly = !can(actor, "master.edit", null);
  const canDelete = can(actor, "archive.delete", null);
  const talentEditable = canEditTalent(actor);
  const r360Admin = canAdminR360(actor);
  const tabs = TABS.filter(
    (t) => (t.key !== "talent" || talentEditable) && (t.key !== "r360" || r360Admin) && (t.key !== "workRules" || !readOnly) && (t.key !== "org" || !readOnly),
  );

  const sp = await searchParams;
  const tabParam = typeof sp.tab === "string" ? sp.tab : "periods";
  const tab: TabKey = tabs.some((t) => t.key === tabParam) ? (tabParam as TabKey) : "periods";

  const periods = await db.select().from(schema.periods).orderBy(asc(schema.periods.startDate));
  const periodParam = typeof sp.period === "string" && /^\d{1,9}$/.test(sp.period) ? Number(sp.period) : null;
  const period =
    periods.find((p) => p.id === periodParam) ?? periods.find((p) => p.isCurrent) ?? periods[periods.length - 1] ?? null;

  return (
    <>
      <PageHeader
        eyebrow="ADMIN"
        title="管理"
        description="期・職制・会社・比率・担当表・メンバー（とタレントの指標）のマスタです。比率・単価・予算は仮の数字から始めています。"
        actions={
          <>
            <Badge tone="warning">数字は仮</Badge>
            {readOnly ? <Badge>閲覧のみ</Badge> : null}
          </>
        }
      />

      <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <Tabs
          ariaLabel="マスタの種類"
          active={tab}
          items={tabs.map((t) => ({ key: t.key, label: t.label, href: hrefOf(t.key, period?.id ?? null) }))}
        />
        {PERIOD_TABS.has(tab) && periods.length > 0 ? (
          <Tabs
            ariaLabel="期"
            active={String(period?.id ?? "")}
            items={periods.map((p) => ({ key: String(p.id), label: p.label, href: `/admin?tab=${tab}&period=${p.id}` }))}
          />
        ) : null}
      </div>

      {readOnly ? null : (
        <div className="mb-6 flex flex-wrap items-center gap-4">
          <a href={withBasePath("/admin/export")} className="btn btn-secondary btn-sm" download>
            <DownloadSimple size={16} />
            全データを CSV で書き出す（zip）
          </a>
          <p className="text-sm text-muted">
            表ごとの CSV を zip でまとめます。期末の記録や中身の確認に使います。パスワードなどは入りません。
          </p>
        </div>
      )}

      {tab === "periods" ? <PeriodsTabLoader readOnly={readOnly} /> : null}
      {PERIOD_TABS.has(tab) && !period ? (
        <p className="text-muted">先に「期」タブで期を作ってください。</p>
      ) : null}
      {tab === "shokusei" && period ? <ShokuseiTab periodId={period.id} readOnly={readOnly} canDelete={canDelete} /> : null}
      {tab === "companies" && period ? <CompaniesTab periodId={period.id} readOnly={readOnly} canDelete={canDelete} /> : null}
      {tab === "companyRatios" && period ? <CompanyRatiosTab periodId={period.id} readOnly={readOnly} /> : null}
      {tab === "ratios" && period ? <RatiosTab periodId={period.id} readOnly={readOnly} /> : null}
      {tab === "assignments" && period ? <AssignmentsTab periodId={period.id} readOnly={readOnly} /> : null}
      {tab === "members" ? <MembersTabLoader readOnly={readOnly} canDelete={canDelete} selfId={actor.id} /> : null}
      {tab === "workRules" && !readOnly ? <WorkRulesTab /> : null}
      {tab === "org" && !readOnly ? <OrgChartTab /> : null}
      {tab === "perHead" ? <PerHeadCostsTab readOnly={readOnly} /> : null}
      {tab === "talent" && talentEditable ? <TalentTab canDelete={canDelete} /> : null}
      {tab === "r360" && r360Admin ? (
        <R360Tab cycleParam={typeof sp.cycle === "string" && /^\d{1,9}$/.test(sp.cycle) ? Number(sp.cycle) : null} />
      ) : null}
    </>
  );
}

async function PeriodsTabLoader({ readOnly }: { readOnly: boolean }) {
  const { rows, sort } = await loadPeriodsSorted();
  return <PeriodsTab periods={rows} sort={sort} readOnly={readOnly} />;
}

async function MembersTabLoader({ readOnly, canDelete, selfId }: { readOnly: boolean; canDelete: boolean; selfId: number }) {
  const { rows: members, shokusei, sort } = await loadMembersSorted();
  const employment = await loadEmploymentRows(members.map((m) => m.id));
  // 今日のグレードが I の人は「社長」と出す（人件費ではなく経費で持つ人。lib/master-labels の personKindLabel）
  const gradeRows = await db
    .select({ memberId: schema.gradeChanges.memberId, effectiveOn: schema.gradeChanges.effectiveOn, grade: schema.gradeChanges.grade })
    .from(schema.gradeChanges);
  const gradesOf = (id: number) => gradeRows.filter((g) => g.memberId === id);
  // 入退社の社員（入社日・雇用区分の持ち主）。在籍中のメンバーにはいつも 1 人いる
  const personOf = new Map(
    (await db.select({ id: schema.hrPeople.id, memberId: schema.hrPeople.memberId }).from(schema.hrPeople).where(isNotNull(schema.hrPeople.memberId))).map(
      (p) => [p.memberId!, p.id],
    ),
  );
  const today = todayIso();
  // 外部の人が見てよい職制DB・会社DB（external_access）と、選べる会社DB（タスク表のある会社）
  const [access, companyDbs] = await Promise.all([
    db.select().from(schema.externalAccess),
    companiesWithSheet(),
  ]);
  return (
    <MembersTab
      readOnly={readOnly}
      canDelete={canDelete}
      selfId={selfId}
      sort={sort}
      shokusei={shokusei}
      companyDbs={companyDbs.map((c) => ({ id: c.id, name: c.name }))}
      members={members.map((m) => ({
        id: m.id,
        name: m.name,
        email: m.email,
        role: m.role,
        isAdmin: m.isAdmin,
        isOwner: m.isOwner,
        canCreateProject: m.canCreateProject,
        isBackoffice: m.isBackoffice,
        slackUserId: m.slackUserId,
        primaryShokuseiId: m.primaryShokuseiId,
        leadMemberId: m.leadMemberId,
        sortOrder: m.sortOrder,
        archived: m.archivedAt !== null,
        extraShokuseiIds: m.extraShokuseiIds,
        employmentRows: employment.get(m.id) ?? [],
        employmentNow: employmentOn(employment.get(m.id) ?? [], today),
        isPresident: isPayUndisclosed(gradeOn(gradesOf(m.id), today)),
        hireDate: m.hireDate,
        personId: personOf.get(m.id) ?? null,
        isExternal: m.isExternal,
        externalExpiresOn: m.externalExpiresOn,
        externalShokuseiIds: access.filter((a) => a.memberId === m.id && a.shokuseiId !== null).map((a) => a.shokuseiId!),
        externalCompanyIds: access.filter((a) => a.memberId === m.id && a.companyId !== null).map((a) => a.companyId!),
      }))}
    />
  );
}

