# ig-shokusei-hub 仕様（正本）

職制 PL（`../ig-shokusei-pl/design.md`）を動かす社内アプリ。Notion の「cr/pr/ec/hr/pdt」DB の代わりに、職制ごとのプロジェクト DB → プロジェクトページ（本文・タスク・議事録）→ ガント → ダッシュボードを持ち、やったことログ → 業務台帳（工数・コスト）→ 職制 PL まで同じデータでつながる。

キーワード：**ページで書く / ログで数える / PL で見る**

## 0. 前提

- 公開：`https://app.instyle.group/ig-shokusei-hub/`（ConoHa、PM2 `app-ig-shokusei-hub`、PORT **3017**）
- ログインは env `AUTH_MODE` で切り替える（値なし・不明な値は起動エラー）
  - `password`：ログイン必須（全ページ・全 API。例外は `/login`・`/api/auth/login`・`/api/health`）
  - `open`：パスワードなし。「表示する人」を選ぶと、そのメンバーの権限で動く（cookie `igsh_viewas`、無ければ admin）。試験公開はこちら
- DB：ConoHa Postgres（`pg` + Drizzle）。開発はローカル Postgres 16（`postgres://localhost:5432/ig_shokusei_hub`）
- デザイン：フラット（`../design-system/design-system_flat/design.md`）。設計ビューポート 1366×900
- 人件費は、ログを書いた人の実際の給与から出した時給で数える（§4）。残業はログの行ごとに「うち残業」として本人が書く（勤怠システムとはつながない）。前提：月収には固定残業代が入っている／休憩 1 時間／固定残業は全員 11 時間/月／残業の割増 1.25／人件費には期の法定福利費の率を足す
- 数字（比率・単価・予算）は初期値がすべて仮。画面のマスタ表示に「（数字は仮）」を出す

## 1. 用語

| 画面の言葉 | 中身 | design.md |
|---|---|---|
| 職制 | 機能別組織（CR / PR / EC・FC / 人事 / プロダクト …） | §3 |
| プロジェクト（仕事） | クライアントにとっての結果。KGI を持つ。主（KGI を持つ人）は基本その職制の上長（職制長・上長の役割か、だれかの上長になっている人）。主はいつもプロジェクトのメンバー | §6-1 |
| タスク | 仕事のための手段。KPI・締め切りを持つ。担当はメンバー（上長も含む）。自職制のタスクの担当はプロジェクトのメンバーになり、自分のタスクを進められる。他職制に頼むと社内外注（オーダー）で、担当は受け手の職制の人（プロジェクトのメンバーには足さない） | §5-1・§6-1 |
| ログ | 週 1 回書く「やったこと」と時間 | §6 |
| 台帳 | クライアント → 仕事 → タスクの工数・コスト一覧 | §6-2 |
| 時給 | 月収 ÷（月の所定時間 ＋ 固定残業 × 割増）。人件費はこれで数える | — |
| うち残業 | ログの時間のうち所定時間を超えた分。割増で数える | — |
| 予算時間 | プロジェクトに使ってよい時間。使った時間（承認済み）÷ 予算時間 = 消化率 | — |
| 職制 PL / 財布 | 予算・社内売上・人件費・社内外注・社外支出 → 利益 / 使える残り | §4-5・§4-6 |

## 2. データモデル

すべて `db/schema.ts`（Drizzle）。id は serial。日時は timestamptz、日付は date、金額は integer（円）、時間は numeric(6,1)。

