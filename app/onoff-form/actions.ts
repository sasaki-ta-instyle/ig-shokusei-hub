"use server";
/**
 * 現場の入社情報フォームの送信（ログイン不要。middleware の例外は /onoff-form/ だけ）。
 * 通すのはトークンだけ：使っている共通リンク（hr_intake_links.active）か、依頼中・未処理の専用リンク（request_token）。判定は intakeTarget。
 *  - 共通リンク：入社する方の情報も含めて 1 人分ずつ新しく受付
 *  - 依頼リンク：入社する方の欄は人事が入れた内容のまま、残りを現場が埋める（取り込むまでは上書き）
 * 入力は lib/onoff/intake.ts の readIntake（選択肢・長さの上限から外れたら拒否）。
 */
import { eq } from "drizzle-orm";
import { db, schema } from "@/db/client";
import * as v from "@/lib/validate";
import { loadCreatableServices } from "@/lib/onoff/case-queries";
import { INTAKE_TOKEN_RE, intakeDataOf, intakeTarget, readIntake } from "@/lib/onoff/intake";
import { writeAudit } from "@/lib/onoff/store";
import { revalidateOnoff, type ActionResult } from "../onoff/_lib/guard";

const CLOSED = "このリンクは使えません。人事にお問い合わせください";

export async function submitIntakeForm(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  const token = fd.get("token");
  if (typeof token !== "string" || !INTAKE_TOKEN_RE.test(token)) return { ok: false, error: CLOSED };
  const I = schema.hrIntakeSubmissions;
  try {
    const result = await db.transaction(async (tx): Promise<ActionResult> => {
      const [request] = await tx.select().from(I).where(eq(I.requestToken, token)).for("update");
      const [link] = request ? [] : await tx.select().from(schema.hrIntakeLinks).where(eq(schema.hrIntakeLinks.token, token));
      const target = intakeTarget(token, link, request);
      if (target === "closed") return { ok: false, error: CLOSED };
      const services = (await loadCreatableServices(tx)).map((s) => ({ id: s.id, name: s.name }));
      if (target === "request") {
        const r = readIntake(fd, services, { name: request.name, joinDate: request.joinDate, data: intakeDataOf(request.data) });
        await tx.update(I).set({ status: "NEW", submittedAt: new Date(), submitterName: r.submitter, data: r.data }).where(eq(I.id, request.id));
        await writeAudit(tx, { id: null, name: `現場：${r.submitter}` }, { entity: "intake", entityId: request.id, action: "受付", summary: `依頼した入社情報が届きました：${request.name}` });
        return { ok: true, message: `${request.name} さんの情報を送信しました。直したいときは、もう一度送信してください（人事が取り込むまでは上書きされます）。` };
      }
      const r = readIntake(fd, services, null);
      const [sub] = await tx.insert(I).values({ linkId: link.id, name: r.name, submitterName: r.submitter, joinDate: r.joinDate, data: r.data }).returning();
      await writeAudit(tx, { id: null, name: `現場：${r.submitter}` }, { entity: "intake", entityId: sub.id, action: "受付", summary: `入社情報を受付：${r.name}` });
      return { ok: true, message: `${r.name} さんの情報を送信しました。ほかの方も入力する場合は、このまま内容を書き換えて送信してください。` };
    });
    if (result?.ok) revalidateOnoff();
    return result;
  } catch (err) {
    if (err instanceof v.ValidationError) return { ok: false, error: err.message };
    throw err;
  }
}
