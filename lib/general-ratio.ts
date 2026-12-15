/**
 * 一般比率（業態 × 職制）を画面に出すか。
 *
 * 予算は今の人件費から出しており、「一般」をどこに置くかがまだ定義できていないため、一般比率の話は画面から外している。
 * 計算（lib/pl の basis.ratio）とデータ（business_type_ratios）はそのまま残す。true にすれば、管理 → 業態比率 タブ・
 * PL の「一般比率から」と差・全職制の一覧の差の列・CSV の行・期の「一般比率から」が戻る。
 * 期の予算の出し方が「一般比率から」のときは、予算そのものが一般比率なので、この値にかかわらず出す。
 */
export const SHOW_GENERAL_RATIO = false;

export function showGeneralRatio(basisKind: "ratio" | "labor"): boolean {
  return SHOW_GENERAL_RATIO || basisKind === "ratio";
}
