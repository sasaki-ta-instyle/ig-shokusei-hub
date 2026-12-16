"use client";
/**
 * 人のページの畳んだ節（./Reveal.tsx の <details data-reveal>）を一度に開く・閉じるボタン。
 * 1 つでも閉じていれば「すべて表示」、全部開いていれば「すべて隠す」。1 つずつ開け閉めしても表示が追いつくよう toggle を見る。
 */
import { useEffect, useState } from "react";
import { Eye, EyeSlash } from "@phosphor-icons/react";

const SELECTOR = "details[data-reveal]";

export function RevealAll() {
  const [allOpen, setAllOpen] = useState(false);
  const [count, setCount] = useState(0);

  useEffect(() => {
    const sync = () => {
      const list = [...document.querySelectorAll<HTMLDetailsElement>(SELECTOR)];
      setCount(list.length);
      setAllOpen(list.length > 0 && list.every((d) => d.open));
    };
    sync();
    // toggle は泡立たないので capture で拾う
    document.addEventListener("toggle", sync, true);
    return () => document.removeEventListener("toggle", sync, true);
  }, []);

  if (count === 0) return null;
  return (
    <button
      type="button"
      className="btn btn-secondary btn-sm"
      onClick={() => {
        const next = !allOpen;
        for (const d of document.querySelectorAll<HTMLDetailsElement>(SELECTOR)) d.open = next;
        setAllOpen(next); // toggle イベントは後から来るので、ラベルは先に切り替える
      }}
    >
      {allOpen ? <EyeSlash size={16} aria-hidden /> : <Eye size={16} aria-hidden />}
      {allOpen ? "すべて隠す" : "すべて表示"}
    </button>
  );
}
