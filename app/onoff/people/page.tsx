/**
 * 社員台帳（hr_people）。在籍 / 退職 / すべて・名前などで探す・見出しで並べ替え。CSV の出力と取り込み。
 * 一人を一目で見られるよう、職制ハブのひも付け・アカウント数・貸与物の数・進行中の手続き（完了 / 手順数・次の期日）も並べる。
 */
import Link from "next/link";
import { and, count, eq, ilike, ne, or, type SQL } from "drizzle-orm";
import { db, schema } from "@/db/client";
import { Badge, ButtonLink, PageHeader, Table, Tabs, Td, Th } from "@/components/ui";
import { withBasePath } from "@/lib/base-path";
import { isoDate } from "@/lib/onoff/dates";
import { readPeopleSort, sortPeople } from "@/lib/onoff/people";
import { glanceOf } from "@/lib/onoff/glance";
import { loadPersonGlance } from "@/lib/onoff/glance-load";
import { CaseCell, HubCell } from "../_components/Glance";
import { requireOnoffPage } from "../_lib/guard";

const P = schema.hrPeople;
const A = schema.hrAccounts;

type SP = Record<string, string | string[] | undefined>;
const one = (sp: SP, k: string) => {
  const v = Object.hasOwn(sp, k) ? sp[k] : undefined;
  return typeof v === "string" ? v.trim() : "";
};
const likeEscape = (s: string) => `%${s.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

export default async function OnoffPeoplePage({ searchParams }: { searchParams: Promise<SP> }) {
  await requireOnoffPage();
  const sp = await searchParams;
  const status = one(sp, "status") === "LEFT" ? "LEFT" : one(sp, "status") === "all" ? "all" : "ACTIVE";
  const q = one(sp, "q").slice(0, 100);
  const conds: SQL[] = [];
  if (status !== "all") conds.push(eq(P.status, status));
  if (q) {
    const like = likeEscape(q);
    conds.push(or(ilike(P.name, like), ilike(P.nameKana, like), ilike(P.email, like), ilike(P.company, like), ilike(P.department, like))!);
  }
  const [people, liveCounts, [{ n: leftovers }]] = await Promise.all([
    db.select().from(P).where(conds.length ? and(...conds) : undefined),
    db.select({ personId: A.personId, n: count() }).from(A).where(ne(A.status, "DELETED")).groupBy(A.personId),
    // 退職済みなのに消し忘れているアカウント
    db.select({ n: count() }).from(A).innerJoin(P, eq(P.id, A.personId)).where(and(ne(A.status, "DELETED"), eq(P.status, "LEFT"))),
  ]);
  const accountCount = new Map(liveCounts.map((c) => [c.personId, c.n]));
  const glance = await loadPersonGlance(people.map((p) => p.id));
  const sortKey = readPeopleSort(one(sp, "sort"));
  const dir = one(sp, "dir") === "desc" ? -1 : 1;
  const rows = sortPeople(
    people.map((p) => ({ ...p, accountCount: accountCount.get(p.id) ?? 0 })),
    sortKey,
    dir,
  );

  const keep = { ...(one(sp, "sort") ? { sort: one(sp, "sort") } : {}), ...(one(sp, "dir") ? { dir: one(sp, "dir") } : {}) };
  const tab = (s: string) => `/onoff/people?${new URLSearchParams({ ...(s !== "ACTIVE" ? { status: s } : {}), ...(q ? { q } : {}), ...keep })}`;
  // 見出しを押すと並べ替え。同じ列をもう一度押すと逆順
  const sortHref = (key: string) =>
    `/onoff/people?${new URLSearchParams({
      ...(status !== "ACTIVE" ? { status } : {}),
      ...(q ? { q } : {}),
      sort: key,
      ...(sortKey === key && dir === 1 ? { dir: "desc" } : {}),
    })}`;
  const th = (k: string, label: string, num?: boolean) => (
    <Th key={k} num={num} aria-sort={sortKey === k ? (dir === 1 ? "ascending" : "descending") : undefined}>
      <Link href={sortHref(k)} className="sort-th">
        {label}
        <span aria-hidden>{sortKey === k ? (dir === 1 ? "▲" : "▼") : "↕"}</span>
      </Link>
    </Th>
  );

  return (
    <>
      <PageHeader
        eyebrow="PEOPLE"
        title="社員"
        description="入社登録で自動で増えます。アルバイトなど手順を使わない人は、ここから手で追加できます。"
        actions={
          <>
            <a href={withBasePath("/api/onoff/people/export")} className="btn btn-secondary">
              CSV で出力
            </a>
            <ButtonLink href="/onoff/people/import">CSV で取り込み</ButtonLink>
            <ButtonLink href="/onoff/people/new" variant="primary">
              社員を追加
            </ButtonLink>
          </>
        }
      />

      {leftovers > 0 ? (
        <p className="notice notice-error mb-4">
          退職済みの社員に、削除されていないアカウントが {leftovers} 件あります。<Link href="/onoff/people?status=LEFT">退職者を見る</Link>
        </p>
      ) : null}

      <div className="mb-4 flex items-center justify-between gap-4">
        <Tabs
          ariaLabel="在籍状況"
          active={status}
          items={[
            { key: "ACTIVE", label: "在籍", href: tab("ACTIVE") },
            { key: "LEFT", label: "退職", href: tab("LEFT") },
            { key: "all", label: "すべて", href: tab("all") },
          ]}
        />
        <form className="flex items-center gap-2" action={withBasePath("/onoff/people")}>
          {status !== "ACTIVE" ? <input type="hidden" name="status" value={status} /> : null}
          {one(sp, "sort") ? <input type="hidden" name="sort" value={one(sp, "sort")} /> : null}
          {one(sp, "dir") ? <input type="hidden" name="dir" value={one(sp, "dir")} /> : null}
          <input name="q" className="input w-64" defaultValue={q} placeholder="名前・会社・アドレスで探す" aria-label="名前・会社などで探す" />
          <button className="btn btn-secondary btn-sm" type="submit">
            探す
          </button>
        </form>
      </div>

      <Table
        head={
          <tr>
            {th("name", "氏名")}
            {th("company", "所属会社")}
            {th("department", "所属・部署")}
            {th("employment", "雇用区分")}
            {th("email", "メール")}
            {th(status === "LEFT" ? "leaveDate" : "joinDate", status === "LEFT" ? "退職日" : "入社日")}
            {th("accounts", "アカウント", true)}
            <Th num>貸与物</Th>
            <Th>職制ハブ</Th>
            <Th>進行中の手続き</Th>
          </tr>
        }
      >
        {rows.map((p) => (
          <tr key={p.id}>
            <Td className="font-medium">
              <Link href={`/onoff/people/${p.id}`}>{p.name}</Link>
              {p.status === "LEFT" ? <span className="ml-1 text-xs font-normal text-muted">（退職）</span> : null}
            </Td>
            <Td>{p.company}</Td>
            <Td>{p.department}</Td>
            <Td>{p.employment}</Td>
            <Td className="text-xs">{p.email}</Td>
            <Td className="text-xs tabular-nums">{isoDate(status === "LEFT" ? p.leaveDate : p.joinDate).replace(/-/g, "/")}</Td>
            <Td num>{p.status === "LEFT" && p.accountCount > 0 ? <Badge tone="error">{p.accountCount} 残っている</Badge> : p.accountCount}</Td>
            <Td num>{glanceOf(glance, p.id).assets}</Td>
            <Td>
              <HubCell m={glanceOf(glance, p.id).member} />
            </Td>
            <Td>
              <CaseCell c={glanceOf(glance, p.id).openCase} />
            </Td>
          </tr>
        ))}
      </Table>
      <p className="mt-2 text-xs text-muted">{rows.length} 人</p>
    </>
  );
}
