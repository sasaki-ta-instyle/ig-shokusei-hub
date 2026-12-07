import type { ReactNode } from "react";
import { Budoux } from "./Budoux";

/** ページの見出し。eyebrow（小さい英字ラベル）・説明・右側の操作を持てる。 */
export function PageHeader({
  title,
  eyebrow,
  description,
  actions,
}: {
  title: string;
  eyebrow?: string;
  description?: string;
  actions?: ReactNode;
}) {
  return (
    <header className="mb-8 flex items-end justify-between gap-6">
      <div className="min-w-0">
        {eyebrow ? <div className="eyebrow mb-2">{eyebrow}</div> : null}
        <h2>{title}</h2>
        {description ? (
          <p className="mt-2 max-w-3xl text-muted">
            <Budoux>{description}</Budoux>
          </p>
        ) : null}
      </div>
      {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
    </header>
  );
}
