import type { HTMLAttributes, ReactNode } from "react";

export type CardProps = HTMLAttributes<HTMLDivElement> & {
  /** default = surface、accent = surface-2（1 段濃い）、dark = 文字色の面。 */
  tone?: "default" | "accent" | "dark";
  title?: ReactNode;
  /** タイトル右側（ボタンなど）。 */
  actions?: ReactNode;
};

/** 背景の段差で浮かせるカード（border・shadow なし）。 */
export function Card({ tone = "default", title, actions, className, children, ...rest }: CardProps) {
  const toneClass = tone === "accent" ? "card-accent" : tone === "dark" ? "card-dark" : "";
  return (
    <div className={["card", toneClass, className ?? ""].join(" ")} {...rest}>
      {title || actions ? (
        <div className="mb-4 flex items-center justify-between gap-4">
          {title ? <h4>{title}</h4> : <span />}
          {actions}
        </div>
      ) : null}
      {children}
    </div>
  );
}
