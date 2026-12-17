/**
 * 目標シート（lib/goals/*）：形の正規化（fail-closed）・誰がどの項目を書くか・計算（目標シートの式と数）・出す範囲。
 */
import { describe, expect, it } from "vitest";
import { can, type Actor, type MemberRef } from "@/lib/authz";
import { goalOpenTo, parseGoalAudience, showGoalNavFor } from "@/lib/goals/audience";
import { computeGoalAccess, computeGoalClosePeriod, computeGoalExportCsv, editableGroups, NO_GOAL_ACCESS } from "@/lib/goals/access-rules";
import { chooseGoalPeriod, goalPeriodEditable, goalPeriodQuery, selectableGoalPeriods, type GoalPeriod } from "@/lib/goals/periods";
import { buildGoalOverviewRows, GOAL_OVERVIEW_CSV_HEADER, goalOverviewCsvRow, type GoalOverviewPerson } from "@/lib/goals/overview";
import {
  GOAL_FIELDS,
  GRADE_EXPECTATION_KEYS,
  LONG_TEXT_MAX,
  R360_QUESTION_COUNT,
  VALUE_OVERRIDE_NOTE_MAX,
  createDefaultGoalSheet,
  mergeGoalSheet,
  normalizeGoalSheet,
  type GoalFieldGroup,
  type GoalSheetData,
} from "@/lib/goals/sheet";
import {
  PROMOTION_GATE_YES,
  bonusScore,
  effectiveValueScore,
  formatValueScore,
  growthBand,
  growthPct,
  planAchievement,
  promotionGate,
  promotionJudgement,
  promotionJudgementShort,
  promotionJudgementText,
  promotionTotal,
  tenurePoint,
  valueOverrideError,
  visibleValueScore,
} from "@/lib/goals/score";
import { QUESTION_COUNT } from "@/lib/r360/questions";
import { goalLinkChoices, isGoalLeader, linkAllowed, rejectedLinkRows, type LinkChoiceProjectIn } from "@/lib/goals/links";
import { goalLinkKey, parseGoalLinkKey } from "@/lib/goals/sheet";
import { expectationKeyOf } from "@/lib/goals/labels";
import { directSupervisorOf, evaluatedIn, firstEvaluationPeriod, goalEligibility, notEvaluatedNotice } from "@/lib/goals/eligibility";
import { GRADES } from "@/lib/talent/grades";

describe("normalizeGoalSheet", () => {
  it("初期値はそのまま通る（issues なし）", () => {
    const r = normalizeGoalSheet(createDefaultGoalSheet());
    expect(r.issues).toEqual([]);
    expect(r.data).toEqual(createDefaultGoalSheet());
  });

  it("空・null・配列は初期値（オブジェクトでないものは issue）", () => {
    expect(normalizeGoalSheet({}).data).toEqual(createDefaultGoalSheet());
    expect(normalizeGoalSheet({}).issues).toEqual([]);
    expect(normalizeGoalSheet(null).issues).toEqual(["(root)"]);
    expect(normalizeGoalSheet([1]).data).toEqual(createDefaultGoalSheet());
  });

  it("知らないキーは捨てる（ギャランティ・表紙も持たない）", () => {
    const r = normalizeGoalSheet({
      cover: { name: "x" },
      personal: { commitment: [{ amount: "1" }], kpiContribs: [] },
      gradeExpectations: { "N'": "x", toString: "y" },
      promotion: { extra: 1 },
      bonus: { __proto__: { canAfford: 1 } },
    });
    expect(r.data).toEqual(createDefaultGoalSheet());
    expect(r.issues).toEqual(expect.arrayContaining(["cover", "personal.commitment", "personal.kpiContribs", "gradeExpectations.N'", "gradeExpectations.toString", "promotion.extra"]));
    expect(Object.keys(r.data)).toEqual(["personal", "gradeExpectations", "promotion", "bonus"]);
  });

  it("型違い・範囲外は初期値に戻す", () => {
    const r = normalizeGoalSheet({
      personal: { slLevel: "S9", happyEnding: 3, smartGoals: [{ s: ["x"] }] },
      promotion: { tenurePoint: 1, deptGrowthPoint: 0, supervisorPoint: 3.5, valueScore: "6", valueScoreUrl: "javascript:alert(1)" },
      bonus: { canAfford: 2, noSupervisor: "true", mgmtEval: 1 },
    });
    expect(r.data.personal.slLevel).toBe("");
    expect(r.data.personal.happyEnding).toBe("");
    expect(r.data.personal.smartGoals[0].s).toBe("");
    expect(r.data.promotion).toEqual(createDefaultGoalSheet().promotion);
    expect(r.data.bonus.canAfford).toBe(0);
    expect(Object.keys(r.data.bonus)).not.toContain("noSupervisor");
    expect(r.data.bonus.mgmtEval).toBe(1); // 正しい値は残す
    expect(r.issues).toEqual(
      expect.arrayContaining([
        "personal.slLevel",
        "personal.happyEnding",
        "personal.smartGoals.0.s",
        "promotion.tenurePoint", // 入社日から出すので保存しない
        "promotion.deptGrowthPoint",
        "promotion.supervisorPoint",
        "promotion.valueScore",
        "promotion.valueScoreUrl",
        "bonus.canAfford",
        "bonus.noSupervisor", // 上長の登録から出すので保存しない
      ]),
    );
  });

  it("does not keep noSupervisor（直属上司が不在かは上長の登録から出す。正しい型でも知らないキー）", () => {
    for (const v of [true, false]) {
      const r = normalizeGoalSheet({ bonus: { noSupervisor: v, supervisorEval: 1 } });
      expect(r.issues).toEqual(["bonus.noSupervisor"]);
      expect(r.data.bonus).toEqual({ ...createDefaultGoalSheet().bonus, supervisorEval: 1 });
      expect(Object.keys(r.data.bonus)).not.toContain("noSupervisor");
    }
  });

  it("長すぎる文字は初期値に戻す（上限ちょうどは通す）", () => {
    const ok = normalizeGoalSheet({ personal: { happyEnding: "あ".repeat(LONG_TEXT_MAX) } });
    expect(ok.issues).toEqual([]);
    const ng = normalizeGoalSheet({ personal: { happyEnding: "あ".repeat(LONG_TEXT_MAX + 1) } });
    expect(ng.data.personal.happyEnding).toBe("");
    expect(ng.issues).toEqual(["personal.happyEnding"]);
  });

  it("行数は 3 行に固定（多い行は捨てて issue、足りない行は空行）", () => {
    const r = normalizeGoalSheet({ personal: { currentStatus: ["a"], smartGoals: [{ s: "x" }, {}, {}, { s: "y" }] } });
    expect(r.data.personal.currentStatus).toEqual(["a", "", ""]);
    expect(r.data.personal.smartGoals).toHaveLength(3);
    expect(r.data.personal.smartGoals[0].s).toBe("x");
    expect(r.issues).toEqual(["personal.smartGoals"]);
  });

  it("does not keep a self-entered 360 score or link (valueScore / valueScoreUrl は知らないキー)", () => {
    const r = normalizeGoalSheet({ promotion: { valueScore: "4.20", valueScoreUrl: "https://example.com/x" } });
    expect(r.issues).toEqual(["promotion.valueScore", "promotion.valueScoreUrl"]);
    expect(r.data.promotion).toEqual(createDefaultGoalSheet().promotion);
    expect(Object.keys(r.data.promotion)).not.toContain("valueScore");
  });

  it("直した値は 0〜111 の整数か小数 1 桁、理由は 200 文字まで", () => {
    for (const v of ["", "0", "78", "77.9", "111", " 80 "]) expect(normalizeGoalSheet({ promotion: { valueOverride: v } }).issues).toEqual([]);
    expect(normalizeGoalSheet({ promotion: { valueOverride: " 80 " } }).data.promotion.valueOverride).toBe("80");
    for (const v of ["111.1", "112", "-1", "3.55", "abc", "1e1", "0x10", 80]) {
      const r = normalizeGoalSheet({ promotion: { valueOverride: v } });
      expect(r.issues).toEqual(["promotion.valueOverride"]);
      expect(r.data.promotion.valueOverride).toBe("");
    }
    expect(normalizeGoalSheet({ promotion: { valueOverrideNote: "あ".repeat(VALUE_OVERRIDE_NOTE_MAX) } }).issues).toEqual([]);
    const long = normalizeGoalSheet({ promotion: { valueOverrideNote: "あ".repeat(VALUE_OVERRIDE_NOTE_MAX + 1) } });
    expect(long.issues).toEqual(["promotion.valueOverrideNote"]);
    expect(long.data.promotion.valueOverrideNote).toBe("");
  });

  it("360度評価の設問数は lib/r360 と同じ", () => {
    expect(R360_QUESTION_COUNT).toBe(QUESTION_COUNT);
  });
});

