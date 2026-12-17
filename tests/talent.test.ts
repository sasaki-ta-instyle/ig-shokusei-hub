/**
 * タレント（lib/talent/*）と権限（lib/authz の talent.*、AUTH_MODE=open の閉じ方）を固定するテスト。
 */
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { can, type Actor, type MemberRef } from "@/lib/authz";
import { parseCsv } from "@/lib/csv";
import { computeEditLeadNote, computeTalentAccess, computeTalentEdit } from "@/lib/talent/access-rules";
import { parseBasicCsv, parseMetricsCsv, type ImportContext } from "@/lib/talent/csv-import";
import { compareGrades, GRADES, gradeMonthlySalary, isGrade, isPayUndisclosed } from "@/lib/talent/grades";
import { handleOf, isReservedHandle, RESERVED_HANDLES } from "@/lib/talent/handle";
import { ageOn, bonusPeriodKey, compensationByGrade, currentCompensation, currentGrade, lastPromotionOrDemotion, tenure } from "@/lib/talent/history";
import { parseMbti } from "@/lib/talent/mbti";
import {
  canSeeMetric,
  comparableValue,
  formatMetricValue,
  isPeriodKey,
  parseMetricValue,
  periodKeyOf,
  periodLabel,
  latestYearKey,
  previousHalfKey,
  previousPeriodKey,
  summarizeHalf,
  visibleLevels,
} from "@/lib/talent/metrics";
import { totalCaption, withShownTotals } from "@/lib/talent/metric-totals";
import { paidLeaveGrantDays, paidLeaveTerm } from "@/lib/talent/paid-leave";
import { monthlyTickets } from "@/lib/talent/tickets";

const PR = 2;
const CR = 1;

function actor(role: Actor["role"], over: Partial<Actor> = {}): Actor {
  return {
    id: 10,
    name: "x",
    role,
    baseRole: role === "admin" ? "chief" : role,
    isAdmin: role === "admin",
    primaryShokuseiId: PR,
    shokuseiIds: new Set([PR]),
    subordinateIds: new Set(),
    ...over,
  };
}

// ─── グレード ─────────────────────────────────────────────────────────

describe("talent: grades", () => {
  it("25 グレードを高い順に持ち、I には目安の月給が無い", () => {
    expect(GRADES).toHaveLength(25);
    expect(GRADES[0].key).toBe("I");
    expect(GRADES[24].key).toBe("e'");
    expect(gradeMonthlySalary("I", "2026-12-15")).toBeNull();
    expect(gradeMonthlySalary("X", "2026-12-15")).toBeNull();
    // 高い順に月給が下がる（今の表・5.5%刻み版の両方）
    for (const day of ["2026-12-15", "2027-04-01", "2030-04-01"]) {
      const salaries = GRADES.slice(1).map((g) => gradeMonthlySalary(g.key, day)!);
      expect([...salaries].sort((a, b) => b - a)).toEqual(salaries);
    }
  });

  it("目安の月給：グレード表の確定案（5,000円切り上げ・e' 370,000 から）と全マス一致する", () => {
    // [グレード, [2026.4, 2027.4, 2028.4, 2029.4, 2030.4]]。資料「グレード表 確定案（5,000円切り上げ）」の数字
    const table: [string, number[]][] = [
      ["N", [1_170_000, 1_195_000, 1_260_000, 1_330_000, 1_405_000]],
      ["N'", [1_110_000, 1_135_000, 1_195_000, 1_260_000, 1_330_000]],
      ["n", [1_055_000, 1_075_000, 1_135_000, 1_195_000, 1_260_000]],
      ["n'", [1_000_000, 1_020_000, 1_075_000, 1_135_000, 1_195_000]],
      ["S", [950_000, 965_000, 1_020_000, 1_075_000, 1_135_000]],
      ["S'", [900_000, 915_000, 965_000, 1_020_000, 1_075_000]],
      ["s", [845_000, 870_000, 915_000, 965_000, 1_020_000]],
      ["s'", [800_000, 820_000, 870_000, 915_000, 965_000]],
      ["T", [740_000, 780_000, 820_000, 870_000, 915_000]],
      ["T'", [700_000, 740_000, 780_000, 820_000, 870_000]],
      ["t", [650_000, 700_000, 740_000, 780_000, 820_000]],
      ["t'", [600_000, 665_000, 700_000, 740_000, 780_000]],
      ["Y", [580_000, 630_000, 665_000, 700_000, 740_000]],
      ["Y'", [550_000, 595_000, 630_000, 665_000, 700_000]],
      ["y", [525_000, 565_000, 595_000, 630_000, 665_000]],
      ["y'", [500_000, 535_000, 565_000, 595_000, 630_000]],
      ["L", [475_000, 510_000, 535_000, 565_000, 595_000]],
      ["L'", [450_000, 485_000, 510_000, 535_000, 565_000]],
      ["l", [420_000, 460_000, 485_000, 510_000, 535_000]],
      ["l'", [400_000, 435_000, 460_000, 485_000, 510_000]],
      ["E", [385_000, 410_000, 435_000, 460_000, 485_000]],
      ["E'", [370_000, 390_000, 410_000, 435_000, 460_000]],
      ["e", [350_000, 380_000, 390_000, 410_000, 435_000]],
      ["e'", [330_000, 370_000, 380_000, 390_000, 410_000]],
    ];
    const days = ["2027-03-31", "2027-04-01", "2028-04-01", "2029-04-01", "2030-04-01"];
    for (const [grade, salaries] of table) {
      expect(days.map((d) => gradeMonthlySalary(grade, d))).toEqual(salaries);
    }
    // 年度の途中（10 月）も 4 月の額のまま
    expect(gradeMonthlySalary("Y'", "2027-10-01")).toBe(595_000);
    expect(gradeMonthlySalary("e'", "2028-03-31")).toBe(370_000);
  });

  it("5.5%刻み版：ベースアップと 1 段の差がどちらも約 5.5%、4 月の昇格は約 11%", () => {
    const y27 = gradeMonthlySalary("y", "2027-04-01")!;
    expect(gradeMonthlySalary("y", "2028-04-01")! / y27).toBeCloseTo(1.055, 2);
    expect(gradeMonthlySalary("Y'", "2027-04-01")! / y27).toBeCloseTo(1.055, 2);
    expect(gradeMonthlySalary("Y'", "2028-04-01")! / y27).toBeCloseTo(1.055 ** 2, 2);
    // 今年の 1 段上が、来年の同じ段になる
    expect(gradeMonthlySalary("y", "2028-04-01")).toBe(gradeMonthlySalary("Y'", "2027-04-01"));
  });

  it("isGrade は知らない値・prototype のキーを拒否する", () => {
    expect(isGrade("S'")).toBe(true);
    expect(isGrade("X")).toBe(false);
    expect(isGrade("toString")).toBe(false);
    expect(isGrade("__proto__")).toBe(false);
    expect(isGrade(1)).toBe(false);
  });

  it("compareGrades：高い方が正、知らないグレードは例外", () => {
    expect(compareGrades("S", "s")).toBeGreaterThan(0);
    expect(compareGrades("e'", "E")).toBeLessThan(0);
    expect(compareGrades("T", "T")).toBe(0);
    expect(compareGrades("I", "N")).toBeGreaterThan(0);
    expect(() => compareGrades("X", "T")).toThrow();
  });
});