```
periods            id, code text unique ('2026H2'), label ('2026 下期'), start_date, end_date, is_current bool, budget_basis ('ratio'|'labor'), welfare_pct numeric (既定 15), labor_share_pct numeric (既定 50)
shokusei           id, code text unique, name, color text, sort_order, archived_at
shokusei_rates     id, shokusei_id→, period_id→, hourly_rate int  (unique shokusei×period。社内外注の単価：他の職制に頼むときの合意金額の初期値＝見込み時間 × 単価にだけ使う。人件費には使わない)
work_rules         id, effective_on date unique (適用開始日。次のルールの前日まで効く), start_time text 'HH:MM', end_time text 'HH:MM', break_minutes int,
                   fixed_overtime_hours numeric(5,1) (月の固定残業), overtime_premium numeric(4,2) (≥1), summer_leave_days int (年の夏期休暇),
                   year_end_from / year_end_to text 'MM-DD' (年末年始休暇。終わりを含む)
companies          id, name unique, business_type enum('cosme','food','apparel','consult','media','invest','other'), sort_order, archived_at
brands             id, company_id→, name, sort_order, archived_at  (unique company×name。会社の下のブランド・プロジェクト。組織図の「会社/ブランド/プロジェクト」の 2 段目で、ブランドとプロジェクトは同じ段として扱う)
company_budgets    id, company_id→, period_id→, sales_budget int  (unique company×period)
ratios             id, business_type, shokusei_id→, period_id→, ratio_pct numeric(5,2), media_pct numeric(5,2) default 0  (unique)
assignments        id, shokusei_id→, company_id→, period_id→, start_month int(1-6), end_month int(1-6)  (担当表。月は期の何か月目)
company_shokusei_ratios id, period_id→, shokusei_id→, company_id→, ratio_pct numeric(12,8) null, fixed_amount int null, decided_at timestamptz, decided_by→members null
                   (unique period×shokusei×company。会社 × 職制の比率：labor の期の予算 = 会社の売上予算 × ratio_pct ＋ fixed_amount。
                    ratio_pct と fixed_amount はどちらか一方だけ（check）、どちらも 0 以上。売上予算が 0 の会社は比率が出せないので fixed_amount＝グループ本体の負担)
members            id, name, email unique null, role enum('chief','lead','member'), is_admin bool, primary_shokusei_id→ null,
                   lead_member_id→members null (上長＝三人組の長。承認・上長ラインもこれ), in_trio bool default true (上長の三人組に入っているか。false は上長ラインだけで三人組の欄に出ない), password_hash, color, sort_order, hire_date date null (入社日), birth_date date null (生年月日), mbti text null (INTJ / INTJ-A の形), archived_at
member_shokusei    member_id→, shokusei_id→  (pk 両方。兼務)
sessions           id text pk, member_id→, created_at, last_seen_at, expires_at
projects           id, shokusei_id→, company_id→ null, brand_id→brands null (ブランド・プロジェクト。company_id の会社のものだけ), name, icon text null (アイコン。lib/item-icons.ts の一覧のキーだけ), status enum(下記), kgi text, kgi_measure_at date null, kgi_result text,
                   start_date date null, end_date date null, url text, progress_note text, body jsonb (BlockNote),
                   is_private bool, owner_member_id→ null (主。作った人が入り、プロパティで変えられる), budget_hours numeric(7,1) null (予算時間、0.5 刻み),
                   sort_order, created_by→, created_at, updated_at, archived_at
project_members    project_id→, member_id→ (pk)
tasks              id, project_id→ cascade, parent_task_id→ null (再依頼の親＝受けたオーダー。親は必ず receiver あり), title, icon text null (アイコン。projects と同じ一覧), assignee_member_id→ null,
                   start_date, due_date, completed_at date null,
                   status enum('todo','doing','review','done','returned','canceled'),  (canceled＝中止。done と同じく「閉じた」扱い：ホームの一覧・ログの候補・カレンダー・遅れの印・約束済みから外す)
                   kpi text, estimated_hours numeric, 
                   judgement enum('above','meet','below') null, judgement_reason text,
                   receiver_shokusei_id→shokusei null  (社内外注のときの受け手職制。null は自職制内のタスク。
                                                        依頼元＝親タスクの受け手、親が無ければプロジェクトの職制
                                                        （lib/pl/orders.ts の requesterOf、SQL は requesterShokuseiSql）。
                                                        例：PR のリリース案件で「撮影」タスクを受け手=EC に（EC は 2 次受け）。
                                                        EC がその一部「アートディレクション」を CR に再依頼すると、
                                                        撮影タスクの子が受け手=CR・依頼元=EC で立つ（CR は 3 次受け）)
                   order_amount int null (合意金額), accepted_at date null (検収日。検収済みで支払い確定),
                   sort_order, created_at, updated_at
meetings           id, project_id→ null, title, held_at timestamptz, attendee_ids jsonb number[], body jsonb (BlockNote), created_by→, created_at, updated_at
work_logs          id, week_start date (月曜), member_id→, shokusei_id→, company_id→ null, project_id→ null, task_id→ null,
                   hours numeric(6,1) (0.5 刻み, >0), overtime_hours numeric(6,1) default 0 (うち残業。0.5 刻み、hours 以下),
                   description text not null, deliverable_url text, result_note text,
                   approved_by→ null, approved_at null, created_at, updated_at
expenses           id, shokusei_id→, company_id→ null, project_id→ null, period_id→, kind enum('outsource','tool','equipment','media','other'),
                   amount int, spent_on date, status enum('planned','committed','paid'), note
plan_snapshots     id, shokusei_id→, period_id→, data jsonb (PL 目標の行・会社別・月別 byMonth), created_by→, created_at  (unique shokusei×period)
grade_changes      id, member_id→ cascade, effective_on date, grade text (lib/talent/grades.ts の 25 グレード), note, created_by→, created_at
                   (unique member×effective_on。最初の行が初期グレード、以降が昇格・降格)
compensation_records id, member_id→ cascade, effective_on date, monthly_salary int, annual_salary int (円), last_bonus int null（前回ボーナス。もらっていない人は null、画面は「-」）, note, created_by→, created_at
                   (unique member×effective_on)
talent_metrics     id, key text unique (^[a-z][a-z0-9_]*$), label, unit enum('percent','count','score','days','hours'),
                   granularity enum('month','half'), visibility enum('all','line','lead_only'), compare_previous bool (人のページで前期と並べる), sort_order, archived_at
talent_metric_values id, member_id→ cascade, metric_id→ cascade, period_key text, value numeric(10,2), note, entered_by→, updated_at
                   (unique member×metric×period_key。period_key は month = 'YYYY-MM'、half = 'YYYYH1'（4〜9 月）/ 'YYYYH2'（10〜翌 3 月）)
lead_notes         id, member_id→ cascade (誰についてか), author_id→, occurred_on date, scene text (40 字まで), fact text, created_at, updated_at
```

タレント（人の基本情報・グレード・報酬・指標・上長メモ）は人事のデータなので、このアプリの Postgres の外には出さない（iCal・PL / 台帳の CSV・外部サービスに載せない）。

- グレードは目標シート（`ig-goal-sheet` の `GRADE_TABLE`）と同じ 25 段（高い順に I, N, N', n, n', S … e'）。各グレードの目安の月給は、報酬を入れるときの初期値に使う。目安は「5.5%刻み版」のグレード表（`cpc.instyle.group/html/ig_grade-table_20261213.html`）に合わせ、適用日で決まる：2027-03-31 までは 2026.4 の表、2027-04-01 からは e' の 330,000 円を起点に 1 段ごと・1 年（4 月）ごとに ×1.055 して 1,000 円で丸める（昇格しない人は毎年 4 月に 5.5%、10 月の昇格は 1 段で約 5.5%、4 月の昇格はベースアップと合わせて約 11%）。年収の目安は月給の 12 倍。表を変えるときは `lib/talent/grades.ts` の定数だけを直す
- 現グレード = 適用日が今日以前で最も新しい行。前回の昇降格 = 前の行とグレードが変わった最後の行（同じグレードが続く行は変化ではない。未来の適用日は数えない）
- 指標は定義を 1 行足せば、人のページ・入力欄・CSV 取り込みにそのまま出る。key・単位・区切りは作ったあと変えない（入っている値と CSV の意味が変わるため）。値の範囲：percent 0〜100、count・days 0 以上の整数、score 0〜5（小数 2 桁まで）
- 上長メモは「日付・場面・事実」で書く。評価の言葉ではなく、見たこと・聞いたことを残す

業態（`business_type`。表示名と並びは `lib/master-labels.ts`、選択肢・比率の表の列・並べ替えはこの順）：`美容・ウェルネス`(cosme) / `飲食`(food) / `ファッション・ライフスタイル`(apparel) / `コンサル・クリエイティブ`(consult) / `メディア・教育・エンタメ`(media) / `投資`(invest) / `未分類`(other)。未分類は区分の決まっていない会社で、比率は 0%。

プロジェクトのステータス（Notion と同じ 7 値・同じ色の意味）：`未着手`(todo,gray) / `待機中`(waiting,gray) / `進捗あり`(progress,blue) / `問題なし`(ok,green) / `要注意`(caution,yellow) / `要対策`(danger,red) / `アーカイブ`(archived)。DB 値は英字キー、表示は日本語。

