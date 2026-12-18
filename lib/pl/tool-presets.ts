/**
 * ツールを足すときに選べる、よく使うツールと月額（1 アカウントあたり・税抜の目安）。
 * 個人のツール（人のページ → 個人インフラ）と職制インフラ（職制 PL）の両方の入力欄で使う。
 * 選ぶと名前と月額が入るだけで、保存されるのは入力欄の値。一覧に無いものは今まで通り自由に入れる。
 * 全員共通の Google Workspace・Slack・Claude は「1 人あたりの費用」（管理画面）なのでここには入れない。
 */
export type ToolPreset = { name: string; monthlyAmount: number };

export const TOOL_PRESETS: readonly ToolPreset[] = [
  { name: "Adobe Creative Cloud Pro", monthlyAmount: 11_990 },
  { name: "Adobe Creative Cloud Pro Plus", monthlyAmount: 13_200 },
  { name: "Adobe Acrobat Pro", monthlyAmount: 1_430 },
  { name: "Microsoft 365", monthlyAmount: 1_259 },
  { name: "ChatGPT Go", monthlyAmount: 1_400 },
  { name: "ChatGPT Plus", monthlyAmount: 3_000 },
  { name: "ChatGPT Pro", monthlyAmount: 16_800 },
  { name: "Notion", monthlyAmount: 3_150 },
];
