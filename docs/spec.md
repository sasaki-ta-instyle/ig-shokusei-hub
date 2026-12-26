# ig-shokusei-hub 仕様（正本）

職制 PL（`../ig-shokusei-pl/design.md`）を動かす社内アプリ。Notion の「cr/pr/ec/hr/pdt」DB の代わりに、職制ごとのプロジェクト DB → プロジェクトページ（本文・タスク・議事録）→ ガント → ダッシュボードを持ち、やったことログ → 業務台帳（工数・コスト）→ 職制 PL まで同じデータでつながる。

キーワード：**ページで書く / ログで数える / PL で見る**

## 0. 前提

- 公開：`https://app.instyle.group/ig-shokusei-hub/`（ConoHa、PM2 `app-ig-shokusei-hub`、PORT **3017**）
- ログインは env `AUTH_MODE` で切り替える（値なし・不明な値は起動エラー）
  - `password`：ログイン必須（全ページ・全 API）。例外は `/login`・`/api/auth/login`・`/api/auth/google/*`・`/api/health` と、ログインの代わりに秘密の値で通す 3 つ：`/api/calendar/feed/<token>`（iCal。URL のトークン）・`/onoff-form/<token>`（現場の入社情報フォームと送信。URL のトークンで受け付けるかを決める。§9）・`/api/cron/*`（定期実行。ヘッダの秘密の値。§10・§11）。公開ページから呼べる Server Action は、各 action が自分で権限を確かめる
  - `open`：パスワードなし。「表示する人」を選ぶと、そのメンバーの権限で動く（cookie `igsh_viewas`、無ければ admin）。試験公開はこちら
- DB：ConoHa Postgres（`pg` + Drizzle）。開発はローカル Postgres 16（`postgres://localhost:5432/ig_shokusei_hub`）
- デザイン：フラット（`../design-system/design-system_flat/design.md`）。設計ビューポート 1366×900
- 人件費は、ログを書いた人の実際の給与から出した時給と、個人インフラ（手当＝確定拠出・家賃補助・交通費、全員共通のツール＝1 人あたりの費用、その人のアカウント（席）に付く個人のツール）を時間あたりにした額で数える（§4）。残業はログの行ごとに「うち残業」として本人が書く（勤怠システムとはつながない）。前提：月収には固定残業代が入っている／休憩 1 時間／固定残業は全員 11 時間/月／残業の割増 1.25（給与分だけ）／法定福利費（期の率）は給与・家賃補助・交通費に掛け、確定拠出・1 人あたりの費用・個人のツールには掛けない
- ソフトの費用は付き先で分ける：その人のアカウント（席）に付くもの → 個人のツール（人件費。時間に応じて職制に付く）。チームで共有するもの（チームプラン・サーバ・共有アカウントなど）→ 職制インフラ（その職制の社外支出に毎月入る。人件費にも予算の元にも入れない）。全員共通の Google Workspace・Slack・Claude は 1 人あたりの費用
- グレード I（各社の社長。月収を明かさない）の人と、雇用区分が社員以外（アルバイト・派遣・業務委託）の人は、職制 PL では人件費に入れず、社員以外の人件費で持つ（社員以外の人は入退社で入れた時給・月額から主な職制に自動で入る。社長は社外支出に種類「派遣・業務委託・アルバイト・社長」で入れる）。ログは時間だけ数え、円は 0。社員以外の人も、労務が入退社の流れで登録すればメンバーとしてログを書ける
- 数字（比率・単価・予算）は初期値がすべて仮。画面のマスタ表示に「（数字は仮）」を出す

## 1. 用語

| 画面の言葉 | 中身 | design.md |
|---|---|---|
| 職制 | 機能別組織（CR / PR / EC・FC / 人事 / プロダクト …） | §3 |
| プロジェクト（仕事） | クライアントにとっての結果。KGI を持つ。主（KGI を持つ人）は基本その職制の上長（職制長・上長の役割か、だれかの上長になっている人）。メンバーは手で足し外しせず、主と自職制のタスクの担当で決まる（会社DB から受けた仮想プロジェクトは、会社DB の同じ職制の担当・関わる人も。§11）。完了したタスクの担当は最後までプロジェクトを見守るのでメンバーに残り、中止だけのタスクの担当は外れる。手伝ってもらうときはタスクを振り、ほかの職制にはオーダーで頼む | §6-1 |
| タスク | 仕事のための手段。KPI・締め切りを持つ。担当はメンバー（上長も含む）。自職制のタスクの担当はプロジェクトのメンバーになり、自分のタスクを進められる。他職制に頼むと社内外注（オーダー）で、担当は受け手の職制の人（プロジェクトのメンバーにはならない） | §5-1・§6-1 |
| ログ | 週 1 回書く「やったこと」と時間 | §6 |
| 台帳 | クライアント → 仕事 → タスクの工数・コスト一覧 | §6-2 |
| 時給 | 月収 ÷（月の所定時間 ＋ 固定残業 × 割増）。人件費はこれと、手当・1 人あたりの費用の時間あたりの額で数える | — |
| 手当 | 人ごとの月額：確定拠出（会社負担）・家賃補助・交通費。人件費に入る | — |
| 1 人あたりの費用 | 全員が使うツールなど（Google Workspace・Slack・Claude …）の 1 人あたりの月額。人件費に入る | — |
| 個人のツール | その人のアカウント（席）に付くツール（ChatGPT・ConoHa …）の月額。人ごとに足す。人件費に入る | — |
| 個人インフラ | 手当 ＋ 1 人あたりの費用 ＋ 個人のツール。人のページの「個人インフラ」の節 | — |
| 職制インフラ | チームで共有するツール（チームプラン・サーバ・共有アカウント …）の月額。その職制の社外支出に毎月入る | — |
| うち残業 | ログの時間のうち所定時間を超えた分。割増で数える | — |
| 予算時間 | プロジェクトに使ってよい時間。使った時間（承認済み）÷ 予算時間 = 消化率 | — |
| 社員以外の人件費 | 派遣・業務委託・アルバイト（雇用区分が社員以外）と社長（グレード I）の費用。社員以外の人は入退社で入れた時給・月額から主な職制に自動で入り、社長などは社外支出に種類「派遣・業務委託・アルバイト・社長」で入れる。PL では社外支出と分けた行にする。予算の元には入れない | — |
| 代行 | プロジェクトのテンプレートの 1 つ。グループ会社の業務を職制が代わりに持ち、その対価を職制の収入「代行売上」にする。数え方は 2 つ：会社の売上 × 率（経理・労務の代行。毎月、相手の会社の売上の実績 × 率）と、給与の負担（人事の人がメビウス・イルムスの業務に関わる分。毎月、その人の月収 × 負担の率を相手の会社が負担する） | — |
| 職制 PL / 財布 | 予算・社内売上・代行売上・人件費・社員以外の人件費・社内外注・社外支出 → 利益 / 使える残り | §4-5・§4-6 |

## 2. データモデル

すべて `db/schema.ts`（Drizzle）。id は serial。日時は timestamptz、日付は date、金額は integer（円）、時間は numeric(6,1)。

```
periods            id, code text unique ('2026H2'), label ('2026 下期'), start_date, end_date, is_current bool, budget_basis ('ratio'|'labor'), welfare_pct numeric (既定 15), labor_share_pct numeric (既定 50), goal_due_date date null (目標シートの入力期限。§8・§10)
shokusei           id, code text unique, name, color text (職制の色。"default" = 色なし、ほかは lib/org/colors.ts のキー。§12), sort_order, archived_at
shokusei_rates     id, shokusei_id→, period_id→, hourly_rate int  (unique shokusei×period。社内外注の単価：他の職制に頼むときの合意金額の初期値＝見込み時間 × 単価にだけ使う。人件費には使わない)
work_rules         id, effective_on date unique (適用開始日。次のルールの前日まで効く), start_time text 'HH:MM', end_time text 'HH:MM', break_minutes int,
                   fixed_overtime_hours numeric(5,1) (月の固定残業), overtime_premium numeric(4,2) (≥1), summer_leave_days int (年の夏期休暇),
                   year_end_from / year_end_to text 'MM-DD' (年末年始休暇。終わりを含む)
companies          id, name unique, business_type enum('cosme','food','apparel','consult','media','invest','other'), sort_order, task_sheet_id text null (会社DB に写すタスク表のスプレッドシート ID。§11), db_sort_order int default 0 (会社DB の並び。§11), db_viewer_shokusei_ids int[] default {} (会社DB を見られる職制。空 = 社員は全員。§11), db_default_shokusei_id → shokusei null (会社DB で職制の書かれていないプロジェクトの職制。§11), archived_at
brands             id, company_id→, name, sort_order, archived_at  (unique company×name。会社の下のブランド・プロジェクト。組織図の「会社/ブランド/プロジェクト」の 2 段目で、ブランドとプロジェクトは同じ段として扱う)
company_budgets    id, company_id→, period_id→, sales_budget int  (unique company×period)
company_sales_actuals id, company_id→, month date (月の 1 日), amount int (0 以上), created_by→members null, updated_at
                   (unique company×month。会社の月の売上の実績。代行（会社の売上 × 率）の元。行が無い月は未入力で、0 と入れた月とは別)
ratios             id, business_type, shokusei_id→, period_id→, ratio_pct numeric(5,2), media_pct numeric(5,2) default 0  (unique)
assignments        id, shokusei_id→, company_id→, period_id→, start_month int(1-6), end_month int(1-6)  (担当表。月は期の何か月目)
company_shokusei_ratios id, period_id→, shokusei_id→, company_id→, ratio_pct numeric(12,8) null, fixed_amount int null, decided_at timestamptz, decided_by→members null
                   (unique period×shokusei×company。会社 × 職制の比率：labor の期の予算 = 会社の売上予算 × ratio_pct ＋ fixed_amount。
                    ratio_pct と fixed_amount はどちらか一方だけ（check）、どちらも 0 以上。売上予算が 0 の会社は比率が出せないので fixed_amount＝グループ本体の負担)
members            id, name, email unique null, role enum('chief','lead','member'), is_admin bool, is_owner bool, can_create_project bool,
                   is_backoffice bool (「労務・総務」の印。入退社を使える。§3・§9), slack_user_id text null (毎朝の Slack DM の宛先。空なら送るときにメールで引いて覚える。§10), primary_shokusei_id→ null,
                   lead_member_id→members null (上長。承認・上長ラインもこれ。三人組とは別), password_hash, color, sort_order, hire_date date null (入社日。持ち主は入退社の社員で、ひも付いた社員の join_date の写し。§9), birth_date date null (生年月日), mbti text null (INTJ / INTJ-A の形), archived_at
member_shokusei    member_id→, shokusei_id→  (pk 両方。兼務)
sessions           id text pk, member_id→, created_at, last_seen_at, expires_at
projects           id, shokusei_id→, company_id→ null, brand_id→brands null (ブランド・プロジェクト。company_id の会社のものだけ), name, icon text null (アイコン。lib/item-icons.ts の一覧のキーだけ), status enum(下記), kgi text, kgi_measure_at date null, kgi_result text,
                   start_date date null, end_date date null, url text, progress_note text, body jsonb (BlockNote),
                   is_private bool, owner_member_id→ null (主。作った人が入り、プロパティで変えられる), budget_hours numeric(7,1) null (予算時間、0.5 刻み),
                   sort_order, created_by→, created_at, updated_at, archived_at,
                   sheet_pj_id text null (会社DB から受けた仮想プロジェクトの PJ ID。あれば company_id 必須。§11「職制DB とつなぐ」),
                   sheet_unlinked_at date null (会社DB との線が外れた日)
                   (unique company×sheet_pj_id：sheet_pj_id があって線が外れておらずアーカイブしていないものだけ)
project_members    project_id→, member_id→ (pk)
                   (決まりから導く表。手では書かない：主 ＋ 自職制のタスク（受け手なし・再依頼でない・中止でない。完了も含む）の担当
                    ＋ 仮想プロジェクトでは会社DB のその PJ ID のタスク（停止を除く）の担当・関わる人のうち主な職制が同じ社員。
                    決まりは lib/projects/members.ts、入れ替えは lib/projects/sync-members.ts の syncProjectMembers だけ。
                    主・タスクの作成／担当・状態・受け手の変更／削除・プロジェクトの職制の変更・会社DB の追いかけで呼ぶ)
project_agency     project_id→projects cascade (pk), basis enum('sales_pct','salary_share'), created_by→ null, created_at
                   (代行のプロジェクト。行がある＝代行。相手の会社は projects.company_id、数える期間は projects.start_date〜end_date)
project_agency_rates id, project_id→project_agency cascade, member_id→members null, effective_on date, rate_pct numeric(5,2) (0〜100), created_by→ null, created_at
                   (率の履歴。sales_pct は member_id = null で unique project×effective_on、salary_share はメンバーごとで unique project×member×effective_on。
                    その月の月末時点で効いている最新の行の率。やめるときは 0 の行を足す)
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
                   order_sent_at date null (返事待ちになった日＝頼んだ・頼み直した日。receiver_shokusei_id があるときだけ入る),
                   received_at date null (受け手が「受ける」とした日), returned_at date null・return_note text null
                   (受け手が「相談する」とした日とひとこと。相談中はひとこと必須。受けた日と相談した日は同時に入らない。検収は受けた日があるときだけ),
                   (返事の状態は lib/order-response.ts の orderResponseOf：受け手なし none／受けた日あり received／相談した日あり returned／どちらも無し pending。
                    依頼元が金額・受け手・締め切りを変えたら返事待ちに戻す。タイトル・本文・KPI だけの変更は戻さない。
                    返事はお金に関わらない：返事待ち・相談中でも中止するまで依頼元の約束済みに入り、PL の式は今までと同じ)
                   sheet_task_no text null (会社DB のタスクから来たオーダーの No.。§11「職制DB とつなぐ」),
                   sheet_changed_at date null (会社DB で変わって追いかけをやめた日。中止・検収済みのとき)
                   (unique project×sheet_task_no：sheet_task_no があって sheet_changed_at が空のものだけ)
                   sort_order, created_at, updated_at
project_proposals  id, shokusei_id→ (提案先の職制), company_id→ null, brand_id→ null, name, icon text null, kgi text null, budget_hours numeric(7,1) null (0 以上),
                   reason text (なぜやるか), proposed_by→members (提案した人), status enum('pending','approved','declined','withdrawn') default pending,
                   decided_by→members null, decided_at date null (始めた・見送りのときは必須), decline_reason text null (見送りのときは必須),
                   project_id→projects null (始めたときにできたプロジェクト。プロジェクトを消すと null), created_at, updated_at
                   (プロジェクトを作れないメンバーが「始めたい仕事」を自職制に出す。返事待ちのあいだは本人が直す・取り下げる。
                    「始める」は職制 DB の新規作成と同じ insertProject で作る：主・作った人は提案した人、提案した人はメンバー、ステータスは未着手、
                    中身は返事をする人がその場で整えられる。提案はプロジェクトではないので、プロジェクトの一覧・PL・ガント・通知のプロジェクトには出ない)
meetings           id, project_id→ null, title, held_at timestamptz, attendee_ids jsonb number[], body jsonb (BlockNote), created_by→, created_at, updated_at
work_logs          id, week_start date (月曜), member_id→, shokusei_id→, company_id→ null, project_id→ null, task_id→ null,
                   hours numeric(6,1) (0.5 刻み, >0), overtime_hours numeric(6,1) default 0 (うち残業。0.5 刻み、hours 以下),
                   description text not null, deliverable_url text, result_note text,
                   sheet_task_no text null (仮想プロジェクトのログで選んだ会社DB のタスクの No.。任意。project_id 必須),
                   approved_by→ null, approved_at null, created_at, updated_at
expenses           id, shokusei_id→, company_id→ null, project_id→ null, period_id→, kind enum('outsource','tool','equipment','media','other','staff'),
                   amount int, spent_on date, status enum('planned','committed','paid'), note
plan_snapshots     id, shokusei_id→, period_id→, data jsonb (PL 目標の行・会社別・月別 byMonth), created_by→, created_at  (unique shokusei×period)
grade_changes      id, member_id→ cascade, effective_on date, grade text (lib/talent/grades.ts の 25 グレード), note, created_by→, created_at
employment_changes id, member_id→ cascade, effective_on date, category enum('employee','part_time','dispatch','contractor') (社員・アルバイト・派遣・業務委託。社員でないものが社員以外), note, created_by→, created_at
staff_pays         id, member_id→ cascade, effective_on date, basis enum('hourly','monthly'), amount int ≥ 0 (円。0 = やめる), note, created_by→, created_at。unique(member_id, effective_on)。社員以外の人の時給・月額（§4 社員以外の人件費）
                   unique(member_id, effective_on)。その日の区分は effective_on ≤ その日で最新の行。行が無ければ社員
                   (unique member×effective_on。最初の行が初期グレード、以降が昇格・降格)
compensation_records id, member_id→ cascade, effective_on date, monthly_salary int, annual_salary int (円), last_bonus int null（前回ボーナス。もらっていない人は null、画面は「-」）, note, created_by→, created_at
                   (unique member×effective_on)
member_allowances  id, member_id→ cascade, effective_on date, dc_monthly int (確定拠出・会社負担), housing_monthly int (家賃補助), commute_monthly int (交通費), created_by→ null, created_at
                   (unique member×effective_on。いずれも 0 以上・既定 0。適用日から次の行の前日まで効く)
per_head_costs     id, name text, effective_on date, monthly_amount int (0 以上)
                   (unique name×effective_on。名前ごとに、その日に効いている最新の行の額。やめるときは 0 の行を足す。seed は入れない)
member_tools       id, member_id→ cascade, name text, effective_on date, monthly_amount int (0 以上), created_by→ null, created_at
                   (unique member×name×effective_on。個人のツール。名前ごとに、その日に効いている最新の行の額。やめるときは 0 の行)
shokusei_tools     id, shokusei_id→, name text, effective_on date, monthly_amount int (0 以上), created_by→ null, created_at
                   (unique shokusei×name×effective_on。職制インフラ。名前ごとに、その月の月末時点で効いている最新の行の額。やめるときは 0 の行)
talent_metrics     id, key text unique (^[a-z][a-z0-9_]*$), label, unit enum('percent','count','score','days','hours'),
                   granularity enum('month','half'), visibility enum('all','line','lead_only'), compare_previous bool (人のページで前期と並べる), sort_order, archived_at
talent_metric_values id, member_id→ cascade, metric_id→ cascade, period_key text, value numeric(10,2), note, entered_by→, updated_at
                   (unique member×metric×period_key。period_key は month = 'YYYY-MM'、half = 'YYYYH1'（4〜9 月）/ 'YYYYH2'（10〜翌 3 月）)
lead_notes         id, member_id→ cascade (誰についてか), author_id→, occurred_on date, scene text (40 字まで), fact text, created_at, updated_at
hr_*               入退社（§9）：hr_teams（担当区分）/ hr_team_members / hr_people（社員台帳。member_id→members null unique でメンバーとひも付け。アーカイブしていないメンバーにはちょうど 1 人。§9）/ hr_services（default_on_join＝入社のときに最初から選ぶ）/
                   hr_service_infra（インフラの名前 pk → サービス。名前ごとに 1 つ）/ hr_service_shokusei（主な職制で入社のときに選ぶ）/ hr_accounts /
                   hr_cases（入社・退職の手続き）/ hr_task_templates / hr_case_tasks / hr_account_sets / hr_audit_logs / hr_intake_links / hr_intake_submissions / hr_assets（貸与物）。列は docs/onoff.md と db/schema.ts
```

タレント（人の基本情報・グレード・報酬・指標・上長メモ）は人事のデータなので、このアプリの Postgres の外には出さない（iCal・PL / 台帳の CSV・外部サービスに載せない）。

- グレードは目標シート（`ig-goal-sheet` の `GRADE_TABLE`）と同じ 25 段（高い順に I, N, N', n, n', S … e'）。各グレードの目安の月給は、報酬を入れるときの初期値に使う。目安はグレード表の資料（`cpc.instyle.group/html/ig_grade-table_20261213.html#11` の「別紙 表 現行案」）の数字そのままで、適用日の年度（4 月始まり）の表で決まる。表は 2026.4〜2030.4 の 5 年度分で、それより前は 2026.4、後は 2030.4 の表を使う。年収の目安は月収の 12 倍で、画面では「月収 [年収]」と書く。表を変えるときは `lib/talent/grades.ts` の SALARY_TABLE だけを直す
- 現グレード = 適用日が今日以前で最も新しい行。前回の昇降格 = 前の行とグレードが変わった最後の行（同じグレードが続く行は変化ではない。未来の適用日は数えない）
- 指標は定義を 1 行足せば、人のページ・入力欄・CSV 取り込みにそのまま出る。key・単位・区切りは作ったあと変えない（入っている値と CSV の意味が変わるため）。値の範囲：percent 0〜100、count・days 0 以上の整数、score 0〜5（小数 2 桁まで）
- 上長メモは「日付・場面・事実」で書く。評価の言葉ではなく、見たこと・聞いたことを残す

業態（`business_type`。表示名と並びは `lib/master-labels.ts`、選択肢・比率の表の列・並べ替えはこの順）：`美容・ウェルネス`(cosme) / `飲食`(food) / `ファッション・ライフスタイル`(apparel) / `コンサル・クリエイティブ`(consult) / `メディア・教育・エンタメ`(media) / `投資`(invest) / `未分類`(other)。未分類は区分の決まっていない会社で、比率は 0%。