プロジェクトのブランド（`lib/brand-rule.ts`、保存のたびに確かめる）：ブランドはプロジェクトの会社のものだけを選べる（会社が未設定なら付けられない）。会社を変えて今のブランドがその会社のものでなくなるときは、ブランドを黙って外さずに保存を拒否する（先にブランドを「なし」にしてから会社を変える）。アーカイブしたブランドは新しく選べない（もう付いているものはそのまま残る）。ブランドの会社は、そのブランドを使っているプロジェクトがあるうちは変えられない。

### seed（`db/seed.ts`、冪等）

- 期：`2026H2`（2026-10-01〜2027-03-31、is_current）
- 職制（本番と同じコード・名前・並び）：acc 経理・秘書 / hrta 採用・教育 / hrga 労務・総務 / sys システム / con コンサルティング / cr CR / pdt プロダクト / pr PR・広報 / ec EC・FC / mkcrm CRM・本店 / mknew 新規・モール / cs CS / sales セールス。採用・教育と労務・総務はそれぞれ自分の PL を持つ
- 社内外注の単価：全職制 5,000 円/時（仮）
- 勤務ルール：2026-04-01〜 10:00〜18:00、2027-04-01〜 10:30〜18:00。どちらも休憩 60 分・固定残業 11 時間・割増 1.25・夏期休暇 3 日・年末年始 12-29〜01-03（適用開始日が同じ行があれば触らない）
- 会社（組織図の取引先一覧、この順）：インスタイル(consult) / crossover innovation(media) / Cloud(other) / Japan Venture Capital(invest) / Provision(food) / 鮨 とみ田(food) / GLOBAL NETWORKS(media) / ALL TO ZERO(other) / TRICRUX(other) / INSTYLE GROUP(consult) / INSTYLE PUBLISHING(media) / AIR RACE JAPAN(media) / X GAMES(media) / PROBITY(apparel) / VERITE(invest) / WSI(consult) / RSVP(media) / LtOVES(other) / OUTLIER(consult) / PSC(other) / AWAI(cosme) / TECHNO VENTURE(invest) / メビウス製薬(cosme) / UNDERSTAND(consult) / SO MOVE(consult) / ZINZIBU(other) / ILLUMS(apparel) / Margotto e Baciare(food) / FEARLESS(consult) / BED j.w. FORD(apparel) / DIET BUTCHER(apparel) / Nombre Premier(consult) / emeth(apparel) / きぬ川(food) / 焼鶏S(food) / Camille(food) / 虓(food) の 37 社（業態ごとに cosme 2 / food 7 / apparel 5 / consult 8 / media 6 / invest 3 / other 6）。本番の会社マスタはマイグレーション 0022 が同じ一覧に名前で合わせる（呼び名の会社は id のまま正式名に直し、会社ではなくなったバンプはアーカイブ）。業態はマイグレーション 0024 が同じ一覧に名前で合わせる（一覧の会社が無ければ止まる）
- ブランド・プロジェクト（会社ごとにこの順）：Provision＝品品 / INSTYLE GROUP＝43F / INSTYLE PUBLISHING＝BUMP OF CHICKEN・ニック式英会話・IGアプリ・Kick Stone / PSC＝silk soda / メビウス製薬＝SIMIUS・TRIPURE・UPTIS・STYLE HOMME・DR.SAITO / FEARLESS＝Sedai Coffee / emeth＝SUBU/Beyond Basics / 焼鶏S＝らーめん茂治 の 15 件
- 比率：design.md §4-2 の表を業態ごとに投入。人事の値は採用・教育（hrta）と労務・総務（hrga）の両方、マーケの値は CRM・本店（mkcrm）が持つ。consult・media・other と、表に無い職制（プロダクト・新規・モール・セールス）は 0%（すべて仮）。既にある期には、マイグレーション 0024 が consult・media の行を 0% で足し、hrta の行が無いか 0% のところに hrga と同じ値を入れる
- 担当表：今の期（is_current）に、組織図の「クライアント」から職制 × 会社を期の 1〜6 か月目で入れる（ブランドは会社に寄せる。125 行。DX は担当なし）。同じ職制・会社・期の行があれば足さない。一覧の職制コード・会社名が見つからなければ止める。既にある DB にはマイグレーション 0024 が同じ一覧を入れる（今の期が無ければ何もしない）。一覧は `db/seed-data.ts`、マイグレーションと同じであることを `tests/seed-data.test.ts` で確かめる
- メンバー：佐々木(admin) / 山田 / 町田 / 柏木 / 中野 / 田邉 / 堀内 / 近岡（member）。初期パスワードは env `SEED_INITIAL_PASSWORD` 必須（未設定なら seed を止める）
- タレント指標の定義（visibility はすべて line。この順に並べる）：review_360 360評価（score・half）/ overtime_hours 残業時間（hours・month、前期と比べる）/ late_count 遅刻回数（count・month、前期と比べる）/ flex_ticket_count フレックスチケットの使用回数・telework_ticket_count テレワークチケットの使用回数（count・half）/ paid_leave_usage 有休消化率（percent・half）/ thanks_sent_count ありがとうを送った回数・thanks_received_count ありがとうを貰った回数（count・month、前期と比べる。値はサンクスカードのシステムから出す）/ event_attendance イベントの出席率（percent・month。食事会も含める）。食事会の出席率（dinner_attendance）はイベントの出席率に含めたのでアーカイブ、お弁当の注文率（bento_order）はいったん隠すためアーカイブ（どちらもこれまでの値は残す）
- 予算・プロジェクトはサンプルを入れない（本番データと混ざるため）。テスト用 fixture は `db/fixtures.ts` に分け、開発 DB にだけ入れる（`pnpm fixtures`）。fixture は design.md §11・§16 の PR 職制の例を再現する

## 3. 権限（`lib/authz.ts` が唯一の判定場所）

実務の役割（members.role）：`chief`（職制長）/ `lead`（上長＝三人組の長）/ `member`。管理者は役割とは別の印（members.is_admin、佐々木・西村さん）で、管理者も実務では自分の役割で動く。

下の表の admin 列は「管理者が管理者として見ているとき」。管理者はサイドバー下の「見え方」（cookie `igsh_view`、`lib/view-mode.ts`）で 職制長・上長・メンバー・管理者 のどれで見るかを選ぶ（既定は自分の役割）。職制長・上長・メンバーを選んでいる間は、その役割の列どおりの権限になる。差し替わるのは役割だけで、職制・兼務・部下・プロジェクトの主やメンバーは本人のもの（ほかの役割の画面を確かめるためのもの）。自分の役割と違う役割で見ているときは、切り替えの下に「〇〇の見え方で表示中」と出す。管理者でない人は切り替えられない（cookie を書き換えても自分の役割のまま）。

