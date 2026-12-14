import test from 'node:test';
import assert from 'node:assert/strict';
import {
  areaOf, isEventLike, labelledValue, parsePeriod, parsePrtimesKeywordPage, parsePrtimesRelease, parsePrtimesSearchPage,
  prtimesKeywordUrl, prtimesSearchUrl, sameEventKey,
} from './prtimes.mjs';

const article = ({ id = 1, href = '/main/html/rd/p/000000067.000025254.html', title = '雨穴の変な世界展。開催', datetime = '2026-09-08T10:00:02+0900', company = '株式会社闇' } = {}) => `
<article id="item-thumbnail-${id}" class="item item-ordinary">
  <div class="thumbnail-title-wrap">
    <a href="${href}" class="link-thumbnail link-thumbnail-ordinary" title="${title}"></a>
    <h3 class="title-item title-item-ordinary">
      <a href="${href}" class="link-title-item link-title-item-ordinary thumbnail-title">${title}</a>
    </h3>
  </div>
  <time datetime="${datetime}" class="time-release">2026年9月8日 10時00分</time>
  <a href="/main/html/searchrlp/company_id/25254" class="link-name-company name-company">
    ${company}
  </a>
</article>`;

const keywordPage = (...articles) => `<html><body>
  <div id="itemThumbnailView">${articles.join('\n')}</div>
  <div id="itemListView">${articles.join('\n')}</div>
</body></html>`;

const release = ({ title = '『Cyberpunk: Edgerunners２』POP-UP SHOP開催！', body = '', keywords = [] } = {}) => `<html><body>
  <h1>${title}</h1>
  <div id="press-release-body">${body}</div>
  <ul>${keywords.map((k) => `<li><a href="/topics/keywords/${encodeURIComponent(k)}">${k}</a></li>`).join('')}</ul>
</body></html>`;

const listing = { url: 'https://prtimes.jp/main/html/rd/p/000000062.000080478.html', title: 'listing title', releasedOn: '2026-11-27', company: '株式会社カイタックファミリー' };
const entry = { id: 'cyberpunk-2077', names: { ja: 'サイバーパンク2077' } };
const context = { listing, entry, today: '2026-12-14' };

test('a keyword URL percent-encodes the term', () => {
  assert.equal(prtimesKeywordUrl('雨穴'), 'https://prtimes.jp/topics/keywords/%E9%9B%A8%E7%A9%B4');
});

test('a keyword page yields each release once, though the page renders the list several times', () => {
  const listings = parsePrtimesKeywordPage(keywordPage(
    article(),
    article({ id: 2, href: '/main/html/rd/p/000001185.000014531.html', title: '『雨穴の家』35万部突破', datetime: '2026-12-10T10:00:00+0900', company: '株式会社双葉社' }),
  ));
  assert.deepEqual(listings, [
    { url: 'https://prtimes.jp/main/html/rd/p/000000067.000025254.html', title: '雨穴の変な世界展。開催', releasedOn: '2026-09-08', company: '株式会社闇' },
    { url: 'https://prtimes.jp/main/html/rd/p/000001185.000014531.html', title: '『雨穴の家』35万部突破', releasedOn: '2026-12-10', company: '株式会社双葉社' },
  ]);
});

test('articles that are not releases are ignored', () => {
  assert.deepEqual(parsePrtimesKeywordPage(keywordPage(article({ href: '/story/12345' }))), []);
  assert.deepEqual(parsePrtimesKeywordPage('<html><body><p>該当なし</p></body></html>'), []);
});

test('event-like headlines are told from product notices', () => {
  assert.equal(isEventLike('『Cyberpunk: Edgerunners２』POP-UP SHOP開催！'), true);
  assert.equal(isEventLike('ゼンレスゾーンゼロ×GiGOキャンペーン第3弾開催のお知らせ'), true);
  assert.equal(isEventLike('初の大規模展覧会『雨穴の変な世界展。』'), true);
  assert.equal(isEventLike('「浮波柚葉」がフィギュアになって登場。あみあみにて予約受付中。'), false);
  assert.equal(isEventLike('『雨穴の家』が発売１か月で35万部突破!!'), false);
});

test('periods are read with and without years, and roll over new year', () => {
  assert.deepEqual(parsePeriod('2026年12月11日（金）～2027年1月4日（月）'), { startDate: '2026-12-11', endDate: '2027-01-04' });
  assert.deepEqual(parsePeriod('2026年10月23日（金）〜2027年1月17日（日）'), { startDate: '2026-10-23', endDate: '2027-01-17' });
  assert.deepEqual(parsePeriod('12月5日(土)～1月31日(日)', { releasedOn: '2026-11-20' }), { startDate: '2026-12-05', endDate: '2027-01-31' });
  assert.deepEqual(parsePeriod('1月10日・11日に幕張メッセにて開催', { releasedOn: '2026-11-19' }), { startDate: '2027-01-10', endDate: '2027-01-11' });
  assert.deepEqual(parsePeriod('12月5日(土)より順次', { releasedOn: '2026-11-20' }), { startDate: '2026-12-05' });
  assert.deepEqual(
    parsePeriod('1周年フェスが2027年1月10日・11日に幕張メッセにて開催！11月19日よりチケット先行抽選受付開始！', { releasedOn: '2026-11-19' }),
    { startDate: '2027-01-10', endDate: '2027-01-11' },
  );
  assert.deepEqual(parsePeriod('２０２６年１２月２１日(月)開催'), { startDate: '2026-12-21' });
});

