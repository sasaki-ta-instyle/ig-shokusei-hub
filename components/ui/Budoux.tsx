import { Fragment } from "react";
import { loadDefaultJapaneseParser } from "budoux";

const parser = loadDefaultJapaneseParser();

/**
 * 日本語の説明文を意味の切れ目でだけ改行させる（<wbr> ＋ .budoux の word-break: keep-all）。
 * 文字列だけを受け取る。表・数字・ボタンのラベル・本文エディタには使わない。
 */
export function Budoux({ children }: { children: string }) {
  const chunks = parser.parse(children);
  return (
    <span className="budoux">
      {chunks.map((c, i) => (
        <Fragment key={i}>
          {i > 0 ? <wbr /> : null}
          {c}
        </Fragment>
      ))}
    </span>
  );
}