describe("SMART 目標のつなぐ先（link）の正規化", () => {
  const linkOf = (link: unknown) => normalizeGoalSheet({ personal: { smartGoals: [{ link }] } });
  it("職制PL・プロジェクト・null は通る", () => {
    expect(linkOf({ kind: "shokusei", shokuseiId: 2 }).data.personal.smartGoals[0].link).toEqual({ kind: "shokusei", shokuseiId: 2 });
    expect(linkOf({ kind: "project", projectId: 7 }).data.personal.smartGoals[0].link).toEqual({ kind: "project", projectId: 7 });
    expect(linkOf(null).issues).toEqual([]);
    expect(linkOf(null).data.personal.smartGoals[0].link).toBeNull();
    expect(createDefaultGoalSheet().personal.smartGoals.every((g) => g.link === null)).toBe(true);
  });
  it("知らない kind は issue にして null", () => {
    for (const v of [{ kind: "company", companyId: 1 }, { kind: "Shokusei", shokuseiId: 1 }, "shokusei:1", 1, []]) {
      const r = linkOf(v);
      expect(r.data.personal.smartGoals[0].link).toBeNull();
      expect(r.issues).toEqual(["personal.smartGoals.0.link"]);
    }
  });
  it("id が正の整数でなければ issue にして null（kind と id の組み合わせ違いも）", () => {
    for (const v of [
      { kind: "shokusei", shokuseiId: 0 },
      { kind: "shokusei", shokuseiId: -1 },
      { kind: "shokusei", shokuseiId: 1.5 },
      { kind: "shokusei", shokuseiId: "1" },
      { kind: "project", projectId: Number.MAX_SAFE_INTEGER + 1 },
      { kind: "project", shokuseiId: 1 },
      { kind: "project" },
    ]) {
      expect(linkOf(v).data.personal.smartGoals[0].link).toBeNull();
      expect(linkOf(v).issues).toEqual(["personal.smartGoals.0.link"]);
    }
  });
  it("余計なキーがあれば issue にして null", () => {
    const r = linkOf({ kind: "project", projectId: 1, name: "x" });
    expect(r.data.personal.smartGoals[0].link).toBeNull();
    expect(r.issues).toEqual(["personal.smartGoals.0.link"]);
  });
  it("前の形の relatedKpi は知らないキー", () => {
    expect(normalizeGoalSheet({ personal: { smartGoals: [{ relatedKpi: "CVR" }] } }).issues).toEqual(["personal.smartGoals.0.relatedKpi"]);
  });
  it("選択肢の value とつなぐ先を行き来できる（形が違えば undefined）", () => {
    for (const l of [null, { kind: "shokusei", shokuseiId: 3 } as const, { kind: "project", projectId: 12 } as const]) expect(parseGoalLinkKey(goalLinkKey(l))).toEqual(l);
    for (const k of ["project:0", "project:-1", "company:1", "project:1x", "shokusei:"]) expect(parseGoalLinkKey(k)).toBeUndefined();
  });
});

describe("つなぐ先として選べるもの（goalLinkChoices）", () => {
  const project = (over: Partial<LinkChoiceProjectIn> & { id: number }): LinkChoiceProjectIn => ({
    name: `P${over.id}`,
    status: "progress",
    archivedAt: null,
    endDate: null,
    ownerMemberId: null,
    memberIds: [],
    ...over,
  });
  const shokusei = [
    { id: 1, name: "クリエイティブ", archived: false },
    { id: 2, name: "PR", archived: false },
    { id: 3, name: "旧職制", archived: true },
  ];
  const projects = [
    project({ id: 1, memberIds: [11] }),
    project({ id: 2, ownerMemberId: 11 }),
    project({ id: 3, memberIds: [12] }), // ほかの人のプロジェクト
    project({ id: 4, memberIds: [11], status: "archived" }),
    project({ id: 5, memberIds: [11], archivedAt: new Date("2026-11-01") }),
    project({ id: 6, memberIds: [11], endDate: "2026-09-30" }), // 今の期の始まりより前に終わった
    project({ id: 7, memberIds: [11], endDate: "2026-10-01" }), // 始まりの日に終わる（まだ今の期）
  ];
  const base = { subjectId: 11, shokusei, projects, periodStart: "2026-10-01" };

  it("人を率いる人は、役割が職制長・上長か、だれかの上長", () => {
    expect(isGoalLeader("chief", false)).toBe(true);
    expect(isGoalLeader("lead", false)).toBe(true);
    expect(isGoalLeader("member", true)).toBe(true);
    expect(isGoalLeader("member", false)).toBe(false);
  });
  it("人を率いる人：自分の職制（アーカイブを除く）とプロジェクト", () => {
    const c = goalLinkChoices({ ...base, leader: true });
    expect(c.shokusei.map((s) => s.id)).toEqual([1, 2]);
    expect(c.projects.map((p) => p.id)).toEqual([1, 2, 7]);
  });
  it("メンバー：プロジェクトだけ（職制PL は選べない）", () => {
    const c = goalLinkChoices({ ...base, leader: false });
    expect(c.shokusei).toEqual([]);
    expect(c.projects.map((p) => p.id)).toEqual([1, 2, 7]);
  });
  it("does not offer archived projects or projects that ended before the period", () => {
    const ids = goalLinkChoices({ ...base, leader: true }).projects.map((p) => p.id);
    for (const id of [3, 4, 5, 6]) expect(ids).not.toContain(id);
  });
  it("選べるかの判定と、保存で弾く行（新しく付けた選べないものだけ）", () => {
    const member = goalLinkChoices({ ...base, leader: false });
    expect(linkAllowed(null, member)).toBe(true);
    expect(linkAllowed({ kind: "project", projectId: 1 }, member)).toBe(true);
    expect(linkAllowed({ kind: "project", projectId: 3 }, member)).toBe(false);
    expect(linkAllowed({ kind: "shokusei", shokuseiId: 2 }, member)).toBe(false);
    const incoming = [{ kind: "shokusei", shokuseiId: 2 } as const, { kind: "project", projectId: 4 } as const, { kind: "project", projectId: 1 } as const];
    // 行 1 のアーカイブしたプロジェクトは保存済みと同じなので残せる。行 0 の職制PL はメンバーには新しく付けられない
    expect(rejectedLinkRows(incoming, [null, { kind: "project", projectId: 4 }, null], member)).toEqual([0]);
    expect(rejectedLinkRows(incoming, [null, null, null], member)).toEqual([0, 1]);
    expect(rejectedLinkRows([null, null, null], [{ kind: "project", projectId: 4 }, null, null], member)).toEqual([]);
  });
});

