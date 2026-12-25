"use client";
/**
 * メンバー（役割・管理者・主な職制・兼務・上長・パスワード再設定）。編集はモーダル。
 * 外部の人（外部コンサル・派遣・業務委託。docs/spec.md §3「外部」）は「外部」の印・ログインのメール・有効期限・見てよい職制DB と会社DB をここで決める。
 * 外部の人は役割・印・職制・上長を持てず、上長の候補にも出さない（保存処理 lib/members/identity.ts の externalMemberError でも止める）。
 * canDelete（archive.delete）の人には、アーカイブした人の行に「削除」を出す（報酬・グレード・指標の値・上長メモも一緒に消える）。
 * 名前・メールはここが持ち主（保存すると入退社の社員にも写る）。入社日・雇用区分（社員・アルバイト・派遣・業務委託）の持ち主は入退社の社員なので、
 * 一覧とモーダルには今の値だけを出し、直すのは入退社の社員のページ（lib/onoff/person-owner.ts）。
 */
import { useState } from "react";
import Link from "next/link";
import { PencilSimple, UserPlus } from "@phosphor-icons/react";
import { ActionForm, Badge, Button, Input, Modal, Select, Table, Td, Th, SortTh } from "@/components/ui";
import { ADMIN_LABEL, EMPLOYMENT_CATEGORY_LABEL, EXTERNAL_LABEL, OWNER_LABEL, personKindLabel, ROLE_LABEL, ROLE_OPTIONS } from "@/lib/master-labels";
import type { EmploymentCategory, MemberRole } from "@/db/schema";
import { saveMember, setAdminSort } from "../actions";
import { deleteArchivedMember } from "../delete-actions";
import { DeleteArchivedForm } from "./DeleteArchivedForm";
import { EMPLOYMENT_CATEGORY_TONE, type EmploymentRowView } from "./EmploymentEditor";
import { formatDate } from "@/lib/format";
import { PERSON_OWNED_NOTE } from "@/lib/onoff/person-owner";
import { MemberCsvImport } from "./MemberCsvImport";
import type { SortSpec } from "@/lib/table-sort";

export type MemberRow = {
  id: number;
  name: string;
  email: string | null;
  role: MemberRole;
  isAdmin: boolean;
  isOwner: boolean;
  canCreateProject: boolean;
  isBackoffice: boolean;
  slackUserId: string | null;
  primaryShokuseiId: number | null;
  leadMemberId: number | null;
  sortOrder: number;
  archived: boolean;
  extraShokuseiIds: number[];
  /** 雇用区分の履歴（適用日の古い順）。 */
  employmentRows: EmploymentRowView[];
  /** 今日の雇用区分。 */
  employmentNow: EmploymentCategory;
  /** 今日のグレードが I（社長）。 */
  isPresident: boolean;
  /** 入社日（入退社の社員の入社日の写し）。 */
  hireDate: string | null;
  /** ひも付いた入退社の社員（入社日・雇用区分はそこで直す）。 */
  personId: number | null;
  /** 外部の人（members.is_external）。 */
  isExternal: boolean;
  /** 外部の人の有効期限（'YYYY-MM-DD'。この日まで）。null = 期限なし。 */
  externalExpiresOn: string | null;
  /** 外部の人が見てよい職制DB・会社DB（external_access）。 */
  externalShokuseiIds: number[];
  externalCompanyIds: number[];
};

/** 外部の人に選ばせる会社DB（タスク表のスプレッドシートが入っている会社）。 */
export type CompanyDbOption = { id: number; name: string };

