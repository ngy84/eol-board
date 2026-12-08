# フレームワークEOL一覧（eol-board）

利用中のフレームワーク・言語ランタイムのバージョンを登録し、サポート終了日（EOL）をチームで共有・俯瞰するツールです。
EOL 日は [endoflife.date](https://endoflife.date/) の公開 API から毎日自動で取り込みます。

- 画面：残り日数で色分けしたタイムライン ＋ 一覧表（EOL の近い順）
- 共有：データはサーバ上の SQLite に保存。チーム全員が同じ一覧を見て編集できる
- 自動更新：毎日 03:00（変更可）に公式日程を取得し、「自動」の項目を更新
- 依存：Node.js 標準機能のみ（npm パッケージなし）。コンテナ 1 つで完結

---

## 1. 構成

```
ブラウザ ──HTTP:8080──▶ [ eol-board コンテナ ]
                          ├─ public/      画面（index.html, app.js）
                          ├─ src/server.js  起動・終了処理
                          ├─ src/handler.js API / 静的配信 / Basic 認証
                          ├─ src/db.js      SQLite（/data/eol.db）
                          └─ src/sync.js    endoflife.date 取得・毎日の自動更新
                                   │
                                   └──HTTPS（社内プロキシ経由）──▶ endoflife.date
```

| 項目 | 内容 |
|---|---|
| ベースイメージ | `node:26-alpine`（Node.js 26 LTS） |
| 実行ユーザー | `node`（非 root） |
| ポート | 8080 |
| データ | `/data/eol.db`（名前付きボリューム `eol-data`） |
| ヘルスチェック | `GET /healthz` |
| 外向き通信 | `endoflife.date` のみ |

```
eol-board/
├── Dockerfile
├── compose.yaml
├── .env.example        環境変数のひな形（プロキシ・認証など）
├── package.json
├── public/             画面
├── src/                サーバ
├── tests/              自動テスト（node:test）
└── samples/sample-items.json   サンプルデータ（画面の JSON 読み込みで投入）
```

---

## 2. 手元の PC で起動する

必要なもの：Docker Desktop など（Docker Compose v2.24 以上）

```bash
cd eol-board
cp .env.example .env      # プロキシ等を設定（次章）
docker compose up -d --build
```

ブラウザで http://localhost:8080 を開きます。

### ポートを変える（8080 が使用中の場合）

`.env` に `HOST_PORT` を書きます。**Dockerfile や compose.yaml は変更しません**（コンテナ内は 8080 固定）。

```dotenv
HOST_PORT=8090
```

`docker compose up -d` で反映し、http://localhost:8090 を開きます。

初回は一覧が空です。サンプルを入れる場合は、画面下の「データの書き出し・読み込み（JSON）」に
`samples/sample-items.json` の中身を貼り付けて「読み込む」を押してください。
claude.ai 版の画面で登録していたデータも、同じ欄からコピーして貼り付ければ移せます。

停止・ログ確認：

```bash
docker compose logs -f     # 起動ログ・自動更新の結果（[sync] で始まる行）
docker compose down        # 停止（データはボリュームに残る）
```

---

## 3. 社内プロキシの内側で動かす

プロキシが関係するのは次の 3 か所です。

### 3-1. イメージの取得・ビルド時

- `node:26-alpine` の取得は Docker デーモンのプロキシ設定に従います
  （Docker Desktop：Settings → Resources → Proxies。Linux：`/etc/systemd/system/docker.service.d/http-proxy.conf`）。
- ビルド中は外部に通信しません（パッケージの追加なし）。HTTPS 検査のあるプロキシでもビルドできます。

### 3-2. 実行時（endoflife.date への取得）

`.env` に設定します。Dockerfile で `NODE_USE_ENV_PROXY=1` を有効にしてあるので、Node.js の `fetch` がこれらの変数を使います。

```dotenv
HTTPS_PROXY=http://proxy.example.co.jp:8080
HTTP_PROXY=http://proxy.example.co.jp:8080
NO_PROXY=localhost,127.0.0.1
```

### 3-3. プロキシが HTTPS を復号する場合（社内 CA）

`self-signed certificate in certificate chain` などのエラーが出る場合は、社内ルート CA の証明書（PEM）を読み込ませます。

1. `certs/corp-ca.pem` に証明書を置く（Windows では `certmgr.msc` →「信頼されたルート証明機関」→ 社内 CA を右クリック →「すべてのタスク」→「エクスポート」→「Base 64 encoded X.509 (.CER)」で保存し、名前を `corp-ca.pem` に変更）
2. `compose.yaml` の `volumes` のコメント行を有効にする
3. `.env` に `NODE_EXTRA_CA_CERTS=/certs/corp-ca.pem` を追加

### 動作確認

画面右上の「公式日程を今すぐ更新」を押し、「更新完了」と出れば外に出られています。
失敗する場合は `docker compose logs` にエラーの理由が出ます。
外に出られない状態でも、画面での登録・閲覧は使えます（日付は手入力）。

---

## 4. 社内サーバへ移す

### 4-1. イメージを移す

サーバからもビルドできるなら、フォルダごとコピーして `docker compose up -d --build` で構いません。
サーバがインターネット（Docker Hub）に出られない場合は、PC でビルドしたイメージをファイルで運びます。

```bash
# PC 側
docker compose build
docker save eol-board:0.1.0 -o eol-board-0.1.0.tar

# サーバ側（tar と eol-board フォルダを配置して）
docker load -i eol-board-0.1.0.tar
docker compose up -d          # --build を付けない
```

PC とサーバで CPU が異なる場合（例：Apple Silicon の Mac → x86 サーバ）は、PC 側で
`docker buildx build --platform linux/amd64 -t eol-board:0.1.0 --load .` でビルドしてください。

### 4-2. データを移す

方法 A（簡単）：PC の画面で JSON を「コピー」→ サーバの画面で貼り付けて「読み込む」。

方法 B（そのまま移す）：ボリュームをバックアップして復元します（次章）。

---

## 5. バックアップと復元

SQLite ファイルの整合性のため、**コンテナを止めてから**取得します。
ボリューム名は `docker volume ls` で確認してください（通常 `<フォルダ名>_eol-data`）。

```bash
docker compose stop
docker run --rm -v eol-board_eol-data:/data -v "$PWD":/backup alpine \
  tar czf /backup/eol-data-$(date +%Y%m%d).tgz -C /data .
docker compose start
```

復元：

```bash
docker compose stop
docker run --rm -v eol-board_eol-data:/data -v "$PWD":/backup alpine \
  sh -c "rm -rf /data/* && tar xzf /backup/eol-data-YYYYMMDD.tgz -C /data"
docker compose start
```

手軽な方法として、画面の JSON 書き出しを定期的に保存しておくのも有効です。

---

## 6. 環境変数

| 変数 | 既定値 | 説明 |
|---|---|---|
| `HOST_PORT` | `8080` | PC・サーバ側の公開ポート（compose.yaml で使用） |
| `PORT` | `8080` | 待ち受けポート |
| `DATA_DIR` | `/data` | SQLite の置き場所 |
| `TZ` | `Asia/Tokyo` | 「今日」と自動更新時刻の基準 |
| `SYNC_TIME` | `03:00` | 毎日の自動更新時刻 |
| `SYNC_ON_START` | `1` | 起動時にも取得する（`0` で無効） |
| `BASIC_AUTH_USER` / `BASIC_AUTH_PASS` | なし | 設定時のみ Basic 認証を有効化（`/healthz` は除外） |
| `HTTPS_PROXY` / `HTTP_PROXY` / `NO_PROXY` | なし | 社内プロキシ |
| `NODE_EXTRA_CA_CERTS` | なし | 社内 CA 証明書のパス |
| `EOL_API_BASE` | `https://endoflife.date/api/v1` | 取得先（社内ミラーを立てる場合など） |

Basic 認証は平文で送られるため、社外に公開する場合は手前のリバースプロキシ（nginx / Traefik 等）で HTTPS 化してください。

---

## 7. 自動更新の仕組み

- 各項目には「製品 ID（endoflife.date の名前。例 `laravel`, `php`, `spring-boot`）」と「自動／手動」の区別があります。
- 画面で候補から名前・バージョンを選ぶと製品 ID が付き、「自動」になります。
- 日付を手で書き換えると自動的に「手動」になり、以後の自動更新で上書きされません。
- 自動更新では、「自動」の項目について製品ごとに公式日程を取得し、リリース日・バグ修正終了日・EOL を比較して、違えば更新します。
- 取得に失敗した場合は前回の値のまま動き続けます（結果は画面下部の「最終更新」とログに表示）。
- 公式データのキャッシュ：製品一覧 7 日、各製品の日程 1 日（自動更新時は必ず再取得）。

endoflife.date の項目の対応：`releaseDate` → リリース日、`eoasFrom` → バグ修正終了日、`eolFrom` → EOL。

---

## 8. API

| メソッド | パス | 内容 |
|---|---|---|
| GET | `/api/items` | 一覧と最終自動更新の結果 |
| POST | `/api/items` | 登録 |
| PUT | `/api/items/:id` | 更新 |
| DELETE | `/api/items/:id` | 削除 |
| PUT | `/api/items` | 一括置き換え（`{"items":[...]}`） |
| GET | `/api/catalog` | endoflife.date の製品一覧 |
| GET | `/api/catalog/:product` | 製品の日程 |
| POST | `/api/sync` | 自動更新を今すぐ実行 |
| GET | `/healthz` | ヘルスチェック |

項目の形式：

```json
{
  "product": "laravel",          // endoflife.date の製品 ID（空なら自動更新なし）
  "fw": "Laravel",               // 表示名（必須）
  "ver": "12",                   // バージョン（必須）
  "rel": "2025-02-24",           // リリース日
  "act": "2026-08-13",           // バグ修正終了日
  "eol": "2027-02-24",           // EOL
  "note": "社内ポータル",
  "auto": true                   // 公式日程で自動更新するか
}
```

---

## 9. 拡張：EOL 通知（未実装・設計メモ）

初期版には含めていません。追加する場合は以下の設計を想定しています。

### 要件

- EOL の **90 日前・30 日前・7 日前・当日** に通知（日数は変更可能）
- 通知先：Slack（Incoming Webhook）、Microsoft Teams（Workflows の Webhook）、メール（社内 SMTP）
- 同じ項目・同じ段階の通知は 1 回だけ送る

### 追加するもの

1. **`src/notify.js`**：通知の判定と送信
   - `checkAndNotify()`：全項目について EOL までの日数を計算し、しきい値に到達した項目を抽出
   - 送信先ごとの関数（`sendSlack(text)` など）。Slack / Teams は `fetch` で Webhook に POST するだけなので追加パッケージ不要
   - メールは SMTP を直接扱うため `nodemailer` の追加が現実的（このときだけ `npm install` のステップを Dockerfile に追加）
2. **テーブル `notifications`**（`src/db.js` に追加）

   ```sql
   CREATE TABLE IF NOT EXISTS notifications (
     item_id   TEXT NOT NULL,
     threshold INTEGER NOT NULL,   -- 90 / 30 / 7 / 0
     eol       TEXT NOT NULL,      -- 送信時点の EOL（EOL が延長されたら再通知の対象にする）
     sent_at   TEXT NOT NULL,
     PRIMARY KEY (item_id, threshold, eol)
   );
   ```

3. **呼び出し位置**：`src/sync.js` の `startScheduler()` 内、`syncAll()` の完了後に `checkAndNotify()` を呼ぶ（日付を最新化してから判定するため）
4. **環境変数**

   | 変数 | 例 | 説明 |
   |---|---|---|
   | `NOTIFY_DAYS` | `90,30,7,0` | 通知するしきい値（日） |
   | `SLACK_WEBHOOK_URL` | `https://hooks.slack.com/...` | 設定時のみ Slack 通知 |
   | `TEAMS_WEBHOOK_URL` | | 設定時のみ Teams 通知 |
   | `SMTP_URL` / `MAIL_TO` / `MAIL_FROM` | `smtp://mail.example.co.jp:25` | 設定時のみメール通知 |
   | `APP_URL` | `http://eol.example.co.jp:8080` | 通知本文に載せる画面の URL |

5. **画面**（任意）：項目ごとに「通知しない」を選べるよう `items` に `notify INTEGER DEFAULT 1` 列を追加

### 注意点

- 社内 SMTP や社内 Teams へはプロキシを通らないことが多いので、`NO_PROXY` にそのホストを追加する
- 初回導入時に、すでにしきい値を過ぎている項目へ一斉に通知が飛ばないよう、導入日に送信済みとして記録する処理（または「当日分のみ送る」判定）を入れる
- 手動テスト用に `POST /api/notify/test` を用意すると設定確認が楽

---

## 10. テスト

Node.js 標準のテストランナー（`node:test`）を使います。追加のパッケージは不要です。
endoflife.date の代わりにテスト内で偽の API サーバを立てるため、ネットワークなしで実行できます。

```bash
# Node.js 22.13 以上が入っている場合
npm test
```

Node.js が入っていない PC では、Docker で実行できます。

```bat
rem Windows（コマンドプロンプト）
docker run --rm -v "%cd%":/app -w /app node:26-alpine node --test
```

```bash
# Mac / Linux / PowerShell
docker run --rm -v "${PWD}:/app" -w /app node:26-alpine node --test
```

| ファイル | 対象 |
|---|---|
| `tests/db.test.js` | 入力検証（必須項目、日付の実在チェック、製品 ID の正規化） |
| `tests/api.test.js` | 登録・更新・削除・一括置き換え、エラー応答（400/404/405/413/502）、カタログ中継とキャッシュ、静的配信とパストラバーサル対策 |
| `tests/sync.test.js` | 自動更新（自動／手動の区別、日程変更の反映、外部 API 障害時、同時実行の抑止）、更新時刻の計算 |
| `tests/auth.test.js` | Basic 認証 |

## 11. 既知の制約

- 同じ項目を 2 人が同時に編集した場合は後から保存した方が残ります（画面は 60 秒ごと・タブを開き直したときに最新化）。
- 画面のフォントは Google Fonts から読み込みます。社内から届かない場合は OS 標準フォントで表示されます（動作に影響なし）。
- `node:sqlite` は Node.js 標準の SQLite モジュールです。Node のバージョンによっては起動時に「実験的機能」の警告がログに出ますが、動作には影響ありません。
