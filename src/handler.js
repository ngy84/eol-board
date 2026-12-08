// リクエストハンドラ：画面（public/）と API。server.js とテストの両方から使う
import { readFile } from 'node:fs/promises';
import { join, normalize, extname, dirname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { timingSafeEqual, createHash } from 'node:crypto';
import * as store from './db.js';
import { products, releases, syncAll, lastSync } from './sync.js';
import { HttpError } from './errors.js';

const PUBLIC = join(dirname(fileURLToPath(import.meta.url)), '..', 'public');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.png': 'image/png' };
const MAX_BODY = 1_000_000;

function json(res, code, data) {
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
  res.end(JSON.stringify(data));
}
function noContent(res) {
  res.writeHead(204, { 'cache-control': 'no-store' });
  res.end();
}

async function readJson(req) {
  let size = 0; const chunks = [];
  for await (const c of req) {
    size += c.length;
    if (size > MAX_BODY) throw new HttpError(413, 'リクエストが大きすぎます');
    chunks.push(c);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); }
  catch { throw new HttpError(400, 'JSON の形式が正しくありません'); }
}

// 長さの違いで比較時間が変わらないよう、ハッシュ同士を比較する
const digest = (s) => createHash('sha256').update(s).digest();
function makeAuth(user, pass) {
  if (!user) return () => true;
  const want = digest(`${user}:${pass}`);
  return (req) => {
    const [type, val] = (req.headers.authorization || '').split(' ');
    if (type !== 'Basic' || !val) return false;
    return timingSafeEqual(want, digest(Buffer.from(val, 'base64').toString('utf8')));
  };
}

async function api(req, res, path) {
  const m = req.method;
  if (path === '/api/items') {
    if (m === 'GET') return json(res, 200, { items: store.listItems(), lastSync: lastSync() });
    if (m === 'POST') return json(res, 201, store.createItem(await readJson(req)));
    if (m === 'PUT') { // 一括置き換え（JSON 読み込み）
      const b = await readJson(req);
      if (!Array.isArray(b.items)) throw new HttpError(400, 'items 配列が必要です');
      return json(res, 200, { items: store.replaceAll(b.items) });
    }
    throw new HttpError(405, 'Method not allowed');
  }
  const im = path.match(/^\/api\/items\/([\w-]+)$/);
  if (im) {
    if (m === 'PUT') {
      const r = store.updateItem(im[1], await readJson(req));
      if (!r) throw new HttpError(404, '見つかりません');
      return json(res, 200, r);
    }
    if (m === 'DELETE') {
      if (!store.deleteItem(im[1])) throw new HttpError(404, '見つかりません');
      return noContent(res);
    }
    throw new HttpError(405, 'Method not allowed');
  }
  if (path === '/api/catalog' && m === 'GET') return json(res, 200, await products());
  const cm = path.match(/^\/api\/catalog\/([\w.-]+)$/);
  if (cm && m === 'GET') return json(res, 200, await releases(cm[1].toLowerCase()));
  if (path === '/api/sync' && m === 'POST') return json(res, 200, await syncAll());
  throw new HttpError(404, 'Not found');
}

async function staticFile(req, res, path) {
  let rel;
  try { rel = decodeURIComponent(path === '/' ? '/index.html' : path); }
  catch { throw new HttpError(400, 'Bad path'); }
  const file = normalize(join(PUBLIC, rel));
  if (!file.startsWith(PUBLIC + sep)) throw new HttpError(404, 'Not found'); // public/ の外は返さない
  let buf;
  try { buf = await readFile(file); } catch { throw new HttpError(404, 'Not found'); }
  res.writeHead(200, { 'content-type': MIME[extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff' });
  res.end(req.method === 'HEAD' ? undefined : buf);
}

/** http.createServer に渡すハンドラを作る */
export function createHandler({ authUser = '', authPass = '', log = console } = {}) {
  const authorized = makeAuth(authUser, authPass);
  return async (req, res) => {
    let path;
    try { path = new URL(req.url, 'http://x').pathname; } catch { return json(res, 400, { error: 'Bad request' }); }
    if (path === '/healthz') return json(res, 200, { ok: true });
    if (!authorized(req)) {
      res.writeHead(401, { 'www-authenticate': 'Basic realm="eol-board", charset="UTF-8"' });
      return res.end();
    }
    try {
      if (path.startsWith('/api/')) return await api(req, res, path);
      if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'Method not allowed');
      return await staticFile(req, res, path);
    } catch (e) {
      const status = e instanceof HttpError ? e.status : 500;
      if (status >= 500) log.error(req.method, path, e);
      // 本文を読み切らずに返す場合は接続を閉じる（残りの本文で同じ接続の次のリクエストが壊れるため）
      if (status === 413 && !res.headersSent) res.setHeader('connection', 'close');
      if (!res.headersSent) json(res, status, { error: status === 500 ? 'サーバ内部でエラーが発生しました' : e.message });
      else res.end();
    }
  };
}
