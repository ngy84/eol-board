// Basic 認証のテスト
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp } from './helpers.js';

const basic = (u, p) => ({ authorization: 'Basic ' + Buffer.from(`${u}:${p}`).toString('base64') });

describe('Basic 認証（BASIC_AUTH_USER 設定時）', () => {
  let app;
  before(async () => { app = await startApp({ authUser: 'team', authPass: 'pässwörd' }); });
  after(async () => { await app.close(); });

  it('認証なしは 401 で、認証を促すヘッダを返す', async () => {
    for (const p of ['/', '/api/items']) {
      const r = await app.req('GET', p);
      assert.equal(r.status, 401, p);
      assert.match(r.headers.get('www-authenticate'), /^Basic/);
    }
  });

  it('正しい認証情報なら通る（非 ASCII のパスワードも可）', async () => {
    assert.equal((await app.req('GET', '/api/items', undefined, basic('team', 'pässwörd'))).status, 200);
  });

  it('誤った認証情報は 401', async () => {
    for (const [u, p] of [['team', 'wrong'], ['other', 'pässwörd'], ['team', ''], ['', '']]) {
      assert.equal((await app.req('GET', '/api/items', undefined, basic(u, p))).status, 401, `${u}:${p}`);
    }
    assert.equal((await app.req('GET', '/api/items', undefined, { authorization: 'Bearer x' })).status, 401);
  });

  it('/healthz は認証なしで通る（Docker のヘルスチェック用）', async () => {
    assert.equal((await app.req('GET', '/healthz')).status, 200);
  });
});
