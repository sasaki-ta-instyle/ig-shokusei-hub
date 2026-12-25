/**
 * 全画面共通の左サイドバー（spec §5）。
 * 項目の出し分けは lib/authz.ts の can() で決める（見た目だけ。実際の拒否は各ページ・API が行う）。
 * 職制 DB 一覧は DB の shokusei（アーカイブ除く）から作る。member には在籍の職制と見られるプロジェクトがある職制だけ出す。管理者はそこで追加・名前変更・削除できる（SidebarShokusei）。
 * 組織図（/org）はメンバーの次（org.view：ログインしている人は全員。代表も）。
 * 会社 DB 一覧は、タスク表のスプレッドシート ID が入っている会社のうち、見てよいもの（company.view：見られる職制を決めていなければ社員は全員。代表も）。会社DB の並び順。
 * 外部の人（spec §3「外部」）はホームと、見てよい職制DB・会社DB だけ（ExternalSidebar）。マニュアル・管理・見え方の切り替えは出さない。
 */
import { asc, isNull } from "drizzle-orm";
import { db, schema } from "@/db/client";
import { can, type Actor } from "@/lib/authz";
import type { AuthMode } from "@/lib/auth-mode";
import { SidebarNav, type NavItem } from "./SidebarNav";
import { AccountBox } from "./AccountBox";
import { SidebarShokusei } from "./SidebarShokusei";
import { loadVisibleProjects } from "@/app/p/_lib/data";
import { Logo } from "./Logo";
import { pageHandleOf } from "@/lib/talent/queries";
import { showR360Nav } from "@/lib/talent/access";
import { showGoalNav } from "@/lib/goals/access";
import { manualLinksFor } from "@/lib/manual-links";
import { companiesWithSheet } from "@/lib/sheets/queries";
import { visibleCompanyDbs } from "@/lib/sheets/access";
import { ADMIN_LABEL, EXTERNAL_LABEL, memberRoleLabel, OWNER_LABEL, ROLE_LABEL } from "@/lib/master-labels";
import { loadExternalScope } from "@/lib/external-data";


