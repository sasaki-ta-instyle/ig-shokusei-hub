// 設問の正本 ~/Workspace/ig-360-questions/360度_設問111_v2.md を読み、lib/r360/questions.data.ts を書き出す。
// 使い方: pnpm questions（または node scripts/build-questions.mjs [md のパス]）
// 生成物は git に入れる（アプリは md を読まない）。設問を直すときは md を直してからこれを流す。
// 形が想定と違えば（区分数・問数・番号の連番・空の項目）書き出さずに止める（fail-closed）。
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const src = process.argv[2] ?? path.resolve(root, "../ig-360-questions/360度_設問111_v2.md");
const out = path.resolve(root, "lib/r360/questions.data.ts");

const EXPECTED_SECTION_COUNTS = [15, 14, 14, 18, 17, 14, 10, 9];
const FIELDS = {
  "西村案の項目": "original",
  "はいの目安": "criterion",
  "観察のポイント": "observation",
  "根拠": "source",
  "攻略本": "book",
};

function fail(msg) {
  console.error(`build-questions: ${msg}`);
  process.exit(1);
}

const lines = fs.readFileSync(src, "utf8").split(/\r?\n/);
const sections = [];
const questions = [];
const freeText = [];
let section = null;
let item = null;
let inFree = false;

for (const [i, raw] of lines.entries()) {
  const line = raw.trimEnd();
  let m;
  if ((m = line.match(/^## ([IVX]+)\. (.+?)（(\d+)問・(\d+)点満点）$/))) {
    item = null;
    inFree = false;
    section = { no: sections.length + 1, roman: m[1], title: m[2], count: Number(m[3]) };
    sections.push(section);
  } else if (/^## 自由記述/.test(line)) {
    item = null;
    section = null;
    inFree = true;
  } else if (/^## /.test(line)) {
    item = null;
    section = null;
    inFree = false;
  } else if ((m = line.match(/^### (\d+)\. (.+)$/))) {
    if (!section) fail(`L${i + 1}: 区分の外に設問があります`);
    item = { no: Number(m[1]), section: section.no, question: m[2].trim() };
    questions.push(item);
  } else if ((m = line.match(/^- ([^:：]+)[:：] ?(.*)$/)) && item) {
    const key = FIELDS[m[1].trim()];
    if (!key) fail(`L${i + 1}: 知らない項目「${m[1]}」`);
    if (Object.hasOwn(item, key)) fail(`L${i + 1}: No.${item.no} の「${m[1]}」が 2 回あります`);
    item[key] = m[2].trim();
  } else if ((m = line.match(/^- (.+)$/)) && inFree) {
    freeText.push(m[1].trim());
  }
}

// 検証
if (sections.length !== EXPECTED_SECTION_COUNTS.length) fail(`区分が ${sections.length} 個（${EXPECTED_SECTION_COUNTS.length} 個のはず）`);
sections.forEach((s, idx) => {
  const actual = questions.filter((q) => q.section === s.no).length;
  if (s.count !== EXPECTED_SECTION_COUNTS[idx]) fail(`${s.roman} の見出しの問数が ${s.count}（${EXPECTED_SECTION_COUNTS[idx]} のはず）`);
  if (actual !== s.count) fail(`${s.roman} の設問が ${actual} 問（見出しは ${s.count} 問）`);
});
questions.forEach((q, idx) => {
  if (q.no !== idx + 1) fail(`設問の番号が連番ではありません（${idx + 1} 番目が No.${q.no}）`);
  for (const k of ["question", ...Object.values(FIELDS)]) {
    if (typeof q[k] !== "string" || q[k].length === 0) fail(`No.${q.no} の ${k} が空です`);
  }
});
if (questions.length !== 111) fail(`設問が ${questions.length} 問（111 問のはず）`);
if (freeText.length !== 2) fail(`自由記述が ${freeText.length} 問（2 問のはず）`);

let from = 1;
const sectionRows = sections.map((s) => {
  const row = { no: s.no, roman: s.roman, title: s.title, count: s.count, from, to: from + s.count - 1 };
  from += s.count;
  return row;
});

const ordered = questions.map((q) => ({
  no: q.no,
  section: q.section,
  question: q.question,
  original: q.original,
  criterion: q.criterion,
  observation: q.observation,
  source: q.source,
  book: q.book,
}));

const body = `// このファイルは scripts/build-questions.mjs が生成する。手で直さない。
// 正本: ig-360-questions/360度_設問111_v2.md（8 区分・111 問・はい = 1 点 / いいえ = 0 点、自由記述 2 問）
import type { Question, Section } from "./questions";

export const SECTIONS: readonly Section[] = ${JSON.stringify(sectionRows, null, 2)};

export const QUESTIONS: readonly Question[] = ${JSON.stringify(ordered, null, 2)};

export const FREE_TEXT_PROMPTS: readonly [string, string] = ${JSON.stringify(freeText)};
`;
fs.writeFileSync(out, body, "utf8");
console.log(`build-questions: ${questions.length} 問 / ${sections.length} 区分 / 自由記述 ${freeText.length} 問 → ${path.relative(root, out)}`);
