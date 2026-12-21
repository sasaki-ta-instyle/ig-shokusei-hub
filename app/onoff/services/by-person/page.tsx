/**
 * アカウント（人ごと）。人 × 使っているサービスの表。職制ハブのひも付けと貸与物の数も並べ、1 行でその人の全体が見えるようにする。
 * 退職者の表では、選んだ人のアカウントをまとめて削除済みにできる。
 */
import Link from "next/link";
import { ActionForm, Badge, ButtonLink, EmptyState, PageHeader, Tabs } from "@/components/ui";
import { withBasePath } from "@/lib/base-path";
import { cellLabel, readMatrixFilter } from "@/lib/onoff/account-matrix";
import { loadAccountMatrix } from "@/lib/onoff/queries";
import { ServicesNav } from "../../_components/ServicesNav";
import { glanceOf } from "@/lib/onoff/glance";
import { loadPersonGlance } from "@/lib/onoff/glance-load";
import { HubCell } from "../../_components/Glance";
import { requireOnoffPage } from "../../_lib/guard";
import { bulkDeletePersonAccounts } from "../actions";

export default async function OnoffAccountsByPersonPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireOnoffPage();
  const f = readMatrixFilter(await searchParams);
  const { services, rows, companies, unlinked } = await loadAccountMatrix(f);
  const glance = await loadPersonGlance(rows.map((r) => r.person.id));
  const qs = new URLSearchParams({
    ...(f.status !== "ACTIVE" ? { status: f.status } : {}),
    ...(f.company ? { company: f.company } : {}),
    ...(f.q ? { q: f.q } : {}),
    ...(f.onlyWithAccounts ? { has: "1" } : {}),
  });
  const tab = (status: string) => {
    const u = new URLSearchParams(qs);
    if (status === "ACTIVE") u.delete("status");
    else u.set("status", status);
    return `/onoff/services/by-person${u.size ? `?${u}` : ""}`;
  };

  return (
    <>
      <PageHeader
        eyebrow="ACCOUNTS"
        title="アカウント"
        description="人ごとに、どのサービスのアカウントを持っているか。● は利用中、数字は複数（グループアドレスなど）。"
        actions={
          <>
            <a href={withBasePath(`/api/onoff/accounts/by-person${qs.size ? `?${qs}` : ""}`)} className="btn btn-secondary">
              この表を CSV で出力
            </a>
            <ButtonLink href="/onoff/services/by-person/import">CSV で取り込み</ButtonLink>
            <ButtonLink href="/onoff/services/new" variant="primary">
              サービスを追加
            </ButtonLink>
          </>
        }
      />
      <ServicesNav active="by-person" />

      <div className="mb-4 flex flex-wrap items-center justify-between gap-4">
        <Tabs
          ariaLabel="在籍状況"
          active={f.status}
          items={[
            { key: "ACTIVE", label: "在籍", href: tab("ACTIVE") },
            { key: "LEFT", label: "退職（消し忘れの確認）", href: tab("LEFT") },
            { key: "all", label: "すべて", href: tab("all") },
          ]}
        />
        <form className="flex flex-wrap items-center gap-2" action={withBasePath("/onoff/services/by-person")}>
          {f.status !== "ACTIVE" ? <input type="hidden" name="status" value={f.status} /> : null}
          <select name="company" className="select !w-48 shrink-0" defaultValue={f.company} aria-label="所属会社">
            <option value="">すべての会社</option>
            {companies.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
          <input name="q" className="input !w-56 shrink-0" defaultValue={f.q} placeholder="名前・部署で探す" aria-label="名前・部署で探す" />
          <label className="flex items-center gap-2 whitespace-nowrap text-sm">
            <input type="checkbox" name="has" value="1" defaultChecked={f.onlyWithAccounts} /> アカウントがある人だけ
          </label>
          <button className="btn btn-secondary btn-sm" type="submit">
            絞る
          </button>
        </form>
      </div>

      {f.status === "LEFT" ? (
        <div className="mb-4">
          <ActionForm action={bulkDeletePersonAccounts} submitLabel="選んだ人のアカウントをすべて削除済みにする" id="bulk-person" className="card !py-3">
            <span className="text-xs text-muted">
              各サービスで実際に消したことを確かめてから、左のチェックで人を選んでください。終了日は今日になり、変更履歴に残ります。
            </span>
          </ActionForm>
        </div>
      ) : null}

      {rows.length === 0 ? (
        <EmptyState title="該当する人はいません。" />
      ) : (
        <div className="table-wrap">
          <table className="table table-dense">
            <thead>
              <tr>
                {f.status === "LEFT" ? <th aria-label="選ぶ" /> : null}
                <th className="sticky left-0 bg-[var(--color-bg)]">氏名</th>
                <th>所属会社</th>
                <th>職制ハブ</th>
                <th className="num">貸与物</th>
                <th className="num">計</th>
                {services.map((s) => (
                  <th key={s.id} className="text-center text-xs">
                    <Link href={`/onoff/services/${s.id}`}>{s.name}</Link>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map(({ person: p, cells, total }) => (
                <tr key={p.id}>
                  {f.status === "LEFT" ? (
                    <td>
                      {total > 0 ? <input type="checkbox" name="personIds" value={p.id} form="bulk-person" aria-label={`${p.name} を選ぶ`} /> : null}
                    </td>
                  ) : null}
                  <td className="sticky left-0 whitespace-nowrap bg-[var(--color-bg)]">
                    <Link href={`/onoff/people/${p.id}`}>{p.name}</Link>
                    {p.status === "LEFT" ? <span className="text-xs text-muted">（退職）</span> : null}
                  </td>
                  <td className="whitespace-nowrap text-xs">{p.company}</td>
                  <td className="whitespace-nowrap">
                    <HubCell m={glanceOf(glance, p.id).member} />
                  </td>
                  <td className="num">{glanceOf(glance, p.id).assets || ""}</td>
                  <td className="num">{p.status === "LEFT" && total > 0 ? <Badge tone="error">{total}</Badge> : total || ""}</td>
                  {cells.map((c, i) => (
                    <td key={services[i].id} className={`text-center ${c.count > 0 ? "font-medium" : "text-muted"}`}>
                      {cellLabel(c)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="mt-2 text-xs text-muted">
        {rows.length} 人。社員に紐づいていないアカウント（共有・システム用など）が {unlinked} 件あります（サービスごとの一覧で見られます）。
      </p>
    </>
  );
}
