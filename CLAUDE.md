# ig-shokusei-hub（職制ハブ）

## プロジェクト概要

**目的**: 職制 PL を動かす社内用「オリジナル Notion」。職制ごとのプロジェクト・タスク・工数ログ・経費を 1 か所に集め、職制の予算（財布）と PL をその場で出す
**対象ユーザー**: INSTYLE GROUP の職制メンバー（管理者 / 職制長 / 上長 / メンバー）
**制作物タイプ**: Web アプリ（Next.js + ConoHa Postgres）
**仕様の正本**: [`docs/spec.md`](./docs/spec.md)（画面・権限・計算式）。PL の考え方は職制 PL の design.md。**spec.md はこのリポジトリでは勝手に書き換えない**（矛盾を見つけたら報告する）

---

## デプロイ設定（Claude Code 用）

本番反映は「本番にあげて」の指示で起動する（ワークスペース CLAUDE.md の「ConoHa 本番デプロイ」節）。

| キー | 値 |
|---|---|
| CATEGORY | `app` |
| APP_NAME | `ig-shokusei-hub` |
| PORT | `3017` |
| 公開URL | `https://app.instyle.group/ig-shokusei-hub/` |
| HEALTHCHECK_PATH | `/ig-shokusei-hub/api/health` |
| USE_DB | `true` |
| マイグレーション | デプロイ時にサーバ上で `node scripts/migrate.mjs` |
| PM2名 | `app-ig-shokusei-hub` |
| サーバ側パス | `/var/www/app/ig-shokusei-hub/` |
| アプリ固有 env | `/var/www/_shared/apps/app-ig-shokusei-hub.env` |

> ポート台帳（`~/Workspace/docs/conoha-port-registry.md`）登録済み。本番 DB のマスタは Mac から SSH トンネル（`ssh -N -L 15432:127.0.0.1:5432 conoha-deploy`）経由で `pnpm seed` を流す。`pnpm fixtures`（design.md §11/§16 の PR 例）は試験公開の見本として本番 DB にも入れてある（Aさん〜Fさん・プロジェクト 3 件など）。実データを入れ始める前に、fixtures が作った行（`db/fixtures.ts` 冒頭のコメントにある範囲）を消す。マイグレーションはデプロイ時にサーバ上で `node scripts/migrate.mjs` が流す。

## 使い方マニュアル（`manual/`）— アプリと一緒に直す

公開先: `https://cpc.instyle.group/html/ig-shokusei-hub-manual/leader.html`（職制長・上長）/ `member.html`（メンバー）/ `admin.html`（管理者）/ `onoff.html`（入退社。「労務・総務」の印のある人と管理者）。 アプリの左メニューの「使い方」から、見え方に合わせた 1 枚（管理者として見ているときは管理者向け、職制長・上長は leader、メンバーは member。管理者がほかの役割で見ているときは管理者向けも。入退社を使える人（`onoff.use`）には入退社も。オーナーには出さない）を別タブで開く（`lib/manual-links.ts`）。

- **画面・操作・権限・計算を変えたら、同じ変更でマニュアルも直す**。「本番にあげて」でアプリを反映したら、続けて `bash manual/publish.sh` でマニュアルも上げる（組み立て → OGP チェック → cpc へ rsync → 200 確認）
- 文章は `manual/_src/leader.body.html` / `member.body.html` / `admin.body.html` / `onoff.body.html`。入退社（`/onoff`）は onoff に書き、leader / member には載せない（印のない人には見えないため）。onoff の中で管理者だけの操作（手順ひな形・担当者・フォームのリンク）は「管理者だけ」の章にまとめ、admin にも短く書く。オーナー（`members.is_owner`）の見え方は管理者向けにだけ書き、leader / member には載せない。leader と member で共通の章（考え方）は `manual/_src/philosophy.html` に 1 つだけ置き、`<!--INCLUDE philosophy.html-->` で差し込む。見た目は `manual/_src/style.css`、組み立ては `manual/_src/build.py`
- 写真は `manual/img/`。撮るときはローカルの見本 DB（`ig_shokusei_hub_manual`、架空のメンバー・給与）で、報酬が写る部分は切り落とす。撮影の元画像は `manual/_raw/`（git に入れない・サーバに上げない）
- 権限の書き方は画面の見え方ではなく `lib/authz.ts` に合わせる。決まっていないこと（ボーナスの出し方など）は「検討中」と書く
- 生成物の `manual/leader.html` `manual/member.html` `manual/admin.html` `manual/onoff.html` は git に入れない（publish.sh が毎回作る）