| 操作 | admin | chief | lead | member |
|---|---|---|---|---|
| マスタ編集（期・職制・社内外注の単価・会社・ブランド・予算・比率・担当表・メンバー・勤務ルール） | ◯ | ✕（閲覧） | ✕ | ✕ |
| プロジェクト作成・プロパティ編集（会社・ブランドを含む）・アーカイブ | 全職制 | 自職制 | 自職制 | ✕ |
| プロジェクト本文・タスク・議事録の編集 | ◯ | 自職制＋参加 | 自職制＋参加 | 参加プロジェクト |
| プロジェクト閲覧 | 全部 | 自職制（非公開も）＋参加・タスク担当＋自職制がオーダー（再依頼も）を受けているもの | 自職制（非公開も）＋参加・タスク担当＋自職制がオーダーを受けているもの | 参加・タスク担当＋自職制の非公開以外（参加＝編集、自職制＝閲覧だけ） |
| ログ入力 | 自分 | 自分 | 自分 | 自分 |
| ログ承認 | 全員 | 自職制の上長と、上長のいないメンバー（chief が直属で見る人） | lead_member_id が自分のメンバー | ✕ |
| 自分のログを承認なしで実績に入れる（log.selfApprove。保存した時点で本人の承認済みになり、その行は自分で直せる・消せる） | 職制長のときだけ | ◯（自分の行） | ✕ | ✕ |
| 台帳（工数・コスト）閲覧 | 全員 | 自分＋自職制の上長＋上長のいないメンバー（メンバー全員の台帳までは見ない） | 三人組のメンバー＋自分 | 自分だけ |
| 合計の円（`cost.viewTotal`：プロジェクトのコスト合計・タスク表のコスト・お金の流れの人件費、職制 PL・全職制の要約・ダッシュボードの財布の、人件費と引き算で人件費が出る円） | ◯ | 自職制 | 自職制 | ✕（主のプロジェクトだけ◯） |
| 人ごとの円（`cost.viewByMember`：メンバー別のコスト、台帳・ホームのコスト） | 全員 | 自分 | 自分 | 自分 |
| 勤務ルールの編集 | ◯ | ✕ | ✕ | ✕ |
| 全職制 PL の要約（予算・社内売上・時間。人件費・利益・財布の残り・目標との差は `cost.viewTotal` の職制だけ）と職制どうしの依頼の流れ（`/pl/all`） | ◯ | ◯ | ◯ | ◯ |
| 職制 PL の明細（行ごと・会社別・約束済み） | 全職制 | 自職制 | 自職制 | 自職制 |
| PL の目標確定（`pl.confirmPlan`） | 全職制 | 自職制 | ✕ | ✕ |
| 社外支出の登録 | ◯ | 自職制 | ✕ | ✕ |
| タスクの検収（accepted_at） | ◯ | 依頼元職制 | 依頼元職制 | ✕ |
| 受けたオーダーの進行（期間・状態・見込み）と分担（受けた額を見込み時間の比で割り、一部を別の職制に頼む） | ◯ | 受け手職制 | 受け手職制 | 受け手職制で担当の人 |
| 受けたオーダーの担当（個人）を決める（task.assignReceived）。頼む側は職制に頼み、人は選ばない | ◯ | 受け手職制 | | |
| タスクの中止（status=canceled） | 依頼元（1 段目はプロジェクトの本文・タスクを編集できる人、再依頼は親のオーダーを回す受け手）。受け手職制だけの人は中止できない。検収済みは中止できず、中止したものは検収できない | | | |
| 議事録の削除 | プロジェクトの本文・タスク・議事録を編集できる人（議事録から作ったタスクは残る） | | | |
| タレントの基本情報（名前・職制・入社日） | ◯ | ◯ | ◯ | ◯ |
| 現グレード（`talent.viewGrade`：人のページ・`/people`・職制 DB のメンバーのタブ） | ◯ | ◯ | ◯ | 自分だけ |
| タレントの詳細（年齢と生年月日、MBTI、昇降格の履歴、360、visibility=line の指標。`talent.viewDetail`） | 全員 | 自分＋部下（上長ラインをたどると自分に行き着く人） | 自分＋三人組のメンバー | 自分だけ |
| 報酬（月収・年収・ボーナスと、グレードの履歴の月収・年収・ボーナスの履歴。`talent.viewCompensation`） | 全員 | 自分＋部下 | 自分だけ | 自分だけ |
| 上長メモ・visibility=lead_only の指標を見る／メモを書く | 全員（自分についてのものは除く） | 自職制の全員（自分・ほかの職制長は除く） | 三人組のメンバー | ✕ |
| 上長メモを直す・消す | ◯（見られるメモ） | 自分が書いたもの | 自分が書いたもの | ✕ |
| タレントの入力（入社日・生年月日・MBTI・グレード・報酬・指標の値と定義・CSV 取り込み） | ◯ | ✕ | ✕ | ✕ |

円の出し分け：時間（使った時間・残業・消化率）は見られる人全員に出し、円だけを権限で分ける。人ごとの円は本人と管理者だけで、上長・職制長が部下の台帳を見ても時間だけ。プロジェクトの主は、他の職制のプロジェクトでも、そのプロジェクトの合計の円を見る（別のプロジェクトには広がらない）。職制 PL を見られても合計の円を見られない人には、人件費そのものに加えて、引き算で人件費が出てしまう円（社内外注・社外支出・支出の計・利益、月別のそれらの項目、会社別の使い道と残り・目標の残りと差、財布の使った・約束済み・使える残り、予算の出し方の「今の人件費から」と差、全職制の要約の利益・財布の残り・目標との差、ダッシュボードの財布）を出さず、収入側の円（予算・社内売上・収入の計）と承認済み・未承認の時間を出す。予算は、予算の出し方（一般比率／今の人件費から）にかかわらず職制のメンバー全員に出す（今の人件費から出す期は予算から職制の人件費の合計の目安が分かるが、自分たちの予算を全員が知っていることを優先する）。予算が人件費を下回っていることは額を出さずに伝える。クライアント（会社）の売上予算と売上の実績はグループの未公開の財務情報なので、管理者と職制長だけに出す（管理 → 会社と売上予算。職制長は閲覧だけ）。上長・メンバーには、そこから出した職制の予算額（会社別の内訳を含む）だけを出し、会社の売上予算そのものは画面・CSV のどこにも出さない。どの円を伏せるかは `app/pl/_lib/visibility.ts` の 1 か所で決め、画面・CSV・ダッシュボードはそれに従う（知らない項目は出さない）。社内オーダーの明細と依頼の流れ、社外支出の明細は、合意・支払の額で給与ではないので見られる人全員に出す。円を伏せた画面は CSV も同じ範囲にする。

