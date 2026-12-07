import { ProhibitInset } from "@phosphor-icons/react/dist/ssr";
import { ButtonLink, EmptyState } from "@/components/ui";

/** assertCan で拒否されたとき（HTTP 403）。 */
export default function Forbidden() {
  return (
    <EmptyState
      icon={<ProhibitInset size={32} />}
      title="この画面を見る権限がありません"
      description="権限は役割と所属している職制で決まります。必要なら管理者に相談してください。"
      action={<ButtonLink href="/">ホームへ</ButtonLink>}
    />
  );
}