社外支出の種類（`expense_kind`。表示名は `app/pl/_lib/labels.ts`、選択肢は enum の定義順）：`外注`(outsource) / `ツール・サブスク`(tool) / `機材`(equipment) / `媒体費（預かり分）`(media) / `その他`(other) / `派遣・業務委託・アルバイト・社長`(staff)。社員以外（アルバイト・派遣・業務委託）の人の費用と社長（グレード I）の報酬は staff で入れる。種類ごとに PL のどの行に入るかは `lib/pl/expenses.ts` の `EXPENSE_LINE_OF_KIND`（全種類の Record）で決める：staff → 社員以外の人件費、media → 預かり分の別枠、それ以外 → 社外支出。知らない種類は投げる（社外支出に黙って入れない）。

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
- タレント指標の定義（visibility はすべて line。この順に並べる）：review_360 360度評価（score・half）/ overtime_hours 残業時間（hours・month、前期と比べる）/ late_count 遅刻回数（count・month、前期と比べる）/ flex_ticket_count フレックスチケットの使用回数・telework_ticket_count テレワークチケットの使用回数（ratio・month、前期と比べる。「使用/所持」の枚数を ◯/◯ で出す。所持はその月の 1 日のグレードでひと月の枚数が決まる：N 11 / n 10 / S 9 / s 8 / T 7 / t 6 / Y 5 / y 4 / L 3 / l 2 / E 1 / e 0（' 付きも同じ）、I は表に無いので出さない。lib/talent/tickets.ts）/ paid_leave_usage 有休消化率（ratio・year。「消化/付与」の日数を ◯/◯ で出す。年は人ごとの付与の年＝入社日の応当日（基準日）から 1 年で、期間キーは基準日の年。付与日数は入社日から付与表で出す：入社年 10 日（入社日に 5 日・半年後に 5 日）、勤続 1 年 11 日・2 年 12 日・3 年 14 日・4 年 16 日・5 年 18 日・6 年〜 20 日。有効期間は付与日から 2 年。値に分母を入れたときはそちらを優先する＝表と違う人のため。lib/talent/paid-leave.ts）。◯/◯ の分母の決まりは lib/talent/metric-totals.ts に指標キーごとにまとめる / thanks_sent_count ありがとうを送った回数・thanks_received_count ありがとうを貰った回数（count・month、前期と比べる。値はサンクスカードのシステムから出す）/ event_attendance イベントの出席率（percent・month。食事会も含める）。食事会の出席率（dinner_attendance）はイベントの出席率に含めたのでアーカイブ、お弁当の注文率（bento_order）はいったん隠すためアーカイブ（どちらもこれまでの値は残す）
- 予算・プロジェクトはサンプルを入れない（本番データと混ざるため）。テスト用 fixture は `db/fixtures.ts` に分け、開発 DB にだけ入れる（`pnpm fixtures`）。fixture は design.md §11・§16 の PR 職制の例を再現する

## 3. 権限（`lib/authz.ts` が唯一の判定場所）

実務の役割（members.role）：`chief`（職制長）/ `lead`（上長）/ `member`。管理者は役割とは別の印（members.is_admin、佐々木）で、管理者も実務では自分の役割で動く。代表（members.is_owner、西村さん）も役割とは別の印で、評価面談のために全員の人のページを見る：グレード・昇降格と年齢・報酬・指標・360度評価の結果・上長メモ・台帳と人ごとの円・プロジェクト（非公開も）。人のページの畳んだところ（グレード・年齢／タレント／個人インフラ）は最初から開いて出す。見るだけで、書く・承認する・マスタを変える・360の運用（r360.admin）には広げない。360度評価は R360_AUDIENCE=admin の間も開く（答えるのは組に入っている場合だけ）。判定は `lib/authz.ts` の isOwner。印は 管理 → メンバー で付ける。「プロジェクトを作れる」（members.can_create_project）も役割とは別の印で、役割がメンバーの人に効く。在籍する職制（主な職制と兼務）にプロジェクトを作れるようになるだけで、プロパティ編集・アーカイブ・閲覧の範囲はメンバーのまま。作った人はそのプロジェクトにアサインされる（主を上長にしても、自分が作ったものを見て直せるように）。新しい仕事を現場で立ち上げる人に、上長を待たずに入れ物を作らせるための印。代表のサイドバーは PL・メンバー・組織図だけ（職制 DB・会社 DB の一覧も出さない）で、`/` と自分のページはメンバー一覧（`/people`）へ送る。

下の表の admin 列は「管理者が管理者として見ているとき」。管理者はサイドバー下の「見え方」（cookie `igsh_view`、`lib/view-mode.ts`）で 職制長・上長・メンバー・代表・管理者 のどれで見るかを選ぶ（既定は自分の役割）。代表を選ぶと、代表と同じ形（役割はメンバー・職制と部下なし・代表の印）になり、代表に何が見えるかを確かめられる。職制長・上長・メンバーを選んでいる間は、その役割の列どおりの権限になる。差し替わるのは役割だけで、職制・兼務・部下・プロジェクトの主やメンバーは本人のもの（ほかの役割の画面を確かめるためのもの）。自分の役割と違う役割で見ているときは、切り替えの下に「〇〇の見え方で表示中」と出す。管理者でない人は切り替えられない（cookie を書き換えても自分の役割のまま）。

| 操作 | admin | chief | lead | member |
|---|---|---|---|---|
| マスタ編集（期・職制・社内外注の単価・会社・ブランド・予算・比率・担当表・メンバー・勤務ルール） | ◯ | ✕（閲覧） | ✕ | ✕ |
| プロジェクト作成（`project.create`） | 全職制 | 自職制 | 自職制 | ✕（「プロジェクトを作れる」の印がある人は自職制） |
| プロジェクトの提案（`proposal.create`。プロジェクトを作れない人が自職制に出す） | ✕ | ✕ | ✕ | 自職制（「プロジェクトを作れる」の印がある人は ✕。作ればよいので） |
| 提案に返事をする（`proposal.decide`：始める・見送る。始めるには `project.create` も要る） | 全職制 | 自職制 | 自職制 | ✕ |
| 提案を見る（`proposal.view`） | 全職制 | 自職制 | 自職制 | 自分が出したものだけ |
| 自分の提案を直す・取り下げる（`proposal.editOwn`。返事待ちのあいだだけ） | 自分の | 自分の | 自分の | 自分の |
| プロジェクトのプロパティ編集（会社・ブランドを含む。メンバーは主と担当で決まるので入力は無い） | 全職制 | 自職制 | 自職制 | ✕（「プロジェクトを作れる」の印がある人は、自職制で参加している（主かタスクの担当）プロジェクト） |
| プロジェクトのアーカイブ | 全職制 | 自職制 | 自職制 | ✕ |
| アーカイブしたプロジェクトの削除（`project.delete`） | 全職制 | 自職制 | ✕ | ✕ |
| アーカイブしたマスタ（職制・会社・ブランド・メンバー・タレントの指標）の削除（`archive.delete`） | ◯ | ◯（マスタは閲覧だけでも消せる） | ✕ | ✕ |
| プロジェクトの KGI・測る時期・KGI の結果の編集（`project.editKgi`） | 全職制 | 自職制＋主 | 自職制＋主 | 主のプロジェクト |
| プロジェクト本文・タスク・議事録の編集 | ◯ | 自職制＋参加 | 自職制＋参加 | 参加プロジェクト |
| プロジェクト閲覧 | 全部 | 自職制（非公開も）＋参加・タスク担当＋自職制がオーダー（再依頼も）を受けているもの | 自職制（非公開も）＋参加・タスク担当＋自職制がオーダーを受けているもの | 参加・タスク担当＋自職制の非公開以外（参加＝編集、自職制＝閲覧だけ。参加＝プロジェクトのメンバー＝主か自職制のタスクの担当） |
| ログ入力 | 自分 | 自分 | 自分 | 自分 |
| ログ承認（兼務先の職制の行＝ログの職制（仕事・タスクの持ち主の職制で決まる。`/log`）が書いた人の主な職制でない行は、上長ラインではなくその職制の職制長が承認する。兼務先の仕事の中身を見られるのはその職制の長のため。主な職制が無い人は上長ラインのまま） | 全員 | 自職制の上長と、上長のいないメンバー（chief が直属で見る人）の行と、自職制として書かれた兼務の人の行 | lead_member_id が自分のメンバーの、主な職制として書いた行 | ✕ |
| 自分のログを承認なしで実績に入れる（log.selfApprove。保存した時点で本人の承認済みになり、その行は自分で直せる・消せる） | 職制長のときだけ | ◯（自分の行） | ✕ | ✕ |
| 台帳（工数・コスト）閲覧 | 全員 | 自分＋自職制の上長＋上長のいないメンバー（メンバー全員の台帳までは見ない） | 部下＋自分 | 自分だけ |
| 合計の円（`cost.viewTotal`：プロジェクトのコスト合計・タスク表のコスト・お金の流れの人件費、職制 PL・全職制の要約・ダッシュボードの財布の、人件費と引き算で人件費が出る円） | ◯ | 自職制 | 自職制 | ✕（主のプロジェクトだけ◯） |
| 人ごとの円（`cost.viewByMember`：メンバー別のコスト、台帳・ホームのコスト） | 全員 | 自分 | 自分 | 自分 |
| 一人にかかっている金額（`cost.viewPersonTotal`：月収・手当・法定福利費・個人のツール・確定拠出と共通のツール・PL外のアカウントの月と年の合計。人のページの「かかっている金額」と職制 DB のメンバーのタブ） | 全員（自分は除く） | 主な職制が、自分が入っている職制（主な職制・兼務）の人（自分は除く） | ✕ | ✕ |
| 勤務ルールの編集 | ◯ | ✕ | ✕ | ✕ |
| 全職制 PL の要約（予算・社内売上・代行売上・時間。人件費・利益・財布の残り・目標との差と、給与の負担が入る職制の代行売上は `cost.viewTotal` の職制だけ）と職制どうしの依頼の流れ（`/pl/all`） | ◯ | ◯ | ◯ | ◯ |
| 職制 PL の明細（行ごと・会社別・約束済み） | 全職制 | 自職制 | 自職制 | 自職制 |
| PL の目標確定（`pl.confirmPlan`） | 全職制 | 自職制 | ✕ | ✕ |
| 社外支出の登録・職制インフラ（毎月）の入力（`expense.create`） | ◯ | 自職制 | ✕ | ✕ |
| 代行のプロジェクトの作成・率の履歴の閲覧と編集（`agency.manage`） | 全職制 | 自職制 | ✕ | ✕ |
| 頼まれた依頼に返事をする（`task.respondOrder`：受ける・相談する。相談はひとこと必須で返事待ちのときだけ） | ◯ | 受け手職制 | 受け手職制 | ✕ |
| 相談が返ってきた依頼をそのまま頼み直す（返事待ちに戻す）・中身を変えて頼み直す | 依頼元（下の「タスクの中止」と同じ人） | | | |
| タスクの検収（accepted_at。受け手が受けた依頼だけ） | ◯ | 依頼元職制 | 依頼元職制 | ✕ |
| 受けたオーダーの進行（期間・状態・見込み）と分担（受けた額を見込み時間の比で割り、一部を別の職制に頼む。分担は受けたあとだけ。頼み直した子も返事待ちから始まる） | ◯ | 受け手職制 | 受け手職制 | 受け手職制で担当の人 |
| 受けたオーダーの担当（個人）を決める（task.assignReceived）。頼む側は職制に頼み、人は選ばない | ◯ | 受け手職制 | | |
| タスクの中止（status=canceled） | 依頼元（1 段目はプロジェクトの本文・タスクを編集できる人、再依頼は親のオーダーを回す受け手）。受け手職制だけの人は中止できない。検収済みは中止できず、中止したものは検収できない | | | |
| 議事録の削除 | プロジェクトの本文・タスク・議事録を編集できる人（議事録から作ったタスクは残る） | | | |
| タレントの基本情報（名前・職制・入社日・MBTI） | ◯ | ◯ | ◯ | ◯ |
| 現グレード（`talent.viewGrade`：人のページ・`/people`・職制 DB のメンバーのタブ） | ◯ | ◯ | ◯ | 自分だけ |
| タレントの詳細（年齢と生年月日、昇降格の履歴、360、visibility=line の指標。`talent.viewDetail`） | 全員 | 自分＋部下（上長ラインをたどると自分に行き着く人） | 自分＋部下 | 自分だけ |
| 報酬（月収・年収・ボーナスと、グレードの履歴の月収・年収・ボーナスの履歴）と個人インフラ（手当・個人のツールの額と履歴）。`talent.viewCompensation` | 全員 | 自分＋部下 | 自分だけ | 自分だけ |
| 上長メモ・visibility=lead_only の指標を見る／メモを書く | 全員（自分についてのものは除く） | 自職制の全員（自分・ほかの職制長は除く） | 部下 | ✕ |
| 上長メモを直す・消す | ◯（見られるメモ） | 自分が書いたもの | 自分が書いたもの | ✕ |
| タレントの入力（入社日・生年月日・MBTI・グレード・報酬・指標の値と定義・CSV 取り込み（CSV の手当の列も）） | ◯ | ✕ | ✕ | ✕ |
| 個人インフラの入力（人のページの手当・個人のツール。`talent.editInfra`） | 全員 | 自分だけ | 自分だけ | 自分だけ |
| 1 人あたりの費用（管理 → 1 人あたりの費用。単価は給与ではないので職制長も見られる） | 編集 | 閲覧 | ✕ | ✕ |
| 360度評価に答える（`r360.answer`。自分に割り当てられた分だけ。管理者も他人の分は答えない） | 自分 | 自分 | 自分 | 自分 |
| 360度評価の結果を見る（`r360.viewResult`。タレントの詳細と同じ線。締めた期の点数だけ。回答中の期は自分だけ） | 全員 | 自分＋部下 | 自分＋部下 | 自分だけ |
| 360度評価の期の運用（作る・開く・締める・再計算して反映。`r360.admin`） | ◯ | ✕ | ✕ | ✕ |
| 目標シートを見る（`goal.view`。タレントの詳細と同じ線。§8） | 全員 | 自分＋部下 | 自分＋部下 | 自分だけ |
| 目標シートの本人の欄（`goal.editSelf`） | 自分 | 自分 | 自分 | 自分 |
| 目標シートの上長の欄（`goal.editLead`。上長ラインのうち見られる相手。本人は除く） | 全員 | 部下 | 部下 | ✕ |
| 目標シートの経営評価（`goal.editMgmt`。上長会で決めた値を入れる） | ◯ | ✕ | ✕ | ✕ |
| 目標シートの期を締める・締めを外す（`goal.closePeriod`） | ◯ | ✕ | ✕ | ✕ |
| 目標シートの一覧の CSV（`goal.exportCsv`。代表も） | ◯ | ✕ | ✕ | ✕ |
| 会社DB を見る（`company.view`。§11。代表は見られない。見られる職制を決めた会社DB は、その職制の人と管理者だけ。会社DB には書かない。外部の人は見てよい会社だけ、下の「外部」） | ◯ | ◯ | ◯ | ◯ |
| 会社DB のプロジェクトを職制DB で受ける（`company.linkProject`。§11「職制DB とつなぐ」。chief は会社DB でそのプロジェクトの職制になっている職制にいる人だけ。代表・外部の人は ✕） | ◯ | ◯ | ✕ | ✕ |
| 組織図を見る（`org.view`。§12。代表も見られる。読み込み元の設定・読み直しは master.edit。外部の人は ✕） | ◯ | ◯ | ◯ | ◯ |
| 入退社を使う（`onoff.use`：画面を見る・手順のチェック・手続き／社員／アカウント／貸与物の追加と変更・CSV）。chief・lead・member の列は「労務・総務」の印（members.is_backoffice）のある人だけ◯、印が無ければ ✕。代表は印があっても ✕ | ◯ | 印のある人 | 印のある人 | 印のある人 |
| 入退社の手順から職制ハブのメンバーを作る・アーカイブする（`onoff.registerMember`。`onoff.use` と同じ人。作るのは役割メンバー・管理者でない人だけ、アーカイブは管理者・代表・上長になっている人を除く） | ◯ | 印のある人 | 印のある人 | 印のある人 |
| 入退社の手順ひな形・担当区分と担当者・現場フォームのリンクの管理（`onoff.admin`） | ◯ | ✕ | ✕ | ✕ |

削除（`lib/archive-delete.ts`）：アーカイブしたものだけを消せる（プロジェクトはステータスがアーカイブのもの）。画面ではアーカイブがある表の行（管理 → 職制・会社・ブランド・メンバー・タレントの指標）とプロジェクトページの上に「削除」を出し、確認のあとに消す。元に戻せない。その行だけが持つ設定は一緒に消す：職制は社内外注の単価・業態比率・会社 × 職制の比率、会社は売上予算・会社 × 職制の比率・売上の実績（どれも 0 のときだけ。0 でない期・月があれば消さない）、メンバーは報酬・グレード・手当・個人のツール・指標の値・上長メモ・兼務・三人組の顔ぶれ、指標はその値、プロジェクトはタスク・メンバー・本文・議事録・代行と率の履歴。ほかの記録から使われているもの（ログ・社外支出・プロジェクト・担当表・確定した目標・上長になっている人・360度評価など）は消さず、何で使われているかを出す。判定は DB の外部キーで行う（表が増えても漏れない）。自分は消せない。サイドバーの職制の操作はアーカイブ（消すのは 管理 → 職制）。

円の出し分け：時間（使った時間・残業・消化率）は見られる人全員に出し、円だけを権限で分ける。人ごとの円は本人と管理者だけで、上長・職制長が部下の台帳を見ても時間だけ。例外は一人にかかっている金額（`cost.viewPersonTotal`）で、職制長は主な職制が同じ人の分を見る（職制の人にかかるお金を職制長が判断できるようにするため。この権限がある人は自分の分も見る。上長・メンバー・代表の見え方には出さず、AUTH_MODE=open では誰にも出さない）。中身は今日の時点の月額で、月収（グレード I・社員以外は 0 にして理由を出す。報酬が未登録も 0 で理由を出す）・手当（家賃補助・交通費）・法定福利費（（月収＋手当）× 今日を含む期の率、月ごとに四捨五入。期が無ければ 0 で理由を出す）・個人のツール・確定拠出と共通のツール（1 人あたりの費用）・PL外のアカウント（入退社の社員台帳でその人にひも付いた利用中のアカウントのうち、使っているサービスで職制ハブのインフラの名前が 1 つも付いていないもの（SmartHR・ジンジャーなど）。サービスの 1 アカウントあたりの月額をアカウントごとに足す。月額が未登録のサービスは 0 で数えて理由を出す。人数によらない月額は一人に割り振れないので入れない）。年は月額の 12 か月分に、直近 1 年（今日から 1 年以内）に支給したボーナス（報酬の行の前回ボーナス。その日にグレード I の行は除く）とその法定福利費を足す。計算は `lib/pl/person-cost.ts`、読み込みは `lib/pl/queries.ts` の loadPersonCosts（見られる人の分だけ読む）。プロジェクトの主は、他の職制のプロジェクトでも、そのプロジェクトの合計の円を見る（別のプロジェクトには広がらない）。職制 PL を見られても合計の円を見られない人には、人件費・社員以外の人件費そのものに加えて、引き算で人件費が出てしまう円（社内外注・社外支出・支出の計・利益、月別のそれらの項目、会社別の使い道と残り・目標の残りと差、財布の使った・約束済み・使える残り、予算の出し方の「今の人件費から」と差、全職制の要約の利益・財布の残り・目標との差、ダッシュボードの財布）を出さず、収入側の円（予算・社内売上・代行売上・収入の計）と承認済み・未承認の時間を出す。代行売上のうち給与の負担（salary_share）は人の月収から出る額なので、その職制に給与の負担の代行のプロジェクトがある（どの期でも）か、確定した目標に給与の負担が入っているときは、代行売上と、引き算で代行売上が出る収入の計も合計の円を見られる人だけに出す（`lib/pl/queries.ts` の loadAgencyLaborDerived。期で分けないのは、前年・通期の列から別の期の額が出ないようにするため）。代行の明細の行ごとの円も、給与の負担は合計の円を見られる人だけ。代行の率と負担するメンバーは、会社の売上・人の給与を推し量れるので、管理者とその職制の職制長だけに出す（`agency.manage`）。予算は、予算の出し方（一般比率／今の人件費から）にかかわらず職制のメンバー全員に出す（今の人件費から出す期は予算から職制の人件費の合計の目安が分かるが、自分たちの予算を全員が知っていることを優先する）。予算が人件費を下回っていることは額を出さずに伝える。クライアント（会社）の売上予算と売上の実績はグループの未公開の財務情報なので、管理者と職制長だけに出す（管理 → 会社と売上予算。職制長は閲覧だけ）。上長・メンバーには、そこから出した職制の予算額・代行売上（会社別の内訳を含む）だけを出し、会社の売上予算・売上の実績そのものは画面・CSV のどこにも出さない。どの円を伏せるかは `app/pl/_lib/visibility.ts` の 1 か所で決め、画面・CSV・ダッシュボードはそれに従う（知らない項目は出さない）。社内オーダーの明細と依頼の流れ、社外支出の明細は、合意・支払の額で給与ではないので見られる人全員に出す。ただし社外支出の明細のうち種類「派遣・業務委託・アルバイト・社長」の行は人の報酬なので、合計の円を見られる人だけに出す（ほかの人には行を出さず、職制長・上長が見られることだけを書く）。円を伏せた画面は CSV も同じ範囲にする。

タレントの詳細（メンバーの数値）は「本人＋上長ライン（上長 → 職制長）」。職制長が見るのは部下だけで、部下は上長ラインをたどると職制長に行き着く人（直属と、部下の上長の下の人）。同じ職制でも上長ラインがつながっていない人の数値は見ない。報酬は管理者・本人・職制長（部下だけ）に絞り、上長には出さない。上長メモは数値ではないので、職制長は今までどおり自職制の全員（ほかの職制長を除く）について見る・書く。上長メモは上長ラインだけで、**本人には見せない（管理者が自分のページを見ても出さない）**。指標の visibility は all → 基本情報、line → 詳細、lead_only → 上長メモ と同じ範囲で見せる。

