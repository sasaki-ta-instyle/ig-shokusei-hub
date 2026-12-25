import Link from "next/link";
import type { HrPerson } from "@/db/schema";
import { Input, Select, Textarea } from "@/components/ui";
import { MEMBER_OWNED_NOTE } from "@/lib/onoff/person-owner";
import { isoDate } from "@/lib/onoff/dates";
import { COMPANIES, EMPLOYMENTS } from "@/lib/onoff/options";

/** 職制ハブのメンバーの選択肢（app/onoff/people/hub-link.ts の loadLinkableMembers）。 */
export type HubMemberOption = { id: number; name: string; email: string | null; archived: boolean };

/** ひも付いた職制ハブのメンバー（名前・メールの持ち主）。canEditMember は 管理 → メンバー を開ける人（管理者）。 */
export type LinkedMemberView = { id: number; name: string; email: string | null; archived: boolean; canEditMember: boolean };

/**
 * 社員の入力欄（新規・編集で共通）。「職制ハブのメンバー」は、まだ誰ともひも付いていないメンバーと今のメンバー。空 = ひも付けない（外す）。
 * ひも付いた社員（linked）は、名前・メールを出すだけにする（直すのは職制ハブのメンバー）。在籍中のメンバーからはひも付けを外せない。
 * 職制ハブの雇用区分（社員・アルバイト・派遣・業務委託）が変わるときは「雇用区分の適用日」が要る（職制ハブの雇用区分に 1 行足す）。
 */
export function PersonFields({ p, hubMembers, linked = null }: { p?: HrPerson; hubMembers: HubMemberOption[]; linked?: LinkedMemberView | null }) {
  const extra = p?.emails.filter((e) => e !== p.email).join("\n") ?? "";
  return (
    <>
      {linked ? (
        <div className="flex flex-col gap-1 rounded-[var(--r-sm)] bg-[var(--color-bg)] p-3 text-sm">
          <span>
            <span className="text-muted">氏名</span>　{p?.name}
          </span>
          <span>
            <span className="text-muted">メール</span>　{p?.email ?? "—"}
          </span>
          <span className="text-xs text-muted">
            {MEMBER_OWNED_NOTE}
            {linked.canEditMember ? (
              <>
                （<Link href="/admin?tab=members">管理 → メンバー</Link>）
              </>
            ) : null}
          </span>
        </div>
      ) : null}
      <div className="grid grid-cols-3 gap-4">
        {linked ? null : <Input label="氏名 *" name="name" required defaultValue={p?.name} />}
        <Input label="フリガナ" name="nameKana" defaultValue={p?.nameKana ?? ""} />
        <Input label="社員番号" name="employeeNo" defaultValue={p?.employeeNo ?? ""} placeholder="SmartHR の番号など" />
        <Input label="所属会社" name="company" list="onoff-company-list" defaultValue={p?.company ?? ""} />
        <Input label="所属・部署" name="department" defaultValue={p?.department ?? ""} />
        <Input label="雇用区分" name="employment" list="onoff-employment-list" defaultValue={p?.employment ?? ""} />
        <Select
          label="在籍状況"
          name="status"
          defaultValue={p?.status ?? "ACTIVE"}
          options={[
            { value: "ACTIVE", label: "在籍" },
            { value: "LEFT", label: "退職" },
          ]}
        />
        {linked ? <Input label="雇用区分の適用日" name="employmentEffectiveOn" type="date" hint="社員・アルバイト・派遣・業務委託が変わるときだけ" /> : null}
        <Input label="入社日" name="joinDate" type="date" defaultValue={isoDate(p?.joinDate)} />
        <Input label="退職日" name="leaveDate" type="date" defaultValue={isoDate(p?.leaveDate)} />
      </div>
      <datalist id="onoff-company-list">
        {COMPANIES.map((c) => (
          <option key={c} value={c} />
        ))}
      </datalist>
      <datalist id="onoff-employment-list">
        {EMPLOYMENTS.map((e) => (
          <option key={e} value={e} />
        ))}
      </datalist>
      <div className="grid grid-cols-3 gap-4">
        {linked ? null : <Input label="メールアドレス" name="email" type="email" defaultValue={p?.email ?? ""} />}
        <div className={linked ? "col-span-3" : "col-span-2"}>
          <Textarea label="ほかのアドレス（アカウントの照合用・改行区切り）" name="emails" rows={2} defaultValue={extra} />
        </div>
      </div>
      {linked && !linked.archived ? (
        <>
          <input type="hidden" name="memberId" value={linked.id} />
          <p className="text-sm">
            <span className="text-muted">職制ハブのメンバー</span>　{linked.name}
          </p>
        </>
      ) : (
      <Select
        label="職制ハブのメンバー"
        name="memberId"
        defaultValue={p?.memberId ?? ""}
        options={[
          { value: "", label: "ひも付けない" },
          ...hubMembers.map((m) => ({ value: m.id, label: `${m.name}${m.email ? `（${m.email}）` : ""}${m.archived ? "・アーカイブ済み" : ""}` })),
        ]}
      />
      )}
      <p className="-mt-2 text-xs text-muted">
        {linked && !linked.archived
          ? "職制ハブに在籍している間は、ひも付けを変えられません。"
          : "職制ハブにログインする人だけ。ひも付けると、職制ハブの人のページに入退社の欄が出て、退職の手順でアーカイブできます。"}
      </p>
      <Input label="メモ" name="note" defaultValue={p?.note ?? ""} />
    </>
  );
}