export async function Sidebar({ actor, authMode }: { actor: Actor; authMode: AuthMode }) {
  if (actor.isExternal) return <ExternalSidebar actor={actor} authMode={authMode} />;
  const [shokuseiRows, memberRows, ownHandle, sheetCompanies] = await Promise.all([
    db
      .select({ id: schema.shokusei.id, code: schema.shokusei.code, name: schema.shokusei.name, color: schema.shokusei.color })
      .from(schema.shokusei)
      .where(isNull(schema.shokusei.archivedAt))
      .orderBy(asc(schema.shokusei.sortOrder), asc(schema.shokusei.id)),
    authMode === "open"
      ? db
          .select({ id: schema.members.id, name: schema.members.name, role: schema.members.role, isAdmin: schema.members.isAdmin })
          .from(schema.members)
          .where(isNull(schema.members.archivedAt))
          .orderBy(asc(schema.members.sortOrder), asc(schema.members.id))
      : Promise.resolve([]),
    pageHandleOf(actor.id),
    can(actor, "company.view", null) ? companiesWithSheet().then((rows) => visibleCompanyDbs(actor, rows)) : Promise.resolve([]),
  ]);

  // 管理者以外は「在籍する職制」と「見られるプロジェクト（アサインされた他職制のもの）がある職制」の DB だけ出す（他は開いても空なので）
  const dbRows =
    actor.role !== "admin"
      ? await (async () => {
          const visible = new Set((await loadVisibleProjects(actor)).map((p) => p.shokuseiId));
          return shokuseiRows.filter((s) => actor.shokuseiIds.has(s.id) || visible.has(s.id));
        })()
      : shokuseiRows;

  const canSeePl =
    actor.role === "admin" || shokuseiRows.some((s) => can(actor, "pl.view", { shokuseiId: s.id }));

  const plItem: NavItem = { href: canSeePl ? "/pl" : "/pl/all", label: "PL", icon: "pl" };
  const peopleItem: NavItem = { href: "/people", label: "メンバー", icon: "people" };
  // 組織図（スプレッドシート「組織図」の写し。ログインしている社員は全員・代表も。org.view）
  const orgItems: NavItem[] = can(actor, "org.view", null) ? [{ href: "/org", label: "組織図", icon: "org" }] : [];
  // 代表（評価面談で全員のページを見る人）は PL・メンバー・組織図だけ。トップはメンバー一覧（app/page.tsx）
  const main: NavItem[] = actor.isOwner ? [plItem, peopleItem, ...orgItems] : [
    // ホーム = 自分のページ（/<handle>）。ページが無い人は / がその場で同じ中身を出す
    { href: ownHandle ? `/${ownHandle}` : "/", label: "ホーム", icon: "home" },
    { href: "/gantt", label: "ガント", icon: "gantt" },
    { href: "/calendar", label: "カレンダー", icon: "calendar" },
    { href: "/log", label: "ログ", icon: "log" },
    { href: "/ledger", label: "台帳", icon: "ledger" },
    // PL：自職制の明細が見られる人は /pl、それ以外は全職制の要約（全員が見られる）
    plItem,
    peopleItem,
    ...orgItems,
    // 360度評価：R360_AUDIENCE=admin（運用テスト中）は管理者と R360_TESTERS の人だけ。答えられるのは評価者本人だけ。AUTH_MODE=open では画面側で閉じる
    ...(showR360Nav(actor) ? [{ href: "/360", label: "360度評価", icon: "r360" } as const] : []),
    // 目標シート：GOAL_AUDIENCE=admin（運用テスト中）は管理者だけ。代表は人のページから見る（lib/goals/audience.ts）
    ...(showGoalNav(actor) ? [{ href: "/goals", label: "目標シート", icon: "goals" } as const] : []),
    // 入退社：管理者として見ている管理者と「労務・総務」の印のあるメンバーだけ（onoff.use）
    ...(can(actor, "onoff.use", null) ? [{ href: "/onoff", label: "入退社", icon: "onoff" } as const] : []),
  ];
  // 会社 DB（会社のタスク表スプレッドシートの写し。見るだけ）
  const companyDb: NavItem[] = sheetCompanies.map((c) => ({ href: `/company/${c.id}`, label: c.name, icon: "company" }));
  const admin: NavItem[] = can(actor, "master.view", null) ? [{ href: "/admin", label: "管理", icon: "admin" }] : [];

  return (
    <aside className="app-sidebar" aria-label="メニュー">
      <div className="px-3">
        <Logo className="sidebar-logo" />
        <div className="mt-1 font-display text-lg font-semibold">職制ハブ</div>
      </div>
      <div className="app-sidebar-scroll">
        <div className="flex flex-col gap-6">
          <SidebarNav sections={[{ items: main }]} />
          {actor.isOwner ? null : <SidebarShokusei items={dbRows} canEdit={can(actor, "master.edit", null)} />}
          <SidebarNav sections={[{ label: "会社 DB", items: companyDb }]} />
          <SidebarNav sections={[{ items: admin }]} />
          {/* 使い方マニュアル（見え方に合わせて。lib/manual-links.ts） */}
          <SidebarNav sections={[{ items: manualLinksFor(actor).map((m) => ({ ...m, icon: "manual" as const, external: true })) }]} />
        </div>
      </div>
      <div>
        <AccountBox
          authMode={authMode}
          actor={{ id: actor.id, name: actor.name, roleLabel: actor.role === "admin" ? ADMIN_LABEL : actor.isOwner ? OWNER_LABEL : ROLE_LABEL[actor.role] }}
          members={memberRows.map((m) => ({ id: m.id, label: `${m.name}（${memberRoleLabel(m.role, m.isAdmin)}）` }))}
          viewSwitch={actor.isAdmin ? { current: actor.viewMode ?? actor.role, baseRole: actor.baseRole } : null}
        />
      </div>
    </aside>
  );
}

/** 外部の人のサイドバー：ホームと、見てよい職制DB・会社DB だけ。 */
async function ExternalSidebar({ actor, authMode }: { actor: Actor; authMode: AuthMode }) {
  const [scope, memberRows] = await Promise.all([
    loadExternalScope(actor),
    // AUTH_MODE=open（手元の確認用）は表示する人を選び直せるように一覧を出す
    authMode === "open"
      ? db
          .select({ id: schema.members.id, name: schema.members.name, role: schema.members.role, isAdmin: schema.members.isAdmin })
          .from(schema.members)
          .where(isNull(schema.members.archivedAt))
          .orderBy(asc(schema.members.sortOrder), asc(schema.members.id))
      : Promise.resolve([]),
  ]);
  return (
    <aside className="app-sidebar" aria-label="メニュー">
      <div className="px-3">
        <Logo className="sidebar-logo" />
        <div className="mt-1 font-display text-lg font-semibold">職制ハブ</div>
      </div>
      <div className="app-sidebar-scroll">
        <div className="flex flex-col gap-6">
          <SidebarNav sections={[{ items: [{ href: "/", label: "ホーム", icon: "home" }] }]} />
          {scope.shokusei.length > 0 ? <SidebarShokusei items={scope.shokusei} canEdit={false} /> : null}
          {scope.companies.length > 0 ? (
            <SidebarNav sections={[{ label: "会社 DB", items: scope.companies.map((c) => ({ href: `/company/${c.id}`, label: c.name, icon: "company" as const })) }]} />
          ) : null}
        </div>
      </div>
      <div>
        <AccountBox authMode={authMode} actor={{ id: actor.id, name: actor.name, roleLabel: EXTERNAL_LABEL }}
          members={memberRows.map((m) => ({ id: m.id, label: `${m.name}（${memberRoleLabel(m.role, m.isAdmin)}）` }))}
          viewSwitch={null}
        />
      </div>
    </aside>
  );
}
