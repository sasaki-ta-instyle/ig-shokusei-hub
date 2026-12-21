/**
 * 貸与物（hr_assets）。貸与 / 保管 / 廃棄 / すべて × 種別のタブ、探す、退職した社員が持ったままの警告。
 */
import Link from "next/link";
import { and, asc, count, eq, ilike, inArray, notInArray, or, type SQL } from "drizzle-orm";
import { db, schema } from "@/db/client";
import { Badge, ButtonLink, PageHeader, Table, Tabs, Td, Th } from "@/components/ui";
import { withBasePath } from "@/lib/base-path";
import { ASSET_CATEGORIES, ASSET_VIEWS, HELD_STATUSES, assetInView, assetViewStatuses, holderLabel, type AssetView } from "@/lib/onoff/assets";
import { requireOnoffPage } from "../_lib/guard";

type SP = Record<string, string | string[] | undefined>;
const T = schema.hrAssets;
const P = schema.hrPeople;

function viewCond(view: AssetView): SQL | undefined {
  const w = assetViewStatuses(view);
  if (!w) return undefined;
  return "in" in w ? inArray(T.status, [...w.in]) : notInArray(T.status, [...w.notIn]);
}

export default async function OnoffAssetsPage({ searchParams }: { searchParams: Promise<SP> }) {
  await requireOnoffPage();
  const sp = await searchParams;
  const one = (k: string) => {
    const v = Object.hasOwn(sp, k) ? sp[k] : undefined;
    return typeof v === "string" ? v.trim() : "";
  };
  const category = (ASSET_CATEGORIES as readonly string[]).includes(one("c")) ? one("c") : "";
  const view: AssetView = ASSET_VIEWS.find((v) => v.key === one("v"))?.key ?? "lent";
  const q = one("q").slice(0, 100);
  const conds: SQL[] = [];
  if (category) conds.push(eq(T.category, category));
  const vc = viewCond(view);
  if (vc) conds.push(vc);
  if (q) {
    const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    conds.push(or(ilike(T.assetNo, like), ilike(T.name, like), ilike(T.holder, like), ilike(T.place, like), ilike(T.note, like), ilike(P.name, like))!);
  }
  const [rows, counts, byStatus] = await Promise.all([
    db
      .select({ a: T, person: { id: P.id, name: P.name, status: P.status } })
      .from(T)
      .leftJoin(P, eq(P.id, T.personId))
      .where(conds.length ? and(...conds) : undefined)
      .orderBy(asc(T.category), asc(T.assetNo), asc(T.id)),
    db.select({ category: T.category, n: count() }).from(T).where(vc).groupBy(T.category),
    db
      .select({ status: T.status, n: count() })
      .from(T)
      .where(category ? eq(T.category, category) : undefined)
      .groupBy(T.status),
  ]);
  const viewCount = (v: AssetView) => byStatus.filter((x) => assetInView(v, x.status)).reduce((n, x) => n + x.n, 0);
  const order = (c: string) => (ASSET_CATEGORIES as readonly string[]).indexOf(c);
  const assets = rows.map((r) => ({ ...r.a, person: r.person })).sort((a, b) => order(a.category) - order(b.category));
  const leftHeld = assets.filter((a) => a.person?.status === "LEFT" && HELD_STATUSES.includes(a.status)).length;
  const href = (patch: Record<string, string>) => {
    const u = new URLSearchParams({ ...(category ? { c: category } : {}), ...(view !== "lent" ? { v: view } : {}), ...(q ? { q } : {}), ...patch });
    for (const [k, v] of [...u.entries()]) if (!v) u.delete(k);
    return `/onoff/assets${u.size ? `?${u}` : ""}`;
  };
  const cq = category ? `?c=${encodeURIComponent(category)}` : "";

  return (
    <>
      <PageHeader
        eyebrow="ASSETS"
        title="貸与物"
        description="PC・携帯・周辺機器・モニター・OA 機器と、誰に貸しているか。社員のページと退職の手続きにも出ます。"
        actions={
          <>
            <a href={withBasePath(`/api/onoff/assets/export${cq}`)} className="btn btn-secondary">
              CSV で出力
            </a>
            <ButtonLink href="/onoff/assets/import">CSV で取り込み</ButtonLink>
            <ButtonLink href={`/onoff/assets/new${cq}`} variant="primary">
              貸与物を追加
            </ButtonLink>
          </>
        }
      />

      {leftHeld > 0 ? <p className="notice notice-error mb-4">退職した社員が利用中のままの貸与物が {leftHeld} 件あります（この一覧の中）。</p> : null}

      <div className="mb-3 flex flex-wrap items-center justify-between gap-4">
        <Tabs
          ariaLabel="利用状況"
          active={view}
          items={ASSET_VIEWS.map((v) => ({ key: v.key, label: `${v.label}（${viewCount(v.key)}）`, href: href({ v: v.key === "lent" ? "" : v.key }) }))}
        />
        <form className="flex items-center gap-2" action={withBasePath("/onoff/assets")}>
          {category ? <input type="hidden" name="c" value={category} /> : null}
          {view !== "lent" ? <input type="hidden" name="v" value={view} /> : null}
          <input name="q" className="input w-72" defaultValue={q} placeholder="管理番号・利用者・デバイス名で探す" aria-label="管理番号・利用者などで探す" />
          <button className="btn btn-secondary btn-sm" type="submit">
            探す
          </button>
        </form>
      </div>

      <div className="mb-4">
        <Tabs
          ariaLabel="種別"
          active={category || "all"}
          items={[
            { key: "all", label: `すべて（${counts.reduce((n, x) => n + x.n, 0)}）`, href: href({ c: "" }) },
            ...ASSET_CATEGORIES.map((c) => ({ key: c, label: `${c}（${counts.find((x) => x.category === c)?.n ?? 0}）`, href: href({ c }) })),
          ]}
        />
      </div>

      <Table
        head={
          <tr>
            <Th>管理番号</Th>
            {!category ? <Th>種別</Th> : null}
            <Th>状態</Th>
            <Th>デバイス名</Th>
            <Th>利用者</Th>
            <Th>利用部門・設置場所</Th>
            <Th>備考</Th>
          </tr>
        }
      >
        {assets.map((a) => (
          <tr key={a.id}>
            <Td>
              <Link href={`/onoff/assets/${a.id}`}>{a.assetNo || "（番号なし）"}</Link>
            </Td>
            {!category ? <Td className="text-xs">{a.category}</Td> : null}
            <Td className="text-xs">{a.status}</Td>
            <Td className="text-xs">{[a.name, a.spec].filter(Boolean).join("・")}</Td>
            <Td>
              {a.person ? (
                <>
                  <Link href={`/onoff/people/${a.person.id}`}>{a.person.name}</Link>
                  {a.person.status === "LEFT" ? (
                    <span className="ml-1">
                      <Badge tone="error">退職</Badge>
                    </span>
                  ) : null}
                </>
              ) : (
                <span className="text-xs">{holderLabel(a)}</span>
              )}
            </Td>
            <Td className="text-xs">{a.place}</Td>
            <Td className="text-xs text-muted">{a.note ? (a.note.length > 40 ? `${a.note.slice(0, 40)}…` : a.note) : null}</Td>
          </tr>
        ))}
      </Table>
      <p className="mt-2 text-xs text-muted">{assets.length} 件</p>
    </>
  );
}