describe("採点の目安（保存しない）", () => {
  it("前年同期比：前年が無い・前年の利益が 0 以下なら null", () => {
    expect(growthPct(110, 100)).toBeCloseTo(10);
    expect(growthPct(90, 100)).toBeCloseTo(-10);
    expect(growthPct(100, null)).toBeNull();
    expect(growthPct(100, 0)).toBeNull();
    expect(growthPct(100, -50)).toBeNull();
  });
  it("③ の点の帯（成長なし / 〜+11%未満 / 〜+22%未満 / 〜+33%未満 / +33%以上）", () => {
    expect(growthBand(null)).toBeNull();
    expect(growthBand(Number.NaN)).toBeNull();
    expect(growthBand(-5)).toBe(1);
    expect(growthBand(0)).toBe(1);
    expect(growthBand(0.1)).toBe(2);
    expect(growthBand(10.99)).toBe(2);
    expect(growthBand(11)).toBe(3);
    expect(growthBand(21.99)).toBe(3);
    expect(growthBand(22)).toBe(4);
    expect(growthBand(32.99)).toBe(4);
    expect(growthBand(33)).toBe(5);
    expect(growthBand(200)).toBe(5);
  });
  it("期初目標の利益と実績：目標が無ければ目標未確定、届けば達成", () => {
    expect(planAchievement(null, 100)).toBe("noPlan");
    expect(planAchievement(100, 100)).toBe("achieved");
    expect(planAchievement(100, 99)).toBe("missed");
    expect(planAchievement(-50, -10)).toBe("achieved");
  });
});

describe("誰がどの項目を書くか（GOAL_FIELDS / mergeGoalSheet）", () => {
  it("どの項目もちょうど 1 つの組に入る", () => {
    const def = createDefaultGoalSheet();
    const all = (Object.keys(def) as (keyof GoalSheetData)[]).flatMap((section) => Object.keys(def[section]).map((k) => `${section}.${k}`));
    const listed = (Object.keys(GOAL_FIELDS) as GoalFieldGroup[]).flatMap((g) => GOAL_FIELDS[g].map((p) => `${p.section}.${p.key}`));
    expect([...listed].sort()).toEqual([...all].sort());
    expect(new Set(listed).size).toBe(listed.length);
  });

  it("上長の欄・経営評価の組（元のシートで「上長」「経営評価（上長会）」と書かれた項目）", () => {
    expect(GOAL_FIELDS.lead.map((p) => `${p.section}.${p.key}`).sort()).toEqual(
      ["bonus.supervisorEval", "personal.supervisorComment", "promotion.supervisorPoint"].sort(),
    );
    // 財務ゲート ①〜③ は会社の判断なので経営評価の組
    expect(GOAL_FIELDS.mgmt.map((p) => `${p.section}.${p.key}`).sort()).toEqual(
      ["bonus.canAfford", "bonus.futureProfit", "bonus.hasProfit", "bonus.mgmtEval", "promotion.mgmtPoint", "promotion.valueOverride", "promotion.valueOverrideNote"].sort(),
    );
  });

  const filled = (): GoalSheetData => {
    const d = createDefaultGoalSheet();
    d.personal.happyEnding = "本人";
    d.personal.supervisorComment = "上長";
    d.promotion.deptGrowthPoint = 5;
    d.promotion.supervisorPoint = 5;
    d.promotion.mgmtPoint = 5;
    d.bonus.canAfford = 1;
    d.bonus.supervisorEval = 1;
    d.bonus.mgmtEval = 1;
    d.gradeExpectations.N = "目安";
    return d;
  };

  it("does not apply self fields sent by a lead", () => {
    const stored = createDefaultGoalSheet();
    const out = mergeGoalSheet(stored, filled(), new Set<GoalFieldGroup>(["lead"]));
    expect(out.personal.happyEnding).toBe("");
    expect(out.promotion.deptGrowthPoint).toBe(1);
    expect(out.bonus.canAfford).toBe(0);
    expect(out.gradeExpectations.N).toBe("");
    expect(out.promotion.mgmtPoint).toBe(1);
    expect(out.personal.supervisorComment).toBe("上長");
    expect(out.promotion.supervisorPoint).toBe(5);
    expect(out.bonus.supervisorEval).toBe(1);
  });

  it("本人の保存は上長の欄・経営評価を変えない", () => {
    const stored = filled();
    const incoming = createDefaultGoalSheet();
    incoming.personal.happyEnding = "新しい";
    const out = mergeGoalSheet(stored, incoming, new Set<GoalFieldGroup>(["self"]));
    expect(out.personal.happyEnding).toBe("新しい");
    expect(out.personal.supervisorComment).toBe("上長");
    expect(out.promotion.mgmtPoint).toBe(5);
    expect(out.gradeExpectations.N).toBe(""); // 目安は本人の欄
  });

  it("書ける組が無ければ何も変わらない（stored は書き換えない）", () => {
    const stored = filled();
    const before = structuredClone(stored);
    const out = mergeGoalSheet(stored, createDefaultGoalSheet(), new Set());
    expect(out).toEqual(before);
    expect(stored).toEqual(before);
  });
});

