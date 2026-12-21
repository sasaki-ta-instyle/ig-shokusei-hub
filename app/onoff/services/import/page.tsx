import Link from "next/link";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db/client";
import { ActionForm, Input, PageHeader } from "@/components/ui";
import { withBasePath } from "@/lib/base-path";
import { ACCOUNT_COLUMNS } from "@/lib/onoff/accounts-csv";
import { BackLink, Check, STACK_FORM } from "../../_components/ui";
import { requireOnoffPage } from "../../_lib/guard";
import { importAccountsCsv } from "../actions";

export default async function OnoffImportAccountsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireOnoffPage();
  const sp = await searchParams;
  const raw = Object.hasOwn(sp, "service") ? sp.service : undefined;
  const serviceId = typeof raw === "string" && /^\d{1,9}$/.test(raw) ? Number(raw) : null;
  const [service] = serviceId ? await db.select().from(schema.hrServices).where(eq(schema.hrServices.id, serviceId)) : [];
  const exportUrl = withBasePath(`/api/onoff/accounts/export${service ? `?service=${service.id}` : ""}`);
  return (
    <>
      <BackLink>
        <Link href={service ? `/onoff/services/${service.id}` : "/onoff/services"}>← {service ? service.name : "アカウント"}</Link>
      </BackLink>
      <PageHeader
        eyebrow="ACCOUNTS"
        title={service ? `${service.name} のアカウントを CSV で取り込み` : "アカウントを CSV で取り込み"}
        description="「CSV で出力」したファイルを直して戻すと、アカウントの追加・変更をまとめてできます。"
      />
      <div className="card flex max-w-4xl flex-col gap-6">
        <ActionForm action={importAccountsCsv} submitLabel="取り込む" className={`${STACK_FORM} gap-4`}>
          {service ? <input type="hidden" name="serviceId" value={service.id} /> : null}
          <Input label="CSV ファイル" name="file" type="file" accept=".csv,text/csv" required />
          <Check name="dryRun" defaultChecked label="確認だけ（件数を見るだけで、まだ保存しない）" />
        </ActionForm>
        <div className="flex flex-col gap-2 text-sm">
          <strong>読み方</strong>
          <ul className="flex flex-col gap-1">
            <li>
              ・見出しに「サービス」か「表示名」がある行から下を読みます。
              {service
                ? `「サービス」の列が無ければ、すべて ${service.name} の行として読みます。ほかのサービスの行は読み飛ばします。`
                : "サービスは名前で探します。登録されていないサービスの行は読み飛ばします（サービスの追加は画面から）。"}
            </li>
            <li>・同じアカウントかどうかは ID → 同じサービスのメール / ID → 同じサービスの同じ社員（1 件だけのとき）→ 同じサービスの表示名（1 件だけのとき）の順に見ます。見つからなければ新しく追加します。</li>
            <li>・社員の列は、社員一覧の氏名で探します。同じ名前の人が複数いて絞れないときは、社員にはつなげません。</li>
            <li>・状態は「利用中」「停止中」「削除済み」を読みます。削除済みにして終了日が空なら、今日の日付を入れます。</li>
            <li>・サービス固有の項目は「項目名：値 / 項目名：値」の形で読みます（出力と同じ形）。複数選べる項目は「、」で区切ります。書いた項目だけを変えます。</li>
            <li>・空欄のセルは、登録済みの値を消しません。手順のチェックと違い、入社・退職の手順は動きません。</li>
            <li>
              ・使える見出し：
              {ACCOUNT_COLUMNS.filter((c) => c.key !== "personStatus")
                .map((c) => [c.label, ...c.aliases].join(" / "))
                .join("、")}
            </li>
          </ul>
          <p>
            <a href={exportUrl}>いまの{service ? ` ${service.name} の` : ""}アカウント一覧を CSV で出力</a>（ひな形としても使えます）
          </p>
        </div>
      </div>
    </>
  );
}