## 環境変数

| キー | 用途 | 必須 |
|---|---|---|
| `DATABASE_URL` | Postgres 接続。ローカルは `postgres://localhost:5432/ig_shokusei_hub`、本番は ConoHa Postgres（bootstrap が書く） | ✓ |
| `AUTH_MODE` | `password` / `google` / `open`。**無い・不正な値だと起動時に止まる**（勝手に open にしない）。本番は `google`（戻すときは `open` に書き換えて PM2 を reload） | ✓ |
| `GOOGLE_CLIENT_ID` `GOOGLE_CLIENT_SECRET` | Google の OAuth クライアント。職制ハブ専用（Google Cloud プロジェクト `ig-shokusei-hub`、組織 instyle.group、同意画面は「内部」）。ポータルのクライアントとは分けている（スコープの追加がポータルに波及しないように） | google 時 |
| `GOOGLE_ALLOWED_DOMAIN` | ログインを許す Workspace のドメイン。`instyle.group` | google 時 |
| `APP_ORIGIN` | 公開 URL のオリジン（`https://app.instyle.group`）。Google のリダイレクト URI と iCal の URL に使う | google 時 |
| `TOKEN_ENC_KEY` | Google の refresh token を暗号化する鍵（32 バイトを base64）。変えると接続済みの人はつなぎ直しになる | google 時 |
| `R360_AUDIENCE` | 360度評価を出す範囲。`admin` = 管理者（`is_admin`）・オーナー（`is_owner`）と `R360_TESTERS` の人だけ（運用テスト中）/ `all` = 全員。**無い・知らない値は `admin`**（勝手に全員へ開かない）。判定は `lib/r360/audience.ts` | 任意 |
| `R360_TESTERS` | `R360_AUDIENCE=admin` の間に 360 を出すメンバーの id（`members.id`）のカンマ区切り（例 `23,25,27,38`）。数字でないものは読まない | 任意 |
| `GOAL_AUDIENCE` | 目標シートを出す範囲。`admin` = 管理者（`is_admin`）・オーナー（`is_owner`）だけ（運用テスト中）/ `all` = 全員。**無い・知らない値は `admin`**。判定は `lib/goals/audience.ts` | 任意 |
| `CRON_SECRET` | 毎朝の定期実行（Slack 通知 `/api/cron/notify`・spec §10、会社DB の読み込み `/api/cron/sheet-sync`・spec §11）のヘッダ `X-Cron-Secret` と比べる値。無いとその API だけ 503 | 任意 |
| `GOOGLE_SHEETS_SA_EMAIL` `GOOGLE_SHEETS_SA_PRIVATE_KEY` | 会社DB（spec §11）がタスク表のスプレッドシートを読むサービスアカウントのメールと秘密鍵（PEM。改行は `\n` でもよい）。スコープは spreadsheets.readonly だけ。スプレッドシートにはこのメールを「閲覧者」で共有する。無いと `/api/cron/sheet-sync` だけ 503 | 任意 |
| `SLACK_BOT_TOKEN` | 毎朝の通知を DM で送る Slack Bot のトークン（`chat:write`・`users:read.email`）。無いと送信だけ 503（`?dryRun=1` は動く） | 任意 |
| `SEED_INITIAL_PASSWORD` | `pnpm seed` が作るメンバーの初期パスワード（8 文字以上）。無いと seed が止まる | seed 時のみ |

### AUTH_MODE