export function MembersTab({
  members,
  shokusei,
  companyDbs,
  sort,
  readOnly,
  canDelete,
  selfId,
}: {
  canDelete: boolean;
  /** 自分の行には削除を出さない。 */
  selfId: number;
  sort: SortSpec;
  members: MemberRow[];
  shokusei: { id: number; name: string }[];
  companyDbs: CompanyDbOption[];
  readOnly: boolean;
}) {
  const [editing, setEditing] = useState<MemberRow | "new" | null>(null);
  const nameOfShokusei = (id: number | null) => (id === null ? "—" : (shokusei.find((s) => s.id === id)?.name ?? "—"));
  const nameOfMember = (id: number | null) => (id === null ? "—" : (members.find((m) => m.id === id)?.name ?? "—"));

  return (
    <div className="flex flex-col gap-4">
      {readOnly ? null : (
        <div>
          <Button variant="primary" icon={<UserPlus size={16} />} onClick={() => setEditing("new")}>
            メンバーを追加
          </Button>
        </div>
      )}
      <Table
        head={
          <tr>
            <SortTh action={setAdminSort} table="members" sort={sort} readOnly={readOnly} column="name">名前</SortTh>
            <SortTh action={setAdminSort} table="members" sort={sort} readOnly={readOnly} column="role">役割</SortTh>
            <SortTh action={setAdminSort} table="members" sort={sort} readOnly={readOnly} column="primaryShokusei">主な職制</SortTh>
            <SortTh action={setAdminSort} table="members" sort={sort} readOnly={readOnly} column="extraShokusei">兼務</SortTh>
            <SortTh action={setAdminSort} table="members" sort={sort} readOnly={readOnly} column="lead">上長</SortTh>
            <Th>雇用区分</Th>
            <SortTh action={setAdminSort} table="members" sort={sort} readOnly={readOnly} column="status">状態</SortTh>
            <Th />
          </tr>
        }
      >
        {members.map((m) => (
          <tr key={m.id}>
            <Td className="font-medium">{m.name}</Td>
            <Td>
              <span className="inline-flex items-center gap-2">
                {m.isExternal ? <Badge tone="warning">{EXTERNAL_LABEL}</Badge> : ROLE_LABEL[m.role]}
                {m.isAdmin ? <Badge tone="info">{ADMIN_LABEL}</Badge> : null}
                {m.isOwner ? <Badge tone="info">{OWNER_LABEL}</Badge> : null}
                {m.role === "member" && m.canCreateProject ? <Badge tone="muted">プロジェクト作成</Badge> : null}
                {m.isBackoffice ? <Badge tone="muted">労務・総務</Badge> : null}
              </span>
            </Td>
            <Td>
              {m.isExternal ? (
                <span className="text-xs text-muted">
                  見てよい：{externalScopeLabel(m, nameOfShokusei, companyDbs)}
                  {m.externalExpiresOn ? `（${formatDate(m.externalExpiresOn, { withYear: true })} まで）` : ""}
                </span>
              ) : (
                nameOfShokusei(m.primaryShokuseiId)
              )}
            </Td>
            <Td>{m.extraShokuseiIds.length ? m.extraShokuseiIds.map(nameOfShokusei).join("・") : "—"}</Td>
            <Td>{nameOfMember(m.leadMemberId)}</Td>
            <Td>
              <PersonKindBadge member={m} />
            </Td>
            <Td>{m.archived ? <Badge tone="muted">アーカイブ</Badge> : <Badge tone="success">在籍</Badge>}</Td>
            <Td>
              <div className="flex items-center gap-2">
                {readOnly ? null : (
                  <Button size="sm" variant="ghost" icon={<PencilSimple size={16} />} onClick={() => setEditing(m)}>
                    編集
                  </Button>
                )}
                {canDelete && m.archived && m.id !== selfId ? (
                  <DeleteArchivedForm
                    action={deleteArchivedMember}
                    id={m.id}
                    name={m.name}
                    note="報酬・グレード・手当・指標の値・上長メモなど、この人の記録も一緒に消えます"
                  />
                ) : null}
              </div>
            </Td>
          </tr>
        ))}
      </Table>
      {readOnly ? null : (
        <section className="mt-8">
          <h3 className="mb-3">CSV でまとめて入れる</h3>
          <MemberCsvImport />
        </section>
      )}

      <Modal
        open={editing !== null}
        onClose={() => setEditing(null)}
        title={editing === "new" ? "メンバーを追加" : `${editing?.name ?? ""} を編集`}
      >
        {editing !== null ? (
          <MemberForm
            key={editing === "new" ? "new" : editing.id}
            member={editing === "new" ? null : editing}
            members={members}
            shokusei={shokusei}
            companyDbs={companyDbs}
          />
        ) : null}
        {editing !== null && editing !== "new" && !editing.isExternal ? (
          // 保存後に一覧が作り直されたら、最新の値を出す
          <PersonOwnedSection member={members.find((x) => x.id === editing.id) ?? editing} />
        ) : null}
      </Modal>
    </div>
  );
}

/** 雇用区分の欄：代表 → 社長（グレード I）→ 雇用区分（社員・アルバイト・派遣・業務委託）。社員以外は区分ごとに色を変える。 */
function PersonKindBadge({ member }: { member: Pick<MemberRow, "isOwner" | "isPresident" | "employmentNow"> }) {
  const label = personKindLabel({ isOwner: member.isOwner, isPresident: member.isPresident, category: member.employmentNow });
  // 代表・社長は区分の色ではなく、社員より少し濃い地の色
  const tone = member.isOwner || member.isPresident ? "default" : EMPLOYMENT_CATEGORY_TONE[member.employmentNow];
  return <Badge tone={tone}>{label}</Badge>;
}

