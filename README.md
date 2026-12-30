# 주식 세 팀 현황판

- 시세 숫자(지수, 종목 종가, 외국인·기관·개인 수급, 미국 시세)는 `.github/workflows/quotes.yml`이 평일에 자동으로 받아 `data/`에 저장합니다. AI를 쓰지 않습니다. 화면은 열 때 이 파일을 읽습니다.
- 종가, 전일 대비, 등락률이 서로 맞지 않는 값은 저장하지 않습니다. 못 받은 값은 `data/quotes.json`의 `missing`에 남습니다.
- `review`가 비어 있지 않으면 세 팀 의견을 다시 볼 만한 변화가 있었다는 뜻입니다.

## 의견을 갱신할 때

1. `git pull` 뒤 `data/quotes.json`과 `data/us.json`을 읽습니다. 시세를 따로 검색할 필요가 없습니다.
2. 바뀐 글만 JSON으로 적고 `node tools/apply_board.mjs 바뀐내용.json --db 출력폴더`를 실행합니다. 형식은 파일 위쪽 설명에 있습니다.
3. 매수 구간·목표·손절이나 종목이 바뀌면 `data/plan.json`도 고칩니다.
4. 시험: `node --test tools/test.mjs`

이 저장소는 공개입니다. 개인 보유 내역은 넣지 않습니다.
