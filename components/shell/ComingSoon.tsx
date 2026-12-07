import { Hammer } from "@phosphor-icons/react/dist/ssr";
import { EmptyState, PageHeader } from "@/components/ui";

/** 段階 2・3 の担当者が中身を作るまでの仮の画面。中身を作ったら差し替える。 */
export function ComingSoon({ title, eyebrow, stage }: { title: string; eyebrow?: string; stage: 2 | 3 }) {
  return (
    <>
      <PageHeader title={title} eyebrow={eyebrow} />
      <EmptyState
        icon={<Hammer size={32} />}
        title="準備中"
        description={`この画面は段階 ${stage} で作ります。`}
      />
    </>
  );
}
