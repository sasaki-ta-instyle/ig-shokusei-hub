/**
 * 360度評価（lib/r360/*）と権限（lib/authz の r360.*、AUTH_MODE=open の閉じ方）を固定するテスト。
 * 設問は正本（ig-360-questions/360度_設問111_v2.md）から生成した lib/r360/questions.data.ts をそのまま確かめる。
 */
import { describe, expect, it } from "vitest";
import { can, type Actor, type MemberRef } from "@/lib/authz";
import { parseR360Audience, r360OpenTo } from "@/lib/r360/audience";
import { computeR360Admin, computeR360Answer, computeR360View, computeTalentAccess } from "@/lib/talent/access-rules";
import { peersOf, planAssignments, R360_PERIOD_KEY } from "@/lib/r360/plan";
import { FREE_TEXT_PROMPTS, MAX_SCORE, QUESTIONS, QUESTION_COUNT, SECTIONS, sectionOf } from "@/lib/r360/questions";
import { MIN_PEERS_FOR_DETAIL, round1, sectionTotals, sheetTotal, summarize, toSheet, type Sheet } from "@/lib/r360/score";
import { trioGroupsOf } from "@/lib/talent/trio";

// ─── 設問 ─────────────────────────────────────────────────────────────

describe("r360: 設問データ（v2 md から生成）", () => {
  it("111 問・8 区分・区分ごとの問数", () => {
    expect(QUESTIONS).toHaveLength(111);
    expect(QUESTION_COUNT).toBe(111);
    expect(MAX_SCORE).toBe(111);
    expect(SECTIONS.map((s) => s.count)).toEqual([15, 14, 14, 18, 17, 14, 10, 9]);
    expect(SECTIONS.map((s) => QUESTIONS.filter((q) => q.section === s.no).length)).toEqual([15, 14, 14, 18, 17, 14, 10, 9]);
  });
  it("番号は 1〜111 の連番で、区分の範囲と一致する", () => {
    expect(QUESTIONS.map((q) => q.no)).toEqual(Array.from({ length: 111 }, (_, i) => i + 1));
    for (const q of QUESTIONS) expect(sectionOf(q.no).no).toBe(q.section);
    expect(SECTIONS[0].from).toBe(1);
    expect(SECTIONS[7].to).toBe(111);
  });
  it("空の項目が無い", () => {
    for (const q of QUESTIONS) {
      for (const k of ["question", "original", "criterion", "observation", "source", "book"] as const) {
        expect(q[k].trim().length, `No.${q.no} ${k}`).toBeGreaterThan(0);
      }
    }
  });
  it("文言は md のまま（抜き取り）", () => {
    expect(QUESTIONS[0].question).toBe("自責で考えている");
    expect(QUESTIONS[16]).toMatchObject({ no: 17, question: "遅刻をしていない" });
    expect(QUESTIONS[35]).toMatchObject({ no: 36, question: "目的を理解している" });
    expect(QUESTIONS[110].question).toBe("組織にとって何が最善かで考えている");
    expect(SECTIONS.map((s) => s.roman)).toEqual(["I", "II", "III", "IV", "V", "VI", "VII", "VIII"]);
  });
  it("自由記述は 2 問", () => {
    expect(FREE_TEXT_PROMPTS).toEqual(["この人が「もっとこうすれば伸びる」と思うこと", "この人の「一番いいところ」"]);
  });
});

// ─── 点数 ─────────────────────────────────────────────────────────────

const all = (v: 0 | 1): Sheet => Array.from({ length: 111 }, () => v);
const yesOn = (nos: number[]): Sheet => Array.from({ length: 111 }, (_, i) => (nos.includes(i + 1) ? 1 : 0));
const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i);

describe("r360: toSheet", () => {
  const rows = (v: number) => Array.from({ length: 111 }, (_, i) => ({ questionNo: i + 1, value: v }));
  it("111 問そろえば並びにする", () => {
    expect(sheetTotal(toSheet(rows(1)))).toBe(111);
    expect(sheetTotal(toSheet(rows(0)))).toBe(0);
  });
  it("欠け・範囲外・0/1 以外・重複は例外（黙って 0 点にしない）", () => {
    expect(() => toSheet(rows(1).slice(1))).toThrow(/未回答/);
    expect(() => toSheet([...rows(1), { questionNo: 112, value: 1 }])).toThrow(/範囲外/);
    expect(() => toSheet(rows(1).map((r) => (r.questionNo === 5 ? { ...r, value: 2 } : r)))).toThrow(/0 か 1/);
    expect(() => toSheet([...rows(1), { questionNo: 3, value: 0 }])).toThrow(/重複/);
  });
});