describe("昇格・昇給の計算（目標シートの PromotionForm と同じ）", () => {
  it("② 在籍期間は期の終わりの日に入社から 1 年たっていれば 1pt（入社日が無ければ null）", () => {
    expect(tenurePoint("2026-03-31", "2027-03-31")).toBe(1);
    expect(tenurePoint("2026-04-01", "2027-03-31")).toBe(0);
    expect(tenurePoint("2027-04-01", "2027-03-31")).toBe(0); // 期の後に入社
    expect(tenurePoint(null, "2027-03-31")).toBeNull();
  });
  const p = (over: Partial<GoalSheetData["promotion"]> = {}) => ({ ...createDefaultGoalSheet().promotion, ...over });
  it("合計は ②〜⑦ の和（初期値は 5pt）", () => {
    expect(promotionTotal(p(), 0)).toBe(5);
    expect(promotionTotal(p(), null)).toBe(5);
    expect(promotionTotal(p({ deptGrowthPoint: 5, personalKpiPoint: 5, supervisorPoint: 5, nurturingPoint: 5, mgmtPoint: 5 }), 1)).toBe(26);
  });
  it("ゲートは 111 問中 78 問以上（77.9 は不可・値なしは判定しない）", () => {
    expect(PROMOTION_GATE_YES).toBe(78);
    expect(promotionGate(78)).toEqual({ known: true, pass: true });
    expect(promotionGate(111)).toEqual({ known: true, pass: true });
    expect(promotionGate(77.9)).toEqual({ known: true, pass: false });
    expect(promotionGate(0)).toEqual({ known: true, pass: false });
    expect(promotionGate(null)).toEqual({ known: false, pass: false });
    expect(promotionGate(Number.NaN)).toEqual({ known: false, pass: false });
  });
  it("ゲート通過かつ 11pt 以上で対象", () => {
    const ten = { deptGrowthPoint: 2, personalKpiPoint: 2, supervisorPoint: 2, nurturingPoint: 2, mgmtPoint: 2 };
    expect(promotionJudgement(p(ten), 1, 78, true)).toEqual({ kind: "eligible", total: 11 });
    expect(promotionJudgement(p(ten), 0, 78, true)).toEqual({ kind: "short", total: 10, remaining: 1 });
    expect(promotionJudgement(p(ten), 1, 77.9, true)).toEqual({ kind: "gateFailed", total: 11 });
    expect(promotionJudgement(p(), 0, 90, true)).toEqual({ kind: "short", total: 5, remaining: 6 });
    expect(promotionJudgement(p(), null, null, true)).toEqual({ kind: "short", total: 5, remaining: 6 });
  });
  it("値なし（締めた 360 が無い・見られない）は不可にも対象にもしない", () => {
    const ten = { deptGrowthPoint: 2, personalKpiPoint: 2, supervisorPoint: 2, nurturingPoint: 2, mgmtPoint: 2 };
    expect(promotionJudgement(p(ten), 1, null, true)).toEqual({ kind: "gateUnknown", total: 11 });
    expect(promotionJudgementShort({ kind: "gateUnknown", total: 11 })).toBe("360待ち");
    expect(promotionJudgementText({ kind: "gateUnknown", total: 11 })).toBe("360度評価を締めると判定します");
  });
  it("評価の対象外の期は「対象外」（ゲート・合計にかかわらず。入社日なし＝null は対象として判定）", () => {
    const ten = { deptGrowthPoint: 2, personalKpiPoint: 2, supervisorPoint: 2, nurturingPoint: 2, mgmtPoint: 2 };
    expect(promotionJudgement(p(ten), 1, 90, false)).toEqual({ kind: "notEvaluated", total: 11 });
    expect(promotionJudgement(p(), 0, 10, false)).toEqual({ kind: "notEvaluated", total: 5 });
    expect(promotionJudgement(p(ten), 1, 90, null)).toEqual({ kind: "eligible", total: 11 });
    expect(promotionJudgementShort({ kind: "notEvaluated", total: 11 })).toBe("対象外");
    expect(promotionJudgementText({ kind: "notEvaluated", total: 11 })).toBe("この期は評価の対象外です");
  });
  it("管理者が直した値があればそちらを使う（無ければ 360度評価の値）", () => {
    expect(effectiveValueScore(75, p())).toBe(75);
    expect(effectiveValueScore(75, p({ valueOverride: "80" }))).toBe(80);
    expect(effectiveValueScore(null, p({ valueOverride: "80.5" }))).toBe(80.5);
    expect(effectiveValueScore(null, p())).toBeNull();
    expect(effectiveValueScore(75, p({ valueOverride: "abc" }))).toBe(75); // 形の違う値は使わない
    const ten = { deptGrowthPoint: 2, personalKpiPoint: 2, supervisorPoint: 2, nurturingPoint: 2, mgmtPoint: 2, valueOverride: "80", valueOverrideNote: "面談で確認" };
    expect(promotionJudgement(p(ten), 1, effectiveValueScore(75, p(ten)), true)).toEqual({ kind: "eligible", total: 11 });
  });
  it("does not reveal the gate to viewers who cannot see the 360 result (直した値も出さない)", () => {
    const over = p({ valueOverride: "80", valueOverrideNote: "x" });
    expect(visibleValueScore({ visible: false }, over)).toBeNull();
    expect(visibleValueScore({ visible: true, auto: { score: 75, peerCount: 2, cycleId: 1 } }, p())).toBe(75);
    expect(visibleValueScore({ visible: true, auto: null }, over)).toBe(80);
  });
  it("直した値と理由はそろって入れる（片方だけは保存しない）", () => {
    expect(valueOverrideError(p())).toBeNull();
    expect(valueOverrideError(p({ valueOverride: "80", valueOverrideNote: "面談で確認" }))).toBeNull();
    expect(valueOverrideError(p({ valueOverride: "80" }))).toBe("① VALUE評価を直すときは理由を入れてください");
    expect(valueOverrideError(p({ valueOverride: "80", valueOverrideNote: "   " }))).toBe("① VALUE評価を直すときは理由を入れてください");
    expect(valueOverrideError(p({ valueOverrideNote: "理由だけ" }))).toBe("① VALUE評価の理由だけは保存できません。直した値も入れてください");
  });
  it("値の書き方は「◯ / 111」", () => {
    expect(formatValueScore(75)).toBe("75 / 111");
    expect(formatValueScore(77.9)).toBe("77.9 / 111");
  });
  it("文言", () => {
    expect(promotionJudgementText({ kind: "eligible", total: 11 })).toBe("昇格・昇給対象（11pt以上 ＋ ゲート通過）");
    expect(promotionJudgementText({ kind: "gateFailed", total: 3 })).toBe("昇格不可（360度評価が78問未満）");
    expect(promotionJudgementText({ kind: "short", total: 5, remaining: 6 })).toBe("昇格・昇給には合計11pt以上が必要です（あと6pt）");
  });
});