| | `password` | `open`（試験公開） |
|---|---|---|
| ログイン | メンバー + パスワード。DB セッション、cookie `igsh_session`（30 日 / httpOnly / sameSite=lax / 本番 secure） | 不要 |
| middleware | 全ページ・全 API を保護（GET 含む）。例外は `/login` `/api/auth/login` `/api/health` と静的ファイル。未ログインはページ → `/login`、API → 401 | 素通し |
| 誰として動くか | セッションのメンバー | サイドバー下の「表示する人」で選んだメンバー（cookie `igsh_viewas`）。cookie が無い・不正なら管理者（佐々木） |
| `/login` | ログインフォーム（google モードは「Google でログイン」） | 「表示する人」を選ぶ画面 |
| 権限（authz） | 同じ | 同じ（表示する人の役割で判定） |

起動時チェックは `instrumentation.ts` → `instrumentation-node.ts`（`lib/auth-mode.ts` の `parseAuthMode`。google モードは必須 env も確かめる）。

### AUTH_MODE=google（Google アカウントでログイン）

- `/api/auth/google/start` → Google → `/api/auth/google/callback`。PKCE・state・nonce を一時 cookie `igsh_oauth`（10 分）に置く。Google との通信は `lib/google.ts`、ID トークンの確認は `lib/google-claims.ts`（純関数・テストあり）
- 通すのは **`hd` とメールのドメインがどちらも `GOOGLE_ALLOWED_DOMAIN` の、確認済みメール**だけ。さらに **メンバーのメール（管理 → メンバー）と一致する人**だけ（メンバーは自動で作らない）。セッションは password と同じ `igsh_session`
- OAuth クライアントに登録済みのリダイレクト URI は本番の `https://app.instyle.group/ig-shokusei-hub/api/auth/google/callback` だけ。ローカルで google モードを試すなら `http://localhost:3017/ig-shokusei-hub/api/auth/google/callback` を追加する。Google Calendar API は同じプロジェクトで有効化済み、同意画面のスコープは openid / email / profile / calendar.readonly
- 切り替え前に、全メンバーのメールを 管理 → メンバー で入れておく（入っていない人はログインできない）

### カレンダー連携（`app/calendar/CalendarSync.tsx`）

- **職制ハブ → Google**：メンバーごとの iCal フィード `/api/calendar/feed/<token>.ics`（`members.calendar_feed_token`）。ログイン不要（middleware の例外）で、トークンの持ち主の権限で見られる予定だけを出す。どのモードでも使える
- **Google → 職制ハブ**：google モードで「Google カレンダーをつなぐ」と、自分のメインカレンダーの予定（読み取りのみ・`calendar.readonly`）をカレンダー画面に重ねる。refresh token は `lib/secret-box.ts` で暗号化して `members.google_refresh_token` に置く

---

## ローカル開発

```bash
export PATH="/opt/homebrew/opt/postgresql@16/bin:$PATH"
createdb ig_shokusei_hub        # 初回のみ
pnpm install
pnpm migrate                     # db/migrations を適用
pnpm seed                        # 職制 13 / 会社 37 / ブランド 15 / 今の期の担当表 125 / メンバー 8 / 期 1（何回流しても同じ）
pnpm fixtures                    # 開発用の例（design.md §11/§16 の PR 例）。本番では止まる
pnpm dev                         # http://localhost:3017/ig-shokusei-hub/
```

検証コマンド: `pnpm typecheck` / `pnpm lint` / `pnpm test` / `pnpm build`。スキーマを変えたら `pnpm db:generate` → `pnpm migrate`。

> Dropbox 配下のため、`pnpm install` / `pnpm build` の後は `bash ../scripts/dropbox-exclude-caches.sh` で `node_modules` `.next` を同期対象から外す。

---

## コードの持ち場（段階 2・3 を並行で作るためのファイル分担）

**土台（段階 1・共有）— 変更は持ち場をまたぐので、変えるときは全員に知らせる**