// ─── 履歴 ─────────────────────────────────────────────────────────────

describe("talent: history", () => {
  const changes = [
    { effectiveOn: "2024-04-01", grade: "e" },
    { effectiveOn: "2025-04-01", grade: "E'" },
    { effectiveOn: "2025-10-01", grade: "E'" }, // 同じグレード＝変化ではない
    { effectiveOn: "2026-10-01", grade: "e" }, // 降格
    { effectiveOn: "2027-04-01", grade: "E" }, // 未来
  ];

  it("currentGrade は today 以前の最新、無ければ null", () => {
    expect(currentGrade(changes, "2026-12-08")).toBe("e");
    expect(currentGrade(changes, "2025-06-01")).toBe("E'");
    expect(currentGrade(changes, "2023-01-01")).toBeNull();
    expect(currentGrade([], "2026-12-08")).toBeNull();
  });

  it("lastPromotionOrDemotion：最初の行は初期グレード、同じグレードは変化でない、未来は数えない", () => {
    expect(lastPromotionOrDemotion(changes, "2026-12-08")).toEqual({ date: "2026-10-01", from: "E'", to: "e", kind: "降格" });
    expect(lastPromotionOrDemotion(changes, "2026-01-01")).toEqual({ date: "2025-04-01", from: "e", to: "E'", kind: "昇格" });
    expect(lastPromotionOrDemotion(changes.slice(0, 1), "2026-12-08")).toBeNull();
    expect(lastPromotionOrDemotion([{ effectiveOn: "2024-04-01", grade: "T" }, { effectiveOn: "2025-04-01", grade: "T" }], "2026-12-08")).toBeNull();
  });

  it("並び順が入れ替わっていても日付で数える", () => {
    expect(lastPromotionOrDemotion([...changes].reverse(), "2026-12-08")?.date).toBe("2026-10-01");
  });

  it("currentCompensation は today 以前の最新", () => {
    const recs = [
      { effectiveOn: "2026-04-01", monthlySalary: 350_000, annualSalary: 4_200_000 },
      { effectiveOn: "2025-04-01", monthlySalary: 330_000, annualSalary: 3_960_000 },
      { effectiveOn: "2027-04-01", monthlySalary: 370_000, annualSalary: 4_440_000 },
    ];
    expect(currentCompensation(recs, "2026-12-08")?.monthlySalary).toBe(350_000);
    expect(currentCompensation(recs, "2024-01-01")).toBeNull();
  });

  it("tenure：満年数と端数の月数", () => {
    expect(tenure("2024-04-01", "2026-12-08")).toEqual({ years: 2, months: 8 });
    expect(tenure("2024-04-10", "2026-12-08")).toEqual({ years: 2, months: 7 });
    expect(tenure("2026-12-09", "2026-12-08")).toBeNull();
    expect(tenure(null, "2026-12-08")).toBeNull();
  });
});

// ─── handle ───────────────────────────────────────────────────────────

