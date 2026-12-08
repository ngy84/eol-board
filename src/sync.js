// endoflife.date API v1 からの取得と、登録済み項目の自動更新
import { db, getCache, setCache, setMeta, getMeta } from './db.js';
import { HttpError } from './errors.js';

const API = (process.env.EOL_API_BASE || 'https://endoflife.date/api/v1').replace(/\/$/, '');
const PRODUCTS_TTL = 7 * 864e5;   // 製品一覧のキャッシュ有効期間
const RELEASES_TTL = 1 * 864e5;   // 各製品の日程のキャッシュ有効期間
const TIMEOUT = 15000;

const d = (v) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : '');

// 取得失敗は 502（外部 API の問題）、製品が存在しないときは 404 として扱う
async function getJson(url) {
  let res;
  try { res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT), headers: { accept: 'application/json' } }); }
  catch (e) { throw new HttpError(502, `endoflife.date に接続できません: ${e.cause?.message || e.message}`); }
  if (res.status === 404) throw new HttpError(404, `endoflife.date に該当する製品がありません: ${url}`);
  if (!res.ok) throw new HttpError(502, `endoflife.date が HTTP ${res.status} を返しました`);
  try { return await res.json(); }
  catch { throw new HttpError(502, 'endoflife.date の応答を解釈できません'); }
}

const fresh = (c, ttl) => c && Date.now() - Date.parse(c.fetchedAt) < ttl;

/** 製品一覧 [{id, label}]。取得失敗時は古いキャッシュを返す */
export async function products({ force = false } = {}) {
  const c = getCache('products');
  if (!force && fresh(c, PRODUCTS_TTL)) return c;
  try {
    const j = await getJson(`${API}/products/`);
    const raw = Array.isArray(j?.result) ? j.result : Array.isArray(j) ? j : null;
    if (!raw) throw new HttpError(502, 'endoflife.date の製品一覧の形式が想定と違います');
    const list = raw.map((p) => ({ id: p.name, label: p.label || p.name })).filter((p) => p.id);
    setCache('products', list);
    return getCache('products');
  } catch (e) {
    if (c) return { ...c, stale: true, error: e.message };
    throw e;
  }
}

/** 製品の日程 [{ver, rel, act, eol, lts}]。取得失敗時は古いキャッシュを返す */
export async function releases(product, { force = false } = {}) {
  const key = `product:${product}`, c = getCache(key);
  if (!force && fresh(c, RELEASES_TTL)) return c;
  try {
    const j = await getJson(`${API}/products/${encodeURIComponent(product)}/`);
    const r = j.result || {};
    const data = {
      id: r.name || product,
      label: r.label || product,
      releases: (r.releases || []).map((x) => ({
        ver: String(x.name),
        label: x.label || String(x.name),
        rel: d(x.releaseDate),
        act: d(x.eoasFrom),
        eol: d(x.eolFrom),
        lts: !!x.isLts,
      })),
    };
    setCache(key, data);
    return getCache(key);
  } catch (e) {
    if (c) return { ...c, stale: true, error: e.message };
    throw e;
  }
}

/**
 * 自動更新が有効（auto=1）な項目を、公式日程で上書きする。
 * 戻り値: { checked, updated, errors[] }
 */
let running = null;
/** 同時に呼ばれても（ボタン連打・定時実行と重なる等）実行は 1 回にまとめる */
export function syncAll() {
  running ??= doSync().finally(() => { running = null; });
  return running;
}

async function doSync() {
  const items = db.prepare("SELECT * FROM items WHERE auto = 1 AND product <> ''").all();
  const byProduct = group(items);
  const result = { checked: items.length, updated: 0, errors: [] };
  const upd = db.prepare('UPDATE items SET rel=?, act=?, eol=?, synced_at=?, updated_at=? WHERE id=?');
  const touch = db.prepare('UPDATE items SET synced_at=? WHERE id=?');

  for (const [product, list] of byProduct) {
    let rs;
    try { rs = await releases(product, { force: true }); }
    catch (e) { result.errors.push(`${product}: ${e.message}`); continue; }
    if (rs.stale) result.errors.push(`${product}: ${rs.error}（前回の値を使用）`);
    const t = new Date().toISOString();
    for (const it of list) {
      const r = rs.data.releases.find((x) => x.ver === it.ver);
      if (!r) { result.errors.push(`${it.fw} ${it.ver}: 公式データにこのバージョンがありません`); continue; }
      if (r.rel !== it.rel || r.act !== it.act || r.eol !== it.eol) {
        upd.run(r.rel, r.act, r.eol, t, t, it.id);
        result.updated++;
      } else touch.run(t, it.id);
    }
  }
  setMeta('last_sync', JSON.stringify({ at: new Date().toISOString(), ...result }));
  return result;
}

function group(items) {
  const m = new Map();
  for (const i of items) m.set(i.product, [...(m.get(i.product) || []), i]);
  return m;
}

export const lastSync = () => { const v = getMeta('last_sync'); return v ? JSON.parse(v) : null; };

/** SYNC_TIME（"HH:MM"）を解釈する。不正な値は 03:00 */
export function parseSyncTime(v) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(v || '').trim());
  if (!m || +m[1] > 23 || +m[2] > 59) return [3, 0];
  return [+m[1], +m[2]];
}

/** 次に実行する日時（from より後で最初の h:m） */
export function nextRunAt(from, h, m) {
  const t = new Date(from.getFullYear(), from.getMonth(), from.getDate(), h, m);
  if (t <= from) t.setDate(t.getDate() + 1);
  return t;
}

/** 毎日 SYNC_TIME（既定 03:00、コンテナの TZ 基準）に syncAll を実行。起動時にも1回実行。stop() で停止 */
export function startScheduler(log = console) {
  const [h, m] = parseSyncTime(process.env.SYNC_TIME);
  const timers = new Set();
  const later = (fn, ms) => { const t = setTimeout(() => { timers.delete(t); fn(); }, ms); timers.add(t); };
  const run = () => syncAll()
    .then((r) => log.info(`[sync] checked=${r.checked} updated=${r.updated} errors=${r.errors.length}`))
    .catch((e) => log.error('[sync] failed', e));
  const next = () => {
    const n = new Date(), t = nextRunAt(n, h, m);
    later(() => { run(); next(); }, t - n);
    log.info(`[sync] next run at ${t.toString()}`);
  };
  if (process.env.SYNC_ON_START !== '0') later(run, 3000);
  next();
  return { stop: () => { for (const t of timers) clearTimeout(t); timers.clear(); } };
}