test('two unrelated dates are not read as a range, and no date means no period', () => {
  assert.deepEqual(parsePeriod('2026年12月5日発売。なお2027年3月1日に第二弾を発表予定'), { startDate: '2026-12-05' });
  assert.equal(parsePeriod('近日開催'), null);
  assert.equal(parsePeriod('10月23日より', {}), null);
});

test('a labelled value is read inline or from the next line, and only from a real label row', () => {
  assert.equal(labelledValue(['■開催期間：2026年12月5日(土)～2027年1月31日(日)'], ['開催期間']), '2026年12月5日(土)～2027年1月31日(日)');
  assert.equal(labelledValue(['会期', '2026年10月23日（金）〜2027年1月17日（日）'], ['会期']), '2026年10月23日（金）〜2027年1月17日（日）');
  assert.equal(labelledValue(['【会場】寺田倉庫 G1ビル'], ['会場']), '寺田倉庫 G1ビル');
  assert.equal(labelledValue(['会期中は会場でしか手に入らないグッズ', '次の行'], ['会期', '会場']), null);
  assert.equal(labelledValue(['・配布期間：2026年12月5日～12月30日'], ['期間']), null);
  assert.equal(labelledValue(['期間 2026年12月26日(土)～2027年1月31日(日)'], ['期間']), '2026年12月26日(土)～2027年1月31日(日)');
  assert.equal(labelledValue(['▼//会場', '幕張メッセ 国際展示場7＆8ホール'], ['会場']), '幕張メッセ 国際展示場7＆8ホール');
  assert.equal(labelledValue(['期間限定オープン！', '会場内の撮影は係の指示に従ってください'], ['期間', '会場']), null);
});

test('area is Tokyo, near Tokyo, nationwide, or nothing', () => {
  assert.equal(areaOf('新宿マルイ アネックス ２ F イベントスペース'), 'tokyo');
  assert.equal(areaOf('幕張メッセ 国際展示場7・8ホール'), 'near');
  assert.equal(areaOf('全国のGiGOグループのお店'), 'nationwide');
  assert.equal(areaOf('ROUND1 各店舗'), 'nationwide');
  assert.equal(areaOf('ピザーラ 全店'), 'nationwide');
  assert.equal(areaOf('松坂屋名古屋店'), null);
});

test('a release with a labelled period and a Tokyo venue becomes a candidate', () => {
  const html = release({
    body: '<p>期間限定オープン！</p><p>開催場所： 新宿マルイ アネックス ２ F イベントスペース<br>開催期間：2026年12月11日（金）～2027年1月4日（月）</p>',
    keywords: ['サイバーパンク', 'エッジランナーズ'],
  });
  const { candidate } = parsePrtimesRelease(html, context);
  assert.equal(candidate.title, '『Cyberpunk: Edgerunners２』POP-UP SHOP開催！');
  assert.equal(candidate.startDate, '2026-12-11');
  assert.equal(candidate.endDate, '2027-01-04');
  assert.equal(candidate.place, '新宿マルイ アネックス ２ F イベントスペース');
  assert.equal(candidate.source, 'PR TIMES');
  assert.equal(candidate.sourceUrl, listing.url);
  assert.equal(candidate.category, 'プレスリリース');
  assert.equal(candidate.description, '関連：サイバーパンク2077');
  assert.equal(candidate.attribution, '株式会社カイタックファミリー');
});

test('a table-style release (label and value in separate cells) is read too', () => {
  const html = release({
    title: 'ホラー作家・雨穴、初の大規模展覧会『雨穴の変な世界展。』開催',
    body: '<p>会期中は会場でしか手に入らないグッズを用意</p><table><tr><th>会期</th><td>2026年10月23日（金）〜2027年1月17日（日）</td></tr><tr><th>会場</th><td>寺田倉庫 G1ビル 5階（東京都品川区東品川2-6-4）</td></tr></table>',
  });
  const { candidate } = parsePrtimesRelease(html, context);
  assert.equal(candidate.startDate, '2026-10-23');
  assert.equal(candidate.endDate, '2027-01-17');
  assert.equal(candidate.place, '寺田倉庫 G1ビル 5階（東京都品川区東品川2-6-4）');
});

test('a nationwide chain collab is kept and marked as such', () => {
  const html = release({
    title: 'ゼンレスゾーンゼロ×GiGOキャンペーン第3弾開催のお知らせ',
    body: '<p>■開催期間：2026年12月5日(土)～2027年1月31日(日)<br>■開催店舗：全国のGiGOグループのお店</p><p>・配布期間：2026年12月5日(土)～2026年12月30日(水)</p>',
  });
  const { candidate } = parsePrtimesRelease(html, context);
  assert.equal(candidate.endDate, '2027-01-31');
  assert.equal(candidate.place, '全国のGiGOグループのお店');
  assert.equal(candidate.category, 'プレスリリース・全国チェーン');
});

