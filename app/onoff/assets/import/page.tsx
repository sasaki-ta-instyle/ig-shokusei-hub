import Link from "next/link";
import { ActionForm, Input, PageHeader, Select } from "@/components/ui";
import { withBasePath } from "@/lib/base-path";
import { ASSET_CATEGORIES, ASSET_COLUMNS } from "@/lib/onoff/assets";
import { BackLink, Check, STACK_FORM } from "../../_components/ui";
import { requireOnoffPage } from "../../_lib/guard";
import { importAssetsCsv } from "../actions";

export default async function OnoffImportAssetsPage() {
  await requireOnoffPage();
  return (
    <>
      <BackLink>
        <Link href="/onoff/assets">← 貸与物</Link>
      </BackLink>
      <PageHeader
        eyebrow="ASSETS"
        title="貸与物を CSV で取り込み"
        description="「CSV で出力」したファイルを直して戻せます。元の「貸与状況一覧」スプシのシートを CSV で書き出したものも、そのまま読めます。"
      />
      <div className="card flex max-w-4xl flex-col gap-6">
        <ActionForm action={importAssetsCsv} submitLabel="取り込む" className={`${STACK_FORM} gap-4`}>
          <Input label="CSV ファイル" name="file" type="file" accept=".csv,text/csv" required />
          <Select
            label="種別（CSV に「種別」の列が無いとき）"
            name="category"
            defaultValue=""
            options={[{ value: "", label: "CSV の「種別」の列を使う" }, ...ASSET_CATEGORIES.map((c) => ({ value: c, label: c }))]}
          />
          <Check name="dryRun" defaultChecked label="確認だけ（件数を見るだけで、まだ保存しない）" />
        </ActionForm>
        <div className="flex flex-col gap-2 text-sm">
          <strong>読み方</strong>
          <ul className="flex flex-col gap-1">
            <li>・見出しに「管理番号」がある行から下を読みます。管理番号もデバイス名も無い行は飛ばします。</li>
            <li>・同じ貸与物かどうかは ID → 管理番号（台帳に 1 件だけのとき）の順に見ます。見つからなければ新しく追加します。管理番号の無い行は、ID が無いと毎回追加になるので注意してください。</li>
            <li>・利用者は社員の氏名で探します（同じ名前が複数なら在籍者）。見つからなければ「社員以外の利用者」に入れます。</li>
            <li>・「保管中」は「保管」として読みます。空欄のセルは、登録済みの値を消しません。</li>
            <li>
              ・使える見出し：{ASSET_COLUMNS.map((c) => [c.label, ...c.aliases].join(" / ")).join("、")}。それ以外の見出し（F-Secure・IP・購入日など）は「その他の項目」に入ります。
            </li>
          </ul>
          <p>
            <a href={withBasePath("/api/onoff/assets/export")}>いまの貸与物を CSV で出力</a>（ひな形としても使えます）
          </p>
        </div>
      </div>
    </>
  );
}
