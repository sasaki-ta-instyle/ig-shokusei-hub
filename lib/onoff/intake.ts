/**
 * 現場向けの入社情報フォーム（ig-onoff の src/lib/intake.ts）。純関数。
 * スプレッドシート「入社情報確認シート」の項目をもとにしている。
 *  ① OA 機器（PC・その他 OA・名刺）
 *  ② アカウント（登録しているサービスから選ぶ。サービスを足せばフォームにも出る）
 *  ③ Slack のワークスペース
 *  ④ グループアドレス
 *  ＋ 必要なツール（スペック・ツールのヒアリング。自由入力）
 * フォームはログインなしで送られるので、読み方は決まった選択肢・長さの上限から外れたら拒否する（ValidationError）。
 */
import type { HrIntakeStatus } from "@/db/schema";
import * as v from "@/lib/validate";
import { COMPANIES, EMPLOYMENTS } from "./options";
import { parseDate } from "./dates";

export const PC_OPTIONS = ["ノートPC", "デスクトップ（MI4 の方のみ）", "不要"] as const;
export const OA_OPTIONS = ["キーボード", "トラックパッド", "マウス"] as const;
export const CARD_OPTIONS = ["不要", "INSTYLE GROUP", "MEBIUS", "FINEST", "ILLUMS", "VERITE"] as const;
export const SLACK_WORKSPACES = [
  "INSTYLE GROUP", "Mebius", "LA MARINE FRANÇAISE", "ILLUMS", "Priv. Spoons Club", "DIET BUTCHER", "R.S.V.P",
  "Less.Tokyo Creative", "Xmobile", "ZINZIBU", "SOMOVE", "4MOVE", "KLIVE", "KANCH",
] as const;

/** 現場フォームのトークン（hr_intake_links.token・hr_intake_submissions.request_token。base64url 24 文字）。 */
export const INTAKE_TOKEN_RE = /^[A-Za-z0-9_-]{16,64}$/;

export type IntakeData = {
  nameKana: string;
  nameRoman: string;
  company: string;
  department: string;
  employment: string;
  pc: string;
  oa: string[];
  businessCard: string;
  serviceIds: number[];
  /** 送信時点のサービス名（あとでサービス名が変わっても読めるように）。 */
  serviceNames: string[];
  slack: string[];
  slackOther: string;
  groupAddresses: string;
  tools: string;
  note: string;
};

export const EMPTY_INTAKE: IntakeData = {
  nameKana: "",
  nameRoman: "",
  company: "",
  department: "",
  employment: "",
  pc: "",
  oa: [],
  businessCard: "",
  serviceIds: [],
  serviceNames: [],
  slack: [],
  slackOther: "",
  groupAddresses: "",
  tools: "",
  note: "",
};

const SHORT = 100;
const LONG = 2000;

function str(fd: FormData, k: string, label: string, max: number): string {
  return v.optionalText(fd, k, label, { max }) ?? "";
}

function pick(fd: FormData, k: string, label: string, allowed: readonly string[]): string {
  const s = str(fd, k, label, SHORT);
  if (s && !allowed.includes(s)) throw new v.ValidationError(`${label}の値が正しくありません`);
  return s;
}

function pickMany(fd: FormData, k: string, label: string, allowed: readonly string[]): string[] {
  const out: string[] = [];
  for (const x of fd.getAll(k)) {
    if (typeof x !== "string" || !allowed.includes(x)) throw new v.ValidationError(`${label}の値が正しくありません`);
    out.push(x);
  }
  return [...new Set(out)];
}

/**
 * フォームを読む。fixed（人事が入れた依頼）があれば、入社する方の欄（氏名・入社日・会社など）はフォームから読まずに fixed を使う。
 * サービスは services（フォームに出したもの）の id だけ受け付ける。
 */
export function readIntake(
  fd: FormData,
  services: readonly { id: number; name: string }[],
  fixed: { name: string; joinDate: Date | null; data: IntakeData } | null,
): { name: string; submitter: string; joinDate: Date | null; data: IntakeData } {
  const submitter = v.text(fd, "submitter", "入力した方のお名前", { max: SHORT });
  const known = new Map(services.map((s) => [s.id, s.name]));
  const ids = v.idList(fd, "serviceIds", "アカウント");
  if (ids.some((id) => !known.has(id))) throw new v.ValidationError("アカウントの値が正しくありません");
  const rest = {
    pc: pick(fd, "pc", "PC", PC_OPTIONS),
    oa: pickMany(fd, "oa", "その他 OA", OA_OPTIONS),
    businessCard: pick(fd, "businessCard", "名刺", CARD_OPTIONS),
    serviceIds: ids,
    serviceNames: ids.map((id) => known.get(id) ?? ""),
    slack: pickMany(fd, "slack", "Slack のワークスペース", SLACK_WORKSPACES),
    slackOther: str(fd, "slackOther", "一覧にないワークスペース", 200),
    groupAddresses: str(fd, "groupAddresses", "グループアドレス", LONG),
    tools: str(fd, "tools", "必要なツール", LONG),
    note: str(fd, "note", "連絡事項", LONG),
  };
  if (fixed) {
    const f = fixed.data;
    return {
      name: fixed.name,
      submitter,
      joinDate: fixed.joinDate,
      data: { ...rest, nameKana: f.nameKana, nameRoman: f.nameRoman, company: f.company, department: f.department, employment: f.employment },
    };
  }
  const joinDate = parseDate(v.isoDate(fd, "joinDate", "入社日"));
  return {
    name: v.text(fd, "name", "入社する方の氏名", { max: SHORT }),
    submitter,
    joinDate,
    data: {
      ...rest,
      nameKana: str(fd, "nameKana", "フリガナ", SHORT),
      nameRoman: str(fd, "nameRoman", "ローマ字", SHORT),
      company: v.oneOf(fd, "company", "所属会社", COMPANIES),
      department: str(fd, "department", "所属", SHORT),
      employment: v.oneOf(fd, "employment", "雇用形態", EMPLOYMENTS),
    },
  };
}

