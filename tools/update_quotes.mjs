// 시세 자동 갱신(AI 사용 없음). 사용: node tools/update_quotes.mjs [kr|us]
// kr: 국내 장 마감 시세 → data/quotes.json   us: 밤사이 미국 시세 → data/us.json
// 값이 서로 맞지 않으면 쓰지 않습니다. 휴장일에는 날짜가 그대로라 파일이 바뀌지 않습니다.
import {readFileSync, writeFileSync, existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

const M = 'https://m.stock.naver.com/api', A = 'https://api.stock.naver.com';
const read = p => existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : null;
export const num = v => {
  const n = Number(String(v ?? '').replace(/[,\s+]/g, ''));
  if (v === null || v === undefined || v === '' || !Number.isFinite(n)) throw new Error(`숫자가 아님: ${v}`);
  return n;
};
const dateOf = s => {
  const m = String(s ?? '').match(/^(\d{4})-?(\d{2})-?(\d{2})/);
  if (!m) throw new Error(`날짜가 아님: ${s}`);
  return `${m[1]}-${m[2]}-${m[3]}`;
};

// 종가·전일 대비·등락률이 서로 맞는지 검산한다
export function parseQuote(j, {limit = Infinity} = {}) {
  const close = num(j.closePrice), rate = num(j.fluctuationsRatio);
  let diff = num(j.compareToPreviousClosePrice);
  if (rate && Math.sign(diff) !== Math.sign(rate)) diff = Math.abs(diff) * Math.sign(rate);
  const prev = close - diff;
  if (close <= 0 || prev <= 0) throw new Error(`가격 이상: ${close}`);
  if (Math.abs(diff / prev * 100 - rate) > 0.06) throw new Error(`검산 실패: 종가 ${close}, 전일 대비 ${diff}, 등락률 ${rate}`);
  if (Math.abs(rate) > limit) throw new Error(`가격제한폭 초과: ${rate}`);
  return {close, prev, rate, date: dateOf(j.localTradedAt), status: j.marketStatus};
}

// 한국거래소 정규장 종가. 네이버의 closePrice는 장 마감 뒤에도 시간외·대체거래소 거래로 바뀌므로,
// 마감 동시호가가 체결되는 15:30 분봉 가격을 쓴다. basic의 전일 값(prev)은 정규장 종가다.
export function regularClose(basic, bars, date) {
  const q = parseQuote(basic, {limit: 30.1});
  if (q.date !== date) throw new Error(`날짜 다름 ${q.date}`);
  const at = date.replaceAll('-', '') + (basic.stockExchangeType?.endTime ?? '1530') + '00';
  const bar = Array.isArray(bars) && bars.find(b => String(b.localDateTime) === at);
  if (!bar) throw new Error('정규장 종가 분봉 없음');
  const close = num(bar.currentPrice ?? bar.closePrice), rate = Math.round((close - q.prev) / q.prev * 1e4) / 100;
  if (close <= 0 || Math.abs(rate) > 30.1) throw new Error(`가격 이상: ${close}`);
  return {close, prev: q.prev, rate};
}
export const kstDate = d => new Date(d.getTime() + 9 * 3600e3).toISOString().slice(0, 10);

export function zoneOf(close, p) {
  if (!p?.zone) return null;
  if (close <= p.stop) return 'stop';
  if (close >= p.tp) return 'target';
  if (close < p.zone[0]) return 'below';
  return close <= p.zone[1] ? 'buy' : 'wait';
}

// 외국인 연속 순매수(+)·순매도(-) 일수
export function streakOf(flow) {
  let n = 0;
  const s = Math.sign(flow.at(-1)?.foreign ?? 0);
  for (let i = flow.length - 1; i >= 0 && s && Math.sign(flow[i].foreign) === s; i--) n++;
  return n * s;
}

async function get(url) {
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(url, {headers: {'user-agent': 'Mozilla/5.0', accept: 'application/json'}, signal: AbortSignal.timeout(15000)});
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return await r.json();
    } catch (e) {
      if (i >= 2) throw new Error(`${url}: ${e.message}`);
      await new Promise(f => setTimeout(f, 3000 * (i + 1)));
    }
  }
}