AUTH_MODE=open では誰でも「表示する人」を選べて本人確認が無いため、タレントは**基本情報だけ**を出し、詳細・上長メモ・入力はすべて閉じる（`lib/talent/access.ts` が `can()` に重ねる。画面・取得・保存のすべてがここを通る）。見せない項目は DB から読まない（読んでから隠さない）。

「自職制」= primary_shokusei_id ＋ member_shokusei。判定は `can(actor, action, resource)` 形式で `Record<Action, (…) => boolean>` に網羅。拒否は 403 を返す（画面の非表示は見た目だけ）。

### 外部（外部コンサル・派遣・業務委託）

社内のアカウントを持たない人に、関わっている仕事の進み具合だけを見せるための区分。社員の画面・数字・通知には入らず、外部の人からは自分が関わるプロジェクトとタスクしか見えない。

- データ：`members.is_external`（印）と `members.external_expires_on`（有効期限 'YYYY-MM-DD'、この日まで。null = 期限なし）。見てよい範囲は `external_access`（1 行 = 職制DB 1 つか会社DB 1 つ。どちらか 1 つだけ入る）。DB の制約で、外部の人は役割メンバー・管理者／代表／労務・総務／プロジェクトを作れるの印なし、社員は有効期限なし。外部の人は社員の台帳（`hr_people`）に置かない（`members_have_person` は外部の人を数えない）
- 登録：管理 → メンバー で「外部」の印を付け、ログインに使う Google アカウントのメール（社外のドメインでよい）・有効期限・見てよい職制DB と会社DB（複数）を選ぶ。外部の人は主な職制・兼務・上長を持てず、誰の上長にもなれない（`lib/members/identity.ts` の externalMemberError）
- ログイン：Google では、メールが社内のドメイン（GOOGLE_ALLOWED_DOMAIN）でなければ、そのメールの外部の人（アーカイブしていない・有効期限内）に 1 人だけ一致したときだけ通す。ほかは今までどおり断る（`lib/external.ts` の decideGoogleLogin）。パスワードのモードでも同じ範囲になる。期限を過ぎると、ログイン中のセッションも次の操作から通さない（`lib/auth.ts` の loginableMembers・`lib/session.ts` の loadActor）
- 権限：`can()` は外部の人を `RULES` ではなく `EXTERNAL_RULES` だけで判定し、表にない操作はすべて拒否する。許すのは次の 2 つだけで、どちらも見るだけ
  - `project.view`：見てよい職制DB のプロジェクトで、本人がメンバーかタスクの担当のもの。非公開のプロジェクトはメンバーでも見せない。タスクは、メンバーならそのプロジェクトのタスク全部、担当だけなら自分のタスクだけ
  - `company.view`：見てよい会社の会社DB。出すのは本人が責任者のプロジェクト（とそのタスク）と、本人が担当・作業に関わる人のタスク（とそのプロジェクト）
- 入口：ページ・API・サーバアクションの入口（`requireActorPage` / `requireActor`）は外部の人を 403 で止める。入れるのはホーム（`/`）・職制DB（`/db/[code]`）・プロジェクト（`/p/[id]`）・会社DB（`/company/[id]`）の 4 つだけで、外部の人には読むだけの専用の表（`app/_components/external/`、データは `lib/external-data.ts`）を出す。お金（合意金額・単価・コスト・予算）・時間（予算時間・見込み時間・ログ）・本文・議事録・提案・スプレッドシートへのリンク・編集の部品は出さず、画面に渡す形にも入れない。見られないプロジェクト・会社・職制は 404
- 見えないもの：PL・台帳・360度評価・目標シート・入退社・組織図・メンバー一覧・人のページ（自分のも持たない）・管理・カレンダー（購読の URL も）・ガント・ログ
- 社員の画面：メンバー一覧・人のページ・360度評価の三人組・目標シート・PL・台帳・人件費・入退社の候補・組織図のひも付け・主の候補には外部の人を入れない（`lib/members/scope.ts` の activeEmployees / employeesOnly）。プロジェクトのメンバー・自職制のタスクの担当には、見てよい職制DB にそのプロジェクトの職制がある外部の人だけを選べ、名前の横に「外部」を出す（保存は `app/p/_lib/api.ts` の assertActiveMembers が同じ決まりで止める）。ガント（全体・職制DB・プロジェクト・会社DB）の担当（会社DB はプロジェクトの責任者も）の横にも同じ印を出し、担当・メンバーの絞り込み（全体ガント・職制DB・カレンダー・会社DB）の選択肢は「名前（外部）」にする（`lib/master-labels.ts` の nameWithExternal）。外部かどうかは `members.is_external` だけで決め、会社DB でメンバーに一致しない名前は外部扱いにしない。会社DB の名前の一致（§11）には外部の人も入る（会社のシートに外部の人の名前があれば、その人の行として扱う）
- 通知：外部の人には毎朝の通知を送らない（§10）

## 4. 計算（`lib/pl/*.ts`、純関数・DB 非依存、vitest で固定）

- `cost(hours, rate)` = hours × 社内外注の単価（職制×期）。社内外注の合意金額の初期値にだけ使う
- `splitByHours(total, hours)`（分担・上から割る）= 受けた額を見込み時間の比で割る。hours[0] は受けた職制の自分の分で、端数と残りを持つ。他は円未満切り捨て。見込みが全部 0 なら全額を自分の分。分担のときは検収済みの再依頼の額を先に引き、残りを、受けた職制の見込みと検収前の再依頼の見込みの比で割る（中止したものは 0 円で残す）。頼む側から出る額は変わらない
- 時給（`lib/pl/wage.ts`）= 月収 ÷（月の所定時間 ＋ 固定残業 × 割増）。月の所定時間 = 年度（4 月〜翌 3 月）の営業日 ×（終業 − 始業 − 休憩）÷ 12。営業日 = 土日・祝日・年末年始休暇を除いた平日 − 夏期休暇の日数。月収はその週（ログの週の月曜）に効いている報酬（compensation_records）、勤務ルールもその週に効いているもの。報酬が無い人は時給なし
- 時間あたりの上乗せ（`monthlyExtra` ÷ `extraHourlyOn`）=｛（家賃補助 ＋ 交通費）×（1 ＋ 法定福利費の率）＋ 確定拠出 ＋ 1 人あたりの費用の合計 ＋ 個人のツールの合計｝÷（月の所定時間 ＋ 固定残業時間）。手当はその週に効いている member_allowances の行、1 人あたりの費用・個人のツールは名前ごとにその週に効いている per_head_costs・member_tools の行の合計
- ログ 1 行のコスト（`logCost`）= {（時間 − うち残業）× 時給 ＋ うち残業 × 時給 × 割増}×（1 ＋ その週の期の法定福利費の率）＋ 時間 × 上乗せ（残業時間にも割増なしで掛ける）、円は最後に 1 回四捨五入。時給なしの行は 0 円として足さず、時間には入れ、`missingWage` を立てて画面に「時給なし」と出す（職制の単価で代わりに数えない）
- 経費で持つ人：その週（月曜）時点のグレード（grade_changes の effective_on ≤ 日付で最新）が I（`lib/talent/grades.ts` の payUndisclosed）の人と、その週（月曜）時点の雇用区分（employment_changes。行が無ければ社員）が社員以外の人は、時給の代わりに `EXPENSED` を返す。判定は `lib/pl/wage.ts` の isExpensedOn 1 つで、人件費の素（`monthlyPayroll`。月末時点で同じ判定の人は月収・手当・費用を数えない）も同じものを使う。この人のログは時間に入れ、円は 0、`missingWage` は立てない（入力漏れではない）。手当・1 人あたりの費用・個人のツールも足さない。費用は社外支出に種類 staff で入れ、PL の社員以外の人件費になる。職制 PL は人件費の時間のうち経費で持つ人の時間（`expensedHours`）を返し、人件費の行の注記と財布の下に出す
- `shokuseiBudget` = Σ 担当会社(売上予算 × 業態比率(職制) × 担当月数 / 6)。媒体費分（media_pct）は別枠「預かり分」として内訳に出し、利益に入れない
- 予算の出し方は期ごとに選ぶ（`periods.budget_basis`、design.md §4-8 の仮説）。`ratio` = 上の `shokuseiBudget`。`labor` = 会社 × 職制の比率（`lib/pl/company-ratio.ts`）：予算 = Σ round(会社の売上予算 × ratio_pct / 100) ＋ Σ fixed_amount（`companyRatioBudget`）。比率は期の中で変えないので、予算は会社の売上予算についてくる（売上予算が変わればその会社の分だけ比例して変わる。人を採っても予算は増えない）。比率は期初に今の人件費から決める（`decideCompanyRatios`）：`laborBudget` の会社別の額 ÷ その会社の売上予算 × 100 を小数 8 桁で丸めて保存し、売上予算が 0（未登録を含む）の会社は会社別の額をそのまま fixed_amount にする。決めた直後の予算は `laborBudget` と同じ（差は丸めで会社ごとに 1 円以内）。比率がまだ無い職制は `laborBudget` を仮に予算にし、PL に「比率が未確定」と出す。`laborBudget`（今の人件費から出した予算）：人件費の素は手で入れず、`lib/pl/payroll.ts` の `monthlyPayroll` が月ごとに出す（主な職制がその職制のメンバーだけを数え、兼務・代理の人は主な職制の方で数える。月末時点で効いている行を使う：給与 = 報酬の月収、allowance = 家賃補助 ＋ 交通費、unwelfared = 確定拠出 ＋ 1 人あたりの費用の合計 ＋ 個人のツールの合計。入社日が月末より後の月・アーカイブした月より後は数えない。月末時点でグレード I の人は月収・手当・費用・個人のツールとも数えない。報酬の無い人（I 以外）は月収 0 で、手当・1 人あたりの費用・個人のツールは足す。職制インフラは社外支出なので入れない。報酬の付いた人が 1 人もいなければ未登録＝この判定は月収だけで行う）。法定福利費は payroll では掛けず laborBudget で 1 回だけ掛ける：人件費（法定福利費込み）= 月ごとに（給与 ＋ allowance）×（1 ＋ welfare_pct）＋ unwelfared を足したもの、予算 = 人件費（込み）÷ labor_share_pct。会社別はその職制のログの時間の比（無いうちは担当表の月数の比）、月別は各月の人件費（込み）の比で割る、媒体費の預かり分は ratio と同じ（比率で出す予算も同じ）。比率で出す予算の月別も各月の人件費（込み）の比で割る（給与が未登録なら均等）。今の人件費から出した予算は、比率を決める元と、比べる数字・下の `shortOfLabor` に使う。どちらの期も一般比率と今の人件費からの予算を両方計算し、PL の「予算の出し方」に並べて差（今の人件費から − 一般比率）を出す。`labor` の期に比率も報酬も無ければ予算 0・画面に警告・目標の確定は拒否。予算は最低でも人件費（法定福利費込み）を持つ：使っている予算が人件費を下回れば、その額（`shortOfLabor`）を PL と全職制の一覧に警告として出す（予算の数字は変えない）。給与の合計と、給与・家賃補助と交通費・法定福利費・確定拠出と 1 人あたりの費用の内訳は管理者だけに出す。予算は全員に見せるので、予算から職制の給与の合計は推し量れる。これは受け入れている（予算の見え方をそろえて職制どうしをフェアに見せるため。職制は最終的に 3〜6 人にする予定）（管理 → 職制と単価 にも自動で出した期の給与の合計と、手当・1 人あたりの費用の合計を出す）
- `internalSales`（社内売上）= receiver_shokusei_id がその職制で検収済みのタスクの order_amount 合計。`internalOrders`（社内外注）= 依頼元がその職制で、受け手が他職制の検収済みタスクの合計。依頼元は親タスクの受け手、親が無ければプロジェクトの職制（再依頼をした 2 次受けは、受けた額が社内売上・再依頼した額が社内外注になる）。未検収の発注は依頼元の「約束済み」。会社はプロジェクトの会社を引き継ぐ
- プロジェクトのお金の流れ（`projectOrderFlow`）：依頼 1 本ごとに何次受けか（元請け＝プロジェクトの職制が 1 次、1 段目の受け手が 2 次、再依頼の受け手が 3 次…）を付け、職制ごとに 受けた・頼んだ（検収済み／未検収）・人件費（承認済みログのコスト）・差し引き（受けた − 頼んだ − 人件費、検収済みだけ）を出す。中止した依頼は数えない
- 受け手職制のメンバーが社内外注タスクに書いたログは、受け手職制の人件費（work_logs.shokusei_id＝受け手）
- `laborCost`（人件費）= その職制として書かれた承認済みログの `logCost` の合計（1 行ずつ丸めてから足す。月別に分けても合計が一致する）
- **PL・台帳・財布の「実績」は承認済みのログだけで数える**（design.md §6）。未承認の時間は「未承認」として別に並べて見せる（数字が抜けて見えないように）
- 共通費の配賦：配り方（人数比）と額はまだ決めていない（design.md §14 の論点）。PL には行を出し、値は「未設定」とする
- 社外支出 = expenses（paid=使った、planned/committed=約束済み）＋ 職制インフラ（毎月）。kind='media' は預かり分の実績として別枠、kind='staff' は社員以外の人件費
- 社員以外の人の時給・月額（`lib/pl/staff-pay.ts`）：主な職制がこの職制のメンバー（アーカイブ済みも）について、`staff_pays` から kind='staff' の行を作って社外支出の入力に足す（`staffPay: true`）。月額は期の各月の月末時点で効いている単価が月額ならその額（会社なし・支払日はその月の 1 日。今日を含む月までは paid、それより後は committed。入社日が月末より後・アーカイブした月より後は入れない）。時給は承認済みのログ（どの職制として書いたものでも）を週の月曜時点の単価で 時間 × 時給 にし、会社 × 月でまとめて丸める（paid。割増は掛けない）。どちらもその日の雇用区分が社員以外のときだけ。社員以外の期間なのに単価が無い人は入れず、PL に名前を出す（円を見られる人だけ）。費用を付ける職制は今の主な職制。記録・取り消しは入退社の社員ページ（`canSetEmployment`）と、入社の手順「職制ハブに登録する」（社員以外なら数え方と金額が必須。適用日は雇用区分の行と同じ）
- 社員以外の人件費 = expenses の kind='staff'（派遣・業務委託・アルバイト・社長）＋ 上の時給・月額から作った行。paid=使った、planned/committed=約束済み。財布（使った・約束済みの内訳 `staff`）・月別（支払日・支払予定日の月）・会社別・目標の確定はほかの社外支出と同じ扱いで、行だけを分ける。予算・`laborBudget`・`shortOfLabor`・会社 × 職制の比率の元には入れない（給与の合計は社員の報酬だけで出す）
- 職制インフラ（`lib/pl/shokusei-tools.ts`）：期の各月について、その月の月末時点で名前ごとに効いている shokusei_tools の額の合計を、社外支出の 1 行（種類 tool・会社なし・支払日はその月の 1 日）として PL の入力に足す（0 円の月は足さない）。今日を含む月までは使った（paid）、それより後の期内の月は約束済み（committed）。財布・月別（その月に置く）・会社別（会社なし）・目標の確定（約束済みの社外支出として）はほかの社外支出と同じ扱い。予算・laborBudget・会社 × 職制の比率の元には入れない。社外支出の行の注記に「うち職制インフラ（毎月）」の使った額を出す
- 代行売上（`lib/pl/agency.ts`）：職制の代行のプロジェクトごとに、期の月のうちプロジェクトの開始日〜終了日にかかる月（空は区切りなし）を数える。率はその月の月末時点で効いている行（率の行が無い月は数えない）。円未満は四捨五入
  - 会社の売上 × 率（sales_pct）：実績 = その月の会社の売上の実績（company_sales_actuals）× 率。実績が入っていない月は 0 円で、終わった月（今日の月より前）は「未入力の月」として PL と代行の明細に出す。目標 = 会社の期の売上予算を 6 か月に均等に割った額（`allocate`）× その月の率
  - 給与の負担（salary_share）：実績 = 負担するメンバーごとに、その月の月末時点の月収（compensation_records。手当・法定福利費は入れない）× 負担の率の合計。今日の月までの月だけ数える（職制インフラの「使った」と同じ区切り）。報酬が無い人・経費で持つ人（isExpensedOn）は 0 円で「月収が出ない人」として出す。目標 = 期の開始日の月収 × その月の率
  - 代行売上は予算・社内売上とは別の収入の行で、予算・`laborBudget`・会社 × 職制の比率の元にも財布（予算）にも入れない（社内売上と同じ）。会社別内訳では相手の会社に入れる。月別はその月に置く
- PL = 収入(予算＋社内売上＋代行売上) − 支出(人件費＋社員以外の人件費＋社内外注＋社外支出) = 利益。会社別内訳も同じ式
- 財布 = 予算 / 使った / 約束済み / 使える残り = 予算 − 使った − 約束済み。人件費の約束済み = 直近 4 週の平均週コスト（ログの無い週は 0 円）× 期末までの残り週（見込み、と明記）
- 残業（`lib/pl/overtime.ts`）：人の月の残業 = 週の月曜がその月のログの「うち残業」の合計（承認済み・未承認とも。早めに気づけるように）。その月の 1 日に効いている勤務ルールの固定残業と比べ、残り（固定 − 残業）と超えたかを出す。ルールが無い月は判定しない。1 行のうち残業は 0 以上・0.5 刻み・その行の時間以下（`overtimeError`、DB の check 制約と同じ）
- プロジェクトの時間（`projectHoursSummary`）：使った時間・うち残業 = 承認済みのログ、未承認は別に出す。残業の比率 = うち残業 ÷ 使った時間（0 時間なら出さない）。消化率 = 使った時間 ÷ 予算時間（予算が未設定か 0 なら出さない）、残り = 予算 − 使った（超えたら負）。タスクの見込み合計は中止を除く
- KPI の内訳（`kpiBreakdown`）：中止を除いたタスクを 期待以上・期待どおり・届かず・未判定（KPI を書いて判定がまだ）で数える。達成率 =（期待以上 ＋ 期待どおり）÷ 判定済み（判定済みが 0 なら出さない）
- 月別（`lib/pl/monthly.ts`、職制 PL 雛形のスプレッドシートの形）：年度は 4 月始まり（上期 4〜9 月・下期 10〜翌 3 月）で、グループ各社の決算期が違ってもこの区切りで揃える。同じ行を期の 6 か月に分ける。予算 = 会社ごとの予算を担当表で担当している月に均等割り、社内売上・社内外注 = 検収日の月、人件費 = ログの週の月曜の月（その月のログのコストを足す）、社員以外の人件費・社外支出 = 支払日（予定日）の月。月の合計は期の数字と必ず一致させる（端数は `allocate` で配る）。前年 = 開始日が 12 か月前の期の同じ月の実績、通期計 = もう片方の半期の期があるときだけ
- 月別の目標 = 「目標を確定」したときに `plan_snapshots.data.byMonth` に一緒に保存（version 4）。人件費の見込みは今日から期末までの日数で各月に割り、未検収のオーダーは締め切りの月（無ければ期の最後の月）、約束済みの社員以外の人件費・社外支出は支払予定日の月。月別の合計が期の目標と合わない保存データは壊れているとみなして読まない。月別を持たない確定（version 1）は月の目標を空欄にする
- 目標の形（`lib/pl/plan.ts`）：version 4 は代行売上（`agencySales`）の行と、目標に給与の負担が入っているか（`agencySalaryShare`）を持つ。version 3 までは代行売上を持たず、読むときは代行売上の目標を null にして「—」で出し、差を出さない（目標は代行売上の行ができる前に確定したため無い、と注記）。通期計の目標は、どちらかの半期が version 3 までなら代行売上を null にする。version 3 は社員以外の人件費（`staffLaborCost`）を行として持つ。version 1・2 は持たず、その分は社外支出の目標に入っている。読むときは社員以外の人件費の目標を作らず null にして「—」で出し、社外支出の目標は保存した額のまま出す。この 2 行は実績と比べても意味がないので差を出さず、注記で伝える（支出の計・利益は保存した行の和なので比べられる）。通期計の目標は、どちらかの半期が version 1・2 なら社員以外の人件費を null にする
- 個人の担った金額 = 職制のその会社での収入 × 本人のログ時間 / 職制のその会社のログ時間合計（§6）
- テスト：時給を全員 5,000 円・割増 1.25・法定福利費 0 に固定した時給の引き方を渡して、design.md §11 の PR メビウス分（予算 1,200 万、人件費 640 万、社内外注 320 万、社外 40 万 → 利益 200 万）、§16-1 の PR 職制（期初目標 利益 1,080 万）、§11-5 の担った金額 150 万 を再現

## 5. 画面とルート

全画面共通：左サイドバー（ホーム／ガント／カレンダー／ログ／台帳／PL／メンバー／入退社（`onoff.use` の人だけ）／職制 DB 一覧／会社 DB 一覧（タスク表のスプレッドシート ID が入っている会社のうち見られるもの。代表には出さない）／管理／使い方）。使い方は cpc のマニュアルへのリンクで、見え方に合わせて選ぶ（`lib/manual-links.ts`：管理者として見ている管理者は管理者向け、職制長・上長は leader、メンバーは member、管理者がほかの役割で見ているときは管理者向けも、`onoff.use` の人には入退社も。代表には出さない）。ホームは自分のページ（`/<handle>`）を開く。権限で見えない項目は出さない。