describe("r360: 点数", () => {
  it("合計は 0〜111、区分の小計の和は合計と同じ", () => {
    expect(sheetTotal(all(0))).toBe(0);
    expect(sheetTotal(all(1))).toBe(111);
    expect(sectionTotals(all(1))).toEqual([15, 14, 14, 18, 17, 14, 10, 9]);
    const s = yesOn([1, 2, 16, 30, 111]);
    expect(sectionTotals(s)).toEqual([2, 1, 1, 0, 0, 0, 0, 1]);
    expect(sectionTotals(s).reduce((a, b) => a + b, 0)).toBe(sheetTotal(s));
  });
  it("round1 は小数 1 桁の四捨五入", () => {
    expect(round1(80.25)).toBe(80.3);
    expect(round1(80.24)).toBe(80.2);
    expect(round1(100 / 3)).toBe(33.3);
    expect(round1(0.05)).toBe(0.1);
  });
  it("自己評価・他者の平均・区分・設問ごとのはいの数", () => {
    const r = summarize({ self: yesOn(range(1, 30)), peers: [yesOn(range(1, 20)), yesOn(range(11, 35))] });
    expect(r.selfScore).toBe(30);
    expect(r.peerAverage).toBe(22.5);
    expect(r.peerCount).toBe(2);
    expect(r.sections[0]).toEqual({ no: 1, max: 15, self: 15, peerAverage: 10 });
    expect(r.perQuestion[14]).toEqual({ no: 15, self: 1, peerYes: 2 });
  });
  it("気づきにくいところ＝本人はい・他者の過半数いいえ（同数は入れない）", () => {
    const peers = [yesOn([2, 3]), yesOn([3]), yesOn([3, 4]), yesOn([4])];
    expect(summarize({ self: yesOn([1, 2, 3, 4]), peers }).blindSpots).toEqual([1, 2]);
  });
  it(`他者が ${MIN_PEERS_FOR_DETAIL} 人未満なら設問ごとの内訳と気づきにくいところを伏せる（平均と区分は出す）`, () => {
    const r = summarize({ self: all(1), peers: [yesOn(range(1, 50))] });
    expect(MIN_PEERS_FOR_DETAIL).toBe(2);
    expect(r.peerDetailHidden).toBe(true);
    expect(r.perQuestion.every((q) => q.peerYes === null)).toBe(true);
    expect(r.blindSpots).toEqual([]);
    expect(r.peerAverage).toBe(50);
    expect(r.sections[0].peerAverage).toBe(15);
  });
  it("見ている人自身が評価者なら、その 1 件を数えずに伏せるか決める（上長が自分の回答を引いて残り 1 人の答えを出せない）", () => {
    const peers = [yesOn(range(1, 50)), yesOn(range(20, 80))];
    const asOutsider = summarize({ self: all(1), peers });
    expect(asOutsider.peerDetailHidden).toBe(false);
    const asRater = summarize({ self: all(1), peers, knownPeers: 1 });
    expect(asRater.peerDetailHidden).toBe(true);
    expect(asRater.perQuestion.every((q) => q.peerYes === null)).toBe(true);
    expect(asRater.blindSpots).toEqual([]);
    expect(asRater.peerAverage).toBe(asOutsider.peerAverage);
    // 3 人なら自分を引いても 2 人残るので出す
    expect(summarize({ self: all(1), peers: [...peers, all(0)], knownPeers: 1 }).peerDetailHidden).toBe(false);
  });
  it("knownPeers が範囲外なら例外（黙って出さない）", () => {
    expect(() => summarize({ self: null, peers: [all(1)], knownPeers: 2 })).toThrow(/knownPeers/);
    expect(() => summarize({ self: null, peers: [], knownPeers: -1 })).toThrow(/knownPeers/);
  });
});

// ─── 割り当て（三人組は lib/talent/trio.ts をそのまま使う） ─────────────

