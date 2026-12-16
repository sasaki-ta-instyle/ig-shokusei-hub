"use server";
/**
 * 管理画面の「削除」（アーカイブした職制・会社・ブランド・メンバー・タレントの指標）。
 * 職制長と管理者（archive.delete）。マスタ編集（master.edit）とは別の権限なので、閲覧だけの職制長も消せる。
 * 消せる条件と一緒に消えるものは lib/archive-delete.ts。
 */
import { revalidatePath } from "next/cache";
import { assertCan } from "@/lib/authz";
import { requireActor } from "@/lib/session";
import { deleteArchived, type ArchivedKind } from "@/lib/archive-delete";
import * as v from "@/lib/validate";
import type { ActionResult } from "./actions";

async function run(kind: ArchivedKind, fd: FormData, check?: (actorId: number, id: number) => void): Promise<ActionResult> {
  const actor = await requireActor();
  assertCan(actor, "archive.delete", null);
  try {
    const id = v.id(fd, "id", "id");
    check?.(actor.id, id);
    const { name } = await deleteArchived(kind, id);
    // サイドバー（職制）・選択肢（会社・ブランド・メンバー）にも出るので全体を作り直す
    revalidatePath("/", "layout");
    return { ok: true, message: `「${name}」を削除しました` };
  } catch (err) {
    if (err instanceof v.ValidationError) return { ok: false, error: err.message };
    throw err;
  }
}

export async function deleteArchivedShokusei(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return run("shokusei", fd);
}

export async function deleteArchivedCompany(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return run("company", fd);
}

export async function deleteArchivedBrand(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return run("brand", fd);
}

export async function deleteArchivedMember(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return run("member", fd, (actorId, id) => {
    if (actorId === id) throw new v.ValidationError("自分は削除できません");
  });
}

export async function deleteArchivedTalentMetric(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return run("talentMetric", fd);
}
