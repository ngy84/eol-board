// 自動更新（endoflife.date との同期）とスケジュール計算のテスト
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { startApp } from './helpers.js';

describe('自動更新', () => {
  let app;
  before(async () => { app = await startApp(); });
  after(async () => { await app.close(); });
  beforeEach(async () => { await app.req('PUT', '/api/items', { items: [] }); app.mock.down = false; });

  const add = async (o) => (await app.req('POST', '/api/items', o)).body;
  const get = async (id) => (await app.req('GET', '/api/items')).body.items.find((i) => i.id === id);

  it('「自動」の項目は公式日程で上書きされる', async () => {
    const a = await add({ product: 'laravel', fw: 'Laravel', ver: '12', eol: '2020-01-01', auto: true });
    const r = await app.req('POST', '/api/sync');
    assert.equal(r.status, 200);
    assert.equal(r.body.updated, 1);
    const after = await get(a.id);
    assert.deepEqual([after.rel, after.act, after.eol], ['2025-02-24', '2026-08-13', '2027-02-24']);
    assert.ok(after.synced_at);
  });

  it('「手動」の項目は変更しない', async () => {
    const m = await add({ product: 'laravel', fw: 'Laravel', ver: '12', eol: '2030-12-31', auto: false });
    const r = await app.req('POST', '/api/sync');
    assert.equal(r.body.checked, 0);
    assert.equal((await get(m.id)).eol, '2030-12-31');
  });

  it('製品 ID がない項目は自動更新の対象外（auto は 0 になる）', async () => {
    const x = await add({ fw: '社内ライブラリ', ver: '1.0', eol: '2027-01-01', auto: true });
    assert.equal(x.auto, 0);
  });

  it('公式データにないバージョンは警告を出し、値は変えない', async () => {
    const a = await add({ product: 'laravel', fw: 'Laravel', ver: '99', eol: '2027-01-01', auto: true });
    const r = await app.req('POST', '/api/sync');
    assert.equal(r.body.updated, 0);
    assert.ok(r.body.errors.some((e) => /99/.test(e)));
    assert.equal((await get(a.id)).eol, '2027-01-01');
  });

  it('日程が同じなら変更件数に数えない', async () => {
    await add({ product: 'php', fw: 'PHP', ver: '8.2', rel: '2022-12-08', act: '2024-12-31', eol: '2026-12-31', auto: true });
    assert.equal((await app.req('POST', '/api/sync')).body.updated, 0);
  });

  it('公式日程が変わったら次の更新で反映される（EOL 延長など）', async () => {
    const a = await add({ product: 'php', fw: 'PHP', ver: '8.2', auto: true });
    await app.req('POST', '/api/sync');
    const orig = app.mock.data.php.releases[0].eolFrom;
    app.mock.data.php.releases[0].eolFrom = '2027-06-30';
    try {
      const r = await app.req('POST', '/api/sync');
      assert.equal(r.body.updated, 1);
      assert.equal((await get(a.id)).eol, '2027-06-30');
    } finally { app.mock.data.php.releases[0].eolFrom = orig; }
  });

  it('外部 API が落ちていても失敗せず、前回の値で続ける', async () => {
    const a = await add({ product: 'laravel', fw: 'Laravel', ver: '13', auto: true });
    await app.req('POST', '/api/sync');
    app.mock.down = true;
    const r = await app.req('POST', '/api/sync');
    assert.equal(r.status, 200);
    assert.ok(r.body.errors.length > 0);
    assert.equal((await get(a.id)).eol, '2028-03-17');
  });

  it('同時に呼ばれても外部への取得は 1 回にまとまる', async () => {
    await add({ product: 'vue', fw: 'Vue', ver: '3.5', auto: true });
    const key = '/api/v1/products/vue/', before = app.mock.hits[key] || 0;
    const rs = await Promise.all([app.sync.syncAll(), app.sync.syncAll(), app.sync.syncAll()]);
    assert.equal(app.mock.hits[key] - before, 1);
    assert.ok(rs[0] === rs[1] && rs[1] === rs[2]);
  });

  it('最終更新の結果が一覧 API に載る', async () => {
    await app.req('POST', '/api/sync');
    const l = await app.req('GET', '/api/items');
    assert.ok(l.body.lastSync?.at);
    assert.equal(typeof l.body.lastSync.updated, 'number');
  });
});

describe('スケジュール計算', () => {
  // 読み込みは before で行う（describe 直下で import すると、環境変数の設定前に db.js が初期化されるため）
  let parseSyncTime, nextRunAt;
  before(async () => { ({ parseSyncTime, nextRunAt } = await import('../src/sync.js')); });

  it('SYNC_TIME を解釈する。不正な値は 03:00', () => {
    assert.deepEqual(parseSyncTime('04:30'), [4, 30]);
    assert.deepEqual(parseSyncTime('7:05'), [7, 5]);
    for (const v of [undefined, '', '25:00', '12:60', 'abc', '3']) assert.deepEqual(parseSyncTime(v), [3, 0], String(v));
  });

  it('今日の時刻を過ぎていれば翌日、まだなら今日', () => {
    const from = new Date(2026, 11, 8, 10, 0);
    assert.deepEqual(nextRunAt(from, 3, 0), new Date(2026, 11, 9, 3, 0));
    assert.deepEqual(nextRunAt(from, 23, 0), new Date(2026, 11, 8, 23, 0));
    assert.deepEqual(nextRunAt(from, 10, 0), new Date(2026, 11, 9, 10, 0), 'ちょうどの時刻は翌日');
  });

  it('月末・年末をまたぐ', () => {
    assert.deepEqual(nextRunAt(new Date(2026, 11, 31, 5, 0), 3, 0), new Date(2027, 0, 1, 3, 0));
  });
});