| ルート | 中身 |
|---|---|
| `/login` | 名前を選んでパスワード |
| `/` | 自分のページ（`/<handle>`）へ送る。ページが無い人（メール未登録など）はここで同じ中身を出す |
| `/<handle>` | 人のページ。handle = メールの @ より前を小文字にしたもの（`sasaki-ta@…` → `/sasaki-ta`）。在籍中のメンバーにちょうど 1 人一致したときだけ開く。上から：プロフィール（名前・職制・入社日と勤続・MBTI を出し、グレード・前回の昇降格日・年齢は「グレード・年齢」に畳んで見出しを押すと開く。畳んだ中も見られる人だけに出す）→ 三人組（管理者が 管理 → 360度評価 で組む組。360度評価もこの組で評価し合う（§7）。`lib/r360/groups.ts` の groupPeersOf。本人は並べず、同じ組の在籍中の人の名前・主な職制・人のページへのリンクだけ（説明文は付けない）で、ページを見られる人なら誰でも見える。組に入っていなければ出さない）→ タレント（タレントと個人インフラは既定で畳み、見出しを押すと開く（`app/[handle]/_components/Reveal.tsx`）。見出しの右に「すべて表示 / すべて隠す」を置き、畳んだところ（プロフィールのグレード・年齢も含む）を一度に開け閉めする（`app/[handle]/_components/RevealAll.tsx`。畳んだ節が無いページには出さない）。報酬や評価の数字が画面共有やのぞき見で出ないようにするためで、見られない人に読まないことは別に守る。月収・年収と適用日・前回ボーナス（無ければ「-」。グレード I は月収・年収を明かさずボーナスも出ないので、月収・年収・前回ボーナスは一律「-」）、指標カード＝今期（半期）の値。月ごとの指標は半期の月をまとめる（回数・日数・時間は合計と月平均、％・点は平均）。compare_previous の指標（遅刻・残業）は前期と並べ、差は月平均どうしで出す。過去の値は全部残し、カードの「これまでの値」に畳む。グレードの履歴（適用月（年と月だけ）・グレード・そのグレードの期間の月収・年収（期間中に効き始めた報酬のうち最も新しいもの。無ければグレードの適用日に効いていた報酬。グレード I の行は一律「-」）・メモ）とボーナスの履歴（前回ボーナスが入っている報酬の行だけ。その適用日にグレード I だった行は出さない。列は期・支給月（年と月だけ）・ボーナス・メモ。ボーナスは期で表記し、報酬の行の適用日の直前に終わった半期のボーナスとみなす：12 月支給はその年の上期、6 月支給は前年の下期（`bonusPeriodKey`）。プロフィールの前回ボーナスにも期を添える））→ 個人インフラ（見られる範囲は報酬と同じ。今の月額の合計（人件費に入る分。今日の時点で経費で持つ人（グレード I か雇用区分が社員以外。`isExpensedOn`）には「社長・社員以外（アルバイト・派遣・業務委託）は人件費ではなく経費で持つので、ここの額は PL に入りません」）と内訳、共通のツール（1 人あたりの費用の今効いている名前と月額。読み取りだけ、管理者には管理画面へのリンク）、個人のツール（名前・月額・適用日で足す。今効いている行に「やめる」＝今日で 0 円の行を足す、間違えた行は「消す」。チームで共有するものは職制 PL の「職制インフラ」へ、と添える）、手当（確定拠出・家賃補助・交通費を適用日ごとに足す。間違えた行は消して入れ直す。グレード I の人にも入れられるが PL の人件費には入らない）。入れられるのは本人と管理者（open モードでは誰も入れられない））→ かかっている金額（`cost.viewPersonTotal` の人だけ。既定で畳む。月の合計・年の合計と、内訳（月収・手当（家賃補助・交通費）・法定福利費・個人のツール・確定拠出と共通のツール・PL外のアカウント・直近 1 年のボーナス）の月額と年額、PL外のアカウントのサービスごとの数と月額、入っていないものの理由。中身は §3 の円の出し分け）→ 上長メモ（見られる人だけ。日付・場面・事実で書く）→ ダッシュボード（下の段）。各項目は §3 の権限で出し分け、管理者として見ているときは生年月日・MBTI・グレード・報酬・指標の値をその場で入れられる（「入力・訂正する」の枠。まとまりごとに保存したら何が起きるかを添える：プロフィールは今の値を書き換え・空は消す、グレードと報酬は適用日ごとに履歴へ足す（グレードの間違えた行は履歴で消して入れ直す。報酬の行は「入力・訂正する」の枠の報酬の表の「直す」でその場で直す・「消す」で消す。グレード I だった行は金額を出さないので消すだけ）、指標は同じ期間を上書き（入れた値はカードの「これまでの値」で 1 つずつ値・メモを直す・消す。期間を変えるなら消して入れ直す）。グレード未登録なら選ぶまで空、グレード I のあいだは報酬を入れる欄を出さない。名前・職制・役割・上長・三人組は 管理 → メンバー へのリンク、入社日・雇用区分は入退社の社員のページで直すと添える。プロフィールの保存は入社日を変えない（違う入社日が送られてきたら止める））。ダッシュボードは本人と、台帳を見られる人（その人のタスク・ログ・月別。承認待ち・受けたオーダー（返事の状態つき）・財布は本人のときだけ）。入退社（`onoff.use` の人だけ。社員台帳にひも付いている人のページだけ）：使っているアカウントと状態・貸している貸与物（利用中・利用予定・リース。`lib/onoff/assets.ts` の HELD_STATUSES）・入社と退職の手続き・入退社の社員ページへのリンク（`app/[handle]/_components/OnoffBlock.tsx`。見られない人には DB から読まない） |
| ダッシュボード（`/<handle>` の下の段） | 今週の自分のタスク（締め切り順）・遅れ、今週のログ入力済み時間、今月の時間、今月の残業と固定残業（11 時間）までの残り（超えたら警告）、自分の今期の時間とコスト、職制のプロジェクト（主かメンバー。名前の頭にプロジェクトの職制：自分の時間・うち残業・自分のコスト・プロジェクトの消化率・KPI 達成）、会社のプロジェクト（§11 の会社DB で責任者か、終わっていないタスクの担当・関わる人になっているもの。`company.view` の人に出す。会社・PJ ID・プロジェクト・役割（責任者／担当／関わる）・本人の担当で終わっていない数・うち期日切れ・いちばん近い期日・状態。完了・停止と「完了・停止」タブの行は数えず、完了・停止のプロジェクトは責任者でも出さない。押すと会社DB のタスクタブをその PJ と担当＝本人（担当が無ければ PJ だけ）で開く。無ければ見出しごと出さない。会社DB のタスクは担当タスクの一覧には混ぜない。`lib/sheets/member-projects.ts`）、月別（時間・うち残業・未承認・コスト・前年）、参加プロジェクトのステータス（名前の頭にプロジェクトの職制）。合計の円を見られる職制（admin は全職制、chief/lead は自職制）の財布（予算・使った・約束済み・使える残り・今月の利益）と承認待ちログ数。コスト（円）は本人と管理者だけ |
| `/db/[code]` | 職制 DB。表（会社（ブランドがあれば「会社 / ブランド」。並べ替えは会社の並び → ブランドの並び）・名前・ステータス・メンバー・終了日・進捗・KGI・URL・予算時間・使った時間・消化率・残業比率・KPI 達成。円は出さない）／ボード（ステータス列）／ガント／カレンダー／受けたオーダー／提案／メンバーのタブ。受けたオーダーのタブには「返事」の列（返事待ち・受けた・相談中の印。`task.respondOrder` の人には「受ける」と、返事待ちなら「相談する」（ひとことを書く））があり、受けた依頼の担当は「このオーダーの主」（決まっていなければ「担当が未定」）。提案のタブは `proposal.create` か `proposal.decide` の人と、この職制に提案を出したことがある人だけに出し、返事をする人には見出しに返事待ちの数を付ける：「プロジェクトを提案する」（`proposal.create`。名前・アイコン・なぜやるか（必須）・KGI・会社・ブランド・予算時間）と、見てよい提案の一覧（返事待ち → 始めた・見送り → 取り下げ。状態・名前・提案した人と日・なぜやるか・会社・KGI・予算時間。始めたものはできたプロジェクトへのリンク、見送りは理由）。返事待ちのあいだ、出した本人には「直す」「取り下げる」、返事をする人には「始める」（中身を整えてプロジェクトを作り、そのページへ移る）「見送る」（理由が必須）。会社・ステータス・メンバーで絞り込み。新規作成（権限者のみ。アイコン（名前の左。任意）・名前・会社・ステータス・KGI・主。主の選択肢は上長 → ほかのメンバーの順で、作る人が上長ならその人、そうでなければ上長の先頭が既定。`agency.manage` の人にはテンプレート「なし／代行」を出し、代行では会社（相手）が必須で、数え方・率（会社の売上 × 率）か職制のメンバー（主な職制・兼務）ごとの負担の率（給与の負担。1 人以上）・率の適用日（既定は今月の 1 日）・開始日・終了日（任意。プロジェクトの期間になる）を入れる）。メンバーのタブは所属メンバー（主な職制の人 → 兼務の人の順）：名前（人のページへ）・所属（主な職制／兼務）・役割・上長・グレード（メンバーには自分の行だけ）・入社日。全員が見てよい基本情報だけ（`/people` と同じ範囲）。その下に「かかっている金額」：主な職制がこの職制の人のうち `cost.viewPersonTotal` で見られる人の行（名前・月収・手当・法定福利費・個人のツール・確定拠出と共通のツール・PL外のアカウント・月の合計・年の合計。入っていないものの理由は名前の下）と合計行。見られる行が無ければ出さない。見られる人は自分の行も入り、合計にも入る |
| `/p/[id]` | プロジェクトページ：名前の前のアイコン（押すと一覧から選ぶ・なしに戻せる。プロパティを編集できる人だけ。タスクのアイコンはタスクを持つ人だけ。アイコンは職制 DB の表・ボード・ガント・人のページ・受けたオーダーにも出る）→ プロパティ（ステータス・会社・ブランド（会社のアーカイブしていないブランドから選ぶ。任意。会社が未設定なら選べない）・職制・主・予算時間・メンバー（主とタスクの担当で決まる。見るだけ）・期間・KGI・測る時期・結果・URL・進捗）→ 時間と予算（使った時間（承認済み）/ 予算時間・消化率・残り・未承認、うち残業と比率・タスクの見込み合計、KPI の内訳と達成率・KGI と結果、コスト（合計の円を見られる人だけ）。メンバー別：主の印・使った時間・うち残業・未承認・コスト（人ごとの円を見られる行だけ。時給なしは「時給なし」）。メンバー別の行は合計の円を見られる人なら全員、そうでなければ台帳を見られる人だけ）→ 代行（代行のプロジェクトだけ。数え方・相手の会社・数える期間は見られる人全員。`agency.manage` の人には、今の期の月ごとの代行売上（実績・目標。売上の実績が未入力の月は「未入力」、月収が出ない人の名前）と率の履歴（給与の負担はメンバーごと。適用日・率・消す）と率を足す欄（同じ相手・同じ適用日は上書き。やめるときは 0 % の行）。代行のプロジェクトは会社を外せず、職制も移せない）→ 本文（BlockNote、自動保存）→ タスク表（担当・期間・KPI・見込み・実績時間・コスト（合計の円を見られる人だけ）・状態・判定・他職制への依頼。再依頼は親の行の下に字下げ。行ごとに 依頼元＝中身・金額・検収、受け手＝進行・再依頼 を編集できる。依頼の行には返事の印（返事待ち・受けた・相談中と相談のひとこと）を出し、受け手の職制長・上長には「受ける」「相談する」、依頼元には相談中のとき「このまま頼み直す」を出す。検収と分担は受けたあとだけ。受けた依頼の担当は「このオーダーの主」。下の追加欄でタイトルを入れて足す。追加欄の左でアイコンも選べる）→ お金の流れ（依頼が 1 本でもあるとき：元請け → 2 次受け → 3 次受け の木と、職制ごとの受けた・頼んだ・人件費・差し引き（人件費と差し引きは合計の円を見られる人だけ）。職制名から各職制 PL へ）→ このプロジェクトのガント → 議事録 |
| `/p/[id]/m/[mid]` | 議事録ページ（本文 BlockNote、参加者、「決定事項をタスクにする」（候補ごとにアイコン・担当・締め切り）、「タスクとして追加」（アイコンも選べる）） |
| `/gantt` | 全体ガント：職制 → プロジェクト → タスクの階層、日／週／月の拡大、今日線、祝日の色、絞り込み、プロジェクトの並び（既定・開始日・終了日・会社・名前・ステータス。職制の中で並べ、人ごとに覚える `table_sorts` の `ganttProjects`。職制 DB のガントは表と同じ `dbProjects`）。バーのドラッグで期間変更（権限者のみ、サーバで再判定） |
| `/calendar` | 月表示：タスクの締め切り・議事録・プロジェクトの終了日 |
| `/log` | 週を選び、行で入力（行の職制は、仕事・タスクを付けたらその持ち主の職制（依頼のタスクは受け手、ほかはプロジェクトの職制）に決まり、書いた人がその職制にいなければ・仕事を付けなければ自分で選ぶ。兼務は横の依頼ではなく縦（上長ライン）が違うだけなので、その仕事の時間はその職制の人件費に入り、その職制の職制長が承認する。`lib/log/work-shokusei.ts`、画面とサーバーで同じ決まり。仕事・タスクは選択肢、時間 0.5 刻み、うち残業（0.5 刻み・時間以下、空欄は 0）、やったこと 1 行、成果物リンク、結果の数字）。自分の担当タスクから行を作るボタン。定例など毎回ある行のコピー：行ごとの「コピー」（同じ中身の下書きを足す）と「先週の行からコピー」（先週の行のうち今週まだ書いていないもの。時間・やったこと・成果物は写し、残業と結果の数字は空にする。今は選べない職制・仕事・タスクは外す）。どちらも保存するまで入らない。週合計 / 所定時間（`lib/capacity.ts`：休みでない平日 × その日に効いている勤務ルールの 1 日の所定時間（終業 − 始業 − 休憩）。休み = 祝日と年末年始休暇。法定の週 40 時間ではなく会社の所定労働時間で見て、超えた分を残業の目安として出す。ルールが無い日は仮に 8h）と、その週の月曜の月の残業 / 固定残業・残り（超えたら警告）を表示。承認者には承認待ち一覧 |
| `/ledger` | 業務台帳（design.md §16-2 の形）：クライアント → 仕事（KGI → 結果）→ タスク（KPI）、締め切り → 完了、時間（見込み・うち残業）、コスト、判定。小計・半期合計。対象メンバーは権限内で選べる。コストの列は人ごとの円を見られる人（本人・管理者）だけ。CSV 出力（同じ範囲） |
| `/pl` | 職制 PL（§16-1 の形：項目・中身・期初（目標）・実績・差。行は 予算・社内売上・代行売上（中身は「代行のプロジェクトの毎月の額」。未入力の月・代行が無いことを注記）・外部売上・収入の計 / 人件費・社員以外の人件費（中身は「派遣・業務委託・アルバイト・社長（支払済み）。社外支出の種類『派遣・業務委託・アルバイト・社長』で入れる」）・社内外注・社外支出・共通費の配賦・支出の計 / 職制の利益。合計の円を見られない人は、人件費・社員以外の人件費・社内外注・社外支出・支出の計・利益を「—」にし、人件費の行に承認済みの時間を書く。時給なしのログがあれば警告）、月別（項目をタブで選び、月ごとの目標・実績・差・前年・前年差、半期計・通期計）、社内オーダーの明細（受けた＝社内売上・頼んだ＝社内外注を、相手の職制・案件・金額・検収日で。再依頼は印つき。見られない案件は名前を伏せる）、代行売上の明細（代行のプロジェクトがある職制だけ。プロジェクト・相手の会社・数え方・月ごとの実績・実績の計・目標。売上の実績が未入力の月は「未入力」、給与の負担の円は合計の円を見られる人だけで、ほかは「—」。負担するメンバーの名前と月収が出ない人の名前は `agency.manage` の人だけ。見られない案件は名前を伏せる）、会社別内訳（合計の円を見られない人は予算・社内売上・代行売上だけ。給与の負担が入る職制は代行売上も伏せる）、財布 4 項目（使った・約束済みの内訳に社員以外の人件費。合計の円を見られない人は予算・使った時間・未承認の時間）、社外支出の明細（種類「派遣・業務委託・アルバイト・社長」の行は合計の円を見られる人だけ）、職制インフラ（毎月）（名前・適用日・月額・今効いているかの一覧、月の合計と期の合計。額は合計の円を見られる人だけ。社外支出を登録できる人は名前・月額・適用日で足し、「やめる」＝今日で 0 円の行を足す、「消す」＝間違えた行。その人のアカウントに付くものは人のページの個人のツールへ、と添える）。月別のタブも合計の円を見られない人は収入側（収入の計・予算・社内売上・代行売上。給与の負担が入る職制は収入の計・代行売上を除く）だけ。職制と期を選ぶ。CSV 出力（月別は雛形と同じ 項目 × 月ごとの目標・実績・前年 の並び）。明細を見られる職制が無い人は `/pl/all` へ |
| `/pl/all` | 全職制 PL の要約（全員）：職制ごとの予算・社内売上・代行売上（給与の負担が入る職制は合計の円を見られる職制だけ円、ほかは「—」）・人件費・利益・財布の残り・目標との差（人件費・利益・財布の残り・目標との差・理想との差は合計の円を見られる職制だけ円、ほかは人件費に承認済みの時間・残りは「—」）、職制どうしの依頼の流れ（依頼元 → 受け手、件数・検収済み・約束済み） |
| `/goals` | 目標シート（§8）：期を選び（`?period=`、無ければ今の期）、上長会の一覧（見られる人の記入・360度評価・昇格・ボーナス）と、その下に自分のその期のシート。管理者は期を締める・締めを外す。CSV 出力（管理者・代表） |
| `/goals/[memberId]` | その人の選んだ期（`?period=`、無ければ今の期）の目標シート（§8） |
| `/goals/csv` | 上長会の一覧の CSV（§8。`?period=`） |
| `/people` | メンバー一覧（全員）：名前・職制・グレード（メンバーには自分の行だけ）・入社日。名前から人のページへ |
| `/onoff` | 入退社（§9。`onoff.use` の人だけ、ほかは 403）：今週やること。進行中の手続きの未完了の手順を 期限切れ / 今週 / 来週 / 再来週以降 / 期日なし に分ける。誰の分か（`?who=`）：自分（自分が担当 ＋ 自分の担当区分で担当者未定）・担当区分ごと・担当者ごと・全員。更新が 30 日以内の契約。作るアカウントの件数（押すと一覧へ） |
| `/onoff/cases` `/onoff/cases/new` `/onoff/cases/[id]` | 入社・退職者（1 人 1 枚。種別と状態で絞る）・登録（`?kind=LEAVE&person=<社員 id>` で社員から退職を始める。入社でも職制ハブにいる人を選べ、作るアカウントは入社の既定（§9）にチェックを入れて理由を出す）・手続きのページ（手順のチェック・担当者・期日・メモ、職制ハブへの登録とアーカイブ、アカウント・貸与物・入力する情報・Jinjer 登録項目・基本情報・変更履歴） |
| `/onoff/cases/cr-sheet` | 名刺・マグネット（入社する人の名刺・マグネット・ポータル用の情報と関係する手順の期日） |
| `/onoff/intake` `/onoff/intake/[id]` | 入社情報の受付（現場のフォームから届いたもの。依頼リンクを作る・取り込む・取り込まない） |
| `/onoff/people` `/onoff/people/[id]` ほか | 社員台帳（在籍 / 退職 / すべて。一目の列：アカウント数・貸与物の数・職制ハブ・進行中の手続き）・社員のページ・追加・CSV |
| `/onoff/services` `/onoff/services/by-person` `/onoff/services/contracts` `/onoff/services/missing` `/onoff/services/[id]` ほか | アカウント（サービスごと・人ごと（職制ハブ・貸与物の数も並べる）・契約ごと・作るアカウント（§9））・サービスのページ（一覧・まとめて状態を変える・棚卸し・設定。設定に「入社のときに最初から選ぶ」・主な職制で選ぶ職制・職制ハブのインフラ）・CSV。社員のページは `?add=<サービス id>` でアカウントの追加をそのサービスで開く |
| `/onoff/assets` `/onoff/assets/[id]` ほか | 貸与物（貸与 / 保管 / 廃棄 / すべて × 種別）・返却・CSV |
| `/onoff/admin/templates` `/onoff/admin/teams` | 手順ひな形、担当区分と担当者・現場フォームのリンク（`onoff.admin`） |
| `/onoff-form/[token]` | 現場の入社情報フォーム（ログイン不要。使っている共通リンクか、依頼中・未処理の依頼リンクだけ受け付ける。ほかは 404） |
| `/api/onoff/...` | CSV の出力（`onoff.use`） |
| `/company/[id]` | 会社DB（§11）：会社のタスク表スプレッドシートの写し。プロジェクト（大分類ごと）／タスクのタブ。見るだけ |
| `/org` | 組織図（§12）：スプレッドシート「組織図」の写し。いちばん上 → 部門（色の帯・クライアント）→ 職制（サービス・人）を線でつないだツリー。見るだけ |
| `/api/cron/notify` | 毎朝の Slack DM（ヘッダの秘密の値で通す。§10） |
| `/api/cron/sheet-sync` | 会社DB の毎朝の読み込み（ヘッダの秘密の値で通す。§11） |
| `/admin` | マスタ：期（コード・表示名・開始日・終了日・今の期・目標シートの入力期限（任意。空 = 期限なし、実在しない日付は保存しない）・予算の出し方・率）/ 職制と社内外注の単価 / 会社と売上予算（下に「売上の実績（月ごと）」の節：選んでいる期の 6 か月 × 会社の表で、会社ごとに保存。空欄は未入力に戻す（0 と入れた月とは別）。アーカイブした会社は実績が入っている期だけ並べる。その下に「ブランド・プロジェクト」の節：会社・名前・並び順・アーカイブの表と追加欄。並びは会社の並び → ブランドの並び順。会社の選択肢はアーカイブしていない会社。管理者だけ編集、職制長は閲覧だけ）/ 会社 × 職制の比率（期ごと。管理者・職制長が見られ、管理者だけが「今の人件費から比率を決める」を押せる。押すとその期の全職制（アーカイブ除く）について今の人件費からの予算を出し、比率（売上予算 0 の会社は固定額）にして、その期の行を全部置き換える（確認あり）。報酬が未登録・会社に分けられない職制は決めずに名前を出す。予算の出し方が「今の人件費から」の期だけ押せる。表は会社ごとの行に、売上予算・職制ごとの比率（% は小数 2 桁、固定額の会社は額）・会社の合計 %・グループ本体の負担（固定額）、最後の行に職制ごとの予算、上に決めた日時と人・全職制の予算の合計。新しい期を作ると今の期の比率を引き継ぐ）/ 業態比率 / 担当表 / メンバー（名前・メール・role・職制・兼務・上長・パスワード再設定・管理者・代表・プロジェクトを作れる・労務・総務・Slack のユーザー ID・アーカイブ。名前・メールはここが持ち主で、保存すると入退社の社員にも写す。追加すると入退社の社員も作る（§9）。一覧の「雇用区分」に代表 → 社長（今日のグレードが I）→ 今日の雇用区分（社員・アルバイト・派遣・業務委託）の順で 1 つ出し（lib/master-labels の personKindLabel）、編集のモーダルの下に入社日・雇用区分と履歴を見るだけで出して、入退社の社員ページへのリンクを置く（直すのは社員ページ））/ 勤務ルール（管理者だけ。適用開始日・始業・終業・休憩・固定残業・割増・夏期休暇・年末年始休暇の追加・編集・削除。適用開始日は 1 つずつ、最後の 1 行は消せない）/ 1 人あたりの費用（名前・適用開始日・月額の追加・編集・削除。管理者だけ編集、職制長は閲覧。説明「全員に掛かるツールなどの月額。人件費に入り、ログの時間に応じて職制に付く。法定福利費は掛けない」と今日効いている合計）/ タレント。メンバーのタブの下に台帳の CSV 取り込み：見出しは `name,email,role,is_admin,primary_shokusei,extra_shokusei,lead,hire_date,birth_date,mbti,grade,grade_effective_on,monthly_salary,annual_salary,last_bonus,salary_effective_on,dc_monthly,housing_monthly,commute_monthly,allowance_effective_on`。雛形は `/admin/members/csv`（在籍中の全員。入社日・生年月日・MBTI はタレントを入力できる人だけ埋め、グレード・報酬・手当は空で出す）。手当（dc_monthly・housing_monthly・commute_monthly）は allowance_effective_on の日から効く行として足す（同じ人・同じ日は上書き）。3 つのうちどれかを入れたら適用日は必須、適用日だけは入れられない。空の手当のセルはその日に効いている今の額のまま（無ければ 0）。行と人は、メールが同じ人 → メールが空で名前が同じ人（メールを足す）→ どちらも無ければ新しい人、の順で合わせる。新しい人は名前・メール・役割・主な職制が必須で、パスワードは使わない（Google でログイン）。役割は chief/lead/member か 職制長/上長/メンバー、職制はコードか名前、兼務は `;` 区切り、上長はメールか名前（同じ CSV の行も指せる）、兼務・上長は `-` で外す。空のセルは触らない（ただし last_bonus は報酬の行の一部で、報酬を入れる行で空なら「もらっていない」= null。報酬の無い行には入れられない。グレード I の行には入れられない）。「確かめる」で変わる中身を行ごとに出し、「取り込む」で 1 回のトランザクションで書く。1 行でも誤り（アーカイブ済みの人・職制、名前・メール・人のページの URL の重なり、自分を上長、管理者が 0 人になる等）があれば何も入れない。全体は master.edit、タレントの列（入社日〜報酬・手当）は canEditTalent が要る。メンバーのメールは、@ より前が画面のルート名と同じもの・他のメンバーと同じものを保存できない（人のページの URL になるため）。タレントのタブはタレントを入力できる人だけ：指標の定義（追加・表示名・見られる範囲・前期と比べるか・並び順・アーカイブ）と CSV 取り込み（指標 `email,metric_key,period,value,note` / 基本情報 `email,hire_date,birth_date,mbti,grade,grade_effective_on,monthly_salary,annual_salary,last_bonus,salary_effective_on`。空のセルは触らない。hire_date は入退社の社員の入社日と同じ値か空だけ（違えば行の誤りとして止める。メンバー台帳の CSV も同じ。新しい人の hire_date は作る社員の入社日になる）。1 行でも誤りがあれば何も入れず、行番号つきで誤りを返す。同じ人・同じ期間（適用日）は上書き） |

