"use client";
/**
 * BlockNote 本体（SSR しないよう ./BlockEditor から dynamic import される）。
 * 変更から 1.5 秒で save() を呼ぶ（保存中／保存済み／保存できません を表示）。編集権限が無ければ読み取り専用。
 */
import "@blocknote/mantine/style.css";
import "./blocknote-flat.css";
import { useCallback, useEffect, useRef, useState } from "react";
import { useCreateBlockNote } from "@blocknote/react";
import { BlockNoteView } from "@blocknote/mantine";
import { ja } from "@blocknote/core/locales";
import type { Block, PartialBlock } from "@blocknote/core";
import type { SendResult } from "./send";

export type EditorApi = {
  /** 選んだ行のテキスト（選択が無ければ、未完了のチェックリスト全部）。 */
  candidates: () => { text: string; source: "selection" | "checklist" }[];
};

export type BlockEditorProps = {
  initialContent: unknown;
  editable: boolean;
  save: (doc: unknown[]) => Promise<SendResult>;
  onReady?: (api: EditorApi) => void;
  placeholderNote?: string;
};

const DEBOUNCE_MS = 1500;

type InlineLike = { type?: string; text?: string; content?: unknown };
function inlineText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((c: InlineLike) => (typeof c?.text === "string" ? c.text : c?.type === "link" ? inlineText(c.content) : ""))
    .join("");
}

function flatten(blocks: Block[]): Block[] {
  return blocks.flatMap((b) => [b, ...flatten(b.children as Block[])]);
}

function asInitial(v: unknown): PartialBlock[] | undefined {
  return Array.isArray(v) && v.length > 0 ? (v as PartialBlock[]) : undefined;
}

export default function BlockEditorImpl({ initialContent, editable, save, onReady }: BlockEditorProps) {
  const editor = useCreateBlockNote({ dictionary: ja, initialContent: asInitial(initialContent) });
  const [state, setState] = useState<"idle" | "dirty" | "saving" | "saved" | "error">("idle");
  const [error, setError] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saving = useRef(false);
  const again = useRef(false);

  const flush = useCallback(async () => {
    if (saving.current) {
      again.current = true;
      return;
    }
    saving.current = true;
    // 保存中にさらに変更があれば、終わってからもう一度保存する
    do {
      again.current = false;
      setState("saving");
      const r = await save(editor.document as unknown[]);
      if (r.ok) {
        setError(null);
        setState("saved");
      } else {
        setError(r.error);
        setState("error");
      }
    } while (again.current);
    saving.current = false;
  }, [editor, save]);

  useEffect(() => {
    onReady?.({
      candidates: () => {
        const selected = editor.getSelection()?.blocks as Block[] | undefined;
        if (selected && selected.length > 0) {
          return flatten(selected)
            .map((b) => inlineText(b.content).trim())
            .filter(Boolean)
            .map((text) => ({ text, source: "selection" as const }));
        }
        return flatten(editor.document as Block[])
          .filter((b) => b.type === "checkListItem" && !(b.props as { checked?: boolean }).checked)
          .map((b) => inlineText(b.content).trim())
          .filter(Boolean)
          .map((text) => ({ text, source: "checklist" as const }));
      },
    });
  }, [editor, onReady]);

  // 保存前にページを離れようとしたら止める
  useEffect(() => {
    const h = (e: BeforeUnloadEvent) => {
      if (state === "dirty" || state === "saving") e.preventDefault();
    };
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, [state]);

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  return (
    <div className="hub-editor">
      <div className="hub-editor-status text-xs" role="status" aria-live="polite">
        {!editable ? (
          <span className="text-muted">読み取り専用（編集の権限がありません）</span>
        ) : state === "dirty" ? (
          <span className="text-muted">未保存の変更</span>
        ) : state === "saving" ? (
          <span className="text-muted">保存中…</span>
        ) : state === "saved" ? (
          <span className="text-[var(--color-badge-success-fg)]">保存済み</span>
        ) : state === "error" ? (
          <span className="text-error">保存できませんでした：{error}</span>
        ) : (
          <span className="text-muted">「/」でブロックを追加。変更は自動で保存します</span>
        )}
      </div>
      <BlockNoteView
        editor={editor}
        editable={editable}
        theme="light"
        onChange={() => {
          if (!editable) return;
          setState("dirty");
          if (timer.current) clearTimeout(timer.current);
          timer.current = setTimeout(() => void flush(), DEBOUNCE_MS);
        }}
      />
    </div>
  );
}