タレントの詳細（メンバーの数値）は「本人＋上長ライン（三人組の上長 → 職制長）」。職制長が見るのは部下だけで、部下は上長ラインをたどると職制長に行き着く人（直属と、部下の上長の下の人）。同じ職制でも上長ラインがつながっていない人の数値は見ない。報酬は管理者・本人・職制長（部下だけ）に絞り、三人組の上長には出さない。上長メモは数値ではないので、職制長は今までどおり自職制の全員（ほかの職制長を除く）について見る・書く。上長メモは上長ラインだけで、**本人には見せない（管理者が自分のページを見ても出さない）**。指標の visibility は all → 基本情報、line → 詳細、lead_only → 上長メモ と同じ範囲で見せる。

AUTH_MODE=open では誰でも「表示する人」を選べて本人確認が無いため、タレントは**基本情報だけ**を出し、詳細・上長メモ・入力はすべて閉じる（`lib/talent/access.ts` が `can()` に重ねる。画面・取得・保存のすべてがここを通る）。見せない項目は DB から読まない（読んでから隠さない）。

「自職制」= primary_shokusei_id ＋ member_shokusei。判定は `can(actor, action, resource)` 形式で `Record<Action, (…) => boolean>` に網羅。拒否は 403 を返す（画面の非表示は見た目だけ）。

## 4. 計算（`lib/pl/*.ts`、純関数・DB 非依存、vitest で固定）