PL の「期初（目標）」列は、期初に保存したスナップショット（画面では「目標」と呼ぶ。コードと表の名前は plan のまま。`/pl` の「目標を確定」→ `plan_snapshots` テーブルに JSON 保存。押せるのは admin と自職制の chief。上書きは確認あり）。無ければ空欄。

## 6. 非機能

- フラットデザインの必須ルール（`--color-*`、背景の段差で区切る、border で構造を区切らない、Gen Interface JP、8px グリッド、superellipse）
- アイコンは Phosphor（`@phosphor-icons/react`、regular）
- `<title>` と `og:*`、`noindex,nofollow`
- BudouX は本文エディタ以外の説明文に適用（表・数字には適用しない）
- 金額は `toLocaleString('ja-JP')` で「1,200 万」形式も選べる共通フォーマッタ（`lib/format.ts`）
- 入力の検証はサーバ側で行い、未知の値は拒否（fail-closed）。外部文字列で Record を引くときは `Object.hasOwn`

## 7. 360度評価（三人組）

管理者が組んだ三人組（基本 3 人）の相手と自分について、111 問に「はい／いいえ」で答える。結果は点数（合計と区分ごと）だけで、締めた後に本人・上長・職制長・管理者が見る。誰がどう答えたかは出さない。自由記述はこの 360 には無い（全社向けの 11 問の 360 で書く）。他者評価の平均はタレント指標 `review_360` に入り、人のページの指標と同じ場所で期ごとに並ぶ。別のアプリにせず、ログイン・メンバー・権限（`lib/authz.ts` ＋ `lib/talent/access.ts`）は職制ハブのものをそのまま使う。評価の組は上長ラインの三人組（`lib/talent/trio.ts`）とは別に持つ：上長ラインの組は人数が 3 人に限らず、上長が 2 つの組にまたがることもあるため、評価し合う相手は管理者が自由に組む。結果を見られる範囲は上長ラインのまま。

### 出す範囲

- env `R360_AUDIENCE`（`lib/r360/audience.ts`）。`admin` = 管理者（`is_admin`）・代表（`is_owner`）と env `R360_TESTERS` に書いたメンバーだけにサイドバー・回答・結果・人のページのブロックを出す（運用テスト中）。`all` = 全員（以下の権限のとおり）。無い・知らない値は `admin`
- env `R360_TESTERS` = 運用テストに加えるメンバーの id（`members.id`）のカンマ区切り。数字でないものは読まない。割り当ては三人組の全員に作るので、テストに入っていない人が答える側の割り当ては未提出のまま残り、その人の分の他者評価は数えない
- 出す範囲の外の人は、範囲の中の人の結果も見られない（上長・職制長でも）。範囲の中の人は、自分の結果と、締めた期の自分の部下の結果を見られる（以下の権限のとおり）
- 管理 → 360度評価 は値に関係なく管理者だけ
- `admin` の間は、締めても `review_360` に書かない。`review_360` はタレント指標として本人・上長ラインにも見えるので、テスト中の結果がそこから漏れないようにする。`all` にした後で「再計算して反映」を押して書く（`admin` の間は押しても止める）

### 設問

- 正本は `ig-360-questions/360度_設問111_v2.md`。`pnpm questions`（`scripts/build-questions.mjs`）で `lib/r360/questions.data.ts` を作り直す（手で直さない）。111 問・8 区分（15 / 14 / 14 / 18 / 17 / 14 / 10 / 9 問）。正本の自由記述の章は読まない
- 1 問ごとに「はいの目安」「観察のポイント」「攻略本」を持つ。点数 = 「はい」の数（0〜111）。区分ごとの小計は区分の問数が満点

### データ（すべて `r360_` で始まる。このアプリの Postgres の外に出さない）

```
r360_groups        id, created_at   (三人組。期をまたいで使う)
r360_group_members member_id→ cascade (PK。1 人が入れる組は 1 つ), group_id→ cascade
r360_cycles        id, name, period_key ('YYYYH1'|'YYYYH2'), status enum('draft','open','closed'), opened_at, closed_at, created_at
                   (回答中（open）の期は同時に 1 つまで)
r360_cycle_people  cycle_id→ cascade, member_id→   (PK cycle×member。その期に割り当てのある人)
r360_assignments   id, cycle_id→ cascade, rater_id→, ratee_id→, kind enum('self','peer'), submitted_at
                   (unique cycle×rater×ratee。kind=self ⇔ rater=ratee。rater・ratee はその期の r360_cycle_people にいる人)
r360_answers       id, assignment_id→ cascade, question_no 1..111, value 0|1   (unique assignment×question_no)
```

管理 → 全データを CSV で書き出す には r360 のテーブルを入れない（誰が誰をどう答えたかが分かるため）。結果の数字は `review_360` の値として書き出しに入る。

### 三人組（管理 → 360度評価 の「三人組」。`lib/r360/groups.ts`）

- 三人組はこの組だけ（上長ライン `lead_member_id` とは別。上長は承認・見られる範囲を決め、三人組は誰と評価し合うかと人のページの「三人組」を決める）

- 管理者が組む。基本 3 人、端数（中途入社など）のために 2〜4 人まで。1 人が入れる組は 1 つ。選べるのは在籍中のメンバー
- 期をまたいで使う（期ごとに組み直さない）。いつでも作る・組み替える・消すができる
- 回答中の期があるときに組を変えると、同じトランザクションでその期の割り当てを今の組にそろえる：足りない割り当てを足し（中途入社の人を組に入れれば、その期から答える・答えられる）、組から外れた割り当てのうち未提出のものを消す（途中の回答も消える）。提出済みは組から外れても残し、結果に入れる
- 組にいる人がアーカイブされたら、その人は割り当てを作るときに数えない（組の行は残り、管理画面で外せる）

### 割り当て（`lib/r360/plan.ts`）

- 期を開くと、その時点の三人組（在籍中の人だけ）で割り当てを作り、割り当てのある人を `r360_cycle_people` に入れる。組が 1 つも無ければ開かない
- P の相手 = 同じ組のほかの人
- 相手が 1 人以上いる人に自己評価（self）を 1 件、相手ごとに他者評価（peer）を 1 件。組に入っていない人・在籍が自分だけになった組の人には割り当てない

### 回答（`/360/answer/[assignmentId]`）

- 押すたびに 1 問ずつ保存する。111 問そろうと提出でき、提出した後と期を締めた後は読むだけ
- 保存・提出は SQL の条件（評価者本人・未提出・期が回答中）で守る（画面で隠すだけにしない）。値は 0 / 1 だけ（DB の check 制約）
- その条件を見るときに割り当ての行（FOR UPDATE）と期の行（FOR SHARE）を押さえる。提出・締めと同時に保存が来ても、相手の確定を待ってから最新の行で見直すので、提出後・締め後には書けない（締めの数字と回答がずれない）

### 結果

- 集計に入るのは提出済みの回答だけ。出すのは点数だけ：自己評価・他者評価の平均・差（他者 − 自己）と、区分ごとの自己と他者の平均。設問ごとの内訳（他者の「はい」の数など）はどこにも出さない（組は人数が少なく、誰が何と答えたかに近づくため）
- 回答中の期の結果は本人だけが見る。そのときも他者評価は出さず、自己評価だけ（提出のたびに変わる数字を見比べると、直前に出した人の点が分かるため）。上長・職制長・管理者には回答中の結果を出さない（管理者は 管理 → 360度評価 の進み具合だけ）
- 締めた期の点数は、本人・上長・職制長（部下だけ）・管理者が見る（`r360.viewResult`）
- 他者が 1 人のとき、他者が 2 人でうち 1 人が見ている本人（上長が部下の結果を見るなど）のときは、平均と区分から残りの人の合計と区分の小計が分かる。点数を出す以上これは受け入れている
- 人のページ（ホームも）に「三人組」として出す（§5 `/<handle>`）。ページを見られる人なら誰でも見える
- 人のページのタレントの節に、結果のある最新の期の「360度評価」ブロックを出す（見られる人だけ。見られない人には DB から読まない。本人以外には締めた期だけ）。`/360/results/[cycleId]/[memberId]` は同じ点数と、ほかの期への切り替え
- 見られる人は今の組織（上長ライン）で判定する（タレントの詳細と同じ）。三人組の相手は、組を見ても結果を見られない

### 締めと review_360（`lib/r360/data.ts` の closeCycle）

- 締めると（`R360_AUDIENCE=all` のとき）同じトランザクションで、提出済みの他者評価が 1 件以上ある人について `talent_metric_values` に書く：metric = `review_360`、period_key = 期の period_key、value = 他者評価の平均（小数 1 桁に四捨五入）、entered_by = 締めた管理者、note = 「360度評価 <期の名前>：他者 N 人の平均」。同じ人・同じ期の値があれば上書き
- `review_360` が無い・アーカイブされているときは締めずに止める（指標は自動で作らない）
- 締めた期は「再計算して反映」で同じ値を書き直せる

### 画面

| ルート | 中身 |
|---|---|
| `/360` | 回答中の期の自分の割り当て（相手・種類・回答数 / 111・状態・答える）と、自分の結果のある期の一覧。サイドバーの「360度評価」（全員） |
| `/360/answer/[assignmentId]` | 区分のタブ・はい／いいえ・はいの目安・観察のポイント・提出 |
| `/360/results/[cycleId]/[memberId]` | 点数（自己・他者の平均・差、区分ごと）とほかの期。見られない人・回答中の期を本人以外が開いたときは 403 |
| `/admin?tab=r360` | 期を作る（名前・期間）、開く・締める・再計算して反映、人ごとの進み具合（評価する分の提出・自己評価・他者からの提出）。`r360.admin` の人だけ |

AUTH_MODE=open では本人確認が無いため、回答・結果・運用をすべて閉じる（`lib/talent/access.ts` の canAnswerR360 / canViewR360 / canAdminR360）。`/360` と回答ページは「試験公開中は答えられません」と出す。

## 8. 目標シート

半期ごとに 1 人 1 枚書く目標シート。目標シート（ig-goal-sheet）の 4 つの章、個人目標・グレード表・昇格評価（昇格・昇給 採点シート）・ボーナス査定（ボーナス評価 採点シート）を職制ハブの中で書き、上長・管理者・代表が同じ画面で見る。別のアプリにせず、ログイン・メンバー・権限・グレードの記録は職制ハブのものを使う。共有 URL や端末への保存は持たず、記入はこのアプリの Postgres の外に出さない。

### 出す範囲

- env `GOAL_AUDIENCE`（`lib/goals/audience.ts`）。`admin` = 管理者（`is_admin`）と代表（`is_owner`）だけに出す（運用テスト中）。`all` = 全員（以下の権限のとおり）。無い・知らない値は `admin`
- サイドバーの「目標シート」（360度評価の下）は出す範囲の中の人に出す。代表のサイドバーは PL とメンバーだけなので出さず、代表は人のページのブロックから開く
- AUTH_MODE=open では本人確認が無いので、`/goals` は案内だけを出し、シートは開かない

### データ

- `goal_sheets`：`member_id`（メンバー。消すと一緒に消える）・`period_code`（`periods.code`、例 `2026H2`）・`data`（jsonb）・`updated_by`・`updated_at`。1 人 1 期 1 行（`member_id` × `period_code` で一意）
- `goal_period_closures`：`period_code`（主キー。`periods.code`）・`closed_by`（締めた管理者）・`closed_at`。行がある期は締めた期
- 入力期限：`periods.goal_due_date`（期で 1 つ。任意。管理 → 期で入れる）。期限までにシートを書いていない人に毎朝の通知で知らせる（§10）。期限の無い期は知らせない
- 期（`lib/goals/periods.ts`）：選べるのは始まった期（`start_date` ≦ 今日）・シートが 1 枚でもある期・今の期で、新しい順に並べ、今の期を最初に開く。書けるのは締めていない、かつ始まった期（`goalPeriodEditable`）。締めた期は本人・上長・管理者のだれも書けない。`?period=` は選べる期のコードだけを受け、知らない値・形の違う値・複数の指定は画面なら 404、CSV なら 400（今の期に黙って戻さない）
- `data` の形は `lib/goals/sheet.ts` の `normalizeGoalSheet` が決める。知らないキーは捨て、型・長さ（複数行 2,000 文字・リンク 500 文字）・範囲が合わない値は初期値に戻す。保存のときに 1 つでも当てはまれば保存しない
- SMART 目標の「つなぐ先」は `{ kind: "shokusei", shokuseiId }`（職制 PL）か `{ kind: "project", projectId }`（プロジェクト）か `null`（選ばない）。知らない kind・正の整数でない id・余計なキーは初期値（`null`）に戻す。数字そのものは保存せず、開くたびに今の値から出す
- 表紙（名前・職制・グレード・期）は保存しない。名前と職制はメンバー、グレードはグレードの履歴（`grade_changes`）の今の値、期は `periods` から出す
- ギャランティ・会社目標・部署目標は持たない

### 権限（`lib/authz.ts` の goal.* ＋ `lib/goals/access-rules.ts`）

- 見る（`goal.view`）：本人・代表・上長ライン（タレントの詳細と同じ。職制長は部下だけ、上長は直属だけ）
- 項目は 3 つの組に分ける（`lib/goals/sheet.ts` の `GOAL_FIELDS`。どの項目もちょうど 1 つの組に入る）
  - 本人の欄（`goal.editSelf`。本人だけ）：現在地の確認・SMART 個人目標・SL 理論とメモ・ハッピーエンド・グレード表の目安・所属部署の成長度・個人 KPI 達成度・育成・昇進循環・ボーナスの ④⑤ と ⑦〜⑩
  - 上長の欄（`goal.editLead`）：上長から西村さんへ・⑤ 直属上司評価（昇格）・⑥ 直属上司評価（ボーナス）。上長ラインのうちシートを見られる相手（本人は除く）と、管理者として見ている管理者
  - 経営評価（`goal.editMgmt`）：① VALUE評価を直した値と理由・⑦ 経営評価（昇格）・ボーナスの財務ゲート ①〜③（会社にお金と利益があるか）・⑪ 経営評価（ボーナス）。上長会で決めた値を、管理者として見ている管理者が入れる
  - ① VALUE評価のふだんの値（360度評価）はどの組でもない。シートに書かず、360度評価から出す（下の「① VALUE評価」）
  - 評価の対象かどうかと直属上司が不在かどうかもどの組でもない。シートに書かず、入社日と上長の登録から出す（下の「評価の対象と直属上司」）
- 代表はどの組も書かない（見るだけ）
- 期を締める・締めを外す（`goal.closePeriod`）：管理者として見ている管理者だけ。代表には出さない。確認のあとに締め、締めると全員の入力欄が消える。外すとまた書ける。締め・外しは期の行を押さえて行い、保存は同じ行を共有で押さえてから締めていないかを確かめ直すので、締めたあとに保存が通ることはない
- 一覧の CSV（`goal.exportCsv`）：管理者として見ている管理者と代表。ほかの人は 403
- 円（グレード表の月給・ボーナスの支給額）は `talent.viewCompensation` の人だけに出す。上長には出さない。ポイントは円ではないので、シートを見られる人に出す
- 保存（`app/goals/actions.ts` → `lib/goals/data.ts` の `saveGoalSheetFor`）：画面は入力をまるごと JSON と期のコードで送り、サーバはその期が書ける期か・書ける組を確かめ直して、その組の項目だけを今の値に重ねる。書けない項目を送っても値は変わらない。行を押さえてから重ねるので、本人と上長が同時に保存してもお互いの項目を消さない。書ける組が無ければ 403
- つなぐ先は本人の欄なので本人だけが書く。保存のとき、本人が選べないつなぐ先を新しく付けた行があれば保存しない（「目標 ◯ のつなぐ先は選べません」）。今の値と同じつなぐ先は、あとで選べなくなっていても（プロジェクトのアーカイブなど）そのまま残せる

### 章と計算（`lib/goals/score.ts`。目標シートの式と数のまま）

- 個人目標：① 現在地の確認（3 問）・② SMART 個人目標（3 つ。つなぐ先・S/M/A/R/T・備考）・③ SL 理論（S1〜S4 とメモ）・④ ハッピーエンド・⑤ 上長から西村さんへ
- グレード表：`lib/talent/grades.ts` の GRADES と目安の月給（今日の日付の表）を並べ、今のグレードの行を強調する。段の名前は目標シートのもの。目安の欄は I と、段ごとに大文字・小文字の 2 つ（' の付くグレードは付かない方と同じ欄）の 13
- 昇格評価：① VALUE 評価（360度評価が 111 問中 78 問以上がゲート）と ②〜⑦ のポイント。② 在籍期間は選ばず、入社日から出す（期の終わりの日に入社から 1 年たっていれば 1pt、たっていなければ 0pt。入社日が未登録なら 0pt と添える。`tenurePoint`）。保存はしないので、入社日を直せばシートの点も変わる。合計は ②〜⑦ の和で、ゲート通過かつ 11pt 以上なら昇格・昇給対象。① が 78 未満なら昇格不可、届かなければ「あと ◯pt」。① の値が無い（締めた 360度評価が無い・見ている人が見られない）ときは不可にも対象にもせず、11pt 以上なら「360度評価を締めると判定します」（一覧は「360待ち」）
- ボーナス査定：Phase 1（財務ゲート ①〜③、各 0/1）が 3 未満ならボーナス 0。通れば Phase 2（④〜⑪、各 0/1）を足した獲得ポイント × 11 万円。直属上司が不在なら ⑥ は 0、⑪ は重み 2 倍（`bonusScore` に不在かどうかを渡す）
- 評価の対象外の期：昇格の判定は「対象外」（合計ポイントは出す）、ボーナスは獲得ポイントなし（—）・支給額 0 円。シートは書けるままで、変わるのは判定と支給額だけ

