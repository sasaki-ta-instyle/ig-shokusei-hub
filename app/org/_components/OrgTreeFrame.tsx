"use client";
/**
 * 組織図のツリーの枠。ツリーは横に長い（職制の列が 14 前後）ので、枠の中だけ横スクロールにする。
 * 右上の切り替え:
 *   - 「クライアント・サービスも出す」：部門の下のクライアント・職制の下のサービスを出す（既定は畳む。CSS の .is-extras で出し分け）
 *   - 「全体を表示」：ツリーを CSS の zoom で縮めて枠の横幅に収める（既定は等倍）。枠の幅が変われば測り直す
 * 等倍のときは、開いたとき・「全体を表示」を外したときに、いちばん上（ツリーの真ん中）が見える位置まで横にスクロールしておく。
 * 状態はこの画面の中だけ（保存しない）。ツリーの中身はサーバで組み立てて children で受け取る。
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";

export function OrgTreeFrame({ hasExtras, children }: { hasExtras: boolean; children: ReactNode }) {
  const boxRef = useRef<HTMLDivElement>(null);
  const treeRef = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState(false);
  const [extras, setExtras] = useState(false);
  const [scale, setScale] = useState(1);
  const scaleRef = useRef(1);
  /** 最後に測ったときの枠の幅。縦のスクロールバーの出入り（十数 px）では測り直さない（縮める → 短くなる → バーが消える → 広がる… の往復を防ぐ）。 */
  const boxWidthRef = useRef(0);

  /** 等倍のときのツリーの幅を測り、枠に収まる倍率（1 以下）を出す。 */
  const measure = useCallback(() => {
    const box = boxRef.current;
    const tree = treeRef.current;
    if (!box || !tree) return;
    const natural = tree.getBoundingClientRect().width / scaleRef.current;
    if (!(natural > 0)) return;
    const style = getComputedStyle(box);
    const room = box.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    boxWidthRef.current = box.clientWidth;
    const next = Math.min(1, Math.floor((room / natural) * 1000) / 1000);
    if (Math.abs(next - scaleRef.current) > 0.001) {
      scaleRef.current = next;
      setScale(next);
    }
  }, []);

  /** 等倍のときは、いちばん上（ツリーの真ん中）が見えるところまで横にスクロールしておく。 */
  const centerTop = useCallback(() => {
    const box = boxRef.current;
    if (box) box.scrollLeft = Math.max(0, (box.scrollWidth - box.clientWidth) / 2);
  }, []);

  useLayoutEffect(() => {
    if (fit) measure();
    else if (scaleRef.current !== 1) {
      scaleRef.current = 1;
      setScale(1);
    }
  }, [fit, extras, measure]);

  useLayoutEffect(() => {
    if (!fit) centerTop();
  }, [fit, scale, centerTop]);

  useEffect(() => {
    const box = boxRef.current;
    if (!fit || !box) return;
    const ro = new ResizeObserver(() => {
      if (Math.abs(box.clientWidth - boxWidthRef.current) >= 24) measure();
    });
    ro.observe(box);
    return () => ro.disconnect();
  }, [fit, measure]);

  return (
    <div className="org-frame">
      <div className="org-frame-tools" role="group" aria-label="組織図の表示">
        {hasExtras ? (
          <button type="button" className="tab" aria-pressed={extras} onClick={() => setExtras((v) => !v)}>
            クライアント・サービスも出す
          </button>
        ) : null}
        <button type="button" className="tab" aria-pressed={fit} onClick={() => setFit((v) => !v)}>
          全体を表示
        </button>
      </div>
      <div
        ref={boxRef}
        className={`org-tree-scroll ${extras ? "is-extras" : ""} ${fit ? "is-fit" : ""}`}
        tabIndex={0}
        role="region"
        aria-label="組織図（横にスクロールできます）"
      >
        <div ref={treeRef} className="org-tree" style={fit ? ({ "--org-fit": scale } as CSSProperties) : undefined}>
          {children}
        </div>
      </div>
    </div>
  );
}
