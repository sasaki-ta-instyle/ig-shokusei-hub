/**
 * メンバー一覧（spec §5 `/people`）。全員が見られる基本情報だけ（名前・職制・グレード・入社日）。
 * 人のページ（/<handle>）があればリンクする。報酬・指標・上長メモはここには出さない。
 */
import type { Metadata } from "next";
import Link from "next/link";
import { GradeChip, PageHeader, Table, Td, Th } from "@/components/ui";
import { todayIso } from "@/lib/dates";
import { formatDate } from "@/lib/format";
import { can } from "@/lib/authz";
import { requireActorPage } from "@/lib/session";
import { currentGrade } from "@/lib/talent/history";
import { loadGradeChanges, loadPageHandles, loadPeople } from "@/lib/talent/queries";

export const metadata: Metadata = { title: "メンバー | 職制ハブ" };

export default async function PeoplePage() {
  const actor = await requireActorPage();
  const today = todayIso();
  const [people, handles] = await Promise.all([loadPeople(), loadPageHandles()]);
  const changes = await loadGradeChanges(people.map((p) => p.id));
  return (
    <>
      <PageHeader eyebrow="MEMBERS" title="メンバー" description="名前を押すとその人のページを開きます。報酬・指標・上長メモは、見てよい人にだけそのページの中で出ます。" />
      <Table
        head={
          <tr>
            <Th>名前</Th>
            <Th>職制</Th>
            <Th>グレード</Th>
            <Th>入社日</Th>
          </tr>
        }
      >
        {people.map((p) => {
          const handle = handles.get(p.id);
          const grade = can(actor, "talent.viewGrade", { memberId: p.id }) ? currentGrade(changes.filter((c) => c.memberId === p.id), today) : undefined;
          return (
            <tr key={p.id}>
              <Td className="font-medium">
                {handle ? <Link href={`/${handle}`}>{p.name}</Link> : p.name}
                {handle ? null : <span className="ml-2 text-xs font-normal text-muted">ページなし（メール未登録など）</span>}
              </Td>
              <Td>{p.primaryShokuseiName ?? "—"}</Td>
              <Td>{grade === undefined ? null : grade ? <GradeChip grade={grade} className="text-xs" /> : "—"}</Td>
              <Td className="tabular-nums">{formatDate(p.hireDate, { withYear: true })}</Td>
            </tr>
          );
        })}
      </Table>
    </>
  );
}
