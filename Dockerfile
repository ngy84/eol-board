# フレームワークEOL一覧（eol-board）
# 外部 npm パッケージを使わないため、npm install のステップはありません。
# Node.js 26 は LTS（セキュリティサポートは 2029-04-30 まで）。
FROM node:26-alpine

ENV NODE_ENV=production \
    PORT=8080 \
    DATA_DIR=/data \
    TZ=Asia/Tokyo \
    SYNC_TIME=03:00 \
    # HTTPS_PROXY / HTTP_PROXY / NO_PROXY を Node の fetch に使わせる
    NODE_USE_ENV_PROXY=1

# ※ tzdata は入れない。Node.js は内蔵の ICU でタイムゾーンを扱うため TZ=Asia/Tokyo がそのまま効く。
#   （ビルド中に外部へ通信しないので、HTTPS 検査のある社内プロキシ内でもビルドできる）

WORKDIR /app
COPY package.json ./
COPY src ./src
COPY public ./public

# データ置き場を node ユーザー（非 root）の所有にする
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME ["/data"]
EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:${PORT}/healthz || exit 1

CMD ["node", "src/server.js"]
