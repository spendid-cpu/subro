// SUBRO: 관심종목과 실시간 캔들 차트
// 시세: 업비트 원화 현물(공개 API), 바이낸스 USDT 무기한 선물(공개 API). 둘 다 인증 없이 쓰는 시세 조회만 사용.
{
const UPBIT = 'https://api.upbit.com/v1';
const UPBIT_WS = 'wss://api.upbit.com/websocket/v1';
const BINANCE = 'https://fapi.binance.com/fapi/v1';
const BINANCE_WS = 'wss://fstream.binance.com/stream?streams=';
const KST = 9 * 3600;

// id는 바이낸스 interval 이름과 같음
const TF = [
  { id: '1m',  label: '1분',   upbit: 'minutes/1',   sec: 60 },
  { id: '5m',  label: '5분',   upbit: 'minutes/5',   sec: 300 },
  { id: '15m', label: '15분',  upbit: 'minutes/15',  sec: 900 },
  { id: '1h',  label: '1시간', upbit: 'minutes/60',  sec: 3600 },
  { id: '4h',  label: '4시간', upbit: 'minutes/240', sec: 14400 },
  { id: '1d',  label: '일',    upbit: 'days',        sec: 86400 },
];
const UP = '#f0454f', DOWN = '#3d7fff';
const DEFAULT_FAVS = ['KRW-BTC', 'KRW-ETH', 'KRW-XRP', 'BN:BTCUSDT', 'BN:ETHUSDT', 'BN:SOLUSDT'];
const CODE_RE = /^(KRW-[A-Z0-9]+|BN:[A-Z0-9]+)$/;

const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const store = {
  get(k, d) { try { return localStorage.getItem(k) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch {} },
};
function loadFavs() {
  try {
    const v = JSON.parse(store.get('favs', 'null'));
    if (Array.isArray(v)) return v.filter(x => typeof x === 'string' && CODE_RE.test(x));
  } catch {}
  return DEFAULT_FAVS.slice();
}
async function getJSON(url) {
  const res = await fetch(url, { headers: { accept: 'application/json' } });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return res.json();
}

const state = {
  market: CODE_RE.test(store.get('market', '')) ? store.get('market', '') : 'KRW-BTC',
  tf: TF.find(t => t.id === store.get('tf', '15m')) || TF[2],
  favs: loadFavs(),
  editing: false,
  searchEx: 'upbit',
  candles: [],          // 오래된 것 → 최신 순. time은 차트용(한국 시간으로 민 값)
  markets: {},          // code → { code, ex, name, en, base, label, quote, prec }
  tickers: {},          // code → { code, price, change, rate, high, low, turnover }
  loadingOlder: false,
  noMore: false,
  seq: 0,               // 종목·간격을 바꿀 때마다 늘려 늦게 온 응답을 버림
};
const saveFavs = () => store.set('favs', JSON.stringify(state.favs));

// 차트 시간축: 분·시간 봉은 한국 시간으로 보이도록 9시간 밀어 둠. 일봉은 UTC 0시(=한국 9시) 기준 그대로.
const shift = () => (state.tf.sec >= 86400 ? 0 : KST);
const bucket = tsSec => Math.floor((tsSec + shift()) / state.tf.sec) * state.tf.sec;

// ---------- 거래소 어댑터 ----------
// 캔들은 { t: 실제 UTC 초, open, high, low, close, volume }, 시세는 state.tickers와 같은 모양으로 돌려줌
const exOf = code => (code.startsWith('BN:') ? 'binance' : 'upbit');
const EX = {
  upbit: {
    label: '업비트 원화',
    async markets() {
      const all = await getJSON(`${UPBIT}/market/all?isDetails=false`);
      return all.filter(m => m.market.startsWith('KRW-')).map(m => {
        const base = m.market.slice(4);
        return { code: m.market, ex: 'upbit', name: m.korean_name, en: m.english_name, base, label: base, quote: 'KRW', prec: null };
      });
    },
    async tickers(codes) {
      const out = [];
      for (let i = 0; i < codes.length; i += 100) {
        const ts = await getJSON(`${UPBIT}/ticker?markets=${codes.slice(i, i + 100).map(encodeURIComponent).join(',')}`);
        ts.forEach(t => out.push(EX.upbit.norm(t)));
      }
      return out;
    },
    norm: t => ({ code: t.code || t.market, price: t.trade_price, change: t.signed_change_price, rate: t.signed_change_rate, high: t.high_price, low: t.low_price, turnover: t.acc_trade_price_24h }),
    async candles(code, tf, before) {
      let url = `${UPBIT}/candles/${tf.upbit}?market=${encodeURIComponent(code)}&count=200`;
      if (before) url += '&to=' + encodeURIComponent(new Date(before * 1000).toISOString().slice(0, 19) + 'Z');
      const rows = await getJSON(url);
      return rows.map(r => ({ t: Date.parse(r.candle_date_time_utc + 'Z') / 1000, open: r.opening_price, high: r.high_price, low: r.low_price, close: r.trade_price, volume: r.candle_acc_trade_volume })).reverse();
    },
  },
  binance: {
    label: '바이낸스 USDT 선물',
    async markets() {
      const info = await getJSON(`${BINANCE}/exchangeInfo`);
      return info.symbols
        .filter(s => s.contractType === 'PERPETUAL' && s.quoteAsset === 'USDT' && s.status === 'TRADING')
        .map(s => {
          const tick = (s.filters.find(f => f.filterType === 'PRICE_FILTER') || {}).tickSize || '';
          const frac = tick.includes('.') ? tick.split('.')[1].replace(/0+$/, '') : '';
          return { code: 'BN:' + s.symbol, ex: 'binance', name: `${s.baseAsset} 무기한`, en: s.symbol, base: s.baseAsset, label: s.symbol + '.P', quote: 'USDT', prec: tick ? frac.length : null };
        });
    },
    async tickers(codes) {
      const syms = codes.map(c => c.slice(3));
      // 몇 개뿐이면 하나씩, 많으면 전체를 한 번에
      const rows = syms.length <= 6
        ? await Promise.all(syms.map(s => getJSON(`${BINANCE}/ticker/24hr?symbol=${encodeURIComponent(s)}`)))
        : (await getJSON(`${BINANCE}/ticker/24hr`)).filter(t => syms.includes(t.symbol));
      return rows.map(t => ({ code: 'BN:' + t.symbol, price: +t.lastPrice, change: +t.priceChange, rate: +t.priceChangePercent / 100, high: +t.highPrice, low: +t.lowPrice, turnover: +t.quoteVolume }));
    },
    async candles(code, tf, before) {
      let url = `${BINANCE}/klines?symbol=${encodeURIComponent(code.slice(3))}&interval=${tf.id}&limit=500`;
      if (before) url += '&endTime=' + (before * 1000 - 1);
      const rows = await getJSON(url);
      return rows.map(k => ({ t: k[0] / 1000, open: +k[1], high: +k[2], low: +k[3], close: +k[4], volume: +k[5] }));
    },
  },
};

// ---------- 종목 표시 ----------
const mk = code => state.markets[code];
const baseOf = code => mk(code)?.base || (exOf(code) === 'binance' ? code.slice(3).replace(/USDT$/, '') : code.slice(4));
const labelOf = code => mk(code)?.label || (exOf(code) === 'binance' ? code.slice(3) + '.P' : code.slice(4));
const quoteOf = code => (exOf(code) === 'binance' ? 'USDT' : 'KRW');
const nameOf = code => mk(code)?.name || (exOf(code) === 'binance' ? baseOf(code) + ' 무기한' : baseOf(code));

// ---------- 숫자 표시 ----------
function decimals(p) {
  p = Math.abs(p);
  if (p === 0 || p >= 1000) return 0;
  if (p >= 100) return 1;
  if (p >= 1) return 2;
  if (p >= 0.01) return 4;
  return 6;
}
// 바이낸스는 종목의 호가 단위 자릿수, 업비트는 가격대별 자릿수
const pdec = (code, p) => (mk(code)?.prec ?? decimals(p));
const fmt = (p, d = decimals(p)) => Number(p).toLocaleString('ko-KR', { minimumFractionDigits: d, maximumFractionDigits: d });
const fmtP = (code, p) => fmt(p, pdec(code, p));
function fmtKrw(v) {
  if (v >= 1e12) return (v / 1e12).toFixed(2) + '조';
  if (v >= 1e8) return Math.round(v / 1e8).toLocaleString('ko-KR') + '억';
  if (v >= 1e4) return Math.round(v / 1e4).toLocaleString('ko-KR') + '만';
  return Math.round(v).toLocaleString('ko-KR');
}
function fmtUsd(v) {
  if (v >= 1e9) return '$' + (v / 1e9).toFixed(2) + 'B';
  if (v >= 1e6) return '$' + (v / 1e6).toFixed(1) + 'M';
  if (v >= 1e3) return '$' + (v / 1e3).toFixed(1) + 'K';
  return '$' + Math.round(v);
}
const fmtTurnover = (code, v) => (quoteOf(code) === 'KRW' ? fmtKrw(v) + '원' : fmtUsd(v));
const cls = r => (r > 0 ? 'up' : r < 0 ? 'down' : 'flat');
const pct = r => (r > 0 ? '+' : '') + (r * 100).toFixed(2) + '%';
const signedP = (code, v, ref) => (v > 0 ? '+' : '') + fmt(v, pdec(code, ref));

// 심볼마다 고정된 색의 동그라미 아이콘
function avatar(code) {
  const s = baseOf(code).replace(/^1000+/, '');
  let h = 0;
  for (const ch of s) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return `<span class="ava" style="background:hsl(${h} 55% 42%)" aria-hidden="true">${esc(s.slice(0, 3))}</span>`;
}
const exBadge = code => (exOf(code) === 'binance' ? '<span class="exb bn">선물</span>' : '');

// ---------- 화면 전환 ----------
function route() {
  const chart = location.hash === '#chart';
  $('vChart').hidden = !chart;
  $('vWatch').hidden = chart;
  $(chart ? 'tabChart' : 'tabWatch').setAttribute('aria-current', 'page');
  $(chart ? 'tabWatch' : 'tabChart').removeAttribute('aria-current');
  if (chart && !state.candles.length && !state.loading) loadCandles();
}
// 최근 90개 봉이 보이게 맞춤(숨겨진 동안엔 크기가 0이라 화면이 보일 때 다시 맞춤)
function showRecent() {
  const n = state.candles.length;
  if ($('vChart').hidden || !$('chart').clientWidth) { state.needFit = true; return; }
  // 크기 조정이 끝난 다음 프레임에 맞추고, 그때까지 과거 봉 추가 로드를 막음
  requestAnimationFrame(() => {
    if (n) chart.timeScale().setVisibleLogicalRange({ from: Math.max(0, n - 90), to: n + 4 });
    state.needFit = false;
  });
}
window.addEventListener('hashchange', route);
$('back').addEventListener('click', () => { location.hash = 'watch'; });

// ---------- 관심종목 ----------
function priceCell(code) {
  const t = state.tickers[code];
  if (!t) return '<div class="px"><b>-</b><small class="flat">&nbsp;</small></div>';
  const c = cls(t.rate);
  return `<div class="px"><b class="${c}">${fmtP(code, t.price)}</b><small class="${c}"><span>${signedP(code, t.change, t.price)}</span><span>${pct(t.rate)}</span></small></div>`;
}
function nameCell(code) {
  const main = exOf(code) === 'binance'
    ? esc(labelOf(code))
    : `${esc(labelOf(code))}<span class="flat q"> /KRW</span>`;
  const sub = exOf(code) === 'binance' ? `${esc(nameOf(code))} · 바이낸스` : esc(nameOf(code));
  return `<span class="nm"><b>${main}${exBadge(code)}</b><small>${sub}</small></span>`;
}

function renderWatch() {
  const n = state.favs.length;
  $('empty').hidden = n > 0;
  $('edit').textContent = state.editing ? '완료' : '편집';
  $('edit').hidden = n === 0;
  $('wl').innerHTML = state.favs.map((code, i) => {
    const right = state.editing
      ? `<div class="ctl">
           <button data-act="up" data-code="${esc(code)}" aria-label="위로" ${i === 0 ? 'disabled' : ''}>▲</button>
           <button data-act="down" data-code="${esc(code)}" aria-label="아래로" ${i === n - 1 ? 'disabled' : ''}>▼</button>
           <button data-act="del" data-code="${esc(code)}" class="del" aria-label="${esc(labelOf(code))} 삭제">✕</button>
         </div>`
      : '';
    return `<li data-code="${esc(code)}">
      <button class="row" data-act="open" data-code="${esc(code)}">
        ${avatar(code)}
        ${nameCell(code)}
        ${state.editing ? '' : priceCell(code)}
      </button>${right}
    </li>`;
  }).join('');
}

// 시세가 들어온 줄만 바꿔 깜빡임을 줄임
function updateRow(code, prev) {
  const li = $('wl').querySelector(`li[data-code="${CSS.escape(code)}"]`);
  if (!li || state.editing) return;
  const old = li.querySelector('.px');
  if (!old) return;
  old.outerHTML = priceCell(code);
  const t = state.tickers[code];
  if (prev && prev.price !== t.price) {
    const b = li.querySelector('.px b');
    const f = t.price > prev.price ? 'flashup' : 'flashdown';
    b.classList.add(f);
    setTimeout(() => b.classList.remove(f), 400);
  }
}

$('wl').addEventListener('click', e => {
  const b = e.target.closest('button[data-act]');
  if (!b) return;
  const code = b.dataset.code;
  const i = state.favs.indexOf(code);
  switch (b.dataset.act) {
    case 'open':
      if (state.editing) return;
      location.hash = 'chart';
      select(code);
      return;
    case 'up':
      if (i > 0) [state.favs[i - 1], state.favs[i]] = [state.favs[i], state.favs[i - 1]];
      break;
    case 'down':
      if (i < state.favs.length - 1) [state.favs[i + 1], state.favs[i]] = [state.favs[i], state.favs[i + 1]];
      break;
    case 'del':
      state.favs.splice(i, 1);
      resubscribe();
      break;
  }
  saveFavs();
  renderWatch();
  renderStar();
  const again = $('wl').querySelector(`button[data-act="${b.dataset.act}"][data-code="${CSS.escape(code)}"]`);
  if (again && !again.disabled) again.focus();
});
$('edit').addEventListener('click', () => { state.editing = !state.editing; renderWatch(); });

function toggleFav(code) {
  const i = state.favs.indexOf(code);
  if (i >= 0) state.favs.splice(i, 1); else state.favs.push(code);
  saveFavs();
  renderWatch();
  renderStar();
  resubscribe();
  if (i < 0) loadTickers([code]);
}
function renderStar() {
  const on = state.favs.includes(state.market);
  $('star').setAttribute('aria-pressed', String(on));
  $('star').setAttribute('aria-label', on ? '관심종목에서 빼기' : '관심종목에 추가');
}
$('star').addEventListener('click', () => toggleFav(state.market));

// ---------- 보조지표 계산 (입력: 종가 배열, 출력: 봉과 같은 길이, 값이 없으면 null) ----------
function sma(a, n) {
  const out = new Array(a.length).fill(null);
  let s = 0, k = 0;
  for (let i = 0; i < a.length; i++) {
    if (a[i] == null) { s = 0; k = 0; continue; }
    s += a[i]; k++;
    if (k > n) { s -= a[i - n]; k = n; }
    if (k === n) out[i] = s / n;
  }
  return out;
}
function ema(a, n) {
  const out = new Array(a.length).fill(null);
  const m = 2 / (n + 1);
  let prev = null, s = 0, k = 0;
  for (let i = 0; i < a.length; i++) {
    if (a[i] == null) continue;
    if (prev == null) {
      s += a[i]; k++;
      if (k === n) { prev = s / n; out[i] = prev; }
    } else {
      prev = a[i] * m + prev * (1 - m);
      out[i] = prev;
    }
  }
  return out;
}
function bollinger(a, n = 20, mult = 2) {
  const mid = sma(a, n), up = [], lo = [];
  for (let i = 0; i < a.length; i++) {
    if (mid[i] == null) { up.push(null); lo.push(null); continue; }
    let v = 0;
    for (let k = i - n + 1; k <= i; k++) v += (a[k] - mid[i]) ** 2;
    const sd = Math.sqrt(v / n);
    up.push(mid[i] + mult * sd); lo.push(mid[i] - mult * sd);
  }
  return { mid, up, lo };
}
function rsi(a, n = 14) {
  const out = new Array(a.length).fill(null);
  let g = 0, l = 0;
  for (let i = 1; i < a.length; i++) {
    const d = a[i] - a[i - 1];
    const up = Math.max(d, 0), dn = Math.max(-d, 0);
    if (i <= n) {
      g += up; l += dn;
      if (i === n) { g /= n; l /= n; out[i] = l === 0 ? 100 : 100 - 100 / (1 + g / l); }
    } else {
      g = (g * (n - 1) + up) / n;
      l = (l * (n - 1) + dn) / n;
      out[i] = l === 0 ? 100 : 100 - 100 / (1 + g / l);
    }
  }
  return out;
}
function stochRsi(a, rn = 14, sn = 14, kn = 3, dn = 3) {
  const r = rsi(a, rn);
  const st = r.map((v, i) => {
    if (v == null || i < sn - 1) return null;
    let hi = -Infinity, lo = Infinity;
    for (let k = i - sn + 1; k <= i; k++) {
      if (r[k] == null) return null;
      hi = Math.max(hi, r[k]); lo = Math.min(lo, r[k]);
    }
    return hi === lo ? 50 : (v - lo) / (hi - lo) * 100;
  });
  const K = sma(st, kn);
  return { K, D: sma(K, dn) };
}
function macd(a, f = 12, s = 26, sg = 9) {
  const ef = ema(a, f), es = ema(a, s);
  const line = a.map((_, i) => (ef[i] == null || es[i] == null ? null : ef[i] - es[i]));
  const signal = ema(line, sg);
  const hist = line.map((v, i) => (v == null || signal[i] == null ? null : v - signal[i]));
  return { line, signal, hist };
}

// ---------- 지표 목록 ----------
// pane: 'main'은 캔들 위에 겹쳐 그림, 'sub'는 아래에 창을 따로 만듦
const IND = [
  { id: 'ma',   name: '이동평균선', desc: 'MA 7 · 25 · 99', pane: 'main', on: true },
  { id: 'ema',  name: '지수이동평균선', desc: 'EMA 20 · 60', pane: 'main', on: false },
  { id: 'bb',   name: '볼린저밴드', desc: '20, 2σ', pane: 'main', on: false },
  { id: 'vol',  name: '거래량', desc: '캔들 아래 막대', pane: 'main', on: true },
  { id: 'rsi',  name: 'RSI', desc: '14 · 기준선 70/30', pane: 'sub', on: false },
  { id: 'srsi', name: '스토캐스틱 RSI', desc: '14, 14, 3, 3 · 기준선 80/20', pane: 'sub', on: true },
  { id: 'macd', name: 'MACD', desc: '12, 26, 9', pane: 'sub', on: true },
];
(function loadInd() {
  try {
    const saved = JSON.parse(store.get('ind', 'null'));
    if (saved && typeof saved === 'object') IND.forEach(d => { if (typeof saved[d.id] === 'boolean') d.on = saved[d.id]; });
  } catch {}
})();
const saveInd = () => store.set('ind', JSON.stringify(Object.fromEntries(IND.map(d => [d.id, d.on]))));
const isOn = id => IND.find(d => d.id === id).on;

// 지표마다 그릴 선들: calc(종가, 봉들)이 { 키: 배열 }을 돌려주고, lines가 키별 모양을 정함
const C = { ma: ['#ffc93c', '#c77dff', '#4dd4ac'], ema: ['#ff8a3d', '#3dd6ff'], bb: '#8f9bb3', k: '#3dd6ff', d: '#ff8a3d', rsi: '#c77dff', macd: '#3dd6ff', sig: '#ff8a3d' };
const SPEC = {
  ma:   { calc: a => ({ m7: sma(a, 7), m25: sma(a, 25), m99: sma(a, 99) }),
          lines: { m7: { color: C.ma[0], title: '' }, m25: { color: C.ma[1] }, m99: { color: C.ma[2] } } },
  ema:  { calc: a => ({ e20: ema(a, 20), e60: ema(a, 60) }),
          lines: { e20: { color: C.ema[0] }, e60: { color: C.ema[1] } } },
  bb:   { calc: a => bollinger(a, 20, 2),
          lines: { up: { color: C.bb }, mid: { color: C.bb, lineStyle: 2 }, lo: { color: C.bb } } },
  rsi:  { calc: a => ({ r: rsi(a, 14) }),
          lines: { r: { color: C.rsi, title: 'RSI', lastValueVisible: true } }, levels: [70, 30], fixed: [0, 100] },
  srsi: { calc: a => stochRsi(a, 14, 14, 3, 3),
          lines: { K: { color: C.k, title: '%K', lastValueVisible: true }, D: { color: C.d, title: '%D', lastValueVisible: true } }, levels: [80, 20], fixed: [0, 100] },
  macd: { calc: a => macd(a, 12, 26, 9),
          hist: 'hist',
          lines: { line: { color: C.macd, title: 'MACD', lastValueVisible: true }, signal: { color: C.sig, title: 'Signal', lastValueVisible: true } } },
};

// ---------- 차트 ----------
const LC = window.LightweightCharts;
const chart = LC.createChart($('chart'), {
  autoSize: true,
  layout: { background: { color: '#101318' }, textColor: '#8a93a3', fontSize: 11, panes: { separatorColor: '#252b35', separatorHoverColor: '#3a4250' } },
  grid: { vertLines: { color: '#1b2029' }, horzLines: { color: '#1b2029' } },
  rightPriceScale: { borderColor: '#252b35', scaleMargins: { top: 0.16, bottom: 0.2 } },
  timeScale: { borderColor: '#252b35', timeVisible: true, secondsVisible: false, rightOffset: 6 },
  crosshair: { mode: LC.CrosshairMode.Normal },
  localization: { locale: 'ko-KR', priceFormatter: p => fmtP(state.market, p) },
});
const candleS = chart.addSeries(LC.CandlestickSeries, {
  upColor: UP, downColor: DOWN, borderUpColor: UP, borderDownColor: DOWN, wickUpColor: UP, wickDownColor: DOWN,
});
const volBar = c => ({ time: c.time, value: c.volume, color: c.close >= c.open ? 'rgba(240,69,79,.45)' : 'rgba(61,127,255,.45)' });

// 켜진 지표의 시리즈들: { id, key, series, kind }
let indSeries = [];
let volS = null;

function buildIndicators() {
  indSeries.forEach(x => chart.removeSeries(x.series));
  indSeries = [];
  if (volS) { chart.removeSeries(volS); volS = null; }
  // 남은 빈 아래 창 정리
  while (chart.panes().length > 1) chart.removePane(chart.panes().length - 1);

  if (isOn('vol')) {
    volS = chart.addSeries(LC.HistogramSeries, { priceScaleId: 'vol', priceFormat: { type: 'volume' }, lastValueVisible: false, priceLineVisible: false }, 0);
    chart.priceScale('vol', 0).applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
  }
  candleS.priceScale().applyOptions({ scaleMargins: { top: 0.16, bottom: isOn('vol') ? 0.2 : 0.06 } });

  let pane = 0;
  for (const d of IND) {
    if (!d.on || !SPEC[d.id]) continue;
    const sp = SPEC[d.id];
    const p = d.pane === 'sub' ? ++pane : 0;
    const sub = p > 0;
    const fmtOpt = sub ? { priceFormat: { type: 'custom', formatter: v => v.toFixed(2), minMove: 0.01 } } : {};
    if (sp.hist) {
      const s = chart.addSeries(LC.HistogramSeries, { priceLineVisible: false, lastValueVisible: false, ...fmtOpt }, p);
      indSeries.push({ id: d.id, key: sp.hist, series: s, kind: 'hist' });
    }
    for (const [key, o] of Object.entries(sp.lines)) {
      const s = chart.addSeries(LC.LineSeries, {
        color: o.color, lineWidth: 1, lineStyle: o.lineStyle || 0, title: o.title || '',
        priceLineVisible: false, lastValueVisible: !!o.lastValueVisible, crosshairMarkerVisible: false,
        ...(sp.fixed ? { autoscaleInfoProvider: () => ({ priceRange: { minValue: sp.fixed[0], maxValue: sp.fixed[1] } }) } : {}),
        ...fmtOpt,
      }, p);
      indSeries.push({ id: d.id, key, series: s, kind: 'line' });
    }
    if (sp.levels) {
      const s0 = indSeries.find(x => x.id === d.id).series;
      sp.levels.forEach(v => s0.createPriceLine({ price: v, color: '#4a5260', lineWidth: 1, lineStyle: 2, axisLabelVisible: false }));
    }
  }
  // 위쪽 캔들 창을 크게, 지표 창은 작게
  const panes = chart.panes();
  panes.forEach((pn, i) => pn.setStretchFactor(i === 0 ? 3 : 1));
  if (state.candles.length) drawAll();
}

function indData() {
  const a = state.candles.map(c => c.close);
  const out = {};
  for (const d of IND) if (d.on && SPEC[d.id]) out[d.id] = SPEC[d.id].calc(a);
  return out;
}
function point(c, v, kind) {
  if (kind === 'hist') return { time: c.time, value: v, color: v >= 0 ? 'rgba(240,69,79,.6)' : 'rgba(61,127,255,.6)' };
  return { time: c.time, value: v };
}
function drawAll() {
  candleS.setData(state.candles);
  if (volS) volS.setData(state.candles.map(volBar));
  const data = indData();
  for (const x of indSeries) {
    const arr = data[x.id][x.key];
    const pts = [];
    state.candles.forEach((c, i) => { if (arr[i] != null) pts.push(point(c, arr[i], x.kind)); });
    x.series.setData(pts);
  }
  state.lastInd = data;
  legend();
}
function updateLast(c) {
  candleS.update(c);
  if (volS) volS.update(volBar(c));
  const data = indData();
  const i = state.candles.length - 1;
  for (const x of indSeries) {
    const v = data[x.id][x.key][i];
    if (v != null) x.series.update(point(c, v, x.kind));
  }
  state.lastInd = data;
}
function setPriceFormat(p) {
  const d = pdec(state.market, p);
  candleS.applyOptions({ priceFormat: { type: 'price', precision: d, minMove: 1 / 10 ** d } });
}

// 위쪽 범례: 커서가 가리키는 봉(없으면 마지막 봉)의 값
function legend(c = state.candles[state.candles.length - 1]) {
  if (!c) { $('legend').innerHTML = ''; return; }
  const d = pdec(state.market, c.close);
  const i = state.candles.findIndex(x => x.time === c.time);
  const D = state.lastInd || {};
  const v = (id, key) => (D[id] && D[id][key] && D[id][key][i] != null ? D[id][key][i] : null);
  const r = (c.close - c.open) / c.open;
  const parts = [];
  if (D.ma) parts.push(...[['m7', 'MA7', C.ma[0]], ['m25', 'MA25', C.ma[1]], ['m99', 'MA99', C.ma[2]]].map(([k, n, col]) => v('ma', k) == null ? '' : `<i style="color:${col}">${n} ${fmt(v('ma', k), d)}</i>`));
  if (D.ema) parts.push(...[['e20', 'EMA20', C.ema[0]], ['e60', 'EMA60', C.ema[1]]].map(([k, n, col]) => v('ema', k) == null ? '' : `<i style="color:${col}">${n} ${fmt(v('ema', k), d)}</i>`));
  if (D.bb && v('bb', 'mid') != null) parts.push(`<i style="color:${C.bb}">BB ${fmt(v('bb', 'up'), d)} / ${fmt(v('bb', 'mid'), d)} / ${fmt(v('bb', 'lo'), d)}</i>`);
  $('legend').innerHTML =
    `<div><i>시 ${fmt(c.open, d)}</i><i>고 ${fmt(c.high, d)}</i><i>저 ${fmt(c.low, d)}</i><i class="${cls(r)}">종 ${fmt(c.close, d)}</i></div>` +
    (parts.join('') ? `<div>${parts.join('')}</div>` : '');
}
chart.subscribeCrosshairMove(p => {
  const c = p && p.time ? state.candles.find(x => x.time === p.time) : null;
  legend(c || undefined);
});
// 차트가 보이게 되어 크기가 생기면 최근 봉에 맞춤
const chartRO = new ResizeObserver(() => { if (state.needFit && $('chart').clientWidth) showRecent(); });
chartRO.observe($('chart'));
// 왼쪽 끝까지 넘기면 과거 봉을 더 불러옴
chart.timeScale().subscribeVisibleLogicalRangeChange(r => {
  if (r && r.from < 15) loadOlder();
});

// ---------- 지표 선택 창 ----------
function renderIndList() {
  $('indList').innerHTML = IND.map(d => `
    <li><label class="tog">
      <span><b>${esc(d.name)}</b><small>${esc(d.desc)}${d.pane === 'sub' ? ' · 아래 창' : ''}</small></span>
      <input type="checkbox" id="ind-${d.id}" data-ind="${d.id}" ${d.on ? 'checked' : ''}>
      <span class="sw" aria-hidden="true"></span>
    </label></li>`).join('');
}
$('indBtn').addEventListener('click', () => { renderIndList(); $('indDlg').showModal(); });
$('indList').addEventListener('change', e => {
  const id = e.target.dataset.ind;
  if (!id) return;
  IND.find(d => d.id === id).on = e.target.checked;
  saveInd();
  buildIndicators();
});

// ---------- 캔들 ----------
const toChart = c => ({ time: c.t + shift(), open: c.open, high: c.high, low: c.low, close: c.close, volume: c.volume });
async function fetchCandles(before) {
  const rows = await EX[exOf(state.market)].candles(state.market, state.tf, before);
  return rows.map(toChart);
}
async function loadCandles() {
  const my = ++state.seq;
  state.noMore = false;
  state.loading = true;
  showMsg('차트를 불러오는 중…');
  try {
    const cs = await fetchCandles();
    if (my !== state.seq) return;
    state.candles = cs;
    if (cs.length) setPriceFormat(cs[cs.length - 1].close);
    drawAll();
    showRecent();
    hideMsg();
  } catch {
    if (my !== state.seq) return;
    showMsg('시세를 불러오지 못했어요. 인터넷 연결을 확인해 주세요.', true);
  } finally {
    if (my === state.seq) state.loading = false;
  }
}
async function loadOlder() {
  if (state.loadingOlder || state.noMore || state.needFit || !state.candles.length || $('vChart').hidden) return;
  state.loadingOlder = true;
  const my = state.seq;
  try {
    const first = state.candles[0];
    const older = (await fetchCandles(first.time - shift())).filter(c => c.time < first.time);
    if (my !== state.seq) return;
    if (!older.length) { state.noMore = true; return; }
    const range = chart.timeScale().getVisibleLogicalRange();
    state.candles = older.concat(state.candles);
    drawAll();
    if (range) chart.timeScale().setVisibleLogicalRange({ from: range.from + older.length, to: range.to + older.length });
  } catch { /* 다음 스크롤 때 다시 시도 */ }
  finally { state.loadingOlder = false; }
}

// 업비트: 체결 하나하나로 마지막 봉을 갱신
function onUpbitTrade(m) {
  if (m.code !== state.market || !state.candles.length) return;
  const t = bucket(Math.floor(m.trade_timestamp / 1000));
  const last = state.candles[state.candles.length - 1];
  const p = m.trade_price;
  if (t < last.time) return;
  let c;
  if (t === last.time) {
    c = last;
    c.high = Math.max(c.high, p);
    c.low = Math.min(c.low, p);
    c.close = p;
    c.volume += m.trade_volume;
  } else {
    c = { time: t, open: p, high: p, low: p, close: p, volume: m.trade_volume };
    state.candles.push(c);
  }
  updateLast(c);
  legend();
}
// 바이낸스: 거래소가 계산해 보내는 진행 중인 봉을 그대로 반영
function onBinanceKline(s, k) {
  if ('BN:' + s !== state.market || k.i !== state.tf.id || !state.candles.length) return;
  const c = { time: k.t / 1000 + shift(), open: +k.o, high: +k.h, low: +k.l, close: +k.c, volume: +k.v };
  const last = state.candles[state.candles.length - 1];
  if (c.time < last.time) return;
  if (c.time === last.time) state.candles[state.candles.length - 1] = c;
  else state.candles.push(c);
  updateLast(c);
  legend();
}

// ---------- 시세 ----------
function applyTicker(t) {
  const code = t.code;
  const prev = state.tickers[code];
  state.tickers[code] = t;
  updateRow(code, prev);
  if (code !== state.market) return;
  $('price').textContent = fmtP(code, t.price);
  $('price').className = 'price ' + cls(t.rate);
  const chg = $('chg');
  chg.textContent = `${pct(t.rate)}  ${signedP(code, t.change, t.price)}`;
  chg.className = 'chg ' + cls(t.rate);
  $('hi').textContent = fmtP(code, t.high);
  $('lo').textContent = fmtP(code, t.low);
  $('vol').textContent = fmtTurnover(code, t.turnover);
}
async function loadTickers(codes) {
  codes = [...new Set(codes)];
  await Promise.all(['upbit', 'binance'].map(async ex => {
    const mine = codes.filter(c => exOf(c) === ex);
    if (!mine.length) return;
    try { (await EX[ex].tickers(mine)).forEach(applyTicker); } catch {}
  }));
}

// ---------- 실시간(WebSocket) ----------
// 거래소마다 소켓 하나: 관심종목 전체와 지금 보는 종목의 시세, 지금 보는 종목의 체결(업비트) 또는 봉(바이낸스)
const watched = ex => [...new Set([...state.favs, state.market])].filter(c => exOf(c) === ex);
const sockets = {
  upbit: {
    url: () => (watched('upbit').length ? UPBIT_WS : null),
    hello: ws => ws.send(JSON.stringify([
      { ticket: 'subro-' + Math.random().toString(36).slice(2) },
      { type: 'ticker', codes: watched('upbit') },
      ...(exOf(state.market) === 'upbit' ? [{ type: 'trade', codes: [state.market] }] : []),
    ])),
    onMsg(m) {
      if (m.type === 'ticker') applyTicker(EX.upbit.norm(m));
      else if (m.type === 'trade') onUpbitTrade(m);
    },
  },
  binance: {
    url() {
      const syms = watched('binance').map(c => c.slice(3).toLowerCase());
      if (!syms.length) return null;
      const streams = syms.map(s => s + '@ticker');
      if (exOf(state.market) === 'binance') streams.push(state.market.slice(3).toLowerCase() + '@kline_' + state.tf.id);
      return BINANCE_WS + streams.join('/');
    },
    hello: () => {},
    onMsg(m) {
      const d = m.data || m;
      if (d.e === '24hrTicker') applyTicker({ code: 'BN:' + d.s, price: +d.c, change: +d.p, rate: +d.P / 100, high: +d.h, low: +d.l, turnover: +d.q });
      else if (d.e === 'kline') onBinanceKline(d.s, d.k);
    },
  },
};
for (const s of Object.values(sockets)) Object.assign(s, { ws: null, timer: null, tries: 0, open: false });

function connectOne(name) {
  const S = sockets[name];
  clearTimeout(S.timer);
  if (S.ws) { S.ws.onclose = null; S.ws.close(); S.ws = null; }
  S.open = false;
  const url = S.url();
  if (!url) { setLive(); return; }
  try { S.ws = new WebSocket(url); } catch { return retryOne(name); }
  S.ws.binaryType = 'blob';
  S.ws.onopen = () => { S.tries = 0; S.open = true; S.hello(S.ws); setLive(); };
  S.ws.onmessage = async e => {
    let m;
    try { m = JSON.parse(typeof e.data === 'string' ? e.data : await e.data.text()); } catch { return; }
    S.onMsg(m);
  };
  S.ws.onclose = () => retryOne(name);
  S.ws.onerror = () => S.ws && S.ws.close();
  setLive();
}
function retryOne(name) {
  const S = sockets[name];
  S.open = false;
  setLive();
  clearTimeout(S.timer);
  S.timer = setTimeout(() => connectOne(name), Math.min(30000, 1000 * 2 ** S.tries++));
}
// 구독 내용이 바뀐 소켓만 다시 연결
const sigOf = name => (sockets[name].url() || '') + '|' + watched(name).join(',') + '|' + (exOf(state.market) === name ? state.market : '');
function connect(force) {
  for (const name of Object.keys(sockets)) {
    const S = sockets[name], sig = sigOf(name);
    if (!force && S.sig === sig && S.ws && S.ws.readyState <= 1) continue;
    S.sig = sig;
    connectOne(name);
  }
}
// 구독 목록이 바뀌면 잠깐 모았다가 다시 연결
let subTimer = null;
function resubscribe() {
  clearTimeout(subTimer);
  subTimer = setTimeout(connect, 300);
}
function setLive() {
  const need = Object.values(sockets).filter(s => s.url());
  const on = need.length > 0 && need.every(s => s.open);
  $('live').textContent = on ? '실시간' : need.some(s => s.tries > 0) ? '재연결 중' : '연결 중';
  $('live').classList.toggle('on', on);
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  const dead = Object.values(sockets).some(s => s.url() && (!s.ws || s.ws.readyState > 1));
  if (dead) {
    loadTickers([...state.favs, state.market]);
    if (location.hash === '#chart') loadCandles();
    connect(true);
  }
});

// ---------- 차트 화면 ----------
function showMsg(text, withRetry) {
  const box = $('msg');
  box.hidden = false;
  box.innerHTML = `<p>${esc(text)}</p>` + (withRetry ? '<button id="retry">다시 시도</button>' : '');
  if (withRetry) $('retry').onclick = () => { loadCandles(); loadTickers([state.market]); connect(true); };
}
const hideMsg = () => { $('msg').hidden = true; };

function renderHeader() {
  const code = state.market;
  $('name').textContent = exOf(code) === 'binance' ? labelOf(code) : nameOf(code);
  $('code').textContent = exOf(code) === 'binance' ? '바이낸스 USDT 무기한 선물' : labelOf(code) + '/KRW · 업비트';
  renderStar();
}
function renderTF() {
  $('tf').innerHTML = TF.map(t => `<button data-tf="${t.id}" aria-pressed="${t.id === state.tf.id}">${t.label}</button>`).join('');
}
$('tf').addEventListener('click', e => {
  const b = e.target.closest('button[data-tf]');
  if (!b) return;
  state.tf = TF.find(t => t.id === b.dataset.tf);
  store.set('tf', state.tf.id);
  renderTF();
  loadCandles();
  if (exOf(state.market) === 'binance') resubscribe(); // 봉 간격별 스트림을 다시 구독
});

function select(code) {
  if (code === state.market && state.candles.length) return;
  state.market = code;
  store.set('market', code);
  state.candles = [];
  renderHeader();
  ['price', 'chg', 'hi', 'lo', 'vol'].forEach(id => { $(id).textContent = '-'; });
  if (state.tickers[code]) applyTicker(state.tickers[code]);
  // 차트 화면이 아직 숨겨져 있으면 route()가 보이는 순간 불러옴
  if (location.hash === '#chart' && !$('vChart').hidden) loadCandles();
  loadTickers([code]);
  resubscribe();
}

// ---------- 종목 목록·검색 ----------
const marketsLoaded = { upbit: false, binance: false };
async function loadMarkets(ex) {
  if (marketsLoaded[ex]) return;
  try {
    (await EX[ex].markets()).forEach(m => { state.markets[m.code] = m; });
    marketsLoaded[ex] = true;
    renderHeader();
    renderWatch();
    if (ex === exOf(state.market) && state.candles.length) setPriceFormat(state.candles[state.candles.length - 1].close);
  } catch {}
}
const listCache = { upbit: 0, binance: 0 };
async function loadListTickers(ex) {
  await loadMarkets(ex);
  if (Date.now() - listCache[ex] < 15000) return; // 15초 안에는 다시 받지 않음
  const codes = Object.values(state.markets).filter(m => m.ex === ex).map(m => m.code);
  if (!codes.length) return;
  try { (await EX[ex].tickers(codes)).forEach(applyTicker); listCache[ex] = Date.now(); } catch {}
}
function renderExTabs() {
  document.querySelectorAll('#exTabs button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.ex === state.searchEx)));
}
function renderList() {
  const q = $('q').value.trim().toLowerCase();
  const ex = state.searchEx;
  const rows = Object.values(state.markets)
    .filter(m => m.ex === ex)
    .filter(m => !q || m.name.toLowerCase().includes(q) || m.code.toLowerCase().includes(q) || m.en.toLowerCase().includes(q))
    .sort((a, b) => (state.tickers[b.code]?.turnover || 0) - (state.tickers[a.code]?.turnover || 0));
  if (!marketsLoaded[ex]) { $('list').innerHTML = '<li class="note">종목을 불러오는 중…</li>'; return; }
  $('list').innerHTML = rows.length ? rows.slice(0, 300).map(m => {
    const t = state.tickers[m.code];
    const on = state.favs.includes(m.code);
    const right = t ? `<span class="${cls(t.rate)}" style="text-align:right">${fmtP(m.code, t.price)}<br><small class="${cls(t.rate)}">${pct(t.rate)}</small></span>` : '';
    const left = ex === 'binance'
      ? `<span>${esc(m.label)}<br><small>${esc(m.name)}</small></span>`
      : `<span>${esc(m.name)}<br><small>${esc(m.label)}/KRW</small></span>`;
    return `<li>
      <button class="open" data-code="${esc(m.code)}">${left}${right}</button>
      <button class="star" data-star="${esc(m.code)}" aria-pressed="${on}" aria-label="${esc(m.label)} ${on ? '관심종목에서 빼기' : '관심종목에 추가'}">
        <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>
      </button>
    </li>`;
  }).join('') : '<li class="note">검색 결과가 없어요</li>';
}
async function showEx(ex) {
  state.searchEx = ex;
  renderExTabs();
  renderList();
  await loadListTickers(ex);
  if ($('dlg').open && state.searchEx === ex) renderList();
}
function openSearch() {
  $('q').value = '';
  $('dlg').showModal();
  showEx(state.searchEx);
}
$('pick').addEventListener('click', () => { state.searchEx = exOf(state.market); openSearch(); });
$('add').addEventListener('click', openSearch);
$('add2').addEventListener('click', openSearch);
$('exTabs').addEventListener('click', e => {
  const b = e.target.closest('button[data-ex]');
  if (b) showEx(b.dataset.ex);
});
$('q').addEventListener('input', renderList);
$('list').addEventListener('click', e => {
  const s = e.target.closest('button[data-star]');
  if (s) {
    toggleFav(s.dataset.star);
    s.setAttribute('aria-pressed', String(state.favs.includes(s.dataset.star)));
    return;
  }
  const b = e.target.closest('button.open');
  if (!b) return;
  $('dlg').close();
  location.hash = 'chart';
  select(b.dataset.code);
});

// ---------- PWA: 설치 버튼, 서비스 워커 ----------
let deferred = null;
window.addEventListener('beforeinstallprompt', e => {
  e.preventDefault();
  deferred = e;
  $('install').hidden = false;
});
$('install').addEventListener('click', async () => {
  if (!deferred) return;
  deferred.prompt();
  await deferred.userChoice.catch(() => {});
  deferred = null;
  $('install').hidden = true;
});
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

// ---------- 시작 ----------
renderTF();
buildIndicators();
renderHeader();
renderWatch();
route();
// 관심종목에 있는 거래소의 종목 정보(이름, 호가 자릿수)를 먼저 받음
[...new Set([...state.favs, state.market].map(exOf))].forEach(loadMarkets);
loadTickers([...state.favs, state.market]);
connect();
}