describe("talent: handle", () => {
  it("メールの @ より前を小文字にする。形が合わなければ null", () => {
    expect(handleOf("sasaki-ta@instyle.group")).toBe("sasaki-ta");
    expect(handleOf("Sasaki.Ta@instyle.group")).toBe("sasaki.ta");
    expect(handleOf("a+b@instyle.group")).toBeNull();
    expect(handleOf("-x@instyle.group")).toBeNull();
    expect(handleOf("@instyle.group")).toBeNull();
    expect(handleOf(null)).toBeNull();
    expect(handleOf("")).toBeNull();
  });

  it("app/ 直下のルートはすべて予約されている（フォルダを足したら RESERVED_HANDLES にも足す）", () => {
    const appDir = join(__dirname, "..", "app");
    const routes = readdirSync(appDir).filter(
      (n) => statSync(join(appDir, n)).isDirectory() && !n.startsWith("_") && !n.startsWith("[") && !n.startsWith("("),
    );
    expect(routes.length).toBeGreaterThan(5);
    for (const r of routes) expect(RESERVED_HANDLES.has(r), r).toBe(true);
    expect(isReservedHandle("admin")).toBe(true);
    expect(isReservedHandle("Admin")).toBe(true);
    expect(isReservedHandle("people")).toBe(true);
    expect(isReservedHandle("sasaki-ta")).toBe(false);
  });
});

// ─── 指標 ─────────────────────────────────────────────────────────────

describe("talent: metrics", () => {
  it("期間キー：月は YYYY-MM、半期は 4 月始まりの年度で H1=4〜9 月 / H2=10〜翌 3 月", () => {
    expect(periodKeyOf("month", "2026-11-15")).toBe("2026-11");
    expect(periodKeyOf("half", "2026-04-01")).toBe("2026H1");
    expect(periodKeyOf("half", "2026-09-30")).toBe("2026H1");
    expect(periodKeyOf("half", "2026-10-01")).toBe("2026H2");
    expect(periodKeyOf("half", "2027-03-31")).toBe("2026H2");
    expect(isPeriodKey("month", "2026-13")).toBe(false);
    expect(isPeriodKey("month", "2026H2")).toBe(false);
    expect(isPeriodKey("half", "2026H3")).toBe(false);
    expect(isPeriodKey("half", "2026-11")).toBe(false);
    expect(periodLabel("2026H2")).toBe("2026 下期");
    expect(periodLabel("2026-04")).toBe("2026年4月");
  });

  it("値の検証：percent 0〜100、count・days は 0 以上の整数、score 0〜5 で小数 2 桁まで", () => {
    expect(parseMetricValue("percent", "85.5")).toEqual({ ok: true, value: "85.5", total: null });
    expect(parseMetricValue("percent", "100")).toEqual({ ok: true, value: "100", total: null });
    expect(parseMetricValue("percent", "100.01").ok).toBe(false);
    expect(parseMetricValue("percent", "-1").ok).toBe(false);
    expect(parseMetricValue("count", "3")).toEqual({ ok: true, value: "3", total: null });
    expect(parseMetricValue("count", "1.5").ok).toBe(false);
    expect(parseMetricValue("days", "-2").ok).toBe(false);
    expect(parseMetricValue("score", "3.75")).toEqual({ ok: true, value: "3.75", total: null });
    expect(parseMetricValue("score", "3.755").ok).toBe(false);
    expect(parseMetricValue("score", "5.01").ok).toBe(false);
    expect(parseMetricValue("score", "").ok).toBe(false);
  });

  it("見られる範囲：all=基本、line=詳細、lead_only=上長メモ", () => {
    const basicOnly = { basic: true, detail: false, compensation: false, notes: false, writeNote: false, edit: false };
    const selfView = { ...basicOnly, detail: true };
    const line = { ...selfView, notes: true, writeNote: true };
    expect(visibleLevels(basicOnly)).toEqual(["all"]);
    expect(visibleLevels(selfView)).toEqual(["all", "line"]);
    expect(visibleLevels(line)).toEqual(["all", "line", "lead_only"]);
    expect(canSeeMetric(selfView, "lead_only")).toBe(false);
  });
});

// ─── CSV ──────────────────────────────────────────────────────────────