### 評価の対象と直属上司（`lib/goals/eligibility.ts`）

どちらも人が決めるとぶれる。そこで入社日・グレード・上長の登録から開くたびに出し、保存しない。入社日・グレード・上長を直せば、シート・一覧・CSV・人のページの判定も変わる。判定はどの画面も `goalEligibility` 1 つで出す。

- 評価の対象期：期は `YYYYH1`（4〜9 月）/ `YYYYH2`（10 月〜翌 3 月）。12/1〜5/31 の入社は次に来る上期（12 月の入社は翌年の上期、1〜5 月の入社はその年の上期）、6/1〜11/30 の入社はその年の下期が初回の評価（`firstEvaluationPeriod`）。初回の期とそれより後の期が対象で、年 → 半期の順に比べる（`evaluatedIn`）。この決まりで、評価の期に 4 か月以上いる人だけが対象になる。ボーナスの説明（「評価期間に4ヶ月以上いる人が対象です。」に続けて決まりの文言 `EVALUATION_START_RULE`）もここから出す
- グレード：グレード I の人は INSTYLE GROUP 株式会社の社員ではないので、どの期も対象外（入社日より先に見る）。グレードはその期の終わりの日の値（`currentGrade(grade_changes, end_date)`）で、I かどうかはグレード表の I の印（`isPayUndisclosed`）で決める。シートの上には「グレード I の人は評価の対象外です」と出す。グレードはタレントの値なので、グレードを見られない人（`talent.viewGrade` の無い人）には理由を出さず「この期は評価の対象外です」とだけ出す。一覧・CSV・人のページは「対象外」とだけ出し、グレードは出さない
- グレードが未登録：対象か判定できない。入社日が無いときと同じく対象として判定し、シートの上に「グレードが未登録のため、評価の対象か判定できません」と出す
- 入社日が未登録：対象か判定できない。何も隠さないよう対象として判定し、シートの上に「入社日が未登録のため、評価の対象か判定できません」と出す
- 対象外の期：シートの上に「この期は評価の対象外です（入社日 ◯ から、初回の評価は ◯◯ です）」と出す。◯◯ は `periods` にその期があればその表示名、無ければコードから（`2027 上期` の形）
- 期のコード・入社日の形が違えば止める（黙って対象にしない）
- 直属上司：`members.lead_member_id` が無い、または上長がアーカイブ済みなら不在。今の値だけを見る（履歴は持たない）。ボーナスの Phase 2 に「直属上司：◯◯」か「直属上司：不在（⑥ は空欄、⑪ は 2 倍）」と出し、入力欄にはしない

### ① VALUE評価（`lib/goals/value-score.ts`・`lib/goals/score.ts`）

本人が自分の点を書くと、ゲートを本人が決められてしまう。そこで ① の値はシートに書かず、職制ハブの 360度評価（§7）から開くたびに出す。

- 使う期：`r360_cycles` のうち締めた期（`status = 'closed'`）で、`period_key` が目標シートの期のコードと同じもの（どちらも `YYYYH1` / `YYYYH2`）。いくつかあれば、いちばん最近締めたもの。回答中・下書きの期は使わない
- 値：その人の他者評価の平均（提出済みの他者評価だけ。0〜111）。結果の画面と同じく小数 1 桁に丸める。提出した他者の人数も出す。締めた期が無い・提出済みの他者評価が無ければ値なし
- ゲート：値が 78 以上なら通過（`PROMOTION_GATE_YES`）
- 管理者が直した値：上長会で決めて直すときは、管理者として見ている管理者が「直した値（0〜111、整数か小数 1 桁）」と「理由（200 文字まで）」を入れる（経営評価の組）。値と理由はそろって入れ、片方だけなら保存しない。直した値があればそちらを使い、シートに「管理者が直した値」と理由、自動の値（無ければ「なし」）を並べる
- 見られる人：その人の 360度評価の結果を見られる人（`r360.viewResult` に `R360_AUDIENCE` と AUTH_MODE を重ねた `canViewR360`。人のページの 360度評価と同じ）。見られない人には値・直した値・理由・結果へのリンクを出さず「—」と出し、ゲートは値なしとして判定する（昇格の判定から通過・不可が分からないように）。一覧・CSV・人のページも行ごとに同じ。見られない人の分は DB から読まない
- シートには「他者評価の平均 ◯ / 111（他者 n 人）」・通過か不可・360度評価の結果のページ（`/360/results/[cycleId]/[memberId]`）へのリンクを出す。値が無ければ「360度評価の結果がまだありません」

### つなぐ先と採点の目安（`lib/goals/links.ts`・`lib/goals/link-data.ts`）

目標を職制ハブがもう測っている数字につなぎ、採点の材料を同じ画面に出す。数字は書き写さずに今の記録から出すので、ずれない。目安は目安で、点を決めるのは人。

- 選べるつなぐ先は本人（シートの持ち主）の役割で決まる（`goalLinkChoices`）
  - 人を率いる人（役割が職制長・上長か、だれかの上長）：自分の職制（主・兼務。アーカイブを除く）の職制 PL と、自分がメンバーか主のプロジェクト
  - メンバー：自分がメンバーか主のプロジェクトだけ
  - プロジェクトはアーカイブしたもの・シートの期の始まりより前に終わったものを除く
- つないだ先の数字（シートを見られる人に出す。円は `cost.viewTotal`（`{ shokuseiId, ownerMemberId: null }`）の人だけ）
  - 職制 PL：職制名・期初目標の利益（`plan_snapshots`）と今の実績の利益・達成 / 未達 / 目標未確定（計画が無い）・前年同期比
  - プロジェクト：名前（`project.view` ならプロジェクトのページへのリンク）・KGI・KGI の結果（無ければ「未記入」）・タスクの KPI 達成率（`kpiBreakdown`。判定済みが無ければ「判定なし」）。見られない非公開プロジェクトは「見られないプロジェクト」とだけ出す
  - 今は選べないつなぐ先は「選べなくなった項目」と添える
- 採点の目安（保存しない。円は上と同じ線）
  - ③ 所属部署の成長度：主の職制のシートの期の実績の利益と、12 か月前に始まった期の実績の利益の前年同期比と、当たる点の帯（成長なし / 〜+11%未満 / 〜+22%未満 / 〜+33%未満 / +33%以上 → 1〜5pt。`growthBand`）。前年の期が無い・前年の利益が 0 以下なら出さない
  - ④ 個人KPI達成度：本人が担当で、開始か締め切りが期内のタスク（台帳と同じ選び方）の KPI 達成率
  - ボーナス ④ 部署KPI達成：主の職制の期初目標の利益と今の実績の利益（達成 / 未達 / 目標未確定）
- PL はシート 1 回の表示で職制ごとに 1 回だけ計算する

### 画面

- `/goals`：上に期の切り替え（選べる期が 2 つ以上のとき）と、締めた期なら「締めた期」。管理者として見ている管理者には「この期を締める」（締めた期は「締めを外す」）、管理者と代表には「CSV」。その下に上長会の一覧、いちばん下に自分のその期のシート（代表は一覧だけ）
- 上長会の一覧（`lib/goals/overview.ts` の `buildGoalOverviewRows`。読み込みは `lib/goals/data.ts` の `loadGoalOverview`）：見られる人（`goal.view` と出す範囲。在籍中。自分も入る。代表本人は除く）を、見られるほかの人がいるときだけ出す。列は名前（その期のシートへのリンク）・職制・グレード（`talent.viewGrade` の人の分だけ。1 人も見られなければ列ごと出さない）・記入（未記入 / 記入中と更新日）・360度評価（「◯ / 111」。360度評価を見られる行だけ。直した値には「直した値」。未記入の人も出す）・昇格の合計ポイントと判定（対象 / 不可 / あと◯pt / 360待ち / 対象外。在籍期間はその期の終わりの日と入社日から `tenurePoint`。評価の対象外の人は未記入でも「対象外」）・ボーナスの獲得ポイント（財務ゲートを通らない・評価の対象外なら —。直属上司が不在なら ⑥ は 0、⑪ は 2 倍）・ボーナス支給額（その行の人の報酬を見られる＝`talent.viewCompensation` のときだけ。ほかは —。1 行も見られなければ列ごと出さない）。未記入の人も — で出す。並びは主な職制の並び順（職制なしは最後）→ 名前
- `/goals/csv?period=<code>`：一覧と同じ行・同じ列（円・グレード・360度評価も行ごとに同じ出し分け）。360度評価の列のあとに「360度評価の出どころ」（自動 / 管理者が直した値）、最後に「直属上司」（名前か「不在」）。UTF-8 BOM 付き、ファイル名に期のコード（`目標シート_<code>.csv`）。出す範囲の外は 404、`goal.exportCsv` の無い人は 403、知らない期は 400
- `/goals/[memberId]`：その人の選んだ期のシート。見出しに名前・職制・今のグレード・期と、締めた期なら「締めた期」、締めていない期で入力期限があれば「入力期限 2027/1/15」、記入中なら最終更新。評価の対象外の期・入社日が未登録なら、その下に注意を出す。4 つの章をカードで並べ、書ける欄だけ入力欄、ほかは文字で出す。書ける欄がある人には下に「保存」（締めた期は誰にも入力欄と「保存」を出さない）。つなぐ先の選択肢・数字・採点の目安・② 在籍期間はその期の始まり・終わりの日で出す。見られない人は 403
- 人のページ：「目標シート」の畳み（代表には開いて出す）に、今の期の状態・昇格の合計ポイントと判定・ボーナスの獲得ポイントと、シートへのリンク。見られる人（goal.view と出す範囲）だけに出す。昇格の判定の ① はシートと同じ値と見られる人の線で出す。評価の対象外の期は「この期は評価の対象外」と出し、判定とボーナスもシートと同じく出す。ボーナスの下に直属上司（名前か不在）

## 9. 入退社（`/onoff`）

入社・退職の手続き、社員台帳、アカウント台帳、貸与物台帳を職制ハブの中で持つ。設計の正本は `docs/onoff.md`（表・画面・定期実行・データの移し方）。ここには職制ハブのほかの部分とつながるところだけを書く。

- 使える人：`onoff.use`＝管理者として見ている管理者と、「労務・総務」の印（members.is_backoffice）のあるメンバー。代表（見え方を含む）は使えない。手順ひな形・担当区分と担当者・現場フォームのリンクは `onoff.admin`（管理者だけ）。印は 管理 → メンバー で付ける
- 社員台帳（`hr_people`）は人の一覧の正本（ログインしない人・退職した人も入る）。職制ハブのメンバーとは 1 人 1 行で、`hr_people.member_id` でひも付く。**アーカイブしていないメンバーには、ひも付いた社員がちょうど 1 人いる**。メンバーのいない社員（退職した人・職制ハブを使わないアルバイトなど）はいてよい。これが崩れる書き込みは DB が COMMIT で止める（マイグレーション 0039 の遅延制約トリガ `members_have_person`。アプリ側は `lib/onoff/person-owner.ts` の memberPersonViolationMessage で言い換える）
- 項目ごとの持ち主（`lib/onoff/person-owner.ts`。DB 側は `lib/members/member-person.ts`）。持ち主でない画面では見るだけにし、サーバも止める
  - 名前・メール：メンバー（管理 → メンバー）。保存すると同じトランザクションで社員の氏名・主なアドレスに写し、照合用アドレス（emails）にメールの小文字を足す。ひも付いた社員の画面には出すだけ（管理者には 管理 → メンバー へのリンク）。社員の保存で違う名前・メールが送られてきたら止める。案件からの写し・社員 CSV では変えない（CSV は報告に出す）
  - 入社日・退職日・在籍・入退社の雇用区分：社員。`members.hire_date` は社員の入社日の写しで、社員の保存で同じトランザクションでそろえる。社員の入社日が空でメンバーに入社日があるときだけ、メンバーの値を社員に入れる。人のページのプロフィール・タレントとメンバー台帳の CSV では入社日を変えない
  - 職制ハブの雇用区分（`employment_changes`）：社員ページだけで直す。ひも付いた社員の雇用区分の文字を変えて職制ハブの雇用区分が変わるときは、「雇用区分の適用日」が要り、同じトランザクションで 1 行足す（無ければ保存を止める。正社員 → 契約社員のように区分が同じなら行は足さない。選択肢に無い値は止める。`lib/onoff/person-write.ts`）。社員 CSV で区分が変わる行は取り込まず、理由を出す。案件からは写さない。右の「職制ハブの雇用区分」で適用日ごとに記録・間違えた行を消すこともできる（`app/admin/tabs/EmploymentEditor.tsx`、保存は `app/admin/employment-actions.ts`。記録できるのは canSetEmployment＝管理者と入退社で登録する人）。管理 → メンバー では見るだけ
- 社員ができる・ひも付くとき
  - 管理 → メンバー で追加・メンバー台帳の CSV で新しい人：同じトランザクションで社員を作る（氏名・メール・照合用アドレス・所属＝主な職制の名前・入社日＝メンバーの入社日・在籍）。同じアドレスでまだひも付いていない在籍中の社員がちょうど 1 人いれば、作らずにその人にひも付ける。アーカイブを戻したときも、社員がいなければ作る
  - 入社の案件：社員を作る。アドレスが在籍中のメンバーのメールと同じなら、そのメンバーの社員を使う（入社なら在籍に戻す）。会社アドレスをあとで入れて在籍中のメンバーと同じになったら、そのメンバーとひも付ける。メンバーの社員がメンバーから作っただけ（アカウント・貸与物・案件のどこからも参照されていない）なら、この社員に置き換える（変更履歴を付け替えて消す）
  - 入社の手順「職制ハブに登録する」（`input_key = hubMember`）：メンバーを作り、案件の社員にひも付けて、名前・メールと入社日をそろえる
  - 社員の追加・編集の「職制ハブのメンバー」：選べるのはアーカイブしていない・まだひも付いていないメンバーと今のメンバー（判定は `lib/onoff/people.ts` の memberLinkError、一意制約に当たったら言い換える。変更履歴に残す）。在籍中のメンバーにひも付いた社員は、ひも付けを外せない・変えられない（`linkReleaseError`。画面にも出さない）。アーカイブ済みのメンバーからは外せる
- 手順から作るメンバーは、役割メンバー・管理者でない・誰にも知らせないパスワードの基本の人だけ（`lib/members/hub-member.ts`）。同じトランザクションで雇用区分の行を 1 つ入れる：適用日は案件の入社日（無ければ今日）、区分は案件の雇用区分から決める（アルバイト系はアルバイト、派遣は派遣、業務委託は業務委託、それ以外は社員）（`lib/onoff/options.ts` の employmentCategoryOf。選択肢に無い古い値なら登録を止める）。メールは会社のドメイン（`GOOGLE_ALLOWED_DOMAIN`、無ければ instyle.group）、名前・@ より前の決まりは 管理 → メンバー と同じ（`lib/members/identity.ts`）。どちらの手順もチェックだけでは完了にしない
- アーカイブ：退職の手順「職制ハブのメンバーをアーカイブする」（`input_key = hubArchive`）は、ひも付いたメンバーをアーカイブし、社員を退職にする（退職日が空なら案件の退職日 → 最終出勤日 → 今日）。管理者・代表・在籍中の部下がいる人は止める。管理 → メンバー でのアーカイブ・その取り消しは社員の在籍状況を変えない（アーカイブはログインと一覧から外すことで、退職とは限らないため。退職は入退社の手続きで記録する）
- 人のページの「入退社」の欄（§5 `/<handle>`）と、社員一覧・人ごとの表の一目の列（`lib/onoff/glance.ts`）で、一人のアカウント・貸与物・手続きの進み具合・職制ハブの状態を見る
- 手順は期日の 7 日前・3 日前・当日と、過ぎたら毎朝、Slack DM（§10）の「入退社の手順」の節で、担当者（未定なら担当区分の全員）に届く。期限切れでも上長には送らない
- 職制ハブのインフラとサービス（判定は `lib/onoff/infra-accounts.ts` の純関数、読み込みは `lib/onoff/infra-load.ts`）。向きは職制ハブ → 入退社だけで、アカウントを作ってもインフラの費用は変えない
  - サービスの設定で、インフラの名前（1 人あたりの費用・個人のツール・職制インフラの name。自由入力で、種類が違っても同じ名前は同じツールとみなす）を付ける（`hr_service_infra`。1 つの名前は 1 つのサービスだけ。ほかのサービスに付いた名前は取れない）。選べるのは今ある名前・よく使うツール（`TOOL_PRESETS`）・もう付いている名前
  - 「今使っている」インフラ＝名前ごとに今日までの最新の行で額が 0 でないもの（`perHeadItemsOn` と同じ）。職制インフラはその人のいる職制（主・兼務。アーカイブしていない職制）のもの
  - 入社の既定（入社の登録で最初からチェックするサービス。`joinDefaults`）：共通のツールに付いたサービス ＋ 職制ハブにいる人を選んだときはその人の個人のツール・職制インフラに付いたサービス ＋「入社のときに最初から選ぶ」（`hr_services.default_on_join`）＋ 主な職制が選ばれている（`hr_service_shokusei`）サービス。主な職制はひも付いたメンバーの主な職制、いない人は登録画面で選んだ職制（案件に残す：`hr_cases.shokusei_id`。手続きのページに出して直せ、手順「職制ハブに登録する」の主な職制の初期値になる。メンバーにひも付いた案件では残さない）。兼務の職制では選ばない。会社・雇用区分の条件に合わないもの・使っていないサービスは入れない。理由（共通「X」／個人のツール「X」／職制「Y」のインフラ「X」／入社のときに最初から選ぶ／職制「Y」）を横に出す。チェックは外せ、ほかも入れられる
  - 作るアカウント（`/onoff/services/missing`、今週やることに件数）：在籍中の社員でアーカイブしていないメンバーにひも付いた人ごとに、インフラに付いたサービス（使っているもの）− 利用中のアカウント。「入社のときに最初から選ぶ」・職制で選ぶサービスは入れない。名前の付いていないインフラは何も期待しない。各行から人のページのアカウントの追加を、そのサービスを選んだ状態で開く

## 10. 毎朝の通知（Slack DM、`lib/notify/`）

期日が近いもの・過ぎたもの・書いていないものを、毎朝 1 人 1 通の Slack DM で知らせる。画面を開かなくても、自分が動かすものが分かるようにするため。期日の前は動かす本人だけに届け、過ぎたら上の人にも届ける。前もって知らせて間に合わせ、遅れたら止まっている理由を上の人が拾えるようにする。

- いつ：営業日の 9:50（日本時間）。サーバの deploy ユーザーの crontab が毎日 `/var/www/_shared/scripts/ig-shokusei-hub-notify.sh` を呼び（CRON_SECRET は env ファイルから読む。結果は `/var/www/app/ig-shokusei-hub/shared/cron.log`）、土日・祝日（`lib/onoff/holidays.ts`）と勤務ルールの年末年始休暇（work_rules の yearEndFrom〜yearEndTo）は `/api/cron/notify` が送らずに `{skipped:"holiday"}` を返す。止める設定（オプトアウト）は無い。試しに一部の人だけへ送るときは env `NOTIFY_ONLY` に handle（メールの @ より前）をカンマ区切りで書く（`lib/notify/only.ts`。書いていない・空なら全員、書いてあればほかの人は skipped に「試しの送り先に入っていない」と出して送らない）。届け先は個人の DM だけ（チャンネルには出さない）

### 載せる日（`lib/notify/reminder.ts`）

期日のあるもの（プロジェクトの終了日・タスクの期日・入退社の手順・目標シートの入力期限）は、期日の **7 日前・3 日前・当日** に 1 回ずつ載せ、過ぎたら片づくまで送る日ごとに **期限切れ** で載せる。

- 7 日前・3 日前・当日が送る日でなければ、その前の最後の送る日に載せる（飛ばさない・遅らせない）。今日の受け持ちは「今日から次の送る日の前日まで」。例：7 日前が土曜なら金曜、期日が土曜なら金曜に「今日まで」、年末年始休暇の前の 12/28 は休暇中の分をまとめて受け持つ
- 連休明けなどで 1 つのものが 2 つの段に当たるときは、近い方（当日 → 3 日前 → 7 日前）だけを載せる
- 期限切れの日数は暦の日数（今日 − 期日）。日付と並べて読んで合うようにするため
- DB から読むのは期日が「次の送る日 ＋ 7 日」より前のもの（`reminderHorizon`）

### 中身（`lib/notify/digest.ts`）

