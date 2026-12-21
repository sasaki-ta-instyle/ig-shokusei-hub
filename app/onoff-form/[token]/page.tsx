/**
 * 現場の入社情報フォーム（ig-onoff の /form/[token]）。ログイン不要（middleware の例外は /onoff-form/ だけ）。
 * 共通リンク（空欄）か、人事が入社する方を入れて作った依頼リンク。どちらでもなければ 404。
 * このページに出すのは、フォームの選択肢と、アカウントの選択肢（サービス名）だけ。依頼リンクではその人の入社情報（人事が入れたもの）も出す。
 */
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db/client";
import { ActionForm, Budoux, Input, Select, Textarea } from "@/components/ui";
import { loadCreatableServices } from "@/lib/onoff/case-queries";
import { fmtDate } from "@/lib/onoff/dates";
import { CARD_OPTIONS, INTAKE_TOKEN_RE, OA_OPTIONS, PC_OPTIONS, SLACK_WORKSPACES, intakeDataOf, intakeTarget } from "@/lib/onoff/intake";
import { COMPANIES, EMPLOYMENTS, JINJER_FIELDS } from "@/lib/onoff/options";
import { submitIntakeForm } from "../actions";

export const metadata: Metadata = {
  title: "入社情報の入力 | INSTYLE GROUP",
  robots: { index: false, follow: false, nocache: true },
  openGraph: { title: "入社情報の入力 | INSTYLE GROUP" },
};

const GROUPS = JINJER_FIELDS.find((f) => f.key === "group")?.options ?? [];

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-3 rounded-[var(--r)] bg-bg p-4">
      <h4>{title}</h4>
      {children}
    </section>
  );
}

function Checks({ name, options }: { name: string; options: readonly { value: string | number; label: string }[] }) {
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-2">
      {options.map((o) => (
        <label key={o.value} className="flex items-center gap-2 text-sm">
          <input type="checkbox" name={name} value={o.value} /> {o.label}
        </label>
      ))}
    </div>
  );
}

export default async function OnoffIntakeFormPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!INTAKE_TOKEN_RE.test(token)) notFound();
  const I = schema.hrIntakeSubmissions;
  const [request] = await db.select({ name: I.name, joinDate: I.joinDate, data: I.data, status: I.status }).from(I).where(eq(I.requestToken, token));
  const [link] = request ? [] : await db.select({ active: schema.hrIntakeLinks.active }).from(schema.hrIntakeLinks).where(eq(schema.hrIntakeLinks.token, token));
  const target = intakeTarget(token, link, request);
  if (target === "closed") notFound();
  const preset = target === "request" ? intakeDataOf(request.data) : null;
  const services = (await loadCreatableServices()).map((s) => ({ value: s.id, label: s.name }));
  const opts = (xs: readonly string[]) => xs.map((x) => ({ value: x, label: x }));

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-6 px-6 py-12">
      <div className="flex flex-col gap-2">
        <div className="eyebrow">INSTYLE GROUP 人事・総務</div>
        <h2>入社情報の入力</h2>
        <p className="text-muted">
          <Budoux>雇用形態を問わず、入社する方に必要なものを選択・入力してください。1人ずつ送信します。内容によっては問い合わせることがあります。パスワードなどは書かないでください。</Budoux>
        </p>
      </div>

      <ActionForm action={submitIntakeForm} submitLabel="送信する" className="card flex-col !items-stretch gap-4 [&>button]:self-start">
        <input type="hidden" name="token" value={token} />
        {preset ? (
          <Section title="入社する方（人事が入力済み）">
            <p>
              <strong>{request.name}</strong>
              {preset.nameKana ? <span className="text-muted">（{preset.nameKana}）</span> : null}
            </p>
            <p className="text-sm">
              入社日 {fmtDate(request.joinDate, true)}・{preset.employment}・{preset.company}
              {preset.department ? `・${preset.department}` : ""}
            </p>
            {request.status === "NEW" ? <p className="notice text-sm">一度送信済みです。もう一度送ると内容を上書きします。</p> : null}
          </Section>
        ) : (
          <Section title="入社する方">
            <div className="grid grid-cols-3 gap-4">
              <Input label="氏名（漢字）*" id="f-name" name="name" required maxLength={100} placeholder="佐藤 太郎" />
              <Input label="フリガナ" id="f-kana" name="nameKana" maxLength={100} placeholder="サトウ タロウ" />
              <Input label="ローマ字（名刺用）" id="f-roman" name="nameRoman" maxLength={100} placeholder="SATO TARO" />
              <Input label="入社日 *" id="f-join" name="joinDate" type="date" required />
              <Select label="雇用形態 *" id="f-employment" name="employment" required defaultValue="" options={[{ value: "", label: "選んでください", disabled: true }, ...opts(EMPLOYMENTS)]} />
              <Select label="所属会社 *" id="f-company" name="company" required defaultValue="" options={[{ value: "", label: "選んでください", disabled: true }, ...opts(COMPANIES)]} />
            </div>
            <Input label="所属（部署・店舗）" id="f-department" name="department" list="dept-list" maxLength={100} placeholder="例: ms_CRM、ia_代官山店" />
            <datalist id="dept-list">
              {GROUPS.map((g) => (
                <option key={g} value={g} />
              ))}
            </datalist>
          </Section>
        )}

        <Section title="① OA 機器・名刺">
          <div className="grid grid-cols-3 gap-4">
            <Select label="PC" id="f-pc" name="pc" defaultValue="" options={[{ value: "", label: "—" }, ...opts(PC_OPTIONS)]} />
            <fieldset>
              <legend className="field-label">その他 OA</legend>
              <Checks name="oa" options={opts(OA_OPTIONS)} />
            </fieldset>
            <Select label="名刺（必要な方のみ）" id="f-card" name="businessCard" defaultValue="" options={[{ value: "", label: "—" }, ...opts(CARD_OPTIONS)]} />
          </div>
        </Section>

        <Section title="② アカウント">
          <p className="text-xs text-muted">必要なものにチェックしてください。きぬ川・Jinjer などは直接雇用の方のみ、Dialpad は基本的に正社員のみです。</p>
          <Checks name="serviceIds" options={services} />
        </Section>

        <Section title="③ Slack のワークスペース">
          <Checks name="slack" options={opts(SLACK_WORKSPACES)} />
          <Input name="slackOther" maxLength={200} placeholder="一覧にないワークスペース" aria-label="一覧にないワークスペース" />
        </Section>

        <Section title="④ グループアドレス">
          <Textarea name="groupAddresses" maxLength={2000} aria-label="グループアドレス" placeholder={"必要なアドレスを @ 以降まで入力（複数は改行）\n例: customer@mebiusseiyaku.co.jp"} />
        </Section>

        <Section title="その他">
          <Textarea label="必要なツール・PC のスペック" id="f-tools" name="tools" maxLength={2000} placeholder="デザイナー・エンジニアなどで必要なもの（例: SoftEther VPN、Tableau）" />
          <Textarea label="人事・総務への連絡事項" id="f-note" name="note" maxLength={2000} />
          <Input label="入力した方のお名前 *" id="f-submitter" name="submitter" required maxLength={100} placeholder="例: 林 ゆい" />
        </Section>
      </ActionForm>
    </div>
  );
}
