// API・静的配信のテスト
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { startApp } from './helpers.js';

const L12 = { product: 'laravel', fw: 'Laravel', ver: '12', rel: '2025-02-24', act: '2026-08-13', eol: '2027-02-24', note: 'ポータル', auto: true };

describe('API', () => {
  let app;
  before(async () => { app = await startApp(); });
  after(async () => { await app.close(); });
  beforeEach(async () => { await app.req('PUT', '/api/items', { items: [] }); });

  it('GET /healthz は 200', async () => {
    const r = await app.req('GET', '/healthz');
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, { ok: true });
  });

  describe('項目の CRUD', () => {
    it('登録・取得・更新・削除ができる', async () => {
      const c = await app.req('POST', '/api/items', L12);
      assert.equal(c.status, 201);
      assert.match(c.body.id, /^[0-9a-f-]{36}$/);
      assert.equal(c.body.auto, 1);

      const l = await app.req('GET', '/api/items');
      assert.equal(l.body.items.length, 1);
      assert.equal(l.body.items[0].fw, 'Laravel');

      const u = await app.req('PUT', `/api/items/${c.body.id}`, { ...L12, note: '変更後', auto: false });
      assert.equal(u.status, 200);
      assert.equal(u.body.note, '変更後');
      assert.equal(u.body.auto, 0);

      const d = await app.req('DELETE', `/api/items/${c.body.id}`);
      assert.equal(d.status, 204);
      assert.equal(d.text, '', '204 には本文を付けない');
      assert.equal((await app.req('GET', '/api/items')).body.items.length, 0);
    });

    it('一覧は EOL の近い順で、EOL 未定は最後', async () => {
      await app.req('POST', '/api/items', { fw: 'B', ver: '1', eol: '' });
      await app.req('POST', '/api/items', { fw: 'C', ver: '1', eol: '2030-01-01' });
      await app.req('POST', '/api/items', { fw: 'A', ver: '1', eol: '2027-01-01' });
      const names = (await app.req('GET', '/api/items')).body.items.map((i) => i.fw);
      assert.deepEqual(names, ['A', 'C', 'B']);
    });

    it('存在しない ID の更新・削除は 404', async () => {
      assert.equal((await app.req('PUT', '/api/items/nope', L12)).status, 404);
      assert.equal((await app.req('DELETE', '/api/items/nope')).status, 404);
    });

    it('必須項目がないと 400', async () => {
      const r = await app.req('POST', '/api/items', { fw: 'Laravel' });
      assert.equal(r.status, 400);
      assert.match(r.body.error, /必須/);
    });

    it('実在しない日付は 400', async () => {
      const r = await app.req('POST', '/api/items', { ...L12, eol: '2027-02-30' });
      assert.equal(r.status, 400);
      assert.match(r.body.error, /eol/);
    });

    it('壊れた JSON は 400', async () => {
      const r = await app.req('POST', '/api/items', '{bad json');
      assert.equal(r.status, 400);
    });

    it('大きすぎる本文は 413', async () => {
      const r = await app.req('POST', '/api/items', { fw: 'x', ver: '1', note: 'a'.repeat(1_100_000) });
      assert.equal(r.status, 413);
    });

    it('未対応のメソッドは 405', async () => {
      assert.equal((await app.req('DELETE', '/api/items')).status, 405);
      assert.equal((await app.req('POST', '/api/items/abc', L12)).status, 405);
    });

    it('未知の API は 404', async () => {
      assert.equal((await app.req('GET', '/api/unknown')).status, 404);
    });
  });

  describe('一括置き換え（JSON 読み込み）', () => {
    it('全件を置き換える', async () => {
      await app.req('POST', '/api/items', L12);
      const r = await app.req('PUT', '/api/items', { items: [{ fw: 'PHP', ver: '8.2' }, { fw: 'Vue', ver: '3.5' }] });
      assert.equal(r.status, 200);
      assert.deepEqual(r.body.items.map((i) => i.fw).sort(), ['PHP', 'Vue']);
    });

    it('1 件でも不正なら何も変えず 400（何件目かを返す）', async () => {
      await app.req('POST', '/api/items', L12);
      const r = await app.req('PUT', '/api/items', { items: [{ fw: 'PHP', ver: '8.2' }, { fw: 'NoVer' }] });
      assert.equal(r.status, 400);
      assert.match(r.body.error, /2 件目/);
      const l = await app.req('GET', '/api/items');
      assert.deepEqual(l.body.items.map((i) => i.fw), ['Laravel'], '元のデータが残っている');
    });

    it('items が配列でなければ 400', async () => {
      assert.equal((await app.req('PUT', '/api/items', { items: 'x' })).status, 400);
    });
  });

  describe('カタログ（endoflife.date の中継）', () => {
    it('製品一覧を返し、2 回目はキャッシュを使う', async () => {
      const before = app.mock.hits['/api/v1/products/'] || 0;
      const a = await app.req('GET', '/api/catalog');
      assert.equal(a.status, 200);
      assert.ok(a.body.data.some((p) => p.id === 'laravel' && p.label === 'Laravel'));
      await app.req('GET', '/api/catalog');
      assert.equal(app.mock.hits['/api/v1/products/'] - before, 1);
    });

    it('製品の日程を画面向けの形に変換して返す', async () => {
      const r = await app.req('GET', '/api/catalog/laravel');
      assert.equal(r.status, 200);
      assert.deepEqual(r.body.data.releases.find((x) => x.ver === '12'),
        { ver: '12', label: '12', rel: '2025-02-24', act: '2026-08-13', eol: '2027-02-24', lts: false });
    });

    it('日付が null の項目は空文字になる', async () => {
      const r = await app.req('GET', '/api/catalog/vue');
      assert.deepEqual([r.body.data.releases[0].act, r.body.data.releases[0].eol], ['', '']);
    });

    it('存在しない製品は 404', async () => {
      assert.equal((await app.req('GET', '/api/catalog/no-such-product')).status, 404);
    });

    it('外部 API が落ちていてキャッシュもなければ 502', async () => {
      app.mock.down = true;
      try {
        const r = await app.req('GET', '/api/catalog/php');
        assert.equal(r.status, 502);
      } finally { app.mock.down = false; }
    });
  });

  describe('静的ファイル', () => {
    it('/ で画面を返す', async () => {
      const r = await app.req('GET', '/');
      assert.equal(r.status, 200);
      assert.match(r.headers.get('content-type'), /text\/html/);
      assert.match(r.text, /<title>/);
    });

    it('app.js を JavaScript として返す', async () => {
      const r = await app.req('GET', '/app.js');
      assert.equal(r.status, 200);
      assert.match(r.headers.get('content-type'), /javascript/);
    });

    it('HEAD は本文なし', async () => {
      const r = await app.req('HEAD', '/');
      assert.equal(r.status, 200);
      assert.equal(r.text, '');
    });

    it('public の外のファイルは返さない（パストラバーサル）', async () => {
      for (const p of ['/../package.json', '/%2e%2e/package.json', '/..%2fsrc%2fdb.js', '/%2e%2e%2f%2e%2e%2fetc%2fpasswd']) {
        const r = await app.req('GET', p);
        assert.equal(r.status, 404, p);
        assert.doesNotMatch(r.text, /"name": "eol-board"|DatabaseSync|root:/, p);
      }
    });

    it('不正なエンコードは 400', async () => {
      assert.equal((await app.req('GET', '/%E0%A4%A')).status, 400);
    });

    it('POST は 405', async () => {
      assert.equal((await app.req('POST', '/index.html', {})).status, 405);
    });
  });
});
