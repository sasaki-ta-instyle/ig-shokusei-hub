/**
 * 管理 → 360度評価：三人組（管理者が組む。基本 3 人）と、期を作る・開く・締める・再計算して反映、人ごとの進み具合。
 * タブは lib/talent/access の canAdminR360（lib/authz の r360.admin）の人にだけ出す（app/admin/page.tsx）。保存は ../r360-actions.ts。
 * 締めると、提出済みの他者評価が 1 件以上ある人の他者評価の平均（小数 1 桁）がタレント指標 review_360（期の period_key）に入る（R360_AUDIENCE=admin の運用テスト中は、R360_TESTERS で人を足していても入れない）。
 */
import Link from "next/link";
import { CheckCircle } from "@phosphor-icons/react/dist/ssr";
import { ActionForm, Badge, Budoux, Card, Input, Select, Table, Td, Th } from "@/components/ui";
import { CycleBadge } from "@/app/360/_components/ResultBlocks";
import { cycleProgress, listCycles, type R360Cycle } from "@/lib/r360/data";
import { groupCandidates, listGroups, type R360GroupRow } from "@/lib/r360/groups";
import { R360_GROUP_MAX } from "@/lib/r360/plan";
import { closeR360Cycle, createR360Cycle, deleteR360Group, openR360Cycle, recalcR360Cycle, saveR360Group } from "../r360-actions";

const dt = (d: Date | null) =>
  d ? new Intl.DateTimeFormat("ja-JP", { dateStyle: "short", timeStyle: "short", timeZone: "Asia/Tokyo" }).format(d) : "—";