| 場所 | 中身 |
|---|---|
| `db/schema.ts` `db/migrations/` | 全テーブル（spec §2）。列を足すときは migration を 1 本ずつ、他の段階と衝突しないよう相談 |
| `db/seed.ts` `db/fixtures.ts` | マスタ投入 / 開発用の例 |
| `lib/authz.ts` | 権限表（spec §3）。`RULES` / `can()` / `assertCan()` |
| `lib/session.ts` `lib/auth.ts` `lib/auth-mode.ts` `middleware.ts` | 誰として動くか / ログイン |
| `lib/pl/` | 金額・時間の計算（純関数）と `queries.ts`（DB → 計算） |
| `lib/format.ts` `lib/status.ts` `lib/validate.ts` `lib/dates.ts` `lib/week.ts` `lib/holidays*.ts` `lib/master-labels.ts` `lib/base-path.ts` | 表示・検証の共通部品 |
| `components/ui/` `components/shell/` `app/globals.css` `app/layout.tsx` | 共通 UI とレイアウト |
| `app/admin/` `app/login/` `app/api/auth/` `app/api/health/` | 管理画面・ログイン |
| `lib/table-sort.ts` `app/admin/_lib/sorting.ts` `components/ui/SortTh.tsx` `lib/user-sort.ts` | 表の並び替え。職制 DB の表・受けたオーダーは人ごとに覚え（`<表>@<メンバー id>`、他の人には影響しない）、同じ並びをボード・ガントにも使う。管理画面の表は見出しを押すと並べ替え、表ごとに `table_sorts` に覚える（全員で共有）。職制・会社・メンバーはその並びで `sort_order` を振り直すので、サイドバー・選択肢など表面の並びもそろう。期・業態比率・担当表は管理画面の表だけ |
| `lib/archive-delete.ts` `lib/archive-delete-rules.ts` `app/admin/delete-actions.ts` | アーカイブしたもの（職制・会社・ブランド・メンバー・指標・プロジェクト）の削除。権限は `archive.delete` / `project.delete`（職制長と管理者）。消せるかは DB の外部キーで判定し、使われていれば理由を出して止める |
| `lib/notify/` `app/api/cron/notify/` `lib/cron-auth.ts` `lib/slack.ts` | 毎朝の Slack DM（spec §10）。種類は `lib/notify/providers/` に 1 ファイル置き、`lib/notify/registry.ts` の `PROVIDERS` に 1 行足す |
| `members.is_owner`（`lib/authz.ts` の isOwner） | オーナー（西村さん）。評価面談のために全員の人のページを見る：報酬・指標・360度評価・上長メモ・台帳・プロジェクト。人のページの畳んだところは最初から開く（`Reveal` の defaultOpen）。サイドバーは PL とメンバーだけで、トップはメンバー一覧（`app/page.tsx`）。見るだけ（書く・承認・マスタ・360の運用には広げない）。印は 管理 → メンバー。管理者はサイドバー下の「見え方」でオーナーを選ぶと同じ見え方を確かめられる（`lib/view-mode.ts` の "owner"） |
| `lib/sheets/` `app/company/` `app/api/cron/sheet-sync/` `scripts/sheet-sync-local.ts` | 会社DB（spec §11）：会社のタスク表スプレッドシートを毎朝写す読み取り専用のページ。Google はアダプタ（`google-sheets.ts`）越しだけ、取り込みは `sync.ts`、行の読み取りは純関数の `task-sheet.ts`、名前・職制の照合は `names.ts`。画面の数え方・絞り込みは `view.ts`、並べ替えの値は `sort.ts`、ガントの行は `gantt.ts`、人のページの「会社のプロジェクト」は `member-projects.ts`（どれも純関数）。職制のプロジェクト・タスク・PL・通知には書かない |
| `components/shell/SidebarShokusei.tsx` `lib/actions/shokusei.ts` | サイドバーの職制 DB 一覧。管理者は追加・名前変更・アーカイブができる。単価・コード・並び順・アーカイブ解除は 管理 → 職制 |

**360度評価（三人組）** — 仕様は `docs/spec.md` §7

