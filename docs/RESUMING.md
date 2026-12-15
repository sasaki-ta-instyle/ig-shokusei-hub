# ig-shokusei-hub 再開手順

セッションを終えたり別の Mac に切り替えた後で、`ig-shokusei-hub`（職制ハブ）の開発・運用を再開するためのチェックリスト。

> 秘密値そのものはここに書かない（取得元だけ書く）。

---

## 0. 基本情報

| 項目 | 値 |
|---|---|
| 公開 URL | `https://app.instyle.group/ig-shokusei-hub/` |
| GitHub | `https://github.com/sasaki-ta-instyle/ig-shokusei-hub` |
| ConoHa デプロイ先 | `/var/www/app/ig-shokusei-hub/` |
| 共有 env | `/var/www/_shared/apps/app-ig-shokusei-hub.env`（deploy 所有・chmod 600） |
| PM2 名 | `app-ig-shokusei-hub` |
| ポート | `3017`（`~/Workspace/docs/conoha-port-registry.md` に登録済み） |
| Healthcheck | `/ig-shokusei-hub/api/health` |
| USE_DB | `true`（ConoHa Postgres） |
| 仕様 | `docs/spec.md` / 作業の持ち場とルールは `CLAUDE.md` |

---

## 1. ローカルで動かす

```bash
brew install pnpm postgresql@16
brew services start postgresql@16
export PATH="/opt/homebrew/opt/postgresql@16/bin:$PATH"
createdb ig_shokusei_hub

cd ~/Workspace/ig-shokusei-hub
pnpm install
cp .env.example .env.local   # 値を埋める（下表）
pnpm migrate
pnpm seed
pnpm fixtures                # 例のデータが欲しいときだけ。本番では止まる
pnpm dev                     # http://localhost:3017/ig-shokusei-hub/
```

`.env.local`（git に入れない）:

| キー | ローカルの値 |
|---|---|
| `DATABASE_URL` | `postgres://localhost:5432/ig_shokusei_hub` |
| `SEED_INITIAL_PASSWORD` | 8 文字以上の任意の値（例 `devpass1234`） |
| `AUTH_MODE` | `open`（ログインなし）か `password`。**無い・不正だと起動しない** |

DB を作り直すとき: `dropdb ig_shokusei_hub && createdb ig_shokusei_hub && pnpm migrate && pnpm seed && pnpm fixtures`。

## 2. AUTH_MODE の切り替え

- `open`: ログイン不要。サイドバー下の「表示する人」で選んだメンバーとして動く（cookie `igsh_viewas`、無ければ管理者 佐々木）。権限は選んだ人の役割どおり。本番は `google`（instyle.group の Google アカウントでログイン）。うまくいかないときは env を `open` に戻して PM2 を reload する
- `password`: メンバーごとのパスワードでログイン。全ページ・全 API を保護
- 切り替えは env を書き換えて再起動するだけ。open → password に戻したら、各メンバーのパスワードを `/admin` のメンバータブで設定し直してから案内する（seed 直後は全員 `SEED_INITIAL_PASSWORD`）

---

## 3. 本番の作り

- 認証は `AUTH_MODE=google`（instyle.group の Google アカウント）。env に無い・不正だと PM2 起動直後に `起動を止めます` で落ちる
- マイグレーションはデプロイのたびにサーバ側で `node scripts/migrate.mjs` を流す（`deploy-prod.yml`）。ConoHa Postgres は `127.0.0.1` でしか受けないため、GitHub ランナーからは流さない
- seed（職制・メンバー・会社・期）はサーバ側で流す。fixtures は本番では止まる
- デプロイ：「本番にあげて」→ `gh workflow run deploy-prod.yml --ref main` → `gh run watch` → `curl -sSLo /dev/null -w "%{http_code}\n" https://app.instyle.group/ig-shokusei-hub/api/health` で 200

---

## 4. 本番の確認・ログ

```bash
ssh conoha-deploy 'pm2 logs app-ig-shokusei-hub --lines 50 --nostream'
ssh conoha-deploy 'grep -c "^AUTH_MODE=google$" /var/www/_shared/apps/app-ig-shokusei-hub.env'   # 1 なら google。値そのものは出さない
```

起動時ログに `[ig-shokusei-hub] AUTH_MODE=google` が出ていれば env は読めている。
