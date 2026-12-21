/**
 * 案件の基本情報の読み方（Server Action から使う。ここは "use server" にしない＝外から直接呼べないように）。
 */
import "server-only";
import type { HrCase, HrCaseKind } from "@/db/schema";
import * as v from "@/lib/validate";
import { COLORS, COMPANIES, EMPLOYMENTS } from "@/lib/onoff/options";
import { optDate } from "../../_lib/input";

const SHORT = 100;
const NOTE_MAX = 2000;

/** 選択肢から選ぶ値。今の値（一覧に無い古い値）はそのまま受け付ける。 */
export function choice(fd: FormData, name: string, label: string, allowed: readonly string[], current?: string | null): string {
  const s = v.text(fd, name, label, { max: SHORT });
  if (!allowed.includes(s) && s !== current) throw new v.ValidationError(`${label}の値が正しくありません`);
  return s;
}

/** 案件の基本情報（入社・退職で共通）。kind は作るときはフォームから、直すときは案件のまま。 */
export async function caseFields(fd: FormData, kind: HrCaseKind, current?: HrCase) {
  const color = v.optionalText(fd, "color", "カラー", { max: 20 });
  if (color !== null && !(COLORS as readonly string[]).includes(color) && color !== current?.color) throw new v.ValidationError("カラーの値が正しくありません");
  const data = {
    name: v.text(fd, "name", "氏名", { max: SHORT }),
    nameKana: v.optionalText(fd, "nameKana", "フリガナ", { max: SHORT }),
    nameRoman: v.optionalText(fd, "nameRoman", "ローマ字", { max: SHORT }),
    company: choice(fd, "company", "所属会社", COMPANIES, current?.company),
    department: v.optionalText(fd, "department", "担当・部署", { max: SHORT }),
    employment: choice(fd, "employment", "雇用区分", EMPLOYMENTS, current?.employment),
    color,
    joinDate: optDate(fd, "joinDate", "入社日"),
    lastWorkDate: optDate(fd, "lastWorkDate", "最終出勤日"),
    leaveDate: optDate(fd, "leaveDate", "退職日"),
    note: v.optionalText(fd, "note", "メモ", { max: NOTE_MAX }),
  };
  if (kind === "JOIN" && !data.joinDate) throw new v.ValidationError("入社日を入れてください");
  if (kind === "LEAVE" && !data.leaveDate && !data.lastWorkDate) throw new v.ValidationError("退職日か最終出勤日を入れてください");
  return data;
}

