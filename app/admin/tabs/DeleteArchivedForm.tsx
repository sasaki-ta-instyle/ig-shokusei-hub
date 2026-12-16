/**
 * アーカイブした行の「削除」ボタン（確認あり）。出すのは、アーカイブ済みで archive.delete を持つ人の画面だけ。
 * 保存のフォームとは別のフォーム（行の入力欄は保存のフォームに付いている）。
 */
import { ActionForm, type ActionFormResult } from "@/components/ui";

export function DeleteArchivedForm({
  action,
  id,
  name,
  note,
}: {
  action: (prev: ActionFormResult, fd: FormData) => Promise<ActionFormResult>;
  id: number;
  name: string;
  /** 一緒に消えるもの（確認の文に足す）。 */
  note?: string;
}) {
  return (
    <ActionForm
      action={action}
      submitLabel="削除"
      submitVariant="danger"
      confirmMessage={`「${name}」を削除します。${note ? `${note}。` : ""}元に戻せません。よろしいですか？`}
    >
      <input type="hidden" name="id" value={id} />
    </ActionForm>
  );
}
