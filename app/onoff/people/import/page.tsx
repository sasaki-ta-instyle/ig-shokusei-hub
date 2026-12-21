import Link from "next/link";
import { ActionForm, Input, PageHeader } from "@/components/ui";
import { withBasePath } from "@/lib/base-path";
import { PEOPLE_COLUMNS } from "@/lib/onoff/people-csv";
import { BackLink, Check, STACK_FORM } from "../../_components/ui";
import { requireOnoffPage } from "../../_lib/guard";
import { importPeopleCsv } from "../actions";

export default async function OnoffImportPeoplePage() {
  await requireOnoffPage();
  return (
    <>
      <BackLink>
        <Link href="/onoff/people">← 社員</Link>
      </BackLink>
      <PageHeader
        eyebrow="PEOPLE"
        title="社員を CSV で取り込み"
        description="「CSV で出力」したファイルを直して戻すと、社員の情報とアカウント（● の列）をまとめて直せます。今までの「社員リスト」シートを CSV で書き出したものもそのまま読めます。"
      />
      <div className="card flex max-w-4xl flex-col gap-6">
        <ActionForm action={importPeopleCsv} submitLabel="取り込む" className={`${STACK_FORM} gap-4`}>
          <Input label="CSV ファイル" name="file" type="file" accept=".csv,text/csv" required />
          <Check name="blankIsNone" label="アカウントの列の空欄を「アカウントなし」として扱う（残っているアカウントを削除済みにする）" />
          <Check name="dryRun" defaultChecked label="確認だけ（件数を見るだけで、まだ保存しない）" />
        </ActionForm>
        <div className="flex flex-col gap-2 text-sm">
          <strong>読み方</strong>
          <ul className="flex flex-col gap-1">
            <li>・見出しに「氏名」がある行から下を読みます（上にタイトル行があっても大丈夫です）。</li>
            <li>・同じ人かどうかは ID → メール＋氏名 → 社員番号＋氏名 → 氏名（同名が1人だけのとき）の順に見ます。メールや社員番号が同じでも、氏名が違えば別の人として扱います。見つからなければ新しく追加します。</li>
            <li>・空欄のセルは、登録済みの値を消しません。</li>
            <li>・在籍状況は「在籍」「退職」「休職」を読みます。文字コードは UTF-8・Shift_JIS のどちらでも読めます。</li>
            <li>・変えた人ごとに、その人のページの変更履歴に残ります。</li>
            <li>
              ・「アカウント数」より右のサービスの列は、人ごとの表と同じ読み方です。<strong>●</strong>（○・1 も可）＝利用中（無ければ作る）、<strong>停止</strong>＝停止中、<strong>削除</strong>（× も可）＝削除済みに、2 以上の数字＝複数持っているもの（ここでは増減しない）、空欄＝何もしない。社員を先に取り込んでから、アカウントを合わせます。サービスの列が無い CSV なら、社員だけを取り込みます。
            </li>
            <li>・使える見出し：{PEOPLE_COLUMNS.map((c) => [c.label, ...c.aliases].join(" / ")).join("、")}</li>
          </ul>
          <p>
            <a href={withBasePath("/api/onoff/people/export")}>いまの社員一覧を CSV で出力</a>（ひな形としても使えます）
          </p>
        </div>
      </div>
    </>
  );
}
