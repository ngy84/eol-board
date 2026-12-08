// 入力検証（clean）のテスト
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

describe('入力検証 clean()', () => {
  let clean, db, dir;
  before(async () => {
    dir = mkdtempSync(join(tmpdir(), 'eol-db-'));
    process.env.DATA_DIR = dir;
    ({ clean, db } = await import('../src/db.js'));
  });
  after(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });

  it('前後の空白を除き、文字列に揃える', () => {
    const o = clean({ fw: '  Laravel ', ver: 12, note: ' a ' });
    assert.equal(o.fw, 'Laravel');
    assert.equal(o.ver, '12');
    assert.equal(o.note, 'a');
  });

  it('fw と ver は必須（400）', () => {
    assert.throws(() => clean({ fw: 'x' }), { status: 400 });
    assert.throws(() => clean({ ver: '1' }), { status: 400 });
    assert.throws(() => clean({ fw: '   ', ver: '1' }), { status: 400 });
  });

  it('オブジェクト以外は 400', () => {
    for (const v of [null, 'x', 1, []]) assert.throws(() => clean(v), { status: 400 }, String(v));
  });

  it('日付は YYYY-MM-DD の実在する日付のみ', () => {
    assert.doesNotThrow(() => clean({ fw: 'x', ver: '1', eol: '2028-02-29' }));
    for (const d of ['2027-02-29', '2026-13-01', '2026-00-10', '2026/01/01', '20260101', '2026-1-1']) {
      assert.throws(() => clean({ fw: 'x', ver: '1', eol: d }), { status: 400 }, d);
    }
  });

  it('空の日付は許可（未定）', () => {
    assert.equal(clean({ fw: 'x', ver: '1', eol: '' }).eol, '');
  });

  it('製品 ID は小文字化し、使えない文字を除く', () => {
    assert.equal(clean({ fw: 'x', ver: '1', product: 'Spring-Boot' }).product, 'spring-boot');
    assert.equal(clean({ fw: 'x', ver: '1', product: '../evil?x=1' }).product, '..evilx1');
  });

  it('auto は false/0 のときだけ 0。製品 ID がなければ常に 0', () => {
    assert.equal(clean({ fw: 'x', ver: '1', product: 'php' }).auto, 1);
    assert.equal(clean({ fw: 'x', ver: '1', product: 'php', auto: false }).auto, 0);
    assert.equal(clean({ fw: 'x', ver: '1', product: 'php', auto: 0 }).auto, 0);
    assert.equal(clean({ fw: 'x', ver: '1', auto: true }).auto, 0);
  });

  it('長すぎる文字列は 200 文字で切る', () => {
    assert.equal(clean({ fw: 'x', ver: '1', note: 'あ'.repeat(500) }).note.length, 200);
  });
});
