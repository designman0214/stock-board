// node --test tools/test.mjs  (인터넷 없이 가짜 응답으로 확인)
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {parseQuote, zoneOf, streakOf, buildKr} from './update_quotes.mjs';
import {merge, split, overlayFrom} from './apply_board.mjs';

const plan = JSON.parse(readFileSync('data/plan.json', 'utf8')), html = readFileSync('index.html', 'utf8');
const D = '2026-12-30';
const q = (close, diff, rate, o = {}) => ({closePrice: close, compareToPreviousClosePrice: diff, fluctuationsRatio: rate, localTradedAt: D + 'T15:30:00+09:00', marketStatus: 'CLOSE', ...o});
const answers = o => async url => {
  const all = {'index/KOSPI/basic': q('5,300.00', '61.56', '1.18'), 'index/KOSDAQ/basic': q('760.00', '-1.80', '-0.24'),
    'index/KOSPI/trend': {bizdate: '20261230', personalValue: '-1,000', foreignValue: '+2,345', institutionalValue: '-900'},
    'stock/005930/basic': q('183,000', '1,900', '1.05'), 'stock/012450/basic': q('789,000', '12,000', '4.00'), ...o};
  for (const k in all) if (url.endsWith(k)) return all[k];
  throw new Error('HTTP 404');
};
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
  const {data} = await buildKr({fetchJson: answers(), plan, old});
  assert.equal(data.date, D);
  assert.equal(data.stocks.samsung.close, 183000);
  assert.equal(data.stocks.hanwha, undefined);
  assert.ok(data.missing.some(m => m.startsWith('한화에어로: 검산')));
  assert.equal(data.streak, 1);
  assert.deepEqual(data.review, ['삼성전자 구간 변화 buy→wait']);
});
test('장중·과거 날짜는 건너뜀, 휴장일은 같은 결과', async () => {
  assert.ok((await buildKr({fetchJson: answers({'index/KOSPI/basic': q('5,300.00', '61.56', '1.18', {marketStatus: 'OPEN'})}), plan, old})).skip);
  assert.ok((await buildKr({fetchJson: answers(), plan, old: {...old, date: '2027-01-04'}})).skip);
  const a = await buildKr({fetchJson: answers(), plan, old});
  assert.deepEqual(await buildKr({fetchJson: answers(), plan, old: a.data}), a);
});
test('화면: 새 시세는 덮어쓰고 의견과 오래된 시세는 그대로', async () => {
  const overlay = overlayFrom(html), {data} = await buildKr({fetchJson: answers(), plan, old});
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
