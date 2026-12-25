/**
 * グレードの札。地の色は段（I / N / S / T / Y / L / E）の色（globals.css の --color-grade-*）。
 * 段は lib/talent/grades の gradeTier で引く。知らないグレードは色を付けずにそのまま出す。
 */
import { gradeTier } from "@/lib/talent/grades";

export function GradeChip({ grade, label, className = "" }: { grade: string; label?: string; className?: string }) {
  const tier = gradeTier(grade);
  return <span className={`grade-chip grade-chip-${tier ?? "unknown"} ${className}`}>{label ?? grade}</span>;
}
