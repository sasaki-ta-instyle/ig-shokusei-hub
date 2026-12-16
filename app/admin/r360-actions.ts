"use server";
/**
 * 管理 → 360度評価 の操作：期を作る・開く・締める（同じトランザクションで review_360 に書く。R360_AUDIENCE=admin の間は書かない）・再計算して反映。
 * 入口で requireActor → lib/talent/access の canAdminR360（lib/authz の r360.admin＝管理者として見ている管理者。AUTH_MODE=open は閉じる）→ 入力検証。
 */
import { revalidatePath } from "next/cache";
import { requireActor } from "@/lib/session";
import * as v from "@/lib/validate";
import { assertTalent, canAdminR360, r360WritesMetric } from "@/lib/talent/access";
import { closeCycle, createCycle, openCycle, recalcCycle, R360Error } from "@/lib/r360/data";
import { R360_PERIOD_KEY } from "@/lib/r360/plan";
import type { ActionResult } from "./actions";

async function run(fn: (actorId: number) => Promise<string>): Promise<ActionResult> {
  const actor = await requireActor();
  assertTalent(canAdminR360(actor));
  try {
    const message = await fn(actor.id);
    revalidatePath("/", "layout");
    return { ok: true, message };
  } catch (err) {
    if (err instanceof v.ValidationError || err instanceof R360Error) return { ok: false, error: err.message };
    const code = (err as { code?: string; cause?: { code?: string } }).code ?? (err as { cause?: { code?: string } }).cause?.code;
    if (code === "23505") return { ok: false, error: "回答中の期がほかにあります。先に締めてください" };
    if (code === "23514") return { ok: false, error: "値の形が正しくありません" };
    throw err;
  }
}

export async function createR360Cycle(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return run(async () => {
    const name = v.text(fd, "name", "名前", { max: 100 });
    const periodKey = v.text(fd, "periodKey", "期間", { max: 6 });
    if (!R360_PERIOD_KEY.test(periodKey)) throw new v.ValidationError("期間は 2027H1 の形で入れてください（H1 = 4〜9 月 / H2 = 10〜3 月）");
    await createCycle({ name, periodKey });
    return "下書きで作りました。「開く」で回答を始めます";
  });
}

export async function openR360Cycle(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return run(async () => {
    const r = await openCycle(v.int(fd, "id", "期", { min: 1 }));
    return `開きました（${r.people} 人を写し、割り当て ${r.assignments} 件）`;
  });
}

export async function closeR360Cycle(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return run(async (actorId) => {
    const r = await closeCycle(v.int(fd, "id", "期", { min: 1 }), actorId, { writeMetric: r360WritesMetric() });
    if (r.written === null) return "締めました。運用テスト中（管理者だけに表示）のため、タレント指標 360度評価（review_360）には書いていません。全員に出した後で「再計算して反映」を押してください";
    return `締めました。360度評価（review_360）に ${r.written} 人分を書きました`;
  });
}

export async function recalcR360Cycle(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return run(async (actorId) => {
    if (!r360WritesMetric()) throw new R360Error("運用テスト中（管理者だけに表示）は review_360 に書きません。360度評価を全員に出してから押してください");
    const r = await recalcCycle(v.int(fd, "id", "期", { min: 1 }), actorId);
    return `360度評価（review_360）に ${r.written} 人分を書き直しました`;
  });
}