describe("ボーナスの計算（目標シートの BonusForm と同じ）", () => {
  const b = (over: Partial<GoalSheetData["bonus"]> = {}) => ({ ...createDefaultGoalSheet().bonus, ...over });
  const gate = { canAfford: 1, hasProfit: 1, futureProfit: 1 };
  const present = { noSupervisor: false, evaluated: true } as const;
  it("Phase 1 が 3 未満ならポイントなし・0 円（Phase 2 を付けていても）", () => {
    const s = bonusScore(b({ canAfford: 1, hasProfit: 1, deptKpiAchieved: 1 }), present);
    expect(s).toMatchObject({ phase1: 2, phase1Pass: false, phase2: 1, points: null, amount: 0 });
  });
  it("通れば (Phase 1 + Phase 2) × 11万円", () => {
    const s = bonusScore(b({ ...gate, deptKpiAchieved: 1, supervisorEval: 1, mgmtEval: 1 }), present);
    expect(s).toMatchObject({ phase1: 3, phase2: 3, points: 6, amount: 660_000 });
  });
  it("上司不在（上長の登録から渡す）：⑥ は 0、⑪ は 2 倍", () => {
    const s = bonusScore(b({ ...gate, supervisorEval: 1, mgmtEval: 1 }), { noSupervisor: true, evaluated: true });
    expect(s).toMatchObject({ supervisorPoints: 0, mgmtPoints: 2, phase2: 2, points: 5, amount: 550_000 });
    expect(bonusScore(b({ ...gate, supervisorEval: 1, mgmtEval: 1 }), present)).toMatchObject({ supervisorPoints: 1, mgmtPoints: 1, phase2: 2, points: 5 });
  });
  it("評価の対象外の期はポイントなし・0 円（入社日なし＝null は対象として数える）", () => {
    const all = b({ ...gate, deptKpiAchieved: 1, supervisorEval: 1, mgmtEval: 1 });
    expect(bonusScore(all, { noSupervisor: false, evaluated: false })).toMatchObject({ evaluated: false, phase1Pass: true, points: null, amount: 0 });
    expect(bonusScore(all, { noSupervisor: false, evaluated: null })).toMatchObject({ evaluated: true, points: 6, amount: 660_000 });
  });
  it("満点は 3 + 8 = 11pt（121万円）", () => {
    const all = b({ ...gate, deptKpiAchieved: 1, personalKpiAchieved: 1, supervisorEval: 1, valueEval: 1, reproducibility: 1, roleAchievement: 1, difficulty: 1, mgmtEval: 1 });
    expect(bonusScore(all, present)).toMatchObject({ points: 11, amount: 1_210_000 });
  });
});

describe("評価の対象期（firstEvaluationPeriod / evaluatedIn）", () => {
  it("12/1〜5/31 の入社は次に来る上期、6/1〜11/30 の入社はその年の下期", () => {
    expect(firstEvaluationPeriod("2026-12-01")).toBe("2027H1");
    expect(firstEvaluationPeriod("2026-12-31")).toBe("2027H1");
    expect(firstEvaluationPeriod("2027-01-01")).toBe("2027H1");
    expect(firstEvaluationPeriod("2027-05-31")).toBe("2027H1");
    expect(firstEvaluationPeriod("2027-06-01")).toBe("2027H2");
    expect(firstEvaluationPeriod("2026-11-30")).toBe("2026H2");
    expect(firstEvaluationPeriod("2028-02-29")).toBe("2028H1"); // うるう日
  });
  it("形の違う入社日は投げる（黙って対象にしない）", () => {
    for (const v of ["2027-02-29", "2026-13-01", "2026-6-1", "", "2026/06/01"]) expect(() => firstEvaluationPeriod(v)).toThrow();
    expect(() => evaluatedIn("2026-06-01", "2026-H2")).toThrow();
    expect(() => evaluatedIn(null, "bad")).toThrow();
  });
  it("初回の評価の期とそれより後が対象（年 → 半期の順に比べる）", () => {
    // 5/31 入社 → 2026H1 から
    expect(evaluatedIn("2026-05-31", "2025H2")).toBe(false);
    expect(evaluatedIn("2026-05-31", "2026H1")).toBe(true);
    expect(evaluatedIn("2026-05-31", "2026H2")).toBe(true);
    // 6/1 入社 → 2026H2 から
    expect(evaluatedIn("2026-06-01", "2026H1")).toBe(false);
    expect(evaluatedIn("2026-06-01", "2026H2")).toBe(true);
    // 11/30 入社 → 2026H2 から
    expect(evaluatedIn("2026-11-30", "2026H2")).toBe(true);
    // 12/1 入社 → 2027H1 から（2026H2 は対象外）
    expect(evaluatedIn("2026-12-01", "2026H2")).toBe(false);
    expect(evaluatedIn("2026-12-01", "2027H1")).toBe(true);
    expect(evaluatedIn("2026-12-01", "2028H1")).toBe(true);
    // 2/29 入社 → 2028H1 から
    expect(evaluatedIn("2028-02-29", "2027H2")).toBe(false);
    expect(evaluatedIn("2028-02-29", "2028H1")).toBe(true);
    // 入社日が無ければ判定できない
    expect(evaluatedIn(null, "2026H2")).toBeNull();
  });
  it("goalEligibility：グレード I は入社日にかかわらず対象外、未登録（入社日・グレード）は判定できず対象として扱う", () => {
    const e = (hireDate: string | null, gradeAtPeriodEnd: string | null, periodCode = "2026H2") => goalEligibility({ hireDate, gradeAtPeriodEnd, periodCode });
    expect(e("2020-04-01", "N")).toEqual({ evaluated: true, reason: null, firstPeriod: "2020H1", warnings: [] });
    expect(e("2020-04-01", "I")).toEqual({ evaluated: false, reason: "grade", firstPeriod: "2020H1", warnings: [] });
    expect(e(null, "I")).toEqual({ evaluated: false, reason: "grade", firstPeriod: null, warnings: [] });
    expect(e("2026-12-01", "I")).toMatchObject({ evaluated: false, reason: "grade" }); // 両方当たればグレードを理由にする
    expect(e("2026-12-01", "N")).toEqual({ evaluated: false, reason: "notYet", firstPeriod: "2027H1", warnings: [] });
    expect(e("2026-12-01", null)).toEqual({ evaluated: false, reason: "notYet", firstPeriod: "2027H1", warnings: [] });
    expect(e(null, "N")).toEqual({ evaluated: null, reason: null, firstPeriod: null, warnings: ["noHireDate"] });
    expect(e("2020-04-01", null)).toEqual({ evaluated: null, reason: null, firstPeriod: "2020H1", warnings: ["noGrade"] });
    expect(e(null, null)).toEqual({ evaluated: null, reason: null, firstPeriod: null, warnings: ["noHireDate", "noGrade"] });
    // I' のような ' 付きも I 以外は社員（グレード表に I は 1 つだけ）
    expect(e("2020-04-01", "n'")).toMatchObject({ evaluated: true });
    expect(() => e("2020-04-01", "I", "bad")).toThrow();
  });
  it("does not reveal grade I to viewers who cannot see the grade（理由を出さない）", () => {
    const grade = goalEligibility({ hireDate: "2020-04-01", gradeAtPeriodEnd: "I", periodCode: "2026H2" });
    expect(notEvaluatedNotice(grade, { gradeVisible: true, hireDateText: "2020/4/1", firstPeriodLabel: null })).toBe("グレード I の人は評価の対象外です");
    expect(notEvaluatedNotice(grade, { gradeVisible: false, hireDateText: "2020/4/1", firstPeriodLabel: null })).toBe("この期は評価の対象外です");
    const notYet = goalEligibility({ hireDate: "2026-12-01", gradeAtPeriodEnd: "e", periodCode: "2026H2" });
    expect(notEvaluatedNotice(notYet, { gradeVisible: false, hireDateText: "2026/12/1", firstPeriodLabel: "2027 上期" })).toBe(
      "この期は評価の対象外です（入社日 2026/12/1 から、初回の評価は 2027 上期 です）",
    );
    expect(notEvaluatedNotice(goalEligibility({ hireDate: null, gradeAtPeriodEnd: null, periodCode: "2026H2" }), { gradeVisible: true, hireDateText: null, firstPeriodLabel: null })).toBeNull();
  });
  it("直属上司：上長の登録が無い・アーカイブ済みなら不在", () => {
    expect(directSupervisorOf(null)).toBeNull();
    expect(directSupervisorOf({ id: 10, name: "C", archived: true })).toBeNull();
    expect(directSupervisorOf({ id: 10, name: "C", archived: false })).toEqual({ id: 10, name: "C" });
  });
});