describe("talent: csv", () => {
  it("parseCsv は引用符の中の , 改行 \"\" と BOM・CRLF を扱う", () => {
    expect(parseCsv('﻿a,b\r\n"x,1","he said ""hi""\nok"\r\n')).toEqual([["a", "b"], ["x,1", 'he said "hi"\nok']]);
    expect(parseCsv("a,,c\n")).toEqual([["a", "", "c"]]);
    expect(() => parseCsv('a,"b\n')).toThrow();
  });

  const ctx: ImportContext = {
    members: [
      { id: 13, email: "e-san@instyle.group" },
      { id: 14, email: "F-san@instyle.group" },
      { id: 15, email: null },
    ],
    metrics: [
      { id: 1, key: "review_360", unit: "score", granularity: "half", archived: false },
      { id: 2, key: "dinner_attendance", unit: "percent", granularity: "month", archived: false },
      { id: 3, key: "late_count", unit: "count", granularity: "month", archived: false },
      { id: 9, key: "old_metric", unit: "count", granularity: "month", archived: true },
    ],
  };

  it("指標：正しい CSV は全行を返す（メールは大文字・小文字を問わない）", () => {
    const csv = [
      "email,metric_key,period,value,note",
      "e-san@instyle.group,review_360,2026H1,3.5,",
      "f-san@INSTYLE.group,dinner_attendance,2026-11,80,2 回中 1 回欠席で再計算",
      "",
      "e-san@instyle.group,late_count,2026-11,0,",
    ].join("\n");
    const r = parseMetricsCsv(csv, ctx);
    expect(r).toEqual({
      ok: true,
      rows: [
        { memberId: 13, metricId: 1, periodKey: "2026H1", value: "3.5", total: null, note: null },
        { memberId: 14, metricId: 2, periodKey: "2026-11", value: "80", total: null, note: "2 回中 1 回欠席で再計算" },
        { memberId: 13, metricId: 3, periodKey: "2026-11", value: "0", total: null, note: null },
      ],
    });
  });

  it("指標：1 行でも誤りがあれば行は返さず、行番号つきで全部の誤りを返す（全部入るか何も入らない）", () => {
    const csv = [
      "email,metric_key,period,value,note",
      "e-san@instyle.group,review_360,2026H1,3.5,",
      "nobody@instyle.group,review_360,2026H1,3,",
      "e-san@instyle.group,unknown_key,2026-11,1,",
      "e-san@instyle.group,old_metric,2026-11,1,",
      "e-san@instyle.group,review_360,2026-11,3,",
      "e-san@instyle.group,dinner_attendance,2026-11,120,",
      "e-san@instyle.group,late_count,2026-11,1.5,",
      "e-san@instyle.group,review_360,2026H1,4,",
    ].join("\n");
    const r = parseMetricsCsv(csv, ctx);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.errors).toHaveLength(7);
    expect(r.errors[0]).toMatch(/^3 行目：メール nobody@instyle.group/);
    expect(r.errors[1]).toMatch(/^4 行目：指標 unknown_key がありません/);
    expect(r.errors[2]).toMatch(/^5 行目：指標 old_metric はアーカイブ済み/);
    expect(r.errors[3]).toMatch(/^6 行目：期間は 2026H2 の形/);
    expect(r.errors[4]).toMatch(/^7 行目：値は0〜100/);
    expect(r.errors[5]).toMatch(/^8 行目：値は0 以上の整数/);
    expect(r.errors[6]).toMatch(/^9 行目：同じ人・指標・期間/);
  });

  it("見出しが違えば取り込まない", () => {
    const r = parseMetricsCsv("mail,metric_key,period,value,note\n", ctx);
    expect(r).toEqual({ ok: false, errors: ["1 行目の見出しは「email,metric_key,period,value,note」にしてください"] });
    expect(parseMetricsCsv("email,metric_key,period,value,note\n", ctx)).toEqual({ ok: false, errors: ["取り込む行がありません"] });
  });

  it("基本情報：空のセルは触らない。グレードと適用日、報酬 3 つは揃えて入れる。前回ボーナスが空ならもらっていない（null）", () => {
    const csv = [
      "email,hire_date,birth_date,mbti,grade,grade_effective_on,monthly_salary,annual_salary,last_bonus,salary_effective_on",
      "e-san@instyle.group,2024-04-01,1995-07-20,intj-a,e,2024-04-01,350000,4200000,,2024-04-01",
      "f-san@instyle.group,,,,T',2026-10-01,,,,",
      "e-san@instyle.group,,,,,,\"370,000\",4440000,\"700,000\",2026-10-01",
    ].join("\n");
    const r = parseBasicCsv(csv, ctx);
    expect(r).toEqual({
      ok: true,
      rows: [
        { memberId: 13, hireDate: "2024-04-01", birthDate: "1995-07-20", mbti: "INTJ-A", grade: { grade: "e", effectiveOn: "2024-04-01" }, salary: { monthly: 350000, annual: 4200000, lastBonus: null, effectiveOn: "2024-04-01" } },
        { memberId: 14, hireDate: null, birthDate: null, mbti: null, grade: { grade: "T'", effectiveOn: "2026-10-01" }, salary: null },
        { memberId: 13, hireDate: null, birthDate: null, mbti: null, grade: null, salary: { monthly: 370000, annual: 4440000, lastBonus: 700000, effectiveOn: "2026-10-01" } },
      ],
    });
  });

  it("基本情報：揃っていない・知らないグレード・日付の誤り・空の行はエラー", () => {
    const csv = [
      "email,hire_date,birth_date,mbti,grade,grade_effective_on,monthly_salary,annual_salary,last_bonus,salary_effective_on",
      "e-san@instyle.group,,,,S,,,,,",
      "e-san@instyle.group,,,,X,2026-10-01,,,,",
      "e-san@instyle.group,2026/04/01,,,,,,,,",
      "e-san@instyle.group,,,,,,350000,,,2026-10-01",
      "e-san@instyle.group,,,,,,-1,100,,2026-10-01",
      "f-san@instyle.group,,,,,,,,,x",
      "f-san@instyle.group,,2026-02-30,,,,,,,",
      "f-san@instyle.group,,,INTP-X,,,,,,",
    ].join("\n");
    const r = parseBasicCsv(csv, ctx);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.errors.map((e) => e.slice(0, 4))).toEqual(["2 行目", "3 行目", "4 行目", "5 行目", "6 行目", "7 行目", "8 行目", "9 行目"]);
    expect(r.errors[7]).toMatch(/MBTI は/);
  });

  it("基本情報：前回ボーナスは報酬と同じ行だけ。負の数・形の誤りはエラー", () => {
    const csv = [
      "email,hire_date,birth_date,mbti,grade,grade_effective_on,monthly_salary,annual_salary,last_bonus,salary_effective_on",
      "e-san@instyle.group,2024-04-01,,,,,,,500000,",
      "e-san@instyle.group,,,,,,350000,4200000,-1,2026-10-01",
      "f-san@instyle.group,,,,,,350000,4200000,abc,2026-10-01",
      "f-san@instyle.group,,,,,,350000,4200000,0,2026-04-01",
      "e-san@instyle.group,,,,I,2027-04-01,0,0,100000,2027-04-01",
    ].join("\n");
    const r = parseBasicCsv(csv, ctx);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.errors).toEqual([
      "2 行目：前回ボーナスは 月収・年収・salary_effective_on と同じ行に入れてください",
      "3 行目：前回ボーナスは 0 以上の整数（円）で入れてください（もらっていなければ空）",
      "4 行目：前回ボーナスは 0 以上の整数（円）で入れてください（もらっていなければ空）",
      "6 行目：グレード I はボーナスが出ないので、前回ボーナスは空にしてください",
    ]);
  });

  it("グレード I は月収・年収を明かさない：報酬を空のままグレードだけ入れられる", () => {
    const csv = [
      "email,hire_date,birth_date,mbti,grade,grade_effective_on,monthly_salary,annual_salary,last_bonus,salary_effective_on",
      "f-san@instyle.group,,,,I,2026-10-01,,,,",
    ].join("\n");
    expect(parseBasicCsv(csv, ctx)).toEqual({
      ok: true,
      rows: [{ memberId: 14, hireDate: null, birthDate: null, mbti: null, grade: { grade: "I", effectiveOn: "2026-10-01" }, salary: null }],
    });
    expect(isPayUndisclosed("I")).toBe(true);
    expect(isPayUndisclosed("N")).toBe(false);
    expect(isPayUndisclosed(null)).toBe(false);
  });
});