const strOf = (x: unknown) => (typeof x === "string" ? x : "");
const strsOf = (x: unknown) => (Array.isArray(x) ? x.filter((s): s is string => typeof s === "string") : []);

/** 保存してある内容（jsonb）を読む。形の合わない値は空にする。 */
export function intakeDataOf(raw: unknown): IntakeData {
  const o = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const get = (k: string) => (Object.hasOwn(o, k) ? o[k] : undefined);
  return {
    nameKana: strOf(get("nameKana")),
    nameRoman: strOf(get("nameRoman")),
    company: strOf(get("company")),
    department: strOf(get("department")),
    employment: strOf(get("employment")),
    pc: strOf(get("pc")),
    oa: strsOf(get("oa")),
    businessCard: strOf(get("businessCard")),
    serviceIds: Array.isArray(get("serviceIds")) ? (get("serviceIds") as unknown[]).filter((n): n is number => Number.isSafeInteger(n) && (n as number) > 0) : [],
    serviceNames: strsOf(get("serviceNames")),
    slack: strsOf(get("slack")),
    slackOther: strOf(get("slackOther")),
    groupAddresses: strOf(get("groupAddresses")),
    tools: strOf(get("tools")),
    note: strOf(get("note")),
  };
}

/** 一覧・詳細で見せる「項目名：値」。 */
export function intakeLines(d: IntakeData): [string, string][] {
  return (
    [
      ["フリガナ", d.nameKana],
      ["ローマ字", d.nameRoman],
      ["所属会社", d.company],
      ["所属・部署", d.department],
      ["雇用区分", d.employment],
      ["PC", d.pc],
      ["その他 OA", d.oa.join("・")],
      ["名刺", d.businessCard],
      ["アカウント", d.serviceNames.join("・")],
      ["Slack", [...d.slack, d.slackOther].filter(Boolean).join("・")],
      ["グループアドレス", d.groupAddresses],
      ["必要なツール", d.tools],
      ["連絡事項", d.note],
    ] as [string, string][]
  ).filter(([, x]) => x);
}

/** 取り込むときに案件のメモへ残す文。 */
export function intakeCaseNote(d: IntakeData, submitter: string): string {
  return [
    `【現場の入社情報（${submitter} さん）】`,
    ...intakeLines(d)
      .filter(([k]) => !["フリガナ", "ローマ字", "所属会社", "所属・部署", "雇用区分", "アカウント"].includes(k))
      .map(([k, x]) => `${k}：${x}`),
  ].join("\n");
}

/** 取り込んだ案件の手順に反映すること（OA 機器・名刺・Slack の希望）。手順はひな形のやることの名前で探す。 */
export function intakeTaskAdjustments(d: IntakeData): { title: string; patch: { status: "NA" } | { note: string } }[] {
  const out: { title: string; patch: { status: "NA" } | { note: string } }[] = [];
  if (d.pc === "不要") out.push({ title: "ノート PC を用意する", patch: { status: "NA" } });
  else if (d.pc) out.push({ title: "ノート PC を用意する", patch: { note: `希望：${d.pc}` } });
  if (d.oa.length) out.push({ title: "トラックパッド / キーボードを用意する", patch: { note: `希望：${d.oa.join("・")}` } });
  else out.push({ title: "トラックパッド / キーボードを用意する", patch: { status: "NA" } });
  if (d.businessCard === "不要") out.push({ title: "名刺を作成する", patch: { status: "NA" } });
  else if (d.businessCard) out.push({ title: "名刺を作成する", patch: { note: `名刺：${d.businessCard}` } });
  const slack = [...d.slack, d.slackOther].filter(Boolean).join("・");
  if (slack) out.push({ title: "Slack（所属 WS）に招待する", patch: { note: `ワークスペース：${slack}` } });
  return out;
}

/** Jinjer の所属グループ（部署が選択肢にあるときだけ写す）。 */
export function intakeJinjerGroup(d: IntakeData, groups: readonly string[]): Record<string, string> {
  return groups.includes(d.department) ? { group: d.department, mainClock: d.department } : {};
}

/**
 * 現場フォームのトークンで受け付けるか。依頼リンク（依頼中・未処理＝送り直し）を先に見て、次に共通リンク（使っているものだけ）。
 * どちらでもなければ "closed"（止めたリンク・取り込み済み・取り消した依頼・知らないトークン）。
 */
export type IntakeTarget = "request" | "link" | "closed";
export function intakeTarget(
  token: string,
  link: { active: boolean } | null | undefined,
  request: { status: HrIntakeStatus } | null | undefined,
): IntakeTarget {
  if (!INTAKE_TOKEN_RE.test(token)) return "closed";
  if (request && (request.status === "REQUESTED" || request.status === "NEW")) return "request";
  if (link?.active === true) return "link";
  return "closed";
}