describe("r360: 割り当て", () => {
  // 1 = 長（2・3 の組）、2 = 長でもある（4 の組）、3 = メンバー、4 = 2 の部下、5 = in_trio=false、6 = 上長も部下もいない
  const M = [
    { id: 1, leadMemberId: null, inTrio: true },
    { id: 2, leadMemberId: 1, inTrio: true },
    { id: 3, leadMemberId: 1, inTrio: true },
    { id: 4, leadMemberId: 2, inTrio: true },
    { id: 5, leadMemberId: 1, inTrio: false },
    { id: 6, leadMemberId: null, inTrio: true },
  ];
  it("相手＝入っている全ての組の全員（長＋メンバー）から本人を除いたもの", () => {
    expect(trioGroupsOf(2, M)).toEqual([
      { leaderId: 2, memberIds: [4] },
      { leaderId: 1, memberIds: [2, 3] },
    ]);
    expect(peersOf(1, M)).toEqual([2, 3]);
    expect(peersOf(2, M)).toEqual([1, 3, 4]);
    expect(peersOf(3, M)).toEqual([1, 2]);
    expect(peersOf(4, M)).toEqual([2]);
    expect(peersOf(5, M)).toEqual([]);
    expect(peersOf(6, M)).toEqual([]);
  });
  it("相手がいる人に self、相手ごとに peer。peer は両方向にそろう", () => {
    const plan = planAssignments(M);
    expect(plan.filter((p) => p.kind === "self").map((p) => p.raterId)).toEqual([1, 2, 3, 4]);
    const peers = plan.filter((p) => p.kind === "peer").map((p) => `${p.raterId}>${p.rateeId}`);
    expect(peers).toEqual(["1>2", "1>3", "2>1", "2>3", "2>4", "3>1", "3>2", "4>2"]);
    for (const p of plan.filter((x) => x.kind === "peer")) expect(peers).toContain(`${p.rateeId}>${p.raterId}`);
    expect(plan.some((p) => p.raterId === 5 || p.rateeId === 5 || p.raterId === 6)).toBe(false);
  });
  it("期間キーは半期の形だけ", () => {
    expect(R360_PERIOD_KEY.test("2027H1")).toBe(true);
    expect(R360_PERIOD_KEY.test("2027H3")).toBe(false);
    expect(R360_PERIOD_KEY.test("2027-04")).toBe(false);
  });
});

// ─── 権限 ─────────────────────────────────────────────────────────────

const PR = 2;
function actor(id: number, role: Actor["role"], over: Partial<Actor> = {}): Actor {
  return {
    id,
    name: `m${id}`,
    role,
    baseRole: role === "admin" ? "chief" : role,
    isAdmin: role === "admin",
    primaryShokuseiId: PR,
    shokuseiIds: new Set([PR]),
    subordinateIds: new Set(),
    ...over,
  };
}
/** 職制長 1 → 上長 2 → メンバー 3・4（同じ組）、上長 2 → 上長 5 → メンバー 6。7 は同じ職制だが上長ラインがつながらない。 */
const ref = (memberId: number, leadMemberId: number | null, role: MemberRef["role"], upper: number[]): MemberRef => ({
  memberId,
  shokuseiIds: [PR],
  leadMemberId,
  role,
  upperLeadIds: upper,
});
const R3 = ref(3, 2, "member", [2, 1]);
const R4 = ref(4, 2, "member", [2, 1]);
const R6 = ref(6, 5, "member", [5, 2, 1]);
const R7 = ref(7, null, "member", []);
const chief = actor(1, "chief");
const lead = actor(2, "lead", { subordinateIds: new Set([3, 4, 5]) });
const leadOfLead = lead; // 6 から見て 2 は上長の上長
const lead5 = actor(5, "lead", { subordinateIds: new Set([6]) });
const m3 = actor(3, "member");
const m4 = actor(4, "member");
const admin = actor(9, "admin");