export async function R360Tab({ cycleParam }: { cycleParam: number | null }) {
  const cycles = await listCycles();
  const selected: R360Cycle | null =
    cycles.find((c) => c.id === cycleParam) ?? cycles.find((c) => c.status === "open") ?? cycles.find((c) => c.status === "closed") ?? null;
  const progress = selected && selected.status !== "draft" ? await cycleProgress(selected.id) : [];
  const hasOpen = cycles.some((c) => c.status === "open");
  const reflectable = progress.filter((p) => p.peerSubmitted > 0).length;
  const [groups, candidates] = await Promise.all([listGroups(), groupCandidates()]);
  const grouped = new Set(groups.flatMap((g) => g.members.map((m) => m.id)));
  const ungrouped = candidates.filter((m) => !grouped.has(m.id));

  return (
    <div className="flex flex-col gap-8">
      <p className="max-w-3xl text-sm text-muted">
        <Budoux>
          評価し合う組は下の「三人組」で管理者が組みます（基本 3 人、端数は 2〜4 人。1 人が入れる組は 1 つ）。組は人のページにも「三人組」として出ます。結果を見られる人は組ではなく上長ラインで決まります（本人・上長・職制長・管理者）。期を開くと、その時点の組で割り当てを作ります（組の全員に自己評価、同じ組の相手ごとに他者評価）。回答中に組を組み替えると、その期の割り当てにもすぐ効きます（中途入社の人を入れればその期から答えられ、外した人のまだ提出していない割り当ては消えます。提出済みは残します）。締めると回答・提出はできなくなり、提出済みの他者評価が 1 件以上ある人の他者評価の平均をタレント指標「360度評価」に書きます（管理者だけに出している運用テスト中は書かず、全員に出した後で「再計算して反映」で書きます）。
        </Budoux>
      </p>

      <GroupsSection groups={groups} candidates={candidates} ungrouped={ungrouped} hasOpen={hasOpen} />

      <div className="grid grid-cols-[1fr_2fr] gap-6">
        <Card title="期を作る">
          <ActionForm action={createR360Cycle} submitLabel="下書きで作る" className="flex-wrap items-end">
            <Input id="r360-name" label="名前" name="name" required maxLength={100} placeholder="2027年 上期 360度評価" />
            <Input
              id="r360-period"
              label="期間（review_360 に書く期）"
              name="periodKey"
              required
              pattern="\d{4}H[12]"
              placeholder="2027H1"
              hint="H1 = 4〜9 月 / H2 = 10〜3 月"
            />
          </ActionForm>
        </Card>

        <div>
          <h4 className="mb-3">期の一覧</h4>
          {cycles.length === 0 ? (
            <p className="text-sm text-muted">まだありません</p>
          ) : (
            <Table
              dense
              head={
                <tr>
                  <Th>名前</Th>
                  <Th className="w-20">期間</Th>
                  <Th className="w-20">状態</Th>
                  <Th className="w-32">開いた / 締めた</Th>
                  <Th className="w-px" />
                </tr>
              }
            >
              {cycles.map((c) => (
                <tr key={c.id}>
                  <Td>
                    <Link href={`/admin?tab=r360&cycle=${c.id}`} className={c.id === selected?.id ? "font-semibold" : undefined}>
                      {c.name}
                    </Link>
                  </Td>
                  <Td className="tabular-nums">{c.periodKey}</Td>
                  <Td>
                    <CycleBadge status={c.status} />
                  </Td>
                  <Td className="tabular-nums whitespace-nowrap text-xs text-muted">
                    {dt(c.openedAt)}
                    <br />
                    {dt(c.closedAt)}
                  </Td>
                  <Td className="w-px whitespace-nowrap">
                    {c.status === "draft" ? (
                      <ActionForm
                        action={openR360Cycle}
                        submitLabel="開く"
                        disabled={hasOpen}
                        confirmMessage={`「${c.name}」を開きます。今の三人組で割り当てを作ります。`}
                      >
                        <input type="hidden" name="id" value={c.id} />
                      </ActionForm>
                    ) : c.status === "open" ? (
                      <ActionForm
                        action={closeR360Cycle}
                        submitLabel="締める"
                        submitVariant="danger"
                        confirmMessage={`「${c.name}」を締めます。締めた後は回答・提出できません。全員に出しているときは、他者評価の平均を 360度評価（${c.periodKey}）に書きます。`}
                      >
                        <input type="hidden" name="id" value={c.id} />
                      </ActionForm>
                    ) : (
                      <ActionForm
                        action={recalcR360Cycle}
                        submitLabel="再計算して反映"
                        submitVariant="secondary"
                        confirmMessage={`「${c.name}」の他者評価の平均を計算し直し、360度評価（${c.periodKey}）に書き直します。`}
                      >
                        <input type="hidden" name="id" value={c.id} />
                      </ActionForm>
                    )}
                  </Td>
                </tr>
              ))}
            </Table>
          )}
          {hasOpen ? <p className="mt-2 text-xs text-muted">回答中の期を締めるまで、ほかの期は開けません</p> : null}
        </div>
      </div>

      {selected && selected.status !== "draft" ? (
        <section aria-label="進み具合">
          <div className="mb-3 flex flex-wrap items-center gap-3">
            <h4>{selected.name} の進み具合</h4>
            <CycleBadge status={selected.status} />
            <span className="text-sm text-muted">
              他者評価が 1 件以上提出された人：<span className="tabular-nums">{reflectable}</span> 人
            </span>
          </div>
          <Table
            dense
            head={
              <tr>
                <Th>名前</Th>
                <Th num>評価する（提出 / 割り当て）</Th>
                <Th>自己評価</Th>
                <Th num>他者からの評価（提出 / 割り当て）</Th>
                <Th className="w-px" />
              </tr>
            }
          >
            {progress.map((p) => (
              <tr key={p.memberId}>
                <Td className="font-semibold">{p.name}</Td>
                <Td num>
                  {p.rated} / {p.toRate}
                </Td>
                <Td>
                  {p.selfSubmitted ? (
                    <Badge tone="success">
                      <CheckCircle size={14} weight="bold" aria-hidden />
                      提出済み
                    </Badge>
                  ) : (
                    <Badge>未提出</Badge>
                  )}
                </Td>
                <Td num>
                  {p.peerSubmitted} / {p.peerAssigned}
                </Td>
                <Td className="w-px whitespace-nowrap">
                  <Link href={`/360/results/${selected.id}/${p.memberId}`}>結果</Link>
                </Td>
              </tr>
            ))}
          </Table>
        </section>
      ) : null}
    </div>
  );
}

