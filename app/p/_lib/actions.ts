"use server";
/**
 * 段階 2 の作成フォーム（Server Actions）。requireActor → assertCan（mutations 側）→ 検証 → 作成 → 作ったページへ移動。
 */
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireActor } from "@/lib/session";
import * as v from "@/lib/validate";
import type { ActionFormResult } from "@/components/ui/ActionForm";
import { createMeeting, createProject, parseJstDateTime } from "./mutations";
import { parseAgencyTemplate } from "./agency-input";
import { deleteAgencyRate, saveAgencyRate } from "./agency";

export async function createProjectAction(_prev: ActionFormResult, fd: FormData): Promise<ActionFormResult> {
  const actor = await requireActor();
  let id: number;
  try {
    id = await createProject(actor, {
      shokuseiId: v.id(fd, "shokuseiId", "職制"),
      name: v.text(fd, "name", "プロジェクト名", { max: 200 }),
      icon: typeof fd.get("icon") === "string" ? String(fd.get("icon")) : null,
      companyId: v.optionalInt(fd, "companyId", "会社", { min: 1 }),
      status: typeof fd.get("status") === "string" ? String(fd.get("status")) : "",
      kgi: v.optionalText(fd, "kgi", "KGI", { max: 1000 }),
      ownerMemberId: v.optionalInt(fd, "ownerMemberId", "主", { min: 1 }),
      agency: parseAgencyTemplate(fd),
    });
  } catch (err) {
    if (err instanceof v.ValidationError) return { ok: false, error: err.message };
    throw err;
  }
  redirect(`/p/${id}`);
}

export async function createMeetingAction(_prev: ActionFormResult, fd: FormData): Promise<ActionFormResult> {
  const actor = await requireActor();
  let projectId: number;
  let id: number;
  try {
    projectId = v.id(fd, "projectId", "プロジェクト");
    id = await createMeeting(actor, projectId, {
      title: v.text(fd, "title", "タイトル", { max: 200 }),
      heldAt: parseJstDateTime(fd.get("heldAt"), "日時"),
    });
  } catch (err) {
    if (err instanceof v.ValidationError) return { ok: false, error: err.message };
    throw err;
  }
  redirect(`/p/${projectId}/m/${id}`);
}

/** 代行の率の行を足す（同じ相手・同じ適用日は上書き）。agency.manage は app/p/_lib/agency.ts で確かめる。 */
export async function saveAgencyRateAction(_prev: ActionFormResult, fd: FormData): Promise<ActionFormResult> {
  const actor = await requireActor();
  try {
    const projectId = v.id(fd, "projectId", "プロジェクト");
    await saveAgencyRate(actor, projectId, fd);
    revalidatePath(`/p/${projectId}`);
    revalidatePath("/pl");
    return { ok: true, message: "率を保存しました" };
  } catch (err) {
    if (err instanceof v.ValidationError) return { ok: false, error: err.message };
    throw err;
  }
}

/** 代行の率の行を消す（間違えた行の訂正）。 */
export async function deleteAgencyRateAction(_prev: ActionFormResult, fd: FormData): Promise<ActionFormResult> {
  const actor = await requireActor();
  try {
    const projectId = v.id(fd, "projectId", "プロジェクト");
    await deleteAgencyRate(actor, projectId, v.id(fd, "rateId", "率の行"));
    revalidatePath(`/p/${projectId}`);
    revalidatePath("/pl");
    return { ok: true, message: "率の行を消しました" };
  } catch (err) {
    if (err instanceof v.ValidationError) return { ok: false, error: err.message };
    throw err;
  }
}
