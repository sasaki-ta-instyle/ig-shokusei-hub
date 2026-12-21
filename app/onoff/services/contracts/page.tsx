/**
 * アカウント（契約ごと）。更新日・支払い・契約数と使っている数・費用の概算。まとめて編集・CSV でまとめて入れる。
 */
import Link from "next/link";
import { ActionForm, Badge, ButtonLink, Input, PageHeader, Table, Td, Th } from "@/components/ui";
import { withBasePath } from "@/lib/base-path";
import { CHECK_STALE_DAYS, checkStatus, yen } from "@/lib/onoff/accounts";
import { fmtDate, isoDate, todayJst } from "@/lib/onoff/dates";
import { loadContractRows } from "@/lib/onoff/queries";
import { ServicesNav } from "../../_components/ServicesNav";
import { Check, CheckBadge, Fold, STACK_FORM, Stat } from "../../_components/ui";
import { requireOnoffPage } from "../../_lib/guard";
import { importContractsCsv, saveContractsTable } from "../actions";

const Dash = () => <span className="text-muted">—</span>;

export default async function OnoffContractsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireOnoffPage();
  const sp = await searchParams;
  const edit = Object.hasOwn(sp, "edit") && sp.edit === "1";
  const today = todayJst();
  const rows = await loadContractRows(today);
  const monthly = rows.reduce((a, r) => a + (r.monthly ?? 0), 0);
  const missing = rows.filter((r) => r.monthly == null && !r.s.renewalDate);
  const unchecked = rows.filter((r) => checkStatus(r.s, today).stale);

  return (
    <>
      <PageHeader
        eyebrow="ACCOUNTS"
        title="アカウント"
        description="契約ごとに、更新日・支払い・契約数と使っている数・費用の概算を並べます。更新日の近い順です。"
        actions={
          <>
            <a href={withBasePath("/api/onoff/services/contracts")} className="btn btn-secondary">
              CSV で出力
            </a>
            {edit ? (
              <ButtonLink href="/onoff/services/contracts">編集をやめる</ButtonLink>
            ) : (
              <ButtonLink href="/onoff/services/contracts?edit=1" variant="primary">
                まとめて編集
              </ButtonLink>
            )}
          </>
        }
      />
      <ServicesNav active="contracts" />

      <div className="mb-4 grid grid-cols-4 gap-4">
        <Stat label="月額の合計（概算）" value={yen(monthly)} sub={`年額 ${yen(monthly * 12)}。単価を入れたサービスのみ、年払いは月割り`} />
        <Stat label="60 日以内に更新" value={`${rows.filter((r) => r.daysLeft != null && r.daysLeft <= 60).length} 件`} sub="更新 30 日前から「今週やること」にも出ます" />
        <Stat label="契約数を超えている" value={`${rows.filter((r) => r.free != null && r.free < 0).length} 件`} />
        <Stat
          label="要棚卸し"
          value={`${unchecked.length} 件`}
          sub={`棚卸し日が空欄、または ${CHECK_STALE_DAYS / 30} か月以上前`}
          tone={unchecked.length ? "warn" : undefined}
        />
      </div>

      {edit ? (
        <ActionForm action={saveContractsTable} submitLabel="まとめて保存" className={`${STACK_FORM} gap-3`}>
          <Table
            dense
            head={
              <tr>
                <Th>サービス</Th>
                <Th>支払い</Th>
                <Th>更新日</Th>
                <Th>契約数</Th>
                <Th>1アカウントの月額（円）</Th>
                <Th>固定の月額（円）</Th>
                <Th>棚卸し日</Th>
                <Th num>利用中</Th>
              </tr>
            }
          >
            {rows.map((r) => (
              <tr key={r.s.id}>
                <Td>
                  <input type="hidden" name="ids" value={r.s.id} />
                  {r.s.name}
                </Td>
                <Td>
                  <select name={`c.${r.s.id}.billing`} className="select" defaultValue={r.s.billing ?? ""} aria-label={`${r.s.name} の支払い`}>
                    <option value="">—</option>
                    <option value="月払い">月払い</option>
                    <option value="年払い">年払い</option>
                  </select>
                </Td>
                <Td>
                  <input type="date" name={`c.${r.s.id}.renewalDate`} className="input" defaultValue={isoDate(r.s.renewalDate)} aria-label={`${r.s.name} の更新日`} />
                </Td>
                <Td>
                  <input type="number" min={0} name={`c.${r.s.id}.seatLimit`} className="input w-24" defaultValue={r.s.seatLimit ?? ""} aria-label={`${r.s.name} の契約数`} />
                </Td>
                <Td>
                  <input type="number" min={0} name={`c.${r.s.id}.unitPrice`} className="input w-32" defaultValue={r.s.unitPrice ?? ""} aria-label={`${r.s.name} の 1アカウントの月額`} />
                </Td>
                <Td>
                  <input type="number" min={0} name={`c.${r.s.id}.fixedPrice`} className="input w-32" defaultValue={r.s.fixedPrice ?? ""} aria-label={`${r.s.name} の固定の月額`} />
                </Td>
                <Td>
                  <input type="date" name={`c.${r.s.id}.checkedAt`} className="input" defaultValue={isoDate(r.s.checkedAt)} aria-label={`${r.s.name} の棚卸し日`} />
                </Td>
                <Td num>{r.active}</Td>
              </tr>
            ))}
          </Table>
          <p className="text-xs text-muted">
            年払いのサービスも月額（年額 ÷ 12）で入れてください。空欄にすると、その項目を消します。変えたサービスだけ保存し、変更履歴に残ります。
          </p>
        </ActionForm>
      ) : (
        <Table
          head={
            <tr>
              <Th>サービス</Th>
              <Th>担当</Th>
              <Th>支払い</Th>
              <Th>更新日</Th>
              <Th num>契約数</Th>
              <Th num>利用中</Th>
              <Th num>停止中</Th>
              <Th num>空き</Th>
              <Th num>単価（月）</Th>
              <Th num>固定（月）</Th>
              <Th num>月額（概算）</Th>
              <Th num>年額（概算）</Th>
              <Th>棚卸し</Th>
            </tr>
          }
        >
          {rows.map((r) => (
            <tr key={r.s.id}>
              <Td>
                <Link href={`/onoff/services/${r.s.id}`}>{r.s.name}</Link>
                {r.s.companies.length > 0 ? <div className="text-xs text-muted">{r.s.companies.join("・")}のみ</div> : null}
              </Td>
              <Td className="text-xs">{r.s.team.name}</Td>
              <Td className="text-xs">{r.s.billing ?? <Dash />}</Td>
              <Td className="whitespace-nowrap text-xs">
                {r.s.renewalDate && r.daysLeft != null ? (
                  <>
                    {fmtDate(r.s.renewalDate, true)}
                    <div>
                      {r.daysLeft <= 30 ? (
                        <Badge tone="error">{r.daysLeft < 0 ? `${-r.daysLeft} 日過ぎています` : `あと ${r.daysLeft} 日`}</Badge>
                      ) : (
                        <span className="text-muted">あと {r.daysLeft} 日</span>
                      )}
                    </div>
                  </>
                ) : (
                  <Dash />
                )}
              </Td>
              <Td num>{r.s.seatLimit ?? <Dash />}</Td>
              <Td num>{r.active}</Td>
              <Td num>{r.stopped || ""}</Td>
              <Td num>{r.free == null ? <Dash /> : r.free < 0 ? <Badge tone="error">{-r.free} 超過</Badge> : r.free}</Td>
              <Td num>{r.s.unitPrice != null ? yen(r.s.unitPrice) : <Dash />}</Td>
              <Td num>{r.s.fixedPrice != null ? yen(r.s.fixedPrice) : <Dash />}</Td>
              <Td num>{r.monthly != null ? yen(r.monthly) : <Dash />}</Td>
              <Td num>{r.yearly != null ? yen(r.yearly) : <Dash />}</Td>
              <Td>
                <CheckBadge s={r.s} today={today} withYear />
              </Td>
            </tr>
          ))}
        </Table>
      )}

      <div className="mt-4">
        <Fold title="CSV でまとめて入れる">
          <div className="flex flex-col gap-3">
            <p className="text-sm text-muted">
              「CSV で出力」したファイルの 支払い（月払い / 年払い）・更新日・契約数・1アカウントの月額・固定の月額・棚卸し日
              を埋めて戻してください。サービスは名前で探します。空欄のセルは今の値を残します（ほかの列は読みません）。
            </p>
            <ActionForm action={importContractsCsv} submitLabel="取り込む" className={`${STACK_FORM} gap-3`}>
              <Input label="CSV ファイル" name="file" type="file" accept=".csv,text/csv" required />
              <Check name="dryRun" defaultChecked label="確認だけ（変わる内容を見るだけで、まだ保存しない）" />
            </ActionForm>
          </div>
        </Fold>
      </div>

      <ul className="mt-3 flex flex-col gap-1 text-xs text-muted">
        <li>・契約の情報（更新日・支払い・契約数・単価）は、各サービスのページの「サービスの設定」で入れます。</li>
        <li>・棚卸し＝各サービスの管理画面の利用者一覧と、この台帳を突き合わせること。済んだら各サービスのページで「棚卸しした」を押すと日付が残ります。</li>
        <li>・月額は「固定の月額 ＋ 1アカウントの月額 × 契約数（契約数が無ければ利用中の数）」。空きは「契約数 −（利用中＋停止中）」。</li>
        {missing.length > 0 ? <li>・契約の情報がまだ無いサービス：{missing.map((r) => r.s.name).join("、")}</li> : null}
      </ul>
    </>
  );
}
