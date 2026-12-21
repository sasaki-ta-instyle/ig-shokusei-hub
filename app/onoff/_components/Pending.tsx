import { Hammer } from "@phosphor-icons/react/dist/ssr";
import { EmptyState, PageHeader } from "@/components/ui";

/** 入退社の中で、まだ移していない画面（今週やること・入社・退職者・手順ひな形・担当者）。 */
export function Pending({ title, eyebrow }: { title: string; eyebrow: string }) {
  return (
    <>
      <PageHeader eyebrow={eyebrow} title={title} />
      <EmptyState icon={<Hammer size={32} />} title="準備中" description="この画面は準備中です。" />
    </>
  );
}
