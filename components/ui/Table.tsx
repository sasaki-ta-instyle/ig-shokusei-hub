import type { HTMLAttributes, ReactNode, TdHTMLAttributes, ThHTMLAttributes } from "react";

/**
 * 表。行の区切りは背景の交互表示（border なし）。
 *   <Table head={<tr><Th>名前</Th><Th num>金額</Th></tr>}> <tr><Td>…</Td><Td num>…</Td></tr> </Table>
 * dense で行を詰める（マスタ編集など入力欄が並ぶ表）。
 */
export function Table({
  head,
  children,
  dense,
  className,
  ...rest
}: HTMLAttributes<HTMLTableElement> & { head?: ReactNode; dense?: boolean }) {
  return (
    <div className="table-wrap">
      <table className={["table", dense ? "table-dense" : "", className ?? ""].join(" ")} {...rest}>
        {head ? <thead>{head}</thead> : null}
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

/** num：数字の列（右寄せ・等幅数字）。 */
export function Th({ num, className, ...rest }: ThHTMLAttributes<HTMLTableCellElement> & { num?: boolean }) {
  return <th className={[num ? "num" : "", className ?? ""].join(" ")} {...rest} />;
}

export function Td({ num, className, ...rest }: TdHTMLAttributes<HTMLTableCellElement> & { num?: boolean }) {
  return <td className={[num ? "num" : "", className ?? ""].join(" ")} {...rest} />;
}
