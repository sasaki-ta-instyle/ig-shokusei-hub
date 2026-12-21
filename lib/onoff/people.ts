/**
 * 社員一覧の並べ替え（ig-onoff の /people の並べ方）。純関数。
 */
import type { HrPerson } from "@/db/schema";
import { companyRank, employmentRank } from "./options";

export const PEOPLE_SORTS = ["name", "company", "department", "employment", "email", "accounts", "joinDate", "leaveDate"] as const;
export type PeopleSort = (typeof PEOPLE_SORTS)[number];

export function readPeopleSort(v: unknown): PeopleSort {
  return typeof v === "string" && (PEOPLE_SORTS as readonly string[]).includes(v) ? (v as PeopleSort) : "company";
}

/**
 * 並べ替え。既定（company）は 会社ごと（COMPANIES の順）→ 雇用区分（代表取締役・役員・正社員・アルバイト…）→ フリガナ。
 * ほかの列は空欄（日付なしを含む）をいつも下に。アカウント数の 0 は値として並べる。同じ値はフリガナ順。
 */
export function sortPeople<P extends Pick<HrPerson, "name" | "nameKana" | "company" | "department" | "employment" | "email" | "joinDate" | "leaveDate">>(
  people: (P & { accountCount: number })[],
  sortKey: PeopleSort,
  dir: 1 | -1,
): (P & { accountCount: number })[] {
  const ja = new Intl.Collator("ja");
  const kana = (p: P) => p.nameKana || p.name;
  const val = (p: P & { accountCount: number }): string | number => {
    switch (sortKey) {
      case "name":
        return kana(p);
      case "company":
        return p.company ?? "";
      case "department":
        return p.department ?? "";
      case "employment":
        return p.employment ?? "";
      case "email":
        return p.email ?? "";
      case "accounts":
        return p.accountCount;
      case "joinDate":
        return p.joinDate?.getTime() ?? 0;
      case "leaveDate":
        return p.leaveDate?.getTime() ?? 0;
    }
  };
  return [...people].sort((a, b) => {
    if (sortKey === "company") {
      const c = companyRank(a.company) - companyRank(b.company) || ja.compare(a.company ?? "", b.company ?? "");
      return c * dir || employmentRank(a.employment) - employmentRank(b.employment) || ja.compare(kana(a), kana(b));
    }
    const x = val(a);
    const y = val(b);
    const empty = (v: string | number) => v === "" || (v === 0 && sortKey !== "accounts");
    if (empty(x)) return empty(y) ? 0 : 1;
    if (empty(y)) return -1;
    const c = typeof x === "number" ? x - (y as number) : ja.compare(x, y as string);
    return c * dir || ja.compare(kana(a), kana(b));
  });
}

/**
 * 社員を職制ハブのメンバーにひも付けてよいか（だめなら理由）。純関数。DB は app/onoff/people/hub-link.ts。
 * - 今のひも付けのまま・外す（null）はいつでもよい
 * - 新しく付けるメンバーは、いること・アーカイブしていないこと・ほかの社員にひも付いていないこと
 */
export function memberLinkError(
  next: number | null,
  current: number | null,
  member: { name: string; archived: boolean } | null,
  linkedPerson: { id: number; name: string } | null,
  personId: number | null,
): string | null {
  if (next === null || next === current) return null;
  if (!member) return "職制ハブのメンバーが見つかりません";
  if (member.archived) return `${member.name} さんはアーカイブ済みなので、ひも付けられません`;
  if (linkedPerson && linkedPerson.id !== personId) return `${member.name} さんは社員「${linkedPerson.name}」にひも付いています。先にそちらを外してください`;
  return null;
}