- `cost(hours, rate)` = hours × 社内外注の単価（職制×期）。社内外注の合意金額の初期値にだけ使う
- `splitByHours(total, hours)`（分担・上から割る）= 受けた額を見込み時間の比で割る。hours[0] は受けた職制の自分の分で、端数と残りを持つ。他は円未満切り捨て。見込みが全部 0 なら全額を自分の分。分担のときは検収済みの再依頼の額を先に引き、残りを、受けた職制の見込みと検収前の再依頼の見込みの比で割る（中止したものは 0 円で残す）。頼む側から出る額は変わらない
- 時給（`lib/pl/wage.ts`）= 月収 ÷（月の所定時間 ＋ 固定残業 × 割増）。月の所定時間 = 年度（4 月〜翌 3 月）の営業日 ×（終業 − 始業 − 休憩）÷ 12。営業日 = 土日・祝日・年末年始休暇を除いた平日 − 夏期休暇の日数。月収はその週（ログの週の月曜）に効いている報酬（compensation_records）、勤務ルールもその週に効いているもの。報酬が無い人（グレード I など）は時給なし
- ログ 1 行のコスト（`logCost`）= {（時間 − うち残業）× 時給 ＋ うち残業 × 時給 × 割増}×（1 ＋ その週の期の法定福利費の率）、円は四捨五入。時給なしの行は 0 円として足さず、時間には入れ、`missingWage` を立てて画面に「時給なし」と出す（グレード I でも職制の単価で代わりに数えない）
- `shokuseiBudget` = Σ 担当会社(売上予算 × 業態比率(職制) × 担当月数 / 6)。媒体費分（media_pct）は別枠「預かり分」として内訳に出し、利益に入れない
- 予算の出し方は期ごとに選ぶ（`periods.budget_basis`、design.md §4-8 の仮説）。`ratio` = 上の `shokuseiBudget`。`labor` = 会社 × 職制の比率（`lib/pl/company-ratio.ts`）：予算 = Σ round(会社の売上予算 × ratio_pct / 100) ＋ Σ fixed_amount（`companyRatioBudget`）。比率は期の中で変えないので、予算は会社の売上予算についてくる（売上予算が変わればその会社の分だけ比例して変わる。人を採っても予算は増えない）。比率は期初に今の人件費から決める（`decideCompanyRatios`）：`laborBudget` の会社別の額 ÷ その会社の売上予算 × 100 を小数 8 桁で丸めて保存し、売上予算が 0（未登録を含む）の会社は会社別の額をそのまま fixed_amount にする。決めた直後の予算は `laborBudget` と同じ（差は丸めで会社ごとに 1 円以内）。比率がまだ無い職制は `laborBudget` を仮に予算にし、PL に「比率が未確定」と出す。`laborBudget`（今の人件費から出した予算）：給与の合計は手で入れず、`lib/pl/payroll.ts` の `monthlyPayroll` が月ごとに出す（主な職制がその職制のメンバーだけを数え、兼務・代理の人は主な職制の方で数える。その月の給与 = 月末時点で効いている報酬の月収。入社日が月末より後の月・アーカイブした月より後は数えない。報酬の無い人＝グレード I などは 0。報酬の付いた人が 1 人もいなければ未登録）。人件費（法定福利費込み）= 月ごとに 給与 ×（1 ＋ welfare_pct）を足したもの、予算 = 人件費（込み）÷ labor_share_pct。会社別はその職制のログの時間の比（無いうちは担当表の月数の比）、月別は各月の人件費（込み）の比で割る、媒体費の預かり分は ratio と同じ（比率で出す予算も同じ）。比率で出す予算の月別も各月の人件費（込み）の比で割る（給与が未登録なら均等）。今の人件費から出した予算は、比率を決める元と、比べる数字・下の `shortOfLabor` に使う。どちらの期も一般比率と今の人件費からの予算を両方計算し、PL の「予算の出し方」に並べて差（今の人件費から − 一般比率）を出す。`labor` の期に比率も報酬も無ければ予算 0・画面に警告・目標の確定は拒否。予算は最低でも人件費（法定福利費込み）を持つ：使っている予算が人件費を下回れば、その額（`shortOfLabor`）を PL と全職制の一覧に警告として出す（予算の数字は変えない）。給与の合計と給与・法定福利費の内訳は管理者だけに出す。予算は全員に見せるので、予算から職制の給与の合計は推し量れる。これは受け入れている（予算の見え方をそろえて職制どうしをフェアに見せるため。職制は最終的に 3〜6 人にする予定）（管理 → 職制と単価 にも自動で出した期の給与の合計を出す）
- `internalSales`（社内売上）= receiver_shokusei_id がその職制で検収済みのタスクの order_amount 合計。`internalOrders`（社内外注）= 依頼元がその職制で、受け手が他職制の検収済みタスクの合計。依頼元は親タスクの受け手、親が無ければプロジェクトの職制（再依頼をした 2 次受けは、受けた額が社内売上・再依頼した額が社内外注になる）。未検収の発注は依頼元の「約束済み」。会社はプロジェクトの会社を引き継ぐ
- プロジェクトのお金の流れ（`projectOrderFlow`）：依頼 1 本ごとに何次受けか（元請け＝プロジェクトの職制が 1 次、1 段目の受け手が 2 次、再依頼の受け手が 3 次…）を付け、職制ごとに 受けた・頼んだ（検収済み／未検収）・人件費（承認済みログのコスト）・差し引き（受けた − 頼んだ − 人件費、検収済みだけ）を出す。中止した依頼は数えない
- 受け手職制のメンバーが社内外注タスクに書いたログは、受け手職制の人件費（work_logs.shokusei_id＝受け手）
- `laborCost`（人件費）= その職制として書かれた承認済みログの `logCost` の合計（1 行ずつ丸めてから足す。月別に分けても合計が一致する）
- **PL・台帳・財布の「実績」は承認済みのログだけで数える**（design.md §6）。未承認の時間は「未承認」として別に並べて見せる（数字が抜けて見えないように）
- 共通費の配賦：配り方（人数比）と額はまだ決めていない（design.md §14 の論点）。PL には行を出し、値は「未設定」とする
- 社外支出 = expenses（paid=使った、planned/committed=約束済み）。kind='media' は預かり分の実績として別枠
- PL = 収入(予算＋社内売上) − 支出(人件費＋社内外注＋社外支出) = 利益。会社別内訳も同じ式
- 財布 = 予算 / 使った / 約束済み / 使える残り = 予算 − 使った − 約束済み。人件費の約束済み = 直近 4 週の平均週コスト（ログの無い週は 0 円）× 期末までの残り週（見込み、と明記）
- 残業（`lib/pl/overtime.ts`）：人の月の残業 = 週の月曜がその月のログの「うち残業」の合計（承認済み・未承認とも。早めに気づけるように）。その月の 1 日に効いている勤務ルールの固定残業と比べ、残り（固定 − 残業）と超えたかを出す。ルールが無い月は判定しない。1 行のうち残業は 0 以上・0.5 刻み・その行の時間以下（`overtimeError`、DB の check 制約と同じ）
- プロジェクトの時間（`projectHoursSummary`）：使った時間・うち残業 = 承認済みのログ、未承認は別に出す。残業の比率 = うち残業 ÷ 使った時間（0 時間なら出さない）。消化率 = 使った時間 ÷ 予算時間（予算が未設定か 0 なら出さない）、残り = 予算 − 使った（超えたら負）。タスクの見込み合計は中止を除く
- KPI の内訳（`kpiBreakdown`）：中止を除いたタスクを 期待以上・期待どおり・届かず・未判定（KPI を書いて判定がまだ）で数える。達成率 =（期待以上 ＋ 期待どおり）÷ 判定済み（判定済みが 0 なら出さない）
- 月別（`lib/pl/monthly.ts`、職制 PL 雛形のスプレッドシートの形）：年度は 4 月始まり（上期 4〜9 月・下期 10〜翌 3 月）で、グループ各社の決算期が違ってもこの区切りで揃える。同じ行を期の 6 か月に分ける。予算 = 会社ごとの予算を担当表で担当している月に均等割り、社内売上・社内外注 = 検収日の月、人件費 = ログの週の月曜の月（その月のログのコストを足す）、社外支出 = 支払日（予定日）の月。月の合計は期の数字と必ず一致させる（端数は `allocate` で配る）。前年 = 開始日が 12 か月前の期の同じ月の実績、通期計 = もう片方の半期の期があるときだけ
- 月別の目標 = 「目標を確定」したときに `plan_snapshots.data.byMonth` に一緒に保存（version 2）。人件費の見込みは今日から期末までの日数で各月に割り、未検収のオーダーは締め切りの月（無ければ期の最後の月）、約束済みの社外支出は支払予定日の月。月別の合計が期の目標と合わない保存データは壊れているとみなして読まない。月別を持たない古い確定（version 1）は月の目標を空欄にする
- 個人の担った金額 = 職制のその会社での収入 × 本人のログ時間 / 職制のその会社のログ時間合計（§6）
- テスト：時給を全員 5,000 円・割増 1.25・法定福利費 0 に固定した時給の引き方を渡して、design.md §11 の PR メビウス分（予算 1,200 万、人件費 640 万、社内外注 320 万、社外 40 万 → 利益 200 万）、§16-1 の PR 職制（期初目標 利益 1,080 万）、§11-5 の担った金額 150 万 を再現

## 5. 画面とルート

全画面共通：左サイドバー（ホーム／ガント／カレンダー／ログ／台帳／PL／メンバー／職制 DB 一覧／管理）。ホームは自分のページ（`/<handle>`）を開く。権限で見えない項目は出さない。

