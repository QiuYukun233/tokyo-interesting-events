import test from 'node:test';
import assert from 'node:assert/strict';
import { blurbOf, BLURB_MAX } from './blurb.mjs';

test('a written summary wins over the description', () => {
  assert.equal(blurbOf({ summary: ' 高圆寺老咖啡馆闭店前的最后营业 ', description: '別の話。' }), '高圆寺老咖啡馆闭店前的最后营业');
});

test('without a summary, the first sentence of the description stands in', () => {
  assert.equal(blurbOf({ description: '古本と雑貨が並ぶ月に一度の市。入場無料です。' }), '古本と雑貨が並ぶ月に一度の市。');
});

test('adapter lead-ins are dropped', () => {
  assert.equal(blurbOf({ description: '監督：中島哲也｜家族から目を背けた男の再生を描く。続き。' }), '家族から目を背けた男の再生を描く。');
  assert.equal(blurbOf({ description: '报名期 2026-10-11 〜 2027-01-28｜5Km · 周回コース · アップダウン低' }), '5Km · 周回コース · アップダウン低');
});

test('long text is clipped to one line with an ellipsis', () => {
  const blurb = blurbOf({ description: 'あ'.repeat(300) });
  assert.equal([...blurb].length, BLURB_MAX);
  assert.ok(blurb.endsWith('…'));
  assert.equal([...blurbOf({ summary: '字'.repeat(200) })].length, BLURB_MAX);
});

test('a very short first sentence does not stand alone', () => {
  assert.equal(blurbOf({ description: '開催！詳しくは公式サイトをご覧ください' }), '開催！詳しくは公式サイトをご覧ください');
});

test('nothing useful gives null', () => {
  assert.equal(blurbOf({}), null);
  assert.equal(blurbOf({ summary: '', description: null }), null);
  assert.equal(blurbOf({ description: '入場無料' }), null);
  assert.equal(blurbOf({ description: '監督：誰か｜' }), null);
  assert.equal(blurbOf({ description: '日期精度：公告发布日期（标题未注明具体开业／变更日期）' }), null);
  assert.equal(blurbOf({ description: '関連：アークナイツ、ほかの作品名' }), null);
});

test('newlines and control characters collapse to spaces', () => {
  assert.equal(blurbOf({ summary: 'a\nb\u0000c' }), 'a b c');
});
