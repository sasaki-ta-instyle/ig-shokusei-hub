/**
 * ログの行の職制（時間を付ける職制）を、行に付けた仕事・タスクから決める。
 *
 * 仕事・タスクには持ち主の職制がある：ほかの職制に頼んだタスク（依頼）なら受け手の職制、そうでなければプロジェクトの職制。
 * 兼務の人がその職制にもいるなら、行の職制はその持ち主の職制にする。兼務は横の依頼ではなく縦（上長ライン）が違うだけなので、
 * その仕事の時間はその職制の人件費に入り、その職制の職制長が承認する（lib/authz の log.approve）。
 * 持ち主の職制にいない（または仕事を付けていない）行は、本人が選んだ職制のまま。
 */

/** 仕事・タスクの持ち主の職制。依頼なら受け手、そうでなければプロジェクトの職制。 */
export function owningShokuseiId(projectShokuseiId: number, taskReceiverShokuseiId: number | null): number {
  return taskReceiverShokuseiId ?? projectShokuseiId;
}

/** 行の職制。owning が無い（仕事なし）か、自分の職制に owning が無ければ chosen のまま。 */
export function rowShokuseiId(chosen: number, owning: number | null, mine: ReadonlySet<number>): number {
  return owning !== null && mine.has(owning) ? owning : chosen;
}