| 場所 | 中身 |
|---|---|
| `lib/r360/questions.ts` `lib/r360/questions.data.ts` | 設問 111 問・8 区分（自由記述は無い。全社向けの 360 で書く）。`questions.data.ts` は `pnpm questions`（`scripts/build-questions.mjs`）が `ig-360-questions/360度_設問111_v2.md` から作る生成物（手で直さない） |
| `lib/r360/score.ts` `lib/r360/plan.ts` | 点数（合計と区分ごとだけ。設問ごとの内訳は出さない）の集計（純関数）と割り当て（管理者が組んだ三人組から作る。回答中の組み替えの差分も）。テストは `tests/r360.test.ts` |
| `lib/r360/groups.ts` | 三人組（基本 3 人、2〜4 人。1 人 1 組）の読み書き。組を変えたら回答中の期の割り当てを同じトランザクションでそろえる（未提出は消し、提出済みは残す） |
| `lib/r360/data.ts` | DB の読み書き。期を開く（三人組から割り当て）・締める（`R360_AUDIENCE=all` のとき同じトランザクションで `review_360` に他者評価の平均を書く）・回答の保存（SQL の条件で評価者本人・未提出・回答中だけ。行を押さえて提出・締めと競らない）・結果（他者評価は締めた期だけ数える。回答中の期の結果は本人だけが開ける） |
| テーブル `r360_groups` `r360_group_members` `r360_cycles` `r360_cycle_people` `r360_assignments` `r360_answers` | 三人組 / 組の顔ぶれ / 期 / その期に割り当てのある人 / 割り当て（self・peer）/ 回答（0・1）。CSV の書き出し（`lib/export/tables.ts`）には入れない |
| `app/360/` | `/360`（自分の割り当て）・`/360/answer/[assignmentId]`・`/360/results/[cycleId]/[memberId]`。人のページのブロックは `app/[handle]/_components/R360Block.tsx` |
| `app/admin/tabs/R360Tab.tsx` `app/admin/r360-actions.ts` | 管理 → 360度評価（三人組・期を作る・開く・締める・再計算して反映・進み具合） |

権限は `lib/authz.ts` の `r360.answer`（評価者本人だけ）/ `r360.viewResult`（`talent.viewDetail` と同じ線）/ `r360.admin`（管理者として見ている管理者）。AUTH_MODE=open では `lib/talent/access.ts` の canAnswerR360 / canViewR360 / canAdminR360 がすべて閉じる。

**目標シート** — 仕様は `docs/spec.md` §8

| 場所 | 中身 |
|---|---|
| `lib/goals/sheet.ts` | シートの形（個人目標・グレード表の目安・昇格評価・ボーナス査定）・初期値・正規化（`normalizeGoalSheet`。知らないキー・型違い・長すぎる文字は捨てる）・誰がどの項目を書くか（`GOAL_FIELDS`：本人 / 上長 / 経営評価）と重ね方（`mergeGoalSheet`） |
| `lib/goals/score.ts` `lib/goals/labels.ts` | 昇格・ボーナスの計算（純関数。目標シートの式と数のまま）と、見出し・選択肢の文言。テストは `tests/goals.test.ts` |
| `lib/goals/audience.ts` `lib/goals/access-rules.ts` `lib/goals/access.ts` | 出す範囲（`GOAL_AUDIENCE`）と、authz の goal.* に AUTH_MODE を重ねた可否（open では全部閉じる） |
| `lib/goals/value-score.ts` | 昇格の ① VALUE評価の値。シートに書かず、その期の締めた 360度評価の他者評価の平均を読む（読むだけ。r360 には書かない）。見る人が `canViewR360` のときだけ読む。管理者が直した値と理由はシートの経営評価の組 |
| `lib/goals/periods.ts` `lib/goals/overview.ts` | 選べる期・書ける期（締めていない・始まった）・`?period=` の読み方と、上長会の一覧の行（円は行ごとに出し分け）。どちらも純関数 |
| `lib/goals/data.ts` | 読み書き。保存（`saveGoalSheetFor`）は書ける期と書ける組を確かめ直し、行を押さえてからその組の項目だけを重ねる。期の締め（`setGoalPeriodClosed`）と一覧（`loadGoalOverview`） |
| テーブル `goal_sheets` `goal_period_closures` | シートは 1 人 1 期 1 行（`member_id` × `period_code`）、中身は jsonb。締めは 1 期 1 行（行があれば締めた期） |
| `app/goals/` | `/goals`（期の切り替え・上長会の一覧・自分のシート）・`/goals/[memberId]`・`/goals/csv`・保存と締めの Server Action。人のページのブロックは `app/[handle]/_components/GoalBlock.tsx`（今の期だけ） |

