import { LockKey } from "@phosphor-icons/react/dist/ssr";
import { ButtonLink, EmptyState } from "@/components/ui";

/** ログインが要るとき（HTTP 401）。 */
export default function Unauthorized() {
  return (
    <div className="mx-auto max-w-xl p-12">
      <EmptyState
        icon={<LockKey size={32} />}
        title="ログインしてください"
        action={<ButtonLink href="/login" variant="primary">ログインへ</ButtonLink>}
      />
    </div>
  );
}
