/**
 * 手順ひな形の初期データ。2026-11-12 時点のスプレッドシート
 * 「入社・退職フローリスト_20230829 のコピー」の現行シートから移した。
 *
 *  入社: 20241201～新規入社手続 / NEW総務入社手続き / 制作物 チェックシート
 *  退職: New退職手続き / NEW総務退職手続き
 *
 * 人事シートと総務シートで重複していた手順（セキュリティカード・Dialpad・Jinjer など）は 1 つにまとめた。
 * 「入社・退職フローリストに情報入力」はこのアプリへの登録に置き換わるので入れていない。
 * 全員「‐」になっていた手順（メビウスの Windows 系など）は active: false で残してある（管理画面で戻せる）。
 *
 * 期日の日数は元シートの記入値から逆算した（例: 12/1 入社 → 1.5か月前の期日が 10/12 なので −50 日）。
 *
 * 職制ハブへは ig-onoff の prisma/data/templates.ts をそのまま写した（型の import だけ差し替え）。入れるのは db/onoff-seed.ts。
 */
import type { HrAnchor as Anchor, HrCaseKind as CaseKind } from "./schema";
import { EMPLOYMENT_GROUPS } from "../lib/onoff/options";

export type TemplateSeed = {
  key: string;
  kind: CaseKind;
  team: string;
  timing: string;
  category?: string;
  title: string;
  doneCondition?: string;
  anchor: Anchor;
  offsetDays: number;
  businessDays?: boolean;
  employments?: string[];
  companies?: string[];
  inputKey?: string;
  note?: string;
  active?: boolean;
};

const DIRECT = EMPLOYMENT_GROUPS["直接雇用"];
const STAFF = EMPLOYMENT_GROUPS["社員"];
const EXTERNAL = EMPLOYMENT_GROUPS["派遣・業務委託"];
const MEBIUS = ["メビウス製薬"];

type Opt = Partial<Omit<TemplateSeed, "key" | "kind" | "team" | "timing" | "title" | "anchor" | "offsetDays">>;

/** 同じタイミング・担当区分の手順をまとめて書くためのヘルパー */
function group(
  kind: CaseKind,
  team: string,
  timing: string,
  anchor: Anchor,
  offsetDays: number,
  base: Opt,
  items: [key: string, title: string, opt?: Opt][]
): TemplateSeed[] {
  return items.map(([key, title, opt]) => ({ key, kind, team, timing, anchor, offsetDays, title, ...base, ...opt }));
}

const J = "JOIN" as const;
const L = "LEAVE" as const;

