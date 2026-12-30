// 바뀐 의견만 받아 현황판에 반영한다. AI가 전체 데이터를 다시 쓰지 않게 하는 도구.
// 사용: node tools/apply_board.mjs [바뀐내용.json] [--db 출력폴더]
//   바뀐내용.json 예: {"meta":{"stage":"…","picks":{"samsung":{"why":"…"}}},"stocks":{"samsung":{"verdict":"…","teams":{"buy":{"summary":"…"}}}}}
//   객체는 합치고 배열은 통째로 바꾼다. picks는 종목 id로 일부만 고칠 수 있다.
//   시세·지수·수급·기준일은 data/quotes.json에서 자동으로 채운다.
// --db: Claude 현황판 저장소에 올릴 문서를 meta/board.json, stocks/{id}.json으로 만든다.
import {readFileSync, writeFileSync, mkdirSync, existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

const isObj = v => v && typeof v === 'object' && !Array.isArray(v);
export function merge(a, b) {
  if (Array.isArray(a) && isObj(b)) {
    const bad = Object.keys(b).filter(id => !a.some(x => x.id === id));
    if (bad.length) throw new Error('없는 id: ' + bad);
    return a.map(x => b[x.id] ? merge(x, b[x.id]) : x);
  }
  if (!isObj(a) || !isObj(b)) return b;
  const o = {...a};
  for (const k in b) o[k] = k in a ? merge(a[k], b[k]) : b[k];
  return o;
}
export function split(html) {
  const mark = 'const SNAP=', i = html.indexOf(mark), end = html.indexOf(';let meta=SNAP.meta', i);
  if (i < 0 || end < 0) throw new Error('index.html에서 SNAP을 찾지 못함');
  return {head: html.slice(0, i + mark.length), snap: JSON.parse(html.slice(i + mark.length, end)), tail: html.slice(end)};
}
// 화면(index.html)에 있는 것과 같은 함수를 쓴다
export function overlayFrom(html) {
  const m = html.match(/\/\*overlay\*\/([\s\S]*?)\/\*\/overlay\*\//);
  if (!m) throw new Error('index.html에서 overlay를 찾지 못함');
  return new Function(m[1] + ';return overlay')();
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2), di = args.indexOf('--db'), out = di >= 0 ? args.splice(di, 2)[1] : null;
  const html = readFileSync('index.html', 'utf8'), {head, snap, tail} = split(html);
  let next = snap;
  if (args[0]) next = merge(snap, JSON.parse(readFileSync(args[0], 'utf8')));
  if (existsSync('data/quotes.json')) {
    const q = JSON.parse(readFileSync('data/quotes.json', 'utf8'));
    // 의견을 새로 썼으면 의견 기준일도 시세 날짜로 맞춘다
    overlayFrom(html)(next.meta, next.stocks, q, !!args[0]);
  }
  writeFileSync('index.html', head + JSON.stringify(next).replace(/</g, '\\u003c') + tail);
  if (out) {
    mkdirSync(`${out}/stocks`, {recursive: true}); mkdirSync(`${out}/meta`, {recursive: true});
    writeFileSync(`${out}/meta/board.json`, JSON.stringify(next.meta));
    for (const {id, ...s} of next.stocks) writeFileSync(`${out}/stocks/${id}.json`, JSON.stringify(s));
  }
  console.log('반영함:', next.meta.asofDate, '·', next.stocks.map(s => `${s.name} ${s.price}`).join(', '));
}