// ─── 権限 ─────────────────────────────────────────────────────────────

describe("talent: authz", () => {
  const admin = actor("admin", { id: 1, primaryShokuseiId: null, shokuseiIds: new Set() });
  const crChief = actor("chief", { id: 2, primaryShokuseiId: CR, shokuseiIds: new Set([CR]) });
  const prChief = actor("chief", { id: 3 });
  const crLead = actor("lead", { id: 4, primaryShokuseiId: CR, shokuseiIds: new Set([CR]) });
  const memberE = actor("member", { id: 13, primaryShokuseiId: CR, shokuseiIds: new Set([CR]) });
  const memberF = actor("member", { id: 14, primaryShokuseiId: 3, shokuseiIds: new Set([3]) });

  /** E さん（CR、上長は crLead）。 */
  const e: MemberRef = { memberId: 13, shokuseiIds: [CR], leadMemberId: 4, role: "member" };
  /** 上長のいない CR メンバー（職制長が見る）。 */
  const noLead: MemberRef = { memberId: 15, shokuseiIds: [CR], leadMemberId: null, role: "member" };
  /** 管理者本人。 */
  const adminSelf: MemberRef = { memberId: 1, shokuseiIds: [], leadMemberId: null, role: "chief" };
  /** crLead と同じ職制の同僚（crLead の部下ではない）。 */
  const peer: MemberRef = { memberId: 16, shokuseiIds: [CR], leadMemberId: 99, role: "member" };

  it("talent: basic is visible to every logged-in member, and nobody when not logged in", () => {
    for (const a of [admin, crChief, prChief, crLead, memberE, memberF]) expect(can(a, "talent.viewBasic", e)).toBe(true);
    expect(can(null, "talent.viewBasic", e)).toBe(false);
  });

  it("talent: member cannot see another member's salary", () => {
    expect(can(memberF, "talent.viewDetail", e)).toBe(false);
    expect(can(memberF, "talent.viewCompensation", e)).toBe(false);
    expect(computeTalentAccess(memberF, e, "google")).toEqual({ basic: true, detail: false, compensation: false, notes: false, writeNote: false, edit: false });
  });

  it("talent: a member sees their own detail but not lead notes", () => {
    expect(computeTalentAccess(memberE, e, "google")).toEqual({ basic: true, detail: true, compensation: true, notes: false, writeNote: false, edit: false });
  });

  it("talent: a person never sees their own lead notes (even admin)", () => {
    expect(can(admin, "talent.viewLeadNotes", adminSelf)).toBe(false);
    expect(can(admin, "talent.writeLeadNote", adminSelf)).toBe(false);
    expect(can(admin, "talent.editLeadNote", { about: adminSelf, authorId: 1 })).toBe(false);
    const a = computeTalentAccess(admin, adminSelf, "password");
    expect(a.detail).toBe(true);
    expect(a.notes).toBe(false);
    expect(a.edit).toBe(true);
    // 本人が chief・lead でも同じ
    expect(can(crLead, "talent.viewLeadNotes", { memberId: crLead.id, shokuseiIds: [CR], leadMemberId: null, role: "lead" })).toBe(false);
  });

  it("talent: lead sees subordinate numbers but not their salary, and nothing of a peer's", () => {
    expect(computeTalentAccess(crLead, e, "google")).toEqual({ basic: true, detail: true, compensation: false, notes: true, writeNote: true, edit: false });
    expect(computeTalentAccess(crLead, peer, "google")).toEqual({ basic: true, detail: false, compensation: false, notes: false, writeNote: false, edit: false });
  });

  it("talent: chief sees numbers and salary of their subordinates only (direct, and under their leads)", () => {
    /** crLead の上長が crChief。e（上長 crLead）は crChief の部下。 */
    const leadUnderChief: MemberRef = { memberId: 4, shokuseiIds: [CR], leadMemberId: 2, role: "lead", upperLeadIds: [2] };
    const eUnderChief: MemberRef = { ...e, upperLeadIds: [4, 2] };
    for (const r of [leadUnderChief, eUnderChief]) {
      expect(can(crChief, "talent.viewDetail", r)).toBe(true);
      expect(can(crChief, "talent.viewCompensation", r)).toBe(true);
    }
    expect(can(crLead, "talent.viewCompensation", eUnderChief)).toBe(false);
  });

  it("talent: chief does not see numbers of same-職制 members who are not their subordinates", () => {
    // 同じ職制でも上長ラインに職制長がいなければ部下ではない（e の上長 crLead の上長が登録されていない）
    expect(can(crChief, "talent.viewDetail", noLead)).toBe(false);
    expect(can(crChief, "talent.viewCompensation", noLead)).toBe(false);
    expect(can(crChief, "talent.viewDetail", e)).toBe(false);
    expect(can(crChief, "talent.viewDetail", { memberId: 5, shokuseiIds: [CR], leadMemberId: null, role: "chief" })).toBe(false);
    expect(can(prChief, "talent.viewDetail", { ...e, upperLeadIds: [4, 2] })).toBe(false);
    // 上長メモは今までどおり職制の全員（ほかの職制長は除く）
    expect(can(crChief, "talent.viewLeadNotes", e)).toBe(true);
    expect(can(crChief, "talent.viewLeadNotes", noLead)).toBe(true);
  });

  it("talent: salary is admin, self and the chief above only", () => {
    expect(can(admin, "talent.viewCompensation", e)).toBe(true);
    expect(can(memberE, "talent.viewCompensation", e)).toBe(true);
    expect(can(crLead, "talent.viewCompensation", e)).toBe(false);
  });

  it("talent: lead note edit is author or admin, and only while they can see notes", () => {
    expect(can(crLead, "talent.editLeadNote", { about: e, authorId: crLead.id })).toBe(true);
    expect(can(crLead, "talent.editLeadNote", { about: e, authorId: admin.id })).toBe(false);
    expect(can(admin, "talent.editLeadNote", { about: e, authorId: crLead.id })).toBe(true);
    // 書いた人でも、もう上長ラインでなければ直せない
    expect(can(crLead, "talent.editLeadNote", { about: peer, authorId: crLead.id })).toBe(false);
    expect(can(memberE, "talent.editLeadNote", { about: e, authorId: memberE.id })).toBe(false);
  });

  it("talent: edit is admin view only (a chief or an admin viewing by role cannot edit)", () => {
    expect(can(admin, "talent.edit", null)).toBe(true);
    expect(can(crChief, "talent.edit", null)).toBe(false);
    const adminWorking = actor("chief", { id: 1, isAdmin: true });
    expect(can(adminWorking, "talent.edit", null)).toBe(false);
  });

  it("talent: AUTH_MODE=open is fail-closed (basic only, no detail / notes / edit for anyone)", () => {
    for (const [a, r] of [[admin, e], [memberE, e], [crLead, e], [admin, adminSelf]] as const) {
      expect(computeTalentAccess(a, r, "open")).toEqual({ basic: true, detail: false, compensation: false, notes: false, writeNote: false, edit: false });
    }
    expect(computeTalentEdit(admin, "open")).toBe(false);
    expect(computeEditLeadNote(admin, e, 1, "open")).toBe(false);
    expect(computeTalentEdit(admin, "google")).toBe(true);
  });
});