| ルート | 中身 |
|---|---|
| `/login` | 名前を選んでパスワード |
| `/` | 自分のページ（`/<handle>`）へ送る。ページが無い人（メール未登録など）はここで同じ中身を出す |
| `/<handle>` | 人のページ。handle = メールの @ より前を小文字にしたもの（`sasaki-ta@…` → `/sasaki-ta`）。在籍中のメンバーにちょうど 1 人一致したときだけ開く。上から：プロフィール（名前・職制・グレード・入社日と勤続・前回の昇降格日・年齢・MBTI）→ 三人組（`lib/talent/trio.ts`。上長 1 人 ＋ その上長を上長にしていて in_trio の人たち。人数は 3 人に限らない。本人に（三人組に入っている）部下がいれば本人が長の組、上長がいて本人が三人組に入っていればその組、両方なら両方。本人は並べず、ほかの人の名前・主な職制・人のページへのリンクだけ（組の人数は本人を含めて出す）で、ページを見られる人なら誰でも見える。上長も部下もいなければ出さない）→ タレント（月収・年収と適用日・前回ボーナス（無ければ「-」。グレード I は月収・年収を明かさずボーナスも出ないので、月収・年収・前回ボーナスは一律「-」）、指標カード＝今期（半期）の値。月ごとの指標は半期の月をまとめる（回数・日数・時間は合計と月平均、％・点は平均）。compare_previous の指標（遅刻・残業）は前期と並べ、差は月平均どうしで出す。過去の値は全部残し、カードの「これまでの値」に畳む。グレードの履歴（適用月（年と月だけ）・グレード・そのグレードの期間の月収・年収（期間中に効き始めた報酬のうち最も新しいもの。無ければグレードの適用日に効いていた報酬。グレード I の行は一律「-」）・メモ）とボーナスの履歴（前回ボーナスが入っている報酬の行だけ。その適用日にグレード I だった行は出さない。列は期・支給月（年と月だけ）・ボーナス・メモ。ボーナスは期で表記し、報酬の行の適用日の直前に終わった半期のボーナスとみなす：12 月支給はその年の上期、6 月支給は前年の下期（`bonusPeriodKey`）。プロフィールの前回ボーナスにも期を添える））→ 上長メモ（見られる人だけ。日付・場面・事実で書く）→ ダッシュボード（下の段）。各項目は §3 の権限で出し分け、管理者として見ているときは入社日・生年月日・MBTI・グレード・報酬・指標の値をその場で入れられる（「入力・訂正する」の枠。まとまりごとに保存したら何が起きるかを添える：プロフィールは今の値を書き換え・空は消す、グレードと報酬は適用日ごとに履歴へ足す（グレードの間違えた行は履歴で消して入れ直す。報酬の行は「入力・訂正する」の枠の報酬の表の「直す」でその場で直す・「消す」で消す。グレード I だった行は金額を出さないので消すだけ）、指標は同じ期間を上書き（入れた値はカードの「これまでの値」で 1 つずつ値・メモを直す・消す。期間を変えるなら消して入れ直す）。グレード未登録なら選ぶまで空、グレード I のあいだは報酬を入れる欄を出さない。名前・職制・役割・上長・三人組は 管理 → メンバー へのリンク）。ダッシュボードは本人と、台帳を見られる人（その人のタスク・ログ・月別。承認待ち・受けたオーダー・財布は本人のときだけ） |
| ダッシュボード（`/<handle>` の下の段） | 今週の自分のタスク（締め切り順）・遅れ、今週のログ入力済み時間、今月の時間、今月の残業と固定残業（11 時間）までの残り（超えたら警告）、自分の今期の時間とコスト、自分のプロジェクト（主かメンバー：自分の時間・うち残業・自分のコスト・プロジェクトの消化率・KPI 達成）、月別（時間・うち残業・未承認・コスト・前年）、参加プロジェクトのステータス。合計の円を見られる職制（admin は全職制、chief/lead は自職制）の財布（予算・使った・約束済み・使える残り・今月の利益）と承認待ちログ数。コスト（円）は本人と管理者だけ |
| `/db/[code]` | 職制 DB。表（会社（ブランドがあれば「会社 / ブランド」。並べ替えは会社の並び → ブランドの並び）・名前・ステータス・メンバー・終了日・進捗・KGI・URL・予算時間・使った時間・消化率・残業比率・KPI 達成。円は出さない）／ボード（ステータス列）／ガント／カレンダー／受けたオーダー／メンバーのタブ。会社・ステータス・メンバーで絞り込み。新規作成（権限者のみ。アイコン（名前の左。任意）・名前・会社・ステータス・KGI・主。主の選択肢は上長 → ほかのメンバーの順で、作る人が上長ならその人、そうでなければ上長の先頭が既定）。メンバーのタブは所属メンバー（主な職制の人 → 兼務の人の順）：名前（人のページへ）・所属（主な職制／兼務）・役割・上長・グレード（メンバーには自分の行だけ）・入社日。全員が見てよい基本情報だけ（`/people` と同じ範囲） |
| `/p/[id]` | プロジェクトページ：名前の前のアイコン（押すと一覧から選ぶ・なしに戻せる。プロパティを編集できる人だけ。タスクのアイコンはタスクを持つ人だけ。アイコンは職制 DB の表・ボード・ガント・人のページ・受けたオーダーにも出る）→ プロパティ（ステータス・会社・ブランド（会社のアーカイブしていないブランドから選ぶ。任意。会社が未設定なら選べない）・職制・主・予算時間・メンバー・期間・KGI・測る時期・結果・URL・進捗）→ 時間と予算（使った時間（承認済み）/ 予算時間・消化率・残り・未承認、うち残業と比率・タスクの見込み合計、KPI の内訳と達成率・KGI と結果、コスト（合計の円を見られる人だけ）。メンバー別：主の印・使った時間・うち残業・未承認・コスト（人ごとの円を見られる行だけ。時給なしは「時給なし」）。メンバー別の行は合計の円を見られる人なら全員、そうでなければ台帳を見られる人だけ）→ 本文（BlockNote、自動保存）→ タスク表（担当・期間・KPI・見込み・実績時間・コスト（合計の円を見られる人だけ）・状態・判定・他職制への依頼。再依頼は親の行の下に字下げ。行ごとに 依頼元＝中身・金額・検収、受け手＝進行・再依頼 を編集できる。下の追加欄でタイトルを入れて足す。追加欄の左でアイコンも選べる）→ お金の流れ（依頼が 1 本でもあるとき：元請け → 2 次受け → 3 次受け の木と、職制ごとの受けた・頼んだ・人件費・差し引き（人件費と差し引きは合計の円を見られる人だけ）。職制名から各職制 PL へ）→ このプロジェクトのガント → 議事録 |
| `/p/[id]/m/[mid]` | 議事録ページ（本文 BlockNote、参加者、「決定事項をタスクにする」（候補ごとにアイコン・担当・締め切り）、「タスクとして追加」（アイコンも選べる）） |
| `/gantt` | 全体ガント：職制 → プロジェクト → タスクの階層、日／週／月の拡大、今日線、祝日の色、絞り込み。バーのドラッグで期間変更（権限者のみ、サーバで再判定） |
| `/calendar` | 月表示：タスクの締め切り・議事録・プロジェクトの終了日 |
| `/log` | 週を選び、行で入力（仕事・タスクは選択肢、時間 0.5 刻み、うち残業（0.5 刻み・時間以下、空欄は 0）、やったこと 1 行、成果物リンク、結果の数字）。自分の担当タスクから行を作るボタン。週合計と、その週の月曜の月の残業 / 固定残業・残り（超えたら警告）を表示。承認者には承認待ち一覧 |
| `/ledger` | 業務台帳（design.md §16-2 の形）：クライアント → 仕事（KGI → 結果）→ タスク（KPI）、締め切り → 完了、時間（見込み・うち残業）、コスト、判定。小計・半期合計。対象メンバーは権限内で選べる。コストの列は人ごとの円を見られる人（本人・管理者）だけ。CSV 出力（同じ範囲） |
| `/pl` | 職制 PL（§16-1 の形：項目・中身・期初（目標）・実績・差。合計の円を見られない人は、人件費・社内外注・社外支出・支出の計・利益を「—」にし、人件費の行に承認済みの時間を書く。時給なしのログがあれば警告）、月別（項目をタブで選び、月ごとの目標・実績・差・前年・前年差、半期計・通期計）、社内オーダーの明細（受けた＝社内売上・頼んだ＝社内外注を、相手の職制・案件・金額・検収日で。再依頼は印つき。見られない案件は名前を伏せる）、会社別内訳（合計の円を見られない人は予算・社内売上だけ）、財布 4 項目（合計の円を見られない人は予算・使った時間・未承認の時間）、社外支出の明細。月別のタブも合計の円を見られない人は収入側（収入の計・予算・社内売上）だけ。職制と期を選ぶ。CSV 出力（月別は雛形と同じ 項目 × 月ごとの目標・実績・前年 の並び）。明細を見られる職制が無い人は `/pl/all` へ |
| `/pl/all` | 全職制 PL の要約（全員）：職制ごとの予算・社内売上・人件費・利益・財布の残り・目標との差（人件費・利益・財布の残り・目標との差・理想との差は合計の円を見られる職制だけ円、ほかは人件費に承認済みの時間・残りは「—」）、職制どうしの依頼の流れ（依頼元 → 受け手、件数・検収済み・約束済み） |
| `/people` | メンバー一覧（全員）：名前・職制・グレード（メンバーには自分の行だけ）・入社日。名前から人のページへ |
| `/admin` | マスタ：期 / 職制と社内外注の単価 / 会社と売上予算（下に「ブランド・プロジェクト」の節：会社・名前・並び順・アーカイブの表と追加欄。並びは会社の並び → ブランドの並び順。会社の選択肢はアーカイブしていない会社。管理者だけ編集、職制長は閲覧だけ）/ 会社 × 職制の比率（期ごと。管理者・職制長が見られ、管理者だけが「今の人件費から比率を決める」を押せる。押すとその期の全職制（アーカイブ除く）について今の人件費からの予算を出し、比率（売上予算 0 の会社は固定額）にして、その期の行を全部置き換える（確認あり）。報酬が未登録・会社に分けられない職制は決めずに名前を出す。予算の出し方が「今の人件費から」の期だけ押せる。表は会社ごとの行に、売上予算・職制ごとの比率（% は小数 2 桁、固定額の会社は額）・会社の合計 %・グループ本体の負担（固定額）、最後の行に職制ごとの予算、上に決めた日時と人・全職制の予算の合計。新しい期を作ると今の期の比率を引き継ぐ）/ 業態比率 / 担当表 / メンバー（role・職制・兼務・上長・パスワード再設定）/ 勤務ルール（管理者だけ。適用開始日・始業・終業・休憩・固定残業・割増・夏期休暇・年末年始休暇の追加・編集・削除。適用開始日は 1 つずつ、最後の 1 行は消せない）/ タレント。メンバーのタブの下に台帳の CSV 取り込み：見出しは `name,email,role,is_admin,primary_shokusei,extra_shokusei,lead,hire_date,birth_date,mbti,grade,grade_effective_on,monthly_salary,annual_salary,last_bonus,salary_effective_on`。雛形は `/admin/members/csv`（在籍中の全員。入社日・生年月日・MBTI はタレントを入力できる人だけ埋め、グレード・報酬は空で出す）。行と人は、メールが同じ人 → メールが空で名前が同じ人（メールを足す）→ どちらも無ければ新しい人、の順で合わせる。新しい人は名前・メール・役割・主な職制が必須で、パスワードは使わない（Google でログイン）。役割は chief/lead/member か 職制長/上長/メンバー、職制はコードか名前、兼務は `;` 区切り、上長はメールか名前（同じ CSV の行も指せる）、兼務・上長は `-` で外す。空のセルは触らない（ただし last_bonus は報酬の行の一部で、報酬を入れる行で空なら「もらっていない」= null。報酬の無い行には入れられない。グレード I の行には入れられない）。「確かめる」で変わる中身を行ごとに出し、「取り込む」で 1 回のトランザクションで書く。1 行でも誤り（アーカイブ済みの人・職制、名前・メール・人のページの URL の重なり、自分を上長、管理者が 0 人になる等）があれば何も入れない。全体は master.edit、タレントの列は canEditTalent が要る。メンバーのメールは、@ より前が画面のルート名と同じもの・他のメンバーと同じものを保存できない（人のページの URL になるため）。タレントのタブはタレントを入力できる人だけ：指標の定義（追加・表示名・見られる範囲・前期と比べるか・並び順・アーカイブ）と CSV 取り込み（指標 `email,metric_key,period,value,note` / 基本情報 `email,hire_date,birth_date,mbti,grade,grade_effective_on,monthly_salary,annual_salary,last_bonus,salary_effective_on`。空のセルは触らない。1 行でも誤りがあれば何も入れず、行番号つきで誤りを返す。同じ人・同じ期間（適用日）は上書き） |

PL の「期初（目標）」列は、期初に保存したスナップショット（画面では「目標」と呼ぶ。コードと表の名前は plan のまま。`/pl` の「目標を確定」→ `plan_snapshots` テーブルに JSON 保存。押せるのは admin と自職制の chief。上書きは確認あり）。無ければ空欄。

## 6. 非機能

- フラットデザインの必須ルール（`--color-*`、背景の段差で区切る、border で構造を区切らない、Gen Interface JP、8px グリッド、superellipse）
- アイコンは Phosphor（`@phosphor-icons/react`、regular）
- `<title>` と `og:*`、`noindex,nofollow`
- BudouX は本文エディタ以外の説明文に適用（表・数字には適用しない）
- 金額は `toLocaleString('ja-JP')` で「1,200 万」形式も選べる共通フォーマッタ（`lib/format.ts`）
- 入力の検証はサーバ側で行い、未知の値は拒否（fail-closed）。外部文字列で Record を引くときは `Object.hasOwn`
