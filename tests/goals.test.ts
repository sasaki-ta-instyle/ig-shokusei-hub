/**
 * 目標シート（lib/goals/*）：形の正規化（fail-closed）・誰がどの項目を書くか・計算（目標シートの式と数）・出す範囲。
 */
import { describe, expect, it } from "vitest";
import type { Actor, MemberRef } from "@/lib/authz";
import { goalOpenTo, parseGoalAudience, showGoalNavFor } from "@/lib/goals/audience";
import { computeGoalAccess, editableGroups, NO_GOAL_ACCESS } from "@/lib/goals/access-rules";
import {
  GOAL_FIELDS,
  GRADE_EXPECTATION_KEYS,
  LONG_TEXT_MAX,
  createDefaultGoalSheet,
  mergeGoalSheet,
  normalizeGoalSheet,
  type GoalFieldGroup,
  type GoalSheetData,
} from "@/lib/goals/sheet";
import {
  bonusScore,
  growthBand,
  growthPct,
  planAchievement,
  promotionJudgement,
  promotionJudgementText,
  promotionTotal,
  tenurePoint,
} from "@/lib/goals/score";
import { goalLinkChoices, isGoalLeader, linkAllowed, rejectedLinkRows, type LinkChoiceProjectIn } from "@/lib/goals/links";
import { goalLinkKey, parseGoalLinkKey } from "@/lib/goals/sheet";
import { expectationKeyOf } from "@/lib/goals/labels";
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
    expect(r.data.bonus.noSupervisor).toBe(false);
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
        "bonus.noSupervisor",
      ]),
    );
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

  it("360度スコアは 0〜5・小数 2 桁まで、リンクは http(s) だけ", () => {
    for (const v of ["", "0", "3.5", "4.20", "5"]) expect(normalizeGoalSheet({ promotion: { valueScore: v } }).issues).toEqual([]);
    for (const v of ["5.01", "-1", "3.555", "abc", "1e1"]) expect(normalizeGoalSheet({ promotion: { valueScore: v } }).issues).toEqual(["promotion.valueScore"]);
    expect(normalizeGoalSheet({ promotion: { valueScoreUrl: "https://example.com/x" } }).issues).toEqual([]);
    expect(normalizeGoalSheet({ promotion: { valueScoreUrl: "data:text/html,x" } }).issues).toEqual(["promotion.valueScoreUrl"]);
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
      ["bonus.noSupervisor", "bonus.supervisorEval", "personal.supervisorComment", "promotion.supervisorPoint"].sort(),
    );
    // 財務ゲート ①〜③ は会社の判断なので経営評価の組
    expect(GOAL_FIELDS.mgmt.map((p) => `${p.section}.${p.key}`).sort()).toEqual(
      ["bonus.canAfford", "bonus.futureProfit", "bonus.hasProfit", "bonus.mgmtEval", "promotion.mgmtPoint"].sort(),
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
    d.bonus.noSupervisor = true;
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
    expect(out.bonus.noSupervisor).toBe(true);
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
  it("ゲート 3.50 以上かつ 11pt 以上で対象", () => {
    const ten = { deptGrowthPoint: 2, personalKpiPoint: 2, supervisorPoint: 2, nurturingPoint: 2, mgmtPoint: 2 };
    expect(promotionJudgement(p({ ...ten, valueScore: "3.50" }), 1)).toEqual({ kind: "eligible", total: 11 });
    expect(promotionJudgement(p({ ...ten, valueScore: "3.50" }), 0)).toEqual({ kind: "short", total: 10, remaining: 1 });
    expect(promotionJudgement(p({ ...ten, valueScore: "3.49" }), 1)).toEqual({ kind: "gateFailed", total: 11 });
    expect(promotionJudgement(p({ valueScore: "4" }), 0)).toEqual({ kind: "short", total: 5, remaining: 6 });
    expect(promotionJudgement(p(), null)).toEqual({ kind: "short", total: 5, remaining: 6 });
    expect(promotionJudgement(p(ten), 1)).toEqual({ kind: "gateUnknown", total: 11 });
  });
  it("文言は元のシートのまま", () => {
    expect(promotionJudgementText({ kind: "eligible", total: 11 })).toBe("昇格・昇給対象（11pt以上 ＋ ゲート通過）");
    expect(promotionJudgementText({ kind: "gateFailed", total: 3 })).toBe("昇格不可（VALUEスコアが3.50未満）");
    expect(promotionJudgementText({ kind: "short", total: 5, remaining: 6 })).toBe("昇格・昇給には合計11pt以上が必要です（あと6pt）");
  });
});

describe("ボーナスの計算（目標シートの BonusForm と同じ）", () => {
  const b = (over: Partial<GoalSheetData["bonus"]> = {}) => ({ ...createDefaultGoalSheet().bonus, ...over });
  const gate = { canAfford: 1, hasProfit: 1, futureProfit: 1 };
  it("Phase 1 が 3 未満ならポイントなし・0 円（Phase 2 を付けていても）", () => {
    const s = bonusScore(b({ canAfford: 1, hasProfit: 1, deptKpiAchieved: 1 }));
    expect(s).toMatchObject({ phase1: 2, phase1Pass: false, phase2: 1, points: null, amount: 0 });
  });
  it("通れば (Phase 1 + Phase 2) × 11万円", () => {
    const s = bonusScore(b({ ...gate, deptKpiAchieved: 1, supervisorEval: 1, mgmtEval: 1 }));
    expect(s).toMatchObject({ phase1: 3, phase2: 3, points: 6, amount: 660_000 });
  });
  it("上司不在：⑥ は 0、⑪ は 2 倍", () => {
    const s = bonusScore(b({ ...gate, supervisorEval: 1, noSupervisor: true, mgmtEval: 1 }));
    expect(s).toMatchObject({ supervisorPoints: 0, mgmtPoints: 2, phase2: 2, points: 5, amount: 550_000 });
  });
  it("満点は 3 + 8 = 11pt（121万円）", () => {
    const all = b({ ...gate, deptKpiAchieved: 1, personalKpiAchieved: 1, supervisorEval: 1, valueEval: 1, reproducibility: 1, roleAchievement: 1, difficulty: 1, mgmtEval: 1 });
    expect(bonusScore(all)).toMatchObject({ points: 11, amount: 1_210_000 });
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
