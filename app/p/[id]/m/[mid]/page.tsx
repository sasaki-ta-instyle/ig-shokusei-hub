/**
 * 議事録ページ（spec §5 /p/[id]/m/[mid]）：タイトル・日時・参加者・本文（BlockNote）・決定事項をタスクにする。
 * 閲覧は親プロジェクトの project.view、編集は project.editContent。
 */
import "../../../_components/hub.css";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { CaretRight } from "@phosphor-icons/react/dist/ssr";
import { db, schema } from "@/db/client";
import { assertCan, can } from "@/lib/authz";
import { requireActorPage } from "@/lib/session";
import { idParam, loadMasters, loadProject, refOf } from "../../../_lib/data";
import { MeetingEditor } from "../../../_components/MeetingEditor";
import { DeleteMeetingButton } from "./DeleteMeetingButton";

type Props = { params: Promise<{ id: string; mid: string }> };

export const metadata: Metadata = { title: "議事録 | 職制ハブ", openGraph: { title: "議事録 | 職制ハブ" } };

function toJstLocal(d: Date): string {
  return new Date(d.getTime() + 9 * 3600_000).toISOString().slice(0, 16);
}

export default async function MeetingPage({ params }: Props) {
  const actor = await requireActorPage();
  const raw = await params;
  const projectId = idParam(raw.id);
  const meetingId = idParam(raw.mid);
  if (!projectId || !meetingId) notFound();
  const p = await loadProject(projectId);
  if (!p) notFound();
  assertCan(actor, "project.view", refOf(p));
  const [m] = await db
    .select()
    .from(schema.meetings)
    .where(and(eq(schema.meetings.id, meetingId), eq(schema.meetings.projectId, projectId)))
    .limit(1);
  if (!m) notFound();
  const canEdit = can(actor, "project.editContent", refOf(p));
  const masters = await loadMasters();

  return (
    <div className="hub-page">
      <div className="flex flex-col gap-3">
        <nav className="flex flex-wrap items-center gap-1 text-xs text-muted" aria-label="パンくず">
          <Link href={`/p/${p.id}`} className="hover:text-text">
            {p.name}
          </Link>
          <CaretRight size={16} />
          <span>議事録</span>
        </nav>
        <header className="flex items-end justify-between gap-4">
          <div>
            <div className="eyebrow mb-2">MEETING NOTE</div>
            <h2>{m.title}</h2>
          </div>
          {canEdit ? <DeleteMeetingButton meetingId={m.id} projectId={p.id} title={m.title} /> : null}
        </header>
      </div>
      <MeetingEditor
        meetingId={m.id}
        title={m.title}
        heldAtLocal={toJstLocal(m.heldAt)}
        attendeeIds={m.attendeeIds ?? []}
        body={m.body}
        members={masters.members.map((x) => ({ id: x.id, name: x.name }))}
        canEdit={canEdit}
      />
      <p className="text-xs text-muted">
        作ったタスクは <Link href={`/p/${p.id}`} className="underline underline-offset-4">プロジェクトのタスク表</Link> に入ります。
      </p>
    </div>
  );
}
