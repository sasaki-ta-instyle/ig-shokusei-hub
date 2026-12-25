"use client";
/**
 * ボード（ステータス列）。カードを別の列へドラッグするとステータスを変える（PATCH /api/projects/[id]、サーバで project.editProps を再判定）。
 * 動かせないカード（権限なし）はドラッグできない。
 */
import { useState } from "react";
import Link from "next/link";
import { DndContext, PointerSensor, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { LockSimple } from "@phosphor-icons/react";
import { Badge, ItemIcon } from "@/components/ui";
import { PROJECT_STATUS, type ProjectStatus } from "@/lib/status";
import { formatDateRange } from "@/lib/format";
import { SaverMessage, useSaver } from "@/app/p/_components/useSaver";

export type BoardCard = {
  id: number;
  name: string;
  icon: string | null;
  status: ProjectStatus;
  company: string | null;
  endDate: string | null;
  members: string[];
  isPrivate: boolean;
  canMove: boolean;
};

export function Board({ columns, cards }: { columns: ProjectStatus[]; cards: BoardCard[] }) {
  const { status, run } = useSaver();
  const [local, setLocal] = useState(cards);
  const [prevCards, setPrevCards] = useState(cards);
  if (prevCards !== cards) {
    setPrevCards(cards);
    setLocal(cards);
  }
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }));

  function onDragEnd(e: DragEndEvent) {
    const id = Number(e.active.id);
    const to = e.over?.id as ProjectStatus | undefined;
    const card = local.find((c) => c.id === id);
    if (!card || !to || card.status === to) return;
    setLocal((l) => l.map((c) => (c.id === id ? { ...c, status: to } : c)));
    void run("PATCH", `/api/projects/${id}`, { status: to }, `「${card.name}」を${PROJECT_STATUS[to].label}にしました`).then((r) => {
      if (!r.ok) setLocal(cards);
    });
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex min-h-5 justify-end">
        <SaverMessage status={status} />
      </div>
      <DndContext id="project-board" sensors={sensors} onDragEnd={onDragEnd}>
        <div className="hub-board">
          {columns.map((s) => (
            <Column key={s} status={s} cards={local.filter((c) => c.status === s)} />
          ))}
        </div>
      </DndContext>
    </div>
  );
}

function Column({ status, cards }: { status: ProjectStatus; cards: BoardCard[] }) {
  const { setNodeRef, isOver } = useDroppable({ id: status });
  return (
    <section ref={setNodeRef} className={`hub-board-col ${isOver ? "is-over" : ""}`} aria-label={PROJECT_STATUS[status].label}>
      <div className="flex items-center justify-between">
        <Badge status={status} />
        <span className="num text-xs text-muted">{cards.length}</span>
      </div>
      {cards.map((c) => (
        <Card key={c.id} card={c} />
      ))}
    </section>
  );
}

function Card({ card }: { card: BoardCard }) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({ id: card.id, disabled: !card.canMove });
  return (
    <article
      ref={setNodeRef}
      className={`hub-card ${card.canMove ? "is-draggable" : ""} ${isDragging ? "is-dragging" : ""}`}
      style={transform ? { transform: `translate3d(${transform.x}px, ${transform.y}px, 0)` } : undefined}
      {...attributes}
      {...listeners}
    >
      <Link href={`/p/${card.id}`} className="text-sm font-medium hover:underline" onPointerDown={(e) => e.stopPropagation()}>
        {card.isPrivate ? <LockSimple size={16} className="mr-1 inline" aria-label="非公開" /> : null}
        <ItemIcon icon={card.icon} className="mr-1 inline align-[-2px]" />
        {card.name}
      </Link>
      <div className="flex flex-wrap gap-x-3 text-xs text-muted">
        {card.company ? <span>{card.company}</span> : null}
        {card.endDate ? <span className="num">{formatDateRange(null, card.endDate, { withYear: true })}</span> : null}
      </div>
      {card.members.length > 0 ? <div className="text-xs text-muted">{card.members.join("、")}</div> : null}
    </article>
  );
}