- 1 人 1 通。節は種類ごと（プロジェクトの終了日 → タスクの期日 → 会社DB の担当 → 頼まれた依頼 → 頼んだ依頼 → 返事待ちの提案 → 提案の返事 → 入退社の手順 → やったことログの未入力 → 目標シートの未入力）
- 節の中は 期限切れ（赤丸と「期限切れ N日」。日数の多いものが先）→ 期日の無い行（段 `open`。見出しなし）→「今日まで」→「3日後」→「7日後」。今日まで・3日後・7日後は見出しの下に並べ、行には期日を出す。期日の無い行は、返事を待っているもの・返事が来たものなど「今動かしてほしいもの」で、期日の段の見出しの下に紛れないよう期限切れのすぐ後に置く
- 1 節 30 行・約 2,800 字まで、残りは件数だけ。最後に職制ハブへのボタン。行のある人にだけ送る
- 行のリンクの URL も Slack の記号（& < >）を逃がす（クエリの & を記号と取り違えさせないため）
- 行は何のものか読めば分かるように書く：プロジェクトは「プロジェクト「名前」」、タスクは「タスク「名前」（プロジェクト：名前）」、会社DB の担当は「タスク「名前」（会社：名前・プロジェクト：名前）」。節の見出しは `*見出し*` の後ろに半角スペースを置く（閉じの * のすぐ後ろが全角の「（」だと Slack が太字にせず * がそのまま出るため）

### 種類と宛先（宛先の決まりは `lib/notify/recipients.ts` だけに置く）

| 種類（`lib/notify/providers/`） | 載せるもの | 期日の前（7日後・3日後・今日まで） | 期限切れ |
|---|---|---|---|
| `projects` プロジェクトの終了日 | アーカイブしていない（ステータス・アーカイブ済みとも）。完了のステータスは無い（終わったらアーカイブ） | 主（`owner_member_id`） | 主と、そのプロジェクトの職制の職制長・上長（役割が chief / lead で、主か兼務でその職制にいる人） |
| `tasks` タスクの期日 | 完了・中止でない。アーカイブしていないプロジェクトのもの | 担当者（`assignee_member_id`。未定なら届かない） | 担当者・そのプロジェクトの主・担当者の直属の上長（`lead_member_id`） |
| `company_tasks` 会社DB の担当 | 会社DB の写し（`sheet_tasks`）で担当（`assignee_member_id`）がメンバーに一致したもの。閉じたもの（状態が完了・停止、「完了・停止」タブの行。`lib/sheets/view.ts` の `isClosed`）と期日の無いものは載せない。会社DB を出す会社（タスク表の ID があってアーカイブしていない）だけ。最後の読み込みが失敗している会社（`company_sheet_syncs.ok = false`）と、まだ読み込みの行が無い会社は、その会社の分を載せない（古い写しで催促しないため） | 担当 | 担当だけ（足さない。会社の表の責任者・上下は職制の仕組みと別なので、職制の主・上長を当てはめない。作業に関わる人・責任者にも送らない） |
| `company_links` 会社DB の反映を止めた | 最後の追いかけを大きく崩れた日の守りで止めた会社（`company_sheet_syncs.link_status = 'held'`）。会社DB を出す会社だけ。1 社 1 行で件数とその会社の会社DB へのリンク（期日の段は使わず見出しなし） | 管理者（`is_admin`）だけ | 同じ |
| `orders_in` 頼まれた依頼 | 受け手の返事が要る依頼：返事待ち（頼んだ日の翌営業日から数えて 3 営業日が返事の期限）と、受けたが担当が未定のもの。中止・検収済み・アーカイブしたプロジェクトのものは載せない | 受け手の職制の職制長・上長（返事待ちは期限まで、担当未定は毎朝。期日の段は使わず見出しなし） | 同じ（返事待ちが期限を過ぎたら「期限切れ N日」。N は期限からの暦の日数） |
| `orders_out` 頼んだ依頼 | 相談が返ってきた依頼（相談のひとこと付き）と、返事の期限を過ぎても受けてもらっていない依頼 | 依頼元の持ち主：1 段目はプロジェクトの主、再依頼は親のオーダーの担当。いない・アーカイブ済みなら依頼元の職制の職制長（相談は毎朝、見出しなし） | 同じ（まだ受けてもらっていないものは期限切れ） |
| `proposals_in` 返事待ちの提案 | 返事待ちのプロジェクトの提案（出した日の翌営業日から数えて 5 営業日が返事の期限） | 提案先の職制の職制長・上長（見出しなし） | 同じ |
| `proposals_out` 提案の返事 | 始めた・見送り（理由付き）。返事の日が「前の送る日 〜 昨日」のもの（`lib/proposals.ts` の decisionWindow。送る日ごとにすき間なく受け持つので、休みの日の返事も次の送る日に 1 回だけ届く） | 提案した人（見出しなし） | — |
| `onoff` 入退社の手順 | 未完了の手順（進行中の案件） | 担当者。未定なら担当区分に入っている全員 | 同じ（足さない） |
| `logs` やったことログの未入力 | 下の「ログの未入力」 | 本人（締めの日に「今日まで」） | 送らない |
| `goals` 目標シートの未入力 | 下の「目標シートの未入力」 | 本人 | 本人と直属の上長 |

- 主・上長への行（タスク）には「担当：名前」を添える。上長へのログ・目標シートの行には本人の名前を添える
- 直属の上長は `members.lead_member_id`。いない・アーカイブ済み・本人と同じなら足さない
- 入退社の手順を受け取るのは「労務・総務」の印のある人だけ（管理者でも印が無ければ送らない。代表には送らない）。`/onoff` を開ける範囲（`onoff.use`）とは別。期限切れでも上長には送らない（入退社の中身を印の無い人へ出さないため。上の人に上げるなら担当区分に入れる）
- 入退社で作るアカウントには節を作らない（プロジェクトのタスクで進めるので、タスクの節に載る）
- 依頼の行はプロジェクトにひも付くので、宛先ごとに `project.view` で落とす。提案の行は、提案を見てよい人（提案した人と返事をする人）にしか宛てないので落とさない
- 会社DB の担当の行は、宛先ごとに `company.view`（その会社の見られる職制も見る）で落とす。行のリンクはその会社の会社DB のタスクタブを担当＝自分で開く（`/company/<id>?tab=tasks&assignee=me`）。行はタスク名・会社名・プロジェクト名（プロジェクト一覧に無ければ PJ ID）・期日
- 依頼の返事が来ていないことは、依頼元にも「タスクの期日」とは別の節で知らせる。タスクの期日の節は今までどおり担当者と主に届く

### ログの未入力（`lib/notify/providers/logs.ts`）

ログは週 1 回（`work_logs.week_start` は週の月曜）なので、週ごとに見る。

- 締めの日：その週（月〜日）の最後の送る日（ふつうは金曜。年末は休暇の前の日）。週がまるごと休みならその週は求めない
- 未入力：その週の行が 0 行（時間の多い少ない・承認済みかは見ない）
- 載せるのは今週の締めの日の朝だけ（「今日まで」）。過ぎた週は期限切れとして送らない。毎朝同じ週が並び続けると、ほかの節（期日が来たタスクなど）が埋もれるため。書き忘れは台帳と承認で見る
- 宛先は本人だけ（上長には送らない）。行のリンクは `/log` のその週
- 代表には送らない

### 書くことになっている人（ログ・目標シート。`lib/notify/expected.ts`）

「未入力」と人に言うので、分からない人には言わない。次のどれかに当たる人は載せない。

- アーカイブ済み・代表・外部の人・職制が 1 つも無い（ログは職制を選んで書く）
- 入社日（`members.hire_date`）が未登録、または入社日がその週の月曜（目標シートは期限）より後
- ひも付いた社員（`hr_people`）が無い・退職・退職日がその週の締めの日（目標シートは期限）より前
- その週の月曜（目標シートは期限）の時点でグレード I（社長）か雇用区分が社員以外（`lib/pl/wage.ts` の `isExpensedOn`。この人たちが書く決まりかは決まっていない）

### 目標シートの未入力（`lib/notify/providers/goals.ts`）

期限は期ごとに 1 つ（`periods.goal_due_date`、§8）。期限を入れた期だけを見る。期限の無い期は何も載せない（誤りではないので errors にも出さない）。

- 未入力：その期のシートの行が無い（`/goals` の一覧の「未記入」と同じ）。シートには「提出」の状態が無いので、1 度でも保存した人（記入中）は載せない。締めた期は載せない
- 期限の 7 日前・3 日前・当日に本人へ、過ぎたら送る日ごとに本人と直属の上長へ（締めるか、書くまで）
- 書くことになっている人かは期限の日で見る（上の「書くことになっている人」）
- 目標シートを出す範囲（`GOAL_AUDIENCE`、§8）の外の人のシートは載せない。本人が開けないシートを、本人にも上長にも「未入力」と言わないため（`admin` の間は管理者のシートだけが載る）
- 受け取れないのは代表と、出す範囲の外の人（開けないページを知らせない）。行のリンクはその人のその期のシート（`/goals/<id>?period=<code>`）

### 送らないもの・送り方

- 送らないもの：アーカイブ済みの人。外部の人（§3「外部」。どの種類も送らず、skipped に理由を出す）。種類ごとに受け取れない人（`DigestProvider.blockReason`）。プロジェクト・タスクは、宛先ごとに `lib/authz` の `project.view`（自分の役割で見ている形。管理者も「管理者として見る」にはしない）を通った人にだけ送る（非公開のプロジェクトを、見られない人に名前ごと知らせない。期限切れで足す職制長・上長・担当者の上長も同じ）。送らなかった人は結果（skipped）に理由を出し、見られないものは名前を出さず件数だけ
- 重なり：同じ行に 2 つの理由（主で職制長、担当者で主、主で担当者の上長 など）で当たっても 1 行だけ
- 宛先の Slack：`members.slack_user_id`。空なら送るときにメールアドレスで Slack（users.lookupByEmail）から引いて覚える。見つからなければ skipped
- API：`POST /api/cron/notify`（GET も可）。ヘッダ `X-Cron-Secret` = env `CRON_SECRET`（無ければ 503、ヘッダが無い・違えば 401。比べるのは時間差の出ない比較、`lib/cron-auth.ts`）。送るには `SLACK_BOT_TOKEN`（`chat:write`・`users:read.email`）。`?dryRun=1` で送らずに中身（preview）と送らない人（skipped）を返す。dryRun のときだけ `?today=YYYY-MM-DD` で日付を変えて確かめられる。種類ごとの読み込みに失敗したら、その種類は載せずに errors に出し、ほかの種類は送る

### 種類を足すとき

`lib/notify/providers/` に `DigestProvider`（`key`・節の見出し `title`・受け取れない理由 `blockReason`（任意）・`collect(ctx)`）を 1 ファイル置き、`lib/notify/registry.ts` の `PROVIDERS` に 1 行足す。`collect` は宛先ごとに `DigestItem`（宛先・重なりを消す `key`・1 行・リンク・段 `stage`（期日のあるものは `reminderStage` で出す。期日の無いものは `{ kind: "open" }`）・並び・見てよいか `visibleTo`）を返す。宛先は `lib/notify/recipients.ts` に関数を足して決める。プロジェクトにひも付く行は `lib/notify/visibility.ts` の `canSeeProject` を `visibleTo` に付ける。組み立て（`lib/notify/digest.ts` の buildDigests）と送り方（`lib/notify/run.ts`）は変えなくてよい。

## 11. 会社DB（`/company/[id]`、`lib/sheets/`）

会社が自分たちで更新しているタスク表（Google スプレッドシート）を、毎朝そのまま職制ハブに映す読み取り専用のページ。会社のプロジェクトとタスクを、職制ハブのメンバーの名前とつないで一か所で見られるようにする。正本はスプレッドシートで、直すのもスプレッドシート。会社の表は会社の計画で、写しには職制ハブから書かない。職制の結果（ログ・お金）につなぐのは、職制が受けたプロジェクトだけを職制DB の「仮想プロジェクト」にする 1 本の線で行う（下の「職制DB とつなぐ」）。写しそのものは PL に入れない（会社の表の数え方・持ち主は職制の仕組みと別なので、混ぜると PL の意味が変わるため）。毎朝の Slack 通知には、担当がメンバーに一致したタスクだけを職制のタスクとは別の節「会社DB の担当」で載せる（§10）。担当が朝に自分の期日を知れるようにするためで、宛先に職制の主・上長は当てはめない。

### データ

```
companies.task_sheet_id   会社マスタの「タスク表のスプレッドシート ID」。URL を貼っても ID だけを持つ（lib/sheets/sheet-id.ts）。null の会社は会社DB を出さない
company_sheet_syncs       id, company_id→companies cascade unique, synced_at (最後に読みにいった日時), ok bool, error text null,
                          last_ok_at null (最後に写しを入れ替えた日時), counts jsonb (projects / tasks / archivedTasks / tasksWithoutProject / unmatchedNames / unmatchedShokusei / warnings),
                          link_synced_at null, link_status null ('applied' / 'held' / 'failed'), link_affected int null, link_linked int null, link_error text null
                          (職制DB への反映＝追いかけの最後の結果。下の「職制DB とつなぐ」)
sheet_projects            id, company_id→companies cascade, pj_id, division (大分類), name (中分類), goal, owner_name, owner_member_id→members set null,
                          shokusei_label (シートの文字), shokusei_id→shokusei set null, status, sort_order  (unique company×pj_id)
sheet_tasks               id, company_id→companies cascade, task_no (T001 / D001), pj_id null, sheet_project_id→sheet_projects set null, title, done_criteria,
                          assignee_name, assignee_member_id→members set null, collaborators_text, collaborator_member_ids int[], priority,
                          start_date, due_date, status, delay_text, note, baseline_due, due_entered_by, in_archive_tab bool, sort_order
```

写しは読み込みのたびに会社ごとに全件入れ替える（1 トランザクションで delete → insert → company_sheet_syncs）。手で直さない。メンバー・職制が消えたら一致した id だけ空になり、次の読み込みでつなぎ直す。

### 読み込み（`lib/sheets/`）

- `google-sheets.ts`（アダプタ）：サービスアカウント（ロボット用のアカウント）の JWT（RS256）で token を取り、`values:batchGet`（GET、`UNFORMATTED_VALUE`・`SERIAL_NUMBER`）でタブを読む。形の見分けとガントチャートの段階のために、`spreadsheets.get`（GET、`fields=sheets(properties(title),merges)`。セルの中身は読まない）でタブの名前と結合も読む。スコープは `spreadsheets.readonly` だけで、Google に送るのは token の取得と GET の読み取りだけ（スプレッドシートには書かない）。env は `GOOGLE_SHEETS_SA_EMAIL` と `GOOGLE_SHEETS_SA_PRIVATE_KEY`（PEM。改行は `\n` でもよい）。ロボット用のアカウントはスプレッドシートの「閲覧者」にする
- `read-task-sheet.ts`：表の形を見分ける。タブ「プロジェクト一覧」があれば一覧形式（`task-sheet.ts`）、無くて「ガントチャート」があればガントチャート形式（`gantt-sheet.ts`）、どちらも無ければ失敗。どちらも同じ形（ParsedSheet）を返すので、写し・画面・職制DB への反映は形を知らない
- `gantt-sheet.ts`（純関数 `parseGanttSheet`）：タブ「ガントチャート」と「設定」。6 行目の見出し（カテゴリ / 大項目 / 中項目 / 小項目 / 担当 / 優先度 / 状態）の右が 1 列＝1 日のカレンダーで、最初の列の日付は 4 行目の「年度開始日」の右のセル（5 行目の日と合わなければ失敗）
  - 読む区分：カテゴリの欄だけの行が区分の見出し。設定タブの「大分類」にあり、会社名＋空白で始まる見出しの区分だけ読む（会社に関わるものだけ。会社名で始まらない区分・設定に無い区分は読まない）
  - 大項目＝プロジェクト（大分類＝区分の見出し、責任者＝大項目の行の担当の 1 人目、状態＝中項目の無い大項目の行の状態）。中項目＝タスク。大項目だけの行でも担当・優先度・状態・小項目・段階のどれかがあれば、大項目の名前のタスクにする
  - タスク：小項目＝完了要件、担当の 1 人目＝担当・2 人目以降＝作業に関わる人、開始・期日＝その行の段階（開始日のマスの名前と、結合の終わり）の最初の日と最後の日、備考＝段階の名前と日付
  - ID が無いので、PJ ID＝区分の略（見出しから会社名を外した残り）＋大項目の名前の短いハッシュ、No.＝PJ ID＋タスクの名前の短いハッシュ（重なれば -2 …）。行を動かしても変わらず、名前を変えると別のものになる
  - 職制の欄が無いので、プロジェクトの職制は会社の「職制が無いときの職制」（`companies.db_default_shokusei_id`）。決めていなければ空で、職制DB では受けられない
  - fail-closed：タブ・見出し・年度開始日が無い／カレンダーの日がずれている／読む区分が無い／プロジェクトが 0 件なら失敗
- `task-sheet.ts`（純関数 `parseSheet`）：一覧形式。タブ「プロジェクト一覧」「タスク一覧」「完了・停止」。見出しは 4 行目、データは 5 行目から。列は見出しの文字で引く（括弧書きの説明は外して比べる。列が増えても読めるよう A〜Z 列を読む）
  - プロジェクト一覧：PJ ID / 大分類 / 中分類 / ゴール / 責任者 / 職制 / 状態。件数の列（未完了のタスク・うち期日を過ぎたもの・うち期日なし）は読まずにハブで数える。PJ ID が空の行は飛ばし、同じ PJ ID の 2 行目以降も飛ばして警告
  - タスク一覧：期日の記入者 / No. / 大分類 / 中分類 / PJ ID / タスク / 完了要件 / 担当 / 作業に関わる人 / 優先度 / 開始 / 期日 / 状態 / 遅れ / 備考 / 基準の期日。「タスク」が空の行は飛ばす（中身のある行は件数を警告）。No. が空でもタスクがあれば読む（No. は「—」で出し、件数を警告）
  - 完了・停止：タスク一覧から「期日の記入者」を抜いた同じ列。`in_archive_tab = true`
  - 日付は Sheets のシリアル値（1899-12-30 起点）。2000-01-01〜2100-12-31 の外や文字（`#VALUE!` など）は空にして警告に残す
  - fail-closed：タブ・必要な見出しが無い／見出しが二重／プロジェクトが 0 件／取得・書き込みの失敗のときは、写しを消さずに company_sheet_syncs に `ok = false` と error だけを書く
- `names.ts`：名前の照合（責任者・担当・作業に関わる人）。括弧書き（「（代理）」「（業務委託）」など）を外し、在籍中のメンバーで氏名が完全一致（空白は無視）、または姓（members.name の空白の前）が一人だけ一致したら member の id を入れる。複数一致・不一致は文字だけ残す（「会議で決定」「Amazonコンサル」など人でないものも）。作業に関わる人は 、 , ， / ・ と空白で区切る。メンバーは作らない。職制は「/」を「・」にそろえて職制名と比べ、合わなければ別名（`SHOKUSEI_ALIASES`：クリエイティブ → cr、PR・広報 → pr）
- `sync.ts`：`syncCompanySheet(companyId, fetcher)`。fetcher を差し替えればフィクスチャで流せる（テスト・`scripts/sheet-sync-local.ts`。このスクリプトは DB 名が `_e2e` / `_manual` で終わる DB にだけ書く）

### 毎朝の読み込み（`/api/cron/sheet-sync`）

- POST（GET も可）。ヘッダ `X-Cron-Secret`（= `CRON_SECRET`）で通す。無い・違う → 401、`CRON_SECRET` が無い → 503、Google の env が無い → 503（DB には何も書かない）
- タスク表のスプレッドシート ID が入っている会社（アーカイブ除く）を全部読む。1 社の失敗はその会社の写しを残して記録し、ほかの会社は続ける。返り値は `{ ok, dryRun, results: [{ companyId, name, ok, counts | error }] }`
- `?dryRun=1` は書き込まずに件数・一致しなかった名前・警告を返す
- 営業日の判定はしない（毎日読む）
- いつ：毎朝 8:00（日本時間）。サーバの deploy ユーザーの crontab に `0 8 * * * /var/www/_shared/scripts/ig-shokusei-hub-sheet-sync.sh` を足す。スクリプトの中身（CRON_SECRET は env ファイルから読む。結果は `/var/www/app/ig-shokusei-hub/shared/sheet-sync.log`）：

```bash
#!/usr/bin/env bash
# 職制ハブ 会社DB の毎朝の読み込み（docs/spec.md §11）
set -euo pipefail
ENV_FILE=/var/www/_shared/apps/app-ig-shokusei-hub.env
LOG=/var/www/app/ig-shokusei-hub/shared/sheet-sync.log
CRON_SECRET=$(grep -E '^CRON_SECRET=' "$ENV_FILE" | head -n1 | cut -d= -f2- | tr -d '"')
{
  echo "--- $(date '+%Y-%m-%d %H:%M:%S')"
  curl -sS -X POST -H "X-Cron-Secret: ${CRON_SECRET}" --max-time 120 \
    http://127.0.0.1:3017/ig-shokusei-hub/api/cron/sheet-sync
  echo
} >> "$LOG" 2>&1
```

### 権限

`company.view`：会社ごとに見られる職制（`companies.db_viewer_shokusei_ids`）を決められる。空ならログインしている社員は全員（管理者・職制長・上長・メンバー）。代表には会社DB を出さない（評価面談で人を見るための見え方で、会社のタスク表は要らないため）。会社で共有しているスプレッドシートの写しなので、ふだんは職制や役割で分けない。決めた会社DB は、自職制（主な職制と兼務）がそのどれかに入っている人と、管理者として見ている管理者だけが見られる（会社の中の一部の職制だけで使う表のため）。見てよくない人には、サイドバーにも出さず、ページは 404、ホームの「会社のプロジェクト」・職制DB の「会社DB から」・毎朝の Slack にも出さない（`lib/sheets/access.ts` の visibleCompanyDbs）。サイドバーの並びは `companies.db_sort_order` の小さい順（同じなら会社の並び順）で、会社の並び順とは別に決める。どちらも管理 → 会社と売上予算 の「会社DB」で決める。同じ欄の「職制が無いときの職制」は、表に職制が書かれていないプロジェクト（ガントチャート形式は全部）の職制として読み込みのときに入れる（`resolveSheet`。書かれていて一致しない職制は置き換えない）。外部の人は見てよい会社だけで、自分が関わる行だけを読むだけの表で見る（§3「外部」）。写しに書く操作は無い。職制DB で受ける（`company.linkProject`）のは、そのプロジェクトの職制の職制長と管理者（下の「職制DB とつなぐ」）。読み込みの失敗の中身・一致しなかった名前・警告は `master.view`（管理画面を開ける人）にだけ出す。

