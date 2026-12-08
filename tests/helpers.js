// テスト用の共通処理：endoflife.date の偽サーバと、テスト用のアプリ起動
// db.js は読み込んだ時点で DATA_DIR に DB を作るため、環境変数を設定してから動的 import する。
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** 偽の endoflife.date API。data を書き換えると応答が変わる。hits で呼ばれた回数を数える */
export async function startMockEol() {
  const mock = {
    down: false,
    hits: {},
    data: {
      laravel: { label: 'Laravel', releases: [
        { name: '13', releaseDate: '2026-03-17', eoasFrom: '2027-09-30', eolFrom: '2028-03-17', isLts: false },
        { name: '12', releaseDate: '2025-02-24', eoasFrom: '2026-08-13', eolFrom: '2027-02-24', isLts: false },
      ] },
      php: { label: 'PHP', releases: [
        { name: '8.2', releaseDate: '2022-12-08', eoasFrom: '2024-12-31', eolFrom: '2026-12-31', isLts: false },
      ] },
      vue: { label: 'Vue', releases: [
        { name: '3.5', releaseDate: '2024-09-03', eoasFrom: null, eolFrom: null, isLts: false },
      ] },
    },
  };
  const server = createServer((req, res) => {
    mock.hits[req.url] = (mock.hits[req.url] || 0) + 1;
    if (mock.down) { res.writeHead(503); return res.end(); }
    res.setHeader('content-type', 'application/json');
    if (req.url === '/api/v1/products/') {
      return res.end(JSON.stringify({ result: Object.entries(mock.data).map(([name, v]) => ({ name, label: v.label })) }));
    }
    const m = req.url.match(/^\/api\/v1\/products\/([^/]+)\/$/);
    if (m && mock.data[m[1]]) return res.end(JSON.stringify({ result: { name: m[1], ...mock.data[m[1]] } }));
    res.writeHead(404); res.end('{}');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  mock.base = `http://127.0.0.1:${server.address().port}/api/v1`;
  mock.close = () => new Promise((r) => server.close(r));
  return mock;
}

/** 一時 DB と偽 API を用意し、アプリを起動する */
export async function startApp({ authUser = '', authPass = '' } = {}) {
  const mock = await startMockEol();
  const dir = mkdtempSync(join(tmpdir(), 'eol-test-'));
  process.env.DATA_DIR = dir;
  process.env.EOL_API_BASE = mock.base;
  const { createHandler } = await import('../src/handler.js');
  const store = await import('../src/db.js');
  const sync = await import('../src/sync.js');
  const silent = { info() {}, error() {} };
  const server = createServer(createHandler({ authUser, authPass, log: silent }));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;

  /** fetch の薄いラッパ。{status, body, headers, text} を返す */
  const req = async (method, path, data, headers = {}) => {
    const init = { method, headers: { ...headers } };
    if (data !== undefined) {
      init.body = typeof data === 'string' ? data : JSON.stringify(data);
      init.headers['content-type'] = 'application/json';
    }
    const r = await fetch(base + path, init);
    const text = await r.text();
    let body = null;
    try { body = text ? JSON.parse(text) : null; } catch { /* HTML など */ }
    return { status: r.status, body, text, headers: r.headers };
  };

  const close = async () => {
    await new Promise((r) => server.close(r));
    await mock.close();
    store.db.close();
    rmSync(dir, { recursive: true, force: true });
  };
  return { base, req, mock, store, sync, close };
}
