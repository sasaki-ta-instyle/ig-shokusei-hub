/**
 * "use client" のファイルから server 側のファイルへ値を import していないかの静的チェック。
 * server では "use client" のモジュールの export はクライアント参照（中身なし）になるため、定数や関数を import すると
 * 中身が空・呼べないまま動いてしまう（入社の登録で初期値が空になった件。app/onoff/_components/case-form-values.ts）。
 * 許すのは型（import type / { type X }）と、コンポーネント（大文字で始まり小文字を含む名前）だけ。
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(__dirname, "..");
const DIRS = ["app", "components", "lib"];
const EXTS = [".ts", ".tsx"];

function walk(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (EXTS.includes(path.extname(e.name))) out.push(p);
  }
  return out;
}

/** 先頭（コメントを除く）が "use client" か。 */
function isClientSource(src: string): boolean {
  return /^\s*(?:(?:\/\/[^\n]*\n|\/\*[\s\S]*?\*\/)\s*)*["']use client["']/.test(src);
}

function resolveImport(from: string, spec: string): string | null {
  let base: string;
  if (spec.startsWith("@/")) base = path.join(ROOT, spec.slice(2));
  else if (spec.startsWith(".")) base = path.resolve(path.dirname(from), spec);
  else return null;
  for (const cand of [base, ...EXTS.map((x) => base + x), ...EXTS.map((x) => path.join(base, `index${x}`))]) {
    if (fs.existsSync(cand) && fs.statSync(cand).isFile()) return cand;
  }
  return null;
}

/** import 文から、値として読む名前（型を除く）と行き先を取り出す。 */
function valueImports(src: string): { names: string[]; spec: string }[] {
  const out: { names: string[]; spec: string }[] = [];
  const re = /import\s+(type\s+)?([^;]*?)\s+from\s+["']([^"']+)["']/g;
  for (const m of src.matchAll(re)) {
    if (m[1]) continue;
    const clause = m[2].trim();
    const names: string[] = [];
    const braces = clause.match(/\{([\s\S]*)\}/);
    const head = clause.replace(/\{[\s\S]*\}/, "").replace(/,\s*$/, "").trim().replace(/,$/, "").trim();
    if (head.startsWith("* as ")) names.push(head.slice(5).trim());
    else if (head) names.push(head);
    if (braces) {
      for (const part of braces[1].split(",")) {
        const p = part.trim();
        if (!p || p.startsWith("type ")) continue;
        names.push(p.split(/\s+as\s+/)[0].trim());
      }
    }
    out.push({ names, spec: m[3] });
  }
  return out;
}

const isComponentName = (n: string) => /^[A-Z]/.test(n) && /[a-z]/.test(n);

describe("server ファイルは \"use client\" のファイルから値を import しない", () => {
  it("helper: detects use client and value imports", () => {
    expect(isClientSource('/** x */\n"use client";\nexport const A = 1;')).toBe(true);
    expect(isClientSource('import "x";\n"use client";')).toBe(false);
    expect(valueImports('import { CaseForm, EMPTY_CASE, type X } from "./a";\nimport type { Y } from "./b";\nimport * as ns from "./c";')).toEqual([
      { names: ["CaseForm", "EMPTY_CASE"], spec: "./a" },
      { names: ["ns"], spec: "./c" },
    ]);
  });

  it("only types and components cross the boundary", () => {
    const files = DIRS.flatMap((d) => walk(path.join(ROOT, d)));
    const client = new Set(files.filter((f) => isClientSource(fs.readFileSync(f, "utf8"))));
    expect(client.size).toBeGreaterThan(0);
    const bad: string[] = [];
    for (const f of files) {
      if (client.has(f)) continue;
      for (const imp of valueImports(fs.readFileSync(f, "utf8"))) {
        const target = resolveImport(f, imp.spec);
        if (!target || !client.has(target)) continue;
        for (const n of imp.names) if (!isComponentName(n)) bad.push(`${path.relative(ROOT, f)}: ${n} from ${imp.spec}`);
      }
    }
    expect(bad).toEqual([]);
  });
});
