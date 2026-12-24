"use client";
/**
 * 組織図の 1 人。リーダーの印・添え字（兼・代理・委・派）・メモ（マウスを乗せる / フォーカスで出す）。
 * href があれば人のページへのリンク、無ければ文字（メモがあるときだけフォーカスできるようにする）。
 */
import Link from "next/link";
import { Tooltip } from "@/components/ui";

export type OrgPersonView = {
  name: string;
  suffix: string | null;
  isLeader: boolean;
  note: string | null;
  href: string | null;
};

function NameText({ person, describedBy }: { person: OrgPersonView; describedBy?: { "aria-describedby": string } }) {
  const cls = `org-person-name ${person.note ? "tooltip-trigger" : ""}`;
  if (person.href) {
    return (
      <Link href={person.href} className={cls} {...describedBy}>
        {person.name}
      </Link>
    );
  }
  return describedBy ? (
    <span className={cls} tabIndex={0} {...describedBy}>
      {person.name}
    </span>
  ) : (
    <span className={cls}>{person.name}</span>
  );
}

export function OrgPersonName({ person }: { person: OrgPersonView }) {
  return (
    <span className="org-person">
      {person.note ? (
        <Tooltip content={person.note}>{(d) => <NameText person={person} describedBy={d} />}</Tooltip>
      ) : (
        <NameText person={person} />
      )}
      {person.suffix ? <span className="org-suffix">{person.suffix}</span> : null}
      {person.isLeader ? <span className="badge org-band org-leader">リーダー</span> : null}
    </span>
  );
}
