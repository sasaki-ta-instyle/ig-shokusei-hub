"use client";
/**
 * アーカイブしたプロジェクトの「削除」（DELETE /api/projects/[id]）。出すのは project.delete を持つ人だけ（サーバでも再判定）。
 * 消せたら職制 DB に戻る。ログ・社外支出があって消せないときは理由を出す。
 */
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Trash } from "@phosphor-icons/react";
import { Button } from "@/components/ui";
import { send } from "./send";

export function DeleteProjectButton({ id, name, backHref }: { id: number; name: string; backHref: string }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const onClick = async () => {
    if (!window.confirm(`「${name}」を削除します。タスク・メンバー・本文・議事録も一緒に消えます。元に戻せません。よろしいですか？`)) return;
    setPending(true);
    setError(null);
    const r = await send("DELETE", `/api/projects/${id}`);
    if (r.ok) {
      router.replace(backHref);
      router.refresh();
      return;
    }
    setPending(false);
    setError(r.error);
  };
  return (
    <span className="inline-flex items-center gap-2">
      <Button size="sm" variant="danger" icon={<Trash size={16} />} onClick={() => void onClick()} disabled={pending}>
        削除
      </Button>
      {error ? <span role="alert" className="text-xs text-error">{error}</span> : null}
    </span>
  );
}