describe("グレード表の目安の欄", () => {
  it("GRADES の全グレードが 13 の欄のどれかに入る（' は付かない方と同じ欄）", () => {
    const keys = new Set(GRADES.map((g) => expectationKeyOf(g.key)));
    expect([...keys].sort()).toEqual([...GRADE_EXPECTATION_KEYS].sort());
    expect(expectationKeyOf("N'")).toBe("N");
    expect(expectationKeyOf("e'")).toBe("e");
  });
});

describe("出す範囲（GOAL_AUDIENCE）", () => {
  it("無い・知らない値は admin（fail-closed）", () => {
    expect(parseGoalAudience(undefined)).toBe("admin");
    expect(parseGoalAudience("")).toBe("admin");
    expect(parseGoalAudience("everyone")).toBe("admin");
    expect(parseGoalAudience(" all ")).toBe("all");
  });
  it("admin の間は管理者とオーナーだけ、all は全員", () => {
    expect(goalOpenTo(null, "all")).toBe(false);
    expect(goalOpenTo({ isAdmin: false }, "admin")).toBe(false);
    expect(goalOpenTo({ isAdmin: true }, "admin")).toBe(true);
    expect(goalOpenTo({ isAdmin: false, isOwner: true }, "admin")).toBe(true);
    expect(goalOpenTo({ isAdmin: false }, "all")).toBe(true);
  });
  it("does not show the menu item to the owner (サイドバーは PL とメンバーだけ)", () => {
    expect(showGoalNavFor({ isAdmin: false, isOwner: true }, "all")).toBe(false);
    expect(showGoalNavFor({ isAdmin: true, isOwner: true }, "admin")).toBe(false);
    expect(showGoalNavFor({ isAdmin: true }, "admin")).toBe(true);
    expect(showGoalNavFor({ isAdmin: false }, "admin")).toBe(false);
    expect(showGoalNavFor({ isAdmin: false }, "all")).toBe(true);
  });
});

describe("computeGoalAccess（authz + 出す範囲 + AUTH_MODE）", () => {
  const mk = (over: Partial<Actor>): Actor => ({
    id: 3,
    name: "x",
    role: "member",
    baseRole: "member",
    isAdmin: false,
    primaryShokuseiId: 1,
    shokuseiIds: new Set([1]),
    subordinateIds: new Set(),
    ...over,
  });
  const selfRef: MemberRef = { memberId: 3, shokuseiIds: [1], leadMemberId: 2, role: "member", upperLeadIds: [2] };
  const member = mk({});
  const lead = mk({ id: 2, role: "lead", baseRole: "lead" });

  it("audience=admin の間は管理者でない本人にも出さない", () => {
    expect(computeGoalAccess(member, selfRef, "password", "admin")).toEqual(NO_GOAL_ACCESS);
  });
  it("all なら本人は見る・本人の欄を書く・自分の報酬は見える", () => {
    expect(computeGoalAccess(member, selfRef, "password", "all")).toEqual({ view: true, editSelf: true, editLead: false, editMgmt: false, compensation: true });
  });
  it("上長は上長の欄だけ。上長には円を出さない（talent.viewCompensation）", () => {
    const a = computeGoalAccess(lead, selfRef, "password", "all");
    expect(a).toEqual({ view: true, editSelf: false, editLead: true, editMgmt: false, compensation: false });
    expect([...editableGroups(a)]).toEqual(["lead"]);
  });
  it("defaults to closed in AUTH_MODE=open (本人確認なし)", () => {
    expect(computeGoalAccess(mk({ role: "admin", isAdmin: true }), selfRef, "open", "all")).toEqual(NO_GOAL_ACCESS);
  });
  it("管理者として見ている管理者は 3 つの組を書ける", () => {
    const admin = mk({ id: 7, role: "admin", isAdmin: true, baseRole: "chief" });
    expect([...editableGroups(computeGoalAccess(admin, selfRef, "password", "admin"))].sort()).toEqual(["lead", "mgmt"]);
    const adminSelf: MemberRef = { ...selfRef, memberId: 7 };
    expect([...editableGroups(computeGoalAccess(admin, adminSelf, "password", "admin"))].sort()).toEqual(["lead", "mgmt", "self"]);
  });
});

describe("目標シートの期（lib/goals/periods.ts）", () => {
  const P = (over: Partial<GoalPeriod>): GoalPeriod => ({
    id: 1,
    code: "2026H2",
    label: "2026 下期",
    startDate: "2026-10-01",
    endDate: "2027-03-31",
    isCurrent: false,
    closed: false,
    ...over,
  });
  const today = "2026-12-17";

  it("書けるのは締めていない・始まった期だけ（今の期・過去の期）", () => {
    expect(goalPeriodEditable(P({ isCurrent: true }), today)).toBe(true);
    expect(goalPeriodEditable(P({ code: "2026H1", startDate: "2026-04-01", endDate: "2026-09-30" }), today)).toBe(true);
    expect(goalPeriodEditable(P({ startDate: today }), today)).toBe(true);
  });
  it("does not allow writing a closed period (今の期でも)", () => {
    expect(goalPeriodEditable(P({ isCurrent: true, closed: true }), today)).toBe(false);
    expect(goalPeriodEditable(P({ startDate: "2026-04-01", closed: true }), today)).toBe(false);
  });
  it("does not allow writing a period that has not started", () => {
    expect(goalPeriodEditable(P({ code: "2027H1", startDate: "2027-04-01", endDate: "2027-09-30" }), today)).toBe(false);
  });

  it("選べる期：始まった期・シートがある期・今の期を新しい順に。始まっていない空の期は出さない", () => {
    const h1 = P({ id: 2, code: "2026H1", startDate: "2026-04-01" });
    const h2 = P({ id: 1, code: "2026H2", startDate: "2026-10-01", isCurrent: true });
    const next = P({ id: 3, code: "2027H1", startDate: "2027-04-01" });
    const later = P({ id: 4, code: "2027H2", startDate: "2027-10-01" });
    expect(selectableGoalPeriods([h1, next, h2, later], new Set(), today).map((p) => p.code)).toEqual(["2026H2", "2026H1"]);
    expect(selectableGoalPeriods([h1, next, h2, later], new Set(["2027H2"]), today).map((p) => p.code)).toEqual(["2027H2", "2026H2", "2026H1"]);
    // 今の期が先の日付でも出す
    expect(selectableGoalPeriods([P({ startDate: "2027-01-01", isCurrent: true })], new Set(), today)).toHaveLength(1);
  });

  it("?period= は選べる期のコードだけ。指定が無ければ今の期", () => {
    const list = [P({ code: "2026H2", isCurrent: true }), P({ id: 2, code: "2026H1", startDate: "2026-04-01" })];
    expect(chooseGoalPeriod(undefined, list)).toEqual({ kind: "ok", period: list[0] });
    expect(chooseGoalPeriod(null, list)).toEqual({ kind: "ok", period: list[0] });
    expect(chooseGoalPeriod("2026H1", list)).toEqual({ kind: "ok", period: list[1] });
  });
  it("defaults to invalid for unknown / malformed / repeated ?period= (今の期に黙って戻さない)", () => {
    const list = [P({ code: "2026H2", isCurrent: true })];
    for (const raw of ["bogus", "", "2026H2 ", "../x", "toString", "2027H1"]) expect(chooseGoalPeriod(raw, list)).toEqual({ kind: "invalid" });
    expect(chooseGoalPeriod(["2026H2", "2026H2"], list)).toEqual({ kind: "invalid" });
  });
  it("今の期が無く指定も無ければ none", () => {
    expect(chooseGoalPeriod(undefined, [P({})])).toEqual({ kind: "none" });
  });
  it("goalPeriodQuery は期のコードを付ける", () => {
    expect(goalPeriodQuery(P({ code: "2026H1" }))).toBe("?period=2026H1");
  });
});