// ─── 年齢・MBTI ───────────────────────────────────────────────────────

describe("talent: 年齢・MBTI", () => {
  it("ageOn：誕生日の前日までは 1 つ下。未来・空は null", () => {
    expect(ageOn("1990-12-08", "2026-12-08")).toBe(36);
    expect(ageOn("1990-12-09", "2026-12-08")).toBe(35);
    expect(ageOn("2000-02-29", "2026-02-28")).toBe(25);
    expect(ageOn("2000-02-29", "2026-03-01")).toBe(26);
    expect(ageOn("2027-01-01", "2026-12-08")).toBeNull();
    expect(ageOn(null, "2026-12-08")).toBeNull();
  });

  it("parseMbti：大文字に直し、4 文字＋任意の -A/-T だけ通す。空は消す", () => {
    expect(parseMbti(" intj-a ")).toEqual({ ok: true, value: "INTJ-A" });
    expect(parseMbti("ESFP")).toEqual({ ok: true, value: "ESFP" });
    expect(parseMbti("")).toEqual({ ok: true, value: null });
    for (const bad of ["INTX", "INTJ-X", "INTJA", "XNTJ", "INT"]) expect(parseMbti(bad).ok).toBe(false);
  });
});

// ─── 今期・前期 ───────────────────────────────────────────────────────

