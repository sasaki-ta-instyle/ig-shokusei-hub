# 入退社（/onoff）— 設計

職制ハブの中で、入社・退職の手続き、アカウント台帳、貸与物台帳を持つ。元は別アプリ ig-onoff（crhr.instyle.group/ig-onoff）で、その機能をすべてここに取り込み、ig-onoff は並走のあと止める。

## なぜ職制ハブの中に置くか

- 人の情報（入社日・職制・上長・報酬）と、その人に渡したアカウント・貸与物を 1 か所で見られる。入退社のたびに 2 つのアプリを直さなくてよい
- ログイン（Google・instyle.group）・権限（lib/authz.ts）・DB（ConoHa Postgres）・バックアップを職制ハブのものに揃える。別アプリの入口を開けたままにしない

## 誰が使えるか

| 操作 | 管理者（role=admin） | 「労務・総務」の印のあるメンバー（members.is_backoffice） | それ以外 |
|---|---|---|---|
| 入退社の画面を見る・手順にチェック・案件／社員／アカウント／貸与物の追加と変更・CSV | ○ | ○ | ✕（メニューに出さない・403） |
| 手順から職制ハブのメンバーを作る・アーカイブする（基本の人だけ） | ○ | ○ | ✕ |
| 手順のひな形・担当区分と担当者・現場フォームのリンクの管理 | ○ | ✕ | ✕ |

- 判定は authz の `onoff.use`・`onoff.registerMember`（`onoff.use` と同じ人）・`onoff.admin`。印は 管理 → メンバー の「労務・総務」で付ける（`can_create_project` と同じ形）
- 入退社は労務・総務の仕事の中心に置く。印は入退社だけでなく、アカウント・貸与物を扱う人の印（名前を `is_backoffice` にしているのはそのため）
- オーナーの見え方（isOwner）では使えない（見るだけの人なので）

## 社員台帳とメンバー

- 入退社で扱う「社員」（`hr_people`）は、職制ハブのメンバー（`members`）とは別の台帳。アルバイト・派遣・業務委託・退職した人も入る。ログインはしない
- `hr_people.member_id` で職制ハブのメンバーとひも付く（任意・一意）。ひも付いた人は、職制ハブの人のページに「入退社」の欄（アカウント・貸与物・入退社の案件。`onoff.use` の人にだけ）が出る
- 社員の追加・編集の「職制ハブのメンバー」で、前から職制ハブにいる人を手でひも付ける・外す（`app/onoff/people/hub-link.ts`。選べるのはアーカイブしていない・まだひも付いていないメンバーと今のメンバー。変更履歴に残す）
- メンバーを作っても社員台帳は自動では増えない。入社の案件を作ると社員台帳に入る（ig-onoff と同じ）。案件の会社アドレスが既存のメンバーのメールと一致すれば、その場でひも付ける
- 入社の手順「職制ハブに登録する」（ひな形の `input_key = hubMember`）で、労務・総務が基本のメンバー（役割メンバー・管理者でない・パスワードなし）を作り、社員台帳にひも付ける。メールは会社のドメインだけ、@ より前の決まりは 管理 → メンバー と同じ（`lib/members/identity.ts`）。役割・管理者・オーナー・タレントの値は管理者が 管理 → メンバー で入れる
- 登録するとき、職制ハブの雇用区分（社員 / 社員以外）も 1 行入れる。案件の雇用区分がアルバイト・派遣・業務委託なら社員以外、それ以外は社員。適用日は案件の入社日（無ければ今日）。選択肢に無い古い値の案件は、雇用区分を選び直すまで登録できない。社員以外の人は職制 PL で人件費に入らず、費用は社外支出の種類「派遣・業務委託・アルバイト・社長」で持つ
- 雇用区分は、ひも付いた社員のページ（右の「職制ハブの雇用区分」）と 管理 → メンバー で、適用日ごとに記録・間違えた行を消せる（入退社を使える人と管理者）
- 退職の手順「職制ハブのメンバーをアーカイブする」（`input_key = hubArchive`）で、ひも付いたメンバーをアーカイブする（ログインできなくなり、一覧から外れる）。管理者・オーナー・部下のいる人は止める（管理 → メンバーで先に直す）
- どちらの手順も、チェックだけでは完了にしない（登録・アーカイブが済んでから）
- 社員一覧・人ごとの表には、職制ハブのひも付け・アカウント数・貸与物の数・進行中の手続き（完了 / 手順数・次の期日）を並べ、一人を一目で見られるようにする

