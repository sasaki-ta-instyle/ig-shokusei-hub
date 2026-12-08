/**
 * 自分の月別（ホームの「月ベース」）。純関数。職制 PL の雛形と同じく、月ごとに実績と前年を並べる。
 * ログは週の月曜（week_start）が入る月に数える。期がログを含めるかどうかも week_start で決まるので、それにそろえる。
 * 時間とコストの数え方は splitActuals と同じ（承認済みだけが実績、単価が引けないログは missingRate を立ててコストに入れない）。
 */
import { splitActuals, type ActualHoursCost, type LogForTotals, type RateLookup } from "./actuals";
import { monthOf, shiftMonth } from "./months";
import { sum } from "./cost";

export type PersonalMonthRow = {
  /** 'YYYY-MM'。 */
  month: string;
  /** 承認済みの時間とコスト。 */
  approved: ActualHoursCost;
  /** 未承認の時間。 */
  pendingHours: number;
  /** 前年同月（month の 12 か月前）の承認済み時間。ログが無ければ null。 */
  prevYearHours: number | null;
};

export type PersonalMonthly = {
  rows: PersonalMonthRow[];
  /** 半期計（rows の合計）。 */
  total: Omit<PersonalMonthRow, "month">;
};

function bucket(months: readonly string[], logs: readonly LogForTotals[], label: string): LogForTotals[][] {
  const index = new Map(months.map((m, i) => [m, i]));
  const out = months.map((): LogForTotals[] => []);
  for (const l of logs) {
    const i = index.get(monthOf(l.weekStart));
    // 呼び出し側が期の範囲で読んでいれば起きない。黙って捨てず止める（fail-closed）
    if (i === undefined) throw new Error(`personalMonthly: ${label} log outside months (${l.weekStart})`);
    out[i].push(l);
  }
  return out;
}

const approvedHours = (logs: readonly LogForTotals[]) => splitActuals(logs, () => 0).approved.hours;

/**
 * months：期の月（periodMonths）。logs：その期の自分のログ。prevYearLogs：各月の 12 か月前に入る自分のログ。
 * rateOf：今期の単価（前年はコストを出さないので使わない）。
 */
export function personalMonthly(
  months: readonly string[],
  logs: readonly LogForTotals[],
  prevYearLogs: readonly LogForTotals[],
  rateOf: RateLookup,
): PersonalMonthly {
  if (months.length === 0) throw new Error("personalMonthly: no months");
  const current = bucket(months, logs, "current");
  const prev = bucket(
    months.map((m) => shiftMonth(m, -12)),
    prevYearLogs,
    "prev-year",
  );

  const rows = months.map((month, i): PersonalMonthRow => {
    const split = splitActuals(current[i], rateOf);
    const prevApproved = prev[i].filter((l) => l.approved);
    return {
      month,
      approved: split.approved,
      pendingHours: split.pending.hours,
      prevYearHours: prevApproved.length > 0 ? approvedHours(prevApproved) : null,
    };
  });

  const all = splitActuals(logs, rateOf);
  const prevRows = rows.map((r) => r.prevYearHours).filter((v): v is number => v !== null);
  return {
    rows,
    total: {
      approved: {
        hours: all.approved.hours,
        cost: sum(rows.map((r) => r.approved.cost)),
        missingRate: rows.some((r) => r.approved.missingRate),
      },
      pendingHours: all.pending.hours,
      prevYearHours: prevRows.length > 0 ? sum(prevRows.map((h) => Math.round(h * 2))) / 2 : null,
    },
  };
}
