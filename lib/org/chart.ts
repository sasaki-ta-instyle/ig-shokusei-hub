/**
 * 組織図のスプレッドシート（Sheets API の spreadsheets.get?includeGridData=true の 1 タブ）→ 組織図（純関数）。
 *
 * セルの位置は決め打ちしない。文字と結合セルを手がかりに読む:
 *   1. 「GROUP TOP」で始まるセル → いちばん上（2 行目以降はその人の名前）
 *   2. その下で最初に文字のある行 → 部門の行。結合の範囲がその部門の列。塗りの色が部門の色
 *   3. 「クライアント」で始まる見出しの次の行 → 部門ごとのクライアント（改行区切り）
 *   4. 「サービス」の見出しの次の行 → 職制ごとのサービス（改行区切り）
 *   5. その次の文字のある行 → 職制の見出し。職制の列が部門の結合の範囲に入っていれば、その部門の職制
 *      （職制の見出しが無い部門は、部門の名前の職制を 1 つ置く）
 *   6. それより下の行 → 職制の列の人（空いた行を挟んでも最後まで読む）。
 *      名前の後ろの「(兼)」「(代理)」「(委)」「(派)」は添え字。メモが「★」で始まる人と、リーダーの塗りの人がリーダー
 *
 * fail-closed：「GROUP TOP」「サービス」が無い、部門・職制が 1 つも読めないときは OrgChartParseError を投げる
 * （呼ぶ側は前の組織図を残す）。読めたが気になるところは warnings に入れる。
 */
import { divisionColorKey, type OrgColorKey } from "./colors";

// ─── Sheets API の形（必要なところだけ） ─────────────────────────────

export type GridColor = { red?: number; green?: number; blue?: number; alpha?: number };
export type GridCell = {
  formattedValue?: string;
  note?: string;
  effectiveFormat?: { backgroundColor?: GridColor };
};
export type GridMerge = {
  sheetId?: number;
  startRowIndex?: number;
  endRowIndex?: number;
  startColumnIndex?: number;
  endColumnIndex?: number;
};
export type GridSheetProperties = { sheetId?: number; title?: string; index?: number; hidden?: boolean };
export type GridSheet = {
  properties?: GridSheetProperties;
  merges?: GridMerge[];
  data?: { startRow?: number; startColumn?: number; rowData?: { values?: GridCell[] }[] }[];
};

// ─── 組織図の形（org_chart.chart にこのまま入る） ─────────────────────

export type OrgPerson = {
  /** 括弧書きを外した名前（空白は 1 つにそろえる）。 */
  displayName: string;
  /** 添え字（「兼」「代理」「委」「派」。複数は「・」でつなぐ）。無ければ null。 */
  suffix: string | null;
  isLeader: boolean;
  /** セルのメモ（改行はそのまま）。 */
  note: string | null;
  /** 結びついた在籍メンバー（lib/org/link.ts が入れる）。 */
  memberId?: number | null;
};

export type OrgUnit = {
  /** シートの職制の見出しの文字。 */
  label: string;
  /** 結びついた職制ハブの職制（lib/org/link.ts が入れる）。無い職制は null。 */
  shokuseiId?: number | null;
  services: string[];
  people: OrgPerson[];
};

export type OrgDivision = {
  name: string;
  /** 部門の色のキー（lib/org/colors.ts）。知らない部門は null。 */
  color: OrgColorKey | null;
  /** シートの塗りの色（#RRGGBB。記録用で、画面の色には使わない）。 */
  sheetColor: string | null;
  clients: string[];
  units: OrgUnit[];
};

export type OrgChart = {
  top: { label: string; people: OrgPerson[] };
  divisions: OrgDivision[];
};

export type ParsedOrgChart = OrgChart & { warnings: string[] };

export class OrgChartParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OrgChartParseError";
  }
}

// ─── タブを選ぶ ─────────────────────────────────────────────────────

/**
 * 読むタブ。gid を指定したらそのタブ（無ければ例外）。指定が無ければ表示中のタブの先頭（並びの順）。
 */