test('when the body has no labelled period, the headline supplies it', () => {
  const html = release({
    title: '『アークナイツ：エンドフィールド』1周年フェスが2027年1月10日・11日に幕張メッセにて開催！',
    body: '<p>チケット先行抽選受付を開始しました。</p>',
  });
  const { candidate } = parsePrtimesRelease(html, context);
  assert.equal(candidate.startDate, '2027-01-10');
  assert.equal(candidate.endDate, '2027-01-11');
  assert.equal(candidate.place, '详见新闻稿');
});

test('releases that name nowhere to go, are elsewhere, or are over are skipped with a reason', () => {
  const product = release({ title: '攻殻機動隊コラボリキュール発売', body: '<p>発売日：2026年12月20日</p><p>販売期間：2026年12月20日～2027年1月31日</p>' });
  assert.deepEqual(parsePrtimesRelease(product, context), { skip: 'no_period' });

  const noVenue = release({ title: '『荒野行動』コラボイベント開催', body: '<p>開催期間：2026年12月20日～2027年1月10日</p>' });
  assert.deepEqual(parsePrtimesRelease(noVenue, context), { skip: 'no_venue' });

  const nagoya = release({ title: '士郎正宗の世界展 名古屋会場', body: '<p>会期：2026年12月20日～2027年2月10日</p><p>会場：松坂屋名古屋店</p>' });
  assert.deepEqual(parsePrtimesRelease(nagoya, context), { skip: 'not_tokyo_area' });

  const over = release({ body: '<p>開催期間：2026年10月17日～10月18日</p><p>開催場所：東急プラザ表参道</p>' });
  assert.deepEqual(parsePrtimesRelease(over, context), { skip: 'ended' });

  assert.deepEqual(parsePrtimesRelease('<html><body><h1>x</h1></body></html>', context), { skip: 'no_body' });
});

test('a search-results page is read by structure, not by its hashed class names', () => {
  const html = `<html><body><main>
    <article class="_article_epkdo_1"><a class="_link_epkdo_11" href="/main/html/rd/p/000000067.000025254.html">
      <div><h3 class="_title_epkdo_49">ホラー作家・雨穴、初の大規模展覧会『雨穴の変な世界展。』2026年10月23日（金）より東京・天王洲…</h3>
      <span><time>2026年9月8日 10時00分</time></span></div></a>
      <span><a href="/main/html/searchrlp/company_id/25254">株式会社闇</a></span></article>
    <article class="_article_epkdo_1"><a href="/story/999"><h3>ストーリー記事</h3></a></article>
  </main></body></html>`;
  assert.deepEqual(parsePrtimesSearchPage(html), [{
    url: 'https://prtimes.jp/main/html/rd/p/000000067.000025254.html',
    title: 'ホラー作家・雨穴、初の大規模展覧会『雨穴の変な世界展。』2026年10月23日（金）より東京・天王洲…',
    releasedOn: '2026-09-08',
    company: '株式会社闇',
  }]);
  assert.match(prtimesSearchUrl('雨穴'), /search_word=%E9%9B%A8%E7%A9%B4$/);
});

test('a first-day-only body row is completed by a headline that gives the whole run', () => {
  const html = release({
    title: '『アークナイツ：エンドフィールド』1周年フェスが2027年1月10日・11日に幕張メッセにて開催！',
    body: '<p>▼//会場</p><p>幕張メッセ 国際展示場7＆8ホール</p><p>▼//開催日時</p><p>DAY1 2027年1月10日（日）10:00〜18:00</p>',
  });
  const { candidate } = parsePrtimesRelease(html, context);
  assert.equal(candidate.startDate, '2027-01-10');
  assert.equal(candidate.endDate, '2027-01-11');
  assert.equal(candidate.place, '幕張メッセ 国際展示場7＆8ホール');
});

test('an address row can place a venue whose name alone says nothing', () => {
  const html = release({
    title: '『伊藤潤二 POP UP STORE』開催決定',
    body: '<p>期間 2026年12月26日(土)～2027年1月31日(日)</p><p>会場 柏の葉 蔦屋書店</p><p>所在地</p><p>千葉県柏市若柴227-1</p>',
  });
  assert.equal(parsePrtimesRelease(html, context).candidate.place, '柏の葉 蔦屋書店');
});

test('releases about one run at one place share a key; a different run does not', () => {
  const a = { startDate: '2026-10-23', endDate: '2027-01-17', place: '寺田倉庫 G1ビル 5階（〒140-0002 東京都品川区東品川2-6-4）' };
  const b = { startDate: '2026-10-23', endDate: '2027-01-17', place: '寺田倉庫　G1ビル 5階' };
  assert.equal(sameEventKey(a), sameEventKey(b));
  assert.notEqual(sameEventKey(a), sameEventKey({ ...a, endDate: '2027-02-01' }));
  assert.notEqual(sameEventKey(a), sameEventKey({ ...a, place: '新宿マルイ アネックス' }));
});
