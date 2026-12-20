# SUBRO

업비트 공개 시세 API로 관심종목과 실시간 캔들 차트를 보여 주는 PWA(설치형 웹앱)예요.

## 기능

- **관심종목**: 원하는 코인을 모아 현재가, 전일 대비 금액·등락률을 실시간으로 확인. 편집 모드에서 순서 변경과 삭제, 누르면 차트로 이동
- **종목 검색**: 업비트 원화 마켓 전체, 24시간 거래대금 순. 별을 눌러 관심종목에 추가하거나 빼기
- **실시간 캔들 차트**: 1분·5분·15분·1시간·4시간·일봉. WebSocket 체결가로 마지막 봉 갱신, 왼쪽으로 넘기면 과거 봉 추가 로드
- **보조지표**(각각 켜고 끄기, 설정은 기기에 저장)
  - 캔들 위: 이동평균선(MA 7·25·99), 지수이동평균선(EMA 20·60), 볼린저밴드(20, 2σ), 거래량
  - 아래 창: RSI(14), 스토캐스틱 RSI(14, 14, 3, 3), MACD(12, 26, 9)
- **홈 화면 설치**: manifest + 서비스 워커

## 실행

정적 파일뿐이라 아무 웹 서버에나 올리면 돼요. 홈 화면 설치는 HTTPS에서만 동작해요.

```
python3 -m http.server 8000
```

GitHub Pages: 저장소 Settings → Pages → Source를 `Deploy from a branch`, Branch를 `main` / `(root)`로 선택.

## 사용한 것

- [TradingView Lightweight Charts](https://www.tradingview.com/lightweight-charts/) v5.1.0 (Apache-2.0, `vendor/`)
- 업비트 Open API 시세 조회(인증 불필요)

시세는 참고용이에요. 투자 판단의 근거로 쓰지 마세요.