describe("talent: 今期・前期のまとめ", () => {
  const late = { unit: "count", granularity: "month" } as const;
  const dinner = { unit: "percent", granularity: "month" } as const;
  const leave = { unit: "percent", granularity: "half" } as const;
  const v = (periodKey: string, value: number) => ({ periodKey, value, note: null });

  it("previousHalfKey：下期 → 同じ年度の上期、上期 → 前の年度の下期", () => {
    expect(previousHalfKey("2026H2")).toBe("2026H1");
    expect(previousHalfKey("2026H1")).toBe("2025H2");
    expect(() => previousHalfKey("2026-11")).toThrow();
  });

  it("月ごとの回数は半期の月を合計し、比べるときは月平均（下期は 10 月〜翌 3 月）", () => {
    const vals = [v("2026-12", 1), v("2026-11", 0), v("2026-10", 2), v("2026-09", 3), v("2026-04", 3), v("2027-03", 1)];
    const now = summarizeHalf(late, vals, "2026H2");
    expect(now).toEqual({ value: 4, total: null, months: 4, summed: true, note: null });
    const prev = summarizeHalf(late, vals, "2026H1");
    expect(prev).toEqual({ value: 6, total: null, months: 2, summed: true, note: null });
    expect(comparableValue(now!)).toBe(1);
    expect(comparableValue(prev!)).toBe(3);
  });

  it("月ごとの％は平均、半期ごとはその半期の値。無ければ null", () => {
    expect(summarizeHalf(dinner, [v("2026-10", 80), v("2026-11", 100)], "2026H2")).toEqual({ value: 90, total: null, months: 2, summed: false, note: null });
    expect(summarizeHalf(leave, [v("2026H1", 40), v("2026H2", 55)], "2026H2")).toEqual({ value: 55, total: null, months: 1, summed: false, note: null });
    expect(summarizeHalf(leave, [v("2026H1", 40)], "2026H2")).toBeNull();
    expect(summarizeHalf(late, [], "2026H2")).toBeNull();
  });

  it("時間：小数 2 桁まで、表示は「時間」", () => {
    expect(parseMetricValue("hours", "12.5")).toEqual({ ok: true, value: "12.5", total: null });
    expect(parseMetricValue("hours", "-1").ok).toBe(false);
    expect(parseMetricValue("hours", "1.234").ok).toBe(false);
    expect(formatMetricValue("hours", 12.5)).toBe("12.5 時間");
  });
});

describe("compensationByGrade（グレードの履歴に添える月収・年収）", () => {
  const grades = [
    { effectiveOn: "2025-04-01", grade: "E" },
    { effectiveOn: "2026-04-01", grade: "E'" },
  ];
  const comp = (effectiveOn: string, monthlySalary: number) => ({ effectiveOn, monthlySalary, annualSalary: monthlySalary * 12 });
  it("グレードの期間に効き始めた報酬のうち最も新しいもの", () => {
    const m = compensationByGrade(grades, [comp("2025-04-01", 250_000), comp("2025-10-01", 260_000), comp("2026-04-25", 280_000)]);
    expect(m.get("2025-04-01")?.monthlySalary).toBe(260_000);
    expect(m.get("2026-04-01")?.monthlySalary).toBe(280_000);
  });
  it("期間中に報酬の行が無ければ、適用日に効いていた報酬", () => {
    const m = compensationByGrade(grades, [comp("2024-04-01", 240_000)]);
    expect(m.get("2025-04-01")?.monthlySalary).toBe(240_000);
    expect(m.get("2026-04-01")?.monthlySalary).toBe(240_000);
  });
  it("報酬が 1 行も無ければ null", () => {
    expect(compensationByGrade(grades, []).get("2025-04-01")).toBeNull();
  });
});

describe("bonusPeriodKey（ボーナスは期で表記）", () => {
  it("2026/12/25 支給は 2026 上期", () => {
    expect(bonusPeriodKey("2026-12-25")).toBe("2026H1");
    expect(bonusPeriodKey("2026-12-01")).toBe("2026H1");
  });
  it("2027/6 支給は 2026 下期", () => {
    expect(bonusPeriodKey("2027-06-25")).toBe("2026H2");
  });
});