## 表（Drizzle、`hr_` 始まり）

ig-onoff の Prisma モデルを 1 対 1 で移す。名前の対応：

| ig-onoff | 職制ハブ | メモ |
|---|---|---|
| Team | `hr_teams` | 担当区分（人事 / 労務 / 総務 / 情シス / 制作） |
| Member | （`members` を使う） | 担当者は職制ハブのメンバー。Slack の DM 先は `members.slack_user_id`（空なら送るときにメールで引いて覚える） |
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
| `/onoff/admin/templates` `/onoff/admin/teams` | 手順ひな形、担当区分と担当者・現場フォームの共通リンク（作る・止める） | `/admin/...` |
| `/onoff-form/[token]` | 現場の入社情報フォーム（ログイン不要、middleware の例外。使っている共通リンクか、依頼中・未処理の依頼リンクだけ受け付ける） | `/form/[token]` |
| `/api/onoff/...` | CSV の出力、cron（週次 Slack・バックアップ用 JSON） | `/api/...` |

左メニューに「入退社」を 1 つ（`onoff.use` の人だけ）。中の切り替えはタブ。見た目は職制ハブの部品（components/ui）に揃える。

使い方のマニュアルは `manual/_src/onoff.body.html`（公開は `onoff.html`）。左メニューの「使い方」に、`onoff.use` の人だけ役割のマニュアルと並べて出す（`lib/manual-links.ts`）。管理者だけの操作は、その中の「管理者だけの操作」と管理者向けマニュアルの「入退社」に書く。

## 定期実行・外部

- 週次 Slack DM：`/api/onoff/cron/weekly-notify`（ヘッダ `X-Cron-Secret` = `ONOFF_CRON_SECRET`、`SLACK_BOT_TOKEN`）。サーバの deploy ユーザーの crontab を職制ハブに向け直す
- バックアップ：`/api/onoff/cron/backup-data`（ヘッダ `X-Backup-Token` = `ONOFF_BACKUP_TOKEN`）。バックアップ用スプシの Apps Script の取得先を職制ハブに向け直す。職制ハブの DB は毎晩のサーバ・外部バックアップにも入る
- env が無いときは、その機能だけ止まる（503 を返す）。アプリ全体は止めない。ヘッダが無い・違うときは 401（比べるのは時間差の出ない比較）
- 開発用の初期データ：`pnpm onoff:seed`（担当区分 5 つと手順ひな形。`hr_teams` が空のときだけ。職制ハブの手順 2 つは無ければ足す。本番では止まる）

## データの移し方

- 本番の ig-onoff の DB → 本番の職制ハブの DB を、サーバの中だけで移す（`scripts/import-onoff.mjs`、手元にデータを持ってこない）
- 担当者は メールアドレス（小文字）で職制ハブのメンバーに合わせる。合わない人は担当なしにして、名前を報告に出す。社員台帳は メールで `member_id` を付ける
- 備考・その他の項目（attrs）は中身を見ずにそのまま移す
- 職制ハブのメンバーにひも付く社員のうち、雇用区分（Person.employment）が社員以外（アルバイト・派遣・業務委託）の人には、職制ハブの雇用区分の行（`employment_changes`）を入れる。適用日は入社日（無ければ取り込み日・日本時間）、メモは「ig-onoff から移行（雇用区分）」、記録者はアーカイブしていない管理者のうち id の一番小さい人。社員は行を入れない（行なし＝社員）。そのメンバーに雇用区分の行がもうあれば入れない。対応表は `lib/onoff/options.ts` と同じ（`scripts/import-onoff-lib.mjs` の写しをテストで比べる）。決められない古い値は入れずに名前だけ報告し、取り込みは止めない。確かめるだけの実行で、入れる人の名前・区分・日付を出し、`--apply` では書いたあとに読み直して突き合わせる
- id はそのまま移し、シーケンスを合わせる。移す前に `hr_*` が空であることを確かめ、空でなければ止まる
- 移したあと、ig-onoff は読むだけにして並走し、問題がなければ止める（`~/Workspace/docs/conoha-app-archive.md` の手順）
