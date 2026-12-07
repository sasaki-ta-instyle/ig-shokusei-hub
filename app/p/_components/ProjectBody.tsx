"use client";
/** プロジェクト本文（BlockNote）。1.5 秒デバウンスで PUT /api/projects/[id]/body に保存。 */
import { useCallback } from "react";
import { BlockEditor } from "./BlockEditor";
import { send } from "./send";

export function ProjectBody({ projectId, body, editable }: { projectId: number; body: unknown; editable: boolean }) {
  const save = useCallback((doc: unknown[]) => send("PUT", `/api/projects/${projectId}/body`, { body: doc }), [projectId]);
  return <BlockEditor initialContent={body} editable={editable} save={save} />;
}