/** 入社日・雇用区分（持ち主は入退社の社員。ここでは見るだけ）。 */
function PersonOwnedSection({ member }: { member: MemberRow }) {
  return (
    <section className="mt-6 flex flex-col gap-3 rounded-[var(--r)] bg-bg p-4">
      <h4 className="text-sm font-semibold">入社日・雇用区分</h4>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
        <dt className="text-muted">入社日</dt>
        <dd className="tabular-nums">{member.hireDate ? formatDate(member.hireDate, { withYear: true }) : "未登録"}</dd>
        <dt className="text-muted">雇用区分</dt>
        <dd>
          <PersonKindBadge member={member} />
        </dd>
      </dl>
      {member.employmentRows.length > 0 ? (
        <ul className="flex flex-col gap-1 text-xs text-muted">
          {member.employmentRows.map((r) => (
            <li key={r.id} className="tabular-nums">
              {formatDate(r.effectiveOn, { withYear: true })} から {EMPLOYMENT_CATEGORY_LABEL[r.category]}
              {r.note ? `（${r.note}）` : ""}
            </li>
          ))}
        </ul>
      ) : null}
      <p className="text-xs text-muted">
        {PERSON_OWNED_NOTE}
        {member.personId !== null ? (
          <>
            ：<Link href={`/onoff/people/${member.personId}`}>{member.name} さんの社員のページ</Link>
          </>
        ) : null}
      </p>
    </section>
  );
}

/** 外部の人の見てよい範囲の短い表示（職制DB → 会社DB の順）。 */
function externalScopeLabel(m: MemberRow, nameOfShokusei: (id: number | null) => string, companyDbs: CompanyDbOption[]): string {
  const names = [
    ...m.externalShokuseiIds.map((id) => `${nameOfShokusei(id)} DB`),
    ...m.externalCompanyIds.map((id) => companyDbs.find((c) => c.id === id)?.name ?? "—"),
  ];
  return names.length ? names.join("・") : "なし";
}

function MemberForm({
  member,
  members,
  shokusei,
  companyDbs,
}: {
  member: MemberRow | null;
  members: MemberRow[];
  shokusei: { id: number; name: string }[];
  companyDbs: CompanyDbOption[];
}) {
  const [external, setExternal] = useState(member?.isExternal ?? false);
  const shokuseiOptions = shokusei.map((s) => ({ value: s.id, label: s.name }));
  // 外部の人は上長にできない
  const leadOptions = members.filter((m) => m.id !== member?.id && !m.archived && !m.isExternal).map((m) => ({ value: m.id, label: m.name }));
  return (
    <ActionForm action={saveMember} submitLabel={member ? "保存" : "追加"} className="flex-col !items-stretch">
      {member ? <input type="hidden" name="id" value={member.id} /> : null}
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" name="isExternal" checked={external} onChange={(e) => setExternal(e.target.checked)} className="mt-1" />
        <span>
          {EXTERNAL_LABEL}（外部コンサル・派遣・業務委託など、社内のアカウントを持たない人）
          <span className="block text-xs text-muted">
            登録したメールの Google アカウントでログインし、選んだ職制DB・会社DB のうち本人が関わるプロジェクトとタスクだけを見ます。見るだけで、お金・時間・メンバー一覧などは見えません
          </span>
        </span>
      </label>
      <div className="grid grid-cols-2 gap-4">
        <Input label="名前" name="name" defaultValue={member?.name ?? ""} required />
        <Input
          label={external ? "メール（ログインに使う Google アカウント）" : "メール（任意）"}
          name="email"
          type="email"
          defaultValue={member?.email ?? ""}
          required={external}
        />
        {external ? (
          <input type="hidden" name="role" value="member" />
        ) : (
          <>
            <Select label="役割（実務）" name="role" defaultValue={member?.role ?? "member"} options={ROLE_OPTIONS} />
            <Select
              label="主な職制"
              name="primaryShokuseiId"
              defaultValue={member?.primaryShokuseiId ?? ""}
              placeholder="なし"
              options={shokuseiOptions}
            />
            <Select label="上長" name="leadMemberId" defaultValue={member?.leadMemberId ?? ""} placeholder="なし" options={leadOptions} />
          </>
        )}
        <Input label="並び順" name="sortOrder" type="number" min={0} defaultValue={member?.sortOrder ?? (members.length + 1) * 10} required />
      </div>
      {external ? <ExternalFields member={member} shokusei={shokusei} companyDbs={companyDbs} /> : null}
      {external ? null : (
      <fieldset>
        <legend className="field-label">兼務している職制</legend>
        <div className="grid grid-cols-3 gap-2">
          {shokusei.map((s) => (
            <label key={s.id} className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="extraShokuseiIds" value={s.id} defaultChecked={member?.extraShokuseiIds.includes(s.id)} />
              {s.name}
            </label>
          ))}
        </div>
      </fieldset>
      )}
      <Input
        label={member ? "パスワード再設定（変えるときだけ入力）" : external ? "初期パスワード（任意）" : "初期パスワード"}
        name="newPassword"
        type="password"
        autoComplete="new-password"
        required={!member && !external}
        hint={
          external
            ? "Google でログインする人は空のままでよい。8 文字以上。再設定するとその人のログイン中のセッションは切れます。"
            : "8 文字以上。再設定するとその人のログイン中のセッションは切れます。"
        }
      />
      {external ? null : (
        <>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" name="isAdmin" defaultChecked={member?.isAdmin ?? false} className="mt-1" />
        <span>
          {ADMIN_LABEL}（マスタの編集・全職制を見る）
          <span className="block text-xs text-muted">ふだんは上の役割で動き、サイドバー下の切り替えで管理者になる</span>
        </span>
      </label>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" name="isOwner" defaultChecked={member?.isOwner ?? false} className="mt-1" />
        <span>
          {OWNER_LABEL}（評価面談で全員の人のページを見る）
          <span className="block text-xs text-muted">報酬・指標・360度評価・上長メモ・ダッシュボードを全員分見られ、畳んだところは開いて出る。見るだけで、入力・承認・マスタの編集はできない</span>
        </span>
      </label>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" name="canCreateProject" defaultChecked={member?.canCreateProject ?? false} className="mt-1" />
        <span>
          プロジェクトを作れる（役割がメンバーの人）
          <span className="block text-xs text-muted">在籍する職制に新規プロジェクトを作れる。作ったプロジェクトは、主かタスクの担当になっていれば直せる。見られる範囲はメンバーのまま。職制長・上長はもともと作れる</span>
        </span>
      </label>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" name="isBackoffice" defaultChecked={member?.isBackoffice ?? false} className="mt-1" />
        <span>
          労務・総務
          <span className="block text-xs text-muted">入退社・アカウント・貸与物を扱えます。{ADMIN_LABEL}はもともと扱える</span>
        </span>
      </label>
        </>
      )}
      {/* 外部の人には Slack で知らせない（spec §3「外部」）ので出さない */}
      {external ? null : (
        <Input
          label="Slack のユーザー ID（任意）"
          name="slackUserId"
          defaultValue={member?.slackUserId ?? ""}
          placeholder="U0123ABCD"
          hint="Slack のプロフィールの「メンバー ID をコピー」で出る英数字。入退社の手順の知らせに使う"
        />
      )}
      {member ? (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="archived" defaultChecked={member.archived} />
          アーカイブ（ログインできなくなる）
        </label>
      ) : null}
    </ActionForm>
  );
}