describe("◯/◯ の指標（有休・チケット）", () => {
  it("parseMetricValue ratio：「分子/分母」か分子だけ。小数 2 桁まで", () => {
    expect(parseMetricValue("ratio", "10.5/12")).toEqual({ ok: true, value: "10.5", total: "12" });
    expect(parseMetricValue("ratio", " 3 / 9 ")).toEqual({ ok: true, value: "3", total: "9" });
    expect(parseMetricValue("ratio", "0.5")).toEqual({ ok: true, value: "0.5", total: null });
    expect(parseMetricValue("ratio", "3/")).toEqual({ ok: true, value: "3", total: null });
    for (const bad of ["", "/12", "a/3", "1/2/3", "-1/3", "1.234/3", "1/3.333"]) expect(parseMetricValue("ratio", bad).ok).toBe(false);
  });

  it("formatMetricValue ratio：分母が無ければ —", () => {
    expect(formatMetricValue("ratio", 10.5, 12)).toBe("10.5/12");
    expect(formatMetricValue("ratio", 3)).toBe("3/—");
  });

  it("年ごとの期間キー：'YYYY'、表示は 'YYYY年'、前の年、最新の年", () => {
    expect(isPeriodKey("year", "2026")).toBe(true);
    expect(isPeriodKey("year", "2026H2")).toBe(false);
    expect(isPeriodKey("half", "2026")).toBe(false);
    expect(periodKeyOf("year", "2026-12-17")).toBe("2026");
    expect(periodLabel("2026")).toBe("2026年");
    expect(previousPeriodKey("2026")).toBe("2025");
    expect(previousPeriodKey("2026H1")).toBe("2025H2");
    expect(latestYearKey([{ periodKey: "2025" }, { periodKey: "2026" }], "2027")).toBe("2026");
    expect(latestYearKey([], "2027")).toBe("2027");
  });

  it("有休の付与日数：入社年 10 日、勤続 1〜5 年 11/12/14/16/18 日、6 年〜 20 日。入社前・入社日なしは null", () => {
    const hire = "2020-05-16";
    expect([2020, 2021, 2022, 2023, 2024, 2025, 2026, 2030].map((y) => paidLeaveGrantDays(hire, String(y)))).toEqual([10, 11, 12, 14, 16, 18, 20, 20]);
    expect(paidLeaveGrantDays(hire, "2019")).toBeNull();
    expect(paidLeaveGrantDays(null, "2026")).toBeNull();
    // 本番の値（基準日・付与）と合う：2024-01-01 入社は 2026 年に 12 日、2022-05-16 入社は 16 日
    expect(paidLeaveGrantDays("2024-01-01", "2026")).toBe(12);
    expect(paidLeaveGrantDays("2022-05-16", "2026")).toBe(16);
  });

  it("有休の基準日と有効期限（付与日から 2 年）。2/29 入社はうるう年でない年は 2/28", () => {
    expect(paidLeaveTerm("2022-05-16", "2026")).toEqual({ grantedOn: "2026-05-16", expiresOn: "2028-05-15" });
    expect(paidLeaveTerm("2024-02-29", "2025")).toEqual({ grantedOn: "2025-02-28", expiresOn: "2027-02-27" });
    expect(paidLeaveTerm(null, "2026")).toBeNull();
  });

  it("チケットのひと月の枚数：グレードで決まり ' は同じ。I・グレードなしは null", () => {
    const want: Record<string, number> = { N: 11, n: 10, S: 9, s: 8, T: 7, t: 6, Y: 5, y: 4, L: 3, l: 2, E: 1, e: 0 };
    for (const g of GRADES) {
      if (g.key === "I") continue;
      expect(monthlyTickets(g.key)).toBe(want[g.key.replace(/'$/, "")]);
    }
    expect(monthlyTickets("I")).toBeNull();
    expect(monthlyTickets(null)).toBeNull();
  });

  it("withShownTotals：保存した分母を優先し、無ければ決まりから（チケットはその月の 1 日のグレード）", () => {
    const ctx = { hireDate: "2024-01-01", gradeChanges: [{ effectiveOn: "2025-04-01", grade: "s'" }, { effectiveOn: "2026-10-01", grade: "S" }] };
    const tickets = withShownTotals("flex_ticket_count", [
      { periodKey: "2026-09", total: null },
      { periodKey: "2026-10", total: null },
      { periodKey: "2026-11", total: 3 },
      { periodKey: "2025-03", total: null },
    ], ctx);
    expect(tickets.map((x) => x.shownTotal)).toEqual([8, 9, 3, null]);
    expect(withShownTotals("paid_leave_usage", [{ periodKey: "2026", total: null }], ctx)[0].shownTotal).toBe(12);
    expect(withShownTotals("late_count", [{ periodKey: "2026-11", total: null }], ctx)[0].shownTotal).toBeNull();
    expect(totalCaption("telework_ticket_count")).toBe("使用/所持（枚）");
    expect(totalCaption("late_count")).toBeNull();
  });

  it("月ごとの ◯/◯ は半期の月の分子と分母をそれぞれ足す。分母が 1 つでも無ければ分母は null", () => {
    const m = { unit: "ratio", granularity: "month" } as const;
    expect(summarizeHalf(m, [{ periodKey: "2026-10", value: 2, total: 9 }, { periodKey: "2026-11", value: 1, total: 9 }], "2026H2")).toEqual({ value: 3, total: 18, months: 2, summed: true, note: null });
    expect(summarizeHalf(m, [{ periodKey: "2026-10", value: 2, total: 9 }, { periodKey: "2026-11", value: 1, total: null }], "2026H2")?.total).toBeNull();
    const y = { unit: "ratio", granularity: "year" } as const;
    expect(summarizeHalf(y, [{ periodKey: "2026", value: 10.5, total: 12 }], "2026")).toEqual({ value: 10.5, total: 12, months: 1, summed: false, note: null });
  });
});