export function pickOrgTab(tabs: readonly GridSheetProperties[], gid: number | null): { sheetId: number; title: string } {
  const valid = tabs.filter((t): t is Required<Pick<GridSheetProperties, "title">> & GridSheetProperties => typeof t.title === "string");
  if (gid !== null) {
    const hit = valid.find((t) => (t.sheetId ?? 0) === gid);
    if (!hit) throw new OrgChartParseError(`指定のタブ（gid=${gid}）がスプレッドシートにありません`);
    return { sheetId: gid, title: hit.title };
  }
  const visible = valid.filter((t) => t.hidden !== true).sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
  const first = visible[0];
  if (!first) throw new OrgChartParseError("表示中のタブがありません");
  return { sheetId: first.sheetId ?? 0, title: first.title };
}

// ─── 読み取り ───────────────────────────────────────────────────────

/** リーダーの塗り（シートの #D0E0E3）。 */
const LEADER_FILL: readonly [number, number, number] = [0xd0, 0xe0, 0xe3];
const KNOWN_SUFFIXES: ReadonlySet<string> = new Set(["兼", "代理", "委", "派"]);

const clean = (s: string | undefined): string => (s ?? "").replace(/\t/g, " ").trim();
const norm = (s: string): string => s.normalize("NFKC").replace(/\s+/g, "");

function rgbOf(c: GridColor | undefined): [number, number, number] | null {
  if (!c) return null;
  return [Math.round((c.red ?? 0) * 255), Math.round((c.green ?? 0) * 255), Math.round((c.blue ?? 0) * 255)];
}
const hex = (rgb: readonly number[]) => `#${rgb.map((v) => v.toString(16).padStart(2, "0")).join("").toUpperCase()}`;
const near = (a: readonly number[], b: readonly number[]) => a.every((v, i) => Math.abs(v - b[i]) <= 2);

type Range = { start: number; end: number };

/** シートを (行, 列) で引ける形に。 */
function gridOf(sheet: GridSheet) {
  const cells = new Map<string, GridCell>();
  let maxRow = -1;
  for (const block of sheet.data ?? []) {
    const r0 = block.startRow ?? 0;
    const c0 = block.startColumn ?? 0;
    (block.rowData ?? []).forEach((row, ri) => {
      (row.values ?? []).forEach((cell, ci) => {
        if (!cell || (clean(cell.formattedValue) === "" && !cell.note)) return;
        cells.set(`${r0 + ri}:${c0 + ci}`, cell);
        maxRow = Math.max(maxRow, r0 + ri);
      });
    });
  }
  const merges = (sheet.merges ?? []).map((m) => ({
    r0: m.startRowIndex ?? 0,
    r1: m.endRowIndex ?? (m.startRowIndex ?? 0) + 1,
    c0: m.startColumnIndex ?? 0,
    c1: m.endColumnIndex ?? (m.startColumnIndex ?? 0) + 1,
  }));
  const cell = (r: number, c: number) => cells.get(`${r}:${c}`);
  const text = (r: number, c: number) => clean(cell(r, c)?.formattedValue);
  /** その行で文字のあるセル（列の順）。 */
  const textCells = (r: number) =>
    [...cells.entries()]
      .map(([k, v]) => ({ row: Number(k.split(":")[0]), col: Number(k.split(":")[1]), cell: v }))
      .filter((x) => x.row === r && clean(x.cell.formattedValue) !== "")
      .sort((a, b) => a.col - b.col);
  /** セルの横の範囲（結合していればその範囲）。 */
  const colRange = (r: number, c: number): Range => {
    const m = merges.find((x) => x.r0 <= r && r < x.r1 && x.c0 <= c && c < x.c1);
    return m ? { start: m.c0, end: m.c1 } : { start: c, end: c + 1 };
  };
  const rowEnd = (r: number, c: number): number => {
    const m = merges.find((x) => x.r0 <= r && r < x.r1 && x.c0 <= c && c < x.c1);
    return m ? m.r1 : r + 1;
  };
  const allCells = () =>
    [...cells.entries()].map(([k, v]) => ({ row: Number(k.split(":")[0]), col: Number(k.split(":")[1]), cell: v }));
  return { cell, text, textCells, colRange, rowEnd, allCells, maxRow };
}

const lines = (s: string): string[] =>
  s
    .split(/\r?\n/)
    .map((x) => clean(x))
    .filter((x) => x !== "");