export const TEMPLATES: TemplateSeed[] = [
  // ───────── 入社 ─────────
  ...group(J, "hr", "入社日確定〜", "NONE", 0, { category: "入社確定と確定連絡" }, [
    ["j-agree", "入社日（または契約日・稼働初日）の本人合意をとる", { doneCondition: "本人・現場の合意" }],
    ["j-report", "内定承諾を hr チャンネルで報告する", { doneCondition: "報告完了" }],
    ["j-seat", "座席を確認する", { doneCondition: "報告完了" }],
    ["j-org", "組織図を確定する", { doneCondition: "報告完了" }],
    ["j-onb-guide", "オンボーディングスケジュールを案内する", { doneCondition: "案内完了", employments: DIRECT }],
    ["j-onb-cal", "オンボーディング（3日間）の日程を決めてカレンダー登録する", { doneCondition: "カレンダー登録", employments: DIRECT, note: "例: 初日 Welcome 挨拶・環境設定 / CULTURE 導入 / メンター紹介、2週目 現状聞き取り・制度・評価制度・名刺、月末 終わりに" }],
  ]),
  ...group(J, "hr", "1.5か月前", "JOIN_DATE", -50, {}, [
    ["j-notify", "hr_internal_process で各手続き担当へ入社を連絡する", { category: "各手続担当者へ連絡", doneCondition: "報告完了" }],
    ["j-info-req", "入社情報の記載を現場へ依頼する", { category: "各手続担当者へ連絡", doneCondition: "依頼完了" }],
    ["j-payroll", "給与連絡票シートと grade マスターに追加する", { category: "各手続担当者へ連絡", doneCondition: "追加完了", employments: DIRECT }],
    ["j-dc", "企業型確定拠出年金（DC）を登録する", { category: "各手続担当者へ連絡", employments: DIRECT }],
    ["j-welcome", "内定承諾のお礼と社員紹介シートの記入依頼を送り、お弁当と1週間前メールをカレンダー登録する", { category: "入社者へ案内", doneCondition: "案内完了", employments: DIRECT }],
    ["j-smarthr", "SmartHR の招待と電子署名を送る", { category: "入社者へ案内", doneCondition: "送付完了", employments: DIRECT }],
  ]),
  ...group(J, "ga", "1か月前", "JOIN_DATE", -31, { category: "アカウント発行・CRチームへ依頼" }, [
    ["j-dialpad", "Dialpad を発行する", { doneCondition: "番号の発行", inputKey: "dialpad", note: "発番までのリードタイムは10日前後。名刺に載るので早めに" }],
    ["j-creative-sheet", "名刺・マグネット・ポータル用の情報をCRチームへ連携する", { doneCondition: "連携完了", employments: DIRECT, note: "対象はロッカーの割り当てがある人、または名刺の制作対象（正社員かつ店舗勤務以外）。マグネットは5営業日前までに氏名＋カラー、名刺は約3週間かかる" }],
  ]),
  ...group(J, "hr", "2週間前", "JOIN_DATE", -14, {}, [
    ["j-contract", "雇用契約を締結する", { category: "雇用契約", doneCondition: "締結完了", employments: DIRECT }],
    ["j-resume", "社員情報を取得し、履歴書をドライブに格納する", { category: "雇用契約", doneCondition: "情報取得完了", employments: DIRECT }],
    ["j-ext-contract", "業務委託・派遣契約を締結する", { category: "派遣・業務委託契約", doneCondition: "締結完了", employments: EXTERNAL }],
    ["j-ext-resume", "業務委託者の履歴書を受け取る（必要な場合）", { category: "派遣・業務委託契約", doneCondition: "受領", employments: EXTERNAL }],
  ]),
  ...group(J, "hr", "1週間前", "JOIN_DATE", -7, {}, [
    ["j-intro-sheet", "社員紹介シートを入社者から受け取る", { category: "入社者へ案内", doneCondition: "受領", employments: DIRECT }],
    ["j-firstday", "入社当日の案内を送る（来訪者登録）", { category: "入社者へ案内", doneCondition: "案内完了", employments: DIRECT }],
    ["j-ext-firstday", "就業当日の案内を送る（来訪者登録）", { category: "派遣・業務委託", doneCondition: "案内完了", employments: EXTERNAL }],
  ]),
  ...group(J, "creative", "2日前", "JOIN_DATE", -2, { category: "ポータル掲載・社内周知" }, [
    ["j-portal", "ポータルに社員紹介を掲載する", { doneCondition: "掲載完了" }],
  ]),
  ...group(J, "hr", "2日前", "JOIN_DATE", -2, { category: "ポータル掲載・社内周知" }, [
    ["j-announce", "#aii_instyle で全体周知する", { doneCondition: "周知完了" }],
  ]),
  ...group(J, "hr", "1営業日前", "JOIN_DATE", -1, { businessDays: true }, [
    ["j-kinugawa", "きぬ川（お弁当）を注文する", { doneCondition: "注文完了", employments: DIRECT }],
  ]),
  ...group(J, "creative", "1営業日前", "JOIN_DATE", -1, { businessDays: true, employments: DIRECT }, [
    ["j-magnet", "マグネットシートとマグカップを用意する"],
    ["j-card", "名刺を作成する"],
  ]),

  // 総務・情シス（旧「NEW総務入社手続き」）
  ...group(J, "it", "3週間前", "JOIN_DATE", -21, { category: "事前準備" }, [
    ["j-gws", "会社アカウント（Google Workspace）を作成する", { inputKey: "email", note: "CHICKEN は作成後に篠田さんへ連絡" }],
    ["j-gws-company", "所属会社の Google アカウントを作成する", { note: "BOL は作成後に品治さんへ連絡" }],
    ["j-igmember", "ig_member@instyle.group へ追加する"],
    ["j-shopify", "Shopify ギフトコードを準備する", { companies: MEBIUS }],
  ]),
  ...group(J, "ga", "3週間前", "JOIN_DATE", -21, { category: "事前準備" }, [
    ["j-security", "セキュリティカードを準備する"],
    ["j-locker", "女子トイレのパーソナルボックスを登録する", { note: "対象者のみ" }],
    ["j-scanner", "スキャナを登録する", { companies: MEBIUS }],
  ]),
  ...group(J, "ga", "1週間前", "JOIN_DATE", -7, { category: "PC 準備" }, [
    ["j-notepc", "ノート PC を用意する", { inputKey: "pcAssetNo" }],
    ["j-trackpad", "トラックパッド / キーボードを用意する"],
    ["j-desktop", "デスクトップ PC を用意する", { companies: MEBIUS, active: false }],
    ["j-mouse", "マウスを用意する", { companies: MEBIUS, active: false }],
    ["j-keyboard", "キーボードを用意する", { companies: MEBIUS, active: false }],
    ["j-headset", "ヘッドセットを用意する（CS のみ）", { companies: MEBIUS, active: false }],
  ]),
  ...group(J, "it", "3営業日前", "JOIN_DATE", -3, { category: "PC セットアップ（Mac）", businessDays: true }, [
    ["j-mac-chrome", "Google Chrome を入れる"],
    ["j-mac-drive", "Google Drive を入れる"],
    ["j-mac-rectangle", "Rectangle を入れる（推奨）"],
    ["j-mac-slack", "Slack を入れる"],
    ["j-mac-1password", "1Password を入れる"],
    ["j-mac-ime", "Google 日本語入力を入れる"],
  ]),
  ...group(J, "it", "3営業日前", "JOIN_DATE", -3, { category: "PC セットアップ（Windows）", businessDays: true, companies: MEBIUS, active: false }, [
    ["j-win-update", "Windows を更新する"],
    ["j-win-clean", "不要データを削除する"],
    ["j-win-trustdelete", "Trustdelete を入れ、管理画面でユーザー登録する"],
    ["j-win-drive", "Google Drive を入れる"],
    ["j-win-fsecure", "F-Secure を入れる"],
    ["j-win-eye247", "eye247 を入れる"],
    ["j-win-office", "Office 365 を入れる"],
    ["j-win-printer", "プリンターを設定する"],
    ["j-win-remote", "リモート設定をする"],
    ["j-win-password", "PC パスワードを初期化する"],
    ["j-win-rumiz", "ルミーズを設定する"],
    ["j-win-biztel", "ビズテルを設定する"],
    ["j-win-mi4", "MI4 の接続設定をする"],
  ]),
  ...group(J, "it", "3営業日前", "JOIN_DATE", -3, { category: "システムアカウント作成", businessDays: true }, [
    ["j-slack-ig", "Slack（INSTYLE WS）に招待する"],
    ["j-slack-company", "Slack（所属 WS）に招待する"],
    ["j-sansan", "Sansan のアカウントを作成する"],
    ["j-1password", "1Password のアカウントを作成する"],
    ["j-kinugawa-acct", "きぬ川のアカウントを作成する", { note: "入社対応_vol11.pptx 参照" }],
    ["j-office", "Office 365 のアカウントを作成する"],
    ["j-notion", "Notion に招待する"],
    ["j-adobe", "Adobe のアカウントを作成する"],
    ["j-claude", "Claude に招待する"],
    ["j-minbako", "みんばこ（西村さん）に CSV 連携する", { active: false }],
    ["j-acct-update", "アカウント詳細（管理表）を更新する"],
    ["j-gmosign", "GMO サインのアカウントを作成する", { companies: MEBIUS }],
    ["j-onecompliance", "Onecompliance（e ラーニング）に登録する", { companies: MEBIUS }],
    ["j-bakuraku", "バクラクのアカウントを作成する", { companies: MEBIUS }],
    ["j-salesforce", "Salesforce のアカウントを作成する", { companies: MEBIUS, active: false }],
    ["j-biztel", "BIZTEL のアカウントを作成する", { companies: MEBIUS, active: false }],
    ["j-kintone", "Kintone のアカウントを作成する", { companies: MEBIUS, active: false }],
    ["j-mi4", "MI4 のアカウント・証明書を発行する", { companies: MEBIUS, active: false }],
  ]),
  ...group(J, "ga", "1週間前", "JOIN_DATE", -7, { category: "Jinjer" }, [
    ["j-jinjer", "Jinjer に従業員を登録する（この案件の「Jinjer 登録項目」を参照）", { employments: DIRECT, note: "SmartHR は総務アカウントで確認。SmartHR からの引用は入社1週間前ごろがよい（情報が揃っていないことがある）。ログイン通知の有効期限は72時間" }],
  ]),
  ...group(J, "ga", "1営業日前", "JOIN_DATE", -1, { category: "座席準備", businessDays: true }, [
    ["j-seat-pc", "座席に PC を設置する"],
    ["j-sample", "商品サンプルを用意する", { companies: MEBIUS }],
    ["j-pledge", "誓約書を用意する", { companies: MEBIUS, active: false }],
  ]),
  ...group(J, "ga", "入社後", "JOIN_DATE", 7, { category: "入社後対応" }, [
    ["j-slack-profile", "Slack の氏名・写真を確認する"],
    ["j-member-list", "総務の社員リストを更新する", { note: "PORTAL_メンバー整理も更新" }],
    ["j-app-profile", "アプリのプロフィール登録を依頼する"],
  ]),

  // ───────── 退職 ─────────
  ...group(L, "hr", "退職合意後", "NONE", 0, {}, [
    ["l-team5", "5人組を再編成する", { doneCondition: "再編成完了", employments: STAFF }],
    ["l-seat", "席次を削除する（経営チーム用のデータ）", { doneCondition: "削除完了" }],
    ["l-notify", "hr_internal_process で各手続き担当へ退職手続きの開始を連絡する", { doneCondition: "依頼完了" }],
  ]),
  ...group(L, "labor", "退職合意後", "NONE", 0, { employments: DIRECT }, [
    ["l-payroll", "給与連絡票シート（F列とメモ）に記入し、grade マスターから削除する"],
  ]),
  ...group(L, "labor", "最終出勤日の1週間前", "LAST_DAY", -7, { category: "退職手続", employments: DIRECT }, [
    ["l-smarthr", "SmartHR で退職手続きを依頼する", { doneCondition: "依頼完了" }],
    ["l-jinjer", "Jinjer の退職日を設定する", { doneCondition: "設定完了" }],
    ["l-docs", "退職時の合意書類（退職届・誓約書）を送る", { doneCondition: "送付完了" }],
    ["l-tax", "住民税の切替方法を確認する", { doneCondition: "確認完了" }],
    ["l-issue", "退職後に発行する書類の希望を確認する（離職票・健康保険資格喪失連絡票）", { doneCondition: "希望の有無" }],
    ["l-dc", "企業型 DC の喪失手続きをする"],
  ]),
  ...group(L, "ga", "最終出勤日の1週間前", "LAST_DAY", -7, { category: "事前準備" }, [
    ["l-checklist", "退職チェックリストを送る"],
  ]),
  ...group(L, "labor", "最終出勤日の前日", "LAST_DAY", -1, { category: "退職手続", businessDays: true, employments: DIRECT }, [
    ["l-smarthr-done", "SmartHR の手続き完了と QP への自動連携を確認する", { doneCondition: "完了を確認" }],
    ["l-docs-done", "合意書類の締結と QP への自動連携を確認する", { doneCondition: "合意を確認" }],
  ]),
  ...group(L, "ga", "最終出勤日", "LAST_DAY", 0, { category: "返却物" }, [
    ["l-tidy", "身の回りの整理の状況を確認する", { category: "最終出勤日" }],
    ["l-return-notepc", "ノート PC を回収する（管理スプシ更新）"],
    ["l-return-security", "セキュリティカードを回収する（管理スプシ更新）"],
    ["l-return-trackpad", "トラックパッド / キーボードを回収する（管理スプシ更新）"],
    ["l-return-items", "その他の貸与物の返却を確認する"],
    ["l-return-desktop", "デスクトップ PC を回収する（管理スプシ更新）", { companies: MEBIUS, active: false }],
  ]),
  ...group(L, "creative", "最終出勤日の翌営業日", "LAST_DAY", 1, { category: "ポータル", businessDays: true }, [
    ["l-portal", "アプリ（ポータル）から社員情報を削除する", { doneCondition: "削除完了" }],
  ]),
  ...group(L, "ga", "最終出勤日の翌営業日", "LAST_DAY", 1, { category: "片付け", businessDays: true }, [
    ["l-cabinet", "キャビネット・デスクを掃除する"],
    ["l-locker", "ロッカー内を掃除する"],
    ["l-personal-box", "女子パーソナルボックスを抹消する"],
    ["l-member-list", "総務の社員リストを更新する"],
    ["l-bonds-list", "ボンズの社員リストを更新する", { active: false }],
  ]),
  ...group(L, "it", "退職日の翌日", "LEAVE_DATE", 1, { category: "アカウント削除" }, [
    ["l-gws", "会社アカウント（Google Workspace / INSTYLE GROUP）を削除し、権限を委譲する"],
    ["l-gws-company", "所属会社の Google アカウント（ILLUMS / IA / FINEST）を処理する"],
    ["l-gws-password", "Google のパスワードを変更する"],
    ["l-gws-drive", "マイドライブのデータを確認する"],
    ["l-gws-calendar", "Google カレンダーを確認する"],
    ["l-gws-group", "Google グループから削除する"],
    ["l-bol", "BOL アドレス（Lolipop）を削除する", { companies: ["Bounty of Life"] }],
    ["l-slack-ig", "Slack（INSTYLE WS）を停止する"],
    ["l-times", "times チャンネルをアーカイブする"],
    ["l-slack-company", "Slack（所属 WS）を停止する"],
    ["l-dialpad", "Dialpad を削除する"],
    ["l-sansan", "Sansan を削除する"],
    ["l-1password", "1Password を削除する"],
    ["l-kinugawa", "きぬ川のアカウントを削除する"],
    ["l-office", "Office を削除する"],
    ["l-notion", "Notion から削除する"],
    ["l-adobe", "Adobe を削除する", { note: "Google リセット後に対応" }],
    ["l-schoo", "Schoo を削除する", { active: false, note: "2025/2 末で解約" }],
    ["l-acct-update", "アカウント詳細（管理表）を更新する"],
    ["l-shopify", "Shopify のアカウントを削除・停止する（一平さんが対応）", { companies: ["FINEST"] }],
    ["l-wordpress", "WordPress（FINEST）のアカウントを削除・停止する（一平さんが対応）", { companies: ["FINEST"] }],
    ["l-ia", "IA 独自のアカウントの削除・停止を IA 担当者へ依頼し、完了報告を受ける", { companies: ["INSTYLE APPAREL"] }],
    ["l-finest", "FINEST 独自のアカウントの削除・停止を FINEST 担当者へ依頼し、完了報告を受ける", { companies: ["FINEST"] }],
    ["l-illums", "ILLUMS 独自のアカウントの削除・停止を ILLUMS 担当者へ依頼し、完了報告を受ける", { companies: ["ILLUMS"] }],
    ["l-gmosign", "GMO サインを削除する", { companies: MEBIUS }],
    ["l-scanbox", "スキャナ BOX を削除する", { companies: MEBIUS }],
    ["l-mb-gws", "会社アカウント（メビウス）を移譲し、パスワード変更・2段階認証解除・マイドライブ確認をする", { companies: MEBIUS, active: false }],
    ["l-mb-gws-delete", "Google アカウント（メビウス）を削除する（スータブル）", { companies: MEBIUS, active: false }],
    ["l-salesforce", "Salesforce を削除する", { companies: MEBIUS, active: false }],
    ["l-biztel", "BIZTEL を削除する", { companies: MEBIUS, active: false }],
    ["l-kintone", "Kintone を削除する", { companies: MEBIUS, active: false }],
    ["l-win-apps", "Trustdelete / F-Secure / eye247 / ルミーズをアンインストールする", { companies: MEBIUS, active: false }],
  ]),
  ...group(L, "it", "退職日の1週間後", "LEAVE_DATE", 7, { category: "PC 初期化" }, [
    ["l-mac-reset", "Mac を初期化する"],
    ["l-win-reset", "Windows を更新し、不要アプリ・ユーザープロファイルを削除、AD から削除する", { companies: MEBIUS, active: false }],
  ]),
  ...group(L, "labor", "退職日の2週間後", "LEAVE_DATE", 14, { employments: DIRECT }, [
    ["l-final-pay", "最終給与で残業・手当・有給消化などに漏れがないか確認する", { category: "最終給与", doneCondition: "確認完了" }],
    ["l-pay-order", "給与に関する指示がないか確認する", { category: "最終給与", doneCondition: "給与支給手続完了" }],
    ["l-tax-continue", "特別徴収の継続を希望する場合、QP から異動届を受け取って押印し、本人へ PDF を送る", { category: "特別徴収継続の異動届", doneCondition: "送付完了", note: "希望者のみ" }],
  ]),
  ...group(L, "labor", "退職日の3週間後", "LEAVE_DATE", 21, { category: "退職後の発送物", employments: DIRECT }, [
    ["l-insurance-card", "健康保険証の返却を確認する", { category: "貸与物の返却", doneCondition: "返却完了" }],
    ["l-separation", "離職票（雇用保険被保険者離職票）を送る", { doneCondition: "送付完了", note: "希望者のみ" }],
    ["l-insurance-loss", "健康保険資格喪失連絡票を送り、QP の退職フォルダを作成・移動する", { doneCondition: "送付完了", note: "希望者のみ" }],
    ["l-certificate", "退職証明書などその他の書類を送る（最終出勤日までに対応しきれなかった場合）", { doneCondition: "送付完了" }],
  ]),
];

/**
 * 職制ハブを動かす手順（職制ハブで足したもの。ig-onoff には無い）。担当は労務（labor）。
 * 入社：入社日の 3 営業日前までに職制ハブのメンバーを作る（hubMember）。退職：退職日にアーカイブする（hubArchive）。
 */
export const HUB_TEMPLATES: TemplateSeed[] = [
  ...group(J, "labor", "3営業日前", "JOIN_DATE", -3, { category: "職制ハブ", businessDays: true }, [
    ["j-hub-member", "職制ハブに登録する", { doneCondition: "メンバー作成", inputKey: "hubMember", note: "メールの @ より前が人のページの URL になります。役割・管理者・タレントは管理画面で" }],
  ]),
  ...group(L, "labor", "退職日", "LEAVE_DATE", 0, { category: "職制ハブ" }, [
    ["l-hub-archive", "職制ハブのメンバーをアーカイブする", { doneCondition: "アーカイブ", inputKey: "hubArchive", note: "上長になっている人がいるとアーカイブできません。先に上長を付け替えてください" }],
  ]),
];
