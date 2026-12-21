/**
 * 担当区分と担当者（管理者だけ）。担当区分（人事・労務・総務・情シス・CR など）ごとに、メンバーと既定の担当者を決める。
 * 選べるのは入退社を使える人（管理者と「労務・総務」の印のある人）。印はメンバー管理で付ける。
 * 下に現場フォームの共通リンク（作る・止める）。
 */
import { asc } from "drizzle-orm";
import { db, schema } from "@/db/client";
import { ActionForm, Badge, Card, Input, PageHeader, Select } from "@/components/ui";
import { loadOnoffMembers } from "@/lib/onoff/task-queries";
import { Check, Fold, STACK_FORM } from "../../_components/ui";
import { requireOnoffAdminPage } from "../../_lib/guard";
import { publicUrl } from "../../_lib/origin";
import { createIntakeLink, createTeam, deleteTeam, setIntakeLinkActive, updateTeam } from "../actions";

type Person = { id: number; name: string };

function TeamFields({ p, team, members, memberIds }: { p: string; team?: { key: string; name: string; sortOrder: number; defaultAssigneeId: number | null }; members: Person[]; memberIds: number[] }) {
  return (
    <>
      <div className="grid grid-cols-3 gap-4">
        <Input label="名前 *" id={`${p}-name`} name="name" required maxLength={50} defaultValue={team?.name} placeholder="例: 人事" />
        <Input label="キー *" id={`${p}-key`} name="key" required maxLength={30} defaultValue={team?.key} placeholder="例: hr" hint="英小文字・数字・ハイフン" />
        <Input label="並び順" id={`${p}-sort`} name="sortOrder" type="number" min={0} defaultValue={team?.sortOrder ?? 0} />
      </div>
      <Select
        label="既定の担当者"
        id={`${p}-default`}
        name="defaultAssigneeId"
        defaultValue={team?.defaultAssigneeId ?? ""}
        options={[{ value: "", label: "未定" }, ...members.map((m) => ({ value: m.id, label: m.name }))]}
      />
      <p className="-mt-2 text-xs text-muted">新しく並ぶ手順の担当者。未定にすると、この区分のメンバー全員の「今週やること」に出ます。</p>
      <fieldset className="flex flex-col gap-2">
        <legend className="field-label">メンバー</legend>
        <div className="flex flex-wrap gap-x-4 gap-y-2">
          {members.map((m) => (
            <Check key={m.id} name="memberIds" value={String(m.id)} label={m.name} defaultChecked={memberIds.includes(m.id)} />
          ))}
        </div>
      </fieldset>
    </>
  );
}

export default async function OnoffTeamsPage() {
  await requireOnoffAdminPage();
  const [teams, teamMembers, onoffMembers, allMembers, links] = await Promise.all([
    db.select().from(schema.hrTeams).orderBy(asc(schema.hrTeams.sortOrder), asc(schema.hrTeams.id)),
    db.select().from(schema.hrTeamMembers),
    loadOnoffMembers(),
    db.select({ id: schema.members.id, name: schema.members.name }).from(schema.members),
    db.select().from(schema.hrIntakeLinks).orderBy(asc(schema.hrIntakeLinks.createdAt), asc(schema.hrIntakeLinks.id)),
  ]);
  const nameOf = new Map(allMembers.map((m) => [m.id, m.name]));
  const linkUrls = await Promise.all(links.map(async (l) => ({ ...l, url: await publicUrl(`/onoff-form/${l.token}`) })));

  return (
    <>
      <PageHeader eyebrow="TEAMS" title="担当区分と担当者" description="手順は担当区分ごとに並びます。区分ごとにメンバーと既定の担当者を決めてください。選べるのは入退社を使える人です。" />

      <div className="flex flex-col gap-4">
        {teams.map((t) => {
          const ids = teamMembers.filter((x) => x.teamId === t.id).map((x) => x.memberId);
          // 印を外した人も、外すまでは一覧に残す
          const members: Person[] = [
            ...onoffMembers,
            ...[...ids, ...(t.defaultAssigneeId ? [t.defaultAssigneeId] : [])]
              .filter((id, i, xs) => xs.indexOf(id) === i && !onoffMembers.some((m) => m.id === id))
              .map((id) => ({ id, name: `${nameOf.get(id) ?? "（不明）"}（入退社の印なし）` })),
          ];
          return (
            <Fold
              key={t.id}
              title={t.name}
              extra={`${t.key}・既定 ${t.defaultAssigneeId ? (nameOf.get(t.defaultAssigneeId) ?? "") : "未定"}・メンバー ${ids.map((id) => nameOf.get(id) ?? "").join("、") || "なし"}`}
            >
              <ActionForm action={updateTeam} submitLabel="保存" className={`${STACK_FORM} gap-4`}>
                <input type="hidden" name="id" value={t.id} />
                <TeamFields p={`team-${t.id}`} team={t} members={members} memberIds={ids} />
              </ActionForm>
              <div className="mt-4">
                <ActionForm action={deleteTeam} submitLabel="この担当区分を削除" submitVariant="danger" confirmMessage={`「${t.name}」を削除しますか？`}>
                  <input type="hidden" name="id" value={t.id} />
                </ActionForm>
                <p className="mt-1 text-xs text-muted">手順ひな形・手順・サービスで使っている区分は削除できません。</p>
              </div>
            </Fold>
          );
        })}
        <Fold title="担当区分を追加">
          <ActionForm action={createTeam} submitLabel="追加" className={`${STACK_FORM} gap-4`}>
            <TeamFields p="team-new" members={onoffMembers} memberIds={[]} />
          </ActionForm>
        </Fold>
      </div>

      <section id="intake-links" className="mt-10 flex flex-col gap-4">
        <h3>現場フォームのリンク</h3>
        <p className="text-sm text-muted">全員共通の入社情報フォームです。リンクを知っている人はログインなしで送れます。漏れたら止めて、新しいリンクを作ってください。</p>
        <Card>
          {linkUrls.length === 0 ? <p className="text-sm text-muted">まだありません。</p> : null}
          <ul className="flex flex-col gap-4">
            {linkUrls.map((l) => (
              <li key={l.id} className="flex items-start justify-between gap-4">
                <span className="flex min-w-0 flex-col gap-1">
                  <span className="flex items-center gap-2">
                    <strong className="text-sm">{l.label}</strong>
                    {l.active ? <Badge tone="success">使える</Badge> : <Badge tone="muted">止めた</Badge>}
                  </span>
                  <code className="break-all rounded-[var(--r-sm)] bg-bg px-2 py-1 text-xs">{l.url}</code>
                </span>
                <ActionForm action={setIntakeLinkActive} submitLabel={l.active ? "止める" : "また使う"} submitVariant={l.active ? "danger" : "secondary"}>
                  <input type="hidden" name="id" value={l.id} />
                  <input type="hidden" name="active" value={l.active ? "0" : "1"} />
                </ActionForm>
              </li>
            ))}
          </ul>
        </Card>
        <ActionForm action={createIntakeLink} submitLabel="リンクを作る">
          <Input label="名前" id="link-label" name="label" required maxLength={50} placeholder="例: 全社用" />
        </ActionForm>
      </section>
    </>
  );
}
