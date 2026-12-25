import { describe, expect, it } from "vitest";
import { owningShokuseiId, rowShokuseiId } from "@/lib/log/work-shokusei";

const EC = 11;
const PR = 2;
const HRGA = 4;

describe("ログの行の職制（仕事・タスクの持ち主の職制）", () => {
  it("依頼のタスクは受け手の職制、そうでなければプロジェクトの職制", () => {
    expect(owningShokuseiId(EC, PR)).toBe(PR); // EC のプロジェクトで PR に頼んだタスク
    expect(owningShokuseiId(EC, null)).toBe(EC);
  });

  it("兼務の人は、持ち主の職制にもいればその職制の行になる（選んだ職制より優先）", () => {
    const mine = new Set([EC, PR]); // 主な職制 EC、兼務 PR
    expect(rowShokuseiId(EC, PR, mine)).toBe(PR);
    expect(rowShokuseiId(PR, EC, mine)).toBe(EC);
  });

  it("does not move the row to a shokusei the writer is not in, nor when no project is attached", () => {
    expect(rowShokuseiId(EC, HRGA, new Set([EC, PR]))).toBe(EC);
    expect(rowShokuseiId(HRGA, null, new Set([EC, HRGA]))).toBe(HRGA);
  });
});