/** 名前のセル → 名前と添え字。名前が空なら null。 */
export function parsePersonName(raw: string): { displayName: string; suffix: string | null; unknownSuffixes: string[] } | null {
  let rest = clean(raw).normalize("NFKC");
  const suffixes: string[] = [];
  // 後ろから括弧書きを外す（「(兼)(代理)」のように続いていても）
  for (;;) {
    const m = /^(.*?)\s*\(\s*([^()]*?)\s*\)\s*$/.exec(rest);
    if (!m) break;
    suffixes.unshift(m[2]);
    rest = m[1];
  }
  const displayName = rest.replace(/\s+/g, " ").trim();
  if (!displayName) return null;
  const tags = suffixes.filter((s) => s !== "");
  return {
    displayName,
    suffix: tags.length > 0 ? tags.join("・") : null,
    unknownSuffixes: tags.filter((s) => !KNOWN_SUFFIXES.has(s)),
  };
}

function firstRowWith(g: ReturnType<typeof gridOf>, from: number, to: number, pred: (text: string) => boolean): number | null {
  for (let r = from; r < to; r++) if (g.textCells(r).some((x) => pred(clean(x.cell.formattedValue)))) return r;
  return null;
}

export function parseOrgChart(sheet: GridSheet): ParsedOrgChart {
  const g = gridOf(sheet);
  const warnings: string[] = [];
  const all = g.allCells().filter((x) => clean(x.cell.formattedValue) !== "");
  const byPos = (a: { row: number; col: number }, b: { row: number; col: number }) => a.row - b.row || a.col - b.col;

  // 1. いちばん上
  const topCell = all.filter((x) => norm(clean(x.cell.formattedValue)).toUpperCase().startsWith("GROUPTOP")).sort(byPos)[0];
  if (!topCell) throw new OrgChartParseError("「GROUP TOP」のセルが見つかりません");
  const [topLabel, ...topNames] = lines(clean(topCell.cell.formattedValue));
  const topPeople = topNames.map((n) => parsePersonName(n)).filter((p) => p !== null);

  // 4. サービスの見出し（先に探す。部門・クライアントはその上にある）
  const serviceRow = all.filter((x) => x.row > topCell.row && norm(clean(x.cell.formattedValue)) === "サービス").sort(byPos)[0]?.row;
  if (serviceRow === undefined) throw new OrgChartParseError("「サービス」の見出しが見つかりません");

  // 2. 部門
  const afterTop = g.rowEnd(topCell.row, topCell.col);
  const divisionRow = firstRowWith(g, afterTop, serviceRow, () => true);
  if (divisionRow === null) throw new OrgChartParseError("部門の見出しが読めません");
  const divisions: (OrgDivision & { range: Range })[] = g.textCells(divisionRow).map((x) => {
    const name = clean(x.cell.formattedValue).replace(/\s+/g, " ");
    const color = divisionColorKey(name);
    if (color === null) warnings.push(`部門「${name}」の色が決まっていません（職制ハブの色の一覧に無い部門です）`);
    const rgb = rgbOf(x.cell.effectiveFormat?.backgroundColor);
    return { name, color, sheetColor: rgb ? hex(rgb) : null, clients: [], units: [], range: g.colRange(divisionRow, x.col) };
  });
  if (divisions.length === 0) throw new OrgChartParseError("部門が 1 つも読めません");

  // 3. クライアント
  const clientHead = firstRowWith(g, divisionRow + 1, serviceRow, (t) => norm(t).startsWith("クライアント"));
  if (clientHead === null) {
    warnings.push("「クライアント」の見出しが見つかりません（クライアントは出しません）");
  } else {
    const clientRow = firstRowWith(g, g.rowEnd(clientHead, g.textCells(clientHead)[0].col), serviceRow, () => true);
    if (clientRow !== null) {
      for (const x of g.textCells(clientRow)) {
        const d = divisions.find((dv) => dv.range.start <= x.col && x.col < dv.range.end);
        if (d) d.clients.push(...lines(clean(x.cell.formattedValue)));
        else warnings.push(`部門の外にあるクライアントのセルを読み飛ばしました（${lines(clean(x.cell.formattedValue))[0] ?? ""}…）`);
      }
    }
  }

  // 4. サービスの中身（見出しの次の文字のある行）
  const serviceHeadEnd = Math.max(...g.textCells(serviceRow).map((x) => g.rowEnd(serviceRow, x.col)));
  const servicesRow = firstRowWith(g, serviceHeadEnd, g.maxRow + 1, (t) => norm(t) !== "サービス");
  if (servicesRow === null) throw new OrgChartParseError("サービスの行が読めません");
  const serviceCells = g.textCells(servicesRow).map((x) => ({ range: g.colRange(servicesRow, x.col), items: lines(clean(x.cell.formattedValue)) }));

  // 5. 職制
  const unitRow = firstRowWith(g, g.rowEnd(servicesRow, g.textCells(servicesRow)[0].col), g.maxRow + 1, () => true);
  if (unitRow === null) throw new OrgChartParseError("職制の見出しが読めません");
  const units = g.textCells(unitRow).map((x) => {
    const range = g.colRange(unitRow, x.col);
    const unit: OrgUnit & { range: Range } = {
      label: clean(x.cell.formattedValue).replace(/\s+/g, " "),
      services: serviceCells.filter((s) => s.range.start < range.end && range.start < s.range.end).flatMap((s) => s.items),
      people: [],
      range,
    };
    return unit;
  });
  if (units.length === 0) throw new OrgChartParseError("職制が 1 つも読めません");

  for (const u of units) {
    let d = divisions.find((dv) => dv.range.start <= u.range.start && u.range.start < dv.range.end);
    if (!d) {
      d = [...divisions].reverse().find((dv) => dv.range.start <= u.range.start) ?? divisions[0];
      warnings.push(`職制「${u.label}」がどの部門の列にも入っていないので「${d.name}」に入れました`);
    }
    d.units.push(u);
  }
  // 職制の見出しが無い部門（部門の下にすぐ人が並ぶ書き方）は、部門の名前の職制を 1 つ置く
  for (const d of divisions) {
    if (d.units.length > 0) continue;
    const u: OrgUnit & { range: Range } = {
      label: d.name,
      services: serviceCells.filter((s) => s.range.start < d.range.end && d.range.start < s.range.end).flatMap((s) => s.items),
      people: [],
      range: d.range,
    };
    d.units.push(u);
    units.push(u);
  }

  // 6. 人（職制の見出しの下から最後の行まで。空いた行は飛ばす）
  const unitHeadEnd = Math.max(...g.textCells(unitRow).map((x) => g.rowEnd(unitRow, x.col)));
  for (let r = unitHeadEnd; r <= g.maxRow; r++) {
    for (const x of g.textCells(r)) {
      const u = units.find((un) => un.range.start <= x.col && x.col < un.range.end);
      const raw = clean(x.cell.formattedValue);
      if (!u) {
        warnings.push(`職制の列の外にある名前を読み飛ばしました（${raw}）`);
        continue;
      }
      if (x.col !== g.colRange(r, x.col).start) continue; // 結合の中のセル（ふつうは無い）
      const p = parsePersonName(raw);
      if (!p) {
        warnings.push(`名前の無いセルを読み飛ばしました（${u.label}：${raw}）`);
        continue;
      }
      for (const s of p.unknownSuffixes) warnings.push(`知らない添え字「(${s})」をそのまま出しています（${u.label}：${p.displayName}）`);
      const note = clean(x.cell.note) || null;
      const rgb = rgbOf(x.cell.effectiveFormat?.backgroundColor);
      const starred = note?.startsWith("★") ?? false;
      const painted = rgb !== null && near(rgb, LEADER_FILL);
      if (painted !== starred) {
        warnings.push(
          starred
            ? `メモに★があるがリーダーの塗りが無い人をリーダーにしました（${u.label}：${p.displayName}）`
            : `リーダーの塗りがあるがメモに★が無い人をリーダーにしました（${u.label}：${p.displayName}）`,
        );
      }
      u.people.push({ displayName: p.displayName, suffix: p.suffix, isLeader: starred || painted, note });
    }
  }

  const strip = <T extends { range: Range }>(x: T): Omit<T, "range"> => {
    const rest: Partial<T> = { ...x };
    delete rest.range;
    return rest as Omit<T, "range">;
  };
  return {
    top: { label: topLabel ?? "GROUP TOP", people: topPeople.map((p) => ({ displayName: p.displayName, suffix: p.suffix, isLeader: false, note: null })) },
    divisions: divisions.map((d) => ({ ...strip(d), units: d.units.map((u) => strip(u as OrgUnit & { range: Range })) })),
    warnings,
  };
}
