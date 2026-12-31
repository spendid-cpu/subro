# SUBRO 업비트 중계 서버 (Cloudflare Worker)

업비트는 웹 브라우저에서 온 요청을 10초에 1번만 받아 줘요. 이 Worker가 대신 요청해 주면 그 제한이 없어져서, 차트 간격을 바꿀 때 기다리지 않아요.

- 무료 요금제로 충분해요(하루 10만 요청).
- 시세 조회용 공개 API(캔들, 현재가, 종목 목록)와 가격 알림만 받아요. 주문·계좌 같은 다른 주소는 막혀 있어요.
- `https://spendid-cpu.github.io`와 내 컴퓨터(localhost)에서 온 요청만 받아요. 다른 주소에 앱을 올리면 `worker.js`의 `ALLOW_ORIGINS`에 추가하세요.

## 앱을 꺼도 오는 가격 알림

`alerts.js`가 맡아요. 가격 알림이 하나라도 있으면 20초마다 가격을 확인하고, 닿으면 휴대폰으로 푸시를 보내요. 저장소(Durable Object)와 푸시 서명 키는 배포할 때와 처음 쓸 때 자동으로 만들어져서 따로 넣을 비밀값이 없어요. 저장하는 것은 브라우저의 푸시 주소와 알림 가격, 지켜볼 코인 이름뿐이에요.

겹친 지지·저항 도착 알림도 여기서 보내요. `levels.js`가 매일 일봉으로 자리를 계산하고(앱의 `srLevels`와 같은 계산), 이 알림만 있으면 1분마다 가격을 확인해요.

## SUBRO 폴더(모두가 같이 보는 목록)

운영자만 목록을 바꾸고 모두가 같은 목록을 봐요. 운영자 비밀번호는 Cloudflare에만 넣어요(코드나 저장소에 적지 마세요).

**Settings → Variables and Secrets → Add** → Type `Secret`, 이름 `OWNER_KEY`, 값은 10자 이상. 비밀번호를 바꾸면 이미 로그인한 기기는 모두 풀려요. 설정하기 전에는 아무도 목록을 바꿀 수 없어요.

## 방법 1: GitHub 저장소 연결 (추천, 한 번만)

1. https://dash.cloudflare.com → **Workers & Pages** → `subro-proxy`
2. **Settings** → **Builds** → **Connect** → GitHub 로그인 → 이 저장소 선택
3. Production branch `main`, Build command 비움, Deploy command `npx wrangler deploy`, Root directory `worker`
4. 저장하면 다음 커밋부터 자동으로 배포돼요. Worker 이름은 `wrangler.toml`의 `name`과 같아야 해요.

## 방법 2: 명령어(wrangler)

```bash
cd worker
npx wrangler login
npx wrangler deploy
```

## 확인

앱 아래쪽 연결 표시에 **중계 사용 중**(초록)이 보이면 중계 서버로 받고 있는 거예요. 중계 서버가 멈추면 **중계 끊김**(빨강)으로 바뀌고, 앱은 자동으로 업비트에 직접 요청해요(10초 간격).
