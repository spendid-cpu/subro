# SUBRO 업비트 중계 서버 (Cloudflare Worker)

업비트는 웹 브라우저에서 온 요청을 10초에 1번만 받아 줘요. 이 Worker가 대신 요청해 주면 그 제한이 없어져서, 차트 간격을 바꿀 때 기다리지 않아요.

- 무료 요금제로 충분해요(하루 10만 요청).
- 시세 조회용 공개 API(캔들, 현재가, 종목 목록)만 통과시켜요. 주문·계좌 같은 다른 주소는 막혀 있어요.
- `https://spendid-cpu.github.io`와 내 컴퓨터(localhost)에서 온 요청만 받아요. 다른 주소에 앱을 올리면 `worker.js`의 `ALLOW_ORIGINS`에 추가하세요.

## 방법 1: 웹에서 붙여 넣기 (가장 쉬움)

1. https://dash.cloudflare.com 에 가입하고 로그인해요.
2. 왼쪽 메뉴 **Workers & Pages** → **Create** → **Create Worker**(Hello World)를 눌러요.
3. 이름을 `subro-proxy`로 정하고 **Deploy**를 눌러요.
4. **Edit code**를 누르고, 기존 코드를 지운 뒤 이 폴더의 `worker.js` 내용을 통째로 붙여 넣고 **Deploy**를 눌러요.
5. 화면에 나온 주소(`https://subro-proxy.○○○.workers.dev`)를 복사해요. 브라우저로 열었을 때 `{"ok":true,"name":"subro-proxy"}`가 보이면 성공이에요.
6. SUBRO 앱 → 관심종목 화면 오른쪽 위 **설정(톱니바퀴)** → 주소를 붙여 넣고 **확인 후 저장**을 눌러요. "연결됐어요"가 나오면 끝이에요.

## 방법 2: 명령어(wrangler)

```bash
cd worker
npx wrangler login
npx wrangler deploy
```

## 확인

앱 아래쪽 연결 표시에 **중계 사용 중**(초록)이 보이면 중계 서버로 받고 있는 거예요. 중계 서버가 멈추면 **중계 끊김**(빨강)으로 바뀌고, 앱은 자동으로 업비트에 직접 요청해요(10초 간격).