権限は `lib/authz.ts` の `goal.view`（`talent.viewDetail` と同じ線）/ `goal.editSelf`（本人だけ）/ `goal.editLead`（上長ラインのうち見られる相手と、管理者として見ている管理者）/ `goal.editMgmt` / `goal.closePeriod`（管理者として見ている管理者）/ `goal.exportCsv`（管理者として見ている管理者とオーナー）。円は `talent.viewCompensation` の人だけ。オーナーは見るだけ。

**段階 2**: `app/db/`（職制 DB）・`app/p/`（プロジェクト）・`app/gantt/`・`app/calendar/`
**段階 3**: `app/log/`・`app/ledger/`・`app/pl/`・`app/page.tsx`（ホーム）

各段階の専用部品は自分の持ち場の中（例: `app/p/_components/`）か、`components/<段階名>/` に置く。

## 守るルール

1. **権限は必ず `lib/authz.ts` を通す**。画面でも Server Action / API でも `can()` で出し分け、保存処理の先頭で `assertCan()`（403）。役割の文字列を画面側で直接比べない。新しい操作は `Action` と `RULES` に 1 行足す（`Record` 型なので書き漏れは型エラーになる）
2. **金額・時間の計算は `lib/pl/` にだけ書く**。画面は `lib/pl` の結果を `lib/format.ts` で表示するだけ。新しい集計は `lib/pl` に純関数 + `tests/` にテストを足す
3. 誰として動くかは `lib/session.ts` の `getActor()` / `requireActorPage()`（ページ）/ `requireActor()`（Action・API）で取る。cookie を直接読まない
4. 外から来た文字列で `Record` を引くときは `Object.hasOwn` / `Set.has` を使う（prototype キー対策）。入力の検証は `lib/validate.ts`
5. リンクは Next の `<Link>`（basePath 自動）。`fetch` や素の URL は `withBasePath()` を通す
6. middleware の matcher は `_next/static` `_next/image` `favicon.ico` と `brand/`（`public/brand/` の favicon・OGP 画像）だけを除外している。拡張子付きの API（CSV 等）も保護対象なので、公開したいパスは `PUBLIC_PATHS` に明示して足す

---

## デザインルール

このプロジェクトは **instyle.group デザインシステム（フラット）** に準拠する。
詳細仕様: `~/Workspace/design-system/design-system_flat/design.md`。トークンとクラスは `app/globals.css` に定義済み。

### 必須ルール

**カラー**
- CSS 変数 `--color-*` を使う（ハードコード禁止）。状態色は `--color-badge-*` / `--color-success|warning|error|info`
- プロジェクト状態の色とラベルは `lib/status.ts` の `PROJECT_STATUS` から取る（`<Badge status=...>`）

**タイポグラフィ**
- `Gen Interface JP`（本文・UI）+ `Gen Interface JP Display`（見出し）。数値は `.num`（tabular-nums）
- Major Third 1.25 / base 14px。最小 11px。見出しは最大 3 階層
- eyebrow は `.eyebrow`（tracked sans）。明朝は使わない

**コントラスト原則（最重要）**
- 区切りは背景色の段差（`--color-bg` → `surface` → `surface-2` → `surface-3`）。構造の区切りに `border` を使わない。`box-shadow` も使わない
- 表は `components/ui/Table`（見出し行 surface-2、偶数行の段差）。表の中の入力欄は行の色に応じて自動で段差が付く

**角丸**: superellipse（`--corner-shape`）と radius トークン（`--r-sm` 〜 `--r-pill`）
**スペーシング**: 8px グリッド（4, 8, 12, 16, 24, 32, 48, 64, 96）
**アニメーション**: `150ms` / `250ms`、`cubic-bezier(0.4, 0, 0.2, 1)`
**ハイライト `--color-highlight`**: 本文中のマーキング（`mark`）専用

