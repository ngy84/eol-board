// 起動スクリプト：HTTP サーバと毎日の自動更新を開始する
import { createServer } from 'node:http';
import { db } from './db.js';
import { createHandler } from './handler.js';
import { startScheduler } from './sync.js';

const PORT = Number(process.env.PORT || 8080);
const AUTH_USER = process.env.BASIC_AUTH_USER || '';
const log = {
  info: (...a) => console.log(new Date().toISOString(), ...a),
  error: (...a) => console.error(new Date().toISOString(), ...a),
};

const server = createServer(createHandler({ authUser: AUTH_USER, authPass: process.env.BASIC_AUTH_PASS || '', log }));
server.listen(PORT, () => log.info(`eol-board listening on :${PORT}${AUTH_USER ? ' (basic auth on)' : ''}`));
const scheduler = startScheduler(log);

function shutdown(sig) {
  log.info(`${sig} received, shutting down`);
  scheduler.stop();
  server.close(() => { db.close(); process.exit(0); });
  server.closeIdleConnections?.();
  setTimeout(() => process.exit(0), 5000).unref();
}
for (const s of ['SIGTERM', 'SIGINT']) process.once(s, () => shutdown(s));
