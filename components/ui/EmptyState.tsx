import type { ReactNode } from "react";
import { Budoux } from "./Budoux";

/** 中身が無いとき・準備中のときの表示。icon は Phosphor（size 32）。 */
export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon?: ReactNode;
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="empty-state">
      {icon}
      <h4 className="text-text">{title}</h4>
      {description ? (
        <p className="max-w-xl">
          <Budoux>{description}</Budoux>
        </p>
      ) : null}
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  );
}
