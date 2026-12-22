/**
 * 入社・退職のフォーム（CaseForm）の初期値。CaseForm は "use client" のファイルなので、
 * server のページから使う値はこちらに置く（"use client" のファイルから値を import すると server では中身が空になる。
 * tests/client-boundary.test.ts で確かめる）。
 */
import type { HrCaseKind } from "@/db/schema";

export type CaseFormValues = {
  kind: HrCaseKind;
  name: string;
  nameKana: string;
  nameRoman: string;
  company: string;
  department: string;
  employment: string;
  color: string;
  joinDate: string;
  lastWorkDate: string;
  leaveDate: string;
  note: string;
  /** 入社する人の職制（hr_cases.shokusei_id。空 = 未定）。 */
  shokuseiId: string;
};

export const EMPTY_CASE: CaseFormValues = {
  kind: "JOIN",
  name: "",
  nameKana: "",
  nameRoman: "",
  company: "",
  department: "",
  employment: "正社員",
  color: "",
  joinDate: "",
  lastWorkDate: "",
  leaveDate: "",
  note: "",
  shokuseiId: "",
};