const slots = Array.from({ length: R360_GROUP_MAX }, (_, i) => i);

/** 三人組：組ごとに顔ぶれを選んで保存・消す。選択肢はほかの組に入っていない在籍メンバー（と、その組の今の人）。 */
function GroupsSection({
  groups,
  candidates,
  ungrouped,
  hasOpen,
}: {
  groups: R360GroupRow[];
  candidates: { id: number; name: string }[];
  ungrouped: { id: number; name: string }[];
  hasOpen: boolean;
}) {
  const optionsFor = (g: R360GroupRow | null) => {
    const others = new Set(groups.filter((x) => x.id !== g?.id).flatMap((x) => x.members.map((m) => m.id)));
    const list = candidates.filter((m) => !others.has(m.id)).map((m) => ({ value: m.id, label: m.name }));
    // アーカイブ済みの人がまだ組に残っていれば、外せるように選択肢に出す
    for (const m of g?.members ?? []) if (m.archived) list.push({ value: m.id, label: `${m.name}（アーカイブ済み）` });
    return list;
  };
  const effect = hasOpen ? "回答中の期の割り当てにもすぐ効きます。" : "";
  return (
    <section aria-label="三人組">
      <h4 className="mb-3">三人組</h4>
      <div className="flex flex-col gap-2">
        {groups.length === 0 ? <p className="text-sm text-muted">まだありません。下で組を作ってください</p> : null}
        {groups.map((g, i) => (
          <div key={g.id} className="flex flex-wrap items-center gap-3">
            <span className="w-16 shrink-0 text-sm text-muted tabular-nums">組 {i + 1}</span>
            <ActionForm action={saveR360Group} submitLabel="保存" submitVariant="secondary" className="flex-wrap">
              <input type="hidden" name="groupId" value={g.id} />
              {slots.map((s) => (
                <div key={s} className="w-40">
                  <Select
                    name="memberId"
                    aria-label={`組 ${i + 1} の ${s + 1} 人目`}
                    options={optionsFor(g)}
                    placeholder="—"
                    defaultValue={g.members[s]?.id ?? ""}
                  />
                </div>
              ))}
            </ActionForm>
            <ActionForm
              action={deleteR360Group}
              submitLabel="消す"
              submitVariant="danger"
              confirmMessage={`組 ${i + 1}（${g.members.map((m) => m.name).join("・")}）を消します。${effect}`}
            >
              <input type="hidden" name="groupId" value={g.id} />
            </ActionForm>
          </div>
        ))}
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <span className="w-16 shrink-0 text-sm text-muted">新しい組</span>
          <ActionForm action={saveR360Group} submitLabel="組を作る" className="flex-wrap">
            {slots.map((s) => (
              <div key={s} className="w-40">
                <Select name="memberId" aria-label={`新しい組の ${s + 1} 人目`} options={optionsFor(null)} placeholder="—" defaultValue="" />
              </div>
            ))}
          </ActionForm>
        </div>
      </div>
      <p className="mt-3 text-sm text-muted">
        組に入っていない在籍メンバー（<span className="tabular-nums">{ungrouped.length}</span> 人）：
        {ungrouped.length === 0 ? "なし" : ungrouped.map((m) => m.name).join("・")}
      </p>
      {hasOpen ? <p className="mt-1 text-xs text-muted">回答中の期があります。組を保存・消すと、その期の割り当てにもすぐ効きます</p> : null}
    </section>
  );
}
