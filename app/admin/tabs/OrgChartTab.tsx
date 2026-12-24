import Link from "next/link";
import { ActionForm, Badge, Input } from "@/components/ui";
import { formatDateTime } from "@/lib/format";
import { sheetsCredentialsFromEnv } from "@/lib/sheets/google-sheets";
import { orgSheetUrl } from "@/lib/org/source";
import { countPeople, loadOrgChart } from "@/lib/org/sync";
import { resyncOrgChart, saveOrgSource } from "../org-actions";

/**
 * 管理 → 組織図（管理者だけ。master.edit）。読み込み元のスプレッドシートの URL と「スプレッドシートから読み直す」。
 * 自動では読み込まない（シートを直したらここで読み直す）。職制の色は 管理 → 職制 で選べる（読み込みは "default" の職制にだけ入れる）。
 */
export async function OrgChartTab() {
  const org = await loadOrgChart();
  const source = org?.spreadsheetId ? { spreadsheetId: org.spreadsheetId, gid: org.sheetGid } : null;
  const robotEmail = sheetsCredentialsFromEnv()?.email ?? null;
  const chart = org?.chart ?? null;

  return (
    <div className="flex max-w-3xl flex-col gap-8">
      <section className="card flex flex-col gap-4">
        <h4>読み込み元</h4>
        <ActionForm action={saveOrgSource} className="flex-wrap items-end">
          <Input
            label="組織図のスプレッドシートの URL"
            name="sourceUrl"
            defaultValue={source ? orgSheetUrl(source) : ""}
            placeholder="https://docs.google.com/spreadsheets/d/…/edit#gid=…"
            className="w-[480px] max-w-full"
            hint="読みたいタブを開いた状態の URL を貼ると、そのタブ（#gid=…）を読みます。タブの指定が無ければ、表示中のタブの先頭を読みます。"
          />
        </ActionForm>
        <p className="text-xs text-muted">
          スプレッドシートの共有に、ロボット用のアカウント{robotEmail ? <>（<code>{robotEmail}</code>）</> : null}を「閲覧者」で入れておきます。
          {robotEmail ? null : "ロボット用のアカウントがまだ設定されていません（GOOGLE_SHEETS_SA_EMAIL・GOOGLE_SHEETS_SA_PRIVATE_KEY）。"}
        </p>
      </section>

      <section className="card flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <h4>読み込み</h4>
          <Link href="/org" className="text-sm underline underline-offset-4">
            組織図を開く
          </Link>
        </div>
        <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
          <dt className="text-muted">最後に読み込めた日時</dt>
          <dd>{org?.lastOkAt ? `${formatDateTime(org.lastOkAt)}${org.sheetTitle ? `（${org.sheetTitle}）` : ""}` : "まだ読み込んでいません"}</dd>
          <dt className="text-muted">最後の読み込み</dt>
          <dd>
            {org?.syncedAt ? (
              <span className="inline-flex flex-wrap items-center gap-2">
                {formatDateTime(org.syncedAt)}
                {org.ok ? <Badge tone="success">成功</Badge> : <Badge tone="error">失敗</Badge>}
                {org.ok === false && org.error ? <span className="text-error">{org.error}</span> : null}
              </span>
            ) : (
              "—"
            )}
          </dd>
          {chart ? (
            <>
              <dt className="text-muted">中身</dt>
              <dd>
                部門 {chart.divisions.length}・職制 {chart.divisions.reduce((n, d) => n + d.units.length, 0)}・{countPeople(chart)} 人
              </dd>
            </>
          ) : null}
        </dl>
        <ActionForm action={resyncOrgChart} submitLabel="スプレッドシートから読み直す" submitVariant="secondary" disabled={!source} />
        <p className="text-xs text-muted">
          自動では読み込みません。スプレッドシートを直したら、ここで読み直します。読めなかったときは前の組織図のままです。
          職制ハブの職制の色が「色なし」のままの職制には、入っている部門の色を入れます（管理 → 職制と社内外注の単価 で選んだ色はそのまま）。
        </p>
        {org && org.warnings.length > 0 ? (
          <details className="text-sm">
            <summary className="cursor-pointer text-muted">読み込みの注意（{org.warnings.length} 件）</summary>
            <ul className="mt-2 list-disc rounded-[var(--r-sm)] bg-surface p-4 pl-8">
              {org.warnings.map((w, i) => (
                <li key={i}>{w}</li>
              ))}
            </ul>
          </details>
        ) : null}
      </section>
    </div>
  );
}
