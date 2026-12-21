import Link from "next/link";
import { ActionForm, Input, PageHeader } from "@/components/ui";
import { withBasePath } from "@/lib/base-path";
import { BackLink, Check, STACK_FORM } from "../../../_components/ui";
import { requireOnoffPage } from "../../../_lib/guard";
import { importAccountMatrixCsv } from "../../actions";

export default async function OnoffImportAccountMatrixPage() {
  await requireOnoffPage();
  return (
    <>
      <BackLink>
        <Link href="/onoff/services/by-person">← 人ごと</Link>
      </BackLink>
      <PageHeader
        eyebrow="ACCOUNTS"
        title="人ごとの表を CSV で取り込み"
        description="「この表を CSV で出力」したファイルの ● を付けたり消したりして戻すと、そのとおりに台帳を直します。"
      />
      <div className="card flex max-w-4xl flex-col gap-6">
        <ActionForm action={importAccountMatrixCsv} submitLabel="取り込む" className={`${STACK_FORM} gap-4`}>
          <Input label="CSV ファイル" name="file" type="file" accept=".csv,text/csv" required />
          <Check name="blankIsNone" label="空欄のセルを「アカウントなし」として扱う（残っているアカウントを削除済みにする）" />
          <Check name="dryRun" defaultChecked label="確認だけ（件数を見るだけで、まだ保存しない）" />
        </ActionForm>
        <div className="flex flex-col gap-2 text-sm">
          <strong>セルの書き方</strong>
          <ul className="flex flex-col gap-1">
            <li>
              ・<strong>●</strong>（○・1 も可）… 利用中。無ければ作ります（以前に削除済みにしたものがあれば、それを利用中に戻します）。停止中なら利用中にします。
            </li>
            <li>
              ・<strong>停止</strong> … 停止中。無ければ停止中で作ります。
            </li>
            <li>
              ・<strong>削除</strong>（× も可）… 残っているアカウントを削除済みにします。
            </li>
            <li>
              ・<strong>2 以上の数字</strong> … 1 人が複数持っているもの（グループアドレスなど）。この表では増減できません。数が合わないときはお知らせだけ出すので、サービスごとの一覧で直してください。
            </li>
            <li>
              ・<strong>空欄</strong> … 何もしません（上のチェックを入れたときだけ「削除」と同じ）。
            </li>
          </ul>
          <strong>読み方</strong>
          <ul className="flex flex-col gap-1">
            <li>・見出しに「氏名」がある行から下を読みます。サービスの列は、見出しのサービス名で探します。</li>
            <li>・社員は ID → メール＋氏名 → 氏名（同名が 1 人だけのとき）の順で探します。見つからない行は読み飛ばします（社員の追加は社員の画面から）。</li>
            <li>・氏名・所属などの列は社員を探すのに使うだけで、書き換えません。新しく作るアカウントは、表示名＝氏名、メール / ID＝社員のメールで作ります。</li>
            <li>・絞り込んで出力した表なら、載っている人の分だけが変わります。手順のチェックと違い、入社・退職の手順は動きません。</li>
          </ul>
          <p>
            <a href={withBasePath("/api/onoff/accounts/by-person")}>在籍者の表を CSV で出力</a>（退職者やほかの絞り込みは、人ごとの画面で絞ってから出力してください）
          </p>
        </div>
      </div>
    </>
  );
}