describe("期を締める・一覧の CSV（goal.closePeriod / goal.exportCsv）", () => {
  const mk = (over: Partial<Actor>): Actor => ({
    id: 3,
    name: "x",
    role: "member",
    baseRole: "member",
    isAdmin: false,
    primaryShokuseiId: 1,
    shokuseiIds: new Set([1]),
    subordinateIds: new Set(),
    ...over,
  });
  const admin = mk({ id: 1, role: "admin", baseRole: "chief", isAdmin: true });
  const adminAsChief = mk({ id: 1, role: "chief", baseRole: "chief", isAdmin: true });
  const owner = mk({ id: 5, isOwner: true });
  const adminAsOwner = mk({ id: 1, role: "member", baseRole: "chief", isAdmin: true, isOwner: true });
  const chief = mk({ id: 9, role: "chief", baseRole: "chief" });
  const member = mk({});

  it("締めるのは管理者として見ている管理者だけ", () => {
    expect(can(admin, "goal.closePeriod", null)).toBe(true);
    for (const a of [adminAsChief, chief, member]) expect(can(a, "goal.closePeriod", null)).toBe(false);
  });
  it("does not let the owner close a period (オーナーは見るだけ)", () => {
    expect(can(owner, "goal.closePeriod", null)).toBe(false);
    expect(can(adminAsOwner, "goal.closePeriod", null)).toBe(false);
    expect(can({ ...admin, isOwner: true }, "goal.closePeriod", null)).toBe(false);
  });
  it("CSV は管理者として見ている管理者とオーナーだけ", () => {
    expect(can(admin, "goal.exportCsv", null)).toBe(true);
    expect(can(owner, "goal.exportCsv", null)).toBe(true);
    expect(can(adminAsOwner, "goal.exportCsv", null)).toBe(true);
    for (const a of [adminAsChief, chief, member]) expect(can(a, "goal.exportCsv", null)).toBe(false);
  });
  it("出す範囲と AUTH_MODE を重ねる（open は閉じる・admin の範囲の外は閉じる）", () => {
    expect(computeGoalClosePeriod(admin, "password", "admin")).toBe(true);
    expect(computeGoalClosePeriod(admin, "open", "all")).toBe(false);
    expect(computeGoalExportCsv(owner, "password", "admin")).toBe(true);
    expect(computeGoalExportCsv(owner, "open", "all")).toBe(false);
    expect(computeGoalExportCsv(member, "password", "all")).toBe(false);
    expect(computeGoalClosePeriod(null, "password", "all")).toBe(false);
  });
});