### 画面（`app/company/[id]/page.tsx`）

- 上部：会社名、「スプレッドシートで開く」（新しいタブ）、管理者（master.edit）には「今すぐ読み込む」（その会社だけ毎朝と同じ読み込みをすぐ走らせる。`app/company/[id]/actions.ts`。失敗したら前の写しのまま理由を出す）、最後に読み込んだ日時。失敗しているときは「最後の読み込みに失敗しました（日時）」と、表示しているのがいつの内容か。読み取り専用であること（毎朝 8:00 に映している・直すのはスプレッドシート）
- タブは プロジェクト / タスク / ガント（`?tab=`）。部品・置き方は職制 DB にそろえる（タブの下に絞り込み、表は `SortTh`、空のときは `EmptyState`）
- タブ「プロジェクト」：大分類ごとに、PJ ID / プロジェクト / ゴール / 責任者 / 職制 / 職制で / 未完了 / 期日切れ / 期日なし / 状態。「職制で」は職制DB とのつながり：受けた（仮想プロジェクトへのリンク）／受ける（`company.linkProject` の人だけ。主を選んで押す）／まだ（受けられない人）／—（職制が一致しない）。数はハブで数える（`lib/sheets/view.ts`：完了・停止と「完了・停止」タブの行は閉じたもの、期日切れ＝期日 < 今日で閉じていない、期日なしは着手待ちを除く）。行を押すとそのプロジェクトのタスクに絞ったタスクタブへ（いまの絞り込みは保つ）
- タブ「タスク」：No. / PJ / タスク / 完了要件 / 担当 / 関わる人 / 優先度 / 開始 / 期日 / 状態 / 遅れ / 備考。期日切れはハブでも赤で出す
- タブ「ガント」：全体ガントと同じ部品（`components/gantt/Gantt`。日・週・月、今日線）。行は 大分類 → プロジェクト → タスク（`lib/sheets/gantt.ts`）。タスクのバーは開始〜期日（期日だけならその 1 日）、期日の無いタスクは行だけ出してバーなし。プロジェクトのバーは出しているタスクのバーの最も早い日〜最も遅い日。絞り込んだタスクが無いプロジェクトは出さず、バーの無いプロジェクトは最後の「期日未設定」、PJ の無いタスクは「PJなし」にまとめる。色：完了・停止（「完了・停止」タブの行も）は完了、期日切れは締め切り超過、プロジェクトは状態が完了・停止なら完了・配下に期日切れがあれば超過。読み取り専用なので動かせない。名前を押すとそのプロジェクトのタスクタブへ
- 絞り込み（タスク・ガント）：状態（既定は完了・停止を隠す。すべて・状態ごと）、担当（自分・メンバー・メンバー外の名前）、PJ（PJ ID・PJなし）。URL に持ち、タブを切り替えても保つ
- 並べ替え（`lib/sheets/sort.ts`）：プロジェクトの表は PJ ID・プロジェクト・責任者・職制・未完了・期日切れ・期日なし・状態、タスクの表は No.・PJ・タスク・担当・優先度（高 → 中 → 低）・開始・期日・状態を見出しで。ガントは「並び」（既定・開始日・期日・PJ ID・名前・状態）。空の値は向きにかかわらず最後。プロジェクトの表とガントは大分類の中で並ぶ（大分類の順はスプレッドシートの順）。並びは人ごとに覚える（`table_sorts` のキー `companyProjects@<id>` / `companyTasks@<id>` / `companyGantt@<id>`。会社をまたいで同じ並び）。並びの保存は人ごとの設定で、写しには書かない
- メンバーに一致した人は人のページへのリンク（ページが無い人は名前だけ）、一致しない名前はシートの文字のまま
- 管理者（master.edit）には、職制DB への反映を守りで止めた日は「今日は会社DB が大きく変わったので、職制DB への反映を止めました（N 件）」、失敗した日はその理由を出す

### 職制DB とつなぐ（`lib/sheets/link-plan.ts`・`link-apply.ts`、`app/company/_lib/receive.ts`）

会社DB のプロジェクトを職制が「受ける」と、職制DB にそのプロジェクトの仮想プロジェクトが 1 つでき、ログ・お金・予算時間・KGI はそこに積む。プロジェクトとタスクを 2 重に持たないため、線は「職制DB のプロジェクト（`projects.sheet_pj_id`）→ 会社DB の PJ ID」の 1 本だけにし、会社DB には何も書かない。会社DB の表は議事録から作られて担当・職制がよく変わるので、受けたものは毎回の読み込みで自動で追いかける。PL・台帳・財布・時給の式は変えない（仮想プロジェクトもオーダーもふつうのプロジェクト・タスクとして今の式に入る）。

- **下書き**：まだ受けていない会社DB のプロジェクト（職制DB に行は作らない）。職制DB の一覧（表のタブ）の上に「会社DB から（まだ受けていない）N 件」を畳める節で出す（会社DB で完了・停止のものは出さない）
- **受ける**（`company.linkProject`）：会社DB でそのプロジェクトの職制になっている職制（`sheet_projects.shokusei_id`）の職制長と管理者。職制が一致していない行は受けられない。受けると projects に 1 行作る：職制＝会社DB の職制、会社＝その会社、名前＝会社DB の名前（空なら PJ ID）、期間＝その PJ のタスクの日付の範囲、主＝押した人（その職制のメンバーから選べる）、`sheet_pj_id`＝PJ ID。予算時間・KGI は後で職制DB で入れる。同じ会社の同じ PJ ID につながる有効な仮想プロジェクトは 1 つだけ（部分一意インデックス `projects_sheet_link_uq`）
- **タスク**：仮想プロジェクトと同じ職制の人が担当のタスクは職制DB に行を作らない。ログは仮想プロジェクトに書き、任意で会社DB のタスク（その PJ ID のタスク）を選べる（`work_logs.sheet_task_no`）。ほかの職制の人（主な職制が違う、外部でない在籍中のメンバー）が担当のタスクは、受けた時点と毎回の追いかけでオーダーにする：受け手＝担当の主な職制、担当＝その人、件名・開始・期日＝会社DB、`tasks.sheet_task_no`＝No.、金額は未定（null。頼んだ側が決めるまで検収できない）、返事は返事待ちから。完了・停止のタスク・「完了・停止」タブの行・No. が空か会社の中で重なるタスクには作らない
- **メンバー**：同じ職制の担当・関わる人（主な職制が仮想プロジェクトと同じ、外部でない在籍中のメンバー）は、プロジェクトのメンバーになる（自職制のタスクの担当がメンバーになるのと同じ。§1「プロジェクト」）。完了したタスク（状態が完了・「完了・停止」タブの行）の人も残り、停止だけのタスクの人は外れる（「完了・停止」タブで状態が空・ほかの文字の行は停止と決められないので完了として数える）。受けた時点と、追いかけを反映した回に決め直す。線が外れた・しまったプロジェクトでは会社DB の分は入らない。ほかの職制の担当はオーダーの受け手なので入らない
- **毎回の追いかけ**（写しの入れ替えが成功した後、会社ごとに別のトランザクション。失敗しても写しの入れ替えは成功のまま、`link_status = 'failed'` と理由を残す）：計画は純関数 `planCompanyLinks`、反映は `applyLinkActions`
  - 名前・期間は会社DB に合わせる（主・予算時間・KGI は触らない）。つながっている間は職制DB 側で名前・期間・会社・職制を直せない
  - PJ ID が消えた・職制が変わった：ログも検収済みオーダーも無ければ、オーダーごと消してアーカイブ（下書きに戻る）。あれば `sheet_unlinked_at` を入れて線を外し（ページに「会社DB から外れました」）、中の未検収オーダーはログ無しなら削除・ログありなら中止、検収済みは触らない。新しい職制の職制長がまた受けられる
  - オーダーの担当・受け手が変わった／タスクが消えた／担当が同じ職制になった：ログも再依頼も無い未検収 → 削除、ログか再依頼あり → 中止、検収済み → 触らない（印だけ）。中止・検収済みは `tasks.sheet_changed_at` を入れて以後は追いかけない。必要なら新しい担当で作り直す。人が中止したオーダーは作り直さない
  - 件名・開始・期日の変更は未検収のオーダーにだけ合わせる。返事は戻さない
  - 会社DB から来て追いかけているオーダーは、担当・件名・開始・期日・受け手を職制DB で直せず、取り消し・削除もできない（やめるときは状態を中止に）。金額・状態・見込み時間・KPI は直せる
  - 削除・中止は書く直前にもう一度確かめ、読んだ後にログ・検収が入っていたら削除 → 中止 → 切り離すの順に弱める。中止・削除したもののログは消えない。通知は出さず、画面の印だけ
- **大きく崩れた日の守り**：外す・アーカイブ・削除・中止・切り離しの件数 ÷ つながっている件数（仮想プロジェクト＋追いかけているオーダー）が 3 割を超え、かつつながっている件数が 5 以上なら、その回の追いかけはしない（写しの入れ替えはする。メンバーの決め直しは件数に入れない）。`link_status = 'held'` と件数・日時を残し、会社DB の画面と管理者の朝の DM（`company_links`、§10）で知らせる。管理者の「今すぐ読み込む」は守りを越えて反映する。手元では `scripts/sheet-sync-local.ts --links-only [--force]`
- **画面**：仮想プロジェクトのページに「会社DB 〈会社名〉 〈PJ ID〉」の印とリンク、会社DB のタスクの一覧（読むだけ：No.・タスク・担当・期日・状態・オーダー）。オーダーの行に「会社DB」の印と「金額未定」。人のページの「会社のプロジェクト」では、受けた PJ は仮想プロジェクトを開く

## 12. 組織図（`/org`、`lib/org/`）

グループの組織図（Google スプレッドシート「組織図」）を、職制ハブのデザインで見せる読み取り専用のページ。誰がどの部門・職制にいて、何を担当しているか（名前のメモ）を、職制ハブの中で一か所で見られるようにする。正本はスプレッドシートで、直すのもスプレッドシート。組織図の更新はまれなので毎朝は読まず、管理者が直したあとに「読み直す」を押す。職制のプロジェクト・PL・通知・会社DB とはつながない。

### データ

```
org_chart   1 行だけ（id = 1、check）。spreadsheet_id null, sheet_gid int null (読むタブ。null = 表示中のタブの先頭), sheet_title null (最後に読んだタブの名前),
            chart jsonb null (lib/org/chart.ts の OrgChart を丸ごと), synced_at null, ok bool null, error null, last_ok_at null, warnings jsonb (文字の配列)
```

組織図は JSON 1 つで丸ごと持つ。画面は毎回全部を出すだけで、部門・職制・人を個別に検索・集計しないため（表に分けても使い道が無く、入れ替えが 1 行の更新で済む）。人には結びついたメンバーの id（`memberId`）、職制には結びついた職制の id（`shokuseiId`）を入れておき、画面では在籍しているメンバーだけをリンクにする。

### 読み込み（`lib/org/`）

- アダプタ（`lib/sheets/google-sheets.ts` の `createGoogleSheetsGridFetcher`）：会社DB と同じロボット用のアカウント・token の仕組みで、`spreadsheets.get` を 2 回読む（タブの一覧 → 選んだタブの `A1:CZ80` を `includeGridData=true` で。fields は値・メモ・塗りの色・結合だけ）。スコープは `spreadsheets.readonly` のまま、書き込みの API は呼ばない。ロボット用のアカウントは組織図のスプレッドシートの「閲覧者」にする
- タブ（`pickOrgTab`）：管理画面に貼った URL の gid のタブ（無ければ例外）。gid が無ければ表示中のタブのうち並びの先頭
- 読み取り（純関数 `parseOrgChart`）：位置は決め打ちせず、文字と結合セルで読む
  1. 「GROUP TOP」で始まるセル → いちばん上（2 行目以降が名前）
  2. その下で最初に文字のある行 → 部門。結合の範囲がその部門の列、塗りの色はシートの色として記録する（画面の色は部門の名前 → 色のキーで決める）
  3. 「クライアント」で始まる見出しの次の行 → 部門ごとのクライアント（改行区切り）
  4. 「サービス」の見出しの次の行 → 職制ごとのサービス（改行区切り。職制の列と範囲が重なるセル）
  5. その次の文字のある行 → 職制の見出し。職制の列が部門の結合の範囲に入っている部門の職制。職制の見出しが無い部門は、部門の名前の職制を 1 つ置く
  6. それより下の行 → 職制の列の人。空いた行を挟んでも最後の行まで読む。名前の後ろの括弧書き（全角・半角・空白のゆれ）は添え字（兼・代理・委・派。知らない添え字もそのまま出して警告）。メモが「★」で始まる人と、リーダーの塗り（#D0E0E3）の人がリーダー（片方だけの人は警告に出す）。メモは改行のまま持つ
  - fail-closed：「GROUP TOP」「サービス」が無い・部門や職制が 1 つも読めない・取得や書き込みの失敗のときは、前の組織図を残して `ok = false` と error だけを書く
- 結びつけ（`lib/org/link.ts`）：人は括弧書きを外した名前が在籍メンバーの氏名と完全一致（空白は無視）したときだけ。同じ氏名が 2 人以上・一致しない（委・派の人など）は文字のまま。職制は会社DB と同じ照合（名前 → `SHOKUSEI_ALIASES`）に、組織図だけの別名（`ORG_SHOKUSEI_ALIASES`：組織・労務・総務 → hrga）を足す。職制ハブに無い職制（不動産・投資、販売など）はそのまま出して警告に名前を残す。メンバー・職制は作らない
- `sync.ts`：`syncOrgChart(fetcher)`。組織図の入れ替えと職制の色の書き込みは 1 トランザクション。fetcher を差し替えればフィクスチャで流せる（テスト・`scripts/org-sync-local.ts`。このスクリプトは DB 名が `_e2e` / `_manual` で終わる DB にだけ書く）

### 職制の色

組織図の部門の色を、職制ハブの職制の色として使う。色の値の正本は `app/globals.css` の `--color-org-<key>`（塗り）と `--color-org-<key>-fg`（その上の文字。明るい色には濃い文字、濃い色には白）。キーの一覧と部門の名前 → キーの対応は `lib/org/colors.ts` の 1 か所（keiri 経理・秘書 / jinji 人事 / system システム / consulting コンサルティング / creative クリエイティブ / pr PR / ec EC・FC / marketing マーケティング / cs CS / sales セールス）。部門が増えたら、そこに 1 行と CSS に色を足す。

- `shokusei.color` は `"default"`（色なし）かキー。色なしの職制の見た目は色を入れる前と同じ（点もアイコンの色も付けない）
- 管理 → 職制と社内外注の単価 の「色」で選ぶ。組織図を読み込んだとき、結びついた職制の色が `"default"` のままなら、その職制が入る部門の色を入れる（手で選んだ色は上書きしない。1 つの職制が色の違う 2 つの部門に出るときは先に出た方）
- 使うところ（小さく、主張させない）：サイドバーの職制 DB のアイコンの色 / 職制 DB の見出しの前の点 / 全体ガントの職制のまとまりの名前の前の点 / 管理の職制の表の点。組織図のページでは部門の帯・職制の見出しの点・リーダーの印に部門の色を使う

### 権限

`org.view`：ログインしている社員は全員（管理者・職制長・上長・メンバー・代表）。外部の人は見られない。メンバーとのひも付けにも外部の人は入れない。社内で共有している表の写しなので、職制や役割で分けない。書く操作は無い。読み込み元の設定・読み直しと、読み込みの失敗・警告を見るのは `master.edit`（管理者として見ている管理者）。人のページへのリンクは `talent.viewBasic` の人に出す。

### 画面

- `/org`（`app/org/page.tsx`）：上に読み込んだ日時とタブの名前（元のスプレッドシートへのリンクは出さない）。その下に、シートと同じトーナメント表の形のツリー：いちばん上の人 → 線で枝分かれして部門が横一列（シートの順。部門の色の帯）→ 部門から線で枝分かれして職制（職制ハブに無い職制も同じくつなぐ）→ 職制の下に人を縦に並べる。線は `app/org/org.css` の ul/li の疑似要素で描き、部門より下は部門の色を薄く使う。ツリーはページの幅に収まらないので、ツリーの枠の中だけ横スクロールにし、開いたときはいちばん上が見える位置（真ん中）にしておく。右上の切り替え（`app/org/_components/OrgTreeFrame.tsx`。状態は画面の中だけ）：「全体を表示」でツリーを縮めて枠の横幅に収める（既定は等倍）。部門の帯の下にクライアント（件数つき）、職制の見出しの下にサービスをいつも小さく出す。リーダーは部門の色の「リーダー」の印、添え字は名前の後ろに小さく。名前にマウスを乗せる・キーボードでフォーカスするとメモを出す（`components/ui/Tooltip`。改行を保ち、画面の端ではみ出さないよう上下・左右を寄せる。縮めているときも文字は等倍。`aria-describedby` でつなぎ、Esc で閉じる）。メモのある名前には点線の下線。印刷では枠で切らずにツリー全体を出す
- 管理 → 組織図（`app/admin/tabs/OrgChartTab.tsx`、管理者だけ）：スプレッドシートの URL（gid を含めればそのタブ）を保存、「スプレッドシートから読み直す」、最後に読み込んだ日時・成否・部門・職制・人の数・警告


## 13. Notion への写し（`lib/notion/`）

Claude・Duet がプロジェクトの現状を読めるように、職制ごとに公開プロジェクトとそのタスクを Notion の DB に写す。職制ハブが正で、Notion は見るだけの写し（Notion で直しても次の写しで戻る）。Claude・Duet は Notion のコネクタで読めるので、職制ハブに AI 用の口を別に作らずに済む。

- 写す職制：管理 → 職制と単価 の「Notion に写す」（`shokusei.notion_sync`）をチェックした、アーカイブしていない職制。職制ごとに DB を分ける（職制ごとに共有先を変えられ、Claude・Duet も職制単位で読めるため）
- 写すもの：その職制のアーカイブしていない公開プロジェクト（`is_private=false`）と、そのタスク（終わったもの・中止も）。非公開・アーカイブにしたプロジェクトと、そのタスクは Notion のページをゴミ箱に入れる。プロジェクトの職制が変わったら、古い職制の DB のページをゴミ箱に入れて新しい職制の DB に作る。「Notion に写す」を外した・アーカイブした職制のページもゴミ箱に入れる（DB は残す）
- 写さないもの：円（予算・人件費・オーダー金額）・工数・ログの中身・評価・人の情報。ログは職制ハブでも見られる人が限られる（`ledger.view`）ため
- 見える範囲：職制ハブではメンバーは自職制の公開プロジェクトしか見られない。写し先の親ページは、見せてよい人（と Duet を動かす人）だけに共有する。全社に共有すると、職制をまたいで見えるようになる
- Notion の DB：親ページ（env `NOTION_PARENT_PAGE_ID`）の下に、職制ごとに「<職制名>｜プロジェクト」「<職制名>｜タスク」を初回に作り、ID を `notion_databases`（職制 × 種類）に覚える。毎回、名前と列をそろえる（職制名を変えたら DB の名前も変わる。人が列を消したり型を変えても戻る）。DB が消されていたら作り直し、親ページの env を変えたら新しい親の下に作り直す
  - プロジェクト：プロジェクト（名前）・職制・会社・ブランド・ステータス・主・メンバー・期間・KGI・進捗メモ・タスク数・完了タスク・期限切れタスク（終わっていないもののうち期日が今日より前）・次の期日・最終更新（プロジェクトとタスクの更新の新しい方）・職制ハブ（リンク）・ハブID
  - タスク：タスク・プロジェクト（プロジェクトの DB へのリレーション）・職制・親タスク・担当・ステータス・期間（開始〜期日）・完了日・受け手の職制（オーダー）・最終更新・職制ハブ・ハブID
  - 人は Notion のユーザーに結びつけず、名前を選択肢で入れる
- 書き方：行ごとに書いた先の職制とページ・中身の指紋（`notion_rows`）を覚え、同じなら書かない。人が Notion でページを消していたら作り直す。Notion の書き込み上限（1 秒に約 3 回）に合わせて 350ms 空けて 1 本ずつ書き、429 は Retry-After だけ待つ（`lib/notion/client.ts`。Notion の API の形はこのファイルだけが知る）。1 行の失敗は errors に出して続け、その行は次の回に書き直す。職制の DB を用意できない（親ページに接続していない等）ときは、その職制をやめて次の職制へ
- API：`POST /api/cron/notion-sync`（GET も可）。ヘッダ `X-Cron-Secret`（= `CRON_SECRET`）。env `NOTION_TOKEN`（Notion の内部インテグレーション。親ページに接続しておく）・`NOTION_PARENT_PAGE_ID`（親ページの URL か ID）・`APP_ORIGIN` のどれかが無ければ 503 で何も書かない。`?dryRun=1` は Notion にも DB にも書かずに、作る・直す・消すの件数を返す
- いつ：毎朝 8:05（日本時間。8:00 の会社DB の読み込みでつないだプロジェクトの名前が変わったあと）。サーバの deploy ユーザーの crontab が `5 8 * * * /var/www/_shared/scripts/ig-shokusei-hub-notion-sync.sh` を呼ぶ（会社DB の読み込みと同じ形のスクリプト。結果は `/var/www/app/ig-shokusei-hub/shared/notion-sync.log`）