describe("r360: authz", () => {
  it("r360.viewResult は talent.viewDetail と同じ判定（本人・管理者・直属の上長・職制長は部下だけ）", () => {
    const cases: [Actor, MemberRef][] = [
      [m3, R3], [m4, R3], [lead, R3], [chief, R3], [admin, R3], [lead5, R3],
      [leadOfLead, R6], [lead5, R6], [chief, R6], [chief, R7], [lead, R7], [m3, R6],
    ];
    for (const [a, r] of cases) expect(can(a, "r360.viewResult", r), `${a.id}->${r.memberId}`).toBe(can(a, "talent.viewDetail", r));
  });
  it("本人・三人組の上長・職制長（部下）・管理者は見られる", () => {
    expect(can(m3, "r360.viewResult", R3)).toBe(true);
    expect(can(lead, "r360.viewResult", R3)).toBe(true);
    expect(can(chief, "r360.viewResult", R3)).toBe(true);
    expect(can(chief, "r360.viewResult", R6)).toBe(true);
    expect(can(admin, "r360.viewResult", R7)).toBe(true);
  });
  it("does not let a peer in the same trio view another's result", () => {
    expect(can(m4, "r360.viewResult", R3)).toBe(false);
    expect(can(m3, "r360.viewResult", R4)).toBe(false);
    // 組の長の結果も、メンバーからは見えない
    expect(can(m3, "r360.viewResult", ref(2, 1, "lead", [1]))).toBe(false);
  });
  it("上長の上長は既存のタレントの線どおり：上長ロールなら直属だけ（見えない）、職制長なら部下として見える", () => {
    expect(can(leadOfLead, "r360.viewResult", R6)).toBe(false);
    expect(can(lead5, "r360.viewResult", R6)).toBe(true);
    expect(can(chief, "r360.viewResult", R6)).toBe(true);
  });
  it("上長ラインがつながらない人は職制長でも見えない", () => {
    expect(can(chief, "r360.viewResult", R7)).toBe(false);
    expect(can(lead, "r360.viewResult", R7)).toBe(false);
  });
  it("r360.answer は評価者本人だけ（管理者も他人の分は答えない）", () => {
    expect(can(m3, "r360.answer", { raterId: 3 })).toBe(true);
    expect(can(m3, "r360.answer", { raterId: 4 })).toBe(false);
    expect(can(admin, "r360.answer", { raterId: 3 })).toBe(false);
    expect(can(lead, "r360.answer", { raterId: 3 })).toBe(false);
  });
  it("r360.admin は管理者として見ている管理者だけ（talent.edit と同じ）", () => {
    for (const a of [admin, chief, lead, m3]) expect(can(a, "r360.admin", null)).toBe(can(a, "talent.edit", null));
    expect(can(admin, "r360.admin", null)).toBe(true);
    expect(can(actor(9, "chief", { isAdmin: true }), "r360.admin", null)).toBe(false);
  });
  it("未ログインは全部拒否", () => {
    expect(can(null, "r360.viewResult", R3)).toBe(false);
    expect(can(null, "r360.answer", { raterId: 3 })).toBe(false);
    expect(can(null, "r360.admin", null)).toBe(false);
  });
});

describe("r360: AUTH_MODE", () => {
  it("defaults to closed in open mode：結果・回答・運用のすべてを閉じる（本人・管理者でも）", () => {
    expect(computeR360View(m3, R3, "open", "all")).toBe(false);
    expect(computeR360View(admin, R3, "open", "all")).toBe(false);
    expect(computeR360Answer(m3, 3, "open", "all")).toBe(false);
    expect(computeR360Admin(admin, "open")).toBe(false);
  });
  it("password / google では authz どおり。結果は talentAccess の detail と一致する", () => {
    for (const mode of ["password", "google"] as const) {
      expect(computeR360View(m3, R3, mode, "all")).toBe(true);
      expect(computeR360View(m4, R3, mode, "all")).toBe(false);
      expect(computeR360Answer(m3, 3, mode, "all")).toBe(true);
      expect(computeR360Answer(admin, 3, mode, "all")).toBe(false);
      expect(computeR360Admin(admin, mode)).toBe(true);
      expect(computeR360Admin(chief, mode)).toBe(false);
      for (const [a, r] of [[m3, R3], [m4, R3], [lead, R3], [chief, R6], [leadOfLead, R6], [admin, R7]] as const) {
        expect(computeR360View(a, r, mode, "all")).toBe(computeTalentAccess(a, r, mode).detail);
      }
    }
  });
});

describe("r360: 出す範囲（R360_AUDIENCE）", () => {
  it("無い・知らない値は admin（勝手に全員へ開かない）", () => {
    expect(parseR360Audience(undefined)).toBe("admin");
    expect(parseR360Audience("")).toBe("admin");
    expect(parseR360Audience("everyone")).toBe("admin");
    expect(parseR360Audience("all")).toBe("all");
  });
  it("admin の間は管理者以外に出さない（本人の結果・自分の回答でも）", () => {
    expect(r360OpenTo(null, "all")).toBe(false);
    expect(r360OpenTo({ isAdmin: false }, "admin")).toBe(false);
    expect(r360OpenTo({ isAdmin: true }, "admin")).toBe(true);
    expect(r360OpenTo({ isAdmin: false }, "all")).toBe(true);
  });
});