describe("上長会の一覧（buildGoalOverviewRows）", () => {
  const PERIOD = { code: "2026H2", endDate: "2027-03-31" };
  const person = (over: Partial<GoalOverviewPerson>): GoalOverviewPerson => ({
    id: 1,
    name: "A",
    shokuseiName: "PR",
    shokuseiOrder: 2,
    gradeVisible: true,
    grade: "N",
    hireDate: "2020-04-01",
    gradeAtPeriodEnd: "N",
    supervisor: { id: 9, name: "上長" },
    compensation: true,
    valueScore: { visible: true, auto: { score: 80, peerCount: 2, cycleId: 9 } },
    ...over,
  });
  const filled = (): GoalSheetData => {
    const d = createDefaultGoalSheet();
    d.promotion = { ...d.promotion, deptGrowthPoint: 3, personalKpiPoint: 3, supervisorPoint: 2, mgmtPoint: 1, nurturingPoint: 1 };
    d.bonus = { ...d.bonus, canAfford: 1, hasProfit: 1, futureProfit: 1, deptKpiAchieved: 1, valueEval: 1 };
    return d;
  };
  const at = new Date("2026-12-01T01:00:00Z");

  it("記入中の人は 360度評価・昇格・ボーナスを出し、未記入の人も行に出す（360度評価の値だけは出す）", () => {
    const rows = buildGoalOverviewRows([person({ id: 1 }), person({ id: 2, name: "B" })], new Map([[1, { data: filled(), updatedAt: at }]]), PERIOD);
    expect(rows[0]).toEqual({
      memberId: 1,
      name: "A",
      shokusei: "PR",
      grade: "N",
      gradeVisible: true,
      compensation: true,
      filled: true,
      updatedAt: at,
      valueScore: 80,
      valueOverridden: false,
      evaluated: true,
      supervisorName: "上長",
      promotionTotal: 11,
      judgement: "対象",
      bonusPoints: 5,
      bonusAmount: 550_000,
    });
    expect(rows[1]).toMatchObject({ memberId: 2, filled: false, updatedAt: null, valueScore: 80, valueOverridden: false, promotionTotal: null, judgement: null, bonusPoints: null, bonusAmount: null });
  });

  it("does not show the bonus amount on rows whose pay the viewer cannot see（行ごとに出し分ける）", () => {
    const rows = buildGoalOverviewRows(
      [person({ id: 1, compensation: true }), person({ id: 2, name: "B", compensation: false })],
      new Map([
        [1, { data: filled(), updatedAt: at }],
        [2, { data: filled(), updatedAt: at }],
      ]),
      PERIOD,
    );
    expect(rows.map((r) => r.bonusAmount)).toEqual([550_000, null]);
    // ポイントは円ではないので出す
    expect(rows.map((r) => r.bonusPoints)).toEqual([5, 5]);
  });

  it("在籍期間はその期の終わりの日で数える（tenurePoint）・判定は短く", () => {
    const d = filled();
    const rows = buildGoalOverviewRows([person({ hireDate: "2026-06-01" })], new Map([[1, { data: d, updatedAt: at }]]), PERIOD);
    expect(rows[0]).toMatchObject({ promotionTotal: 10, judgement: "あと1pt" });
    const sheets = new Map([[1, { data: filled(), updatedAt: at }]]);
    expect(buildGoalOverviewRows([person({ valueScore: { visible: true, auto: null } })], sheets, PERIOD)[0]).toMatchObject({
      valueScore: null,
      valueOverridden: null,
      judgement: "360待ち",
    });
    const low = person({ valueScore: { visible: true, auto: { score: 77.9, peerCount: 3, cycleId: 9 } } });
    expect(buildGoalOverviewRows([low], sheets, PERIOD)[0]).toMatchObject({ valueScore: 77.9, judgement: "不可" });
  });

  it("管理者が直した値があればそちらで判定し、直した値と分かるようにする", () => {
    const d = filled();
    d.promotion.valueOverride = "70";
    d.promotion.valueOverrideNote = "面談で確認";
    const [r] = buildGoalOverviewRows([person({})], new Map([[1, { data: d, updatedAt: at }]]), PERIOD);
    expect(r).toMatchObject({ valueScore: 70, valueOverridden: true, judgement: "不可" });
    expect(goalOverviewCsvRow(r, () => "x").slice(5, 7)).toEqual(["70 / 111", "管理者が直した値"]);
  });

  it("does not show the 360 value or the gate result on rows whose 360 result the viewer cannot see（行ごと）", () => {
    const low = filled();
    low.promotion.valueOverride = "10";
    low.promotion.valueOverrideNote = "x";
    const rows = buildGoalOverviewRows(
      [person({ id: 1, valueScore: { visible: true, auto: { score: 50, peerCount: 2, cycleId: 9 } } }), person({ id: 2, name: "B", valueScore: { visible: false } })],
      new Map([
        [1, { data: filled(), updatedAt: at }],
        [2, { data: low, updatedAt: at }],
      ]),
      PERIOD,
    );
    expect(rows[0]).toMatchObject({ valueScore: 50, valueOverridden: false, judgement: "不可" });
    // 見られない行は値も直した値かどうかも出さず、11pt あっても「不可」にしない
    expect(rows[1]).toMatchObject({ valueScore: null, valueOverridden: null, promotionTotal: 11, judgement: "360待ち" });
    expect(goalOverviewCsvRow(rows[1], () => "x").slice(5, 7)).toEqual([null, null]);
  });

  it("財務ゲートを通らなければボーナスのポイントは null、支給額は 0", () => {
    const d = filled();
    d.bonus.canAfford = 0;
    expect(buildGoalOverviewRows([person({})], new Map([[1, { data: d, updatedAt: at }]]), PERIOD)[0]).toMatchObject({ bonusPoints: null, bonusAmount: 0 });
  });

  it("並びは職制の順（職制なしは最後）→ 名前", () => {
    const rows = buildGoalOverviewRows(
      [
        person({ id: 1, name: "い", shokuseiOrder: 2 }),
        person({ id: 2, name: "あ", shokuseiOrder: 2 }),
        person({ id: 3, name: "う", shokuseiOrder: null, shokuseiName: null }),
        person({ id: 4, name: "え", shokuseiOrder: 1 }),
      ],
      new Map(),
      PERIOD,
    );
    expect(rows.map((r) => r.memberId)).toEqual([4, 2, 1, 3]);
  });

  it("CSV の行は見出しと同じ数の列で、null は空欄", () => {
    const [r] = buildGoalOverviewRows([person({ compensation: false, gradeVisible: false })], new Map(), PERIOD);
    const row = goalOverviewCsvRow(r, () => "x");
    expect(row).toHaveLength(GOAL_OVERVIEW_CSV_HEADER.length);
    expect(row).toEqual(["A", "PR", null, "未記入", null, "80 / 111", "自動", null, null, null, null, "上長"]);
  });

  it("評価の対象外の人は記入の有無にかかわらず「対象外」、ボーナスは —・支給額 0（円を見られない行は null）", () => {
    const rows = buildGoalOverviewRows(
      [
        person({ id: 1, name: "あ", hireDate: "2026-12-01" }),
        person({ id: 2, name: "い", hireDate: "2026-12-01", compensation: false }),
        person({ id: 3, name: "う", hireDate: "2026-12-01" }),
      ],
      new Map([
        [1, { data: filled(), updatedAt: at }],
        [2, { data: filled(), updatedAt: at }],
      ]),
      PERIOD,
    );
    expect(rows[0]).toMatchObject({ evaluated: false, filled: true, promotionTotal: 10, judgement: "対象外", bonusPoints: null, bonusAmount: 0 });
    expect(rows[1]).toMatchObject({ evaluated: false, judgement: "対象外", bonusPoints: null, bonusAmount: null });
    expect(rows[2]).toMatchObject({ evaluated: false, filled: false, promotionTotal: null, judgement: "対象外", bonusPoints: null, bonusAmount: null });
    expect(goalOverviewCsvRow(rows[0], () => "x").slice(8, 11)).toEqual(["対象外", null, 0]);
    // 次の上期からは対象
    expect(buildGoalOverviewRows([person({ hireDate: "2026-12-01" })], new Map([[1, { data: filled(), updatedAt: at }]]), { code: "2027H1", endDate: "2027-09-30" })[0]).toMatchObject({
      evaluated: true,
      judgement: "あと1pt",
      bonusPoints: 5,
    });
    // グレード I（期の終わりの日）は対象外。行にはグレードを出さない（gradeVisible: false でも判定は同じ）
    const gradeI = buildGoalOverviewRows([person({ gradeAtPeriodEnd: "I", gradeVisible: false, grade: null })], new Map([[1, { data: filled(), updatedAt: at }]]), PERIOD)[0];
    expect(gradeI).toMatchObject({ evaluated: false, grade: null, judgement: "対象外", bonusPoints: null, bonusAmount: 0 });
    expect(goalOverviewCsvRow(gradeI, () => "x")).not.toContain("I");
    // グレードが未登録なら対象として判定する
    expect(buildGoalOverviewRows([person({ gradeAtPeriodEnd: null })], new Map([[1, { data: filled(), updatedAt: at }]]), PERIOD)[0]).toMatchObject({
      evaluated: null,
      judgement: "対象",
      bonusPoints: 5,
    });
    // 入社日が無ければ対象として判定する
    expect(buildGoalOverviewRows([person({ hireDate: null })], new Map([[1, { data: filled(), updatedAt: at }]]), PERIOD)[0]).toMatchObject({
      evaluated: null,
      judgement: "あと1pt",
      bonusPoints: 5,
    });
  });

  it("直属上司が不在の行は ⑥ を 0、⑪ を 2 倍で数え、CSV に「不在」", () => {
    const d = filled();
    d.bonus.supervisorEval = 1; // ⑥ だけ付ける：上司がいれば +1、不在なら 0（⑪ は 0 の 2 倍で 0）
    const rows = buildGoalOverviewRows(
      [person({ id: 1, name: "あ" }), person({ id: 2, name: "い", supervisor: null })],
      new Map([
        [1, { data: d, updatedAt: at }],
        [2, { data: d, updatedAt: at }],
      ]),
      PERIOD,
    );
    expect(rows.map((r) => r.bonusPoints)).toEqual([6, 5]);
    expect(rows.map((r) => r.supervisorName)).toEqual(["上長", null]);
    expect(rows.map((r) => goalOverviewCsvRow(r, () => "x").at(-1))).toEqual(["上長", "不在"]);
  });
});
