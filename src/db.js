// SQLite アクセス層（Node 標準の node:sqlite を使用。外部パッケージなし）
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { HttpError } from './errors.js';

const DATA_DIR = process.env.DATA_DIR || './data';
mkdirSync(DATA_DIR, { recursive: true });

export const db = new DatabaseSync(join(DATA_DIR, 'eol.db'));
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA busy_timeout = 5000;
  CREATE TABLE IF NOT EXISTS items (
    id         TEXT PRIMARY KEY,
    product    TEXT NOT NULL DEFAULT '',   -- endoflife.date の製品ID（例: laravel）。空なら自動更新対象外
    fw         TEXT NOT NULL,              -- 表示名（例: Laravel）
    ver        TEXT NOT NULL,              -- バージョン（endoflife.date の release name と一致させる）
    rel        TEXT NOT NULL DEFAULT '',   -- リリース日 YYYY-MM-DD
    act        TEXT NOT NULL DEFAULT '',   -- バグ修正（アクティブサポート）終了日
    eol        TEXT NOT NULL DEFAULT '',   -- EOL（セキュリティサポート終了日）
    note       TEXT NOT NULL DEFAULT '',
    auto       INTEGER NOT NULL DEFAULT 1, -- 1: 公式日程で自動更新する / 0: 手動入力を優先
    synced_at  TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS cache (
    key        TEXT PRIMARY KEY,           -- 'products' または 'product:<id>'
    json       TEXT NOT NULL,
    fetched_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS meta (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
`);

const now = () => new Date().toISOString();
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
/** 実在する日付か（2026-02-30 などを弾く） */
function isDate(s) {
  const m = DATE.exec(s);
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
}
const FIELDS = ['product', 'fw', 'ver', 'rel', 'act', 'eol', 'note'];

/** 入力を検証・正規化する。不正なら HttpError(400) を投げる */
export function clean(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new HttpError(400, '項目はオブジェクトで指定してください');
  const o = {};
  for (const k of FIELDS) o[k] = String(input?.[k] ?? '').trim().slice(0, 200);
  if (!o.fw || !o.ver) throw new HttpError(400, 'fw と ver は必須です');
  for (const k of ['rel', 'act', 'eol']) if (o[k] && !isDate(o[k])) throw new HttpError(400, `${k} は YYYY-MM-DD 形式の実在する日付で指定してください`);
  o.product = o.product.toLowerCase().replace(/[^a-z0-9._-]/g, '');
  o.auto = input?.auto === false || input?.auto === 0 ? 0 : 1;
  if (!o.product) o.auto = 0;
  return o;
}

export const listItems = () => db.prepare('SELECT * FROM items ORDER BY eol = \'\', eol, fw, ver').all();
export const getItem = (id) => db.prepare('SELECT * FROM items WHERE id = ?').get(id);

function insert(o) {
  const id = randomUUID(), t = now();
  db.prepare(`INSERT INTO items (id, product, fw, ver, rel, act, eol, note, auto, created_at, updated_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(id, o.product, o.fw, o.ver, o.rel, o.act, o.eol, o.note, o.auto, t, t);
  return id;
}

export const createItem = (input) => getItem(insert(clean(input)));

export function updateItem(id, input) {
  if (!getItem(id)) return null;
  const o = clean(input);
  db.prepare(`UPDATE items SET product=?, fw=?, ver=?, rel=?, act=?, eol=?, note=?, auto=?, updated_at=? WHERE id=?`)
    .run(o.product, o.fw, o.ver, o.rel, o.act, o.eol, o.note, o.auto, now(), id);
  return getItem(id);
}

export const deleteItem = (id) => db.prepare('DELETE FROM items WHERE id = ?').run(id).changes > 0;

/** JSON 一括読み込み（全件置き換え）。全件を検証してから、トランザクションで置き換える */
export function replaceAll(list) {
  if (list.length > 5000) throw new HttpError(400, '一度に読み込めるのは 5000 件までです');
  const rows = list.map((x, i) => {
    try { return clean(x); }
    catch (e) { throw new HttpError(400, `${i + 1} 件目: ${e.message}`); }
  });
  db.exec('BEGIN');
  try {
    db.exec('DELETE FROM items');
    for (const r of rows) insert(r);
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  return listItems();
}

export function getCache(key) {
  const r = db.prepare('SELECT json, fetched_at FROM cache WHERE key = ?').get(key);
  return r ? { data: JSON.parse(r.json), fetchedAt: r.fetched_at } : null;
}
export function setCache(key, data) {
  db.prepare('INSERT INTO cache (key, json, fetched_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET json=excluded.json, fetched_at=excluded.fetched_at')
    .run(key, JSON.stringify(data), now());
}
export const getMeta = (k) => db.prepare('SELECT value FROM meta WHERE key = ?').get(k)?.value ?? null;
export const setMeta = (k, v) => db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(k, String(v));