### 共通 UI 部品（`components/ui`）

`Button` / `ButtonLink` / `Input` / `Textarea` / `Field` / `Select` / `Card` / `Badge` / `Tabs` / `Table`（`Th` `Td`）/ `Modal` / `EmptyState` / `PageHeader` / `Budoux` / `ActionForm`

- 保存フォームは `ActionForm`（Server Action + `useActionState`、送信後も入力を保持、結果を横に表示）
- 表の 1 行を 1 フォームにするときは、行の外に `<ActionForm id=...>` を置き、入力に `form={id}` を付ける（`app/admin/tabs/ShokuseiTab.tsx` が例）

## 技術スタック

- Next.js 16.2.4（App Router、`output: standalone`、basePath `/ig-shokusei-hub`、Vercel では空）/ React 19.2.4 / TypeScript
- Tailwind CSS v4 + CSS 変数（`app/globals.css`）
- Drizzle ORM 0.36 + `pg`（ConoHa Postgres）
- `swr`（クライアントの再取得）/ `@dnd-kit/core`（ガント等のドラッグ）/ vitest
- アイコン: **Phosphor Icons**（`@phosphor-icons/react`。サーバコンポーネントでは `@phosphor-icons/react/dist/ssr`）。lucide は使わない
- 動き: **ig-motion（フラットを少し強めた値）**。部品は `components/motion/`（ig-motion の React 版を写したもの。`MotionThemeProvider` の `overrides` だけ職制ハブで足した）。値は `app/layout.tsx` の `MOTION_OVERRIDES`（React）と `globals.css` の `--motion-*`（CSS）の 2 か所で、必ず同じにそろえる（24px 浮かぶ・0.48 秒・0.94 倍から・0.08 秒ずつ）。入れているのは、ホームのタイル・PL の財布 4 枚・入退社の 4 枚を順に出す（`Group`）、PL の「使える残り」の数字が増える（`AnimatedNumber`、1 画面 1 つだけ）、ボタンを押すと縮む（`.btn:active`）、モーダルの出現（`.modal[open]`）、財布の棒が区切りごとに伸びる（`.motion-bar`）。業務アプリなので見せ場（TextReveal・Shimmer・BorderTrail 等）は使わない。表・一覧・入力・頻繁に触る操作には動きを付けない。OS の「視差効果を減らす」は見ない（常に再生）
- リッチテキスト（BlockNote）は未導入。必要になった段階で入れる

## 日本語改行 — BudouX

説明文・長めの本文は `components/ui/Budoux`（サーバ側で `budoux` が `<wbr>` を入れ、`.budoux` が `word-break: keep-all`）。ボタン・ラベル・数値・表の短いセルには使わない。

## ページタイトルと OGP

`app/layout.tsx` の metadata に `職制ハブ | INSTYLE GROUP` と、職制ハブの印（`public/brand/` の `icon.png`・`apple-icon.png`・`ogp.png`。マニュアルも同じ画像を使う）を設定済み。社内用なので `robots: noindex, nofollow`。各ページは `title` を `<内容> | 職制ハブ` の形で上書きしてよい。

---

## 初回 ConoHa セットアップ（本番前）

`bash ~/Workspace/scripts/bootstrap-conoha-app.sh`（USE_DB=true で DB とユーザーも作る）。その後 `/var/www/_shared/apps/app-ig-shokusei-hub.env` に **`AUTH_MODE=open`** を追記する（無いと PM2 で起動直後に止まり、health check が失敗する）。手順の詳細は [`docs/RESUMING.md`](./docs/RESUMING.md)。

## ロールバック

GitHub Actions 側のヘルスチェック失敗時は自動で前 release に戻る。手動:

```bash
ssh conoha-deploy
cd /var/www/app/ig-shokusei-hub/releases && ls -lt
ln -sfn <previous-sha> ../current.new && mv -T ../current.new ../current
pm2 reload app-ig-shokusei-hub --update-env
```