export async function buildKr({fetchJson, plan, old, now = new Date()}) {
  const kospi = parseQuote(await fetchJson(`${M}/index/KOSPI/basic`));
  if (kospi.status !== 'CLOSE') return {skip: `장이 아직 끝나지 않음(${kospi.status})`};
  if (kospi.date !== kstDate(now)) return {skip: `오늘 장이 없음(마지막 시세 ${kospi.date})`};
  if (old && kospi.date < old.date) return {skip: '저장된 값보다 오래된 시세'};
  const date = kospi.date, missing = [];
  const same = old?.date === date ? old : null; // 같은 날 다시 돌면 이미 받은 값은 지킨다
  const pick = q => ({close: q.close, rate: q.rate});

  let kosdaq = same?.index.kosdaq ?? null;
  try {
    const q = parseQuote(await fetchJson(`${M}/index/KOSDAQ/basic`));
    if (q.date !== date) throw new Error(`날짜 다름 ${q.date}`);
    kosdaq = pick(q);
  } catch (e) { if (!kosdaq) missing.push(`코스닥: ${e.message}`); }

  let today = same?.flow.find(f => f.date === date) ?? null;
  try {
    const t = await fetchJson(`${M}/index/KOSPI/trend`);
    if (dateOf(t.bizdate) !== date) throw new Error(`날짜 다름 ${t.bizdate}`);
    today = {date, foreign: num(t.foreignValue), institution: num(t.institutionalValue), person: num(t.personalValue)};
  } catch (e) { if (!today) missing.push(`수급: ${e.message}`); }
  const flow = [...(old?.flow ?? []).filter(f => f.date < date), ...(today ? [today] : [])].slice(-20);

  const stocks = {};
  for (const [id, p] of Object.entries(plan.stocks)) {
    try {
      const basic = await fetchJson(`${M}/stock/${p.code}/basic`), d = date.replaceAll('-', '');
      const q = regularClose(basic, await fetchJson(`${A}/chart/domestic/item/${p.code}/minute?startDateTime=${d}1500&endDateTime=${d}1700`), date);
      stocks[id] = {...q, zone: zoneOf(q.close, p)};
    } catch (e) {
      if (same?.stocks[id]) stocks[id] = same.stocks[id];
      else missing.push(`${p.name}: ${e.message}`);
    }
  }

  // 세 팀(AI)이 다시 볼 만한 일이 있었는지 규칙으로만 판단
  const reasons = [];
  if (Math.abs(kospi.rate) >= 2) reasons.push(`코스피 ${kospi.rate}%`);
  for (const [id, s] of Object.entries(stocks)) {
    const p = plan.stocks[id];
    if (!s.zone) continue;
    if (Math.abs(s.rate) >= 5) reasons.push(`${p.name} ${s.rate}%`);
    const before = zoneOf(s.prev, p);
    if (before !== s.zone) reasons.push(`${p.name} 구간 변화 ${before}→${s.zone}`);
  }
  const streak = today ? streakOf(flow) : null;
  if (streak === 3) reasons.push('외국인 3일 연속 순매수');
  return {data: {date, index: {kospi: pick(kospi), kosdaq}, flow, streak, stocks, review: reasons, missing}};
}

const US = {nasdaq: ['나스닥', 'index/.IXIC'], sp500: ['S&P500', 'index/.INX'], dow: ['다우', 'index/.DJI'], sox: ['필라델피아 반도체', 'index/.SOX'], nvda: ['엔비디아', 'stock/NVDA.O'], mu: ['마이크론', 'stock/MU.O']};
export async function buildUs({fetchJson}) {
  const items = {}, missing = [];
  for (const [id, [name, path]] of Object.entries(US)) {
    try { const q = parseQuote(await fetchJson(`${A}/${path}/basic`)); if (q.status === 'PREOPEN') throw new Error('개장 전이라 등락률 없음'); items[id] = {name, close: q.close, rate: q.rate, date: q.date, status: q.status}; }
    catch (e) { missing.push(`${name}: ${e.message}`); }
  }
  if (!Object.keys(items).length) throw new Error(missing.join('\n'));
  return {data: {date: Object.values(items).map(x => x.date).sort().at(-1), items, missing}};
}

export function save(path, data, now = new Date()) {
  const {updatedAt, ...old} = read(path) ?? {};
  if (JSON.stringify(old) === JSON.stringify(data)) return false;
  writeFileSync(path, JSON.stringify({...data, updatedAt: now.toISOString()}, null, 1) + '\n');
  return true;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const kind = process.argv[2] ?? 'kr', path = kind === 'us' ? 'data/us.json' : 'data/quotes.json';
  const r = kind === 'us' ? await buildUs({fetchJson: get}) : await buildKr({fetchJson: get, plan: read('data/plan.json'), old: read(path)});
  if (r.skip) console.log('건너뜀:', r.skip);
  else {
    console.log(save(path, r.data) ? '갱신함' : '바뀐 값 없음', r.data.date);
    if (r.data.missing.length) { console.log('못 받은 값:\n' + r.data.missing.join('\n')); }
    if (kind === 'kr' && !Object.keys(r.data.stocks).length) process.exit(1);
  }
}
