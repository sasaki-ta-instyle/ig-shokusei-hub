import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { businessTypeEnum } from "@/db/schema";
import { BUSINESS_TYPE_LABEL, BUSINESS_TYPES } from "@/lib/master-labels";
import { ADMIN_SORT_COLUMNS } from "@/lib/table-sort";
import { SEED_ASSIGNMENTS, SEED_COMPANIES, SEED_SHOKUSEI, ratioFor } from "@/db/seed-data";

const MIGRATION = readFileSync(path.resolve(__dirname, "../db/migrations/0024_business_type_assignments.sql"), "utf8");

describe("業態", () => {
  it("並びと表示名が enum の全部の値をおおう", () => {
    expect([...BUSINESS_TYPES]).toEqual([...businessTypeEnum.enumValues]);
    for (const t of businessTypeEnum.enumValues) expect(BUSINESS_TYPE_LABEL[t]).toBeTruthy();
    expect(BUSINESS_TYPES.map((t) => BUSINESS_TYPE_LABEL[t])).toEqual([
      "美容・ウェルネス",
      "飲食",
      "ファッション・ライフスタイル",
      "コンサル・クリエイティブ",
      "メディア・教育・エンタメ",
      "投資",
      "未分類",
    ]);
  });

  it("比率の表の列は業態の並び", () => {
    expect(ADMIN_SORT_COLUMNS.ratios).toEqual(["name", ...businessTypeEnum.enumValues]);
  });

  it("seed の会社は 37 社、業態ごとの数は 2 / 7 / 5 / 8 / 6 / 3 / 6", () => {
    expect(SEED_COMPANIES).toHaveLength(37);
    const count = Object.fromEntries(BUSINESS_TYPES.map((t) => [t, SEED_COMPANIES.filter((c) => c.businessType === t).length]));
    expect(count).toEqual({ cosme: 2, food: 7, apparel: 5, consult: 8, media: 6, invest: 3, other: 6 });
  });

  it("seed の業態は migration 0024 と同じ", () => {
    const fromSql = new Map(
      [...MIGRATION.matchAll(/^\s+\('([^']+)', '(cosme|food|apparel|consult|media|invest|other)'\)[,;]$/gm)].map((m) => [m[1], m[2]]),
    );
    expect(fromSql.size).toBe(37);
    expect(new Map(SEED_COMPANIES.map((c) => [c.name, c.businessType]))).toEqual(fromSql);
  });
});

describe("業態比率の seed", () => {
  it("採用・教育（hrta）と労務・総務（hrga）は同じ人事の値", () => {
    for (const t of BUSINESS_TYPES) expect(ratioFor(t, "hrta")).toEqual(ratioFor(t, "hrga"));
    expect(ratioFor("cosme", "hrta")).toEqual([1, 0]);
    expect(ratioFor("food", "hrta")).toEqual([1.5, 0]);
  });

  it("consult・media・other はどの職制も 0%", () => {
    for (const t of ["consult", "media", "other"] as const) {
      for (const s of SEED_SHOKUSEI) expect(ratioFor(t, s.code)).toEqual([0, 0]);
    }
  });

  it("メビウス製薬（美容・ウェルネス）の PR は 1.5%（fixtures の PR 例の前提）", () => {
    expect(SEED_COMPANIES.find((c) => c.name === "メビウス製薬")?.businessType).toBe("cosme");
    expect(ratioFor("cosme", "pr")).toEqual([1.5, 0]);
  });
});

describe("担当表の seed", () => {
  const rows = SEED_ASSIGNMENTS.flatMap((a) => a.companies.map((company) => `${a.code}:${company}`));

  it("125 行、重なりなし、職制と会社はすべて seed にある", () => {
    expect(rows).toHaveLength(125);
    expect(new Set(rows).size).toBe(125);
    const codes = new Set(SEED_SHOKUSEI.map((s) => s.code));
    const companies = new Set(SEED_COMPANIES.map((c) => c.name));
    for (const a of SEED_ASSIGNMENTS) {
      expect(codes.has(a.code)).toBe(true);
      for (const c of a.companies) expect(companies.has(c)).toBe(true);
    }
  });

  it("migration 0024 と同じ一覧", () => {
    const fromSql = [...MIGRATION.matchAll(/^\s+\('(\w+)', ARRAY\[(.*)\]\)[,]?$/gm)].flatMap((m) =>
      [...m[2].matchAll(/'([^']+)'/g)].map((c) => `${m[1]}:${c[1]}`),
    );
    expect([...fromSql].sort()).toEqual([...rows].sort());
  });
});
