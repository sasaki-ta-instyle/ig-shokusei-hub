import { MagnifyingGlass } from "@phosphor-icons/react/dist/ssr";
import { ButtonLink, EmptyState } from "@/components/ui";

export default function NotFound() {
  return (
    <EmptyState
      icon={<MagnifyingGlass size={32} />}
      title="ページが見つかりません"
      action={<ButtonLink href="/">ホームへ</ButtonLink>}
    />
  );
}
