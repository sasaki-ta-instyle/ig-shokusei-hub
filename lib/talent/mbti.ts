/**
 * MBTI（タレント：詳細）。4 文字のタイプ（INTJ など）に、任意で -A / -T を付けた形だけを受け付ける。
 * 小文字・前後の空白は直して保存する（intj-a → INTJ-A）。
 */
const MBTI_SHAPE = /^[EI][SN][TF][JP](-[AT])?$/;

export const MBTI_EXAMPLE = "INTJ-A";

/** 入力を正規化して返す。空なら null（消す）。形が違えば error。 */
export function parseMbti(raw: string): { ok: true; value: string | null } | { ok: false; error: string } {
  const s = raw.trim().toUpperCase();
  if (s === "") return { ok: true, value: null };
  if (!MBTI_SHAPE.test(s)) return { ok: false, error: `MBTI は ${MBTI_EXAMPLE} や INTJ の形で入れてください` };
  return { ok: true, value: s };
}