/** 外部の人の欄：有効期限と、見てよい職制DB・会社DB（どちらも複数選べる）。 */
function ExternalFields({
  member,
  shokusei,
  companyDbs,
}: {
  member: MemberRow | null;
  shokusei: { id: number; name: string }[];
  companyDbs: CompanyDbOption[];
}) {
  return (
    <section className="flex flex-col gap-4 rounded-[var(--r)] bg-bg p-4" aria-label="外部の人の設定">
      <Input
        label="有効期限（任意）"
        name="externalExpiresOn"
        type="date"
        defaultValue={member?.externalExpiresOn ?? ""}
        hint="この日まで入れます。過ぎるとログイン中でも次の操作から入れなくなります。空なら期限なし"
       
      />
      <fieldset>
        <legend className="field-label">見てよい職制DB</legend>
        <div className="grid grid-cols-3 gap-2">
          {shokusei.map((s) => (
            <label key={s.id} className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="externalShokuseiIds" value={s.id} defaultChecked={member?.externalShokuseiIds.includes(s.id)} />
              {s.name}
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend className="field-label">見てよい会社DB</legend>
        {companyDbs.length === 0 ? (
          <p className="text-xs text-muted">会社DB のある会社がまだありません（管理 → 会社と売上予算 でタスク表を入れた会社）</p>
        ) : (
          <div className="grid grid-cols-3 gap-2">
            {companyDbs.map((c) => (
              <label key={c.id} className="flex items-center gap-2 text-sm">
                <input type="checkbox" name="externalCompanyIds" value={c.id} defaultChecked={member?.externalCompanyIds.includes(c.id)} />
                {c.name}
              </label>
            ))}
          </div>
        )}
      </fieldset>
      <p className="text-xs text-muted">
        見えるのは、選んだ DB のうち本人がメンバー・担当・責任者・作業に関わる人になっているプロジェクトとタスクだけです。非公開のプロジェクトは見えません
      </p>
    </section>
  );
}
