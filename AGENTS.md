# AGENTS.md

AI エージェント（Claude Code など）と開発者向けの作業ルール。

## プロジェクト概要

eol-board：フレームワーク・言語ランタイムの EOL をチームで共有・俯瞰するツール。
Node.js 標準機能のみ（外部 npm パッケージなし）、SQLite、Docker 1 コンテナで動作。詳細は `README.md`。

## 構成

- `src/` サーバ（`server.js` 起動、`handler.js` API・静的配信・認証、`db.js` SQLite、`sync.js` endoflife.date 取得）
- `public/` 画面
- `tests/` 自動テスト（`node:test`）
- `samples/` サンプルデータ

## コマンド

- テスト：`npm test`
- 起動（Docker）：`docker compose up -d --build`（画面は `http://localhost:${HOST_PORT:-8080}`）
- ログ：`docker compose logs -f`

## バージョン管理

- バージョンは `x.y.z`（セマンティックバージョニング）で管理し、リリースごとに Git タグ `vX.Y.Z` を付ける。
- **メジャーバージョン（x）は 0 のまま。** 指示があるまで 1 以上に上げない。
- バージョン更新時は次を同時に揃える：
  - `package.json` の `version`
  - `compose.yaml` の `image: eol-board:X.Y.Z`
  - `README.md` 内のイメージ名・tar ファイル名
- 機能追加は y（マイナー）、修正は z（パッチ）を上げる。

## Git 運用

- ブランチは `main`。リモートは GitHub（`https://github.com/ngy84/eol-board.git`）。
- コミット・push・タグ付けはユーザーの指示があったときだけ行う。
- 次のファイルはコミットしない（`.gitignore` 済み）：`.env`、`certs/*.pem`、`data/`。
  `.env.example` は含める。

## 規約・注意

- 外部 npm パッケージを追加しない（追加が必要なら事前に確認する）。
- Dockerfile / compose.yaml のコンテナ内ポートは 8080 固定。ポート変更は `.env` の `HOST_PORT` で行う。
- 社内プロキシが HTTPS を復号する環境では `certs/corp-ca.pem` と `NODE_EXTRA_CA_CERTS` が必要（README 3-3）。
  証明書は発行元に署名した 1 枚だけを入れる（同名 CA が複数あると検証に失敗する）。
- 不明点は推測で進めず、ユーザーに確認する。
- ドキュメントは日本語。
