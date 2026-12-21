/**
 * 入退社 wave 2 の純関数：祝日・営業日・期日の計算と再計算・ひな形の条件・アカウント台帳の動かし方・社員への反映・
 * 名刺の一覧・今週やること・週次通知・現場フォーム（読み方・受け付けるトークン）・定期実行の鍵・middleware の公開範囲。
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import type { HrCase } from "@/db/schema";
import { JP_HOLIDAYS } from "@/lib/holidays-data";
import { backupSheets, SHEET_CASES, SHEET_INFO } from "@/lib/onoff/backup";
import {
  caseEmails,
  caseProgress,
  newPersonFromCase,
  personPatchForCaseStatus,
  personPatchFromCase,
  planServiceAction,
  selectTemplates,
  sortCaseTasks,
  taskFromTemplate,
  taskStatusPatch,
  templateApplies,
  type TemplateForTask,
} from "@/lib/onoff/cases";
import { crRows, crSheetCsv, stepLabel } from "@/lib/onoff/cr-sheet";
import { checkSecret, cronGate } from "@/lib/onoff/cron-auth";
import { addDays, isoDate, parseDate } from "@/lib/onoff/dates";
import { isJpHoliday } from "@/lib/onoff/holidays";
import { EMPTY_INTAKE, intakeCaseNote, intakeDataOf, intakeJinjerGroup, intakeTarget, intakeTaskAdjustments, readIntake } from "@/lib/onoff/intake";
import { addBusinessDays, computeDue, defaultTiming, dueFromInput, endOfWeek, offsetLabel, recalcDues } from "@/lib/onoff/schedule";
import { homeBucket, readWho, whoKey } from "@/lib/onoff/task-view";
import { buildWeeklyDigests, digestBlockReason, type DigestTask } from "@/lib/onoff/weekly-notify";
import { middleware } from "@/middleware";
import { can, type Actor } from "@/lib/authz";
import { HUB_TEMPLATES } from "@/db/onoff-seed-data";
import { blockingReports, memberEmailError, newHubMemberError } from "@/lib/members/identity";
import { hubTaskDoneError } from "@/lib/onoff/cases";
import { caseGlance } from "@/lib/onoff/glance";
import { HUB_KEY_KIND, isHubKey } from "@/lib/onoff/options";
import { ValidationError } from "@/lib/validate";

const D = (s: string) => parseDate(s)!;

// ── 祝日・営業日 ────────────────────────────────────────

describe("isJpHoliday", () => {
  it("2025〜2028 は職制ハブの祝日表（lib/holidays-data.ts）と 1 日も違わない", () => {
    const diff: string[] = [];
    for (let d = D("2025-01-01"); d <= D("2028-12-31"); d = addDays(d, 1)) {
      const iso = isoDate(d);
      if (isJpHoliday(d) !== Object.hasOwn(JP_HOLIDAYS, iso)) diff.push(iso);
    }
    expect(diff).toEqual([]);
    expect(isJpHoliday(D("2028-01-03"))).toBe(false); // 2028-01-01 は土曜なので振替休日は無い
  });
  it("振替休日・国民の休日も祝日", () => {
    expect(isJpHoliday(D("2026-05-06"))).toBe(true); // 憲法記念日の振替
    expect(isJpHoliday(D("2026-09-22"))).toBe(true); // 国民の休日
    expect(isJpHoliday(D("2026-09-24"))).toBe(false);
  });
});

describe("addBusinessDays", () => {
  it("土日と祝日を飛ばす（前後どちらにも）", () => {
    // 2026-05-07（木）の 3 営業日前：5/6 振替・5/5・5/4・5/3（日）・5/2（土）を飛ばして 5/1・4/30・4/28（4/29 昭和の日）
    expect(isoDate(addBusinessDays(D("2026-05-07"), -3))).toBe("2026-04-28");
    // 金曜の 1 営業日後は月曜
    expect(isoDate(addBusinessDays(D("2026-12-18"), 1))).toBe("2026-12-21");
    expect(isoDate(addBusinessDays(D("2026-12-18"), 0))).toBe("2026-12-18");
  });
});

// ── 期日 ─────────────────────────────────────────────

const JOIN = { joinDate: D("2026-12-01"), lastWorkDate: null, leaveDate: null };
const LEAVE = { joinDate: null, lastWorkDate: D("2026-12-25"), leaveDate: D("2026-12-31") };

describe("computeDue", () => {
  it("起点の日付から日数（または営業日）を足す", () => {
    expect(isoDate(computeDue({ anchor: "JOIN_DATE", offsetDays: -50, businessDays: false }, JOIN))).toBe("2026-10-12");
    expect(isoDate(computeDue({ anchor: "JOIN_DATE", offsetDays: -1, businessDays: true }, JOIN))).toBe("2026-11-30");
  });
  it("最終出勤日が無ければ退職日、退職日が無ければ最終出勤日で数える", () => {
    expect(isoDate(computeDue({ anchor: "LAST_DAY", offsetDays: 0, businessDays: false }, LEAVE))).toBe("2026-12-25");
    expect(isoDate(computeDue({ anchor: "LAST_DAY", offsetDays: 0, businessDays: false }, { ...LEAVE, lastWorkDate: null }))).toBe("2026-12-31");
    expect(isoDate(computeDue({ anchor: "LEAVE_DATE", offsetDays: 1, businessDays: false }, { ...LEAVE, leaveDate: null }))).toBe("2026-12-26");
  });
  it("期日なし・起点の日付が無いときは null", () => {
    expect(computeDue({ anchor: "NONE", offsetDays: 3, businessDays: false }, JOIN)).toBeNull();
    expect(computeDue({ anchor: "JOIN_DATE", offsetDays: 0, businessDays: false }, LEAVE)).toBeNull();
  });
});

describe("recalcDues", () => {
  const rule = { anchor: "JOIN_DATE" as const, offsetDays: -7, businessDays: false };
  it("基準日を変えたら、手で変えていない手順だけ計算し直す（変わらないものは返さない）", () => {
    const tasks = [
      { id: 1, ...rule, dueDate: D("2026-11-24"), dueOverridden: false },
      { id: 2, ...rule, dueDate: D("2026-11-20"), dueOverridden: true },
      { id: 3, anchor: "NONE" as const, offsetDays: 0, businessDays: false, dueDate: null, dueOverridden: false },
    ];
    expect(recalcDues(tasks, { ...JOIN, joinDate: D("2026-12-08") })).toEqual([{ id: 1, dueDate: D("2026-12-01") }]);
    expect(recalcDues(tasks, JOIN)).toEqual([]);
  });
  it("does not recompute an overridden due even when the base date is removed", () => {
    const tasks = [{ id: 2, ...rule, dueDate: D("2026-11-20"), dueOverridden: true }];
    expect(recalcDues(tasks, { joinDate: null, lastWorkDate: null, leaveDate: null })).toEqual([]);
  });
});

describe("dueFromInput", () => {
  it("計算どおりの日付に戻したら「手で変更」を外す。空欄は期日なし", () => {
    expect(dueFromInput(D("2026-11-24"), D("2026-11-24"))).toEqual({ dueDate: D("2026-11-24"), dueOverridden: false });
    expect(dueFromInput(D("2026-11-20"), D("2026-11-24"))).toEqual({ dueDate: D("2026-11-20"), dueOverridden: true });
    expect(dueFromInput(null, D("2026-11-24"))).toEqual({ dueDate: null, dueOverridden: true });
    expect(dueFromInput(null, null)).toEqual({ dueDate: null, dueOverridden: false });
  });
});

describe("表示用の文言", () => {
  it("defaultTiming・offsetLabel", () => {
    expect(defaultTiming("JOIN_DATE", -14)).toBe("入社日の2週間前");
    expect(defaultTiming("LEAVE_DATE", 3)).toBe("退職日の3日後");
    expect(defaultTiming("NONE", 0)).toBe("確定後すぐ");
    expect(offsetLabel({ anchor: "JOIN_DATE", offsetDays: -3, businessDays: true })).toBe("入社日 -3営業日");
    expect(offsetLabel({ anchor: "LAST_DAY", offsetDays: 0, businessDays: false })).toBe("最終出勤日 当日");
  });
});

// ── ひな形 → 手順 ──────────────────────────────────────

function tpl(id: number, over: Partial<TemplateForTask> = {}): TemplateForTask {
  return {
    id,
    teamId: 1,
    timing: "入社日",
    category: null,
    title: `手順${id}`,
    doneCondition: null,
    anchor: "JOIN_DATE",
    offsetDays: 0,
    businessDays: false,
    inputKey: null,
    serviceId: null,
    serviceAction: null,
    sortOrder: id * 10,
    employments: [],
    companies: [],
    ...over,
  };
}

describe("templateApplies / selectTemplates", () => {
  const c = { employment: "正社員", company: "INSTYLE GROUP" };
  it("空の条件は全員。雇用区分・会社の両方に合うときだけ", () => {
    expect(templateApplies({ employments: [], companies: [] }, c)).toBe(true);
    expect(templateApplies({ employments: ["正社員"], companies: [] }, c)).toBe(true);
    expect(templateApplies({ employments: ["派遣"], companies: [] }, c)).toBe(false);
    expect(templateApplies({ employments: [], companies: ["メビウス製薬"] }, c)).toBe(false);
  });
  it("退職：サービスの削除手順は、その人が持っているサービスだけ", () => {
    const ts = [tpl(1), tpl(2, { serviceId: 10, serviceAction: "DELETE" }), tpl(3, { serviceId: 11, serviceAction: "DELETE" })];
    expect(selectTemplates(ts, c, { heldServiceIds: new Set([11]) }).map((t) => t.id)).toEqual([1, 3]);
  });
  it("入社：作るアカウントを選んだら、作成手順は選んだものだけ（条件に合わなくても入れる）", () => {
    const ts = [tpl(1), tpl(2, { serviceId: 10, serviceAction: "CREATE" }), tpl(3, { serviceId: 11, serviceAction: "CREATE", employments: ["派遣"] })];
    expect(selectTemplates(ts, c, { chosenServiceIds: new Set([11]) }).map((t) => t.id)).toEqual([1, 3]);
    expect(selectTemplates(ts, c).map((t) => t.id)).toEqual([1, 2]);
  });
  it("taskFromTemplate は期日を計算し、担当者は既定（無ければ null）", () => {
    const d = taskFromTemplate(tpl(5, { offsetDays: -7, inputKey: "email" }), JOIN, undefined);
    expect(d).toMatchObject({ templateId: 5, dueDate: D("2026-11-24"), assigneeId: null, inputKey: "email" });
    expect(taskFromTemplate(tpl(5), JOIN, 7).assigneeId).toBe(7);
  });
});

describe("caseProgress / sortCaseTasks", () => {
  it("対象外は数えない。期限切れは未完了で期日が今日より前", () => {
    const p = caseProgress(
      [
        { status: "DONE", dueDate: D("2026-12-01") },
        { status: "TODO", dueDate: D("2026-12-01") },
        { status: "TODO", dueDate: D("2026-12-30") },
        { status: "NA", dueDate: D("2026-12-01") },
      ],
      D("2026-12-21"),
    );
    expect(p).toEqual({ total: 3, done: 1, overdue: 1, pct: 33 });
  });
  it("期日なし（確定後すぐ）→ 期日順 → 並び順", () => {
    const rows = [
      { id: 1, anchor: "JOIN_DATE", dueDate: D("2026-12-01"), sortOrder: 20 },
      { id: 2, anchor: "NONE", dueDate: null, sortOrder: 50 },
      { id: 3, anchor: "JOIN_DATE", dueDate: D("2026-12-01"), sortOrder: 10 },
      { id: 4, anchor: "JOIN_DATE", dueDate: null, sortOrder: 0 },
    ];
    expect(sortCaseTasks(rows).map((r) => r.id)).toEqual([2, 3, 1, 4]);
  });
});

// ── アカウント台帳・社員への反映 ───────────────────────────

describe("planServiceAction", () => {
  it("作成の手順：完了で作る / 停止・削除済みなら戻す / 利用中なら何もしない、戻すと作ったものを外す", () => {
    expect(planServiceAction("CREATE", true, null)).toEqual({ type: "create" });
    expect(planServiceAction("CREATE", true, { id: 9, status: "DELETED" })).toEqual({ type: "reactivate", accountId: 9 });
    expect(planServiceAction("CREATE", true, { id: 9, status: "STOPPED" })).toEqual({ type: "reactivate", accountId: 9 });
    expect(planServiceAction("CREATE", true, { id: 9, status: "ACTIVE" })).toEqual({ type: "none" });
    expect(planServiceAction("CREATE", false, { id: 9, status: "ACTIVE" })).toEqual({ type: "removeCreated" });
  });
  it("削除の手順：完了で削除済み、戻すと利用中に", () => {
    expect(planServiceAction("DELETE", true, null)).toEqual({ type: "markDeleted" });
    expect(planServiceAction("DELETE", false, null)).toEqual({ type: "restoreDeleted" });
  });
  it("taskStatusPatch は完了のときだけ時刻と人を残す", () => {
    const now = new Date("2026-12-21T01:00:00Z");
    expect(taskStatusPatch("DONE", 3, now)).toEqual({ status: "DONE", doneAt: now, doneById: 3 });
    expect(taskStatusPatch("NA", 3, now)).toEqual({ status: "NA", doneAt: null, doneById: null });
  });
});

describe("社員への反映", () => {
  it("退職の案件を完了 → 退職（退職日、無ければ最終出勤日）。戻したら在籍。入社は触らない", () => {
    expect(personPatchForCaseStatus({ kind: "LEAVE", leaveDate: null, lastWorkDate: D("2026-12-25") }, "DONE")).toEqual({ status: "LEFT", leaveDate: D("2026-12-25") });
    expect(personPatchForCaseStatus({ kind: "LEAVE", leaveDate: D("2026-12-31"), lastWorkDate: null }, "ACTIVE")).toEqual({ status: "ACTIVE" });
    expect(personPatchForCaseStatus({ kind: "JOIN", leaveDate: null, lastWorkDate: null }, "DONE")).toBeNull();
  });
  it("アドレスは小文字・重なりなしで足していく（主なアドレスは空のときだけ）", () => {
    expect(caseEmails("Taro@Instyle.group\nshop@example.co.jp taro@instyle.group")).toEqual(["taro@instyle.group", "shop@example.co.jp"]);
    const base = { kind: "JOIN" as const, name: "山田", nameKana: null, company: "INSTYLE GROUP", department: null, employment: "正社員", joinDate: JOIN.joinDate, lastWorkDate: null, leaveDate: null };
    expect(personPatchFromCase({ ...base, email: "New@x.jp" }, { email: "old@x.jp", emails: ["old@x.jp"] })).toMatchObject({ email: "old@x.jp", emails: ["old@x.jp", "new@x.jp"], name: "山田" });
    expect(personPatchFromCase({ ...base, kind: "LEAVE", leaveDate: D("2026-12-31"), email: null }, { email: null, emails: [] })).toEqual({ leaveDate: D("2026-12-31"), email: null, emails: [] });
    expect(newPersonFromCase({ ...base, email: "a@x.jp" })).toMatchObject({ name: "山田", email: "a@x.jp", emails: ["a@x.jp"] });
  });
});

// ── 名刺・マグネット ────────────────────────────────────

describe("crRows / crSheetCsv", () => {
  const c = { id: 1, name: "山田 花子", company: "INSTYLE GROUP", joinDate: D("2026-12-01") } as unknown as HrCase;
  it("手順は名前で拾い、無ければ —", () => {
    const [row] = crRows([
      {
        c,
        tasks: [
          { title: "Dialpad を発行する", status: "DONE", dueDate: D("2026-11-20") },
          { title: "名刺を作成する", status: "TODO", dueDate: D("2026-11-10") },
          { title: "マグネットを作る", status: "NA", dueDate: null },
        ],
      },
    ]);
    expect(stepLabel(row.steps.dialpad)).toBe("済");
    expect(stepLabel(row.steps.card)).toMatch(/^11\/10/);
    expect(stepLabel(row.steps.magnet)).toBe("対象外");
    expect(stepLabel(row.steps.portal)).toBe("—");
    const csv = crSheetCsv([row]);
    expect(csv[0][0]).toBe("入社日");
    expect(csv[1][1]).toBe("山田 花子");
    expect(csv).toHaveLength(2);
  });
});

// ── 今週やること・週次通知 ────────────────────────────────

describe("今週やること", () => {
  const today = D("2026-12-21"); // 月曜
  it("週の終わりは日曜（日曜ならその日）", () => {
    expect(isoDate(endOfWeek(today))).toBe("2026-12-27");
    expect(isoDate(endOfWeek(D("2026-12-27")))).toBe("2026-12-27");
  });
  it("期限切れ / 今週 / 来週 / 再来週以降 / 期日なし", () => {
    const we = endOfWeek(today);
    const nw = addDays(we, 7);
    expect([D("2026-12-20"), today, D("2026-12-27"), D("2026-12-28"), D("2027-01-03"), D("2027-01-04"), null].map((d) => homeBucket(d, today, we, nw))).toEqual([0, 1, 1, 2, 2, 3, 4]);
  });
  it("?who= は me / all / team-<id> / member-<id>。知らない値は me", () => {
    expect(readWho(undefined)).toEqual({ kind: "me" });
    expect(readWho("all")).toEqual({ kind: "all" });
    expect(readWho("team-3")).toEqual({ kind: "team", id: 3 });
    expect(readWho("member-0")).toEqual({ kind: "me" });
    expect(readWho(["all"])).toEqual({ kind: "me" });
    expect(whoKey({ kind: "member", id: 5 })).toBe("member-5");
  });
});

describe("buildWeeklyDigests", () => {
  const today = D("2026-12-21");
  const t = (id: number, due: string, assigneeId: number | null, teamId = 1): DigestTask => ({ id, title: `手順${id}`, dueDate: D(due), assigneeId, teamId, caseKind: "JOIN", caseName: "山田" });
  const members = [
    { id: 1, name: "A", slackUserId: "U01", teamIds: new Set([1]) },
    { id: 2, name: "B", slackUserId: null, teamIds: new Set([2]) },
    { id: 3, name: "C", slackUserId: "U03", teamIds: new Set<number>() },
  ];
  it("担当者に送る。担当者未定はその担当区分の全員に。手順の無い人には作らない", () => {
    const ds = buildWeeklyDigests([t(1, "2026-12-18", 1), t(2, "2026-12-24", null, 1), t(3, "2026-12-24", null, 2)], members, today, "https://x/onoff");
    expect(ds.map((d) => [d.name, d.lines.length])).toEqual([
      ["A", 2],
      ["B", 1],
    ]);
    expect(ds[0].lines[0]).toMatch(/^:red_circle: /);
    expect(ds[0].text).toContain("期限切れ 1件");
    expect(JSON.stringify(ds[0].blocks)).toContain("https://x/onoff");
  });
  it("送らない理由のある人も手順はまとめ、理由を付けて返す（送るかは実行側が決める）", () => {
    const ds = buildWeeklyDigests([t(1, "2026-12-24", 1)], [{ ...members[0], blockedReason: "アーカイブ済み" }], today, "u");
    expect(ds.map((d) => [d.name, d.blockedReason])).toEqual([["A", "アーカイブ済み"]]);
  });
  it("週次 DM は入退社を使える人（管理者・労務・総務の印）だけ。オーナー・印なし・アーカイブ済みには送らない", () => {
    const base = { id: 1, name: "A", role: "member" as const, isAdmin: false, isOwner: false, isBackoffice: false, archived: false };
    expect(digestBlockReason({ ...base, isBackoffice: true })).toBeNull();
    expect(digestBlockReason({ ...base, role: "chief", isAdmin: true })).toBeNull();
    expect(digestBlockReason(base)).toMatch(/入退社を使えない/);
    expect(digestBlockReason({ ...base, role: "chief" })).toMatch(/入退社を使えない/);
    expect(digestBlockReason({ ...base, isBackoffice: true, isOwner: true })).toMatch(/入退社を使えない/);
    expect(digestBlockReason({ ...base, isAdmin: true, isOwner: true })).toMatch(/入退社を使えない/);
    expect(digestBlockReason({ ...base, isBackoffice: true, archived: true })).toBe("アーカイブ済み");
  });
  it("30 行を超えたら残りは件数だけ", () => {
    const many = Array.from({ length: 35 }, (_, i) => t(i + 1, "2026-12-24", 1));
    const [d] = buildWeeklyDigests(many, members, today, "u");
    expect(JSON.stringify(d.blocks)).toContain("…ほか 5件");
  });
});

// ── 現場フォーム ──────────────────────────────────────

function form(entries: [string, string][]): FormData {
  const fd = new FormData();
  for (const [k, x] of entries) fd.append(k, x);
  return fd;
}
const SERVICES = [
  { id: 1, name: "Slack" },
  { id: 2, name: "Google Workspace" },
];
const BASE: [string, string][] = [
  ["submitter", "林"],
  ["name", "佐藤 太郎"],
  ["joinDate", "2027-01-05"],
  ["company", "INSTYLE GROUP"],
  ["employment", "正社員"],
];

describe("readIntake", () => {
  it("共通リンク：入社する方の欄も読む。選択肢とサービスはフォームに出したものだけ", () => {
    const r = readIntake(form([...BASE, ["serviceIds", "2"], ["oa", "マウス"], ["pc", "ノートPC"], ["slack", "INSTYLE GROUP"]]), SERVICES, null);
    expect(r).toMatchObject({ name: "佐藤 太郎", submitter: "林", joinDate: D("2027-01-05") });
    expect(r.data).toMatchObject({ company: "INSTYLE GROUP", employment: "正社員", serviceIds: [2], serviceNames: ["Google Workspace"], oa: ["マウス"], pc: "ノートPC" });
  });
  it("知らないサービス・選択肢外の値・長すぎる値・入社日なしは拒否", () => {
    expect(() => readIntake(form([...BASE, ["serviceIds", "99"]]), SERVICES, null)).toThrow(ValidationError);
    expect(() => readIntake(form([...BASE, ["pc", "自作PC"]]), SERVICES, null)).toThrow(ValidationError);
    expect(() => readIntake(form([...BASE.filter(([k]) => k !== "company"), ["company", "どこか"]]), SERVICES, null)).toThrow(ValidationError);
    expect(() => readIntake(form([...BASE, ["note", "あ".repeat(2001)]]), SERVICES, null)).toThrow(ValidationError);
    expect(() => readIntake(form(BASE.filter(([k]) => k !== "joinDate")), SERVICES, null)).toThrow(ValidationError);
    expect(() => readIntake(form(BASE.filter(([k]) => k !== "submitter")), SERVICES, null)).toThrow(ValidationError);
  });
  it("依頼リンク：入社する方の欄はフォームの値を使わず、人事が入れた内容のまま", () => {
    const fixed = { name: "鈴木 一郎", joinDate: D("2027-02-01"), data: { ...EMPTY_INTAKE, company: "メビウス製薬", employment: "派遣", nameKana: "スズキ" } };
    const r = readIntake(form([["submitter", "林"], ["name", "別人"], ["company", "INSTYLE GROUP"], ["note", "よろしく"]]), SERVICES, fixed);
    expect(r).toMatchObject({ name: "鈴木 一郎", joinDate: D("2027-02-01") });
    expect(r.data).toMatchObject({ company: "メビウス製薬", employment: "派遣", nameKana: "スズキ", note: "よろしく" });
  });
  it("保存した内容は形の合わない値を空にして読む", () => {
    expect(intakeDataOf({ pc: 3, oa: ["マウス", 1], note: "x" })).toMatchObject({ pc: "", oa: ["マウス"], note: "x" });
    expect(intakeDataOf(null)).toEqual(EMPTY_INTAKE);
  });
  it("取り込み：PC・OA・名刺・Slack の希望を手順へ、所属が選択肢にあれば Jinjer へ", () => {
    const d = { ...EMPTY_INTAKE, pc: "不要", oa: [], businessCard: "MEBIUS", slack: ["INSTYLE GROUP"], slackOther: "外部WS", department: "ms_CRM", tools: "Figma" };
    expect(intakeTaskAdjustments(d)).toEqual([
      { title: "ノート PC を用意する", patch: { status: "NA" } },
      { title: "トラックパッド / キーボードを用意する", patch: { status: "NA" } },
      { title: "名刺を作成する", patch: { note: "名刺：MEBIUS" } },
      { title: "Slack（所属 WS）に招待する", patch: { note: "ワークスペース：INSTYLE GROUP・外部WS" } },
    ]);
    expect(intakeJinjerGroup(d, ["ms_CRM"])).toEqual({ group: "ms_CRM", mainClock: "ms_CRM" });
    expect(intakeJinjerGroup(d, ["ia_代官山店"])).toEqual({});
    expect(intakeCaseNote(d, "林")).toContain("【現場の入社情報（林 さん）】");
  });
});

describe("intakeTarget（公開フォームが受け付けるトークン）", () => {
  const tok = "a".repeat(24);
  it("public form rejects inactive link", () => {
    expect(intakeTarget(tok, { active: false }, null)).toBe("closed");
  });
  it("知らないトークン・形の違うトークン・処理済みの依頼は受け付けない", () => {
    expect(intakeTarget(tok, null, null)).toBe("closed");
    expect(intakeTarget("short", { active: true }, null)).toBe("closed");
    expect(intakeTarget("../" + tok, { active: true }, null)).toBe("closed");
    expect(intakeTarget(tok, null, { status: "IMPORTED" })).toBe("closed");
    expect(intakeTarget(tok, null, { status: "DISMISSED" })).toBe("closed");
  });
  it("使っている共通リンク・依頼中・送り直し（未処理）は受け付ける", () => {
    expect(intakeTarget(tok, { active: true }, null)).toBe("link");
    expect(intakeTarget(tok, null, { status: "REQUESTED" })).toBe("request");
    expect(intakeTarget(tok, null, { status: "NEW" })).toBe("request");
  });
});

// ── 定期実行の鍵 ──────────────────────────────────────

describe("cron の鍵", () => {
  const ENV = "ONOFF_TEST_SECRET";
  afterEach(() => {
    delete process.env[ENV];
  });
  const req = (h?: string) => new Request("http://x/api/onoff/cron/weekly-notify", { headers: h === undefined ? {} : { "x-cron-secret": h } });
  it("cron rejects missing secret（ヘッダが無い・違う → 401）", async () => {
    process.env[ENV] = "s3cret";
    expect(cronGate(req(), ENV, "x-cron-secret")?.status).toBe(401);
    expect(cronGate(req("wrong"), ENV, "x-cron-secret")?.status).toBe(401);
    expect(cronGate(req("s3cret2"), ENV, "x-cron-secret")?.status).toBe(401);
    expect(cronGate(req("s3cret"), ENV, "x-cron-secret")).toBeNull();
  });
  it("env が無い・空なら、正しそうなヘッダでも 503（通さない）", () => {
    expect(cronGate(req("anything"), ENV, "x-cron-secret")?.status).toBe(503);
    process.env[ENV] = "   ";
    expect(cronGate(req(""), ENV, "x-cron-secret")?.status).toBe(503);
  });
  it("checkSecret", () => {
    expect(checkSecret(undefined, "x")).toBe("unconfigured");
    expect(checkSecret("x", null)).toBe("unauthorized");
    expect(checkSecret("x", "x")).toBe("ok");
  });
});

// ── バックアップ ──────────────────────────────────────

describe("backupSheets", () => {
  it("does not include intake tokens（現場フォームのトークンは出さない）", () => {
    const sheets = backupSheets({ cases: [], tasks: [], people: [], accounts: [], assets: [] }, (id) => `u/${id}`, D("2026-12-21"), new Date("2026-12-21T00:00:00Z"));
    expect(Object.keys(sheets)).toContain(SHEET_CASES);
    expect(Object.keys(sheets)).toContain(SHEET_INFO);
    expect(JSON.stringify(sheets)).not.toMatch(/token|トークン/i);
  });
});

// ── middleware の公開範囲 ───────────────────────────────

describe("middleware（入退社の公開範囲）", () => {
  const saved = process.env.AUTH_MODE;
  beforeEach(() => {
    process.env.AUTH_MODE = "password";
  });
  afterEach(() => {
    if (saved === undefined) delete process.env.AUTH_MODE;
    else process.env.AUTH_MODE = saved;
  });
  const run = (path: string, method = "GET") => middleware(new NextRequest(new URL(`http://localhost${path}`), { method }));
  const passes = (r: Response) => r.headers.get("x-middleware-next") === "1";

  it("passes /onoff-form/x（ページとその送信）と /api/onoff/cron/*", async () => {
    expect(passes(await run("/onoff-form/x"))).toBe(true);
    expect(passes(await run("/onoff-form/x", "POST"))).toBe(true);
    expect(passes(await run("/api/onoff/cron/weekly-notify"))).toBe(true);
    expect(passes(await run("/api/onoff/cron/backup-data"))).toBe(true);
  });
  it("still blocks /onoff と似た名前のパス", async () => {
    for (const p of ["/onoff", "/onoff/cases", "/onoff/intake", "/onoff-form", "/onoff-formx/y", "/api/onoff/cases/cr-sheet", "/api/onoff/cron"]) {
      const r = await run(p);
      expect(passes(r), p).toBe(false);
      expect([307, 401], p).toContain(r.status);
    }
  });
});

// ── 職制ハブとの連携（登録・アーカイブ・権限・一目の集計） ─────────────

function actorOf(role: Actor["role"], over: Partial<Actor> = {}): Actor {
  return { id: 10, name: "x", role, baseRole: role === "admin" ? "chief" : role, isAdmin: role === "admin", primaryShokuseiId: 1, shokuseiIds: new Set([1]), subordinateIds: new Set(), ...over };
}

describe("onoff.registerMember", () => {
  it("onoff.use と同じ人：管理者として見ている管理者と、労務・総務の印のある人", () => {
    expect(can(actorOf("admin"), "onoff.registerMember", null)).toBe(true);
    expect(can(actorOf("member", { isBackoffice: true }), "onoff.registerMember", null)).toBe(true);
  });
  it("does not let a plain member, the owner or a logged-out user register members", () => {
    expect(can(actorOf("member"), "onoff.registerMember", null)).toBe(false);
    expect(can(actorOf("chief", { isAdmin: true }), "onoff.registerMember", null)).toBe(false);
    expect(can(actorOf("member", { isOwner: true, isBackoffice: true }), "onoff.registerMember", null)).toBe(false);
    expect(can(null, "onoff.registerMember", null)).toBe(false);
  });
});

describe("メンバーのメール・名前（lib/members/identity.ts）", () => {
  const others = [
    { id: 1, name: "佐々木", email: "sasaki-ta@instyle.group" },
    { id: 2, name: "山田", email: "yamada@instyle.group" },
  ];
  it("memberEmailError：形・画面の URL と同じ・他の人と同じ @ より前（自分は除く）", () => {
    expect(memberEmailError("x", others, null)).toBe("メールの形が正しくありません");
    expect(memberEmailError("onoff@instyle.group", others, null)).toMatch(/画面の URL と同じ/);
    expect(memberEmailError("onoff-form@instyle.group", others, null)).toMatch(/画面の URL と同じ/);
    expect(memberEmailError("yamada@example.com", others, null)).toMatch(/山田 さんと同じ/);
    expect(memberEmailError("yamada@example.com", others, 2)).toBeNull();
    expect(memberEmailError("tanaka@instyle.group", others, null)).toBeNull();
  });
  it("newHubMemberError：会社のドメインだけ・メールと名前の重なりを止める", () => {
    expect(newHubMemberError("田中", "tanaka@gmail.com", others, "instyle.group")).toMatch(/@instyle.group/);
    expect(newHubMemberError("田中", "tanaka@evil-instyle.group", others, "instyle.group")).toMatch(/@instyle.group/);
    expect(newHubMemberError("田中", "yamada@instyle.group", others, "instyle.group")).toMatch(/山田 さんと同じ/);
    expect(newHubMemberError("山田", "yamada2@instyle.group", others, "instyle.group")).toMatch(/同じ名前/);
    expect(newHubMemberError("田中", "tanaka@instyle.group", others, "instyle.group")).toBeNull();
  });
});

describe("職制ハブの手順", () => {
  it("blockingReports：在籍中の部下がいればその人たち（アーカイブ済みの部下・自分は除く）", () => {
    const rows = [
      { id: 2, name: "B", leadMemberId: 1, archivedAt: null },
      { id: 3, name: "C", leadMemberId: 1, archivedAt: new Date() },
      { id: 4, name: "D", leadMemberId: 9, archivedAt: null },
    ];
    expect(blockingReports(1, rows)).toEqual(["B"]);
    expect(blockingReports(9, rows)).toEqual(["D"]);
    expect(blockingReports(5, rows)).toEqual([]);
  });
  it("hubTaskDoneError：登録はひも付いてから、アーカイブはアーカイブしてからでないとチェックだけで完了にしない", () => {
    expect(hubTaskDoneError("hubMember", null)).toMatch(/先に「職制ハブに登録する」/);
    expect(hubTaskDoneError("hubMember", { archived: false })).toBeNull();
    expect(hubTaskDoneError("hubArchive", null)).toMatch(/対象外/);
    expect(hubTaskDoneError("hubArchive", { archived: false })).toMatch(/先に職制ハブのメンバーをアーカイブ/);
    expect(hubTaskDoneError("hubArchive", { archived: true })).toBeNull();
  });
  it("登録は入社、アーカイブは退職の手順だけ", () => {
    expect(HUB_KEY_KIND).toEqual({ hubMember: "JOIN", hubArchive: "LEAVE" });
    expect(isHubKey("hubMember")).toBe(true);
    expect(isHubKey("email")).toBe(false);
    expect(isHubKey("toString")).toBe(false);
  });
  it("seed の職制ハブの手順は労務・入社 3 営業日前と退職日", () => {
    expect(HUB_TEMPLATES.map((t) => [t.kind, t.team, t.inputKey, t.anchor, t.offsetDays, t.businessDays ?? false])).toEqual([
      ["JOIN", "labor", "hubMember", "JOIN_DATE", -3, true],
      ["LEAVE", "labor", "hubArchive", "LEAVE_DATE", 0, false],
    ]);
  });
});

describe("caseGlance", () => {
  it("対象外を除いた 完了 / 手順数 と、未完了の一番早い期日", () => {
    const g = caseGlance({ id: 5, kind: "JOIN" }, [
      { status: "DONE", dueDate: D("2026-11-01") },
      { status: "TODO", dueDate: D("2026-12-24") },
      { status: "TODO", dueDate: D("2026-12-22") },
      { status: "TODO", dueDate: null },
      { status: "NA", dueDate: D("2026-12-01") },
    ]);
    expect(g).toEqual({ id: 5, kind: "JOIN", done: 1, total: 4, nextDue: D("2026-12-22") });
    expect(caseGlance({ id: 6, kind: "LEAVE" }, [{ status: "DONE", dueDate: null }]).nextDue).toBeNull();
  });
});
