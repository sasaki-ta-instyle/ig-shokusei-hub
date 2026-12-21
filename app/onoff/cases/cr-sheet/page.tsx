/**
 * 名刺・マグネット（ig-onoff の /cases/cr-sheet。元の「制作物 チェックシート」）。入社する人の名刺・マグネット・ポータル用の情報と、関係する手順の期日・状態。
 */
import Link from "next/link";
import { Badge, EmptyState, PageHeader, Table, Tabs, Td, Th } from "@/components/ui";
import { withBasePath } from "@/lib/base-path";
import { loadCrSheet } from "@/lib/onoff/case-queries";
import { CR_STEPS, stepLabel } from "@/lib/onoff/cr-sheet";
import { fmtDate, todayJst } from "@/lib/onoff/dates";
import { BackLink } from "../../_components/ui";
import { requireOnoffPage } from "../../_lib/guard";

export default async function OnoffCrSheetPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireOnoffPage();
  const sp = await searchParams;
  const includeDone = sp.done === "1";
  const rows = await loadCrSheet(includeDone);
  const today = todayJst();
  const missing = (x: string | null) => x || <Badge tone="error">未入力</Badge>;

  return (
    <>
      <BackLink>
        <Link href="/onoff/cases?kind=JOIN">← 入社・退職者</Link>
      </BackLink>
      <PageHeader
        eyebrow="CR SHEET"
        title="名刺・マグネット"
        description="入社する人の名刺・マグネット・ポータル用の情報（元の「制作物 チェックシート」）。氏名を押すと、その人の手続きのページで直せます。"
        actions={
          <a href={withBasePath(`/api/onoff/cases/cr-sheet${includeDone ? "?done=1" : ""}`)} className="btn btn-secondary">
            CSV で出力
          </a>
        }
      />
      <div className="mb-4">
        <Tabs
          ariaLabel="表示"
          active={includeDone ? "done" : "active"}
          items={[
            { key: "active", label: "進行中の入社", href: "/onoff/cases/cr-sheet" },
            { key: "done", label: "完了した入社も含める", href: "/onoff/cases/cr-sheet?done=1" },
          ]}
        />
      </div>

      {rows.length === 0 ? (
        <EmptyState title="進行中の入社はありません。" />
      ) : (
        <Table
          dense
          head={
            <tr>
              <Th className="whitespace-nowrap">入社日</Th>
              <Th>氏名</Th>
              <Th>英字</Th>
              <Th>雇用形態</Th>
              <Th>カラー</Th>
              <Th>所属（名刺のロゴ）</Th>
              <Th>担当</Th>
              <Th>アドレス</Th>
              <Th>Dialpad</Th>
              <Th>代表番号</Th>
              {CR_STEPS.map((s) => (
                <Th key={s.key} className="whitespace-nowrap">
                  {s.label}
                </Th>
              ))}
            </tr>
          }
        >
          {rows.map(({ c, steps, phone }) => (
            <tr key={c.id}>
              <Td className="whitespace-nowrap tabular-nums">{fmtDate(c.joinDate, true)}</Td>
              <Td className="whitespace-nowrap">
                <Link href={`/onoff/cases/${c.id}`}>{c.name}</Link>
                {c.nameKana ? <div className="text-xs text-muted">{c.nameKana}</div> : null}
                {c.status === "DONE" ? <span className="text-xs text-muted">（完了）</span> : null}
              </Td>
              <Td>{missing(c.nameRoman)}</Td>
              <Td className="whitespace-nowrap">{c.employment}</Td>
              <Td>{missing(c.color)}</Td>
              <Td>{c.company}</Td>
              <Td>{c.department}</Td>
              <Td className="whitespace-pre-line">{missing(c.email)}</Td>
              <Td className="whitespace-nowrap">{c.dialpad || <span className="text-muted">未発番</span>}</Td>
              <Td className="whitespace-nowrap">{phone || <span className="text-muted">—</span>}</Td>
              {CR_STEPS.map((s) => {
                const st = steps[s.key];
                const late = st?.status === "TODO" && st.due && st.due < today;
                return (
                  <Td key={s.key} className="whitespace-nowrap">
                    {late ? <Badge tone="error">{stepLabel(st)} 期限切れ</Badge> : stepLabel(st)}
                  </Td>
                );
              })}
            </tr>
          ))}
        </Table>
      )}
      <ul className="mt-3 flex flex-col gap-1 text-xs text-muted">
        <li>・英字・カラー・所属・担当は、手続きのページの「基本情報を編集」で、アドレスと Dialpad は「入力する情報」で直せます。</li>
        <li>・手順の列は期日（済＝完了、— ＝その手順が無い。対象の雇用区分でない など）。期日は手続きのページの各手順で変えられます。</li>
        <li>・目安：マグネットは 5 営業日前までに氏名＋カラー、名刺は約 3 週間（8 名程度まとめて発注）。</li>
      </ul>
    </>
  );
}
