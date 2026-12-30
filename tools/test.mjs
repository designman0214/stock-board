// node --test tools/test.mjs  (인터넷 없이 가짜 응답으로 확인)
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {parseQuote, regularClose, zoneOf, streakOf, buildKr, buildUs} from './update_quotes.mjs';
import {merge, split, overlayFrom} from './apply_board.mjs';

const plan = JSON.parse(readFileSync('data/plan.json', 'utf8')), html = readFileSync('index.html', 'utf8');
const D = '2026-12-30';
const q = (close, diff, rate, o = {}) => ({closePrice: close, compareToPreviousClosePrice: diff, fluctuationsRatio: rate, localTradedAt: D + 'T15:30:00+09:00', marketStatus: 'CLOSE', ...o});
const answers = o => async url => {
  const all = {'index/KOSPI/basic': q('5,300.00', '61.56', '1.18'), 'index/KOSDAQ/basic': q('760.00', '-1.80', '-0.24'),
    'index/KOSPI/trend': {bizdate: '20261230', personalValue: '-1,000', foreignValue: '+2,345', institutionalValue: '-900'},
    'stock/005930/basic': q('183,000', '1,900', '1.05'), 'bar/005930': 183000, 'bar/012450': 789000, 'stock/012450/basic': q('789,000', '12,000', '4.00'), ...o};
  for (const k in all) if (url.endsWith(k)) return all[k];
  const m = url.match(/item\/(\d+)\/minute/);
  if (m && all['bar/' + m[1]]) return [{localDateTime: '20261230151900', currentPrice: 1}, {localDateTime: '20261230153000', currentPrice: all['bar/' + m[1]]}];
  throw new Error('HTTP 404');
};
const now = new Date('2026-12-30T07:00:00Z');
const old = {date: '2026-12-29', index: {}, stocks: {}, flow: [{date: '2026-12-28', foreign: 3483}, {date: '2026-12-29', foreign: -4151}]};

test('종가와 등락률이 어긋나면 거절', () => {
  assert.throws(() => parseQuote(q('776,000', '30,000', '5.60')), /검산/);
  assert.equal(parseQuote(q('777,000', '42,000', '5.71')).prev, 735000);
  assert.equal(parseQuote(q('99,000', '1,000', '-1.00')).prev, 100000);
});
test('구간과 연속 일수', () => {
  const p = plan.stocks.samsung;
  assert.deepEqual([150000, 170000, 181100, 183000, 210000].map(c => zoneOf(c, p)), ['stop', 'below', 'buy', 'wait', 'target']);
  assert.equal(streakOf([{foreign: -1}, {foreign: 2}, {foreign: 3}]), 2);
  assert.equal(streakOf([{foreign: 5}, {foreign: -1}]), -1);
});
test('정상 갱신: 틀린 종목은 빼고 나머지는 저장, 재검토 사유 기록', async () => {
  const {data} = await buildKr({fetchJson: answers(), plan, old, now});
  assert.equal(data.date, D);
  assert.equal(data.stocks.samsung.close, 183000);
  assert.equal(data.stocks.hanwha, undefined);
  assert.ok(data.missing.some(m => m.startsWith('한화에어로: 검산')));
  assert.equal(data.streak, 1);
  assert.deepEqual(data.review, ['삼성전자 구간 변화 buy→wait']);
});
test('장중·과거 날짜는 건너뜀, 휴장일은 같은 결과', async () => {
  assert.ok((await buildKr({fetchJson: answers({'index/KOSPI/basic': q('5,300.00', '61.56', '1.18', {marketStatus: 'OPEN'})}), plan, old, now})).skip);
  assert.ok((await buildKr({fetchJson: answers(), plan, old: {...old, date: '2027-01-04'}, now})).skip);
  const a = await buildKr({fetchJson: answers(), plan, old, now});
  assert.deepEqual(await buildKr({fetchJson: answers(), plan, old: a.data, now}), a);
});
test('화면: 새 시세는 덮어쓰고 의견과 오래된 시세는 그대로', async () => {
  const overlay = overlayFrom(html), {data} = await buildKr({fetchJson: answers(), plan, old, now});
  const base = {asofDate: '2026년 12월 29일(화) 장 마감 기준', signals: [{k: '매수 시작 조건', v: ''}], stage: '의견'};
  const meta = structuredClone(base), stocks = [{id: 'samsung', price: '181,100원'}, {id: 'kb', price: '143,500원'}];
  assert.equal(overlay(meta, stocks, data), true);
  assert.equal(stocks[0].price, '183,000원 (+1.05%)');
  assert.match(stocks[1].price, /이전 시세$/);
  assert.equal(meta.asofDate, '2026년 12월 30일(수) 장 마감 기준');
  assert.match(meta.updated, /의견은 12\/29/);
  assert.equal(meta.stage, '의견');
  assert.equal(overlay(structuredClone(base), [], {...data, date: '2026-12-28'}), false);
});
test('바뀐 의견만 합치기', () => {
  const {snap} = split(html), n = merge(snap, {meta: {picks: {kb: {why: '새 글'}}}, stocks: {kb: {teams: {buy: {summary: 'x'}}}}});
  assert.equal(n.meta.picks[1].why, '새 글');
  assert.equal(n.meta.picks[1].buyWhen, snap.meta.picks[1].buyWhen);
  assert.equal(n.stocks[1].teams.buy.summary, 'x');
  assert.equal(n.stocks[1].teams.buy.stance, snap.stocks[1].teams.buy.stance);
  assert.throws(() => merge(snap, {stocks: {nope: {}}}));
});
test('시간외 가격이 아니라 15:30 정규장 종가를 쓴다 (12/30 실제 응답 값)', () => {
  const at = {localTradedAt: D + 'T16:49:22+09:00', marketStatus: 'OPEN', stockExchangeType: {endTime: '1530'}};
  const bars = c => [{localDateTime: '20261230151900', currentPrice: 1}, {localDateTime: '20261230153000', currentPrice: c}, {localDateTime: '20261230154000', currentPrice: 2}];
  assert.deepEqual(regularClose(q('142,200', '-2,600', '-1.80', at), bars(142400), D), {close: 142400, prev: 144800, rate: -1.66});
  assert.deepEqual(regularClose(q('176,200', '-4,900', '-2.71', at), bars(176100), D), {close: 176100, prev: 181100, rate: -2.76});
  assert.equal(regularClose(q('1,588,000', '121,000', '8.25', at), bars(1591000), D).rate, 8.45);
  assert.throws(() => regularClose(q('142,200', '-2,600', '-1.80', at), [], D), /분봉/);
});
test('휴장일과 개장 전 미국 종목은 건너뜀', async () => {
  assert.match((await buildKr({fetchJson: answers(), plan, old, now: new Date('2026-12-31T07:00:00Z')})).skip, /오늘 장이 없음/);
  const {data} = await buildUs({fetchJson: async u => q('140.11', '0', '0', {marketStatus: u.includes('NVDA') ? 'PREOPEN' : 'CLOSE'})});
  assert.equal(data.items.nvda, undefined);
  assert.ok(data.items.nasdaq);
});
