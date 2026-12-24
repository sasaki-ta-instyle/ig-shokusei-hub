"use client";
/**
 * サイドバーの「職制 DB」一覧。管理者（canEdit）は ここで職制を追加・名前変更・アーカイブできる（lib/actions/shokusei.ts）。
 * 戻す・本当に消すのは 管理 → 職制（削除はアーカイブしたものだけ。lib/archive-delete.ts）。
 */
import { useRef, useState, useTransition, type FormEvent } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Archive, Database, PencilSimple, Plus } from "@phosphor-icons/react";
import { addShokusei, archiveShokusei, renameShokusei } from "@/lib/actions/shokusei";
import { Button, Input, Modal } from "@/components/ui";
import { orgColorClass, shokuseiColorKey } from "@/lib/org/colors";
import { isActive } from "./SidebarNav";

/** color：shokusei.color（"default" は色なし。色があればアイコンをその色にする。lib/org/colors.ts）。 */
export type SidebarShokuseiItem = { id: number; code: string; name: string; color?: string };

export function SidebarShokusei({ items, canEdit }: { items: SidebarShokuseiItem[]; canEdit: boolean }) {
  const pathname = usePathname();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [renamingId, setRenamingId] = useState<number | null>(null);
  const [renameError, setRenameError] = useState<string | null>(null);
  /** Enter と blur の二重送信を止める。 */
  const renameBusy = useRef(false);
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<SidebarShokuseiItem | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  if (items.length === 0 && !canEdit) return null;

  function submitRename(item: SidebarShokuseiItem, name: string) {
    if (renameBusy.current) return;
    if (name.trim() === item.name) {
      setRenamingId(null);
      return;
    }
    renameBusy.current = true;
    startTransition(async () => {
      const r = await renameShokusei({ id: item.id, name });
      renameBusy.current = false;
      if (!r.ok) setRenameError(r.error);
      else {
        setRenameError(null);
        setRenamingId(null);
        router.refresh();
      }
    });
  }

  function submitAdd(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    startTransition(async () => {
      const r = await addShokusei({ name: fd.get("name"), code: fd.get("code") });
      if (!r.ok) setAddError(r.error);
      else {
        setAddError(null);
        setAdding(false);
        router.push(`/db/${r.code}`);
        router.refresh();
      }
    });
  }

  function submitDelete(item: SidebarShokuseiItem) {
    startTransition(async () => {
      const r = await archiveShokusei({ id: item.id });
      if (!r.ok) setDeleteError(r.error);
      else {
        setDeleteError(null);
        setDeleting(null);
        if (isActive(pathname, `/db/${item.code}`)) router.push("/");
        router.refresh();
      }
    });
  }

  return (
    <nav className="flex flex-col gap-1" aria-label="職制 DB">
      <div className="nav-section-head">
        <span className="eyebrow">職制 DB</span>
        {canEdit ? (
          <button
            type="button"
            className="nav-icon-btn"
            aria-label="職制を追加"
            title="職制を追加"
            onClick={() => {
              setAddError(null);
              setAdding(true);
            }}
          >
            <Plus size={16} weight="bold" />
          </button>
        ) : null}
      </div>

      {items.map((item) =>
        renamingId === item.id ? (
          <form
            key={item.id}
            className="px-1"
            onSubmit={(e) => {
              e.preventDefault();
              submitRename(item, String(new FormData(e.currentTarget).get("name") ?? ""));
            }}
          >
            <Input
              name="name"
              defaultValue={item.name}
              autoFocus
              maxLength={40}
              disabled={pending}
              aria-label={`${item.name} の新しい名前`}
              onFocus={(e) => e.currentTarget.select()}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  setRenameError(null);
                  setRenamingId(null);
                }
              }}
              onBlur={(e) => submitRename(item, e.currentTarget.value)}
            />
            {renameError ? <div className="field-error">{renameError}</div> : null}
          </form>
        ) : (
          <div key={item.id} className="nav-row">
            <Link
              href={`/db/${item.code}`}
              className="nav-link"
              aria-current={isActive(pathname, `/db/${item.code}`) ? "page" : undefined}
            >
              <Database size={20} className={shokuseiColorKey(item.color) ? `org-icon ${orgColorClass(shokuseiColorKey(item.color))}` : undefined} />
              <span className="truncate">{item.name}</span>
            </Link>
            {canEdit ? (
              <div className="nav-row-actions">
                <button
                  type="button"
                  className="nav-icon-btn"
                  aria-label={`${item.name} の名前を変える`}
                  title="名前を変える"
                  onClick={() => {
                    setRenameError(null);
                    setRenamingId(item.id);
                  }}
                >
                  <PencilSimple size={16} />
                </button>
                <button
                  type="button"
                  className="nav-icon-btn"
                  aria-label={`${item.name} をアーカイブ`}
                  title="アーカイブ"
                  onClick={() => {
                    setDeleteError(null);
                    setDeleting(item);
                  }}
                >
                  <Archive size={16} />
                </button>
              </div>
            ) : null}
          </div>
        ),
      )}

      <Modal open={adding} onClose={() => setAdding(false)} title="職制を追加">
        <form className="flex flex-col gap-4" onSubmit={submitAdd}>
          <Input label="名前" name="name" required maxLength={40} placeholder="例: Creative" autoFocus />
          <Input
            label="コード（URL に使う英小文字）"
            name="code"
            required
            maxLength={16}
            pattern="[a-z][a-z0-9]{0,15}"
            placeholder="例: cr"
            hint="/db/コード がこの職制のページになります。あとから 管理 → 職制 で変えられます"
          />
          <p className="text-xs text-muted">社内外注の単価は仮の 5,000 円/時で入ります。管理 → 職制 で直してください。</p>
          {addError ? <div className="field-error">{addError}</div> : null}
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setAdding(false)}>
              やめる
            </Button>
            <Button variant="primary" type="submit" disabled={pending}>
              追加する
            </Button>
          </div>
        </form>
      </Modal>

      <Modal open={deleting !== null} onClose={() => setDeleting(null)} title="職制をアーカイブ">
        {deleting ? (
          <div className="flex flex-col gap-4">
            <p className="text-sm">
              「{deleting.name}」をサイドバーから消します。プロジェクト・ログ・PL のデータは消えずに残ります。
              戻すときは 管理 → 職制 で「アーカイブ」を外してください。本当に消すときは、そこで「削除」を押します。
            </p>
            {deleteError ? <div className="field-error">{deleteError}</div> : null}
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setDeleting(null)}>
                やめる
              </Button>
              <Button variant="danger" disabled={pending} onClick={() => submitDelete(deleting)}>
                アーカイブする
              </Button>
            </div>
          </div>
        ) : null}
      </Modal>
    </nav>
  );
}
