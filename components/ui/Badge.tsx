import type { ReactNode } from "react";
import { PROJECT_STATUS, type BadgeTone, type ProjectStatus } from "@/lib/status";

export type BadgeProps = {
  tone?: BadgeTone;
  /** プロジェクトのステータスを渡すと、表示名と色は lib/status.ts から決まる（children 不要）。 */
  status?: ProjectStatus;
  children?: ReactNode;
};

export function Badge({ tone, status, children }: BadgeProps) {
  const s = status ? PROJECT_STATUS[status] : null;
  const t = tone ?? s?.tone ?? "default";
  return <span className={`badge badge-${t}`}>{children ?? s?.label}</span>;
}
