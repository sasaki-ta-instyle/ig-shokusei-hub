"use client";
/** BlockNote を SSR せずに読み込む入口（サーバ側でブラウザ API を触ってこけないように）。 */
import dynamic from "next/dynamic";
import type { BlockEditorProps } from "./BlockEditorImpl";

export type { BlockEditorProps, EditorApi } from "./BlockEditorImpl";

export const BlockEditor = dynamic<BlockEditorProps>(() => import("./BlockEditorImpl"), {
  ssr: false,
  loading: () => <div className="hub-editor hub-editor-loading text-sm text-muted">本文を読み込み中…</div>,
});
