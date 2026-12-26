/**
 * 財布の小さな棒（使った｜約束済み｜使える残り）。数字は lib/pl の Wallet をそのまま使う。
 * 色は段差の 3 段（濃い = 使った、中 = 約束済み、薄い = 残り）。色だけに頼らず凡例と数字を必ず並べる。
 * 開いたときに棒が左から、使った → 約束済み → 残り の順に伸びる（globals.css の .motion-bar）。
 * 予算を超えたとき（残りがマイナス）は棒の全長を「使った＋約束済み」にして、超えた分を赤字として示す。
 */
import { formatManAuto } from "@/lib/format";
import type { Wallet } from "@/lib/pl";

const man = formatManAuto;

export function WalletBar({ wallet, compact }: { wallet: Wallet; compact?: boolean }) {
  const used = Math.max(0, wallet.used);
  const committed = Math.max(0, wallet.committed);
  const remaining = Math.max(0, wallet.remaining);
  const whole = Math.max(wallet.budget, used + committed, 1);
  const pct = (v: number) => `${(v / whole) * 100}%`;
  const segs = [
    { key: "used", label: "使った", value: used, cls: "bg-text" },
    { key: "committed", label: "約束済み", value: committed, cls: "bg-muted" },
    { key: "remaining", label: "使える残り", value: remaining, cls: "bg-surface-3" },
  ].filter((s) => s.value > 0);
  const over = wallet.remaining < 0;
  return (
    <div>
      <div
        className={`motion-bar flex w-full gap-[2px] overflow-hidden rounded-[var(--r-sm)] bg-surface ${compact ? "h-2" : "h-3"}`}
        role="img"
        aria-label={`予算 ${man(wallet.budget)}、使った ${man(wallet.used)}、約束済み ${man(wallet.committed)}、使える残り ${man(wallet.remaining)}`}
      >
        {segs.map((s, i) => (
          <div key={s.key} className={`${s.cls} h-full first:rounded-l-[var(--r-sm)] last:rounded-r-[var(--r-sm)]`} style={{ width: pct(s.value), animationDelay: `${i * 120}ms` }} title={`${s.label} ${man(s.value)}`} />
        ))}
      </div>
      {compact ? null : (
        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
          {[
            { label: "使った", value: wallet.used, cls: "bg-text" },
            { label: "約束済み", value: wallet.committed, cls: "bg-muted" },
            { label: "使える残り", value: wallet.remaining, cls: "bg-surface-3" },
          ].map((l) => (
            <span key={l.label} className="flex items-center gap-1">
              <span className={`inline-block h-2 w-2 rounded-[2px] ${l.cls}`} aria-hidden />
              {l.label} <span className="num">{man(l.value)}</span>
            </span>
          ))}
          {over ? <span className="text-error">予算を {man(-wallet.remaining)} 超えています</span> : null}
        </div>
      )}
    </div>
  );
}
