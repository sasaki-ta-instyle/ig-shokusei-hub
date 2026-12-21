# 入退社（/onoff）— 設計

職制ハブの中で、入社・退職の手続き、アカウント台帳、貸与物台帳を持つ。元は別アプリ ig-onoff（crhr.instyle.group/ig-onoff）で、その機能をすべてここに取り込み、ig-onoff は並走のあと止める。

## なぜ職制ハブの中に置くか

- 人の情報（入社日・職制・上長・報酬）と、その人に渡したアカウント・貸与物を 1 か所で見られる。入退社のたびに 2 つのアプリを直さなくてよい
- ログイン（Google・instyle.group）・権限（lib/authz.ts）・DB（ConoHa Postgres）・バックアップを職制ハブのものに揃える。別アプリの入口を開けたままにしない

## 誰が使えるか

| 操作 | 管理者（role=admin） | 「入退社を扱える」印のあるメンバー（members.can_manage_onoff） | それ以外 |
|---|---|---|---|
| 入退社の画面を見る・手順にチェック・案件／社員／アカウント／貸与物の追加と変更・CSV | ○ | ○ | ✕（メニューに出さない・403） |
| 手順のひな形・担当区分と担当者・現場フォームのリンクの管理 | ○ | ✕ | ✕ |

- 判定は authz の `onoff.use` と `onoff.admin`。印は 管理 → メンバー で付ける（`can_create_project` と同じ形）
- オーナーの見え方（isOwner）では使えない（見るだけの人なので）

## 社員台帳とメンバー

- 入退社で扱う「社員」（`hr_people`）は、職制ハブのメンバー（`members`）とは別の台帳。アルバイト・派遣・業務委託・退職した人も入る。ログインはしない
- `hr_people.member_id` で職制ハブのメンバーとひも付く（任意・一意）。ひも付いた人は、職制ハブの人のページに「入退社」の欄（アカウント・貸与物・入退社の案件。`onoff.use` の人にだけ）が出る
- メンバーを作っても社員台帳は自動では増えない。入社の案件を作ると社員台帳に入る（ig-onoff と同じ）

## 表（Drizzle、`hr_` 始まり）

ig-onoff の Prisma モデルを 1 対 1 で移す。名前の対応：

| ig-onoff | 職制ハブ | メモ |
|---|---|---|
| Team | `hr_teams` | 担当区分（人事 / 労務 / 総務 / 情シス / 制作） |
| Member | （`members` を使う） | 担当者は職制ハブのメンバー。Slack の DM 先は `members.slack_user_id` |
| MemberTeam | `hr_team_members` | member_id → members.id |
| Person | `hr_people` | ＋ `member_id` |
| Service | `hr_services` | |
| Account | `hr_accounts` | |
| Case | `hr_cases` | |
| TaskTemplate | `hr_task_templates` | |
| CaseTask | `hr_case_tasks` | assignee_id / done_by_id → members.id |
| AccountSet | `hr_account_sets` | |
| AuditLog | `hr_audit_logs` | actor_id → members.id（名前も持つ） |
| IntakeLink | `hr_intake_links` | |
| IntakeSubmission | `hr_intake_submissions` | handled_by_id → members.id |
| Asset | `hr_assets` | |

Prisma の enum は Postgres の enum（`hr_*`）にする。値は ig-onoff と同じ文字列（ACTIVE など）。

## 画面

| パス | 中身 | ig-onoff |
|---|---|---|
| `/onoff` | 今週やること | `/` |
| `/onoff/cases` `/onoff/cases/new` `/onoff/cases/[id]` `/onoff/cases/cr-sheet` | 入社・退職者、名刺・マグネット | `/cases/...` |
| `/onoff/intake` `/onoff/intake/[id]` | 入社情報の受付 | `/intake/...` |
| `/onoff/people` ほか | 社員台帳・CSV | `/people/...` |
| `/onoff/services` ほか | アカウント（サービスごと・人ごと・契約・棚卸し・CSV） | `/services/...` |
| `/onoff/assets` ほか | 貸与物・CSV | `/assets/...` |
| `/onoff/admin/templates` `/onoff/admin/teams` | 手順ひな形、担当区分と担当者 | `/admin/...` |
| `/onoff-form/[token]` | 現場の入社情報フォーム（ログイン不要、middleware の例外） | `/form/[token]` |
| `/api/onoff/...` | CSV の出力、cron（週次 Slack・バックアップ用 JSON） | `/api/...` |

左メニューに「入退社」を 1 つ（`onoff.use` の人だけ）。中の切り替えはタブ。見た目は職制ハブの部品（components/ui）に揃える。

## 定期実行・外部

- 週次 Slack DM：`/api/onoff/cron/weekly-notify`（ヘッダ `X-Cron-Secret` = `ONOFF_CRON_SECRET`、`SLACK_BOT_TOKEN`）。サーバの deploy ユーザーの crontab を職制ハブに向け直す
- バックアップ：`/api/onoff/cron/backup-data`（ヘッダ `X-Backup-Token` = `ONOFF_BACKUP_TOKEN`）。バックアップ用スプシの Apps Script の取得先を職制ハブに向け直す。職制ハブの DB は毎晩のサーバ・外部バックアップにも入る
- env が無いときは、その機能だけ止まる（503 を返す）。アプリ全体は止めない

## データの移し方

- 本番の ig-onoff の DB → 本番の職制ハブの DB を、サーバの中だけで移す（`scripts/import-onoff.mjs`、手元にデータを持ってこない）
- 担当者は メールアドレス（小文字）で職制ハブのメンバーに合わせる。合わない人は担当なしにして、名前を報告に出す。社員台帳は メールで `member_id` を付ける
- id はそのまま移し、シーケンスを合わせる。移す前に `hr_*` が空であることを確かめ、空でなければ止まる
- 移したあと、ig-onoff は読むだけにして並走し、問題がなければ止める（`~/Workspace/docs/conoha-app-archive.md` の手順）
