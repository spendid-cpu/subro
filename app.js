// SUBRO: 관심종목과 실시간 캔들 차트
// 시세: 업비트 원화 현물(공개 API), 바이낸스 USDT 무기한 선물(공개 API). 둘 다 인증 없이 쓰는 시세 조회만 사용.
{
const UPBIT = 'https://api.upbit.com/v1';
// Cloudflare 중계 서버 주소(설정 창에서 바꿀 수 있음). 비워 두면 업비트에 직접 요청
const DEFAULT_PROXY = 'https://subro-proxy.spendid.workers.dev';
const UPBIT_WS = 'wss://api.upbit.com/websocket/v1';
const BINANCE = 'https://fapi.binance.com/fapi/v1';
const BINANCE_WS = 'wss://fstream.binance.com/stream?streams=';
const KST = 9 * 3600;
// 업비트는 브라우저에서 보낸 REST 요청(Origin 헤더 포함)을 모두 합쳐 약 10초에 1번만 받아 줌
const UPBIT_GAP = 10500;

// id는 바이낸스 interval 이름과 같음
const TF = [
  { id: '1m',  label: '1분',   upbit: 'minutes/1',   sec: 60 },
  { id: '3m',  label: '3분',   upbit: 'minutes/3',   sec: 180 },
  { id: '5m',  label: '5분',   upbit: 'minutes/5',   sec: 300 },
  { id: '15m', label: '15분',  upbit: 'minutes/15',  sec: 900 },
  { id: '30m', label: '30분',  upbit: 'minutes/30',  sec: 1800 },
  { id: '1h',  label: '1시간', upbit: 'minutes/60',  sec: 3600 },
  { id: '4h',  label: '4시간', upbit: 'minutes/240', sec: 14400 },
  { id: '1d',  label: '일',    upbit: 'days',        sec: 86400 },
  { id: '1w',  label: '주',    upbit: 'weeks',       sec: 604800 },
  { id: '1M',  label: '월',    upbit: 'months',      sec: 2592000 }, // 달마다 길이가 달라 봉 시각은 nextT·bucket으로 계산
];
// 간격 버튼에 보일 것(사용자가 고름)
const TF_DEFAULT = ['1m', '5m', '15m', '1h', '4h', '1d', '1w', '1M'];
function tfShown() {
  let v = null;
  try { v = JSON.parse(store.get('tfShow', 'null')); } catch {}
  v = Array.isArray(v) ? v.filter(id => TF.some(t => t.id === id)) : TF_DEFAULT;
  return v.length ? v : TF_DEFAULT;
}
const tfButtons = () => TF.filter(t => tfShown().includes(t.id) || t.id === state.tf.id)
  .map(t => `<button data-tf="${t.id}" aria-pressed="${t.id === state.tf.id}">${t.label}</button>`).join('')
  + '<button class="tfedit" data-tfedit="1" aria-label="보일 간격 고르기"><svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg></button>';
const UP = '#f0454f', DOWN = '#3d7fff';
const CODE_RE = /^(KRW-[A-Z0-9]+|BN:[A-Z0-9]+)$/;
const MAX_FOLDERS = 20;
const FOLDER_COLORS = ['#f0454f', '#2ecc71', '#ffc93c', '#3dd6ff', '#ff7eb6', '#ff9f43', '#a3e635', '#8c9eff'];
const fColor = i => FOLDER_COLORS[i % FOLDER_COLORS.length];
// 처음엔 폴더 하나만. 나머지는 사용자가 추가
const DEFAULT_FOLDERS = [{ name: '주력', items: ['KRW-BTC', 'KRW-ETH', 'KRW-XRP', 'BN:BTCUSDT', 'BN:ETHUSDT', 'BN:SOLUSDT'] }];
// 예전 버전이 미리 만들어 두던 폴더(손대지 않았으면 정리)
const OLD_FOLDERS = { 업비트: 'KRW-BTC,KRW-ETH,KRW-XRP,KRW-SOL,KRW-DOGE', 선물: 'BN:BTCUSDT,BN:ETHUSDT,BN:SOLUSDT,BN:XRPUSDT,BN:DOGEUSDT', 단타: '', 관찰: '' };

const $ = id => document.getElementById(id);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const store = {
  get(k, d) { try { return localStorage.getItem(k) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch {} },
  del(k) { try { localStorage.removeItem(k); } catch {} },
};
const cleanList = v => (Array.isArray(v) ? [...new Set(v.filter(x => typeof x === 'string' && CODE_RE.test(x)))] : []);
function loadFolders() {
  let fs = null;
  try {
    const v = JSON.parse(store.get('folders', 'null'));
    if (Array.isArray(v) && v.length) fs = v.slice(0, MAX_FOLDERS).map((f, i) => ({ name: typeof f?.name === 'string' && f.name.trim() ? f.name.trim().slice(0, 12) : i ? '폴더 ' + (i + 1) : '주력', items: cleanList(f?.items), id: typeof f?.id === 'string' ? f.id : '' }));
  } catch {}
  if (!fs) {
    fs = DEFAULT_FOLDERS.map(d => ({ name: d.name, items: d.items.slice() }));
    // 예전 버전의 관심종목 하나짜리 목록이 있으면 첫 폴더로 옮김
    try { const old = JSON.parse(store.get('favs', 'null')); if (Array.isArray(old)) fs[0].items = cleanList(old); } catch {}
  }
  // 한 번만: 손대지 않은 예전 기본 폴더를 지우고, 직접 바꾼 폴더는 그대로 둠. 자동 폴더 번호도 5~8 → 105~108
  if (store.get('foldV', '') !== '2') {
    const keep = fs.map((f, i) => i === 0 || OLD_FOLDERS[f.name] === undefined || OLD_FOLDERS[f.name] !== f.items.join());
    const to = i => (keep[i] ? keep.slice(0, i).filter(Boolean).length : 0);
    const cur = +store.get('folder', '0') || 0;
    store.set('folder', String(cur >= 5 && cur <= 8 ? cur + 100 : to(cur)));
    store.set('favTo', String(to(+store.get('favTo', '0') || 0)));
    fs = fs.filter((f, i) => keep[i]);
    store.set('folders', JSON.stringify(fs));
    store.set('foldV', '2');
  }
  return fs;
}
async function getJSON(url) {
  const res = await fetch(url, { headers: { accept: 'application/json' } });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return res.json();
}

// 중계 서버: 업비트 브라우저 한도(10초 1회)를 피함. 여러 번 실패하면 직접 요청으로 돌아가고, 다시 붙을 때까지 스스로 확인함
let proxyBase = (store.get('proxy', '') || DEFAULT_PROXY).trim().replace(/\/+$/, '');
let proxyDown = false;
async function viaProxy(path) {
  for (let i = 0; i < 3; i++) {
    // 연결이 잠깐 끊긴 것(화면을 켠 직후, 와이파이와 LTE가 바뀔 때)도 다시 해 봄
    const res = await fetch(proxyBase + '/v1' + path, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(12000) }).catch(() => null);
    if (res && res.ok) return res.json();
    if (res && res.status !== 429 && res.status < 500) throw Object.assign(new Error('HTTP ' + res.status), { ask: [400, 404].includes(res.status) }); // 400·404는 서버가 아니라 물어본 종목 문제
    await sleep(600 * (i + 1));
  }
  throw new Error('proxy busy');
}
// 끊긴 뒤 다시 붙이기: 3초 뒤부터 점점 늘려 1분마다, 화면을 켜거나 인터넷이 돌아오면 바로
var pxT = null, pxN = 0, pxBusy = false;
function proxyFail() {
  if (!proxyDown) { proxyDown = true; pxN = 0; renderStatus(); }
  if (!pxT) pxT = setTimeout(proxyProbe, Math.min(60000, 3000 * 2 ** pxN++));
}
async function proxyProbe() {
  clearTimeout(pxT); pxT = null;
  if (!proxyDown || !proxyBase || pxBusy) return !proxyDown;
  pxBusy = true;
  const base = proxyBase, res = await fetch(base + '/v1/ticker?markets=KRW-BTC', { cache: 'no-store', headers: { accept: 'application/json' }, signal: AbortSignal.timeout(8000) }).catch(() => null);
  pxBusy = false;
  if (base !== proxyBase || !proxyDown) return !proxyDown;
  if (res && res.ok) { proxyDown = false; pxN = 0; renderStatus(); loadPicks(); return true; }
  proxyFail();
  return false;
}
addEventListener('online', () => { if (proxyDown) proxyProbe(); });
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && proxyDown) { pxN = 0; proxyProbe(); } });

// 업비트 REST 요청 대기열: 한 번에 하나씩, 10.5초 간격. 새로고침해도 간격을 지키려고 마지막 요청 시각을 저장.
let upLast = +store.get('upLast', '0') || 0;
let upChain = Promise.resolve();
class Stale extends Error {}
async function upbitFetch(path, opt = {}) {
  if (proxyBase && !proxyDown) {
    try { return await viaProxy(path); } catch (e) { if (e.ask) throw e; proxyFail(); }
  }
  return upbitDirect(UPBIT + path, opt);
}
function upbitDirect(url, { stale = () => false, onWait = () => {} } = {}) {
  const run = async () => {
    for (let attempt = 0; attempt < 4; attempt++) {
      if (stale()) throw new Stale();
      const wait = upLast + UPBIT_GAP - Date.now();
      if (wait > 0) {
        onWait(Date.now() + wait);
        await sleep(wait);
        if (stale()) throw new Stale();
      }
      upLast = Date.now();
      store.set('upLast', String(upLast));
      const res = await fetch(url, { headers: { accept: 'application/json' } });
      if (res.status === 429) continue; // 한도에 걸리면 다음 차례에 다시
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return res.json();
    }
    throw new Error('rate limited');
  };
  const p = upChain.then(run, run);
  upChain = p.catch(() => {});
  return p;
}

const state = {
  market: CODE_RE.test(store.get('market', '')) ? store.get('market', '') : 'KRW-BTC',
  tf: TF.find(t => t.id === store.get('tf', '15m')) || TF.find(t => t.id === '15m'),
  folders: loadFolders(),
  fi: 0,
  editing: false,
  searchEx: 'upbit',
  candles: [],          // 오래된 것 → 최신 순. time은 차트용(한국 시간으로 민 값)
  markets: {},          // code → { code, ex, name, en, base, label, quote, prec }
  tickers: {},          // code → { code, price, change, rate, high, low, turnover }
  loadingOlder: false,
  noMore: false,
  seq: 0,               // 종목·간격을 바꿀 때마다 늘려 늦게 온 응답을 버림
};
// 105번은 '가상매매' 폴더: 가상 포지션·주문이 있는 종목이 자동으로 모임(직접 편집 안 됨)
const AUTO_FI = 100, SUB_FI = 104, PAPER_FI = 105, PICK_FI = 106, LOW_FI = 107, TRD_FI = 108, DVG_FI = 109; // 100부터는 자동 폴더(내 폴더는 0~19)
const TD = { mode: null, el: null, timer: null, x: 0, x0: 0, y0: 0, smax: 0, moved: false, dragged: false, suppress: false, dirty: false }; // 폴더 탭 끌기 상태
// 모두가 같이 보는 'SUBRO' 폴더. key가 있으면 운영자 기기. sent: 서버와 같은 것으로 확인된 목록
const SHR = { name: 'SUBRO', items: [], v: 0, sent: '', key: store.get('shrKey', ''), ready: null };
try { const o = JSON.parse(store.get('shared', '{}')) || {}; SHR.items = cleanList(o.items); SHR.v = +o.v || 0; SHR.sent = SHR.items.join(); } catch {}
const pickOn = () => store.get('pickOn', '0') === '1';
{
  const f = +store.get('folder', '0') || 0;
  state.fi = f === PICK_FI && !pickOn() ? LOW_FI : [SUB_FI, PAPER_FI, PICK_FI, LOW_FI, TRD_FI, DVG_FI].includes(f) || state.folders[f] ? f : 0;
}
// 106번은 '주목' 폴더: 조건에 맞는 코인이 자동으로 모임
const folder = () => (state.fi === SUB_FI ? (SHR.key ? SHR : { name: 'SUBRO', items: SHR.items, paper: true, look: true }) : state.fi === DVG_FI ? { name: '상승 다이버전스', items: pkPass(DVF), paper: true, pick: true } : state.fi === TRD_FI ? { name: '추세돌파', items: pkPass(TRD), paper: true, pick: true } : state.fi === LOW_FI ? { name: '과매도 관찰', items: pkPass(LOW), paper: true, pick: true } : state.fi === PICK_FI ? { name: '주목', items: pkPass(PK), paper: true, pick: true } : state.fi === PAPER_FI ? { name: '가상매매', items: paperCodes(), paper: true } : state.folders[state.fi]);
const favs = () => folder().items;
// 별을 누르면 담길 폴더. 자동 폴더(주목·가상매매)를 보고 있으면 첫 번째 폴더
// 자동 폴더에서 별을 누르면 마지막으로 담았던 내 폴더로
const favTo = () => { const i = +store.get('favTo', '0'); return state.folders[i] ? i : 0; };
const starFolder = () => (folder().paper ? state.folders[favTo()] : folder());
const allFavs = () => [...new Set(state.folders.flatMap(f => f.items))];
// 폴더마다 고유 번호(탭 순서를 기억하는 데 씀)
const saveFolders = () => {
  const seen = new Set();
  state.folders.forEach((f, i) => { if (!f.id || seen.has(f.id)) f.id = 'u' + Date.now().toString(36) + i + Math.random().toString(36).slice(2, 6); seen.add(f.id); });
  store.set('folders', JSON.stringify(state.folders));
  if (typeof shrChanged === 'function') shrChanged();
};
if (new Set(state.folders.map(f => f.id || '')).size < state.folders.length || !state.folders[0].id) saveFolders();
// 탭 순서: 끌어서 바꾼 순서(tabOrder)를 따르고, 거기 없는 탭(새 폴더 등)은 원래 앞 탭의 바로 뒤에
const tabKey = fi => (fi >= AUTO_FI ? 'a' + fi : state.folders[fi].id);
function tabList() {
  const base = [SUB_FI, LOW_FI, TRD_FI, DVG_FI, PICK_FI, ...state.folders.map((f, i) => i), PAPER_FI], keys = base.map(tabKey);
  let o = [];
  try { o = JSON.parse(store.get('tabOrder', '[]')); } catch {}
  o = [...new Set(Array.isArray(o) ? o : [])].filter(k => keys.includes(k));
  keys.forEach((k, i) => { if (!o.includes(k)) o.splice(i ? o.indexOf(keys[i - 1]) + 1 : 0, 0, k); });
  return o.map(k => base[keys.indexOf(k)]);
}

// 차트 시간축: 분·시간 봉은 한국 시간으로 보이도록 9시간 밀어 둠. 일봉은 UTC 0시(=한국 9시) 기준 그대로.
const shiftOf = tf => (tf.sec >= 86400 ? 0 : KST);
const shift = () => shiftOf(state.tf);
const monthStart = (t, add = 0) => { const d = new Date(t * 1000); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + add) / 1000; };
const nextT = t => (state.tf.id === '1M' ? monthStart(t, 1) : t + state.tf.sec);
// 주봉은 월요일 0시(UTC, 한국 9시)부터 시작
const WEEK_OFF = 4 * 86400;
const bucket = tsSec => state.tf.id === '1M' ? monthStart(tsSec) : state.tf.sec === 604800 ? Math.floor((tsSec - WEEK_OFF) / 604800) * 604800 + WEEK_OFF : Math.floor(tsSec / state.tf.sec) * state.tf.sec + shift(); // 거래소 봉은 UTC 기준으로 나뉨(4시간봉은 한국 1·5·9·13시). 9시간을 먼저 더하고 나누면 4시간봉이 어긋나 체결이 버려짐

// ---------- 거래소 어댑터 ----------
// 캔들은 { t: 실제 UTC 초, open, high, low, close, volume }, 시세는 state.tickers와 같은 모양으로 돌려줌
const exOf = code => (code.startsWith('BN:') ? 'binance' : 'upbit');
const EX = {
  upbit: {
    label: '업비트',
    // 종목 이름은 앱에 들어 있는 목록을 씀(업비트 REST 한도를 아끼려고)
    async markets() {
      const d = await getJSON('data/upbit-markets.json');
      return d.markets.map(([code, name, en]) => {
        const base = code.slice(4);
        return { code, ex: 'upbit', name, en, base, label: base, quote: 'KRW', prec: null };
      });
    },
    // 시세는 REST 대신 웹소켓 스냅샷으로 한 번에 받음
    tickers: codes => upbitSnapshot(codes),
    norm: t => ({ code: t.code || t.market, price: t.trade_price, change: t.signed_change_price, rate: t.signed_change_rate, high: t.high_price, low: t.low_price, turnover: t.acc_trade_price_24h, tt: t.trade_timestamp }),
    async candles(code, tf, before, opt) {
      let url = `/candles/${tf.upbit}?market=${encodeURIComponent(code)}&count=200`;
      if (before) url += '&to=' + encodeURIComponent(new Date(before * 1000).toISOString().slice(0, 19) + 'Z');
      const rows = await upbitFetch(url, opt);
      return rows.map(r => ({ t: Date.parse(r.candle_date_time_utc + 'Z') / 1000, open: r.opening_price, high: r.high_price, low: r.low_price, close: r.trade_price, volume: r.candle_acc_trade_volume })).reverse();
    },
  },
  binance: {
    label: '바이낸스',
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
      let url = `${BINANCE}/klines?symbol=${encodeURIComponent(code.slice(3))}&interval=${tf.id}&limit=1000`;
      if (before) url += '&endTime=' + (before * 1000 - 1);
      const rows = await getJSON(url);
      return rows.map(k => ({ t: k[0] / 1000, open: +k[1], high: +k[2], low: +k[3], close: +k[4], volume: +k[5] }));
    },
  },
};

// 업비트 웹소켓에서 현재 시세를 한 번만 받아 오는 짧은 연결(검색 목록용)
// 여러 종목의 현재 시세 한 번에. 업비트가 브라우저의 웹소켓 연결을 10초에 한 번쯤만 받아 줘서(실시간 연결과 겹치면 429)
// 중계 서버로 먼저 받고, 안 되면 웹소켓으로
async function upbitSnapshot(codes) {
  if (proxyBase && !proxyDown && codes.length) {
    const get = async cs => (await viaProxy('/ticker?markets=' + encodeURIComponent([...cs].sort().join(',')))).map(m => EX.upbit.norm({ ...m, code: m.market }));
    try { return await get(codes); } catch {}
    // 상장 폐지된 종목이 섞이면 전체가 거절됨 → 지금 거래 중인 종목만 골라 다시
    try {
      const live = new Set((await viaProxy('/market/all?is_details=true&t=' + Math.floor(Date.now() / 600000))).map(m => m.market));
      const ok = codes.filter(c => live.has(c));
      if (ok.length) return await get(ok);
    } catch {}
  }
  return upbitSnapWs(codes);
}
function upbitSnapWs(codes) {
  return new Promise(resolve => {
    const got = new Map();
    let ws;
    const done = () => { try { ws && ws.close(); } catch {} resolve([...got.values()]); };
    const timer = setTimeout(done, 4000);
    try { ws = new WebSocket(UPBIT_WS); } catch { clearTimeout(timer); resolve([]); return; }
    ws.binaryType = 'blob';
    ws.onopen = () => ws.send(JSON.stringify([
      { ticket: 'subro-snap-' + Math.random().toString(36).slice(2) },
      { type: 'ticker', codes, is_only_snapshot: true },
    ]));
    ws.onmessage = async e => {
      try {
        const m = JSON.parse(typeof e.data === 'string' ? e.data : await e.data.text());
        if (m.type !== 'ticker') return;
        got.set(m.code, EX.upbit.norm(m));
        if (got.size >= codes.length) { clearTimeout(timer); done(); }
      } catch {}
    };
    ws.onerror = () => { clearTimeout(timer); done(); };
  });
}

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
const pctT = t => pct(t.rate) + (t.r24 ? ' 24h' : ''); // 오늘 기준을 모를 때만 24h 표시
const signedP = (code, v, ref) => (v > 0 ? '+' : '') + fmt(v, pdec(code, ref));

// 심볼마다 고정된 색의 동그라미 아이콘
function avatar(code) {
  const s = baseOf(code).replace(/^1000+/, '');
  let h = 0;
  for (const ch of s) h = (h * 31 + ch.charCodeAt(0)) % 360;
  const src = logoSrc(s);
  return `<span class="ava" style="background:hsl(${h} 55% 42%)" aria-hidden="true">${esc(s.slice(0, 3))}${src ? `<img class="logo" alt="" loading="lazy" decoding="async" data-sym="${esc(s)}" src="${esc(src)}">` : ''}</span>`;
}
// 코인 로고: 업비트 로고 → 공개 아이콘 모음(jsDelivr) 순서로 시도, 둘 다 없으면 글자 동그라미 그대로
const LOGO_SRC = [s => `https://static.upbit.com/logos/${encodeURIComponent(s)}.png`, s => `https://cdn.jsdelivr.net/gh/spothq/cryptocurrency-icons@master/128/color/${encodeURIComponent(s.toLowerCase())}.png`];
// 실패 기록은 일주일 지나면 지움(새로 생긴 로고를 다시 시도)
const logoStep = (() => { try { const v = JSON.parse(localStorage.getItem('logoStep') || '{}'); return Date.now() - (v._at || 0) < 7 * 864e5 ? v : { _at: Date.now() }; } catch { return { _at: Date.now() }; } })();
function logoSrc(s) { const k = logoStep[s] || 0; return k < LOGO_SRC.length ? LOGO_SRC[k](s) : null; }
document.addEventListener('error', e => {
  const img = e.target;
  if (!(img instanceof HTMLImageElement) || !img.classList.contains('logo')) return;
  const s = img.dataset.sym;
  if (!navigator.onLine) { img.remove(); return; } // 오프라인 실패는 기록하지 않음
  logoStep[s] = (logoStep[s] || 0) + 1;
  try { localStorage.setItem('logoStep', JSON.stringify(logoStep)); } catch {}
  const next = logoSrc(s);
  if (next) img.src = next; else img.remove();
}, true);
document.addEventListener('load', e => { if (e.target instanceof HTMLImageElement && e.target.classList.contains('logo')) e.target.classList.add('ok'); }, true);
const exBadge = code => (exOf(code) === 'binance' ? '<span class="exb bn">선물</span>' : '');

// ---------- 확인·입력 창 ----------
// confirm()·prompt() 대신 쓰는 창. 결과를 Promise로 돌려줌
const ASK_EXTRA = Symbol('extra');
function ask({ title, text = '', ok = '확인', danger = false, input = null, extra = '', hint = '' }) {
  return new Promise(resolve => {
    const d = $('askDlg');
    $('askTitle').textContent = title;
    $('askText').textContent = text;
    $('askText').hidden = !text;
    const inp = $('askInput');
    inp.hidden = input == null;
    if (input != null) { inp.value = input; }
    const okb = $('askOk');
    okb.textContent = ok;
    okb.classList.toggle('danger', danger);
    const finish = v => { d.close(); resolve(v); };
    okb.onclick = e => { e.preventDefault(); finish(input != null ? inp.value : true); };
    $('askExtra').hidden = !extra; $('askExtra').textContent = extra;
    $('askExtra').onclick = e => { e.preventDefault(); finish(ASK_EXTRA); };
    inp.placeholder = hint;
    $('askCancel').onclick = e => { e.preventDefault(); finish(null); };
    d.oncancel = e => { e.preventDefault(); finish(null); };
    d.showModal();
    (input != null ? inp : $('askCancel')).focus();
    if (input != null) inp.select();
  });
}

// ---------- 화면 전환 ----------
// PC(넓은 화면)에서는 관심종목이 늘 옆에 있고, 본문은 차트나 여러 차트
const isPcQ = matchMedia('(min-width:1024px)'), isPc = () => isPcQ.matches;
let lastView = null;
function route() {
  const view = location.hash === '#chart' ? 'chart' : location.hash === '#multi' ? 'multi' : isPc() ? 'chart' : 'watch';
  document.body.classList.toggle('pc', isPc());
  // 화면이 바뀌면(휴대폰 뒤로 가기 포함) 열려 있던 창은 닫음
  if (lastView && lastView !== view) document.querySelectorAll('dialog[open]').forEach(d => d.close());
  lastView = view;
  const chart = view === 'chart';
  $('vChart').hidden = !chart;
  $('vWatch').hidden = view !== 'watch' && !isPc();
  $('vMulti').hidden = view !== 'multi';
  // 차트·여러 차트 화면에서는 아래 탭을 숨겨 화면을 넓게
  document.body.classList.toggle('on-chart', view !== 'watch');
  [['tabWatch', 'watch'], ['tabChart', 'chart'], ['tabMulti', 'multi']].forEach(([id, v]) => {
    if (v === view) $(id).setAttribute('aria-current', 'page'); else $(id).removeAttribute('aria-current');
  });
  if (chart && !state.candles.length && !state.loading) loadCandles();
  else if (chart && state.candles.length) setTimeout(ensureHistory, 100); // 여러 차트에서 기간을 늘렸을 수 있음
  if (view === 'multi') multiShow();
  if (typeof resubscribe === 'function') resubscribe();
}
// 최근 90개 봉이 보이게 맞춤(숨겨진 동안엔 크기가 0이라 화면이 보일 때 다시 맞춤)
function showRecent() {
  const n = state.candles.length;
  if ($('vChart').hidden || !$('chart').clientWidth) { state.needFit = true; return; }
  // 크기 조정이 끝난 다음 프레임에 맞추고, 그때까지 과거 봉 추가 로드를 막음
  requestAnimationFrame(() => {
    if (n) chart.timeScale().setVisibleLogicalRange(viewRange(state.candles, state.view) || { from: Math.max(0, n - 90), to: n + 4 });
    state.needFit = false;
  });
}
// 간격·종목을 바꿔도 보던 시간 위치와 확대 정도(보이는 봉 수)를 그대로 유지
function captureView(ch, cs) {
  const r = ch.timeScale().getVisibleLogicalRange(), n = cs.length;
  if (!r || !n) return null;
  const ri = Math.min(n - 1, Math.max(0, Math.floor(r.to)));
  return { atEdge: r.to >= n - 1.5, bars: Math.max(20, Math.min(400, r.to - r.from)), right: cs[ri].time, pad: Math.max(0, r.to - (n - 1)) };
}
function viewRange(cs, v) {
  const n = cs.length;
  if (!v || !n) return null;
  if (v.atEdge || v.right >= cs[n - 1].time) { const to = n - 1 + Math.min(v.pad || 4, 20); return { from: to - v.bars, to }; }
  if (v.right < cs[0].time) return null;
  // 보던 오른쪽 끝 시각이 들어 있는 봉
  let lo = 0, hi = n - 1;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (cs[m].time <= v.right) lo = m; else hi = m - 1; }
  return { from: lo - v.bars, to: lo };
}
window.addEventListener('hashchange', route);
$('back').addEventListener('click', () => { location.hash = 'watch'; });

// ---------- 폴더 ----------
const AUTO_TAB = {
  [SUB_FI]: ['SUBRO', '#ffc93c', () => SHR.items.length],
  [LOW_FI]: ['과매도 관찰', '#7fb2ff', () => pkPass(LOW).length], [TRD_FI]: ['추세돌파', '#5fe0ba', () => pkPass(TRD).length],
  [DVG_FI]: ['상승 다이버전스', '#b8f34a', () => pkPass(DVF).length],
  [PICK_FI]: ['주목', '#7cfc00', () => pkPass(PK).length], [PAPER_FI]: ['가상매매', '#b388ff', () => paperCodes().length],
};
const renEl = $('renameF'); // 연필은 '+ 폴더' 옆에 둠(다시 그릴 때 떼었다 붙임)
function renderFolders() {
  if (TD.mode === 'drag') { TD.dirty = true; return; } // 끄는 중에는 다시 그리지 않음
  $('folders').innerHTML = tabList().filter(i => (i !== PICK_FI || pickOn()) && (i !== SUB_FI || SHR.key || SHR.items.length || state.fi === SUB_FI)).map(i => {
    const [name, col, n] = i >= AUTO_FI ? [AUTO_TAB[i][0], AUTO_TAB[i][1], AUTO_TAB[i][2]()] : [state.folders[i].name, fColor(i), state.folders[i].items.length];
    const wait = i !== SUB_FI && i !== PAPER_FI && i >= AUTO_FI && !n && !(PK && PK.at); // 아직 안 찾아본 것과 0개를 구분
    return `<button role="tab" data-fi="${i}" aria-selected="${i === state.fi}" style="--fc:${col}"${i === PAPER_FI ? ' class="ftab-paper"' : ''}><span class="flag" aria-hidden="true"></span><span class="fn">${name === '상승 다이버전스' ? '<i class="fl">상승 다이버전스</i><i class="fs" aria-hidden="true">상다</i>' : esc(name)}</span><small>${wait ? '…' : n}</small></button>`;
  }).join('') + '<span class="fend"><button id="addF" class="addf" aria-label="폴더 추가">+<i> 폴더</i></button></span>';
  $('folders').querySelector('.fend').append(renEl);
  renEl.hidden = state.fi >= AUTO_FI;
  renEl.setAttribute('aria-label', `'${folder().name}' 폴더 이름 바꾸기·삭제`);
}
function selectFolder(i) {
  if (i === state.fi) return;
  state.fi = i;
  store.set('folder', String(i));
  state.editing = false;
  renderFolders();
  renderWatch();
  renderStar();
  resubscribe();
  loadTickers(favs());
  prefetchFavs();
  if (i >= PICK_FI) loadPicks(true);
  if (i === SUB_FI) shrLoad(true);
}
async function renameFolder(i = state.fi) {
  const f = state.folders[i];
  if (!f) return;
  const v = await ask({ title: '폴더 이름 바꾸기', input: f.name, ok: '저장', extra: state.folders.length > 1 ? '폴더 삭제' : '' });
  if (v === ASK_EXTRA) { deleteFolder(i); return; }
  if (v == null) return;
  const name = v.trim().slice(0, 12);
  if (!name) return;
  f.name = name;
  saveFolders();
  renderWatch();
  renderStar();
}
async function deleteFolder(i) {
  const f = state.folders[i];
  if (!f || state.folders.length < 2) return;
  const ok = await ask({ title: `'${f.name}' 폴더를 삭제할까요?`, text: f.items.length ? `안에 있는 ${f.items.length}개 종목도 이 폴더에서 사라져요.` : '비어 있는 폴더예요.', ok: '삭제', danger: true });
  if (!ok) return;
  const to = favTo();
  state.folders.splice(i, 1);
  store.set('favTo', String(to === i ? 0 : to > i ? to - 1 : to));
  favUndo = null;
  if (state.fi < AUTO_FI) state.fi = state.fi === i ? Math.max(0, i - 1) : state.fi > i ? state.fi - 1 : state.fi;
  store.set('folder', String(state.fi));
  state.editing = false;
  saveFolders();
  renderWatch(); renderStar(); resubscribe(); loadTickers(favs());
  showToast(`'${f.name}' 폴더를 삭제했어요`, 2000);
}
// 새 폴더를 만들고 번호를 돌려줌(취소하면 -1)
async function addFolder() {
  if (state.folders.length >= MAX_FOLDERS) { showToast(`폴더는 ${MAX_FOLDERS}개까지 만들 수 있어요`, 2500); return -1; }
  const v = await ask({ title: '새 폴더', input: '', hint: '폴더 이름', ok: '만들기' });
  const name = v == null ? '' : v.trim().slice(0, 12);
  if (!name) return -1;
  state.folders.push({ name, items: [] });
  saveFolders();
  return state.folders.length - 1;
}
$('folders').addEventListener('click', async e => {
  if (e.target.closest('#addF')) {
    const i = await addFolder();
    if (i >= 0) { selectFolder(i); $('folders').querySelector(`[data-fi="${i}"]`)?.scrollIntoView({ inline: 'center', block: 'nearest' }); }
    return;
  }
  const b = e.target.closest('button[data-fi]');
  if (TD.suppress) { TD.suppress = false; return; }
  if (!b) return;
  selectFolder(+b.dataset.fi);
});
// 폴더 탭: 길게 눌러 끌면 순서 바꾸기, 길게 눌렀다 그대로 떼면 이름 바꾸기
{
  const box = $('folders'), GAP = 6;
  const wrapped = () => true; // 폰은 4칸씩, PC는 폭에 맞춰 여러 줄로 놓임
  const place = () => { TD.el.style.transform = `translate(${TD.x - TD.x0}px,${wrapped() ? TD.y - TD.y0 : 0}px) scale(1.05)`; };
  // 여러 줄일 때: 마우스가 올라간 탭 자리로 옮김. 폭이 달라 자리를 바꾼 뒤에도 같은 탭 위에 있으면 벗어날 때까지 기다림
  const stepWrap = () => {
    const el = TD.el, bx = box.getBoundingClientRect(), X = Math.max(bx.left + 4, Math.min(bx.right - 4, TD.x)), Y = Math.max(bx.top + 4, Math.min(bx.bottom - 4, TD.y)); // 가장자리 밖으로 나가도 끝 칸으로 봄
    const over = [...box.querySelectorAll('[data-fi]')].find(b => { if (b === el) return false; const q = b.getBoundingClientRect(); return X >= q.left && X <= q.right && Y >= q.top && Y <= q.bottom; });
    if (!over || over === TD.over) { TD.over = over; return; }
    const l = el.offsetLeft, t = el.offsetTop, after = el.compareDocumentPosition(over) & Node.DOCUMENT_POSITION_FOLLOWING;
    box.insertBefore(el, after ? over.nextSibling : over);
    TD.x0 += el.offsetLeft - l; TD.y0 += el.offsetTop - t; TD.over = over; TD.moved = true;
  };
  // 손가락이 옆 탭의 가운데를 넘으면 자리를 바꿈
  const step = () => {
    const el = TD.el, w = el.offsetWidth, mid = el.offsetLeft + w / 2 + TD.x - TD.x0;
    const prev = el.previousElementSibling, next = el.nextElementSibling;
    if (next && next.dataset.fi && mid > next.offsetLeft + next.offsetWidth / 2) { TD.x0 += next.offsetWidth + GAP; box.insertBefore(next, el); }
    else if (prev && mid < prev.offsetLeft + prev.offsetWidth / 2) { TD.x0 -= prev.offsetWidth + GAP; box.insertBefore(el, prev); }
    else return false;
    TD.moved = true;
    return true;
  };
  const settle = () => { if (wrapped()) { stepWrap(); place(); return; } for (let k = 0; k < 30 && step(); k++); place(); };
  // 양 끝에 대고 있으면 옆으로 계속 넘김
  const roll = () => {
    if (TD.mode !== 'drag') return;
    const r = box.getBoundingClientRect(), was = box.scrollLeft;
    if (TD.x < r.left + 36) box.scrollLeft -= 7; else if (TD.x > r.right - 36) box.scrollLeft = Math.min(TD.smax, was + 7);
    if (box.scrollLeft !== was) { TD.x0 -= box.scrollLeft - was; settle(); }
    requestAnimationFrame(roll);
  };
  const start = (el, x, y) => {
    clearTimeout(TD.timer);
    Object.assign(TD, { el, x, y, over: null, x0: x, y0: y, mode: 'press', moved: false, suppress: false });
    TD.timer = setTimeout(grab, 420);
  };
  const grab = () => {
    clearTimeout(TD.timer);
    if (TD.mode !== 'press' || !TD.el.isConnected) return;
    TD.mode = 'drag'; TD.smax = box.scrollWidth - box.clientWidth;
    navigator.vibrate?.(20);
    TD.el.classList.add('tabdrag'); box.classList.add('sorting');
    place(); requestAnimationFrame(roll);
  };
  const move = (x, y, ev, mouse) => {
    // 마우스로는 누른 채 끌면 바로 옮기기
    if (mouse && TD.mode === 'press' && Math.hypot(x - TD.x0, y - TD.y0) > 8) grab();
    if (TD.mode === 'press' && (Math.abs(x - TD.x0) > 8 || Math.abs(y - TD.y0) > 8)) { clearTimeout(TD.timer); TD.mode = null; }
    if (TD.mode !== 'drag') return;
    if (ev.cancelable) ev.preventDefault();
    if (Math.abs(x - TD.x) > 0 && Math.abs(x - TD.x0) > 8) TD.dragged = true;
    TD.x = x; TD.y = y; settle();
  };
  const end = cancelled => {
    clearTimeout(TD.timer);
    const { mode, el, moved, dragged } = TD;
    TD.mode = null; TD.dragged = false;
    if (mode !== 'drag') return;
    TD.suppress = true;
    setTimeout(() => { TD.suppress = false; }, 400); // 떼고 나서 생기는 클릭만 무시
    el.classList.remove('tabdrag'); el.style.transform = ''; box.classList.remove('sorting');
    if (moved) {
      const seen = [...box.querySelectorAll('[data-fi]')].map(b => tabKey(+b.dataset.fi)), all = tabList().map(tabKey);
      // 지금 안 보이는 탭(꺼 둔 주목)은 원래 앞 탭 뒤에 그대로 둠
      all.forEach((k, i) => { if (!seen.includes(k)) seen.splice(i ? seen.indexOf(all[i - 1]) + 1 : 0, 0, k); });
      store.set('tabOrder', JSON.stringify(seen));
    }
    TD.dirty = false; renderFolders();
    if (cancelled || moved || dragged) return;
    const fi = +el.dataset.fi;
    if (fi < AUTO_FI) renameFolder(fi); else showToast('그대로 옆으로 끌면 자리를 옮길 수 있어요', 2000);
  };
  box.addEventListener('touchstart', e => {
    const b = e.target.closest('button[data-fi]');
    if (!b || e.touches.length > 1) { if (TD.mode) end(true); return; }
    start(b, e.touches[0].clientX, e.touches[0].clientY);
  }, { passive: true });
  box.addEventListener('touchmove', e => move(e.touches[0].clientX, e.touches[0].clientY, e), { passive: false });
  box.addEventListener('touchend', () => end(false));
  box.addEventListener('touchcancel', () => end(true));
  box.addEventListener('pointerdown', e => {
    if (e.pointerType !== 'mouse' || e.button !== 0) return;
    const b = e.target.closest('button[data-fi]');
    if (!b) return;
    start(b, e.clientX, e.clientY);
    const mv = ev => move(ev.clientX, ev.clientY, ev, true);
    const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); end(false); };
    window.addEventListener('pointermove', mv);
    window.addEventListener('pointerup', up);
  });
}
$('folders').addEventListener('contextmenu', e => e.preventDefault());
renEl.addEventListener('click', () => renameFolder());

// ---------- 관심종목 ----------
function priceCell(code) {
  const t = state.tickers[code];
  if (!t) return '<div class="px"><b>-</b><small class="flat">&nbsp;</small></div>';
  const c = cls(t.rate);
  return `<div class="px"><b class="${c}">${fmtP(code, t.price)}</b><small class="${c}"><span class="chgamt">${signedP(code, t.change, t.price)}</span><span>${pctT(t)}</span></small>${extraLine(code)}</div>`;
}
function nameCell(code) {
  const main = exOf(code) === 'binance'
    ? esc(labelOf(code))
    : `${esc(labelOf(code))}<span class="flat q"> /KRW</span>`;
  const sub = exOf(code) === 'binance' ? `${esc(nameOf(code))} · 바이낸스` : esc(nameOf(code));
  return `<span class="nm"><b>${main}${exBadge(code)}</b><small>${sub}${tagsOf(code).length ? ` <i class="tagx">${tagText(code, 2)}</i>` : ''}</small><span class="bdg">${badgeHtml(code)}</span></span>`;
}

// 관심종목 정렬: 위쪽 정렬 버튼을 눌러 창에서 고름
const SORTS = { '': '내가 정한 순서', 'rate-': '많이 오른 순', 'rate+': '많이 내린 순', 'turn-': '거래대금 많은 순', 'cap-': '시총 큰 순', 'cap+': '시총 작은 순', 'trk-': '추적 수익 순', 'hold-': '내 수익률 순', name: '이름 순' };
let wlSort = SORTS[store.get('wlSort', '')] !== undefined ? store.get('wlSort', '') : '';
const sortName = k => (k === '' && folder().paper ? '기본 순서' : SORTS[k]); // 자동 폴더는 직접 순서를 정할 수 없음
const usdtKrw = () => state.tickers['KRW-USDT']?.price || 1400;
function capKrw(code) {
  const c = capOf(code);
  if (c == null || exOf(code) !== 'binance') return c;
  const m = baseOf(code).match(/^1000+/), up = state.tickers['KRW-' + supBase(code)]; // 원화 시세가 있으면 그 값으로, 없으면 달러 시총을 환율로
  if (up && up.price > 0) return supOf(code)[0] * up.price;
  return c * usdtKrw() / (m ? +m[0] : 1);
}
function sortedFavs() {
  const list = favs();
  if (!wlSort || state.editing) return list;
  if (wlSort === 'name') return [...list].sort((x, y) => labelOf(x).localeCompare(labelOf(y)));
  const T = c => state.tickers[c] || {}, dir = wlSort.endsWith('+') ? 1 : -1;
  const val = { rate: c => T(c).rate, turn: c => (T(c).turnover == null ? null : T(c).turnover * (exOf(c) === 'binance' ? usdtKrw() : 1)), // 달러 거래대금은 원화로 바꿔 비교
     cap: capKrw, trk: trkRate, hold: holdRate }[wlSort.slice(0, -1)];
  // 값이 없는 종목(시세·시총을 아직 못 받음, 추적 안 함)은 항상 맨 뒤
  const v = new Map(list.map(c => [c, val(c)]));
  return [...list].sort((x, y) => { const a = v.get(x), b = v.get(y); return a == null || b == null ? (a == null) - (b == null) : (a - b) * dir; });
}
function renderSortHead() {
  const h = $('wlhead');
  $('sortBtn').innerHTML = `<svg width="13" height="13" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4v16M7 20l-4-4M7 20l4-4M17 20V4M17 4l-4 4M17 4l4 4" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg><span>${sortName(wlSort)}</span>`;
  h.classList.toggle('sorted', !!wlSort);
}
function setSort(s) {
  wlSort = s; store.set('wlSort', s);
  renderWatch();
}
$('wlhead').addEventListener('click', () => {
  $('sortList').innerHTML = Object.keys(SORTS).map(k => `<button data-sort="${k}" role="radio" aria-checked="${k === wlSort}">${sortName(k)}<span aria-hidden="true">${k === wlSort ? '✓' : ''}</span></button>`).join('');
  $('sortDlg').showModal();
});
$('sortDlg').addEventListener('click', e => {
  const b = e.target.closest('[data-sort]');
  if (b) setSort(b.dataset.sort);
  if (b || e.target === $('sortDlg') || e.target.closest('[data-sortclose]')) $('sortDlg').close();
});
// 정렬 중이면 시세가 바뀌는 대로 5초마다 순서 다시 맞춤
let lastOrder = '';
setInterval(() => {
  if (!wlSort || wlSort === 'name' || $('vWatch').hidden || state.editing || (typeof G !== 'undefined' && G.li)) return;
  const o = sortedFavs().join();
  if (o !== lastOrder) renderWatch();
}, 5000);
function renderWatch() {
  if (typeof G !== 'undefined' && (G.mode === 'swipe' || G.mode === 'drag')) { G.redraw = true; return; } // 밀거나 끄는 중에는 손을 뗀 뒤에 다시 그림
  const list = sortedFavs(), n = list.length;
  lastOrder = list.join();
  renderSortHead();
  $('empty').hidden = n > 0;
  $('emptyName').textContent = folder().name;
  $('empty').classList.toggle('paper', !!folder().paper);
  $('empty').classList.toggle('pklist', !!(folder().pick || folder().look));
  $('pickEmpty').textContent = folder().look ? '아직 등록된 코인이 없어요.' : (state.fi === DVG_FI ? DVF && DVF.note : state.fi === TRD_FI ? TRD && TRD.note : state.fi === LOW_FI ? LOW && LOW.note : PK && PK.note) || (folder().pick ? pkNone() : '');
  $('pickNote').hidden = state.fi !== PICK_FI || n === 0;
  $('lowNote').hidden = state.fi !== LOW_FI || n === 0;
  $('trdNote').hidden = state.fi !== TRD_FI || n === 0;
  $('dvgNote').hidden = state.fi !== DVG_FI || n === 0;
  pkFilters();
  shrNote();
  $('favAll').hidden = !(folder().pick || folder().look) || n === 0;
  $('favAll').textContent = `☆ ${n}개 모두 내 폴더에 담기`;
  $('wl').classList.toggle('paper', !!folder().paper);
  $('wl').classList.toggle('pklist', !!(folder().pick || folder().look || ((state.fi === SUB_FI || state.fi < AUTO_FI) && !state.editing)));
  $('wl').classList.toggle('own', state.fi < AUTO_FI);
  $('edit').textContent = state.editing ? '완료' : '편집';
  $('edit').hidden = n === 0 || !!folder().paper;
  $('wl').classList.toggle('editing', state.editing);
  $('wl').classList.toggle('nospark', !rowOpt('spark'));
  $('wlhead').classList.toggle('nospark', !rowOpt('spark'));
  $('wlhead').classList.toggle('noex', !rowOpt('turnover') && !rowOpt('kimp'));
  $('gestureTip').hidden = n === 0 || !!folder().paper || state.editing || store.get('tipSeen', '') === '1';
  $('wl').innerHTML = list.map((code, i) => {
    const right = state.editing
      ? `<div class="ctl">
           <button data-act="move" data-code="${esc(code)}" class="mv" aria-label="${esc(labelOf(code))} 다른 폴더로">폴더</button>
           <button data-act="up" data-code="${esc(code)}" aria-label="${esc(labelOf(code))} 위로" ${i === 0 ? 'disabled' : ''}>▲</button>
           <button data-act="down" data-code="${esc(code)}" aria-label="${esc(labelOf(code))} 아래로" ${i === n - 1 ? 'disabled' : ''}>▼</button>
           <button data-act="del" data-code="${esc(code)}" class="del" aria-label="${esc(labelOf(code))} 삭제">✕</button>
         </div>`
      : '';
    return `<li data-code="${esc(code)}">
      <button class="swdel" data-act="del" data-code="${esc(code)}" tabindex="-1" aria-hidden="true">삭제</button>
      <div class="slide">
        <button class="row" data-act="open" data-code="${esc(code)}">
          ${avatar(code)}
          ${nameCell(code)}
          ${state.editing ? '' : sparkCell(code) + priceCell(code)}
        </button>${folder().pick || folder().look ? favBtn(code) : ''}${right}${dgaBox(code)}
      </div>
    </li>`;
  }).join('');
  // 삭제 버튼을 열어 둔 채 목록이 새로 그려져도 열린 상태를 유지
  if (openLi && !openLi.isConnected) {
    const li = state.editing ? null : $('wl').querySelector(`li[data-code="${CSS.escape(openLi.dataset.code)}"]`);
    openLi = li;
    if (li) { setX(li, -SWIPE_W, false); li.classList.add('open'); }
  }
  if (G.li && !G.li.isConnected) G.li = [...$('wl').children].find(x => x.dataset.code === G.li.dataset.code) || null; // 막 누른 줄도 새 줄로 이어 줌
  renderFolders();
  pcMark();
}

// 시세가 들어온 줄만 바꿔 깜빡임을 줄임
function updateRow(code, prev) {
  const li = $('wl').querySelector(`li[data-code="${CSS.escape(code)}"]`);
  if (!li || state.editing || li.classList.contains('dragging')) return;
  const old = li.querySelector('.px');
  if (!old) return;
  old.outerHTML = priceCell(code);
  const sp = li.querySelector('.spark');
  if (sp) sp.outerHTML = sparkCell(code);
  const bd = li.querySelector('.bdg');
  if (bd) bd.innerHTML = badgeHtml(code);
  dgaShow(code);
  const t = state.tickers[code];
  if (prev && prev.price !== t.price) {
    const b = li.querySelector('.px b');
    const f = t.price > prev.price ? 'flashup' : 'flashdown';
    b.classList.add(f);
    setTimeout(() => b.classList.remove(f), 400);
  }
}

async function removeFav(code) {
  const ok = await ask({ title: '관심종목에서 뺄까요?', text: `${labelOf(code)}을(를) '${folder().name}' 폴더에서 뺍니다.${folder() === SHR ? ' 모두의 화면에서 빠져요.' : ''}`, ok: '삭제', danger: true });
  if (!ok) { closeSwipe(); return; }
  openLi = null;
  const i = favs().indexOf(code);
  if (i >= 0) favs().splice(i, 1);
  saveFolders();
  renderWatch();
  renderStar();
  resubscribe();
}

$('wl').addEventListener('click', e => {
  const b = e.target.closest('button[data-act]');
  if (!b) return;
  if (G.suppress) { G.suppress = false; return; } // 밀거나 끌고 난 뒤 생기는 클릭은 무시
  const code = b.dataset.code;
  const list = favs();
  const i = list.indexOf(code);
  if (b.dataset.act === 'dga') { dgaToggle(b.dataset.code); return; }
  switch (b.dataset.act) {
    case 'open':
      if (state.editing) return;
      if (openLi) { closeSwipe(); return; }
      location.hash = 'chart';
      select(code);
      return;
    case 'del':
      removeFav(code);
      return;
    case 'move':
      favOpen([code]);
      return;
    case 'up':
      if (i > 0) [list[i - 1], list[i]] = [list[i], list[i - 1]];
      break;
    case 'down':
      if (i < list.length - 1) [list[i + 1], list[i]] = [list[i], list[i + 1]];
      break;
  }
  saveFolders();
  renderWatch();
  const again = $('wl').querySelector(`button[data-act="${b.dataset.act}"][data-code="${CSS.escape(code)}"]`);
  if (again && !again.disabled) again.focus();
});
$('edit').addEventListener('click', () => { state.editing = !state.editing; closeSwipe(); renderWatch(); });
$('tipClose').addEventListener('click', () => { store.set('tipSeen', '1'); $('gestureTip').hidden = true; });

// ---------- 제스처: 왼쪽으로 밀어 삭제, 길게 눌러 끌어서 순서 바꾸기 ----------
const SWIPE_W = 88;      // 삭제 버튼 너비
const HOLD_MS = 420;     // 길게 누르기 판정 시간
const SLOP = 8;          // 이만큼 움직이면 누르기가 아니라 스크롤·밀기로 봄
const G = { li: null, mode: null, sx: 0, sy: 0, base: 0, timer: null, suppress: false };
let openLi = null;

const slideOf = li => li.querySelector('.slide');
function setX(li, x, anim) {
  const s = slideOf(li);
  s.style.transition = anim ? 'transform .18s ease' : 'none';
  s.style.transform = x ? `translateX(${x}px)` : '';
}
function closeSwipe() {
  if (openLi && openLi.isConnected) setX(openLi, 0, true);
  if (openLi) openLi.classList.remove('open');
  openLi = null;
}

function gStart(li, x, y, mouse) {
  if (folder().look) { Object.assign(G, { li, mouse: !!mouse, mode: 'look', sx: x, sy: y, suppress: false }); return; } // 로그인 전 SUBRO: 밀면 이유를 알려 줌
  if (folder().paper) return; // 가상매매 폴더는 순서 바꾸기·삭제 없음
  if (openLi && openLi !== li) closeSwipe();
  G.li = li; G.mouse = !!mouse; G.mode = 'press'; G.sx = x; G.sy = y; G.suppress = false;
  G.base = li === openLi ? -SWIPE_W : 0;
  clearTimeout(G.timer);
  // 화면이 바쁠 때 밀린 움직임을 먼저 처리한 뒤 길게 누르기로 판정
  G.timer = setTimeout(() => { G.timer = setTimeout(beginDrag, 30); }, HOLD_MS - 30);
}
function gMove(x, y, ev) {
  if (!G.li) return;
  const dx = x - G.sx, dy = y - G.sy;
  if (G.mode === 'look') { if (dx < -50 && -dx > Math.abs(dy) * 1.2) { G.li = null; G.mode = null; G.suppress = true; shrLocked(); } return; }
  const slop = G.mouse ? SLOP : 12; // 손가락은 누르고 있어도 조금씩 흔들림
  if (G.mode === 'press' && (Math.abs(dx) > slop || Math.abs(dy) > slop)) {
    clearTimeout(G.timer);
    // 마우스는 휠로 스크롤하므로, 누른 채 위아래로 끌면 기다리지 않고 바로 옮기기
    if (G.mouse && Math.abs(dy) >= Math.abs(dx)) beginDrag();
    else G.mode = !state.editing && Math.abs(dx) > Math.abs(dy) * (G.mouse ? 1 : 1.1) ? 'swipe' : 'scroll';
  }
  // 비스듬히 끌기 시작해 옆으로 밀기로 잡혔어도, 위아래로 더 움직이면 옮기기로 바꿈
  if (G.mouse && G.mode === 'swipe' && Math.abs(dy) > 16 && Math.abs(dy) > Math.abs(dx)) { setX(G.li, 0, false); G.mode = 'press'; beginDrag(); }
  if (G.mode === 'swipe') {
    if (ev.cancelable) ev.preventDefault();
    setX(G.li, Math.max(-SWIPE_W - 24, Math.min(0, G.base + dx)), false);
  } else if (G.mode === 'drag') {
    if (ev.cancelable) ev.preventDefault();
    G.y = y;
    dragMove(y);
  }
}
function gEnd(cancelled) {
  clearTimeout(G.timer);
  const li = G.li, mode = G.mode;
  G.li = null; G.mode = null;
  if (!li) return;
  if (mode === 'swipe') {
    G.suppress = true;
    const m = slideOf(li).style.transform.match(/-?[\d.]+/);
    const x = m ? +m[0] : 0;
    if (!cancelled && x < -SWIPE_W / 2) { setX(li, -SWIPE_W, true); li.classList.add('open'); openLi = li; }
    else { setX(li, 0, true); li.classList.remove('open'); if (openLi === li) openLi = null; }
  } else if (mode === 'drag') {
    G.suppress = true;
    dragEnd(li.dataset.code);
  }
  if (G.redraw) { G.redraw = false; renderWatch(); }
}

// 끌기: 손가락이 이웃 줄의 가운데를 넘으면 실제로 순서를 바꾸고, 끄는 줄은 손가락을 따라감
function beginDrag() {
  if (!G.li || G.mode !== 'press') return;
  if (wlSort) { G.mode = 'scroll'; showToast('순서를 직접 바꾸려면 위쪽 정렬에서 ‘내가 정한 순서’를 골라 주세요', 2500); return; }
  closeSwipe();
  G.mode = 'drag';
  navigator.vibrate?.(20);
  const sc = $('mcMore').hidden ? $('wl') : $('vWatch'), top0 = G.li.getBoundingClientRect().top, h0 = G.li.offsetHeight;
  // 끄는 동안은 표시와 조언을 접어 줄을 짧게 함. 잡은 줄이 손가락 밑에 그대로 있도록 스크롤과 위치를 맞춤
  G.li.classList.add('dragging');
  $('wl').classList.add('sorting');
  const want = top0 + Math.max(0, G.sy - top0 - G.li.offsetHeight / 2) * (h0 > G.li.offsetHeight ? 1 : 0);
  sc.scrollTop += G.li.getBoundingClientRect().top - want;
  // 목록의 맨 위나 맨 끝이라 스크롤로 못 맞춘 만큼은 빈 자리로 채움. 안 그러면 잡자마자 다른 칸 위에 놓여 한 칸 더 움직임
  const rest = want - G.li.getBoundingClientRect().top;
  if (rest > 1) $('wl').style.paddingTop = rest + 'px'; else if (rest < -1) { $('wl').style.paddingBottom = -rest + 'px'; sc.scrollTop -= rest; }
  G.dy0 = G.sy - (want - G.li.getBoundingClientRect().top); G.y = null; G.et = 0;
  G.li.style.transform = `translateY(${G.sy - G.dy0}px)`;
  // 끝에 대고 가만히 있어도 계속 스크롤되게
  clearInterval(G.edge);
  G.edge = setInterval(() => { if (G.mode !== 'drag') clearInterval(G.edge); else if (G.y != null) { dragEdge(sc, G.y); dragMove(G.y); } }, 30);
  G.smax = sc.scrollHeight - sc.clientHeight;   // 끄는 줄이 길이를 늘리기 전의 끝
}
// 목록 위·아래 끝 근처에서는 자동으로 스크롤(큰 흐름을 펼쳤을 때는 목록이 아니라 화면 전체가 스크롤됨)
// 손가락 움직임마다가 아니라 30ms마다 한 번만. 끝에 0.25초 머문 뒤 천천히 시작하고, 끝에 가까울수록 빨라짐(초당 60~330px)
function dragEdge(sc, y) {
  const r = sc.getBoundingClientRect(), up = r.top + 36 - y, dn = y - (r.bottom - 36), d = Math.max(up, dn), was = sc.scrollTop;
  if (d <= 0) { G.et = 0; return; }
  if (!G.et) G.et = Date.now();
  if (Date.now() - G.et < 250) return;
  const s = 2 + Math.min(1, d / 50) * 8;
  sc.scrollTop = up > 0 ? was - s : Math.max(was, Math.min(was + s, G.smax));
  G.dy0 -= sc.scrollTop - was;   // 스크롤된 만큼 보정해 손가락 밑에 그대로 있게
}
function dragMove(y) {
  const li = G.li, list = $('wl');
  li.style.transform = `translateY(${y - G.dy0}px)`;
  // 빨리 끌면 한 번에 여러 줄을 지나가므로 맞는 자리까지 반복
  for (let k = list.children.length; k > 0; k--) {
    const mid = li.getBoundingClientRect().top + li.offsetHeight / 2;
    const prev = li.previousElementSibling, next = li.nextElementSibling;
    if (next && mid > next.getBoundingClientRect().top + next.offsetHeight / 2) {
      G.dy0 += next.offsetHeight;
      list.insertBefore(next, li);
    } else if (prev && mid < prev.getBoundingClientRect().top + prev.offsetHeight / 2) {
      G.dy0 -= prev.offsetHeight;
      list.insertBefore(li, prev);
    } else break;
    li.style.transform = `translateY(${y - G.dy0}px)`;
  }
}
function dragEnd(code) {
  const order = [...$('wl').children].map(li => li.dataset.code);
  const list = favs();
  list.splice(0, list.length, ...order);
  saveFolders();
  $('wl').classList.remove('sorting');
  $('wl').style.paddingTop = $('wl').style.paddingBottom = '';
  renderWatch();
  if (code) $('wl').querySelector(`li[data-code="${code}"]`)?.scrollIntoView({ block: 'nearest' }); // 줄이 다시 길어져도 놓은 종목이 보이게
}

// 터치: 길게 누른 뒤의 움직임은 preventDefault로 화면 스크롤을 막음
{
  const wl = $('wl');
  wl.addEventListener('touchstart', e => {
    const li = e.target.closest('li[data-code]');
    if (!li || e.touches.length > 1 || e.target.closest('.ctl, .swdel')) return;
    const t = e.touches[0];
    gStart(li, t.clientX, t.clientY);
    // 손가락 밑의 가격 칸은 시세가 올 때마다 새것으로 바뀜. 목록에서 떨어져 나간 요소의 터치는 목록까지 오지 않으므로 누른 요소에 직접 붙임
    const el = e.target;
    const mv = ev => gMove(ev.touches[0].clientX, ev.touches[0].clientY, ev);
    const end = ev => {
      if (ev.touches.length) return;
      el.removeEventListener('touchmove', mv); el.removeEventListener('touchend', end); el.removeEventListener('touchcancel', end);
      gEnd(ev.type === 'touchcancel');
    };
    el.addEventListener('touchmove', mv, { passive: false }); el.addEventListener('touchend', end); el.addEventListener('touchcancel', end);
  }, { passive: true });
  // 크롬이 밀기를 취소할 수 있으려면 목록에도 움직임 처리기가 있어야 함
  wl.addEventListener('touchmove', () => {}, { passive: false });
  // 마우스
  wl.addEventListener('pointerdown', e => {
    if (e.pointerType !== 'mouse' || e.button !== 0) return;
    const li = e.target.closest('li[data-code]');
    if (!li || e.target.closest('.ctl, .swdel')) return;
    gStart(li, e.clientX, e.clientY, true);
    const mv = ev => gMove(ev.clientX, ev.clientY, ev);
    const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); gEnd(false); };
    window.addEventListener('pointermove', mv);
    window.addEventListener('pointerup', up);
  });
  wl.addEventListener('contextmenu', e => { if (e.target.closest('li[data-code]')) e.preventDefault(); });
}
// 새로 누르기 시작하면 '밀고 난 뒤의 클릭 무시'를 풂. 터치로 밀면 클릭이 안 생겨서 표시가 남아, 삭제 버튼 첫 누르기를 먹어 버렸음
document.addEventListener('pointerdown', () => { G.suppress = false; }, true);
document.addEventListener('pointerdown', e => { if (openLi && !openLi.contains(e.target)) closeSwipe(); });
document.addEventListener('keydown', () => { G.suppress = false; });

function toggleFav(code) {
  const list = starFolder().items;
  const i = list.indexOf(code);
  if (i >= 0) list.splice(i, 1); else list.push(code);
  if (folder().paper) showToast(`'${starFolder().name}' 폴더${i >= 0 ? '에서 뺐어요' : '에 담았어요'}`, 2000);
  saveFolders();
  renderWatch();
  renderStar();
  resubscribe();
  if (i < 0) loadTickers([code]);
}
function renderStar() {
  const on = starFolder().items.includes(state.market);
  $('star').setAttribute('aria-pressed', String(on));
  $('star').setAttribute('aria-label', on ? `'${starFolder().name}' 폴더에서 빼기` : `'${starFolder().name}' 폴더에 추가`);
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
      if (i === n) { g /= n; l /= n; out[i] = l === 0 ? (g === 0 ? 50 : 100) : 100 - 100 / (1 + g / l); }
    } else {
      g = (g * (n - 1) + up) / n;
      l = (l * (n - 1) + dn) / n;
      out[i] = l === 0 ? (g === 0 ? 50 : 100) : 100 - 100 / (1 + g / l);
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

// 아래 지표들은 봉 배열(cs: { open, high, low, close, volume })을 받음
const hiLo = (cs, i, n) => {
  let hi = -Infinity, lo = Infinity;
  for (let k = i - n + 1; k <= i; k++) { hi = Math.max(hi, cs[k].high); lo = Math.min(lo, cs[k].low); }
  return [hi, lo];
};
// 일목균형표(9, 26, 52). 선행스팬은 25봉 앞으로, 후행스팬은 25봉 뒤로(트레이딩뷰와 같은 방식). 미래 구름은 그리지 않음
function ichimoku(cs, cn = 9, bn = 26, sn = 52, disp = 26) {
  const N = cs.length, off = disp - 1;
  const mid = n => cs.map((_, i) => { if (i < n - 1) return null; const [h, l] = hiLo(cs, i, n); return (h + l) / 2; });
  const conv = mid(cn), base = mid(bn), b52 = mid(sn);
  const rawA = conv.map((v, i) => (v == null || base[i] == null ? null : (v + base[i]) / 2));
  const spanA = new Array(N).fill(null), spanB = new Array(N).fill(null), lag = new Array(N).fill(null);
  for (let i = 0; i < N; i++) {
    if (i - off >= 0) { spanA[i] = rawA[i - off]; spanB[i] = b52[i - off]; }
    if (i + off < N) lag[i] = cs[i + off].close;
  }
  return { conv, base, spanA, spanB, lag };
}
// 파라볼릭 SAR(0.02, 0.02, 0.2)
function psar(cs, step = 0.02, max = 0.2) {
  const out = new Array(cs.length).fill(null);
  if (cs.length < 2) return out;
  let up = cs[1].close >= cs[0].close, af = step;
  let ep = up ? Math.max(cs[0].high, cs[1].high) : Math.min(cs[0].low, cs[1].low);
  let sar = up ? Math.min(cs[0].low, cs[1].low) : Math.max(cs[0].high, cs[1].high);
  out[1] = sar;
  for (let i = 2; i < cs.length; i++) {
    let next = sar + af * (ep - sar);
    if (up) {
      next = Math.min(next, cs[i - 1].low, cs[i - 2].low);
      if (cs[i].low < next) { up = false; next = ep; ep = cs[i].low; af = step; }
      else if (cs[i].high > ep) { ep = cs[i].high; af = Math.min(af + step, max); }
    } else {
      next = Math.max(next, cs[i - 1].high, cs[i - 2].high);
      if (cs[i].high > next) { up = true; next = ep; ep = cs[i].high; af = step; }
      else if (cs[i].low < ep) { ep = cs[i].low; af = Math.min(af + step, max); }
    }
    sar = next;
    out[i] = sar;
  }
  return out;
}
// VWAP: 하루(한국 시간 오전 9시, 업비트·바이낸스 일봉 기준)마다 새로 계산. 일봉에서는 의미가 없어 그리지 않음
function vwap(cs) {
  const out = new Array(cs.length).fill(null);
  if (state.tf.sec >= 86400) return out;
  let day = null, pv = 0, vv = 0;
  cs.forEach((c, i) => {
    const d = Math.floor((c.time - shift()) / 86400);
    if (d !== day) { day = d; pv = 0; vv = 0; }
    pv += (c.high + c.low + c.close) / 3 * c.volume; vv += c.volume;
    out[i] = vv ? pv / vv : c.close;
  });
  return out;
}
// 스토캐스틱 슬로우(14, 3, 3)
function stoch(cs, n = 14, kn = 3, dn = 3) {
  const fast = cs.map((c, i) => { if (i < n - 1) return null; const [h, l] = hiLo(cs, i, n); return h === l ? 50 : (c.close - l) / (h - l) * 100; });
  const K = sma(fast, kn);
  return { K, D: sma(K, dn) };
}
function cci(cs, n = 20) {
  const tp = cs.map(c => (c.high + c.low + c.close) / 3), ma = sma(tp, n);
  return tp.map((v, i) => {
    if (ma[i] == null) return null;
    let md = 0;
    for (let k = i - n + 1; k <= i; k++) md += Math.abs(tp[k] - ma[i]);
    md /= n;
    return md === 0 ? 0 : (v - ma[i]) / (0.015 * md);
  });
}
function willR(cs, n = 14) {
  return cs.map((c, i) => { if (i < n - 1) return null; const [h, l] = hiLo(cs, i, n); return h === l ? -50 : (h - c.close) / (h - l) * -100; });
}
const trOf = (cs, i) => (i === 0 ? cs[0].high - cs[0].low : Math.max(cs[i].high - cs[i].low, Math.abs(cs[i].high - cs[i - 1].close), Math.abs(cs[i].low - cs[i - 1].close)));
// 와일더 방식으로 평균을 냄(첫 값은 단순 평균), 1번 봉부터 사용
function wilder(vals, n) {
  const out = new Array(vals.length).fill(null);
  let s = 0;
  for (let i = 1; i < vals.length; i++) {
    if (i <= n) { s += vals[i]; if (i === n) out[i] = s / n; }
    else out[i] = (out[i - 1] * (n - 1) + vals[i]) / n;
  }
  return out;
}
// 슈퍼트렌드(트레이딩뷰 기본 지표와 같은 계산): 고저 중간값 ± ATR×배수. 종가가 반대쪽 선을 넘으면 방향이 바뀜
function supertrend(cs, n = 10, f = 3) {
  const N = cs.length, a = atr(cs, n), up = new Array(N).fill(null), dn = new Array(N).fill(null), marks = [];
  let hi = null, lo = null, dir = -1, was = 0;
  for (let i = 0; i < N; i++) {
    if (a[i] == null) continue;
    const m = (cs[i].high + cs[i].low) / 2, pc = i ? cs[i - 1].close : cs[i].close;
    let u = m + f * a[i], l = m - f * a[i];
    if (hi != null && !(u < hi || pc > hi)) u = hi;
    if (lo != null && !(l > lo || pc < lo)) l = lo;
    dir = dir < 0 ? (cs[i].close > u ? 1 : -1) : (cs[i].close < l ? -1 : 1);
    if (was && was !== dir) marks.push({ i, t: dir > 0 ? 'L' : 'S' });
    was = dir; hi = u; lo = l;
    if (dir > 0) up[i] = l; else dn[i] = u;
  }
  return { up, dn, marks };
}
const ST_UP = '#2ecc71', ST_DN = '#ff4fd8';
const stMarks = (data, cs) => (data.st ? data.st.marks.map(({ i, t }) => (t === 'L' ? { time: cs[i].time, position: 'belowBar', color: ST_UP, shape: 'arrowUp', size: 0.8 } : { time: cs[i].time, position: 'aboveBar', color: ST_DN, shape: 'arrowDown', size: 0.8 })) : []);
// 스퀴즈 모멘텀: 볼린저밴드가 켈트너채널 안으로 들어가면 '눌림'(변동이 줄어든 상태), 막대는 가격이 최근 중심에서 벗어난 힘(선형회귀)
function squeeze(cs, n = 20, bk = 2, kk = 1.5) {
  const N = cs.length, a = cs.map(c => c.close), bb = bollinger(a, n, bk), tr = sma(cs.map((_, i) => trOf(cs, i)), n);
  const src = new Array(N).fill(null), mom = new Array(N).fill(null), zero = new Array(N).fill(null), sq = new Array(N).fill(false);
  const xm = (n - 1) / 2, sxx = n * (n * n - 1) / 12;
  for (let i = n - 1; i < N; i++) {
    let hi = -Infinity, lo = Infinity;
    for (let k = i - n + 1; k <= i; k++) { if (cs[k].high > hi) hi = cs[k].high; if (cs[k].low < lo) lo = cs[k].low; }
    src[i] = a[i] - ((hi + lo) / 2 + bb.mid[i]) / 2;
    sq[i] = bb.up[i] < bb.mid[i] + kk * tr[i] && bb.lo[i] > bb.mid[i] - kk * tr[i];
    if (i < 2 * n - 2) continue;
    let sy = 0, sxy = 0;
    for (let k = 0; k < n; k++) { const y = src[i - n + 1 + k]; sy += y; sxy += (k - xm) * y; }
    mom[i] = sy / n + (sxy / sxx) * xm;
    zero[i] = 0;
  }
  return { mom, zero, sq };
}
// 막대: 힘이 커지는 중이면 진하게, 줄어드는 중이면 흐리게 / 가운데 띠: 눌림이면 주황, 아니면 회색
const sqzHue = (d, key, i) => {
  if (key === 'zero') return d.sq[i] ? '#ffb020' : '#5b6474';
  const v = d.mom[i], p = i && d.mom[i - 1] != null ? d.mom[i - 1] : v, grow = Math.abs(v) >= Math.abs(p);
  return v >= 0 ? (grow ? 'rgba(240,69,79,.9)' : 'rgba(240,69,79,.4)') : (grow ? 'rgba(61,127,255,.9)' : 'rgba(61,127,255,.4)');
};
// 눌림이 몇 봉째인지(이름 옆 표시)
function sqzState(d) {
  let i = d.sq.length - 1, n = 0;
  if (i < 0) return '';
  if (!d.sq[i]) return i && d.sq[i - 1] ? '방금 풀림' : '';
  while (i >= 0 && d.sq[i]) { n++; i--; }
  return `눌림 ${n}봉째`;
}
function atr(cs, n = 14) { return wilder(cs.map((_, i) => trOf(cs, i)), n); }
// DMI(+DI, -DI)와 ADX(14)
function dmi(cs, n = 14) {
  const N = cs.length, pdm = new Array(N).fill(0), mdm = new Array(N).fill(0), tr = cs.map((_, i) => trOf(cs, i));
  for (let i = 1; i < N; i++) {
    const u = cs[i].high - cs[i - 1].high, d = cs[i - 1].low - cs[i].low;
    pdm[i] = u > d && u > 0 ? u : 0;
    mdm[i] = d > u && d > 0 ? d : 0;
  }
  const sp = wilder(pdm, n), sm = wilder(mdm, n), st = wilder(tr, n);
  const pdi = sp.map((v, i) => (v == null || !st[i] ? null : 100 * v / st[i]));
  const mdi = sm.map((v, i) => (v == null || !st[i] ? null : 100 * v / st[i]));
  const dx = pdi.map((v, i) => (v == null ? null : (v + mdi[i] === 0 ? 0 : 100 * Math.abs(v - mdi[i]) / (v + mdi[i]))));
  const adx = new Array(N).fill(null);
  let s = 0, k = 0;
  for (let i = 0; i < N; i++) {
    if (dx[i] == null) continue;
    if (k < n) { s += dx[i]; k++; if (k === n) adx[i] = s / n; }
    else adx[i] = (adx[i - 1] * (n - 1) + dx[i]) / n;
  }
  return { pdi, mdi, adx };
}
function obv(cs) {
  let v = 0;
  return cs.map((c, i) => { if (i > 0) v += c.close > cs[i - 1].close ? c.volume : c.close < cs[i - 1].close ? -c.volume : 0; return v; });
}
function mfi(cs, n = 14) {
  const tp = cs.map(c => (c.high + c.low + c.close) / 3);
  return cs.map((c, i) => {
    if (i < n) return null;
    let pos = 0, neg = 0;
    for (let k = i - n + 1; k <= i; k++) {
      const f = tp[k] * cs[k].volume;
      if (tp[k] > tp[k - 1]) pos += f; else if (tp[k] < tp[k - 1]) neg += f;
    }
    return neg === 0 ? (pos === 0 ? 50 : 100) : 100 - 100 / (1 + pos / neg);
  });
}
// ---------- My Cloud SR (사용자 Pine Script v5를 옮김) ----------
// 1분봉 기준 길이(60·200·1200)를 지금 봉 간격에 맞게 바꿔 계산. 봉이 닫힌 뒤에만 신호를 냄(진행 중인 마지막 봉 제외)
const CSR = { len1: 60, len2: 200, bigLen: 1200, piv: 10, slope: 5, stopAtr: 0.5, rr: 1.5, fee: 0.11, minRisk: 0.4 };
const csrLens = () => {
  const tfMin = Math.max(1, state.tf.sec / 60);
  const f = Math.max(2, Math.round(CSR.len1 / tfMin));
  return { f, s: Math.max(f + 1, Math.round(CSR.len2 / tfMin)), big: Math.max(10, Math.round(CSR.bigLen / tfMin)) };
};
// 첫 값에서 시작하는 EMA(불러온 봉이 적어도 바로 그릴 수 있게)
function emaFirst(a, n) {
  const m = 2 / (n + 1), out = [];
  let p = null;
  for (const v of a) { p = p == null ? v : v * m + p * (1 - m); out.push(p); }
  return out;
}
// 고점·저점: 가운데 봉이 좌우 piv개보다 높/낮으면, piv봉 뒤(i)에 확정
function pivots(cs, piv) {
  const n = cs.length, ph = new Array(n).fill(null), pl = new Array(n).fill(null);
  for (let i = 2 * piv; i < n; i++) {
    const c = i - piv;
    let hi = true, lo = true;
    for (let k = c - piv; k <= c + piv && (hi || lo); k++) {
      if (k === c) continue;
      if (k < c ? cs[k].high >= cs[c].high : cs[k].high > cs[c].high) hi = false;
      if (k < c ? cs[k].low <= cs[c].low : cs[k].low < cs[c].low) lo = false;
    }
    if (hi) ph[i] = cs[c].high;
    if (lo) pl[i] = cs[c].low;
  }
  return { ph, pl };
}
function cloudSR(cs) {
  const n = cs.length, { f, s, big } = csrLens();
  const close = cs.map(c => c.close);
  const eFast = emaFirst(close, f), eSlow = emaFirst(close, s), eBig = emaFirst(close, big), atrA = atr(cs, 14);
  const { ph, pl } = pivots(cs, CSR.piv);
  const res = new Array(n).fill(null), sup = new Array(n).fill(null), stp = new Array(n).fill(null), tgt = new Array(n).fill(null);
  const marks = [], st = { L: { n: 0, w: 0, r: 0 }, S: { n: 0, w: 0, r: 0 } };
  let r = null, sp = null, pos = 0, entry = 0, stop = 0, target = 0;
  const warm = Math.min(2 * s, Math.floor(n / 3));
  for (let i = 0; i < n; i++) {
    const c = cs[i], done = i < n - 1;
    const brokeUp = done && r != null && c.close > r, brokeDn = done && sp != null && c.close < sp;
    if (ph[i] != null) r = ph[i];
    if (pl[i] != null) sp = pl[i];
    if (brokeUp && ph[i] == null) r = null;
    if (brokeDn && pl[i] == null) sp = null;
    res[i] = r; sup[i] = sp;
    if (brokeUp) marks.push({ i, t: 'bu' });
    if (brokeDn) marks.push({ i, t: 'bd' });
    // 거래 계산: 한 번에 하나, 한 봉에서 손절·목표 둘 다 닿으면 손절
    const wasFlat = pos === 0;
    if (done && pos !== 0) {
      const risk = Math.abs(entry - stop), feeR = entry * CSR.fee / 100 / risk;
      const hitStop = pos === 1 ? c.low <= stop : c.high >= stop;
      const hitTgt = pos === 1 ? c.high >= target : c.low <= target;
      if (hitStop || hitTgt) {
        const won = hitTgt && !hitStop, o = pos === 1 ? st.L : st.S;
        o.n++; o.w += won ? 1 : 0; o.r += (won ? CSR.rr : -1) - feeR;
        pos = 0;
      }
    }
    if (done && wasFlat && i >= Math.max(warm, CSR.slope + 1) && atrA[i] != null) {
      const cTop = Math.max(eFast[i], eSlow[i]), cBot = Math.min(eFast[i], eSlow[i]);
      const pTop = Math.max(eFast[i - 1], eSlow[i - 1]), pBot = Math.min(eFast[i - 1], eSlow[i - 1]);
      const upTrend = eFast[i] > eSlow[i] && eSlow[i] > eSlow[i - CSR.slope];
      const dnTrend = eFast[i] < eSlow[i] && eSlow[i] < eSlow[i - CSR.slope];
      const bigUp = c.close > eBig[i] && eBig[i] > eBig[i - CSR.slope];
      const bigDn = c.close < eBig[i] && eBig[i] < eBig[i - CSR.slope];
      const longSig = upTrend && c.low <= cTop && c.close > cTop && c.close > c.open && cs[i - 1].close >= pBot && bigUp;
      const shortSig = dnTrend && c.high >= cBot && c.close < cBot && c.close < c.open && cs[i - 1].close <= pTop && bigDn;
      if (longSig) {
        pos = 1; entry = c.close;
        stop = Math.min(Math.min(c.low, cBot) - atrA[i] * CSR.stopAtr, c.close * (1 - CSR.minRisk / 100));
        target = entry + (entry - stop) * CSR.rr;
        marks.push({ i, t: 'L' });
      } else if (shortSig) {
        pos = -1; entry = c.close;
        stop = Math.max(Math.max(c.high, cTop) + atrA[i] * CSR.stopAtr, c.close * (1 + CSR.minRisk / 100));
        target = entry - (stop - entry) * CSR.rr;
        marks.push({ i, t: 'S' });
      }
    }
    if (pos !== 0) { stp[i] = stop; tgt[i] = target; }
  }
  return { eFast, eSlow, eBig, res, sup, stp, tgt, marks, stats: st };
}

const compact = v => {
  const x = Math.abs(v), s = v < 0 ? '-' : '';
  if (x >= 1e9) return s + (x / 1e9).toFixed(2) + 'B';
  if (x >= 1e6) return s + (x / 1e6).toFixed(2) + 'M';
  if (x >= 1e3) return s + (x / 1e3).toFixed(1) + 'K';
  return s + x.toFixed(x < 10 ? 2 : 0);
};

// ---------- 지표 목록 ----------
// pane: 'main'은 캔들 위에 겹쳐 그림, 'sub'는 아래에 창을 따로 만듦
const IND = [
  { id: 'ma',   name: '이동평균선', desc: 'MA 7 · 25 · 99', pane: 'main', on: true },
  { id: 'ema',  name: '지수이동평균선', desc: 'EMA 20 · 60', pane: 'main', on: false },
  { id: 'bb',   name: '볼린저밴드', desc: '20, 2σ', pane: 'main', on: false },
  { id: 'ichi', name: '일목균형표', desc: '9, 26, 52 · 전환·기준·선행·후행', pane: 'main', on: false },
  { id: 'psar', name: '파라볼릭 SAR', desc: '0.02, 0.2 · 점', pane: 'main', on: false },
  { id: 'st',   name: '슈퍼트렌드', desc: '10, 3', pane: 'main', on: true },
  { id: 'vwap', name: 'VWAP', desc: '거래량 가중 평균가 · 매일 오전 9시 초기화 · 일봉 이상에서는 안 그려요', pane: 'main', on: false },
  { id: 'csr',  name: 'My Cloud SR', desc: '1분 구름 60·200 · 큰 추세 1200 · 구름 되돌림 신호와 손익(R) 계산', pane: 'main', on: false },
  { id: 'vp',   name: '매물대(볼륨 프로파일)', desc: '', pane: 'main', on: true },
  { id: 'lv',   name: '주요 지지·저항', desc: '', pane: 'main', on: true },
  { id: 'tl',   name: '추세선(상승·하락)', desc: '최근 90봉의 저점을 이은 상승선과 고점을 이은 하락선. 뚜렷할 때만 보여요', pane: 'main', on: true },
  { id: 'dvg',  name: 'RSI 다이버전스', desc: '', pane: 'main', on: true },
  { id: 'vol',  name: '거래량', desc: '캔들 아래 막대', pane: 'main', on: true },
  { id: 'rsi',  name: 'RSI', desc: '14 · 기준선 70/30', pane: 'sub', on: false },
  { id: 'srsi', name: '스토캐스틱 RSI ① 빠름', desc: '', pane: 'sub', on: true },
  { id: 'srsi2', name: '스토캐스틱 RSI ② 중간', desc: '', pane: 'sub', on: false },
  { id: 'srsi3', name: '스토캐스틱 RSI ③ 느림', desc: '', pane: 'sub', on: false },
  { id: 'stoch', name: '스토캐스틱 슬로우', desc: '14, 3, 3 · 기준선 80/20', pane: 'sub', on: false },
  { id: 'macd', name: 'MACD', desc: '12, 26, 9', pane: 'sub', on: true },
  { id: 'sqz',  name: '스퀴즈 모멘텀', desc: '', pane: 'sub', on: true },
  { id: 'dmi',  name: 'DMI / ADX', desc: '14 · +DI, -DI, ADX', pane: 'sub', on: false },
  { id: 'cci',  name: 'CCI', desc: '20 · 기준선 +100/-100', pane: 'sub', on: false },
  { id: 'willr', name: '윌리엄스 %R', desc: '14 · 기준선 -20/-80', pane: 'sub', on: false },
  { id: 'mfi',  name: 'MFI', desc: '14 · 거래량 반영 RSI · 기준선 80/20', pane: 'sub', on: false },
  { id: 'atr',  name: 'ATR', desc: '14 · 평균 변동폭', pane: 'sub', on: false },
  { id: 'obv',  name: 'OBV', desc: '거래량 누적', pane: 'sub', on: false },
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
// ---------- 지표 수치(사용자가 직접 바꿀 수 있음) ----------
// [키, 이름, 기본값, 최소, 최대, 간격]
const IP = {
  ma:    [['a', '1번 기간', 7, 1, 500, 1], ['b', '2번 기간', 25, 1, 500, 1], ['c', '3번 기간', 99, 1, 1000, 1]],
  ema:   [['a', '1번 기간', 20, 1, 500, 1], ['b', '2번 기간', 60, 1, 1000, 1]],
  bb:    [['n', '기간', 20, 2, 300, 1], ['k', '표준편차 배수', 2, 0.5, 5, 0.1]],
  ichi:  [['c', '전환선', 9, 1, 100, 1], ['b', '기준선', 26, 1, 200, 1], ['s', '선행스팬2', 52, 1, 300, 1], ['d', '이동(후행)', 26, 1, 200, 1]],
  lv:    [['n', '위아래 개수', 2, 1, 5, 1]],
  vp:    [['n', '가격 칸 수', 40, 10, 120, 1], ['v', '핵심 구간 %', 70, 30, 95, 1]],
  dvg:   [['w', '저점·고점 확정 봉 수', 5, 2, 15, 1], ['f', '두 점 최대 간격', 60, 10, 200, 1]],
  st:    [['n', 'ATR 기간', 10, 1, 200, 1], ['f', '배수', 3, 0.5, 20, 0.1]],
  psar:  [['st', '가속도', 0.02, 0.001, 0.2, 0.001], ['mx', '최대 가속도', 0.2, 0.01, 1, 0.01]],
  rsi:   [['n', '기간', 14, 2, 200, 1], ['hi', '위 기준선', 70, 50, 100, 1], ['lo', '아래 기준선', 30, 0, 50, 1]],
  srsi:  [['k', '%K', 3, 1, 50, 1], ['d', '%D', 3, 1, 50, 1], ['r', 'RSI 기간', 5, 2, 200, 1], ['s', '스토캐스틱 기간', 5, 2, 200, 1], ['hi', '위 기준선', 80, 50, 100, 1], ['lo', '아래 기준선', 20, 0, 50, 1]],
  srsi2: [['k', '%K', 6, 1, 50, 1], ['d', '%D', 6, 1, 50, 1], ['r', 'RSI 기간', 10, 2, 200, 1], ['s', '스토캐스틱 기간', 10, 2, 200, 1], ['hi', '위 기준선', 80, 50, 100, 1], ['lo', '아래 기준선', 20, 0, 50, 1]],
  srsi3: [['k', '%K', 12, 1, 50, 1], ['d', '%D', 12, 1, 50, 1], ['r', 'RSI 기간', 20, 2, 300, 1], ['s', '스토캐스틱 기간', 20, 2, 300, 1], ['hi', '위 기준선', 80, 50, 100, 1], ['lo', '아래 기준선', 20, 0, 50, 1]],
  stoch: [['n', '기간', 14, 2, 200, 1], ['k', '%K', 3, 1, 50, 1], ['d', '%D', 3, 1, 50, 1], ['hi', '위 기준선', 80, 50, 100, 1], ['lo', '아래 기준선', 20, 0, 50, 1]],
  sqz:   [['n', '기간', 20, 5, 200, 1], ['b', '볼린저 배수', 2, 0.5, 5, 0.1], ['k', '켈트너 배수', 1.5, 0.5, 5, 0.1]],
  macd:  [['f', '빠른선', 12, 1, 200, 1], ['s', '느린선', 26, 2, 400, 1], ['g', '시그널', 9, 1, 100, 1]],
  dmi:   [['n', '기간', 14, 2, 200, 1], ['lv', 'ADX 기준선', 25, 0, 100, 1]],
  cci:   [['n', '기간', 20, 2, 200, 1], ['hi', '위 기준선', 100, 0, 400, 10], ['lo', '아래 기준선', -100, -400, 0, 10]],
  willr: [['n', '기간', 14, 2, 200, 1], ['hi', '위 기준선', -20, -50, 0, 1], ['lo', '아래 기준선', -80, -100, -50, 1]],
  mfi:   [['n', '기간', 14, 2, 200, 1], ['hi', '위 기준선', 80, 50, 100, 1], ['lo', '아래 기준선', 20, 0, 50, 1]],
  atr:   [['n', '기간', 14, 1, 200, 1]],
};
let PRM = {};
try { PRM = JSON.parse(store.get('indPrm', '{}')) || {}; } catch { PRM = {}; }
if (typeof PRM !== 'object' || Array.isArray(PRM)) PRM = {};
const pv = (id, k) => { const d = IP[id].find(x => x[0] === k); const v = PRM[id]?.[k];
  if (typeof v !== 'number' || !isFinite(v)) return d[2];
  const c = Math.min(d[4], Math.max(d[3], v)); // 저장값이 깨졌어도 허용 범위 안으로
  return d[5] >= 1 ? Math.round(c) : c;
};
// 켜 둔 지표를 제대로 그리는 데 필요한 봉 수(기간을 길게 잡으면 과거 봉을 더 불러옴)
function barsNeeded() {
  const q = (id, ...k) => (isOn(id) ? k.map(x => pv(id, x)) : null), W = 90; // W: 처음 화면에 보이는 봉 수
  const need = [0];
  const add = (v, f) => { if (v) need.push(Math.ceil(f(...v))); };
  add(q('ma', 'a', 'b', 'c'), (...a) => Math.max(...a) + W);
  add(q('ema', 'a', 'b'), (...a) => Math.max(...a) * 3 + W);
  add(q('bb', 'n'), n => n + W);
  add(q('ichi', 'c', 'b', 's', 'd'), (c, b, s, d) => Math.max(c, b, s) + d + W);
  for (const id of ['rsi', 'atr', 'dmi', 'st']) add(q(id, 'n'), n => n * 6 + W);
  for (const id of ['srsi', 'srsi2', 'srsi3']) add(q(id, 'r', 's', 'k', 'd'), (r, s, k, d) => r * 6 + s + k + d + W);
  add(q('sqz', 'n'), n => n * 2 + W);
  add(q('stoch', 'n', 'k', 'd'), (n, k, d) => n + k + d + W);
  add(q('macd', 'f', 's', 'g'), (f, s, g) => Math.max(f, s) * 3 + g * 3 + W);
  for (const id of ['cci', 'willr', 'mfi']) add(q(id, 'n'), n => n + W);
  if (isOn('csr')) need.push(csrLens().big * 2 + 50);
  return Math.min(3000, Math.max(...need));
}
function setPv(id, k, v) {
  const d = IP[id].find(x => x[0] === k);
  v = Math.min(d[4], Math.max(d[3], +v));
  if (d[5] >= 1) v = Math.round(v);
  PRM[id] = { ...PRM[id], [k]: v };
  if (v === d[2]) delete PRM[id][k];
  store.set('indPrm', JSON.stringify(PRM));
  return v;
}
const lv2 = id => [pv(id, 'hi'), pv(id, 'lo')];
// 지표 목록에 보여 줄 설명(지금 수치 반영)
const IND_TAIL = { lv: '최근 200일 일봉에서 두 번 이상 돌아선 자리. 어느 차트 간격에서도 같아요', dvg: '가격과 RSI의 방향이 엇갈린 자리를 선으로 이어요. RSI 기간은 RSI 지표 설정을 따라요', vp: '화면에 보이는 구간에서 많이 거래된 가격대. 노란 점선이 가장 많은 곳', sqz: '가운데 띠가 주황이면 눌림(큰 움직임 전 조용한 구간), 막대는 힘의 방향', ichi: '전환·기준·선행·후행', st: '초록 상승 · 분홍 하락 · 화살표는 방향이 바뀐 봉', psar: '점', rsi: '', srsi: '', stoch: '', dmi: '+DI, -DI, ADX', atr: '평균 변동폭', mfi: '거래량 반영 RSI' };
function descOf(d) {
  const ps = IP[d.id];
  if (!ps) return d.desc;
  const main = ps.filter(x => x[0] !== 'hi' && x[0] !== 'lo' && x[0] !== 'lv').map(x => pv(d.id, x[0]));
  let s = d.id === 'ma' ? 'MA ' + main.join(' · ') : d.id === 'ema' ? 'EMA ' + main.join(' · ') : d.id === 'bb' ? `${main[0]}, ${main[1]}σ` : main.join(', ');
  if (IND_TAIL[d.id]) s += ' · ' + IND_TAIL[d.id];
  if (ps.some(x => x[0] === 'hi')) s += ` · 기준선 ${pv(d.id, 'hi')}/${pv(d.id, 'lo')}`;
  if (d.id === 'dmi') s += ` · 기준선 ${pv('dmi', 'lv')}`;
  return s;
}

const SPEC = {
  ma:   { calc: a => ({ m7: sma(a, pv('ma', 'a')), m25: sma(a, pv('ma', 'b')), m99: sma(a, pv('ma', 'c')) }),
          lines: { m7: { color: C.ma[0], title: '' }, m25: { color: C.ma[1] }, m99: { color: C.ma[2] } } },
  ema:  { calc: a => ({ e20: ema(a, pv('ema', 'a')), e60: ema(a, pv('ema', 'b')) }),
          lines: { e20: { color: C.ema[0] }, e60: { color: C.ema[1] } } },
  bb:   { calc: a => bollinger(a, pv('bb', 'n'), pv('bb', 'k')),
          lines: { up: { color: C.bb }, mid: { color: C.bb, lineStyle: 2 }, lo: { color: C.bb } } },
  rsi:  { calc: a => ({ r: rsi(a, pv('rsi', 'n')) }),
          lines: { r: { color: C.rsi, title: 'RSI', lastValueVisible: true } }, levels: () => lv2('rsi'), fixed: [0, 100] },
  srsi: { calc: a => stochRsi(a, pv('srsi', 'r'), pv('srsi', 's'), pv('srsi', 'k'), pv('srsi', 'd')),
          lines: { K: { color: C.k, title: '%K', lastValueVisible: true }, D: { color: C.d, title: '%D', lastValueVisible: true } }, levels: () => lv2('srsi'), fixed: [0, 100] },
  srsi2: { calc: a => stochRsi(a, pv('srsi2', 'r'), pv('srsi2', 's'), pv('srsi2', 'k'), pv('srsi2', 'd')),
          lines: { K: { color: '#4dd4ac', title: '%K', lastValueVisible: true }, D: { color: '#ffc93c', title: '%D', lastValueVisible: true } }, levels: () => lv2('srsi2'), fixed: [0, 100] },
  srsi3: { calc: a => stochRsi(a, pv('srsi3', 'r'), pv('srsi3', 's'), pv('srsi3', 'k'), pv('srsi3', 'd')),
          lines: { K: { color: '#c77dff', title: '%K', lastValueVisible: true }, D: { color: '#ff7eb6', title: '%D', lastValueVisible: true } }, levels: () => lv2('srsi3'), fixed: [0, 100] },
  ichi: { calc: (a, cs) => ichimoku(cs, pv('ichi', 'c'), pv('ichi', 'b'), pv('ichi', 's'), pv('ichi', 'd')),
          lines: { conv: { color: '#3dd6ff' }, base: { color: '#f0454f' }, spanA: { color: 'rgba(46,204,113,.8)' }, spanB: { color: 'rgba(255,138,61,.8)' }, lag: { color: 'rgba(199,125,255,.7)' } },
          leg: [['conv', '전환'], ['base', '기준'], ['spanA', '선행1'], ['spanB', '선행2']] },
  csr:  { calc: (a, cs) => cloudSR(cs),
          lines: { eFast: { color: 'rgba(255,255,255,.95)', lineWidth: 2 }, eSlow: { color: 'rgba(255,255,255,.55)' }, eBig: { color: 'rgba(176,164,255,.9)', lineWidth: 2, lineStyle: 2 },
                   res: { color: 'rgba(240,69,79,.85)', steps: true, breaks: true }, sup: { color: 'rgba(38,198,178,.85)', steps: true, breaks: true },
                   stp: { color: 'rgba(255,138,61,.9)', breaks: true, lineStyle: 2 }, tgt: { color: 'rgba(61,214,255,.9)', breaks: true, lineStyle: 2 } } },
  st:   { calc: (a, cs) => supertrend(cs, pv('st', 'n'), pv('st', 'f')),
          lines: { up: { color: ST_UP, lineWidth: 2, breaks: true }, dn: { color: ST_DN, lineWidth: 2, breaks: true } }, leg: [['up', '슈퍼트렌드'], ['dn', '슈퍼트렌드']] },
  psar: { calc: (a, cs) => ({ s: psar(cs, pv('psar', 'st'), pv('psar', 'mx')) }), lines: { s: { color: '#e8ebf0', dots: true } }, leg: [['s', 'SAR']] },
  vwap: { calc: (a, cs) => ({ v: vwap(cs) }), lines: { v: { color: '#ff7eb6', lineWidth: 2 } }, leg: [['v', 'VWAP']] },
  stoch: { calc: (a, cs) => stoch(cs, pv('stoch', 'n'), pv('stoch', 'k'), pv('stoch', 'd')),
          lines: { K: { color: C.k, title: '%K', lastValueVisible: true }, D: { color: C.d, title: '%D', lastValueVisible: true } }, levels: () => lv2('stoch'), fixed: [0, 100] },
  dmi:  { calc: (a, cs) => dmi(cs, pv('dmi', 'n')),
          lines: { pdi: { color: '#f0454f', title: '+DI', lastValueVisible: true }, mdi: { color: '#3d7fff', title: '-DI', lastValueVisible: true }, adx: { color: '#ffc93c', title: 'ADX', lastValueVisible: true } }, levels: () => [pv('dmi', 'lv')] },
  cci:  { calc: (a, cs) => ({ v: cci(cs, pv('cci', 'n')) }), lines: { v: { color: '#3dd6ff', title: 'CCI', lastValueVisible: true } }, levels: () => lv2('cci') },
  willr: { calc: (a, cs) => ({ v: willR(cs, pv('willr', 'n')) }), lines: { v: { color: '#c77dff', title: '%R', lastValueVisible: true } }, levels: () => lv2('willr'), fixed: [-100, 0] },
  mfi:  { calc: (a, cs) => ({ v: mfi(cs, pv('mfi', 'n')) }), lines: { v: { color: '#4dd4ac', title: 'MFI', lastValueVisible: true } }, levels: () => lv2('mfi'), fixed: [0, 100] },
  atr:  { calc: (a, cs) => ({ v: atr(cs, pv('atr', 'n')) }), lines: { v: { color: '#ff8a3d', title: 'ATR', lastValueVisible: true } }, fmt: v => fmt(v, pdec(state.market, v)) },
  obv:  { calc: (a, cs) => ({ v: obv(cs) }), lines: { v: { color: '#3dd6ff', title: 'OBV', lastValueVisible: true } }, fmt: compact, own: true },
  sqz:  { calc: (a, cs) => squeeze(cs, pv('sqz', 'n'), pv('sqz', 'b'), pv('sqz', 'k')), hist: 'mom', hue: sqzHue,
          lines: { zero: { color: '#5b6474', lineWidth: 3 } } },
  macd: { calc: a => macd(a, pv('macd', 'f'), pv('macd', 's'), pv('macd', 'g')),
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
  localization: { locale: 'ko-KR' },
});
const candleS = chart.addSeries(LC.CandlestickSeries, {
  upColor: UP, downColor: DOWN, borderUpColor: UP, borderDownColor: DOWN, wickUpColor: UP, wickDownColor: DOWN,
});
// 가격 축 범위: 보이는 캔들 몸통에 맞추고, 잠깐 튄 긴 꼬리는 몸통 범위의 35%까지만 담음(꼬리 하나에 캔들 전체가 납작해지지 않게). 지표 선은 그 바깥 15%까지만 넓힘
function fitRange(cs, v) {
  if (!v || !cs.length) return null;
  const a = Math.max(0, Math.floor(v.from)), b = Math.min(cs.length - 1, Math.ceil(v.to));
  let hi = -Infinity, lo = Infinity, H = -Infinity, L = Infinity;
  for (let i = a; i <= b; i++) { const c = cs[i]; hi = Math.max(hi, c.open, c.close); lo = Math.min(lo, c.open, c.close); H = Math.max(H, c.high); L = Math.min(L, c.low); }
  if (!(H >= L)) return null;
  const h = hi - lo;
  if (b - a >= 10 && h > 0) { H = Math.min(H, hi + h * 0.35); L = Math.max(L, lo - h * 0.35); }
  return { minValue: L, maxValue: H };
}
const fitCandle = (ch, cs) => ({ autoscaleInfoProvider: org => { const o = org(), q = o && o.priceRange && fitRange(cs(), ch.timeScale().getVisibleLogicalRange()); return q ? { ...o, priceRange: q } : o; } });
const fitLine = (ch, cs) => ({ autoscaleInfoProvider: org => {
  const o = org(), q = o && o.priceRange && fitRange(cs(), ch.timeScale().getVisibleLogicalRange());
  if (!q) return o;
  const m = (q.maxValue - q.minValue) * 0.15, c = x => Math.max(q.minValue - m, Math.min(q.maxValue + m, x));
  return { ...o, priceRange: { minValue: c(o.priceRange.minValue), maxValue: c(o.priceRange.maxValue) } };
} });
candleS.applyOptions(fitCandle(chart, () => state.candles));
// 위아래 여백: 지표 값을 접어 두면 위쪽을 더 씀
const mainMargins = () => ({ top: store.get('legend', '1') === '0' ? 0.07 : 0.16, bottom: isOn('vol') ? 0.16 : 0.06 });
// 신호·돌파 표시(My Cloud SR)
const markersApi = LC.createSeriesMarkers(candleS, []);
function setMarks(data) {
  const m = data.csr ? data.csr.marks.map(({ i, t }) => {
    const time = state.candles[i].time;
    if (t === 'L') return { time, position: 'belowBar', color: '#7cfc00', shape: 'arrowUp', size: 1.2 };
    if (t === 'S') return { time, position: 'aboveBar', color: '#ff4fd8', shape: 'arrowDown', size: 1.2 };
    return { time, position: t === 'bu' ? 'aboveBar' : 'belowBar', color: 'rgba(160,166,178,.8)', shape: 'circle', size: 0.4 };
  }).filter(m => m.shape !== 'circle' || csrOpt('breaks')) : [];
  m.push(...stMarks(data, state.candles), ...paperMarks());
  m.sort((x, y) => x.time - y.time);
  markersApi.setMarkers(m);
}
const volBar = c => ({ time: c.time, value: c.volume, color: c.close >= c.open ? 'rgba(240,69,79,.45)' : 'rgba(61,127,255,.45)' });

// 켜진 지표의 시리즈들: { id, key, series, kind }
let indSeries = [];
let volS = null;

// My Cloud SR 표시 옵션(기본: 구름 칠하기·큰 추세·신호·진행 중 거래의 손절/목표만)
const CSR_OPTS = [
  ['fill', '구름 칠하기', '빠른·느린 구름선 사이를 칠함(위면 초록, 아래면 빨강)', true],
  ['big', '장기 평균선', '보라 점선. 모든 종목에 자동으로 그려짐. 신호 방향을 거르는 기준', true],
  ['risk', '손절·목표선', '진행 중인 거래가 있을 때만 주황·하늘 점선', true],
  ['sr', '지지·저항 계단선', '최근 고점·저점(10봉 확정). 신호 계산엔 그대로 쓰임', false],
  ['breaks', '돌파 표시', '지지·저항이 뚫린 자리의 회색 점', false],
];
function csrOpt(k) {
  let o = {};
  try { o = JSON.parse(store.get('csrOpt', '{}')) || {}; } catch {}
  return k in o ? !!o[k] : CSR_OPTS.find(x => x[0] === k)[3];
}
function setCsrOpt(k, v) {
  let o = {};
  try { o = JSON.parse(store.get('csrOpt', '{}')) || {}; } catch {}
  o[k] = v;
  store.set('csrOpt', JSON.stringify(o));
}
const CSR_KEY_OPT = { eBig: 'big', res: 'sr', sup: 'sr', stp: 'risk', tgt: 'risk' };
function buildIndicators() {
  indSeries.forEach(x => chart.removeSeries(x.series));
  indSeries = [];
  if (volS) { chart.removeSeries(volS); volS = null; }
  // 남은 빈 아래 창 정리
  while (chart.panes().length > 1) chart.removePane(chart.panes().length - 1);

  if (isOn('vol')) {
    volS = chart.addSeries(LC.HistogramSeries, { priceScaleId: 'vol', priceFormat: { type: 'volume' }, lastValueVisible: false, priceLineVisible: false }, 0);
    chart.priceScale('vol', 0).applyOptions({ scaleMargins: { top: 0.86, bottom: 0 } });
  }
  candleS.priceScale().applyOptions({ scaleMargins: mainMargins() });

  let pane = 0;
  for (const d of IND) {
    if (!d.on || !SPEC[d.id]) continue;
    const sp = SPEC[d.id];
    const p = d.pane === 'sub' ? ++pane : 0;
    const sub = p > 0;
    const fmtOpt = sub ? { priceFormat: { type: 'custom', formatter: sp.own ? sp.fmt : v => (Math.abs(v) < 5e-9 ? '0' : fmtP(state.market, v)), minMove: 1e-8 } } : {};
    if (sp.hist) {
      const s = chart.addSeries(LC.HistogramSeries, { priceLineVisible: false, lastValueVisible: false, ...fmtOpt }, p);
      indSeries.push({ id: d.id, key: sp.hist, series: s, kind: 'hist' });
    }
    for (const [key, o] of Object.entries(sp.lines)) {
      if (d.id === 'csr' && CSR_KEY_OPT[key] && !csrOpt(CSR_KEY_OPT[key])) continue;
      const s = chart.addSeries(LC.LineSeries, {
        color: o.color, lineWidth: o.lineWidth || 1, lineStyle: o.lineStyle || 0, title: (nameOn() && o.title) || '',
        lineVisible: !o.dots, pointMarkersVisible: !!o.dots, pointMarkersRadius: 1.6, lineType: o.steps ? 1 : 0,
        priceLineVisible: false, lastValueVisible: !!o.lastValueVisible, crosshairMarkerVisible: false,
        ...(!sub ? fitLine(chart, () => state.candles) : {}),
        ...(sp.fixed ? { autoscaleInfoProvider: () => ({ priceRange: { minValue: sp.fixed[0], maxValue: sp.fixed[1] } }) } : {}),
        ...(o.breaks ? { autoscaleInfoProvider: () => null } : {}), // 지지·저항·손절·목표선은 가격 축 범위를 넓히지 않음
        ...fmtOpt,
      }, p);
      indSeries.push({ id: d.id, key, series: s, kind: 'line', breaks: !!o.breaks });
    }
    if (sp.levels) {
      const s0 = indSeries.find(x => x.id === d.id).series;
      const lv = typeof sp.levels === 'function' ? sp.levels() : sp.levels;
      if (ZONE_KEY[d.id] && lv.length === 2) {
        // 과매수(위)·과매도(아래) 기준선은 색으로, 선이 넘어간 부분은 칠해서 닿았는지 바로 보이게
        lv.forEach((v, j) => s0.createPriceLine({ price: v, color: j ? ZONE_C.lo : ZONE_C.hi, lineWidth: 1, lineStyle: 2, axisLabelVisible: false }));
        for (const s of zoneSeries(chart, p, lv, sp.fixed)) indSeries.push({ id: d.id, key: ZONE_KEY[d.id], series: s, kind: 'line' });
      } else lv.forEach(v => s0.createPriceLine({ price: v, color: '#4a5260', lineWidth: 1, lineStyle: 2, axisLabelVisible: false }));
    }
  }
  // 위쪽 캔들 창을 크게, 지표 창은 작게
  const panes = chart.panes();
  panes.forEach((pn, i) => pn.setStretchFactor(paneFactor(paneIdOf(i))));
  if (state.candles.length) drawAll();
  vpRedraw();
  setTimeout(placeGrips, 0);
}

function vpRedraw() { if (typeof vpReady !== "undefined" && vpReady) { vpMain.key = ''; vpMain.redraw?.(); }
  if (typeof dvgReady !== 'undefined' && dvgReady) { dvgMain.key = ''; dvgR = dvgBind(indSeries, dvgMain.get); dvgMain.redraw?.(); } }
function indData() {
  const a = state.candles.map(c => c.close);
  const out = {};
  for (const d of IND) {
    if (!d.on || !SPEC[d.id]) continue;
    // 지표 하나가 오류를 내도 화면 전체가 멈추지 않게: 그 지표만 끄고 알림
    try { out[d.id] = SPEC[d.id].calc(a, state.candles); }
    catch (err) {
      d.on = false; saveInd();
      setTimeout(() => { buildIndicators(); showToast(`${d.name} 계산 중 오류가 나서 껐어요`, 4000); }, 0);
      console.error(d.id, err);
    }
  }
  return out;
}
function point(c, v, kind, hue) {
  if (hue) return { time: c.time, value: v, color: hue };
  if (kind === 'hist') return { time: c.time, value: v, color: v >= 0 ? 'rgba(240,69,79,.6)' : 'rgba(61,127,255,.6)' };
  return { time: c.time, value: v };
}
// 끊기는 선: 차트 라이브러리는 빈 곳을 이어 그리므로, 빈 구간은 이웃 값으로 채우고 투명하게 칠함
function gapLine(arr, cs = state.candles) {
  const out = [];
  let last = null;
  for (let i = 0; i < cs.length; i++) {
    if (arr[i] != null) { last = arr[i]; out.push({ time: cs[i].time, value: arr[i] }); continue; }
    let v = last;
    if (i + 1 < cs.length && arr[i + 1] != null) v = arr[i + 1]; // 다음 구간이 시작되기 직전엔 그 값으로 맞춰 사선이 안 생기게
    if (v != null) out.push({ time: cs[i].time, value: v, color: 'transparent' });
  }
  return out;
}
// 손절·목표선은 지금 진행 중인 거래(마지막 봉까지 이어지는 구간)만 남김
function openOnly(arr) {
  const n = arr.length;
  if (!n || arr[n - 1] == null) return arr.map(() => null);
  let s = n - 1;
  while (s > 0 && arr[s - 1] != null) s--;
  return arr.map((v, i) => (i >= s ? v : null));
}
function drawAll() {
  state.drawnN = state.candles.length;
  // 간격·종목이 바뀌거나 앞쪽에 봉이 붙을 때 예전 지표 점이 남아 있으면 차트 라이브러리가 그리다 오류를 내서 먼저 비움(여러 차트와 같음)
  const t0 = state.candles[0]?.time;
  if (state.drawnT0 !== t0) { for (const x of indSeries) x.series.setData([]); if (volS) volS.setData([]); state.drawnT0 = t0; }
  candleS.setData(state.candles);
  if (volS) volS.setData(state.candles.map(volBar));
  const data = indData();
  for (const x of indSeries) {
    if (!data[x.id]) continue;
    let arr = data[x.id][x.key];
    if (x.id === 'csr' && (x.key === 'stp' || x.key === 'tgt')) arr = openOnly(arr);
    const pts = [];
    if (x.breaks) pts.push(...gapLine(arr));
    else state.candles.forEach((c, i) => { if (arr[i] != null) pts.push(point(c, arr[i], x.kind, SPEC[x.id].hue?.(data[x.id], x.key, i))); });
    x.series.setData(pts);
  }
  setMarks(data);
  state.lastInd = data;
  legend();
  zoneTags(data);
  drawTrd();
}
// 체결은 1초에 수십 번도 들어오므로 화면은 묶어서 그림: 보통 0.12초, 지표를 많이 켜 계산이 오래 걸리면 그만큼 드물게(최대 1초)
let liveT = null, liveAt = 0, liveCost = 0;
function updateLast(c) {
  const n = state.candles.length;
  if (n !== state.drawnN) {
    // 새 봉: 닫힌 봉의 마지막 값까지 정확히 남도록 전부 다시 그림
    clearTimeout(liveT); liveT = null;
    try { if (n > 1 && state.drawnN) candleS.update(state.candles[n - 2]); candleS.update(c); } catch {}
    drawAll();
    liveAt = performance.now();
    return;
  }
  if (liveT) return;
  liveT = setTimeout(liveDraw, Math.max(0, liveAt + Math.min(1000, Math.max(120, liveCost * 3)) - performance.now()));
}
function liveDraw() {
  liveT = null;
  const i = state.candles.length - 1, c = state.candles[i];
  if (!c || state.drawnN !== i + 1) return; // 그 사이 종목·간격이 바뀜
  const t0 = performance.now();
  candleS.update(c);
  if (volS) volS.update(volBar(c));
  const data = indData();
  for (const x of indSeries) {
    if (!data[x.id]) continue;
    // 후행스팬은 뒤로 밀려 있어 마지막 봉이 아니라 그 자리(이동 봉 수만큼 앞)를 고침
    if (x.id === 'ichi' && x.key === 'lag') { const j = i - (pv('ichi', 'd') - 1); if (j >= 0) x.series.update(point(state.candles[j], c.close, x.kind)); continue; }
    const v = data[x.id][x.key][i];
    if (v != null) x.series.update(point(c, v, x.kind, SPEC[x.id].hue?.(data[x.id], x.key, i)));
    else if (x.breaks) { const prev = data[x.id][x.key].slice(0, i).reverse().find(y => y != null); if (prev != null) x.series.update({ time: c.time, value: prev, color: 'transparent' }); }
  }
  state.lastInd = data;
  legend();
  zoneTags(data);
  liveAt = performance.now();
  const calc = liveCost = liveAt - t0;
  requestAnimationFrame(ts => { liveCost = calc + Math.max(0, performance.now() - ts); }); // 화면에 그리는 시간까지 더함
}
function setPriceFormat(p) {
  const d = pdec(state.market, p);
  candleS.applyOptions({ priceFormat: { type: 'custom', formatter: v => fmtP(state.market, v), minMove: 1 / 10 ** d } });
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
  let csrRow = '';
  if (D.ma) parts.push(...[['m7', 'MA' + pv('ma', 'a'), C.ma[0]], ['m25', 'MA' + pv('ma', 'b'), C.ma[1]], ['m99', 'MA' + pv('ma', 'c'), C.ma[2]]].map(([k, n, col]) => v('ma', k) == null ? '' : `<i style="color:${col}">${n} ${fmt(v('ma', k), d)}</i>`));
  if (D.ema) parts.push(...[['e20', 'EMA' + pv('ema', 'a'), C.ema[0]], ['e60', 'EMA' + pv('ema', 'b'), C.ema[1]]].map(([k, n, col]) => v('ema', k) == null ? '' : `<i style="color:${col}">${n} ${fmt(v('ema', k), d)}</i>`));
  for (const id of ['ichi', 'st', 'psar', 'vwap']) {
    if (!D[id]) continue;
    const sp = SPEC[id];
    for (const [k, n] of sp.leg) if (v(id, k) != null) parts.push(`<i style="color:${sp.lines[k].color}">${n} ${fmt(v(id, k), d)}</i>`);
  }
  if (D.csr) {
    const { L, S } = D.csr.stats, N = L.n + S.n, R = L.r + S.r;
    const sg = x => (x >= 0 ? '+' : '') + x.toFixed(2) + 'R';
    csrRow = (`<span>My Cloud SR 거래 ${N} · 승률 ${N ? (100 * (L.w + S.w) / N).toFixed(1) + '%' : '-'} · 합계 <b class="${R >= 0 ? 'up' : 'down'}">${sg(R)}</b> (롱 ${L.n}건 ${sg(L.r)} / 숏 ${S.n}건 ${sg(S.r)})</span>`);
  }
  if (isOn('vp') && typeof vpReady !== 'undefined' && vpReady) parts.push(`<i id="legVp" style="color:#ffd166">${vpText()}</i>`);
  if (isOn('lv') && typeof lvReady !== 'undefined' && lvReady) parts.push(lvText());
  if (D.bb && v('bb', 'mid') != null) parts.push(`<i style="color:${C.bb}">BB ${fmt(v('bb', 'up'), d)} / ${fmt(v('bb', 'mid'), d)} / ${fmt(v('bb', 'lo'), d)}</i>`);
  $('legend').innerHTML =
    `<div><i>시 ${fmt(c.open, d)}</i><i>고 ${fmt(c.high, d)}</i><i>저 ${fmt(c.low, d)}</i><i class="${cls(r)}">종 ${fmt(c.close, d)}</i></div>` +
    (parts.join('') ? `<div>${parts.join('')}</div>` : '') +
    (csrRow ? `<div class="legcsr">${csrRow}</div>` : '');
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
  const head = t => `<li class="indhead">${t}</li>`;
  $('indList').innerHTML = head('캔들 위에 겹쳐 그리기') + IND.map((d, i) => (d.pane === 'sub' && IND[i - 1]?.pane !== 'sub' ? head('아래 창에 따로 그리기') : '') + `
    <li><label class="tog">
      <span><b>${esc(d.name)} ${qm(d.id)}</b><small data-desc="${d.id}">${esc(descOf(d))}</small></span>
      <input type="checkbox" id="ind-${d.id}" data-ind="${d.id}" ${d.on ? 'checked' : ''}>
      <span class="sw" aria-hidden="true"></span>
    </label></li>` + (d.id === 'csr' && d.on ? `<li class="indsub">${CSR_OPTS.map(([k, name, desc]) => `
      <label><input type="checkbox" data-csr="${k}" ${csrOpt(k) ? 'checked' : ''}><span><b>${name}</b><small>${desc}</small></span></label>`).join('')}</li>` : '')
    + (d.on && IP[d.id] ? `<li class="indsub prm">${IP[d.id].map(([k, name, , mn, mx, st]) => `
      <label class="prmf"><span>${name}</span><input type="number" inputmode="decimal" data-prm="${d.id}" data-k="${k}" value="${pv(d.id, k)}" min="${mn}" max="${mx}" step="${st}"></label>`).join('')}
      <button type="button" class="prmreset" data-reset="${d.id}">기본값</button></li>` : '')).join('');
}
$('indBtn').addEventListener('click', () => { renderIndList(); $('indDlg').showModal(); });
// 수치 입력: 숫자를 바꾸면(확인·다른 곳 누르기) 바로 차트에 반영
function prmApply(id) {
  const el = $('indList').querySelector(`[data-desc="${id}"]`);
  if (el) el.textContent = descOf(IND.find(d => d.id === id));
  buildIndicators();
}
// 기간이 길면 과거 봉을 더 불러오고, 그래도 모자라면(상장한 지 얼마 안 된 코인) 알려 줌
async function needMore(id) {
  if (!isOn(id) || $('vChart').hidden) return;
  await ensureHistory();
  const d = state.lastInd && state.lastInd[id];
  if (!d || !IP[id] || !state.noMore) return;
  if (Object.entries(d).some(([k, a]) => k !== 'lag' && Array.isArray(a) && a.every(v => v == null))) showToast(`${IND.find(x => x.id === id).name}: 이 종목은 봉이 ${state.candles.length}개뿐이라 긴 기간 선은 안 보여요`, 4000);
}
$('indList').addEventListener('click', e => {
  const b = e.target.closest('[data-reset]');
  if (!b) return;
  delete PRM[b.dataset.reset]; store.set('indPrm', JSON.stringify(PRM));
  renderIndList(); prmApply(b.dataset.reset); mRebuildAll(); needMore(b.dataset.reset);
});
$('indList').addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.dataset.prm) e.target.blur(); });
$('indList').addEventListener('change', e => {
  if (e.target.dataset.prm) {
    const { prm: id, k } = e.target.dataset;
    if (e.target.value === '' || !isFinite(+e.target.value)) { e.target.value = pv(id, k); return; }
    e.target.value = setPv(id, k, e.target.value);
    prmApply(id); needMore(id);
    if (id === 'macd' && pv('macd', 'f') >= pv('macd', 's')) showToast('빠른선은 느린선보다 짧아야 해요. 지금은 MACD 부호가 뒤집혀 보여요', 4000);
    return;
  }
  if (e.target.dataset.csr) { setCsrOpt(e.target.dataset.csr, e.target.checked); buildIndicators(); dcvDirty(); return; }
  const id = e.target.dataset.ind;
  if (!id) return;
  IND.find(d => d.id === id).on = e.target.checked;
  saveInd();
  buildIndicators();
  if (id === 'csr') { renderIndList(); dcvDirty(); }
  else if (IP[id]) renderIndList();
  if (e.target.checked) needMore(id);
});


// ---------- 보조지표 창 높이: 경계를 끌어서 조절, 지표별로 저장 ----------
let PANEH = {};
try { PANEH = JSON.parse(store.get('paneH', '{}')) || {}; } catch { PANEH = {}; }
if (typeof PANEH !== 'object' || Array.isArray(PANEH)) PANEH = {};
const paneFactor = id => (PANEH[id] > 0 && isFinite(PANEH[id]) && +PANEH[id]) || (id === 'main' ? Math.max(3, 0.85 * IND.filter(d => d.on && d.pane === 'sub').length) : 1); // 아래 지표를 많이 켜도 캔들 창이 너무 작아지지 않게
function paneIdOf(i) {
  if (i === 0) return 'main';
  const x = indSeries.find(s => { try { return s.series.getPane().paneIndex() === i; } catch { return false; } });
  return x ? x.id : 'p' + i;
}
chart.applyOptions({ layout: { panes: { enableResize: false } } });
const gripBox = $('chart').parentElement;
// 아래 창 지표 이름(과 오른쪽 %K·MACD 같은 이름)을 숨기면 선이 안 가려짐. 숫자는 오른쪽 축에 그대로
function nameOn() { return store.get('paneName', '1') !== '0'; }
function nameSync() {
  const on = nameOn(), b = $('nameBtn');
  b.setAttribute('aria-pressed', String(on));
  b.setAttribute('aria-label', on ? '아래 창 지표 이름 숨기기' : '아래 창 지표 이름 보이기'); b.title = b.getAttribute('aria-label');
  b.hidden = !IND.some(d => d.on && d.pane === 'sub');
}
$('nameBtn').addEventListener('click', () => {
  store.set('paneName', nameOn() ? '0' : '1');
  for (const x of indSeries) { const t = SPEC[x.id].lines[x.key]?.title; if (t) x.series.applyOptions({ title: nameOn() ? t : '' }); }
  placeGrips();
});
function placeGrips() {
  nameSync();
  gripBox.querySelectorAll('.pgrip,.plabel').forEach(g => g.remove());
  const panes = chart.panes();
  let y = $('chart').offsetTop;
  // 아래 창마다 왼쪽 위에 지표 이름과 수치(예: Stoch RSI 3 3 5 5 · 빠름)
  let ly = $('chart').offsetTop;
  panes.forEach((pn, i) => {
    if (i > 0) {
      const id = paneIdOf(i), txt = paneLabel(id);
      if (txt && nameOn()) {
        const l = document.createElement('div');
        l.className = 'plabel'; l.dataset.id = id; l.style.top = (ly + 3) + 'px'; l.style.left = ($('chart').offsetLeft + 6) + 'px';
        l.innerHTML = `${esc(txt)} ${qm(id)}<em class="ztag"></em>`;
        gripBox.appendChild(l);
      }
    }
    ly += pn.getHeight() + (i ? 1 : 1);
  });
  zoneTags();
  for (let i = 0; i < panes.length - 1; i++) {
    y += panes[i].getHeight() + (i ? 1 : 0);
    const g = document.createElement('div');
    g.className = 'pgrip'; g.dataset.i = i; g.style.top = (y - 11) + 'px';
    g.style.left = $('chart').offsetLeft + 'px'; g.style.width = ($('chart').clientWidth - (chart.priceScale('right').width() || 0)) + 'px';
    g.title = '끌어서 창 높이 조절';
    g.innerHTML = '<i></i>';
    gripBox.appendChild(g);
  }
}
new ResizeObserver(() => { if ($('vChart').hidden) gripSig = ''; else placeGrips(); }).observe($('chart'));
// 차트가 창 높이를 늦게 정하는 경우가 있어서, 높이가 바뀌면 손잡이 위치를 다시 맞춤
let gripSig = '';
setInterval(() => {
  // 화면이 숨겨진 동안엔 높이가 0으로 재어져 이름이 맨 위에 겹치므로, 다시 보일 때 꼭 새로 맞춤
  if ($('vChart').hidden) { gripSig = ''; return; }
  if (gripBox.querySelector('.pgrip.on')) return;
  const s = chart.panes().map(p => p.getHeight()).join('/') + '|' + $('chart').clientWidth;
  if (s !== gripSig) { gripSig = s; placeGrips(); }
}, 400);
gripBox.addEventListener('pointerdown', e => {
  const g = e.target.closest('.pgrip');
  if (!g) return;
  e.preventDefault(); e.stopPropagation();
  const i = +g.dataset.i, panes = chart.panes();
  const hs = panes.map(p => p.getHeight()), y0 = e.clientY, a0 = hs[i], b0 = hs[i + 1];
  g.setPointerCapture(e.pointerId); g.classList.add('on');
  const move = ev => {
    const dy = Math.max(30 - a0, Math.min(b0 - 30, ev.clientY - y0)); // 창이 30px보다 작아지지 않게
    hs[i] = a0 + dy; hs[i + 1] = b0 - dy;
    panes.forEach((p, k) => p.setStretchFactor(hs[k]));
    g.style.top = (parseFloat(g.style.top) + (a0 + dy - (g._last ?? a0))) + 'px'; g._last = a0 + dy;
  };
  const up = () => {
    g.removeEventListener('pointermove', move); g.removeEventListener('pointerup', up); g.removeEventListener('pointercancel', up);
    // 메인 창을 3으로 두고 비율로 저장
    const base = hs[0] / 3;
    hs.forEach((h, k) => { PANEH[paneIdOf(k)] = +(h / base).toFixed(3); });
    store.set('paneH', JSON.stringify(PANEH));
    placeGrips();
  };
  g.addEventListener('pointermove', move); g.addEventListener('pointerup', up); g.addEventListener('pointercancel', up);
});
// 두 번 누르면 기본 높이로
gripBox.addEventListener('dblclick', e => {
  if (!e.target.closest('.pgrip')) return;
  PANEH = {}; store.set('paneH', '{}');
  chart.panes().forEach((pn, i) => pn.setStretchFactor(paneFactor(paneIdOf(i))));
  setTimeout(placeGrips, 0);
});

const PANE_NAME = { rsi: 'RSI', srsi: 'Stoch RSI', srsi2: 'Stoch RSI', srsi3: 'Stoch RSI', stoch: 'Stoch', macd: 'MACD', sqz: '스퀴즈', dmi: 'DMI', cci: 'CCI', willr: '%R', mfi: 'MFI', atr: 'ATR', obv: 'OBV' };
const PANE_TAG = { srsi: '빠름', srsi2: '중간', srsi3: '느림' };
function paneLabel(id) {
  if (!PANE_NAME[id]) return '';
  const nums = (IP[id] || []).filter(x => !['hi', 'lo', 'lv'].includes(x[0])).map(x => pv(id, x[0]));
  return [PANE_NAME[id], ...nums].join(' ') + (PANE_TAG[id] ? ' · ' + PANE_TAG[id] : '');
}

// ---------- 과매수·과매도 구간 칠하기 ----------
const ZONE_KEY = { rsi: 'r', srsi: 'K', srsi2: 'K', srsi3: 'K', stoch: 'K', mfi: 'v', willr: 'v', cci: 'v' };
const ZONE_C = { hi: 'rgba(240,69,79,.9)', lo: 'rgba(46,204,113,.9)' };
// 기준선 위로 넘어간 부분은 빨강, 아래로 넘어간 부분은 초록(값은 %K처럼 빠른 선 기준)
function zoneSeries(ch, pane, lv, fixed) {
  const [hi, lo] = lv[0] > lv[1] ? lv : [lv[1], lv[0]];
  const common = {
    lineWidth: 1, lineVisible: false, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false,
    topLineColor: 'transparent', bottomLineColor: 'transparent',
    autoscaleInfoProvider: fixed ? () => ({ priceRange: { minValue: fixed[0], maxValue: fixed[1] } }) : () => null,
  };
  return [
    ch.addSeries(LC.BaselineSeries, { ...common, baseValue: { type: 'price', price: hi }, topFillColor1: 'rgba(240,69,79,.75)', topFillColor2: 'rgba(240,69,79,.5)', bottomFillColor1: 'transparent', bottomFillColor2: 'transparent' }, pane),
    ch.addSeries(LC.BaselineSeries, { ...common, baseValue: { type: 'price', price: lo }, topFillColor1: 'transparent', topFillColor2: 'transparent', bottomFillColor1: 'rgba(46,204,113,.5)', bottomFillColor2: 'rgba(46,204,113,.75)' }, pane),
  ];
}

// 지금 값이 기준선에 닿았으면 창 이름 옆에 과매수·과매도 표시
function zoneTags(data = state.lastInd) {
  if (!data) return;
  for (const l of gripBox.querySelectorAll('.plabel')) {
    const id = l.dataset.id, k = ZONE_KEY[id], t = l.querySelector('.ztag');
    if (!t) continue;
    if (id === 'sqz') { t.textContent = data.sqz ? sqzState(data.sqz) : ''; t.className = 'ztag sqz'; continue; }
    const arr = k && data[id] && data[id][k], v = arr ? arr[arr.length - 1] : null;
    const lv = k && typeof SPEC[id].levels === 'function' ? SPEC[id].levels() : null;
    let s = '', c = '';
    if (v != null && lv) { const hi = Math.max(...lv), lo = Math.min(...lv); if (v >= hi) { s = '과매수'; c = 'hi'; } else if (v <= lo) { s = '과매도'; c = 'lo'; } }
    t.textContent = s; t.className = 'ztag ' + c;
    // 과매수·과매도에 새로 들어가면 알림(설정에서 켠 경우, 보고 있는 종목만)
    const key = state.market + '|' + state.tf.id + '|' + id, was = ZONE_WAS[key];
    ZONE_WAS[key] = c;
    if (was !== undefined && c && was !== c && store.get('zoneAlert', '0') === '1') {
      notify(`${labelOf(state.market)} ${paneLabel(id).split(' · ')[0]} ${s}`, `${state.tf.label} 봉 · 지금 ${v.toFixed(1)}`, state.market);
    }
  }
}
const ZONE_WAS = {};

// 가상매매 기록을 차트에: 진입(▲롱 ▼숏)과 정리(● 손익%)
function paperMarks() {
  if (typeof P === 'undefined' || !P || !state.candles.length || store.get('paperMarks', '1') !== '1') return [];
  const cs = state.candles, t0 = cs[0].time, t1 = cs[cs.length - 1].time, code = state.market;
  const at = ms => { const t = bucket(Math.floor(ms / 1000)); return t >= t0 && t <= t1 ? t : null; };
  const out = [];
  const entry = (ms, side, lev) => { const t = at(ms); if (t != null) out.push(side === 1
    ? { time: t, position: 'belowBar', color: '#ff6b74', shape: 'arrowUp', size: 1.3, text: '롱' + (lev > 1 ? '×' + lev : '') }
    : { time: t, position: 'aboveBar', color: '#5b9bff', shape: 'arrowDown', size: 1.3, text: '숏' + (lev > 1 ? '×' + lev : '') }); };
  for (const h of P.hist.filter(h => h.code === code).slice(0, 60)) {
    entry(h.at, h.side, h.lev);
    const t = at(h.end);
    if (t != null) {
      const r = h.margin ? h.net / h.margin * 100 : 0;
      out.push({ time: t, position: h.side === 1 ? 'aboveBar' : 'belowBar', color: r >= 0 ? '#ffc93c' : '#9aa3b2', shape: 'circle', size: 0.9, text: (r >= 0 ? '+' : '') + r.toFixed(1) + '%' });
    }
  }
  const pos = P.pos[code];
  if (pos) entry(pos.at, pos.side, pos.lev);
  return out;
}
// ---------- 캔들 ----------
// 한 번 본 차트는 기기에 저장해 두고, 다시 열 때 먼저 보여 준 뒤 최신 봉으로 바꿈
const CC_MAX = 36, CC_KEEP = 400;
// 예전 버전이 다른 간격을 미리 받을 때 시각을 9시간 어긋나게 저장한 적이 있어 한 번 비움
if (store.get('ccv', '') !== '2') {
  try { Object.keys(localStorage).filter(k => k.startsWith('cc:')).forEach(k => localStorage.removeItem(k)); } catch {}
  store.del('ccIdx'); store.set('ccv', '2');
}
// 간격을 골라 둔 사람에게도 월봉 버튼을 한 번 켜 줌
if (store.get('tfM', '') !== '1') {
  try { const v = JSON.parse(store.get('tfShow', 'null')); if (Array.isArray(v) && !v.includes('1M')) store.set('tfShow', JSON.stringify([...v, '1M'])); } catch {}
  store.set('tfM', '1');
}
const ccKey = () => `cc:${state.market}|${state.tf.id}`;
function ccLoad(key) {
  try {
    const v = JSON.parse(store.get(key, 'null'));
    return Array.isArray(v) ? v.map(([time, open, high, low, close, volume]) => ({ time, open, high, low, close, volume })) : null;
  } catch { return null; }
}
function ccSave(key, cs) {
  if (!cs.length) return;
  const rows = cs.slice(-CC_KEEP).map(c => [c.time, c.open, c.high, c.low, c.close, c.volume]);
  let idx = [];
  try { idx = JSON.parse(store.get('ccIdx', '[]')); } catch {}
  idx = [key, ...idx.filter(k => k !== key)];
  idx.slice(CC_MAX).forEach(k => store.del(k));
  store.set('ccIdx', JSON.stringify(idx.slice(0, CC_MAX)));
  store.set(key, JSON.stringify(rows));
}
addEventListener('pagehide', () => ccSave(ccKey(), state.candles));

const toChart = c => ({ time: c.t + shift(), open: c.open, high: c.high, low: c.low, close: c.close, volume: c.volume });
async function fetchCandles(before, opt) {
  const rows = await EX[exOf(state.market)].candles(state.market, state.tf, before, opt);
  return rows.map(toChart);
}
// 업비트 대기열에서 기다리는 동안 남은 초를 보여 줌
let waitTimer = null;
function waitNotice(until, hasChart) {
  clearInterval(waitTimer);
  const tick = () => {
    const s = Math.max(0, Math.ceil((until - Date.now()) / 1000));
    const text = `업비트 요청 제한 때문에 ${s}초 뒤에 ${hasChart ? '최신 봉으로 바꿔요' : '차트를 불러와요'}`;
    if (hasChart) showToast(text); else showMsg(text);
    if (s <= 0) clearInterval(waitTimer);
  };
  tick();
  waitTimer = setInterval(tick, 500);
}
function clearWait() { clearInterval(waitTimer); hideToast(); }

async function loadCandles() {
  const my = ++state.seq;
  const key = ccKey();
  state.noMore = false;
  state.loading = true;
  clearWait();
  // 저장해 둔 봉이 있으면 바로 보여 줌
  const cached = ccLoad(key);
  if (cached && cached.length) {
    state.candles = cached;
    setPriceFormat(cached[cached.length - 1].close);
    drawAll();
    showRecent();
    hideMsg();
  } else {
    state.candles = [];
    drawAll();
    showMsg('차트를 불러오는 중…');
  }
  const had = !!(cached && cached.length);
  try {
    const fresh = await fetchCandles(undefined, {
      stale: () => my !== state.seq,
      onWait: until => { if (my === state.seq) waitNotice(until, had); },
    });
    if (my !== state.seq) return;
    clearWait();
    // 받은 봉 + (저장본 중 그보다 오래된 봉) + (그사이 실시간으로 생긴 더 새 봉)
    const first = fresh.length ? fresh[0].time : Infinity;
    const lastFresh = fresh.length ? fresh[fresh.length - 1].time : -Infinity;
    const older = state.candles.filter(c => c.time < first);
    const newer = state.candles.filter(c => c.time > lastFresh);
    state.candles = older.concat(fresh, newer);
    if (state.candles.length) setPriceFormat(state.candles[state.candles.length - 1].close);
    drawAll();
    showRecent();
    hideMsg();
    ccSave(key, state.candles);
    const v = state.view;
    requestAnimationFrame(() => requestAnimationFrame(() => { if (my === state.seq) state.view = null; }));
    if (v && !v.atEdge) setTimeout(() => reachView(my, v), 0);
    setTimeout(ensureHistory, 50);
    setTimeout(() => prefetchTfs(state.market), 400);
  } catch (e) {
    if (e instanceof Stale || my !== state.seq) return;
    clearWait();
    if (state.candles.length) showToast('최신 봉을 불러오지 못했어요. 저장된 차트를 보여 주고 있어요.', 4000);
    else showMsg(exOf(state.market) === 'upbit'
      ? '업비트 시세를 불러오지 못했어요. 업비트는 웹에서 10초에 한 번만 요청을 받아 줘서, 잠시 뒤 다시 시도해 주세요.'
      : '시세를 불러오지 못했어요. 인터넷 연결을 확인해 주세요.', true);
  } finally {
    if (my === state.seq) state.loading = false;
  }
}
// 긴 기간 지표(My Cloud SR의 1분봉 1200개, 이동평균 500 등)는 과거 봉이 더 필요해서 모자란 만큼 더 불러옴
let historyBusy = false;
async function ensureHistory() {
  if (historyBusy || state.candles.length >= barsNeeded()) return;
  historyBusy = true;
  const my = state.seq;
  try {
    for (let k = 0; k < 15 && my === state.seq && !state.noMore && state.candles.length < barsNeeded(); k++) {
      while (state.loading || state.needFit || state.loadingOlder) { await sleep(150); if (my !== state.seq) return; }
      const before = state.candles.length;
      await loadOlder();
      if (state.candles.length === before) break;
    }
  } finally { historyBusy = false; }
}
// 바꾼 간격의 봉이 보던 시각까지 닿지 않으면 과거 봉을 더 불러와서 그 위치로 이동
async function reachView(my, v) {
  if (exOf(state.market) === 'upbit' && (!proxyBase || proxyDown)) return;
  for (let k = 0; k < 8 && my === state.seq && !state.noMore; k++) {
    while (state.loading || state.needFit || state.loadingOlder) { await sleep(60); if (my !== state.seq) return; }
    if (state.candles.length && state.candles[0].time <= v.right - v.bars * state.tf.sec) break;
    const before = state.candles.length;
    await loadOlder();
    if (state.candles.length === before) break;
  }
  if (my !== state.seq) return;
  const r = viewRange(state.candles, v);
  if (r) chart.timeScale().setVisibleLogicalRange(r);
}
async function loadOlder() {
  if (state.loadingOlder || state.noMore || state.needFit || state.loading || !state.candles.length || $('vChart').hidden) return;
  state.loadingOlder = true;
  const my = state.seq;
  try {
    const first = state.candles[0];
    const older = (await fetchCandles(first.time - shift(), {
      stale: () => my !== state.seq,
      onWait: until => { if (my === state.seq) waitNotice(until, true); },
    })).filter(c => c.time < first.time);
    if (my !== state.seq) return;
    clearWait();
    if (!older.length) { state.noMore = true; return; }
    const range = chart.timeScale().getVisibleLogicalRange();
    state.candles = older.concat(state.candles);
    drawAll();
    if (range) chart.timeScale().setVisibleLogicalRange({ from: range.from + older.length, to: range.to + older.length });
  } catch { clearWait(); /* 다음 스크롤 때 다시 시도 */ }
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
}

// ---------- 시세 ----------
// 바이낸스 시세의 등락률은 '24시간 전 대비'라 업비트(오전 9시 기준 전일 대비)와 부호까지 다를 수 있음.
// 오늘 일봉의 시가(오전 9시 가격)를 받아 업비트와 같은 기준으로 바꿈. 아직 모르면 24시간 값에 24h 표시를 붙임
const dayO = {}; // code → { day, open, high, low }
const utcDay = () => Math.floor(Date.now() / 86400e3) * 86400e3;
function setDayO(code, day, open, high, low) {
  if (!(open > 0) || (dayO[code] && dayO[code].day > day)) return;
  const was = dayO[code];
  dayO[code] = { day, open, high, low };
  if ((!was || was.day !== day) && state.tickers[code]) applyTicker(state.tickers[code]);
}
function dayFix(t) {
  if (exOf(t.code) !== 'binance') return t;
  const d = dayO[t.code];
  if (!d || d.day !== utcDay()) return { ...t, r24: true };
  d.high = Math.max(d.high, t.price); d.low = Math.min(d.low, t.price);
  return { ...t, r24: false, change: t.price - d.open, rate: t.price / d.open - 1, high: d.high, low: d.low };
}
async function loadDayO(codes) {
  const need = codes.filter(c => !dayO[c] || dayO[c].day !== utcDay());
  await Promise.allSettled(need.map(async c => {
    const k = (await getJSON(`${BINANCE}/klines?symbol=${encodeURIComponent(c.slice(3))}&interval=1d&limit=1`))[0];
    setDayO(c, k[0], +k[1], +k[2], +k[3]);
  }));
}
function applyTicker(t) {
  t = dayFix(t);
  const code = t.code;
  const prev = state.tickers[code];
  state.tickers[code] = t;
  updateRow(code, prev);
  mTicker(t);
  paperTick(code, t.price);
  alertTick(code, t.price);
  macroTick(code);
  if (code !== state.market) return;
  $('price').textContent = fmtP(code, t.price);
  $('price').className = 'price ' + cls(t.rate);
  const chg = $('chg');
  chg.textContent = `${pctT(t)}  ${signedP(code, t.change, t.price)}`;
  chg.className = 'chg ' + cls(t.rate);
  $('hi').textContent = fmtP(code, t.high);
  $('lo').textContent = fmtP(code, t.low);
  $('vol').textContent = fmtTurnover(code, t.turnover);
  trackView();
}
// 바이낸스만 REST로 받음. 업비트는 실시간 연결이 처음에 보내 주는 현재 시세(스냅샷)를 씀
async function loadTickers(codes) {
  const mine = [...new Set(codes)].filter(c => exOf(c) === 'binance');
  if (!mine.length) return;
  loadDayO(mine);
  try { (await EX.binance.tickers(mine)).forEach(applyTicker); } catch {}
}

// ---------- 관심종목 차트 미리 받아 두기 ----------
// 중계 서버(또는 바이낸스)로 지금 폴더 종목의 봉을 미리 받아 기기에 저장 → 차트를 열면 바로 그려짐
const prefetched = new Map(); // 저장 키 → 받은 시각
let prefetchBusy = false;
async function prefetchFavs() {
  if (prefetchBusy || !navigator.onLine || document.visibilityState !== 'visible') return;
  prefetchBusy = true;
  try {
    const tf = state.tf;
    for (const code of favs().slice(0, 12)) {
      if (tf !== state.tf) break;
      const key = `cc:${code}|${tf.id}`;
      if (Date.now() - (prefetched.get(key) || 0) < 120000) continue;
      if (code === state.market && state.candles.length) continue;
      // 중계 서버가 없으면 업비트의 10초 한도를 미리 받기에 쓰지 않음
      if (exOf(code) === 'upbit' && (!proxyBase || proxyDown)) continue;
      try {
        const rows = await EX[exOf(code)].candles(code, tf);
        if (tf !== state.tf) break;
        ccSave(key, rows.map(c => ({ time: c.t + shift(), open: c.open, high: c.high, low: c.low, close: c.close, volume: c.volume })));
        prefetched.set(key, Date.now());
        updateRow(code);
      } catch {}
      await sleep(120);
    }
  } finally { prefetchBusy = false; }
}
setInterval(() => { if (!$('vWatch').hidden) prefetchFavs(); }, 120000);
// 차트를 열면 같은 종목의 다른 간격도 미리 받아 둠 → 간격 버튼을 누르면 바로 그려짐
let tfBusy = false;
async function prefetchTfs(code) {
  if (tfBusy || !navigator.onLine) return;
  if (exOf(code) === 'upbit' && (!proxyBase || proxyDown)) return;
  tfBusy = true;
  try {
    for (const tf of TF) {
      if (code !== state.market) break;
      if (tf === state.tf) continue;
      const key = `cc:${code}|${tf.id}`;
      if (Date.now() - (prefetched.get(key) || 0) < 120000) continue;
      try {
        const rows = await EX[exOf(code)].candles(code, tf);
        const fresh = rows.map(c => ({ time: c.t + shiftOf(tf), open: c.open, high: c.high, low: c.low, close: c.close, volume: c.volume }));
        // 저장본에 더 오래된 봉이 있으면 붙여 둠
        const old = ccLoad(key) || [], first = fresh.length ? fresh[0].time : Infinity;
        ccSave(key, old.filter(c => c.time < first).concat(fresh));
        prefetched.set(key, Date.now());
      } catch {}
      await sleep(100);
    }
  } finally { tfBusy = false; }
}

// ---------- 실시간(WebSocket) ----------
// 호가: 체결이 뜸해도 계속 바뀌어서 차트가 살아 있는지 보여 줌. 차트 화면에서 보고 있는 종목만 받음
const bookOn = ex => !$('vChart').hidden && exOf(state.market) === ex;
const book = { code: '', bid: 0, ask: 0, share: 0, t: null };
function onBook(code, bids, asks) {
  if (code !== state.market || !bids.length || !asks.length) return;
  const sum = l => l.slice(0, 5).reduce((s, x) => s + x[1], 0), b = sum(bids), a = sum(asks);
  Object.assign(book, { code, bid: bids[0][0], ask: asks[0][0], share: b + a ? b / (b + a) : 0.5 });
  if (!book.t) book.t = setTimeout(() => { book.t = null; renderBook(); }, 200);
}
const leftText = s => { const d = Math.floor(s / 86400), p = n => String(n).padStart(2, '0'); return d ? `${d}일 ${Math.floor(s % 86400 / 3600)}시간` : (s >= 3600 ? Math.floor(s / 3600) + ':' : '') + p(Math.floor(s % 3600 / 60)) + ':' + p(Math.floor(s % 60)); };
const agoText = s => (s < 3 ? '방금' : s < 60 ? Math.floor(s) + '초 전' : s < 3600 ? Math.floor(s / 60) + '분 전' : Math.floor(s / 3600) + '시간 전');
const setT = (id, t) => { if ($(id).textContent !== t) $(id).textContent = t; };
function renderBook() {
  if ($('vChart').hidden) return;
  const on = book.code === state.market;
  $('bkIn').hidden = !on;
  if (on) {
    setT('bkBid', fmtP(book.code, book.bid)); setT('bkAsk', fmtP(book.code, book.ask));
    $('bkBar').style.width = (book.share * 100).toFixed(1) + '%';
  }
  const now = Date.now() / 1000;
  setT('barLeft', leftText(Math.max(0, nextT(bucket(now)) - shift() - now)));
}
setInterval(renderBook, 1000);
// 거래소마다 소켓 하나: 지금 폴더의 종목과 보고 있는 종목의 시세, 보고 있는 종목의 체결(업비트) 또는 봉(바이낸스)
const watched = ex => [...new Set([...favs(), state.market, ...(multiOpen() ? M.codes : []), ...paperCodes(), ...Object.keys(ALERTS), ...Object.keys(HOLD || {}), ...(rowOpt('macro') ? ['BN:BTCUSDT', 'KRW-BTC', 'KRW-USDT'] : []), ...(ex === 'upbit' && rowOpt('kimp') && favs().some(c => exOf(c) === 'upbit') ? ['KRW-USDT'] : [])])].filter(c => exOf(c) === ex);
const sockets = {
  upbit: {
    url: () => (watched('upbit').length ? UPBIT_WS : null),
    hello: ws => ws.send(JSON.stringify([
      { ticket: 'subro-' + Math.random().toString(36).slice(2) },
      { type: 'ticker', codes: watched('upbit') },
      ...(exOf(state.market) === 'upbit' ? [{ type: 'trade', codes: [state.market], is_only_realtime: true }] : []),
      ...(bookOn('upbit') ? [{ type: 'orderbook', codes: [state.market + '.5'] }] : []),
    ])),
    onMsg(m, S) {
      if (m.timestamp && m.stream_type !== 'SNAPSHOT') lagSample(S, Date.now() - m.timestamp);
      if (m.type === 'ticker') applyTicker(EX.upbit.norm(m));
      else if (m.type === 'trade') onUpbitTrade(m);
      else if (m.type === 'orderbook') onBook(m.code, m.orderbook_units.map(u => [u.bid_price, u.bid_size]), m.orderbook_units.map(u => [u.ask_price, u.ask_size]));
    },
    // 업비트는 같은 연결에 새 요청을 보내면 구독이 그 내용으로 바뀜
    resub: S => S.hello(S.ws),
    // 업비트는 조용하면 2분 뒤 연결을 끊으므로 주기적으로 PING
    ping: ws => ws.send('PING'),
  },
  binance: {
    list() {
      const streams = watched('binance').flatMap(c => [c.slice(3).toLowerCase() + '@ticker', c.slice(3).toLowerCase() + '@kline_1d']);
      if (streams.length && exOf(state.market) === 'binance') streams.push(state.market.slice(3).toLowerCase() + '@kline_' + state.tf.id);
      if (streams.length && bookOn('binance')) streams.push(state.market.slice(3).toLowerCase() + '@depth5@500ms');
      return [...new Set(streams)];
    },
    url() {
      const streams = this.list();
      return streams.length ? BINANCE_WS + streams.join('/') : null;
    },
    // 바이낸스는 열린 연결에서 SUBSCRIBE/UNSUBSCRIBE로 바꿀 수 있음
    resub(S) {
      const now = S.list(), old = S.streams || [];
      const off = old.filter(x => !now.includes(x)), on = now.filter(x => !old.includes(x));
      if (off.length) S.ws.send(JSON.stringify({ method: 'UNSUBSCRIBE', params: off, id: ++S.reqId }));
      if (on.length) S.ws.send(JSON.stringify({ method: 'SUBSCRIBE', params: on, id: ++S.reqId }));
      S.streams = now;
    },
    hello: () => {},
    onMsg(m, S) {
      const d = m.data || m;
      if (d.E) lagSample(S, Date.now() - d.E);
      if (d.e === '24hrTicker') applyTicker({ code: 'BN:' + d.s, price: +d.c, change: +d.p, rate: +d.P / 100, high: +d.h, low: +d.l, turnover: +d.q });
      else if (d.e === 'kline') {
        if (d.k.i === '1d') setDayO('BN:' + d.s, d.k.t, +d.k.o, +d.k.h, +d.k.l);
        onBinanceKline(d.s, d.k);
      } else if (d.e === 'depthUpdate' && d.b && d.a) onBook('BN:' + d.s, d.b.map(x => [+x[0], +x[1]]), d.a.map(x => [+x[0], +x[1]]));
    },
    ping: null,
  },
};
for (const s of Object.values(sockets)) Object.assign(s, { ws: null, timer: null, tries: 0, st: 'idle', lag: null, retryAt: 0, pingT: null, last: 0, reqId: 0, streams: null });

// 지연: 거래소가 메시지에 찍은 시각과 받은 시각의 차이(휴대폰 시계 기준). 튀는 값을 줄이려고 평균을 냄
function lagSample(S, ms) {
  S.last = Date.now();
  if (!(ms > -5000 && ms < 60000)) return;
  ms = Math.max(0, ms);
  S.lag = S.lag == null ? ms : S.lag * 0.8 + ms * 0.2;
}

function connectOne(name) {
  const S = sockets[name];
  clearTimeout(S.timer);
  clearInterval(S.pingT);
  if (S.ws) { S.ws.onclose = null; S.ws.onerror = null; S.ws.close(); S.ws = null; }
  const url = S.url();
  if (!url) { S.st = 'idle'; renderStatus(); return; }
  if (!navigator.onLine) { S.st = 'offline'; renderStatus(); return; }
  S.st = 'connecting'; S.lag = null;
  renderStatus();
  try { S.ws = new WebSocket(url); } catch { return retryOne(name); }
  S.ws.binaryType = 'blob';
  S.ws.onopen = () => {
    S.tries = 0; S.st = 'live'; S.last = S.raw = Date.now();
    S.hello(S.ws);
    S.streams = S.list ? S.list() : null;
    // 끊긴 사이의 체결은 다시 오지 않으므로 봉을 새로 받아 빈틈을 채움
    if (S.drop) { S.drop = false; refill(name); }
    S.opened = true;
    if (S.ping) S.pingT = setInterval(() => { try { S.ping(S.ws); } catch {} }, 60000);
    renderStatus();
  };
  S.ws.onmessage = async e => {
    S.raw = Date.now(); // 무엇이든 받으면 살아 있는 연결
    let m;
    try { m = JSON.parse(typeof e.data === 'string' ? e.data : await e.data.text()); } catch { return; }
    S.onMsg(m, S);
  };
  S.ws.onclose = () => retryOne(name);
  S.ws.onerror = () => S.ws && S.ws.close();
}
function retryOne(name) {
  const S = sockets[name];
  if (S.opened) S.drop = true;
  clearInterval(S.pingT);
  clearTimeout(S.timer);
  if (!navigator.onLine) { S.st = 'offline'; renderStatus(); return; }
  const wait = Math.min(30000, 1000 * 2 ** S.tries++);
  S.st = 'retry'; S.retryAt = Date.now() + wait;
  renderStatus();
  S.timer = setTimeout(() => connectOne(name), wait);
}
function refill(name) {
  if (exOf(state.market) === name && !$('vChart').hidden && state.candles.length && !state.loading) { state.view = captureView(chart, state.candles); loadCandles(); }
  if (multiOpen()) mLoadAll(true);
}
// 구독 내용이 바뀐 소켓만 다시 연결
const sigOf = name => (sockets[name].url() || '') + '|' + watched(name).join(',') + '|' + (exOf(state.market) === name ? state.market : '') + (bookOn(name) ? '|book' : '');
function connect(force) {
  for (const name of Object.keys(sockets)) {
    const S = sockets[name], sig = sigOf(name);
    if (!force && S.sig === sig && S.ws && S.ws.readyState <= 1) continue;
    S.sig = sig;
    // 이미 열린 연결이면 끊지 않고 구독만 바꿈(다시 연결하는 0.3~1초를 아낌)
    if (!force && S.ws && S.ws.readyState === 1 && S.url() && S.resub) { try { S.resub(S); continue; } catch {} }
    connectOne(name);
  }
}
let subTimer = null;
function resubscribe() {
  clearTimeout(subTimer);
  subTimer = setTimeout(() => connect(), 60);
}

// ---------- 연결 상태 표시 ----------
const ST_TEXT = { connecting: '연결 중', live: '실시간', retry: '재연결', offline: '오프라인' };
function renderStatus() {
  const chips = Object.entries(sockets).filter(([, S]) => S.st !== 'idle').map(([name, S]) => {
    let detail = ST_TEXT[S.st];
    if (S.st === 'live') {
      // 15초 넘게 아무것도 안 오면 조용한 상태로 표시
      if (Date.now() - S.last > 15000) detail = '대기';
      else if (S.lag != null) detail += ' ' + (S.lag < 1000 ? (S.lag / 1000).toFixed(2) : (S.lag / 1000).toFixed(1)) + '초';
    } else if (S.st === 'retry') {
      detail += ' ' + Math.max(0, Math.ceil((S.retryAt - Date.now()) / 1000)) + '초 뒤';
    }
    const title = S.st === 'live' ? '숫자는 거래소 시각과 받은 시각의 차이예요(휴대폰 시계 기준)' : '눌러서 지금 다시 연결';
    const short = S.st === 'live' && detail !== '대기' ? '' : `<b>${detail}</b>`;
    return `<button class="chip st-${S.st}" data-sock="${name}" title="${title} · ${detail}"><i aria-hidden="true"></i>${EX[name].label}${short}</button>`;
  });
  if (proxyBase) chips.push(proxyDown
    ? '<button class="chip st-retry" data-proxy="1" title="중계 서버에 연결하지 못해 업비트에 직접 요청하고 있어요. 누르면 바로 다시 연결해요"><i aria-hidden="true"></i>중계<b>끊김</b></button>'
    : '<button class="chip st-live" data-proxy="1" title="업비트 차트를 Cloudflare 중계 서버로 받고 있어요"><i aria-hidden="true"></i>중계</button>');
  const html = navigator.onLine ? chips.join('') : '<span class="chip st-offline"><i aria-hidden="true"></i>인터넷 연결이 끊겼어요</span>';
  if ($('status').innerHTML !== html) $('status').innerHTML = html;
  // 전부 정상이면 줄을 통째로 숨겨 목록을 더 보이게(문제 있을 때만 나타남)
  const allOk = navigator.onLine && Object.values(sockets).every(S => S.st === 'idle' || S.st === 'live') && !(proxyBase && proxyDown); // 잠깐 조용한 것(대기)은 문제로 보지 않음
  $('status').hidden = allOk;
  $('brand').classList.toggle('live', allOk);
  $('brand').title = allOk ? '실시간 연결됨' : '';
  // 차트 화면: 보고 있는 종목의 거래소 연결만 작은 점으로
  const S = sockets[exOf(state.market)];
  let mini = '';
  if (!navigator.onLine) mini = '<span class="chip st-offline mini"><i></i><b>오프라인</b></span>';
  else if (S.st !== 'idle') {
    let t = ST_TEXT[S.st];
    if (S.st === 'live' && S.lag != null && Date.now() - S.last <= 15000) t = (S.lag / 1000).toFixed(S.lag < 1000 ? 2 : 1) + '초';
    else if (S.st === 'live') t = '실시간';
    // 업비트는 마지막 체결이 언제였는지를 보여 줌(거래가 없어서 안 움직이는 건지 알 수 있게)
    const tt = state.tickers[state.market]?.tt;
    if (S.st === 'live' && tt) t = '체결 ' + agoText(Math.max(0, (Date.now() - tt) / 1000));
    mini = `<span class="chip st-${S.st} mini" title="실시간 연결 상태"><i aria-hidden="true"></i><b>${t}</b></span>`;
  }
  if ($('liveMini').innerHTML !== mini) $('liveMini').innerHTML = mini;
}
setInterval(renderStatus, 1000);
$('status').addEventListener('click', e => {
  if (e.target.closest('button[data-proxy]')) {
    if (!proxyDown) { openSettings(); return; }
    showToast('중계 서버에 다시 연결하는 중…', 2000); pxN = 0;
    proxyProbe().then(ok => showToast(ok ? '중계 서버에 다시 연결했어요' : '아직 연결되지 않아요. 계속 다시 시도할게요', 3000));
    return;
  }
  const b = e.target.closest('button[data-sock]');
  if (!b) return;
  const S = sockets[b.dataset.sock];
  if (S.st !== 'live') { S.tries = 0; connectOne(b.dataset.sock); }
});
addEventListener('online', () => { connect(true); loadTickers([...favs(), state.market]); });
addEventListener('offline', () => { for (const S of Object.values(sockets)) if (S.st !== 'idle') S.st = 'offline'; renderStatus(); });
// 다른 앱에 갔다 오면: 휴대폰이 연결을 몰래 멈춰 두는 경우가 있어서(겉으로는 열려 있음)
// 잠깐 이상 숨겨져 있었으면 연결을 새로 하고, 그동안 지나간 봉을 다시 받아 채움
let hiddenAt = 0;
function catchUp(force) {
  loadTickers([...favs(), state.market]);
  if (!$('vChart').hidden && state.candles.length) { state.view = captureView(chart, state.candles); loadCandles(); }
  if (multiOpen()) mLoadAll(true);
  for (const [name, S] of Object.entries(sockets)) {
    if (!S.url()) continue;
    if (force || !S.ws || S.ws.readyState > 1 || Date.now() - (S.raw || 0) > 15000) { S.tries = 0; connectOne(name); }
  }
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') { hiddenAt = Date.now(); ccSave(ccKey(), state.candles); return; }
  const away = hiddenAt ? Date.now() - hiddenAt : 0;
  const dead = Object.values(sockets).some(s => s.url() && (!s.ws || s.ws.readyState > 1));
  if (dead || away > 3000) catchUp(away > 20000);
});
// 켜 둔 채로도: 연결은 열려 있는데 75초 넘게 아무것도 안 오면(업비트는 60초마다 PING에 답함) 다시 연결.
// 차트를 볼 때는 호가가 계속 들어와야 하므로 20초만 조용해도 멈춘 것으로 봄
setInterval(() => {
  if (document.visibilityState !== 'visible' || !navigator.onLine) return;
  for (const [name, S] of Object.entries(sockets)) {
    if (S.st === 'live' && S.ws && S.ws.readyState === 1 && Date.now() - (S.raw || 0) > (bookOn(name) && book.code === state.market ? 20000 : 75000)) { S.tries = 0; S.drop = true; connectOne(name); }
  }
}, 5000);

// ---------- 차트 화면 ----------
function showMsg(text, withRetry) {
  const box = $('msg');
  box.hidden = false;
  box.innerHTML = `<p>${esc(text)}</p>` + (withRetry ? '<button id="retry">다시 시도</button>' : '');
  if (withRetry) $('retry').onclick = () => { loadCandles(); loadTickers([state.market]); connect(true); };
}
const hideMsg = () => { $('msg').hidden = true; };
let toastT = null;
const TOAST_HOME = $('toast').parentElement;
function showToast(text, ms) {
  // 창(주문 창 등)이 열려 있으면 그 위에 보이도록 창 안으로 옮김
  const host = [...document.querySelectorAll('dialog[open]')].pop() || ($('vWatch').hidden || (isPc() && !$('vChart').hidden) ? TOAST_HOME : $('vWatch'));
  if ($('toast').parentElement !== host) host.appendChild($('toast'));
  $('toast').textContent = text;
  $('toast').hidden = false;
  clearTimeout(toastT);
  if (ms) toastT = setTimeout(hideToast, ms);
}
function hideToast() { $('toast').hidden = true; }

function renderHeader() {
  const code = state.market;
  $('name').textContent = exOf(code) === 'binance' ? labelOf(code) : nameOf(code);
  $('code').textContent = exOf(code) === 'binance' ? '바이낸스 USDT 무기한 선물' : labelOf(code) + '/KRW · 업비트';
  renderStar();
  renderFlagBar();
}
function renderTF() {
  $('tf').innerHTML = tfButtons();
}
// 간격 고르기 창
function openTfPick() {
  let d = $('tfDlg');
  if (!d) {
    d = document.createElement('dialog');
    d.id = 'tfDlg'; d.className = 'dlg tfdlg';
    document.body.appendChild(d);
    d.addEventListener('change', () => {
      const on = [...d.querySelectorAll('input:checked')].map(x => x.value);
      if (!on.length) { showToast('하나 이상 골라 주세요', 1800); d.querySelector(`input[value="${state.tf.id}"]`).checked = true; return; }
      store.set('tfShow', JSON.stringify(on));
      renderTF(); if (typeof renderMTF === 'function') renderMTF();
    });
    d.addEventListener('click', e => { if (e.target.closest('[data-tfclose]') || e.target === d) d.close(); });
  }
  const shown = tfShown();
  d.innerHTML = `<div class="dlghead"><b>보일 간격 고르기</b><button class="close" data-tfclose="1">닫기</button></div>
    <div class="tfpick">${TF.map(t => `<label><input type="checkbox" value="${t.id}" ${shown.includes(t.id) ? 'checked' : ''}><span>${t.label}</span></label>`).join('')}</div>
    <p class="hint2">고른 간격만 차트 위 버튼으로 보여요. 여러 차트 화면도 같아요.</p>`;
  d.showModal();
}
$('tf').addEventListener('click', e => {
  if (e.target.closest('[data-tfedit]')) { openTfPick(); return; }
  const b = e.target.closest('button[data-tf]');
  if (!b || b.dataset.tf === state.tf.id) return;
  state.view = captureView(chart, state.candles);
  ccSave(ccKey(), state.candles);
  state.tf = TF.find(t => t.id === b.dataset.tf);
  store.set('tf', state.tf.id);
  renderTF();
  loadCandles();
  if (exOf(state.market) === 'binance') resubscribe(); // 봉 간격별 스트림을 다시 구독
});

function resetPriceScales() {
  try { chart.panes().forEach(pn => { try { pn.priceScale('right').applyOptions({ autoScale: true }); } catch {} }); } catch {}
  try { chart.priceScale('right').applyOptions({ autoScale: true }); } catch {}
}
function select(code) {
  if (code === state.market && state.candles.length) return;
  if (!$('vChart').hidden && state.candles.length) state.view = captureView(chart, state.candles);
  ccSave(ccKey(), state.candles);
  state.market = code;
  store.set('market', code);
  state.candles = [];
  renderHeader();
  ['price', 'chg', 'hi', 'lo', 'vol'].forEach(id => { $(id).textContent = '-'; });
  if (state.tickers[code]) applyTicker(state.tickers[code]);
  drawLoad(); paperLines(); paperBar();
  // 가격 축을 손으로 끌어 늘려 두면 자동 맞춤이 꺼지는데, 종목을 바꾸면 다시 켬(이전 종목 가격대에 고정되는 문제)
  resetPriceScales();
  // 차트 화면이 아직 숨겨져 있으면 route()가 보이는 순간 불러옴
  if (!$('vChart').hidden) loadCandles();
  pcMark();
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
  $('hint').textContent = M.picking ? '이름을 누르면 여러 차트 화면 맨 아래에 차트가 추가돼요.' : `${folder().look ? 'SUBRO 폴더는 운영자만 바꿀 수 있어요. ' : ''}별을 누르면 '${starFolder().name}' 폴더에 추가·삭제돼요. 이름을 누르면 차트가 열려요.`;
  const rows = Object.values(state.markets)
    .filter(m => m.ex === ex)
    .filter(m => !q || m.name.toLowerCase().includes(q) || m.code.toLowerCase().includes(q) || m.en.toLowerCase().includes(q) || tagsOf(m.code).some(k => TAG_INFO[k][0].toLowerCase().split('·').includes(q)))
    // 심볼이 정확히 같은 것 → 이름·심볼이 검색어로 시작하는 것 → 거래대금 순
    .map(m => [m, !q ? 2 : (m.label.toLowerCase() === q || m.name.toLowerCase() === q) ? 0 : (m.label.toLowerCase().startsWith(q) || m.name.toLowerCase().startsWith(q) || m.en.toLowerCase().startsWith(q)) ? 1 : 2])
    .sort((a, b) => a[1] - b[1] || (state.tickers[b[0].code]?.turnover || 0) - (state.tickers[a[0].code]?.turnover || 0))
    .map(x => x[0]);
  if (!marketsLoaded[ex]) { $('list').innerHTML = '<li class="note">종목을 불러오는 중…</li>'; return; }
  $('list').innerHTML = rows.length ? rows.slice(0, 300).map(m => {
    const t = state.tickers[m.code];
    const on = starFolder().items.includes(m.code);
    const right = t ? `<span class="${cls(t.rate)}" style="text-align:right">${fmtP(m.code, t.price)}<br><small class="${cls(t.rate)}">${pctT(t)}</small></span>` : '';
    const left = ex === 'binance'
      ? `<span>${esc(m.label)}<br><small>${esc(m.name)}</small></span>`
      : `<span>${esc(m.name)}<br><small>${esc(m.label)}/KRW</small> <i class="tagx">${tagText(m.code, 2)}</i> ${flagBadge(m.code)}</span>`;
    return `<li>
      <button class="open" data-code="${esc(m.code)}">${left}${right}</button>
      <button class="star" data-star="${esc(m.code)}" aria-pressed="${on}" aria-label="${esc(m.label)} ${on ? '폴더에서 빼기' : '폴더에 추가'}">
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
$('add').addEventListener('click', () => shrAsk(openSearch));
$('add2').addEventListener('click', () => shrAsk(openSearch));
$('exTabs').addEventListener('click', e => {
  const b = e.target.closest('button[data-ex]');
  if (b) showEx(b.dataset.ex);
});
$('q').addEventListener('input', renderList);
$('list').addEventListener('click', e => {
  const s = e.target.closest('button[data-star]');
  if (s) {
    toggleFav(s.dataset.star);
    s.setAttribute('aria-pressed', String(starFolder().items.includes(s.dataset.star)));
    return;
  }
  const b = e.target.closest('button.open');
  if (!b) return;
  const adding = M.picking;
  $('dlg').close();
  if (adding) { addMulti(b.dataset.code); return; }
  location.hash = 'chart';
  select(b.dataset.code);
});

// ---------- PWA: 설치 안내, 서비스 워커 ----------
const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
let deferred = null;
window.addEventListener('beforeinstallprompt', e => {
  e.preventDefault();
  deferred = e;
  $('install').hidden = false;
});
$('install').addEventListener('click', async () => {
  if (!deferred) { location.href = 'download/'; return; }
  deferred.prompt();
  await deferred.userChoice.catch(() => {});
  deferred = null;
  $('install').hidden = true;
});
// 브라우저로 열었을 때만 설치 안내 띠를 보여 줌
// 닫으면 3일 동안 숨겼다가 다시 보여 줌(설정 창에서는 언제든 설치 가능)
const barOff = +store.get('installBarOff', '0') || 0;
// 설치한 앱으로 한 번이라도 열었거나 설치를 마쳤으면, 브라우저로 열어도 안내 띠를 숨김
if (standalone) store.set('installed', '1');
addEventListener('appinstalled', () => { store.set('installed', '1'); $('installBar').hidden = true; $('install').hidden = true; });
$('installBar').hidden = standalone || store.get('installed', '') === '1' || Date.now() - barOff < 3 * 86400e3;
$('installBarClose').addEventListener('click', () => { store.set('installBarOff', String(Date.now())); $('installBar').hidden = true; });
$('setInstall').hidden = standalone;
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  // 새 버전이 올라오면 알아서 바꿔 끼우고 화면을 한 번 새로고침(앱을 다시 열지 않아도 됨)
  const hadCtl = !!navigator.serviceWorker.controller;
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadCtl || reloaded) return;
    reloaded = true;
    // 주문 창 같은 걸 쓰는 중이면 닫힐 때까지 미룸
    const go = () => (document.querySelector('dialog[open]') ? setTimeout(go, 3000) : location.reload());
    go();
  });
  // 설정 창에 지금 버전 표시(서비스 워커 캐시 이름)
  navigator.serviceWorker.register('sw.js').then(reg => {
    const check = () => reg.update().catch(() => {});
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check(); });
    setInterval(check, 30 * 60 * 1000);
  }).catch(() => {});
}

// ---------- 왼쪽 위 지표 값 접기·펼치기 ----------
function setLegendOpen(open) {
  $('legBtn').setAttribute('aria-expanded', String(open));
  $('legBtn').setAttribute('aria-label', open ? '지표 값 접기' : '지표 값 펼치기');
  $('legend').hidden = !open;
  store.set('legend', open ? '1' : '0');
  candleS.priceScale().applyOptions({ scaleMargins: mainMargins() });
}
setLegendOpen(store.get('legend', '1') !== '0');
$('legBtn').addEventListener('click', () => setLegendOpen($('legend').hidden));

// ---------- 설정: 중계 서버 ----------
function openSettings() {
  $('proxyIn').value = proxyBase;
  $('proxyMsg').textContent = proxyBase ? (proxyDown ? '지금은 중계 서버에 연결하지 못해 직접 요청하고 있어요.' : '중계 서버를 쓰고 있어요.') : '비어 있으면 업비트에 직접 요청해요(10초에 1번).';
  $('proxyMsg').className = 'pmsg';
  $('setDlg').showModal();
}
async function testProxy(base) {
  const res = await fetch(base + '/v1/candles/minutes/1?market=KRW-BTC&count=1', { headers: { accept: 'application/json' } });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const d = await res.json();
  if (!Array.isArray(d) || !d[0]?.trade_price) throw new Error('응답 형식이 달라요');
  return d[0].trade_price;
}
$('settings').addEventListener('click', openSettings);
$('setClose').addEventListener('click', () => $('setDlg').close());
// 관심종목 줄 표시 항목
document.querySelectorAll('#rowOpts input[data-opt]').forEach(i => {
  i.checked = rowOpt(i.dataset.opt);
  i.addEventListener('change', () => { setRowOpt(i.dataset.opt, i.checked); renderWatch(); loadPremium(); loadMacro(); loadMacroX(); renderMacro(); resubscribe(); });
});
$('proxySave').addEventListener('click', async () => {
  const v = $('proxyIn').value.trim().replace(/\/+$/, '');
  const msg = $('proxyMsg');
  if (v && !/^https:\/\/[^\s/]+(\/[^\s]*)?$/.test(v)) { msg.textContent = 'https:// 로 시작하는 주소를 넣어 주세요.'; msg.className = 'pmsg bad'; return; }
  if (v) {
    msg.textContent = '연결을 확인하는 중…'; msg.className = 'pmsg';
    try {
      const p = await testProxy(v);
      msg.textContent = `연결됐어요. 비트코인 ${fmt(p, 0)}원`; msg.className = 'pmsg ok';
    } catch (e) {
      msg.textContent = `중계 서버에 연결하지 못했어요 (${e.message}). 주소와 배포 상태를 확인해 주세요.`; msg.className = 'pmsg bad';
      return;
    }
  } else {
    msg.textContent = '중계 서버를 끄고 업비트에 직접 요청해요.'; msg.className = 'pmsg';
  }
  proxyBase = v; proxyDown = false;
  store.set('proxy', v);
  renderStatus();
});

// ---------- 관심종목 줄에 더 보여 주기: 미니 차트, 거래대금, 김프·펀딩비, 신호 뱃지 ----------
// 설정에서 하나씩 켜고 끌 수 있음(기본은 모두 켜짐)
function rowOpt(k) {
  let o = {};
  try { o = JSON.parse(store.get('rowOpts', '{}')) || {}; } catch {}
  return o[k] !== false;
}
function setRowOpt(k, v) {
  let o = {};
  try { o = JSON.parse(store.get('rowOpts', '{}')) || {}; } catch {}
  o[k] = v;
  store.set('rowOpts', JSON.stringify(o));
}

// 기기에 저장된(미리 받아 둔) 봉: 지금 차트 간격 기준
function rowCandles(code) {
  if (code === state.market && state.candles.length) return state.candles;
  return ccLoad(`cc:${code}|${state.tf.id}`);
}

// 미니 차트: 최근 60봉 종가 + 지금 가격
function sparkCell(code) {
  if (!rowOpt('spark')) return '';
  const cs = rowCandles(code);
  if (!cs || cs.length < 5) return '<span class="spark" aria-hidden="true"></span>';
  const v = cs.slice(-60).map(c => c.close);
  const t = state.tickers[code];
  if (t && t.price) v[v.length - 1] = t.price;
  const W = 56, H = 26, lo = Math.min(...v), hi = Math.max(...v), r = hi - lo || 1;
  const pts = v.map((y, i) => `${(i / (v.length - 1) * W).toFixed(1)},${(H - 2 - (y - lo) / r * (H - 4)).toFixed(1)}`).join(' ');
  const col = v[v.length - 1] >= v[0] ? UP : DOWN;
  return `<span class="spark" aria-hidden="true"><svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><polyline points="${pts}" fill="none" stroke="${col}" stroke-width="1.5" stroke-linejoin="round"/></svg></span>`;
}

// 신호 뱃지(봉이 닫힌 것만 봄): My Cloud SR 최근 신호, RSI 과매수·과매도, 거래량 급증
const sigCache = new Map(); // code → { key, html }
function badgeHtml(code) {
  return holdBadge(code) + trackBadge(code) + flagBadge(code) + dgaSig(code) + pickBadge(code) + paperBadge(code) + sigBadge(code);
}
function sigBadge(code) {
  if (!rowOpt('badge')) return '';
  const cs = rowCandles(code);
  if (!cs || cs.length < 30) return '';
  const key = state.tf.id + ':' + cs.length + ':' + cs[cs.length - 1].time;
  const hit = sigCache.get(code);
  if (hit && hit.key === key) return hit.html;
  const done = cs.slice(0, -1), n = done.length, out = [];
  try {
    const r = cloudSR(done), last = r.marks.filter(m => m.t === 'L' || m.t === 'S').pop();
    // 방금 닫힌 봉에서 나온 신호만(예전엔 최근 3봉이라 너무 자주 보였음)
    if (last && last.i >= n - 1) out.push(last.t === 'L' ? `<i class="bd long" title="My Cloud SR 롱 신호(${state.tf.label} 봉)">${state.tf.label} SR▲</i>` : `<i class="bd short" title="My Cloud SR 숏 신호(${state.tf.label} 봉)">${state.tf.label} SR▼</i>`);
  } catch {}
  const rs = rsi(done.map(c => c.close), 14)[n - 1];
  if (rs != null && rs <= 30) out.push(`<i class="bd low">RSI ${Math.round(rs)}</i>`);
  else if (rs != null && rs >= 70) out.push(`<i class="bd high">RSI ${Math.round(rs)}</i>`);
  if (n > 21) {
    const avg = done.slice(n - 21, n - 1).reduce((s, c) => s + c.volume, 0) / 20, k = avg ? done[n - 1].volume / avg : 0;
    if (k >= 3) {
      // 그 봉이 오른 봉인지 내린 봉인지(시가=종가면 화살표 없음)
      const b = done[n - 1], d = Math.sign(b.close - b.open);
      const ar = d > 0 ? '<b class="up">▲</b>' : d < 0 ? '<b class="down">▼</b>' : '';
      out.push(`<i class="bd vol" title="방금 닫힌 ${state.tf.label} 봉의 거래량이 앞 20봉 평균의 ${Math.floor(k)}배${d > 0 ? ', 오른 봉' : d < 0 ? ', 내린 봉' : ''}">${state.tf.label} 거래량×${Math.floor(k)}${ar}</i>`);
    }
  }
  const html = out.join('');
  sigCache.set(code, { key, html });
  return html;
}

// 바이낸스 선물 전체 표시가·펀딩비(요청 1번에 전 종목) → 바이낸스 줄은 펀딩비, 업비트 줄은 김프 계산에 씀
const prem = { at: 0, map: {} };
async function loadPremium() {
  if (!(rowOpt('kimp') || rowOpt('turnover') || rowOpt('macro')) || !navigator.onLine) return;
  if (Date.now() - prem.at < 50000) return;
  prem.at = Date.now();
  try {
    const rows = await getJSON(`${BINANCE}/premiumIndex`);
    const map = {};
    for (const r of rows) map[r.symbol] = { mark: +r.markPrice, fund: +r.lastFundingRate };
    prem.map = map;
    favs().forEach(c => updateRow(c));
    renderMacro();
    futScan();
  } catch { prem.at = 0; }
}
setInterval(() => { if (!$('vWatch').hidden && document.visibilityState === 'visible') loadPremium(); }, 60000);

// 김프: 업비트 원화 가격 ÷ (바이낸스 달러 가격 × 업비트 USDT 원화 가격) − 1
function kimpOf(code) {
  const t = state.tickers[code], u = state.tickers['KRW-USDT'], p = prem.map[labelOf(code) + 'USDT'];
  if (!t || !u || !p || !p.mark || !u.price) return null;
  return t.price / (p.mark * u.price) - 1;
}
function extraLine(code) {
  const t = state.tickers[code], parts = [];
  if (rowOpt('turnover') && t && t.turnover) parts.push(`<span class="tv">${fmtTurnover(code, t.turnover)}</span>`);
  if (rowOpt('kimp')) {
    if (exOf(code) === 'binance') {
      const p = prem.map[code.slice(3)];
      if (p && Number.isFinite(p.fund)) parts.push(`<span class="${p.fund >= 0 ? 'up' : 'down'}" title="펀딩비">펀딩 ${(p.fund * 100).toFixed(3)}%</span>`);
    } else if (code !== 'KRW-USDT') {
      const k = kimpOf(code);
      if (k != null && Math.abs(k) < 0.5) parts.push(`<span class="${k >= 0 ? 'up' : 'down'}" title="김치 프리미엄">김프 ${k >= 0 ? '+' : ''}${(k * 100).toFixed(1)}%</span>`);
    }
  }
  return parts.length ? `<small class="ex">${parts.join('')}</small>` : '';
}


// ---------- 비트코인 큰 흐름(관심종목 맨 위) ----------
// 바이낸스 BTCUSDT 일봉(달러) 기준. 바이낸스를 못 받으면 업비트 원화로 대신함
const MC_DAY = 86400;
let mc = null, mcBusy = false, mcTry = 0, mcTimer = null;
try { mc = JSON.parse(store.get('macro', 'null')); if (!mc || !Array.isArray(mc.rows) || mc.rows.length < 60) mc = null; } catch { mc = null; }
const mcToday = () => Math.floor(Date.now() / 1000 / MC_DAY) * MC_DAY;
const mcMoney = v => (mc.src === 'usd' ? '$' + Math.round(v).toLocaleString('en-US') : Math.round(v).toLocaleString('ko-KR') + '원');
async function loadMacro() {
  if (!rowOpt('macro') || mcBusy || !navigator.onLine || Date.now() - mcTry < 60000) return;
  if (mc && mc.day === mcToday() && Date.now() - mc.at < (mc.src === 'usd' ? 3600e3 : 600e3)) return;
  mcBusy = true; mcTry = Date.now();
  const tf = TF.find(t => t.id === '1d');
  const save = (src, rows) => {
    if (rows.length < 22) return; // 빈 값을 하루 동안 저장해 두지 않게
    mc = { src, at: Date.now(), day: mcToday(), rows: rows.map(r => [r.t, r.high, r.close]) };
    store.set('macro', JSON.stringify(mc));
  };
  try { save('usd', await EX.binance.candles('BN:BTCUSDT', tf)); }
  catch {
    // 달러로 받아 둔 게 하루 안쪽이면 그대로 쓰고, 없으면 업비트로
    if (!(mc && mc.src === 'usd' && Date.now() - mc.at < MC_DAY * 1000)) {
      try {
        let rows = await EX.upbit.candles('KRW-BTC', tf);
        // 업비트는 한 번에 200개라, 요청 제한이 넉넉한 중계 서버를 쓸 때만 더 받음
        for (let k = 0; k < 2 && proxyBase && !proxyDown && rows.length; k++) rows = [...await EX.upbit.candles('KRW-BTC', tf, rows[0].t), ...rows];
        save('krw', rows);
      } catch {}
    }
  }
  mcBusy = false;
  renderMacro();
}
// 공포·탐욕 지수(하루 한 번 바뀜)와 비트코인 도미넌스. 하나가 안 받아져도 나머지는 그대로 보임
let mx = {};
try { mx = JSON.parse(store.get('macroX', '{}')) || {}; } catch { mx = {}; }
const mxTry = { fng: 0, dom: 0 };
const FNG_KO = { 'Extreme Fear': '극단적 공포', Fear: '공포', Neutral: '중립', Greed: '탐욕', 'Extreme Greed': '극단적 탐욕' };
const okPct = v => Number.isFinite(v) && v > 0 && v <= 100;
async function loadMacroX() {
  if (!rowOpt('macro') || !navigator.onLine) return;
  const due = (k, ms) => Date.now() - (mx[k]?.at || 0) > ms && Date.now() - mxTry[k] > 60000 && (mxTry[k] = Date.now());
  const jobs = [];
  if (due('fng', 3600e3)) jobs.push((async () => {
    const d = (await getJSON('https://api.alternative.me/fng/?limit=8')).data;
    const v = +d[0].value;
    if (!(v >= 0 && v <= 100)) throw new Error('fng');
    mx.fng = { at: Date.now(), v, w: FNG_KO[d[0].value_classification] || '', prev: d[1] ? +d[1].value : null, week: d[7] ? +d[7].value : null };
  })());
  if (due('dom', 600e3)) jobs.push((async () => {
    let v = null;
    try { v = +(await getJSON('https://api.coingecko.com/api/v3/global')).data.market_cap_percentage.btc; } catch {}
    let src = 'CoinGecko';
    // 두 곳은 계산법이 달라 2%p쯤 차이 남. 하루 안에 받은 CoinGecko 값이 있으면 그대로 두고 1분 뒤 다시 시도
    if (!okPct(v) && mx.dom && mx.dom.src === 'CoinGecko' && Date.now() - mx.dom.at < MC_DAY * 1000) return;
    if (!okPct(v)) { v = +(await getJSON('https://api.coinpaprika.com/v1/global')).bitcoin_dominance_percentage; src = 'CoinPaprika'; }
    if (!okPct(v)) throw new Error('dom');
    // 어제 값은 주지 않아서, 이 휴대폰에서 날마다 받은 값을 모아 비교(출처가 같을 때만)
    const day = mcToday(), old = mx.dom && Array.isArray(mx.dom.h) ? mx.dom.h.filter(x => x[0] !== day && x[0] > day - 10 * MC_DAY) : [];
    mx.dom = { at: Date.now(), v, src, h: [...old, [day, v, src]] };
  })());
  if (!jobs.length) return;
  await Promise.allSettled(jobs);
  store.set('macroX', JSON.stringify(mx));
  renderMacro();
}
// 며칠째인지는 마감된 봉으로만 셈(장중에 선을 잠깐 넘나들어도 날짜가 흔들리지 않게)
function macroCalc() {
  const today = mcToday(), done = mc.rows.filter(r => r[0] < today), cur = mc.rows.find(r => r[0] >= today);
  const t = state.tickers[mc.src === 'usd' ? 'BN:BTCUSDT' : 'KRW-BTC'];
  const price = (t && t.price) || (cur || done[done.length - 1])[2];
  const dc = done.map(r => r[2]), live = [...dc, price];
  const line = n => {
    if (live.length < n + 1) return null;
    const m = sma(dc, n), sides = [];
    m.forEach((v, i) => { if (v != null) sides.push(dc[i] > v); });
    const up = sides[sides.length - 1], runs = [];
    let len = 1;
    for (let i = 1; i < sides.length; i++) { if (sides[i] === sides[i - 1]) len++; else { runs.push([sides[i - 1], len]); len = 1; } }
    // 맨 앞 구간은 시작을 모르고, 지금 구간은 안 끝나서 비교에서 뺌
    const past = runs.slice(1).filter(r => r[0] === up).map(r => r[1]).sort((a, b) => a - b);
    const now = sma(live, n)[live.length - 1];
    return { n, now, up, days: len, more: !runs.length, gap: price / now - 1, cross: (price > now) !== up, past };
  };
  const rs = rsi(live, 14), hi = Math.max(price, ...mc.rows.slice(-365).map(r => r[1]));
  const p = prem.map.BTCUSDT;
  return { price, a: line(20), b: line(50), c: line(200), rsi: rs[rs.length - 1], rsiPrev: rs[rs.length - 2], hi, dd: price / hi - 1, kimp: kimpOf('KRW-BTC'), fund: p && Number.isFinite(p.fund) ? p.fund : null, total: done.length };
}
function renderMacro() {
  const el = $('macro'), on = rowOpt('macro') && !!mc && mc.rows.length > 21; // 봉이 모자라면 MA20을 못 구함
  el.hidden = !on;
  if (!on) return;
  const d = macroCalc(), a = d.a, side = x => (x.up ? '위' : '아래');
  const mood = !d.c ? (a.up ? '단기 상승' : '단기 하락')
    : a.up ? (d.c.up ? '단기·장기 모두 상승' : '단기 반등 · 장기 하락') : (d.c.up ? '단기 조정 · 장기 상승' : '단기·장기 모두 하락');
  const days = x => `${side(x)} ${x.days}일${x.more ? ' 이상' : '째'}`;
  const cross = x => (x.cross ? `<em class="mccr">오늘 ${x.up ? '아래로 이탈' : '위로 돌파'} 중</em>` : '');
  // 일봉 RSI 방향: 어제 마감 값과 비교(0.5 안쪽 차이는 옆걸음)
  const rd = d.rsi == null || d.rsiPrev == null ? null : d.rsi - d.rsiPrev;
  const [ra, rw, rc] = rd == null ? ['', '', 'flat'] : rd > 0.5 ? ['▲', '오르는 중', 'up'] : rd < -0.5 ? ['▼', '내려가는 중', 'down'] : ['―', '옆걸음', 'flat'];
  const rz = d.rsi == null ? '' : d.rsi >= 70 ? '과매수' : d.rsi <= 30 ? '과매도' : '중립';
  const set = (id, h) => { if ($(id).innerHTML !== h) $(id).innerHTML = h; };
  set('mcSum', `<span><b>BTC ${mcMoney(d.price)}</b> <small>${mood}${d.rsi == null ? '' : ` · RSI ${Math.round(d.rsi)}<i class="${rc}">${ra}</i>`}</small></span>
    <span class="mc2">일봉 MA20 <b>${mcMoney(a.now)}</b> <b class="${a.up ? 'up' : 'down'}">${days(a)}</b> ${cross(a) || `<small>${pct(a.gap)}</small>`}</span>`);
  if ($('mcMore').hidden) return;
  const row = (x, name) => (x ? `<tr><th>MA${x.n}${x.n === 20 ? ' ' + qm('ma20') : ''}<small>${name}</small></th><td>${mcMoney(x.now)}</td><td class="${cls(x.gap)}">${pct(x.gap)}</td><td><b class="${x.up ? 'up' : 'down'}">${days(x)}</b>${cross(x)}</td></tr>` : '');
  const mid = a.past.length ? a.past[Math.floor(a.past.length / 2)] : null;
  const dir = (now, was, gap) => (was == null ? '' : now - was > gap ? ' <i class="up">▲</i>' : was - now > gap ? ' <i class="down">▼</i>' : ' <i class="flat">―</i>');
  // 이틀 넘게 지난 값은 지금 값처럼 보이지 않게 숨김
  const fresh = x => (x && Date.now() - x.at < 2 * MC_DAY * 1000 ? x : null);
  const f = fresh(mx.fng), dm = fresh(mx.dom);
  const dy = dm && (dm.h.find(x => x[0] === mcToday() - MC_DAY && x[2] === dm.src) || [])[1];
  const tile = (k, v, s, h) => `<div><small>${k} ${qm(h)}</small><b>${v}</b><small>${s}</small></div>`;
  set('mcMore', `<table><tbody>${row(a, '단기')}${row(d.b, '중기')}${row(d.c, '장기')}</tbody></table>
    ${mid ? `<p>MA20 ${side(a)}에 머문 기간은 보통 <b>${mid}일</b>, 가장 길게 <b>${a.past[a.past.length - 1]}일</b>이었어요. <small>최근 ${d.total}일 · ${a.past.length}번</small></p>` : ''}
    <div class="mcg">${tile('1년 고점 대비', pct(d.dd), mcMoney(d.hi), 'high1')}
    ${tile('일봉 RSI', d.rsi == null ? '-' : `${d.rsi.toFixed(1)} <i class="${rc}">${ra} ${rw}</i>`, rd == null ? rz : `${rz} · 어제 ${d.rsiPrev.toFixed(1)}`, 'rsi')}
    ${tile('김프', d.kimp == null ? '-' : pct(d.kimp), '업비트 · 바이낸스', 'kimp')}
    ${tile('펀딩비', d.fund == null ? '-' : (d.fund * 100).toFixed(3) + '%', d.fund == null ? '' : d.fund >= 0 ? '롱이 숏에 지급' : '숏이 롱에 지급', 'fund')}
    ${tile('공포·탐욕 지수', f ? `${f.v}${dir(f.v, f.prev, 0)} <i>${f.w}</i>` : '-', f ? [f.prev == null ? '' : `어제 ${f.prev}`, f.week == null ? '' : `지난주 ${f.week}`].filter(Boolean).join(' · ') : '받지 못했어요', 'fng')}
    ${tile('BTC 도미넌스', dm ? `${dm.v.toFixed(1)}%${dir(dm.v, dy, 0.05)}` : '-', dm ? (dy == null ? '전체 코인 중 비중' : `어제 ${dy.toFixed(1)}%`) : '받지 못했어요', 'dom')}</div>
    <p class="mcn">${mc.src === 'usd' ? '바이낸스 BTCUSDT' : '바이낸스를 받지 못해 업비트 원화'} 기준 · 날짜는 오전 9시에 마감된 봉으로 세요. 공포·탐욕은 alternative.me, 도미넌스는 ${dm ? dm.src : 'CoinGecko'} 값이에요. 매수·매도 신호가 아니에요.</p>`);
}
// 시세가 들어와도 1초에 한 번만 고침
function macroTick(code) {
  if (mcTimer || !mc || $('vWatch').hidden || !['BN:BTCUSDT', 'KRW-BTC', 'KRW-USDT'].includes(code)) return;
  mcTimer = setTimeout(() => { mcTimer = null; renderMacro(); }, 1000);
}
function macroOpen(open) {
  $('mcMore').hidden = !open;
  $('mcBtn').setAttribute('aria-expanded', String(open));
  store.set('macroOpen', open ? '1' : '0');
  renderMacro();
}
$('mcBtn').addEventListener('click', () => macroOpen($('mcMore').hidden));
setInterval(() => { if (!$('vWatch').hidden && document.visibilityState === 'visible') { loadMacro(); loadMacroX(); renderMacro(); } }, 60000);

// ---------- 업비트 유의·주의 표시 ----------
// 유의 = 거래 유의 종목(거래 지원이 끝날 수 있음), 주의 = 시장 경보 5가지. 신호 뱃지 설정과 상관없이 항상 보임
var FLAG = { map: {}, at: 0, busy: false };
const FLAG_KO = {
  PRICE_FLUCTUATIONS: ['급등락', '가격 급등락', '가격이 짧은 시간에 크게 오르내렸어요.'],
  TRADING_VOLUME_SOARING: ['거래량', '거래량 급등', '거래량이 평소보다 크게 늘었어요.'],
  DEPOSIT_AMOUNT_SOARING: ['입금', '입금량 급등', '업비트로 들어온 코인 양이 크게 늘었어요. 팔려는 물량일 수 있어요.'],
  GLOBAL_PRICE_DIFFERENCES: ['가격차', '가격 차이', '해외 거래소와 업비트의 가격 차이가 커요.'],
  CONCENTRATION_OF_SMALL_ACCOUNTS: ['소수계정', '소수 계정 거래 집중', '적은 수의 계정이 거래 대부분을 차지해요.'],
};
try { const f = JSON.parse(store.get('flags', 'null')); if (f && f.map && Date.now() - f.at < 86400e3) FLAG.map = f.map; } catch {}
async function loadFlags() {
  if (FLAG.busy || !navigator.onLine || Date.now() - FLAG.at < 600000) return;
  FLAG.busy = true;
  try {
    // 중계 서버가 이 목록을 1시간 저장해 두므로, 10분마다 바뀌는 값을 붙여 새로 받음
    const rows = await upbitFetch('/market/all?is_details=true&t=' + Math.floor(Date.now() / 600000));
    const map = {};
    for (const r of rows) {
      if (!r.market.startsWith('KRW-') || !r.market_event) continue;
      const c = Object.entries(r.market_event.caution || {}).filter(x => x[1]).map(x => x[0]);
      if (r.market_event.warning || c.length) map[r.market] = { w: !!r.market_event.warning, c };
    }
    FLAG.map = map; FLAG.at = Date.now();
    store.set('flags', JSON.stringify({ at: FLAG.at, map }));
    renderFlags();
  } catch { FLAG.at = Date.now() - 540000; } // 1분 뒤 다시
  FLAG.busy = false;
}
const flagShort = k => (FLAG_KO[k] ? FLAG_KO[k][0] : '기타');
function flagBadge(code) {
  const f = FLAG && FLAG.map[code], sup = futBadge(code) + (SUP ? supplyBadge(code) : '');
  if (!f) return sup;
  return (f.w ? '<i class="bd fwarn">유의</i>' : '') + (f.c.length ? `<i class="bd fcau">주의 ${f.c.map(flagShort).join('·')}</i>` : '') + sup;
}
function renderFlags() {
  renderFlagBar();
  if (!state.editing && !$('wl').querySelector('.dragging')) $('wl').querySelectorAll('li').forEach(li => { const b = li.querySelector('.bdg'); if (b) b.innerHTML = badgeHtml(li.dataset.code); });
  for (const [code, o] of M.charts) { const s = o.el.querySelector('.mflag'); if (s) s.innerHTML = flagBadge(code); }
  if ($('list').offsetParent) renderList();
}
// 차트 위 얇은 줄: 유의·주의, 락업 일정, 유통량. 누르면 자세히
function renderFlagBar() {
  const code = state.market, f = FLAG && FLAG.map[code], s = SUP && supOf(code), u = SUP && nextUnlock(code), el = $('flagBar');
  const head = f ? (f.w ? '유의 종목' : '주의') : '', out = [];
  if (f && f.c.length) out.push(f.c.map(k => (FLAG_KO[k] ? FLAG_KO[k][1] : '기타')).join(' · '));
  if (u) out.push(`락업 ${ddayTxt(dday(u.d))}${u.p ? ` (${u.p}%)` : unlPct(code, u) ? ` (${pctR(unlPct(code, u))})` : ''}`);
  if (s) out.push(`유통 ${pct0(s[0] / s[1])}${!tagsOf(code).length && s[0] / s[1] < 0.9995 ? ` · 묶인 물량 ${pct0(1 - s[0] / s[1])}` : ''}`);
  trackView();
  const tags = tagText(code, f ? 1 : 2);
  el.hidden = false;
  el.className = 'flagbar' + (f ? (f.w ? ' warn' : ' cau') : '');
  const h = `${head ? `<b>${head}</b>` : ''}${tags ? `<i class="tagx">${tags}</i>` : ''}${out.length || head || tags ? `<span>${out.join(' · ')}</span><em>뉴스·정보</em>` : '<span>뉴스·정보</span>'}`;
  if (el.innerHTML !== h) el.innerHTML = h;
}
$('flagBar').addEventListener('click', () => {
  const code = state.market, f = FLAG.map[code];
  $('flagTitle').textContent = `${exOf(code) === 'binance' ? labelOf(code) : nameOf(code)} · 소식과 정보`;
  $('flagBody').hidden = !f;
  $('flagBody').innerHTML = !f ? '' : (f.w ? '<li><b class="fw">업비트 거래 유의 종목</b><span>업비트가 투자에 주의가 필요하다고 지정했어요. 문제가 풀리지 않으면 거래 지원이 끝날(상장 폐지) 수 있어요. 이유와 일정은 업비트 공지를 꼭 확인하세요.</span></li>' : '')
    + f.c.map(k => { const x = FLAG_KO[k] || ['', '기타 주의', '업비트 앱에서 내용을 확인하세요.']; return `<li><b>업비트 주의 · ${x[1]}</b><span>${x[2]}</span></li>`; }).join('');
  $('tagBody').innerHTML = tagsHtml(code);
  $('supBody').innerHTML = supplyHtml(code);
  $('flagDlg').showModal();
});
$('flagDlg').addEventListener('click', e => { if (e.target === $('flagDlg') || e.target.closest('[data-flagclose]')) $('flagDlg').close(); });
setTimeout(loadFlags, 1200);
setInterval(() => { if (document.visibilityState === 'visible') loadFlags(); }, 60000);

// ---------- 오버행: 유통량 비율·유통량 증가·예전에 직접 적은 락업 일정 ----------
// 유통량은 CoinGecko(하루 한 번). 이름이 같은 다른 코인을 피하려고 업비트 가격과 맞는 것만 씀
var SUP = { map: {}, t: {}, h: [], busy: false, next: 0 };
var UNL = {}; // 코인 → [{ d: '2027-01-15', p: 2.5 }]
try { const s = JSON.parse(store.get('supply', 'null')); if (s && s.v === 3) { SUP.map = s.map; SUP.t = s.t || {}; } if (s && s.v >= 2) SUP.h = Array.isArray(s.h) ? s.h : []; } catch {}
try { UNL = JSON.parse(store.get('unlocks', '{}')) || {}; } catch {}
const supBase = code => baseOf(code).replace(/^1000+/, '');
const supOf = code => SUP.map[supBase(code)] || null; // [유통량, 지금 있는 전체 물량(소각분 제외), 최대 발행량(없으면 0)]
// CoinGecko는 한 번에 50개, 1분에 몇 번만 받아 줘서 보고 있는 코인·관심종목부터 나눠 받음(코인마다 하루 한 번)
async function loadSupply() {
  if (SUP.busy || !navigator.onLine || Date.now() < SUP.next) return;
  SUP.busy = true;
  SUP.next = Date.now() + 25000;
  try {
    await loadMarkets('upbit');
    const ms = {};
    for (const m of Object.values(state.markets)) if (m.ex === 'upbit' && m.code.startsWith('KRW-')) ms[m.base] = m.code;
    const now = Date.now(), first = [state.market, ...(folder().pick ? pkRaw().items : favs()), ...LOW.items, ...TRD.items, ...DVF.items, ...allFavs()].map(supBase);
    const need = [...new Set([...first, ...Object.keys(ms)])].filter(b => ms[b] && now - (SUP.t[b] || 0) > 86400e3).slice(0, 50);
    if (!need.length) { SUP.next = now + 600000; SUP.busy = false; return; }
    const tk = await upbitSnapshot([...need.map(b => ms[b]), ...(need.includes('USDT') ? [] : ['KRW-USDT'])]);
    const px = Object.fromEntries(tk.map(t => [t.code, t.price])), usdt = px['KRW-USDT'];
    if (!usdt) throw new Error('no usdt');
    const rows = await getJSON('https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&include_tokens=top&per_page=250&symbols=' + encodeURIComponent(need.join(',').toLowerCase()));
    if (!Array.isArray(rows)) throw new Error('bad');
    const day = Math.floor(now / 86400e3);
    let h = SUP.h.find(x => x[0] === day);
    SUP.h = SUP.h.filter(x => x[0] > day - 10);
    if (!h) SUP.h.push(h = [day, {}]);
    for (const b of need) {
      const usd = px[ms[b]] / usdt;
      let best = null, gap = 0.15; // 가격이 15% 넘게 다르면 이름만 같은 다른 코인으로 봄
      for (const r of rows) {
        if (String(r.symbol).toUpperCase() !== b || !(r.current_price > 0) || !(r.circulating_supply > 0)) continue;
        const g = Math.abs(r.current_price / usd - 1), max = r.max_supply || 0;
        // 최대 발행량이 아니라 지금 있는 물량이 기준. 최대 발행량으로 나누면 소각된 물량까지 '안 풀린 물량'으로 잡힘(폰즈는 33%가 소각)
        const tot = r.total_supply > 0 && r.circulating_supply <= r.total_supply * 1.02 ? r.total_supply : max;
        if (g < gap && tot > 0 && r.circulating_supply <= tot * 1.02) { gap = g; best = [+Math.min(r.circulating_supply, tot).toPrecision(7), +tot.toPrecision(7), +max.toPrecision(7)]; }
      }
      SUP.t[b] = now;
      if (best) { SUP.map[b] = best; h[1][b] = best[0]; } else delete SUP.map[b];
    }
    store.set('supply', JSON.stringify({ v: 3, map: SUP.map, t: SUP.t, h: SUP.h }));
    renderFlags();
    if (folder().pick && !$('vWatch').hidden) pkRender();
  } catch { SUP.next = Date.now() + 60000; }
  SUP.busy = false;
}
// 이 기기에서 모은 기록으로 약 7일 사이 유통량이 얼마나 늘었는지
function supGrow(code) {
  const now = supOf(code), day = Math.floor(Date.now() / 86400e3);
  const old = SUP.h.find(x => day - x[0] >= 5 && day - x[0] <= 9 && x[1][supBase(code)]);
  return now && old ? { r: now[0] / old[1][supBase(code)] - 1, days: day - old[0] } : null;
}
const dday = d => { const [y, m, k] = d.split('-').map(Number), n = new Date(); return Math.round((Date.UTC(y, m - 1, k) - Date.UTC(n.getFullYear(), n.getMonth(), n.getDate())) / 86400e3); };
const ddayTxt = n => (n > 0 ? `D-${n}` : n === 0 ? 'D-DAY' : `${-n}일 지남`);
// 여러 일정 사이트에서 날짜가 맞는 것만 골라 확인한 목록. 물량은 사이트마다 달라 범위로 두고, 비율은 지금 유통량으로 계산
var ULK = { checked: '', map: {} };
const unlAll = code => (ULK.map[supBase(code)] || []).concat(UNL[supBase(code)] || []).sort((a, b) => a.d.localeCompare(b.d));
const unlPct = (code, u) => { const s = supOf(code); return u.lo && s && s[0] ? [u.lo / s[0] * 100, u.hi / s[0] * 100] : null; };
const pctR = p => { const f = v => (v >= 10 ? v.toFixed(0) : v.toFixed(1)), a = f(p[0]), b = f(p[1]); return a === b ? a + '%' : `${a}~${b}%`; };
async function loadUnlocks() {
  try { const d = await getJSON('data/unlocks.json'); if (d && d.map) { ULK = d; renderFlags(); } } catch {}
}
const nextUnlock = code => unlAll(code).filter(x => dday(x.d) >= 0).sort((a, b) => dday(a.d) - dday(b.d))[0] || null;
// 최대 발행량과 지금 물량의 차이가 무엇인지 확실한 코인만 적어 둠. 나머지는 받는 자료로 구분이 안 됨
const SUP_MINE = ['BTC', 'BCH', 'BSV', 'XEC', 'ETC', 'TAO'], SUP_BURN = ['PONS', 'BNB'];
function supGap(code, s) {
  const g = s[2] ? 1 - s[1] / s[2] : 0, b = supBase(code);
  if (g < 0.005) return '';
  const q = fmtQty(s[2] - s[1]);
  return SUP_BURN.includes(b) ? `최대 발행량 가운데 ${q}(${pct0(g)})는 소각돼 없어졌어요.`
    : SUP_MINE.includes(b) ? `앞으로 ${q}가 채굴로 조금씩 새로 나와요(최대 발행량의 ${pct0(g)}). 묶여 있는 게 아니라 아직 만들어지지 않은 코인이에요.`
    : `최대 발행량까지 ${q}(${pct0(g)})가 비어 있어요. 소각됐거나 아직 만들지 않은 물량인데, 받는 자료로는 둘을 구분할 수 없어요.`;
}
const pct0 = v => (v * 100 >= 99.95 ? '100' : v * 100 < 10 ? (v * 100).toFixed(1) : Math.round(v * 100)) + '%';
function supplyBadge(code) {
  const s = supOf(code), g = supGrow(code), u = nextUnlock(code), out = [];
  if (u && dday(u.d) <= 30) { const p = unlPct(code, u); out.push(`<i class="bd funl">락업 ${ddayTxt(dday(u.d))}${p && p[1] >= 5 ? ' · ' + Math.round(p[1]) + '%' : ''}</i>`); }
  if (g && g.r >= 0.02) out.push(`<i class="bd fcau">유통 +${(g.r * 100).toFixed(1)}%</i>`);
  if (s && s[0] / s[1] < 0.3) out.push(`<i class="bd fsup">유통 ${pct0(s[0] / s[1])}뿐</i>`);
  return out.join('');
}
const fmtQty = v => (v >= 1e12 ? (v / 1e12).toFixed(1) + '조' : v >= 1e8 ? (v / 1e8).toFixed(1) + '억' : v >= 1e4 ? Math.round(v / 1e4).toLocaleString('ko-KR') + '만' : Math.round(v).toLocaleString('ko-KR')) + '개';
function supplyHtml(code) {
  const s = supOf(code), g = supGrow(code), t = state.tickers[code];
  let h = '';
  if (s) {
    const r = s[0] / s[1], left = s[1] - s[0];
    h += `<h3>유통량 ${qm('supply')} <small>지금까지 만들어진 ${fmtQty(s[1])} 기준</small></h3>
      <div class="supbar"><i style="width:${(r * 100).toFixed(1)}%"></i></div>
      <dl><dt>시장에 풀린 물량</dt><dd>${fmtQty(s[0])} · ${pct0(r)}</dd><dt>묶여 있는 물량</dt><dd>${left / s[1] < 0.0005 ? '없음' : `${fmtQty(left)} · ${pct0(1 - r)}`}</dd>
      ${left / s[1] >= 0.0005 && t && t.price ? `<dt>지금 가격으로</dt><dd>${fmtTurnover(code, left * t.price * (exOf(code) === 'binance' && /^1000/.test(baseOf(code)) ? 1 / +baseOf(code).match(/^1000+/)[0] : 1))}</dd>` : ''}
      ${g ? `<dt>최근 ${g.days}일 유통량</dt><dd>${g.r > 0.0005 ? '+' + (g.r * 100).toFixed(2) + '% 늘어남' : g.r < -0.0005 ? (g.r * 100).toFixed(2) + '% 줄어듦' : '변화 없음'}</dd>` : ''}</dl>
      <p class="hint3">${left / s[1] < 0.0005 ? '지금 있는 코인은 모두 시장에 나와 있어서, 락업이 풀려 쏟아질 물량은 없어요.' : '묶여 있는 물량에는 팀·투자자 락업, 재단 보유분, 앞으로 줄 보상이 섞여 있어요. 언제 풀리는지는 이 숫자로 알 수 없어요.'}${supGap(code, s) ? '<br>' + supGap(code, s) : ''}</p>`;
  } else h += `<h3>유통량</h3><p class="hint3">${SUP.t[supBase(code)] ? '이 코인은 믿을 만한 유통량 값이 없어요.' : '유통량을 받는 중이에요. 1~2분 뒤 다시 열어 주세요.'}</p>`;
  const list = unlAll(code).filter(x => !x.lo || dday(x.d) >= 0), au = list.some(x => x.lo);
  // 확인한 일정이 없으면 찾아보는 버튼만 둠. 예전에 직접 적어 둔 일정은 지울 수 있게 그대로 보여 줌
  const b = supBase(code), en = (mk('KRW-' + b) || {}).en || '', q = encodeURIComponent(`${/^[A-Za-z0-9 .()\/-]+$/.test(en) ? en + ' ' : ''}${b} token unlock schedule`);
  h += `<h3>락업 해제 일정 ${qm('unlock')}</h3>
    ${list.length ? `<ul class="unl">${list.map(x => { const p = unlPct(code, x), am = x.lo ? (fmtQty(x.lo) === fmtQty(x.hi) ? fmtQty(x.lo) : fmtQty(x.lo) + '~' + fmtQty(x.hi)) : ''; return `<li><b>${esc(x.d)}</b><span>${x.lo ? `약 ${am}${p ? `<br>지금 유통량의 ${pctR(p)}` : ''}` : (x.p ? '전체의 ' + x.p + '% · ' : '') + '직접 적음'}</span><em class="${dday(x.d) >= 0 && dday(x.d) <= 7 ? 'soon' : ''}">${ddayTxt(dday(x.d))}</em>${x.lo ? `<small>확인한 곳: ${x.src.map(v => `<a href="${esc(v[1])}" target="_blank" rel="noopener noreferrer">${esc(v[0])}</a>`).join(' · ')}</small>` : `<button data-unldel="${esc(x.d)}" class="ghost" aria-label="${esc(x.d)} 일정 지우기">✕</button>`}</li>`; }).join('')}</ul>` : ''}
    <p class="hint3">${au ? `${esc(ULK.checked)}에 확인한 예정이에요. 사이트마다 날짜가 하루 이틀, 물량이 꽤 다를 수 있고 나중에 바뀌기도 해요.` : '아직 확인해 둔 일정이 없어요. 락업이 없다는 뜻은 아니에요.'}</p>
    <div class="nwlk"><a href="https://www.google.com/search?q=${q}" target="_blank" rel="noopener noreferrer">이 코인 일정 검색</a><a href="https://defillama.com/unlocks" target="_blank" rel="noopener noreferrer">DefiLlama 전체 일정</a></div>
    <p class="hint3">버튼은 다른 사이트로 열려요. 유통량 출처: CoinGecko</p>`;
  return h;
}
$('flagDlg').addEventListener('click', e => {
  const del = e.target.closest('[data-unldel]'), k = supBase(state.market);
  if (del) UNL[k] = (UNL[k] || []).filter(x => x.d !== del.dataset.unldel);
  else return;
  if (!UNL[k].length) delete UNL[k];
  store.set('unlocks', JSON.stringify(UNL));
  $('supBody').innerHTML = supplyHtml(state.market);
  renderFlags();
});
setTimeout(loadUnlocks, 1500);
setTimeout(loadSupply, 6000);
setInterval(() => { if (document.visibilityState === 'visible') loadSupply(); }, 5000);

// ---------- '주목' 폴더: 업비트에서 지금 눈에 띄게 움직이는 코인을 조건으로 자동으로 모음 ----------
// 추천이 아님: 2026년 1~12월 업비트 일봉으로 재 보니 이 조건에 맞은 코인은 7일 뒤 성적이 같은 날 평균보다 나빴음
var TRD = { items: [], why: {}, pb: {}, line: {}, note: '' }; // '추세돌파' 폴더
var DVF = { items: [], why: {}, k: {}, t: {}, note: '' }; // '상승 다이버전스' 폴더
// 거래가 말라 있다가 갑자기 오르는 코인도 미리 보이게 이 폴더만 24시간 거래대금 1억 원부터. 확정된 지 14일까지
const DVF_MIN = 1e8, DVF_DAYS = 14;
// 자동 폴더 거르기: caps 고른 시총 구간 번호들(비면 전체), fl 유통 80% 이상만, cau 업비트 주의 종목 빼기
var PF = { caps: [], fl: 0, cau: 0, dmp: 0, vup: 0, tch: 0, pb: 0 }; // dmp: 과매도 관찰에서 거래 터진 급락이 있었던 코인만
try {
  const o = JSON.parse(store.get('pkFilter', '{}')) || {};
  PF.fl = o.fl ? 1 : 0; PF.cau = o.cau ? 1 : 0; PF.dmp = o.dmp ? 1 : 0; PF.vup = o.vup ? 1 : 0; PF.tch = o.tch ? 1 : 0; PF.pb = o.pb ? 1 : 0;
  // 예전 버튼식 값(cap)은 같은 뜻의 구간으로 바꿈
  PF.caps = Array.isArray(o.caps) ? [0, 1, 2, 3].filter(i => o.caps.includes(i)) : { '-100000000000': [0], 500000000000: [2, 3], 3000000000000: [3] }[o.cap] || [];
} catch {}
const PF_CAPS = [[0, 1e11, '1천억 이하'], [1e11, 5e11, '1천억~5천억'], [5e11, 3e12, '5천억~3조'], [3e12, Infinity, '3조 이상']]; // 초과 ~ 이하
var trdS = null, trdM = null; // 차트에 그리는 하락 추세선
var LOW = { items: [], why: {}, dump: {}, note: '' }; // '과매도 관찰' 폴더
var PK = { items: [], why: {}, at: 0, busy: false, note: '' };
const PK_MIN = 3e9, PK_SCAN = 40, PK_MAX = 10;
const LOW_MIN = 1e9, LOW_RSI = 35, LOW_MAX = 20; // 24시간 거래대금 10억 원 이상, 일봉 RSI 35 이하
const LOW_RSI2 = 40; // 거래가 붙고 가격이 버티는 코인은 40까지
const PK_STABLE = /^KRW-(USDT|USDC|USDS|USD1|USDE|DAI|PYUSD|TUSD|FDUSD|RLUSD)$/;
let pkDay = {}; // code → { d: 날짜, c: 마감된 종가 119개, dv: 최근 일봉 상승 다이버전스, x: [[고가, 거래대금], …] 최근 25개, h: 고가 119개 }. 하루에 한 번만 받음
try { pkDay = JSON.parse(store.get('pkDay6', '{}')) || {}; } catch { pkDay = {}; }
store.del('pkDay'); store.del('pkDay2'); store.del('pkDay3'); store.del('pkDay4'); store.del('pkDay5');
const capOf = code => { const s = SUP && supOf(code), t = state.tickers[code]; return s && t && t.price > 0 ? s[0] * t.price : null; };
const pkRaw = () => (state.fi === DVG_FI ? DVF : state.fi === TRD_FI ? TRD : state.fi === LOW_FI ? LOW : PK);
const dvfUp = c => DVF.k[c] >= 2, dvfTch = c => DVF.t[c] != null;
function pkPass(o) {
  if (!o) return [];
  // '거래 늘어난 것만': 24시간 거래대금이 최근 20일 평균의 2배 이상. 많이 늘어난 순서로
  // '슈퍼트렌드 터치': 아직 선 아래인 코인을 선에 가까운 순서로, 그다음 최근에 넘은 코인
  if (o === DVF && (PF.vup || PF.tch)) return o.items.filter(c => (!PF.vup || dvfUp(c)) && (!PF.tch || dvfTch(c)) && pkFit(c)).sort((a, b) => (PF.tch ? DVF.t[a] - DVF.t[b] : DVF.k[b] - DVF.k[a]));
  if (o === TRD) return o.items.filter(c => pkFit(c) && !(PF.pb && !TRD.pb[c])).slice(0, 40);
  return o.items.filter(c => pkFit(c) && !(PF.dmp && o === LOW && !LOW.dump[c])).slice(0, o === DVF ? 60 : LOW_MAX);
}
function pkFit(c) {
    if (PF.caps.length) { const m = capOf(c); if (m == null || !PF.caps.some(i => m > PF_CAPS[i][0] && m <= PF_CAPS[i][1])) return false; } // 시총을 모르는 코인은 뺌
    if (PF.fl) { const s = SUP && supOf(c); if (!s || s[0] / s[1] < 0.8) return false; }
    return !(PF.cau && FLAG && FLAG.map[c]);
}
const pkWait = () => (PF.caps.length || PF.fl ? pkRaw().items.filter(c => !SUP || !SUP.t[supBase(c)]).length : 0); // 시총을 아직 못 받은 코인 수
const pkNone = () => { const n = pkRaw() ? pkRaw().items.length : 0; if (PF.pb && state.fi === TRD_FI && n && !TRD.items.some(c => TRD.pb[c])) return `${n}개 중 지금 MA20까지 눌린 코인은 없어요.`; if ((PF.vup || PF.tch) && state.fi === DVG_FI && n && !DVF.items.some(c => (!PF.vup || dvfUp(c)) && (!PF.tch || dvfTch(c)))) return `${n}개 중 ${PF.vup && PF.tch ? '두 조건에 모두 맞는' : PF.vup ? '거래대금이 평소의 2배를 넘은' : '슈퍼트렌드 선에 닿은'} 코인은 지금 없어요. 위에서 켜 둔 버튼을 다시 누르면 모두 보여요.`; if (PF.dmp && state.fi === LOW_FI && n && !LOW.items.some(c => LOW.dump[c])) return `${n}개 중 최근 5일 안에 거래가 터지며 급락한 코인은 지금 없어요. '거래 터진 급락만'을 다시 누르면 모두 보여요.`; return n ? (pkWait() ? `시총을 확인하는 중이에요… (${pkWait()}개 남음)` : `${n}개 중 거르기 조건에 맞는 코인이 없어요. 위 '필터'를 눌러 조건을 풀어 보세요.`) : ''; };
function pkFilters() {
  const el = $('pkFilter'), o = folder().pick ? pkRaw() : null;
  el.hidden = !o || (!o.items.length && !PLOG[plKey()]);
  $('btcWarn').hidden = true;
  if (el.hidden) return;
  // 켜 둔 조건은 옆에 보여 주고, 누르면 바로 풀림
  const w = pkWait(), on = [...PF.caps.map(i => ['cap' + i, '시총 ' + PF_CAPS[i][2]]), ...(PF.fl ? [['fl', '유통 80%↑']] : []), ...(PF.cau ? [['cau', '주의 빼기']] : [])];
  const h = `<button data-pfopen aria-haspopup="dialog" aria-pressed="${on.length > 0}"><svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 5h18M7 12h10M10 19h4" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>필터${on.length ? ' ' + on.length : ''}</button>` + (state.fi === LOW_FI ? `<button data-fwopen aria-haspopup="dialog">관찰 기록</button><button data-pfdmp aria-pressed="${!!PF.dmp}">거래 터진 급락만 <small>${LOW.items.filter(c => LOW.dump[c] && pkFit(c)).length}</small></button>` : '') + (state.fi === TRD_FI ? `<button data-pfpb aria-pressed="${!!PF.pb}">눌림만 <small>${TRD.items.filter(c => TRD.pb[c] && pkFit(c)).length}</small></button>` : '') + (state.fi === DVG_FI ? `<button data-pftch aria-pressed="${!!PF.tch}">슈퍼트렌드 터치 <small>${DVF.items.filter(c => dvfTch(c) && pkFit(c)).length}</small></button><button data-pfvup aria-pressed="${!!PF.vup}">거래 늘어난 것만 <small>${DVF.items.filter(c => dvfUp(c) && pkFit(c)).length}</small></button>` : '') + (!PF.cau && o.items.some(c => FLAG && FLAG.map[c]) ? `<button data-pfcau aria-label="업비트 주의 종목 빼기">주의 빼기 <small>${pkPass(o).filter(c => FLAG.map[c]).length}</small></button>` : '') + plBtn()
    + on.map(([k, t]) => `<button data-pfoff="${k}" class="pfchip" aria-label="${t} 조건 풀기">${t} ✕</button>`).join('') + (w ? `<small>${w}개 확인 중</small>` : '');
  if (el.innerHTML !== h) el.innerHTML = h;
  if ($('pfDlg').open) pfRender();
  const k = pkDay['KRW-BTC'], t = state.tickers['KRW-BTC'];
  if (state.fi === TRD_FI && k && t && k.c.length > 19) $('btcWarn').hidden = t.price >= (k.c.slice(-19).reduce((s, x) => s + x, 0) + t.price) / 20;
}
function pfSet(k) {
  if (k === 'reset') { PF.caps = []; PF.fl = PF.cau = PF.dmp = PF.vup = PF.tch = 0; }
  else if (k.startsWith('cap')) { const i = +k.slice(3); PF.caps = PF.caps.includes(i) ? PF.caps.filter(x => x !== i) : [...PF.caps, i].sort(); }
  else PF[k] = PF[k] ? 0 : 1;
  store.set('pkFilter', JSON.stringify(PF));
  pkRender();
}
function pfRender() {
  const o = pkRaw(), n = pkPass(o).length, w = pkWait();
  const b = (k, t, on) => `<button data-pf="${k}" aria-pressed="${!!on}">${t}</button>`;
  const h = `<h3>시가총액 <small>여러 개 고를 수 있어요</small></h3><div class="pfopt">${PF_CAPS.map((x, i) => b('cap' + i, x[2], PF.caps.includes(i))).join('')}</div>
    <h3>그 밖에</h3><div class="pfopt">${b('fl', '유통 80% 이상만', PF.fl)}${b('cau', '주의 종목 빼기', PF.cau)}</div>
    <div class="trkact"><button class="ghost" data-pf="reset">모두 풀기</button><button class="solid" data-pfclose>${w ? `${w}개 확인 중…` : `${n}개 보기`}</button></div>`;
  if ($('pfBody').innerHTML !== h) $('pfBody').innerHTML = h;
}
$('pkFilter').addEventListener('click', e => {
  const off = e.target.closest('[data-pfoff]');
  if (off) { pfSet(off.dataset.pfoff); return; }
  if (e.target.closest('[data-pfdmp]')) { pfSet('dmp'); return; }
  if (e.target.closest('[data-pfvup]')) { pfSet('vup'); return; }
  if (e.target.closest('[data-pftch]')) { pfSet('tch'); return; }
  if (e.target.closest('[data-pfpb]')) { pfSet('pb'); return; }
  if (e.target.closest('[data-pfcau]')) { pfSet('cau'); return; }
  if (e.target.closest('[data-pfopen]')) { pfRender(); $('pfDlg').showModal(); }
});
$('pfDlg').addEventListener('click', e => {
  if (e.target === $('pfDlg') || e.target.closest('[data-pfclose]')) { $('pfDlg').close(); return; }
  const b = e.target.closest('[data-pf]');
  if (b) { pfSet(b.dataset.pf); pfRender(); }
});
const fmtCap = v => (v >= 1e12 ? (v / 1e12).toFixed(v >= 1e13 ? 0 : 1) + '조' : Math.round(v / 1e8).toLocaleString('ko-KR') + '억');
// b: 마감된 일봉, p: 지금 가격, v: 24시간 거래대금, rate: 오늘 등락률, btc7: 비트코인 7일 수익률
function pickWhy(b, p, v, rate, btc7) {
  const c = b.c, n = c.length;
  if (n < 25) return null;
  const live = [...c, p], out = [];
  const x = b.x.slice(-20), av = x.reduce((s, q) => s + q[1], 0) / x.length, k = av ? v / av : 0;
  if (k >= 2) out.push([`거래대금 ${k >= 10 ? Math.round(k) : k.toFixed(1)}배`, 'vol']);
  if (p >= Math.max(...x.map(q => q[0]))) out.push(['20일 신고가', 'high']);
  const m20 = sma(live, 20), e = live.length - 1;
  let d = 0;
  while (d < 4 && m20[e - d] != null && live[e - d] > m20[e - d]) d++;
  if (d >= 1 && d <= 3) out.push([d === 1 ? 'MA20 오늘 돌파' : `MA20 돌파 ${d}일째`, 'low']);
  const m60 = live.length >= 60 ? sma(live, 60)[e] : null;
  if (m60 != null && p > m20[e] && m20[e] > m60 && m20[e] > m20[e - 1]) out.push(['상승 추세', 'low']);
  const r7 = p / c[n - 7] - 1;
  if (btc7 != null && r7 - btc7 > 0.05) out.push(['비트보다 강함', 'low']);
  const score = out.length, rs = rsi(live, 14)[e];
  const hot = (rs != null && rs >= 75) || rate > 0.15;
  if (hot) out.unshift(['과열 주의', 'hotw']);
  return { score, tags: out };
}
// 거래는 붙는데 가격은 버티는지. 업비트 300개 코인 2025-06~2026-12 일봉으로 재 보니 이 조합도 평균보다 낫지는 않았음 → 관찰용
// v: 24시간 거래대금, btc: 비트코인 종가(마지막이 지금)
function holdWhy(b, p, v, btc) {
  const c = [...b.c, p], e = c.length - 1, be = btc.length - 1, out = [];
  if (b.x.length < 22 || be < 15) return null;
  const x = b.x.slice(-22), base = x.slice(0, 20).reduce((s, q) => s + q[1], 0) / 20, k = base ? (x[20][1] + x[21][1] + v) / 3 / base : 0;
  const vol = k >= 1.5;
  if (vol) out.push([`3일 거래대금 ${k >= 10 ? Math.round(k) : k.toFixed(1)}배`, 'vol']);
  let hold = 0;
  const r5 = p / c[e - 5] - 1;
  if (Math.abs(r5) <= 0.03) { hold++; out.push([`5일 가격 유지 ${r5 >= 0 ? '+' : ''}${(r5 * 100).toFixed(1)}%`, 'hold']); }
  const s7 = p / c[e - 7] - btc[be] / btc[be - 7];
  if (s7 >= 0.03) { hold++; out.push([`7일 비트보다 +${(s7 * 100).toFixed(1)}%p`, 'hold']); }
  let n = 0, sum = 0; // 최근 14일 중 비트코인이 0.5% 넘게 내린 날
  for (let i = 0; i < 14; i++) { const q = btc[be - i] / btc[be - i - 1] - 1; if (q < -0.005) { n++; sum += c[e - i] / c[e - i - 1] - 1 - q; } }
  if (n >= 3 && sum > 0) { hold++; out.push([`비트 하락 ${n}일 버팀`, 'hold']); }
  // 5일 새 3% 넘게 밀렸거나 60일 최저면 버티는 게 아니라 던지는 거래일 수 있어 ★에서 뺌
  return { star: vol && hold > 0 && r5 >= -0.03 && p > Math.min(...b.c.slice(-60)), n: out.length, tags: out };
}
// 최근 5일(오늘 포함) 안에 평소 2배 넘는 거래대금으로 5% 넘게 내린 날. 가장 최근 것을 돌려줌
// 업비트 300개 코인 2025-05~2026-12 일봉으로 재 보니 RSI가 낮은 코인 중 이런 날이 있었던 쪽도 성적은 비슷했음 → 관찰용
function dumpDay(b, p, v) {
  const c = [...b.c, p], x = [...b.x.map(q => q[1]), v], e = c.length - 1, xe = x.length - 1;
  for (let d = 0; d < 5 && xe - d >= 20; d++) {
    const base = x.slice(xe - d - 20, xe - d).reduce((s, q) => s + q, 0) / 20, k = base ? x[xe - d] / base : 0, r = c[e - d] / c[e - d - 1] - 1;
    if (r <= -0.05 && k >= 2) return { d, k, r };
  }
  return null;
}
// 일봉 RSI가 바닥권인지: 지금 값, 어제 마감과 비교한 방향, 며칠째인지, 최근 저점과의 거리
function lowWhy(b, p, v, btc) {
  const c = b.c;
  if (c.length < 40) return null; // 상장한 지 얼마 안 된 코인은 RSI가 불안정
  const r = rsi([...c, p], 14), e = r.length - 1, now = r[e];
  if (now == null || now > LOW_RSI2) return null;
  const h = btc && holdWhy(b, p, v, btc), star = !!h && h.star;
  if (now > LOW_RSI && !star) return null;
  let d = 0;
  for (let i = e - 1; i >= 0 && r[i] != null && r[i] <= LOW_RSI; i--) d++;
  const diff = now - r[e - 1], lo = Math.min(...c.slice(-60)), out = [];
  out.push([`일봉 RSI ${now.toFixed(1)} ${diff > 0.5 ? '▲ 오르는 중' : diff < -0.5 ? '▼ 내려가는 중' : '― 옆걸음'}`, now <= 30 ? 'low' : 'fsup']);
  const dp = dumpDay(b, p, v);
  if (dp) out.unshift([`거래 ${dp.k >= 10 ? Math.round(dp.k) : dp.k.toFixed(1)}배 급락 ${(dp.r * 100).toFixed(1)}% ${dp.d > 1 ? dp.d + '일 전' : dp.d ? '어제' : '오늘'}`, 'dump']);
  if (star) out.unshift(['★ 거래 붙고 버팀', 'star']);
  if (h) out.push(...h.tags);
  if (now <= LOW_RSI) out.push([d ? `바닥권 ${d + 1}일째` : '바닥권 오늘 진입', 'fsup']);
  if (p <= lo) out.push(['60일 최저', 'short']);
  else if (p / lo - 1 >= 0.03) out.push([`60일 저점보다 +${((p / lo - 1) * 100).toFixed(0)}%`, 'fsup']);
  return { rsi: now, star, dump: !!dp, n: h ? h.n : 0, tags: out };
}
// 하락 추세선: 최근 90일 최고점에서 시작해 그 뒤 고가를 모두 위에서 덮는 가장 완만한 선. e번째 종가가 처음 넘었으면 그 선을 돌려줌
function trendBreak(c, h, e) {
  const s = Math.max(0, e - 90);
  if (e - s < 40) return null;
  let a = s;
  for (let k = s; k < e - 14; k++) if (h[k] > h[a]) a = k;
  const la = h[a];
  let m = -Infinity, b = a;
  for (let j = a + 1; j < e - 2; j++) { const q = (h[j] - la) / (j - a); if (q > m) { m = q; b = j; } }
  if (m >= 0 || b - a < 10 || m * (e - a) > -0.1 * la) return null; // 고점 사이 10일 이상, 선이 10% 넘게 내려온 것만
  const over = k => c[k] > la + m * (k - a);
  return over(e) && !over(e - 1) && !over(e - 2) ? { a, b, m, la } : null;
}
// 최근 5일 안에 하락 추세선을 넘었고, 지금도 그 선과 일봉 MA20 위인지. 15일 안이면 MA20까지 눌린 코인도 넣음
// 2년 기록(5억 이상, 같은 날 평균 대비 7일): 돌파한 날 -1.3%p, 거래 2배 돌파 -3.0%p, 10% 더 오른 뒤 -1.7%p, 돌파 뒤 MA20에 닿고 위에서 마감 +0.3%p
function trdWhy(b, p, v, l) {
  const c = [...b.c, p], h = [...b.h, p], e = c.length - 1, x = [...b.x, [p, v]];
  if (e < 60) return null;
  const m20 = sma(c, 20);
  if (!(p > m20[e])) return null;
  for (let d = 0; d <= 15; d++) {
    const r = trendBreak(c, h, e - d);
    if (!r || p <= r.la + r.m * (e - r.a)) continue;
    // 눌림: 돌파 뒤 한 번도 MA20·추세선 아래로 마감하지 않았고 오늘 저가가 MA20 2% 안까지 내려옴
    let pb = d >= 2 && Math.min(l || p, p) <= m20[e] * 1.02;
    for (let k = e - d; pb && k < e; k++) if (!(c[k] >= m20[k] && c[k] >= r.la + r.m * (k - r.a))) pb = false;
    if (d >= 5 && !pb) continue;
    const day = i => utcDay() - (e - i) * 86400e3, md = i => { const q = new Date(day(i)); return `${q.getUTCMonth() + 1}/${q.getUTCDate()}`; };
    const xi = x.length - 1 - d, base = x.slice(xi - 20, xi).reduce((s, q) => s + q[1], 0) / 20, k = base ? x[xi][1] / base : 0;
    const out = [[d ? `하락 추세선 돌파 ${d + 1}일째` : '하락 추세선 오늘 돌파', 'hold'], [`MA20 위 +${((p / m20[e] - 1) * 100).toFixed(1)}%`, 'low'], [m20[e] > m20[e - 1] ? 'MA20 오르는 중' : 'MA20 내려가는 중', m20[e] > m20[e - 1] ? 'low' : 'fsup']];
    const up = p / c[e - d] - 1;
    if (pb) out.unshift(['돌파 뒤 MA20 눌림', 'star']);
    else if (d <= 2 && k >= 2) out.unshift(['거래 터진 돌파 · 추격 주의', 'hotw']);
    else if (up >= 0.1) out.unshift([`돌파 뒤 +${(up * 100).toFixed(0)}% · 추격 주의`, 'hotw']);
    if (k >= 1.5) out.push([`돌파일 거래대금 ${k >= 10 ? Math.round(k) : k.toFixed(1)}배`, 'vol']);
    out.push([`${md(r.a)}·${md(r.b)} 고점 연결`, 'fsup']);
    return { d, pb, tags: out, line: { t: day(r.a), la: r.la, m: r.m } };
  }
  return null;
}
// 일봉 차트에 그 추세선을 점선으로(이 폴더에 잡힌 코인만)
function drawTrd() {
  const l = TRD && state.tf.id === '1d' ? TRD.line[state.market] : null;
  if (!l) { if (trdS) { chart.removeSeries(trdS); trdS = null; } return; }
  if (!trdS) trdS = chart.addSeries(LC.LineSeries, { color: '#5fe0ba', lineWidth: 2, lineStyle: 2, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false, autoscaleInfoProvider: () => null }, 0), trdM = LC.createSeriesMarkers(trdS, []);
  const t0 = l.t / 1000 + shiftOf(state.tf);
  const pts = state.candles.filter(c => c.time >= t0).map(c => ({ time: c.time, value: l.la + l.m * (c.time - t0) / 86400 }));
  trdS.setData(pts);
  // 이름은 선 앞쪽 1/3 지점에(끝에 두면 돌파한 봉을 가림)
  trdM.setMarkers(pts.length ? [{ time: pts[Math.floor(pts.length / 3)].time, position: 'aboveBar', shape: 'circle', size: 0, color: '#5fe0ba', text: '하락 추세선' }] : []);
}
// 마감된 일봉에서 가장 최근의 상승 다이버전스(차트에 그리는 선과 같은 계산, 기본 설정). 그 뒤 두 번째 저점 아래에서 마감한 적이 있으면 뺌
function dvgDay(a, d) {
  if (a.length < 40) return null;
  const cs = a.map(x => ({ time: Date.parse(x.candle_date_time_utc + 'Z'), high: x.high_price, low: x.low_price, close: x.trade_price })), w = 5;
  const q = rsiDivs([...cs, cs[cs.length - 1]], rsi(cs.map(x => x.close), 14), w, 60).filter(x => x.s > 0).pop();
  if (!q) return null;
  // 두 번째 저점 뒤 일봉 슈퍼트렌드(10, 3) 하락선에 닿은 횟수. 고가가 선 2% 안까지 오면 닿은 것으로 보고, 3일 안에 또 닿으면 한 번으로 셈
  const S = supertrend(cs, 10, 3), n = cs.length - 1, T = [];
  let br = -1; // 하락선을 넘어선 봉
  for (let i = q.b; i <= n; i++) {
    if (S.dn[i] == null) { if (S.up[i] != null && S.dn[i - 1] != null) br = i; continue; }
    br = -1;
    if (cs[i].high >= S.dn[i] * 0.98) { if (T.length && i - T[T.length - 1] <= 3) T[T.length - 1] = i; else T.push(i); }
  }
  const st = { n: T.length, l: T.length ? n - T[T.length - 1] : 99, hi: S.dn[n], a: atr(cs, 10)[n], pc: cs[n].close, br: br < 0 ? -1 : n - br };
  const e = cs[q.b + w].time + 86400e3; // 확정된 시각(다섯 번째 봉이 마감된 때)
  return (d - e) / 86400e3 > DVF_DAYS || cs.slice(q.b).some(x => x.close < q.p[1]) ? null : { t: q.t, p: q.p, r: q.r.map(v => +v.toFixed(1)), e, st };
}
// 오늘 봉까지 더한 슈퍼트렌드 상태: n 닿은 횟수, gap 선까지 남은 비율, up 넘어선 지 며칠째(-1은 아직 아래)
function stTouch(s, p, h, l) {
  if (!s) return null;
  if (s.hi == null) return { n: s.n, gap: 0, up: s.br < 0 ? 99 : s.br + 1 };
  h = Math.max(h || p, p); l = Math.min(l || p, p);
  const a = (s.a * 9 + Math.max(h - l, Math.abs(h - s.pc), Math.abs(l - s.pc))) / 10, line = Math.min(s.hi, (h + l) / 2 + 3 * a);
  if (p > line) return { n: s.n, gap: 0, up: 0 };
  return { n: s.n + (h >= line * 0.98 && s.l + 1 > 3 ? 1 : 0), gap: line / p - 1, up: -1 };
}
function dvfWhy(b, p, v, h, l) {
  const q = b.dv;
  if (!q || p < q.p[1]) return null;
  const d = Math.round((utcDay() - q.e) / 86400e3), md = t => { const x = new Date(t); return `${x.getUTCMonth() + 1}/${x.getUTCDate()}`; };
  const x = b.x.slice(-20), base = x.length ? x.reduce((s, y) => s + y[1], 0) / x.length : 0, k = base ? v / base : 0, up = p / q.p[1] - 1;
  const out = [[`다이버전스 ${d > 1 ? d + '일 전' : d ? '어제' : '오늘'} 확정`, 'hold'], [`두 번째 저점보다 +${(up * 100).toFixed(0)}%`, up >= 0.2 ? 'short' : 'low']];
  // 다이버전스가 나왔는데도 아직 바닥권: 2년 기록에서 성적이 더 낫지 않아 조심 표시로만 씀
  const now = rsi([...b.c, p], 14).pop();
  if (now != null && now <= LOW_RSI) out.splice(1, 0, [`아직 과매도 RSI ${now.toFixed(1)}`, 'short']);
  if (d >= 1 && Math.min(l || p, p) <= q.p[1] * 1.03) out.splice(1, 0, ['두 번째 저점 근처로 다시 눌림', 'hold']);
  const s = stTouch(q.st, p, h, l), hit = s && s.n > 0 && s.up <= 5;
  if (hit) out.splice(1, 0, [s.up >= 0 ? `슈퍼트렌드 ${s.n}번 터치 뒤 ${s.up ? s.up + '일 전' : '오늘'} 돌파` : `슈퍼트렌드 ${s.n}번 터치 · 선까지 ${(s.gap * 100).toFixed(1)}%`, 'star']);
  if (k >= 2) out.push([`오늘 거래 ${k >= 10 ? Math.round(k) : k.toFixed(1)}배`, 'vol']);
  out.push([`RSI ${q.r[0].toFixed(1)} → ${q.r[1].toFixed(1)}`, 'fsup'], [`${md(q.t[0])}·${md(q.t[1])} 저점 연결`, 'fsup']);
  if (v < LOW_MIN) out.push(['거래 적음', 'fsup']);
  return { d, k, touch: hit ? (s.up >= 0 ? 10 + s.up : s.gap) : null, lo: q.p[1], e: q.e, tags: out };
}
async function pkBars(code) {
  const d = utcDay(), hit = pkDay[code];
  if (hit && hit.d === d) return hit;
  const rows = await viaProxy(`/candles/days?market=${encodeURIComponent(code)}&count=200`);
  const a = rows.filter(x => Date.parse(x.candle_date_time_utc + 'Z') < d).reverse(), r = a.slice(-119);
  pkDay[code] = { d, c: r.map(x => x.trade_price), x: r.slice(-25).map(x => [x.high_price, Math.round(x.candle_acc_trade_price)]), h: r.map(x => x.high_price), dv: dvgDay(a, d) };
  await sleep(110);
  return pkDay[code];
}
async function loadPicks(force) {
  if (PK.busy || !navigator.onLine || document.visibilityState !== 'visible') return;
  if (Date.now() - PK.at < (force ? 60000 : 300000) && !(state.fi === DVG_FI && !DVF.wide)) return;
  // 중계 서버가 없으면 업비트의 10초 한도 때문에 수십 종목을 볼 수 없음
  if (!proxyBase || proxyDown) { PK.note = LOW.note = TRD.note = DVF.note = '중계 서버에 연결되지 않아 지금은 찾을 수 없어요.'; pkRender(); return; }
  PK.busy = true;
  if (!DVF.items.length) DVF.note = '일봉 상승 다이버전스가 있는 코인을 찾는 중이에요… (하루 첫 번째는 1~2분쯤 걸려요)';
  if (!PK.at) { PK.note = '눈에 띄는 코인을 찾는 중이에요…'; LOW.note = '일봉 RSI가 바닥권인 코인을 찾는 중이에요… (하루 첫 번째는 30초쯤 걸려요)'; TRD.note = '하락 추세선을 넘은 코인을 찾는 중이에요… (하루 첫 번째는 30초쯤 걸려요)'; pkRender(); }
  try {
    await loadMarkets('upbit');
    await loadFlags(); // 유의 종목은 뺌
    const all = await upbitSnapshot(Object.values(state.markets).filter(m => m.ex === 'upbit' && m.code.startsWith('KRW-')).map(m => m.code));
    if (!all.length) throw new Error('no tickers');
    const by = Object.fromEntries(all.map(t => [t.code, t]));
    const ok = all.filter(t => !PK_STABLE.test(t.code) && !(FLAG.map[t.code] && FLAG.map[t.code].w) && t.turnover >= LOW_MIN).sort((a, b) => b.turnover - a.turnover);
    let btc7 = null, btc = null;
    if (by['KRW-BTC']) { const b = (await pkBars('KRW-BTC')).c; btc = [...b, by['KRW-BTC'].price]; if (b.length > 7) btc7 = by['KRW-BTC'].price / b[b.length - 7] - 1; }
    // 처음엔 100개쯤 받아야 해서 셋씩 나란히 받아 둠(못 받은 건 아래에서 한 번 더)
    await Promise.all([0, 1, 2].map(async k => { for (let i = k; i < ok.length; i += 3) { try { await pkBars(ok[i].code); } catch { await sleep(1500); } } }));
    const got = [], low = [], trd = [], dvf = [], miss = new Set(), score = {};
    let bad = 0, rank = 0;
    for (const t of ok) {
      try {
        const b = await pkBars(t.code), l = t.code === 'KRW-BTC' ? lowWhy(b, t.price) : lowWhy(b, t.price, t.turnover, btc);
        if (l) low.push({ code: t.code, ...l });
        const y = dvfWhy(b, t.price, t.turnover, t.high, t.low);
        if (y) dvf.push({ code: t.code, ...y });
        const q = trdWhy(b, t.price, t.turnover, t.low);
        if (q) trd.push({ code: t.code, v: t.turnover, ...q });
        if (t.code !== 'KRW-BTC' && t.turnover >= PK_MIN && rank++ < PK_SCAN) { const w = pickWhy(b, t.price, t.turnover, t.rate, btc7); if (w) score[t.code] = w.score; if (w && w.score >= 2) got.push({ code: t.code, v: t.turnover, ...w }); }
      } catch { miss.add(t.code); if (++bad > 15) throw new Error('relay'); }
    }
    low.sort((a, b) => b.star - a.star || (a.star ? b.n - a.n : 0) || b.dump - a.dump || a.rsi - b.rsi);
    LOW.items = low.map(x => x.code);
    LOW.dump = Object.fromEntries(low.filter(x => x.dump).map(x => [x.code, 1]));
    LOW.why = Object.fromEntries(low.map(x => [x.code, x.tags]));
    LOW.note = LOW.items.length ? '' : `지금은 일봉 RSI ${LOW_RSI} 이하인 코인이 없어요. (${ok.length}개 확인)`;
    trd.sort((a, b) => b.pb - a.pb || a.d - b.d || b.v - a.v);
    TRD.pb = Object.fromEntries(trd.filter(x => x.pb).map(x => [x.code, 1]));
    TRD.items = trd.map(x => x.code);
    TRD.why = Object.fromEntries(trd.map(x => [x.code, x.tags]));
    TRD.line = Object.fromEntries(trd.map(x => [x.code, x.line]));
    TRD.note = TRD.items.length ? '' : `지금은 조건에 맞는 코인이 없어요. (${ok.length}개 확인)`;
    if (state.candles.length && !state.loading) drawTrd();
    got.sort((a, b) => b.score - a.score || b.v - a.v);
    PK.why = Object.fromEntries(got.slice(0, PK_MAX).map(x => [x.code, x.tags]));
    PK.items = got.slice(0, PK_MAX).map(x => x.code);
    PK.at = Date.now();
    try {
      const okS = new Set(ok.map(t => t.code)), off = all.filter(t => !okS.has(t.code)).map(t => t.code);
      plUpdate('low', low, by, off, miss); plUpdate('trd', trd.filter(x => x.d < 5), by, off, miss); plUpdate('pk', got.slice(0, PK_MAX), by, off, miss, score);
      plSave();
    } catch (e) { console.warn('변화 기록', e); }
    // 거래가 적은 코인(1억~10억)은 160개쯤 더 받아야 해서, 이 폴더를 최근 일주일 안에 연 기기에서만 위 폴더들을 다 그린 뒤 이어서 찾음
    if (state.fi === DVG_FI) store.set('dvfUse', String(Date.now()));
    const wide = Date.now() - (+store.get('dvfUse', '0') || 0) < 7 * 86400e3, put = done => {
      dvf.sort((a, b) => a.d - b.d || b.k - a.k);
      DVF.items = dvf.map(x => x.code); DVF.why = Object.fromEntries(dvf.map(x => [x.code, x.tags])); DVF.k = Object.fromEntries(dvf.map(x => [x.code, x.k])); DVF.t = Object.fromEntries(dvf.filter(x => x.touch != null).map(x => [x.code, x.touch]));
      DVF.items.forEach(c => { if (by[c] && !state.tickers[c]) state.tickers[c] = by[c]; });
      if (done) DVF.note = DVF.items.length ? '' : '지금은 조건에 맞는 코인이 없어요.';
    };
    DVF.wide = wide;
    if (wide) {
      const thin = all.filter(t => !PK_STABLE.test(t.code) && !(FLAG.map[t.code] && FLAG.map[t.code].w) && t.turnover >= DVF_MIN && t.turnover < LOW_MIN);
      if (thin.some(t => pkDay[t.code]?.d !== utcDay()) && !DVF.items.length) { put(false); pkRender(); }
      let miss2 = 0;
      await Promise.all([0, 1, 2].map(async k => { for (let i = k; i < thin.length && miss2 < 15; i += 3) { try { await pkBars(thin[i].code); } catch { miss2++; await sleep(1500); } } }));
      for (const t of thin) { const b = pkDay[t.code]; if (!b || b.d !== utcDay()) { miss.add(t.code); continue; } const y = dvfWhy(b, t.price, t.turnover, t.high, t.low); if (y) dvf.push({ code: t.code, ...y }); }
      const in2 = new Set([...ok, ...thin].map(t => t.code));
      try { plUpdate('dvg', dvf, by, all.filter(t => !in2.has(t.code)).map(t => t.code), miss); plSave(); } catch (e) { console.warn('변화 기록', e); }
    }
    put(true);
    PK.note = PK.items.length ? '' : '지금은 조건 2가지 이상에 맞는 코인이 없어요.';
    for (const k of Object.keys(pkDay)) if (pkDay[k].d !== utcDay()) delete pkDay[k];
    store.set('pkDay6', JSON.stringify(pkDay));
    [...PK.items, ...LOW.items, ...TRD.items].forEach(c => { if (by[c] && !state.tickers[c]) state.tickers[c] = by[c]; });
  } catch { const m = '코인을 찾지 못했어요. 잠시 뒤 다시 시도할게요.'; PK.note = PK.items.length ? '' : m; LOW.note = LOW.items.length ? '' : m; TRD.note = TRD.items.length ? '' : m; DVF.note = DVF.items.length ? '' : m; store.set('pkDay6', JSON.stringify(pkDay)); }
  PK.busy = false;
  pkRender();
  // 찾는 사이에 이 폴더를 처음 열었으면 거래가 적은 코인까지 바로 이어서
  if (state.fi === DVG_FI && PK.at && !DVF.wide) loadPicks(true);
}
function pkRender() {
  if (state.fi < PICK_FI) { renderFolders(); return; }
  renderWatch(); resubscribe(); prefetchFavs();
}
function pickBadge(code) {
  const w = state.fi === DVG_FI ? DVF.why[code] : state.fi === TRD_FI ? TRD.why[code] : state.fi === LOW_FI ? LOW.why[code] : state.fi === PICK_FI ? PK.why[code] : null;
  if (!w) return '';
  const cap = capOf(code);
  return plBadge(code) + w.map(([t, c]) => `<i class="bd ${c}">${t}</i>`).join('') + (cap ? `<i class="bd cap">시총 ${fmtCap(cap)}</i>` : '');
}
setTimeout(loadPicks, 3000);
setInterval(() => { if (!$('vWatch').hidden) loadPicks(); }, 60000);
setTimeout(() => { if (!$('vWatch').hidden) loadPicks(); }, 4000); // 폴더를 열지 않아도 개수가 나오게
// 설정: '주목' 폴더는 끈 채로 시작(과매도 관찰만 보임)
$('optPick').checked = pickOn();
$('optPick').addEventListener('change', () => {
  store.set('pickOn', $('optPick').checked ? '1' : '0');
  if (!pickOn() && state.fi === PICK_FI) selectFolder(LOW_FI); else renderFolders();
});
for (const id of ['lowNote', 'trdNote', 'dvgNote', 'pickNote']) $(id).addEventListener('click', () => $(id).classList.toggle('open'));
// ---------- 자동 폴더 변화 기록: 새로 들어온 코인과 나간 코인, 그 이유(이 기기에만 저장) ----------
// 목록을 새로 찾을 때마다 지난번과 비교. 앱이 닫혀 있던 동안의 변화는 다음에 열었을 때 한꺼번에 잡힘
const PL_KEEP = 7 * 86400e3, PL_FLAP = 3600e3, PL_GAP = 20 * 60e3, PL_NEW = 86400e3;
// cur: 지금 들어 있는 코인 { t 들어온 시각, g 그 직전에 확인한 시각, p 가격, r 이유, i 기록을 시작할 때부터 있던 코인, …조건값 }, out: 나간 코인, off: 지난번에 거래대금 등으로 후보에서 빠진 코인, seen: 변화 창을 본 시각
var PLOG = { low: null, trd: null, dvg: null, pk: null };
try {
  const o = JSON.parse(store.get('pkLog', '{}')) || {};
  for (const k of Object.keys(PLOG)) { const x = o[k]; if (x && x.at > 0 && x.cur && typeof x.cur === 'object' && Array.isArray(x.out)) PLOG[k] = { at: +x.at, seen: +x.seen || 0, off: Array.isArray(x.off) ? x.off : [], out: x.out.filter(v => v && CODE_RE.test(v.c) && v.t > 0), cur: Object.fromEntries(Object.entries(x.cur).filter(([c, v]) => CODE_RE.test(c) && v && v.t > 0)) }; }
} catch {}
const plRo = v => v.toFixed(1) + (/[036]$/.test(v.toFixed(1)) ? '으로' : '로'); // 19.6으로, 41.2로
const plKey = () => (state.fi === DVG_FI ? 'dvg' : state.fi === TRD_FI ? 'trd' : state.fi === LOW_FI ? 'low' : 'pk');
const plSave = () => store.set('pkLog', JSON.stringify(PLOG));
const plWon = v => (v >= 1e8 ? (v / 1e8).toFixed(v >= 1e10 ? 0 : 1) + '억' : Math.round(v / 1e4).toLocaleString('ko-KR') + '만');
// 모든 폴더에 공통인 탈락 이유. min: 필요한 24시간 거래대금
function plGone(c, t, min) {
  if (!t) return '업비트 원화 거래가 없어졌어요';
  if (FLAG && FLAG.map[c] && FLAG.map[c].w) return '업비트 유의 종목으로 지정됐어요';
  return t.turnover < min ? `24시간 거래대금이 ${plWon(t.turnover)}으로 줄었어요 (기준 ${plWon(min)})` : '';
}
const plOut = {
  low(c, t, o) {
    const g = plGone(c, t, LOW_MIN), b = pkDay[c];
    if (g) return g;
    if (!b) return '';
    const r = rsi([...b.c, t.price], 14).pop(), from = o.rsi ? `${o.rsi.toFixed(1)} → ` : '';
    if (r > LOW_RSI2 || !o.star) return `일봉 RSI가 ${from}${plRo(r)} 올라 바닥권(${LOW_RSI} 이하)을 벗어났어요`;
    return `★ 조건(거래 붙고 버팀)이 풀렸어요. RSI는 ${plRo(r)} ${LOW_RSI}보다 높아요`;
  },
  trd(c, t, o) {
    const g = plGone(c, t, LOW_MIN), b = pkDay[c], why = [];
    if (g) return g;
    if (!b) return '';
    const m = sma([...b.c, t.price], 20).pop(), n = o.line ? Math.round((utcDay() - o.line.t) / 86400e3) : 0;
    if (t.price <= m) why.push(`일봉 MA20 아래로 내려갔어요 (${((t.price / m - 1) * 100).toFixed(1)}%)`);
    if (o.line && t.price <= o.line.la + o.line.m * n) why.push('넘었던 추세선 아래로 다시 내려갔어요');
    if (!why.length && o.bd && utcDay() - o.bd >= 5 * 86400e3) return '돌파한 지 5일이 지나 자동으로 빠졌어요 (가격은 아직 선 위)';
    return why.join(' · ') || '최근 고점이 바뀌어 추세선이 새로 그려졌어요';
  },
  dvg(c, t, o) {
    const g = plGone(c, t, DVF_MIN);
    if (g) return g;
    if (o.lo && t.price < o.lo) return `두 번째 저점(${fmtP(c, o.lo)}) 아래로 내려갔어요`;
    if (o.e && (utcDay() - o.e) / 86400e3 > DVF_DAYS) return `확정된 지 ${DVF_DAYS}일이 지나 자동으로 빠졌어요`;
    return pkDay[c] ? '두 번째 저점 아래에서 마감한 날이 있어 빠졌어요' : '';
  },
  pk(c, t, o) {
    const g = plGone(c, t, PK_MIN);
    if (g) return g;
    return o.now == null ? `거래대금 상위 ${PK_SCAN}위 밖으로 밀렸어요` : o.now < 2 ? `맞는 조건이 ${o.n ? o.n + '가지에서 ' : ''}${o.now}가지로 줄었어요` : `더 많이 움직이는 코인에 밀려 ${PK_MAX}위 밖이에요`;
  }
};
function plIn(k, x, back) {
  const r = k === 'low' ? (x.rsi <= LOW_RSI ? `일봉 RSI가 ${plRo(x.rsi)} ${LOW_RSI} 이하예요` : `거래가 붙는데 가격이 버텨요 (★, RSI ${x.rsi.toFixed(1)})`)
    : k === 'dvg' ? '가격 저점은 내려갔는데 일봉 RSI 저점은 올라갔어요' : k === 'trd' ? `하락 추세선을 ${x.d > 1 ? x.d + '일 전에' : x.d ? '어제' : '오늘'} 넘었고 MA20 위예요` : x.tags.filter(q => q[1] !== 'hotw').map(q => q[0]).join(' · ');
  return (back ? '거래대금이 기준을 넘어 다시 후보가 됐어요 · ' : '') + r;
}
// list: 이번에 맞은 코인 [{ code, … }], by: 시세, off: 후보에서 빠진 코인, bad: 자료를 못 받은 코인(판단 보류), ex: 이유에 쓸 값
function plUpdate(k, list, by, off, bad, ex) {
  const now = Date.now(), L = PLOG[k], first = !L, S = L || (PLOG[k] = { at: now, seen: now, cur: {}, out: [], off: [] }), g = first ? 0 : S.at;
  const extra = x => (k === 'low' ? { rsi: x.rsi, star: x.star ? 1 : 0 } : k === 'dvg' ? { lo: x.lo, e: x.e } : k === 'trd' ? { line: x.line, bd: utcDay() - x.d * 86400e3 } : { n: x.score });
  const has = new Set(list.map(x => x.code));
  for (const c of Object.keys(S.cur)) {
    if (has.has(c) || bad.has(c)) continue;
    const o = S.cur[c], t = by[c], r = plOut[k](c, t, { ...o, now: ex && ex[c] });
    if (!r) continue;
    delete S.cur[c];
    S.out.unshift({ c, t: now, g, p: t ? t.price : 0, r, in: o });
  }
  for (const x of list) {
    const c = x.code, e = extra(x);
    if (S.cur[c]) { Object.assign(S.cur[c], e); continue; }
    // 경계에서 들락날락하는 코인은 1시간 안에 돌아오면 나간 적 없는 것으로 봄
    const i = S.out.findIndex(o => o.c === c && now - o.t < PL_FLAP);
    if (i >= 0) { S.cur[c] = Object.assign(S.out[i].in, e); S.out.splice(i, 1); continue; }
    S.cur[c] = { t: now, g, p: by[c].price, r: first ? '' : plIn(k, x, S.off.includes(c)), ...(first ? { i: 1 } : {}), ...e };
  }
  S.off = off; S.at = now;
  S.out = S.out.filter(o => now - o.t < PL_KEEP).slice(0, 60);
}
const plIns = S => Object.entries(S.cur).filter(([, o]) => !o.i && Date.now() - o.t < PL_KEEP).map(([c, o]) => ({ c, ...o })).sort((a, b) => b.t - a.t);
const plOuts = S => S.out.filter(o => Date.now() - o.t < PL_KEEP);
// '변화' 버튼. 아직 안 본 변화 수를 보여 줌
function plBtn() {
  const S = PLOG[plKey()];
  if (!S) return '';
  const a = plIns(S).filter(o => o.t > S.seen && pkFit(o.c)).length, b = plOuts(S).filter(o => o.t > S.seen && pkFit(o.c)).length;
  return `<button data-plopen aria-haspopup="dialog" aria-label="들어오고 나간 코인${a || b ? `, 새로 들어옴 ${a}개, 나감 ${b}개` : ''}">변화${a ? ` <b class="plin">+${a}</b>` : ''}${b ? ` <b class="plout">−${b}</b>` : ''}</button>`;
}
// 재진입: 최근 7일 안에 이 폴더에서 나간 적이 있는 코인. 나간 기록에서 찾으므로 전에 다시 들어온 코인도 바로 표시됨
const plBack = (S, c, t) => S.out.filter(x => x.c === c && x.t <= t && Date.now() - x.t < PL_KEEP);
function plBadge(code) {
  const S = PLOG[plKey()], o = S?.cur[code];
  if (o && !o.i && plBack(S, code, o.t).length) return `<i class="bd back">재진입${Date.now() - o.t >= PL_NEW || (o.g && o.t - o.g > PL_GAP) ? '' : trkAge(o.t) === '방금' ? ' 방금' : ' ' + trkAge(o.t) + ' 전'}</i>`;
  return o && !o.i && Date.now() - o.t < PL_NEW ? `<i class="bd new">NEW ${o.g && o.t - o.g > PL_GAP ? '' : trkAge(o.t) === '방금' ? '방금' : trkAge(o.t) + ' 전'}</i>`.replace(' </i>', '</i>') : '';
}
// 앱이 닫혀 있던 동안의 변화는 정확한 시각을 몰라 구간으로 적음
const plWhen = o => (o.g && o.t - o.g > PL_GAP ? `${trkWhen(o.g)} ~ ${trkWhen(o.t)} 사이` : trkWhen(o.t));
function plRender() {
  const k = plKey(), S = PLOG[k];
  $('plTitle').textContent = `${folder().name} 변화`;
  if (!S) { $('plBody').innerHTML = '<p class="hint3">목록을 한 번 찾은 뒤부터 기록해요.</p>'; return; }
  const pc = r => `<em class="${cls(r)}">${trkPct(r)}</em>`, fit = a => a.filter(o => pkFit(o.c));
  const ai = plIns(S), ao = plOuts(S), ins = fit(ai), outs = fit(ao), hid = ai.length + ao.length - ins.length - outs.length;
  const row = (o, r, sub, bk) => `<li><button data-plgo="${esc(o.c)}"><span class="plh"><b>${esc(labelOf(o.c))}</b>${o.t > plSeen ? '<i class="bd new">NEW</i>' : ''}${bk ? `<i class="bd back">재진입${bk.length > 1 ? ` ${bk.length}번째` : ''}</i>` : ''}${r == null ? '' : pc(r)}</span><span class="plr">${esc(o.r)}</span>${bk ? `<span class="plr plbk">지난번엔 ${trkWhen(bk[0].t)}에 나갔어요: ${esc(bk[0].r)}${bk[0].p && o.p ? ` · 그 뒤 다시 들어올 때까지 ${pc(o.p / bk[0].p - 1)}` : ''}</span>` : ''}<small>${sub}</small></button></li>`;
  const px = c => state.tickers[c]?.price || 0;
  const tab = (v, t, n) => `<button data-pltab="${v}" aria-pressed="${plTab === v}">${t} ${n}</button>`, none = '<p class="hint3">아직 없어요.</p>';
  const h = `<div class="pfopt">${tab('in', '들어옴', ins.length)}${tab('out', '나감', outs.length)}</div>`
    + (plTab === 'in' ? (ins.length ? `<p class="hint3">%는 들어온 뒤 지금까지의 가격 변화예요.</p><ul class="pll">${ins.map(o => row(o, px(o.c) && o.p ? px(o.c) / o.p - 1 : null, plWhen(o), (b => b.length && b)(plBack(S, o.c, o.t)))).join('')}</ul>` : none)
      : outs.length ? `<p class="hint3">%는 폴더에 있던 동안의 가격 변화예요.</p><ul class="pll">${outs.map(o => row(o, o.p && o.in.p ? o.p / o.in.p - 1 : null, plWhen(o) + (o.in.i ? ' · 기록을 시작할 때부터 있던 코인' : ''))).join('')}</ul>` : none)
    + `<p class="hint3">${hid ? `필터로 가려진 변화가 ${hid}개 더 있어요. ` : ''}최근 7일 변화예요. 관심종목 화면을 보는 동안 5분마다 확인하고, 그 밖의 변화는 다시 열 때 잡아요. 그사이 들어왔다 나간 코인은 빠질 수 있어요.</p>`;
  if ($('plBody').innerHTML !== h) $('plBody').innerHTML = h;
}
var plSeen = 0, plTab = 'in';
function plOpen() {
  const S = PLOG[plKey()];
  plSeen = S ? S.seen : 0;
  // 안 본 변화가 나간 것뿐이면 '나감'부터
  if (S) { const n = a => a.some(o => o.t > plSeen && pkFit(o.c)); plTab = !n(plIns(S)) && (n(plOuts(S)) || !plIns(S).length && plOuts(S).length) ? 'out' : 'in'; }
  plRender();
  $('plDlg').showModal(); $('plBody').scrollTop = 0;
  if (S) { S.seen = Date.now(); plSave(); pkFilters(); }
}
$('pkFilter').addEventListener('click', e => { if (e.target.closest('[data-plopen]')) plOpen(); });
$('plDlg').addEventListener('click', e => {
  if (e.target === $('plDlg') || e.target.closest('[data-plclose]')) { $('plDlg').close(); return; }
  const tb = e.target.closest('[data-pltab]');
  if (tb) { plTab = tb.dataset.pltab; plRender(); $('plDlg').scrollTop = 0; return; }
  const go = e.target.closest('[data-plgo]');
  if (go) { $('plDlg').close(); select(go.dataset.plgo); location.hash = 'chart'; }
});

// ---------- 자동 폴더(과매도 관찰·추세돌파·주목)의 코인을 내 폴더에 담기 ----------
const fOf = i => (i === SUB_FI ? SHR : state.folders[i]); // SUBRO 폴더는 운영자만 바꿀 수 있음
const favIn = code => state.folders.some(f => f.items.includes(code));
const STAR_SVG = '<svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>';
function favBtn(code) {
  const on = favIn(code);
  return `<button class="star rowstar" data-fav="${esc(code)}" aria-pressed="${on}" aria-label="${esc(labelOf(code))} ${on ? '담은 폴더 바꾸기' : '내 폴더에 담기'}">${STAR_SVG}</button>`;
}
let favCodes = [], favUndo = null, favT = null, favMoving = false; // favMoving: 방금 담은 것을 다른 폴더로 옮기는 중
function favSaved() {
  saveFolders(); renderWatch(); renderStar(); resubscribe();
}
// 화면 아래 안내: 되돌리기·폴더 바꾸기
function favBar(text, acts) {
  $('favMsg').textContent = text;
  $('favUndo').hidden = !acts.undo; $('favMove').hidden = !acts.move;
  $('favBar').hidden = false;
  clearTimeout(favT); favT = setTimeout(() => { $('favBar').hidden = true; }, 6000);
}
function favAdd(codes, fi) {
  const f = fOf(fi), add = codes.filter(c => !f.items.includes(c));
  store.set('favTo', String(fi));
  if (!add.length) { favUndo = null; favSaved(); favBar(`이미 '${f.name}'에 다 들어 있어요`, {}); return; }
  favUndo = { fi, add };
  favCodes = codes;
  f.items.push(...add);
  favSaved(); loadTickers(add);
  favBar(add.length === 1 ? `${labelOf(add[0])} → '${f.name}'에 담았어요` : `${add.length}개를 '${f.name}'에 담았어요`, { undo: true, move: add.length === 1 });
}
function favOpen(codes, moving = false) {
  favCodes = codes; favMoving = moving;
  $('favBar').hidden = true;
  $('favTitle').textContent = codes.length === 1 ? `${labelOf(codes[0])} ${moving ? '옮길' : '담을'} 폴더` : `${codes.length}개 담을 폴더`;
  favList();
  if (!$('favDlg').open) $('favDlg').showModal();
}
function favList() {
  const one = favCodes.length === 1;
  $('favList').innerHTML = tabList().filter(i => i < AUTO_FI || (i === SUB_FI && SHR.key)).map(i => {
    const f = fOf(i);
    const on = one && f.items.includes(favCodes[0]);
    return `<button data-favfi="${i}" ${one ? `aria-pressed="${on}"` : ''} style="--fc:${i === SUB_FI ? '#ffc93c' : fColor(i)}"><span class="flag" aria-hidden="true"></span><b>${esc(f.name)}</b><small>${f.items.length}개${i === SUB_FI ? ' · 모두에게 보임' : ''}</small><em>${on ? '✓ 담김' : '담기'}</em></button>`;
  }).join('') + '<button data-favnew class="favnew">+ 새 폴더 만들어 담기</button>';
}
$('wl').addEventListener('click', e => {
  const b = e.target.closest('[data-fav]');
  if (!b) return;
  if (G.suppress) { G.suppress = false; return; }
  const code = b.dataset.fav;
  if (favIn(code)) favOpen([code]); else favAdd([code], favTo());
});
$('favAll').addEventListener('click', () => favOpen([...favs()]));
$('favMove').addEventListener('click', () => favOpen(favCodes, !!favUndo));
$('favUndo').addEventListener('click', () => {
  if (!favUndo) return;
  const f = fOf(favUndo.fi);
  f.items = f.items.filter(c => !favUndo.add.includes(c));
  favUndo = null; favSaved(); favBar('되돌렸어요', {});
});
$('favDlg').addEventListener('click', async e => {
  if (e.target === $('favDlg') || e.target.closest('[data-favclose]')) { $('favDlg').close(); return; }
  const b = e.target.closest('[data-favfi]'), nw = e.target.closest('[data-favnew]');
  if (!b && !nw) return;
  const i = nw ? await addFolder() : +b.dataset.favfi;
  if (i < 0) return;
  if (favCodes.length > 1) { $('favDlg').close(); favAdd(favCodes, i); return; }
  if (favMoving && favUndo) {
    $('favDlg').close();
    if (i === favUndo.fi) return;
    const from = fOf(favUndo.fi);
    from.items = from.items.filter(c => !favUndo.add.includes(c));
    favAdd(favCodes, i);
    return;
  }
  const it = fOf(i).items, k = it.indexOf(favCodes[0]);
  if (k >= 0) it.splice(k, 1); else { it.push(favCodes[0]); store.set('favTo', String(i)); loadTickers(favCodes); }
  favSaved(); favList();
});
// ---------- 'SUBRO' 폴더: 운영자가 등록하고 모두가 같이 봄. 목록은 중계 서버에 저장 ----------
// 운영자 확인은 서버가 함(비밀번호는 Cloudflare에만 있음). 이 기기에는 서버가 준 확인표만 저장
const SHR_URL = DEFAULT_PROXY + '/v1/shared';
var shrT = null, shrBusy = false, shrAt = 0;
const shrPost = (p, body, keep) => fetch(SHR_URL + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), keepalive: !!keep });
function shrDirty() { return SHR.items.join() !== SHR.sent; } // 시작할 때 saveFolders가 먼저 부를 수 있어 function으로
function shrApply(o) {
  SHR.items = cleanList(o.items); SHR.v = +o.v || 0; SHR.sent = SHR.items.join();
  store.set('shared', JSON.stringify({ items: SHR.items, v: SHR.v }));
}
function shrRefresh() {
  if (state.fi === SUB_FI) { renderWatch(); renderStar(); resubscribe(); loadTickers(SHR.items); prefetchFavs(); } else renderFolders();
}
async function shrLoad(force) {
  if (shrBusy || !navigator.onLine || Date.now() - shrAt < (force ? 5000 : 60000)) return;
  shrAt = Date.now();
  try {
    const r = await fetch(SHR_URL);
    if (!r.ok) { SHR.ready = false; return; }
    const o = await r.json();
    SHR.ready = !!o.ready;
    // 끌거나 편집하는 중, 아직 저장 전인 변경이 있을 때는 덮어쓰지 않음
    if (shrBusy || shrDirty() || !(o.v > SHR.v) || (state.fi === SUB_FI && (state.editing || G.li))) return;
    shrApply(o); shrRefresh();
  } catch {}
}
// saveFolders가 부름: SUBRO 목록이 바뀌었으면 잠시 뒤 서버에 저장
function shrChanged() {
  if (!SHR.key || !shrDirty()) return;
  clearTimeout(shrT); shrT = setTimeout(shrSave, 900);
}
async function shrSave() {
  clearTimeout(shrT); shrT = null;
  if (shrBusy) { shrT = setTimeout(shrSave, 900); return; }
  if (!SHR.key || !shrDirty()) return;
  if (SHR.items.length > 50) { SHR.items.length = 50; showToast('SUBRO 폴더에는 50개까지 담을 수 있어요', 3000); shrRefresh(); }
  shrBusy = true;
  const items = SHR.items.slice();
  try {
    const r = await shrPost('/set', { token: SHR.key, items, v: SHR.v }), o = await r.json();
    if (r.ok) {
      SHR.v = o.v; SHR.sent = items.join(); store.set('shared', JSON.stringify({ items, v: o.v }));
      showToast('SUBRO 폴더에 저장했어요. 모두에게 보여요', 2000);
      if (state.fi === SUB_FI) shrNote();
    } else if (r.status === 409) { shrApply(o); state.editing = false; shrRefresh(); showToast('다른 기기에서 바꾼 목록을 불러왔어요. 방금 바꾼 것은 다시 해 주세요', 4500); }
    else if (r.status === 401) { SHR.key = ''; store.del('shrKey'); SHR.v = 0; SHR.items = SHR.sent ? SHR.sent.split(',') : []; state.editing = false; shrAt = 0; shrRefresh(); showToast('운영자 확인이 풀렸어요. 설정에서 다시 로그인해 주세요', 4500); }
    else throw new Error('server');
  } catch { showToast('SUBRO 폴더를 아직 저장하지 못했어요. 다시 시도할게요', 3000); shrT = setTimeout(shrSave, 10000); }
  shrBusy = false;
  if (shrDirty() && !shrT) shrChanged();
}
function shrNote() {
  $('shrNote').hidden = state.fi !== SUB_FI;
  if (state.fi !== SUB_FI) return;
  $('shrNote').innerHTML = SHR.key ? '<b>운영자 모드</b> · 여기서 넣고 빼고 옮기면 <b>모두의 화면이 바뀌어요.</b> 길게 눌러 끌면 순서, 왼쪽으로 밀면 삭제'
    : `<b>모두가 같이 보는 목록</b>이에요${SHR.v ? ` (${trkWhen(SHR.v)} 변경)` : ''}. 사라는 뜻은 아니에요. ☆를 누르면 내 폴더에 담겨요.`;
  $('shrNote').innerHTML += ` <button type="button" data-dgadv>조언 모두 ${dgaAll() ? '접기' : '펼치기'}</button>`;
}
function shrInfo(msg) {
  $('shrLogin').hidden = !!SHR.key; $('shrOut').hidden = !SHR.key;
  $('shrMsg').textContent = msg || (SHR.key ? '이 기기는 운영자예요. SUBRO 폴더를 바꾸면 모두에게 보여요.' : SHR.ready === false ? '아직 서버에 운영자 비밀번호가 없어요.' : 'SUBRO 폴더를 관리하는 사람만 로그인해요.');
}
// 로그인하지 않은 기기에서 SUBRO 폴더를 보며 +를 누르면, 주력으로 들어가기 전에 먼저 알려 줌
async function shrAsk(go) {
  if (!folder().look) { go(); return; }
  const v = await ask({ title: 'SUBRO 폴더는 운영자만 바꿀 수 있어요', text: `이 기기는 운영자로 로그인하지 않았어요. 로그인하면 SUBRO에 바로 넣을 수 있고, 그대로 추가하면 내 '${starFolder().name}' 폴더에 담겨요.`, ok: '내 폴더에', extra: '로그인' });
  if (v === ASK_EXTRA) shrGoLogin(); else if (v) go();
}
// 로그인하지 않은 기기에서 밀어서 지우려 할 때
async function shrLocked() {
  if (document.querySelector('dialog[open]')) return;
  if (await ask({ title: 'SUBRO 폴더는 운영자만 바꿀 수 있어요', text: '이 기기는 지금 운영자로 로그인돼 있지 않아서 종목을 빼거나 옮길 수 없어요.', ok: '로그인' })) shrGoLogin();
}
function shrGoLogin() {
  $('settings').click();
  setTimeout(() => { $('shrLogin').scrollIntoView({ block: 'center' }); $('shrPw').focus(); }, 60);
}
async function shrLogin() {
  const pw = $('shrPw').value.trim();
  if (!pw) return;
  $('shrGo').disabled = true; shrInfo('확인하는 중…');
  let msg = '';
  try {
    const r = await shrPost('/login', { pw }), o = await r.json().catch(() => ({}));
    if (r.ok && o.token) {
      SHR.key = o.token; store.set('shrKey', o.token); $('shrPw').value = '';
      shrAt = 0; await shrLoad(true); shrRefresh();
      msg = '로그인했어요. 이제 SUBRO 폴더를 바꿀 수 있어요.';
    } else msg = r.status === 401 ? '비밀번호가 달라요.' : r.status === 429 ? '여러 번 틀렸어요. 10분 뒤에 다시 해 주세요.' : r.status === 404 ? '아직 서버에 운영자 비밀번호가 없어요.' : '서버에 연결하지 못했어요.';
  } catch { msg = '서버에 연결하지 못했어요.'; }
  $('shrGo').disabled = false; shrInfo(msg);
}
$('shrGo').addEventListener('click', shrLogin);
$('shrPw').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); shrLogin(); } });
$('shrOut').addEventListener('click', () => { if (shrDirty()) { shrInfo('아직 저장 중이에요. 잠시 뒤에 눌러 주세요.'); return; } SHR.key = ''; store.del('shrKey'); state.editing = false; shrRefresh(); shrInfo(); });
$('settings').addEventListener('click', () => { shrInfo(); shrLoad(true).then(() => { if (!SHR.key) shrInfo(); }); });
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') { shrLoad(); return; }
  // 바꾸자마자 앱을 닫아도 저장되게
  if (shrT && SHR.key && shrDirty() && !shrBusy) { clearTimeout(shrT); shrT = null; const items = SHR.items.slice(); shrPost('/set', { token: SHR.key, items, v: SHR.v }, true).then(r => r.ok && r.json()).then(o => { if (o) { SHR.v = o.v; SHR.sent = items.join(); store.set('shared', JSON.stringify({ items, v: o.v })); } }).catch(() => {}); }
});
setTimeout(shrLoad, 1200);
setInterval(() => { if (document.visibilityState === 'visible') shrLoad(); }, 120000);
// ---------- 코인 속성: CoinGecko 분류를 앱에 담아 둠(2026-12-27 기준, 업비트 원화 종목) ----------
// 앞에 있는 속성일수록 먼저 보여 줌
var TAG_INFO = {
  STB: ['스테이블', '1달러 같은 정해진 가격에 맞추는 코인'], MEME: ['밈', '재미와 화제성으로 움직이는 코인'],
  L1: ['L1', '레이어1. 자기 블록체인을 직접 돌리는 코인'], L2: ['L2', '레이어2. 이더리움 같은 체인 위에서 더 빠르고 싸게 처리'],
  AI: ['AI', '인공지능 관련'], QR: ['양자내성', '양자컴퓨터 공격에 대비한 기술을 쓰거나 준비하는 코인'],
  ORC: ['오라클', '바깥 데이터(시세 등)를 블록체인에 넣어 주는 서비스'], DEX: ['디파이·DEX', '디파이 가운데 탈중앙 거래소'],
  DEFI: ['디파이', '은행 없이 예치·대출·교환을 하는 금융 서비스'], RWA: ['RWA', '국채·금 같은 실물 자산을 토큰으로 만든 것'],
  DEP: ['DePIN', '컴퓨터·통신망 같은 실제 장비를 나눠 쓰는 네트워크'], GAME: ['게임', '게임·메타버스 관련'],
  CEX: ['거래소', '중앙화 거래소가 만든 코인'], STO: ['저장소', '파일을 여러 컴퓨터에 나눠 저장'], LST: ['유동화 스테이킹', '맡긴 코인을 증표로 바꿔 계속 쓰게 하는 서비스'],
  ZK: ['영지식', '내용을 드러내지 않고 맞다는 것만 증명하는 기술'], BRG: ['체인 연결', '서로 다른 블록체인을 이어 줌'],
  LNC: ['런치패드', '새 토큰을 만들고 파는 플랫폼'], NFT: ['NFT', 'NFT 작품·거래소'], IDN: ['신원·이름', '디지털 신분증이나 지갑 주소 이름'], SOC: ['소셜', 'SNS·커뮤니티 서비스'],
  PRV: ['보안·프라이버시', '정보 보호와 보안 관련'], SVC: ['생활 서비스', '광고·의료·포인트·콘텐츠·연구 같은 서비스에서 쓰는 코인'], INF: ['인프라', '블록체인 기반 서비스·도구'],
};
var TAG_MAP = {};
for (const [k, v] of Object.entries({
  STB: 'USDT USDC USDS USDE RLUSD USDG PYUSD USD1 EURC JPYC',
  MEME: 'DOGE SHIB PEPE TRUMP SPX PENGU WIF CASHCAT NOT TOSHI BIRB MEW MOODENG ANIME AHT',
  L1: 'BTC ETH BNB XRP SOL TRX HYPE ADA XLM BCH CC NEAR AVAX SUI TAO HBAR CRO ALGO ICP ETC INJ FIL VET APT MON TIA STABLE XTZ SEI KITE KAIA XPL IOTA THETA A XEC PROS EGLD CHZ PLUME RITUAL MINA CTC VTHO ZETA 0G POLYX KAVA ELF IRYS BERA SOMI ARK ONG NXPC DATA MOVE VANA G HIVE WAXP HP ATOM DOT NEO IOST QTUM CFX BSV ONT STRAX STEEM',
  L2: 'ARB MNT POL STRK DRV STX OP SOON PROM ZK CKB IMX LINEA MEGA AZTEC ASTR ALT CELO OPEN SNT MTL ZORA TAIKO CYBER PUFFER KAT ORDER BLEND SONIC LSK B3',
  AI: 'NEAR TAO VVV PIEVERSE ICP RENDER VIRTUAL SENT KITE GRT THETA AKT TRAC AWE EGLD GLM ATH WAL TFUEL ARKM LPT ZETA OPG 0G HOLO IO ELSA KAITO OPEN IOTX SAHARA DATA NIL VANA CARV IQ FLOCK POD LA MIRA DOS AXIS DKA CYBER PRL CP NEWT IN',
  QR: 'NEAR TAO ALGO INJ STRK ZAMA CKB',
  ORC: 'LINK PYTH RED API3 DIA ON ZKP',
  DEX: 'HYPE UNI PUMP JUP LIT RAY AERO CRV PENDLE FF 1INCH COW ORCA ZRX MMT O DEEP KNC WET',
  DEFI: 'LINK ENA AAVE JST MORPHO SKY ONDO INJ DRV ETHFI PYTH SUN SEI CAP IOTA KMNO COMP FLUID JTO AWE SYRUP RSR NMR SPK CHIP T BARD HOME CT ORBS BABY BERA API3 AVNT SANC ZBT DIA PUNDIX BSB AUCTION GRVT KERNEL SLX F KAT ORDER LAYER EUL QUID WLFI CLEAR',
  RWA: 'LINK XLM XAUT ALGO ONDO INJ CARDS TRAC SYRUP PLUME RSR RED CTC POLYX CFG RE DIA KERNEL',
  DEP: 'TAO RENDER BTT FIL GRT GEOD IOTA THETA AKT TRAC GLM ATH TFUEL LPT IO ANKR SC IOTX POWR MVL POD POKT',
  GAME: 'BEAM GEOD AXS MANA SAND SUPER IMX NOT NXPC MOCA BORA MPLX BIGTIME YGG CARV WAXP HUNT GMT SONIC B3 MOC AGLD',
  CEX: 'BNB CRO ARKM',
  STO: 'BTT FIL WAL SC',
  LST: 'PENDLE JTO BABY ANKR SANC BFC PUFFER HAEDAL',
  ZK: 'POL STRK ZK IMX MINA LINEA SIGN MOVE PROVE ZBT G BREV TAIKO LA ON ZKP',
  BRG: 'TRAC CKB W AXL HYPER ZRO QUID',
  LNC: 'PONS',
  NFT: 'DOOD ME',
  IDN: 'WLD CVC ENS ID',
  SOC: 'MASK STEEM',
  PRV: 'ARX NCT',
  SVC: 'BAT MED MLK MBL CBK BIO',
  INF: '2Z SKR ESP GAS SAFE ARDR TRUST QKC FOLD ENSO WCT BMT GTC ERA',
})) for (const b of v.split(' ')) if (TAG_INFO[k]) (TAG_MAP[b] = TAG_MAP[b] || []).push(k);
var tagsOf = code => TAG_MAP[supBase(code)] || [];
var tagText = (code, n) => tagsOf(code).slice(0, n).map(k => TAG_INFO[k][0]).join(' · ');
function tagsHtml(code) {
  const t = tagsOf(code);
  return `<h3>속성 <small>CoinGecko 분류 참고</small></h3>` + (t.length ? `<ul class="tagl">${t.map(k => `<li><b>${TAG_INFO[k][0]}</b><span>${TAG_INFO[k][1]}</span></li>`).join('')}</ul>` : '<p class="hint3">분류 자료가 없어요. 새로 상장된 코인은 다음 업데이트 때 채워져요.</p>');
}
// ---------- 추적: 누른 순간의 가격을 적어 두고 그 뒤 얼마나 변했는지 보여 줌(이 기기에만 저장) ----------
var TRK = {}; // 코드 → { p: 시작 가격, t: 시작 시각(ms), b: 그때 비트코인 원화 가격 }
try { const o = JSON.parse(store.get('track', '{}')); if (o && typeof o === 'object' && !Array.isArray(o)) for (const [k, v] of Object.entries(o)) if (CODE_RE.test(k) && v && v.p > 0 && v.t > 0) TRK[k] = { p: +v.p, t: +v.t, b: v.b > 0 ? +v.b : 0 }; } catch {}
var trkLine = null, trkKey = '';
var trkSave = () => store.set('track', JSON.stringify(TRK));
var trkPct = r => (r >= 0 ? '+' : '') + (r * 100).toFixed(2) + '%';
function trkRate(code) { const x = TRK[code], t = state.tickers[code]; return x && t && t.price > 0 ? t.price / x.p - 1 : null; }
function trkAge(ms) {
  const m = Math.max(0, Math.floor((Date.now() - ms) / 60000));
  return m < 1 ? '방금' : m < 60 ? `${m}분` : m < 1440 ? `${Math.floor(m / 60)}시간` : `${Math.floor(m / 1440)}일`;
}
const trkWhen = ms => new Date(ms).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
// 목록 줄 뱃지
function trackBadge(code) {
  const r = trkRate(code);
  return r == null ? '' : `<i class="bd trk ${cls(r)}">추적 ${trkPct(r)}</i>`;
}
function trkStart(codes) {
  const b = state.tickers['KRW-BTC']?.price || 0, ok = codes.filter(c => state.tickers[c]?.price > 0);
  for (const c of ok) TRK[c] = { p: state.tickers[c].price, t: Date.now(), b };
  trkSave(); trackView();
  return ok.length;
}
// 차트 위 버튼과 시작 가격 선
function trackView() {
  holdView();
  const code = state.market, x = TRK[code], r = trkRate(code), el = $('trkBtn');
  const h = x ? `추적 <b class="${r == null ? '' : cls(r)}">${r == null ? '…' : trkPct(r)}</b>` : '추적 시작';
  if (el.innerHTML !== h) el.innerHTML = h;
  el.classList.toggle('on', !!x);
  const key = x ? code + x.p : '';
  if (key === trkKey) return;
  if (trkLine) { candleS.removePriceLine(trkLine); trkLine = null; }
  if (x) trkLine = candleS.createPriceLine({ price: x.p, color: '#ffc93c', lineWidth: 1, lineStyle: 1, axisLabelVisible: true, title: '추적 시작' });
  trkKey = key;
}
function trkRender() {
  const code = state.market, x = TRK[code], t = state.tickers[code], r = trkRate(code), btc = state.tickers['KRW-BTC']?.price;
  const others = Object.keys(TRK).sort((a, b) => (trkRate(b) ?? -9) - (trkRate(a) ?? -9)), rest = favs().filter(c => !TRK[c]);
  const br = x && x.b && btc ? btc / x.b - 1 : null;
  $('trkBody').innerHTML = (x ? `<div class="trkbig ${r == null ? '' : cls(r)}">${r == null ? '…' : trkPct(r)}</div>
      <dl><dt>시작</dt><dd>${fmtP(code, x.p)} · ${trkWhen(x.t)}</dd><dt>지금</dt><dd>${t ? fmtP(code, t.price) : '-'} · ${trkAge(x.t) === '방금' ? '방금 시작' : trkAge(x.t) + '째'}</dd>
      ${br != null && !/BTC/.test(baseOf(code)) ? `<dt>같은 기간 비트코인</dt><dd><span class="${cls(br)}">${trkPct(br)}</span>${r != null ? `<br>${Math.abs(r - br) < 0.0005 ? '비트코인과 비슷해요' : `비트코인보다 ${Math.abs((r - br) * 100).toFixed(2)}%p ${r > br ? '앞서요' : '뒤처져요'}`}` : ''}</dd>` : ''}</dl>
      <div class="trkact"><button class="ghost" data-trk="stop">추적 끝내기</button><button class="solid" data-trk="again">지금부터 다시</button></div>` : `<p class="hint3">${esc(labelOf(code))}는 추적하고 있지 않아요.</p><div class="trkact"><button class="solid" data-trk="again">지금 가격부터 추적</button></div>`)
    + (others.length ? `<h3>추적 중 <small>${others.length}개 · 많이 오른 순</small></h3><ul class="trkl">${others.map(c => { const q = trkRate(c); return `<li><button data-trkgo="${esc(c)}"><b>${esc(labelOf(c))}${exOf(c) === 'binance' ? ' <small>선물</small>' : ''}</b><small>${trkAge(TRK[c].t)}</small><em class="${q == null ? '' : cls(q)}">${q == null ? '-' : trkPct(q)}</em></button></li>`; }).join('')}</ul>` : '')
    + (rest.length ? `<div class="trkact"><button class="ghost" data-trk="all">'${esc(folder().name)}' 폴더의 나머지 ${rest.length}개도 지금부터 추적</button></div>` : '');
}
async function trkOpen() {
  $('trkTitle').textContent = `${labelOf(state.market)} 추적`;
  trkRender();
  if (!$('trkDlg').open) $('trkDlg').showModal();
  // 관심종목에서 뺀 코인 등 시세가 없는 것은 한 번 받아 옴
  const miss = [...new Set(['KRW-BTC', ...Object.keys(TRK), ...favs()])].filter(c => !state.tickers[c]);
  try { const up = miss.filter(c => exOf(c) === 'upbit'); if (up.length) for (const t of await upbitSnapshot(up)) state.tickers[t.code] = state.tickers[t.code] || t; } catch {}
  if (miss.some(c => exOf(c) === 'binance')) { try { await loadTickers(miss.filter(c => exOf(c) === 'binance')); } catch {} }
  if (miss.length && $('trkDlg').open) trkRender();
}
$('trkBtn').addEventListener('click', () => {
  if (TRK[state.market]) { trkOpen(); return; }
  if (!trkStart([state.market])) { showToast('시세를 받은 뒤에 다시 눌러 주세요', 2000); return; }
  showToast(`${labelOf(state.market)} ${fmtP(state.market, TRK[state.market].p)}부터 추적해요. 다시 누르면 자세히`, 3000);
});
$('trkDlg').addEventListener('click', async e => {
  if (e.target === $('trkDlg') || e.target.closest('[data-trkclose]')) { $('trkDlg').close(); return; }
  const go = e.target.closest('[data-trkgo]');
  if (go) { $('trkDlg').close(); if (go.dataset.trkgo !== state.market) select(go.dataset.trkgo); return; }
  const act = e.target.closest('[data-trk]')?.dataset.trk;
  if (!act) return;
  if (act === 'all') showToast(`${trkStart(favs().filter(c => !TRK[c]))}개를 지금부터 추적해요`, 2500);
  else {
    // 이미 쌓인 기록이 지워지는 일이라 한 번 물어봄
    if (TRK[state.market] && !(await ask({ title: act === 'stop' ? '추적을 끝낼까요?' : '지금 가격부터 다시 추적할까요?', text: '지금까지의 시작 가격과 날짜는 지워져요.', ok: act === 'stop' ? '끝내기' : '다시 시작', danger: act === 'stop' }))) return;
    if (act === 'stop') { delete TRK[state.market]; trkSave(); trackView(); }
    else if (!trkStart([state.market])) showToast('시세를 받은 뒤에 다시 눌러 주세요', 2000);
  }
  trkRender(); renderWatch();
});
setInterval(() => { if ($('trkDlg').open && document.visibilityState === 'visible') trkRender(); }, 3000);
// ---------- 내 평단: 실제로 산 가격·수량을 직접 적어 두고 수익률을 봄(이 기기에만 저장, 거래소 계정과 연결하지 않음) ----------
var HOLD = {}; // 코드 → { p: 평균 매수가, q: 수량(0이면 안 적음), s: 1 롱(현물 포함) | -1 숏 }
try { const o = JSON.parse(store.get('hold', '{}')); if (o && typeof o === 'object' && !Array.isArray(o)) for (const [k, v] of Object.entries(o)) if (CODE_RE.test(k) && v && +v.p > 0 && Number.isFinite(+v.p)) HOLD[k] = { p: +v.p, q: +v.q > 0 && Number.isFinite(+v.q) ? +v.q : 0, s: v.s === -1 && exOf(k) === 'binance' ? -1 : 1 }; } catch {}
var holdLine = null, holdKey = '', holdS = 1;
function holdRate(code) { const x = HOLD && HOLD[code], t = state.tickers[code]; return x && t && t.price > 0 ? x.s * (t.price / x.p - 1) : null; }
function holdBadge(code) {
  const r = holdRate(code);
  return r == null ? '' : `<i class="bd mine ${cls(r)}">내 ${trkPct(r)}</i>`;
}
function holdMark(show) {
  if (holdLine) { candleS.removePriceLine(holdLine); holdLine = null; }
  const x = HOLD[state.market];
  if (x && show) holdLine = candleS.createPriceLine({ price: x.p, color: '#c58bff', lineWidth: 1, lineStyle: 2, axisLabelVisible: true, title: '내 평단' });
}
function holdView() {
  const code = state.market, x = HOLD[code], r = holdRate(code), el = $('holdBtn');
  const h = x ? `평단 <b class="${r == null ? '' : cls(r)}">${r == null ? '…' : trkPct(r)}</b>` : '평단';
  if (el.innerHTML !== h) el.innerHTML = h;
  el.classList.toggle('on', !!x);
  const key = x ? code + x.p : '';
  if (key !== holdKey) { holdKey = key; holdMark(true); }
}
const holdNum = v => { const n = Number(String(v).replace(/[,\s원$]/g, '')); return Number.isFinite(n) ? n : NaN; };
const holdRaw = n => (n ? n.toLocaleString('en-US', { maximumFractionDigits: 10, useGrouping: true }) : '');
const holdCur = code => (exOf(code) === 'binance' ? 'USDT' : 'KRW');
const signC = (c, v) => (v >= 0 ? '+' : '-') + fmtMoneyC(c, Math.abs(v));
// 수익 부분만 다시 그림(입력 칸은 건드리지 않음)
function holdRender() {
  const code = state.market, x = HOLD[code], r = holdRate(code), t = state.tickers[code], cur = holdCur(code);
  const all = Object.keys(HOLD).sort((a, b) => (holdRate(b) ?? -9) - (holdRate(a) ?? -9));
  $('holdTop').innerHTML = !x ? '' : `<div class="trkbig ${r == null ? '' : cls(r)}">${r == null ? '…' : trkPct(r)}</div>${x.q && t ? `<dl><dt>평가손익</dt><dd class="${cls(r)}">${signC(cur, r * x.p * x.q)}</dd><dt>산 금액</dt><dd>${fmtMoneyC(cur, x.p * x.q)}</dd>${cur === 'KRW' ? `<dt>지금 금액</dt><dd>${fmtMoneyC(cur, t.price * x.q)}</dd>` : ''}</dl>` : ''}`;
  // 전체 합계: 수량을 적었고 시세를 받은 것만. 달러는 업비트 테더 시세로 환산
  const uk = state.tickers['KRW-USDT']?.price, can = all.filter(c => HOLD[c].q && holdRate(c) != null && (holdCur(c) === 'KRW' || uk));
  let cost = 0, pnl = 0;
  for (const c of can) { const k = (holdCur(c) === 'KRW' ? 1 : uk) * HOLD[c].p * HOLD[c].q; cost += k; pnl += k * holdRate(c); }
  const usd = can.some(c => holdCur(c) !== 'KRW');
  $('holdAll').innerHTML = (all.length ? `<h3>적어 둔 종목 <small>${all.length}개</small></h3>` + (can.length ? `<dl><dt>산 금액 합계</dt><dd>${usd ? '약 ' : ''}${fmtMoneyC('KRW', cost)}</dd><dt>평가손익 합계</dt><dd class="${cls(pnl)}">${signC('KRW', pnl)} (${trkPct(pnl / cost)})</dd></dl>` : '')
    + (can.length && can.length < all.length ? `<p class="hint3">합계에는 수량을 적은 ${can.length}개만 넣었어요.</p>` : '') + (usd ? '<p class="hint3">선물은 지금 테더 시세로 원화 환산했어요.</p>' : '')
    + `<ul class="trkl">${all.map(c => { const q = holdRate(c); return `<li><button data-holdgo="${esc(c)}"><b>${esc(labelOf(c))}${exOf(c) === 'binance' ? ` <small>${HOLD[c].s === 1 ? '롱' : '숏'}</small>` : ''}</b><small>${fmtP(c, HOLD[c].p)}</small><em class="${q == null ? '' : cls(q)}">${q == null ? '…' : trkPct(q)}</em></button></li>`; }).join('')}</ul>` : '')
    + '<p class="hint3">수수료·레버리지·펀딩비는 빼고 가격만 계산해요. 이 기기에만 저장돼요.</p>';
}
function holdSide() { document.querySelectorAll('#holdSide button').forEach(b => b.setAttribute('aria-pressed', String(+b.dataset.side === holdS))); }
async function holdOpen() {
  const code = state.market, x = HOLD[code];
  $('holdTitle').textContent = `${labelOf(code)} 내 평단`;
  $('holdP').value = x ? holdRaw(x.p) : ''; $('holdQ').value = x ? holdRaw(x.q) : '';
  $('holdUnit').textContent = holdCur(code) === 'KRW' ? '원' : 'USDT';
  $('holdSide').hidden = exOf(code) !== 'binance'; holdS = x ? x.s : 1; holdSide();
  $('holdDel').hidden = !x; $('holdErr').textContent = '';
  holdRender();
  $('holdDlg').showModal();
  const miss = [...new Set(['KRW-USDT', ...Object.keys(HOLD)])].filter(c => !state.tickers[c]);
  try { const up = miss.filter(c => exOf(c) === 'upbit'); if (up.length) for (const t of await upbitSnapshot(up)) state.tickers[t.code] = state.tickers[t.code] || t; } catch {}
  if (miss.length && $('holdDlg').open) holdRender();
}
function holdDone() { store.set('hold', JSON.stringify(HOLD)); holdView(); renderWatch(); resubscribe(); }
$('holdBtn').addEventListener('click', holdOpen);
$('holdForm').addEventListener('submit', e => {
  e.preventDefault();
  const p = holdNum($('holdP').value), q = $('holdQ').value.trim() ? holdNum($('holdQ').value) : 0;
  if (!(p > 0)) { $('holdErr').textContent = '평균 매수가를 숫자로 적어 주세요.'; $('holdP').focus(); return; }
  if (!(q >= 0)) { $('holdErr').textContent = '수량은 숫자로 적어 주세요. 비워 둬도 돼요.'; $('holdQ').focus(); return; }
  HOLD[state.market] = { p, q, s: exOf(state.market) === 'binance' ? holdS : 1 };
  holdDone(); $('holdDlg').close(); showToast(`${labelOf(state.market)} 평단 ${fmtP(state.market, p)} 저장했어요`, 2200);
});
$('holdDlg').addEventListener('click', async e => {
  if (e.target === $('holdDlg') || e.target.closest('[data-holdclose]')) { $('holdDlg').close(); return; }
  const s = e.target.closest('[data-side]');
  if (s) { holdS = +s.dataset.side; holdSide(); return; }
  const go = e.target.closest('[data-holdgo]');
  if (go) { $('holdDlg').close(); if (go.dataset.holdgo !== state.market) select(go.dataset.holdgo); return; }
  if (e.target.closest('#holdDel')) {
    if (!(await ask({ title: '평단을 지울까요?', text: `${labelOf(state.market)}에 적어 둔 가격과 수량이 지워져요.`, ok: '지우기', danger: true }))) return;
    delete HOLD[state.market]; holdDone(); $('holdDlg').close();
  }
});
setInterval(() => { if ($('holdDlg').open && document.visibilityState === 'visible') holdRender(); }, 2000);

// ---------- 백업: 직접 만든 것만 파일 하나로 저장하고 불러옴(받아 온 시세·차트 저장분은 뺌) ----------
const BAK_JSON = { folders: 'a', track: 'o', hold: 'o', paper: 'o', tabOrder: 'a', multi: 'a', ind: '', indPrm: 'o', csrOpt: 'o', paneH: 'o', rowOpts: 'o', tfShow: 'a', pkFilter: 'o', unlocks: '' };
const BAK_TEXT = ['foldV', 'folder', 'favTo', 'paperLev', 'paperMarks', 'tf', 'tfM', 'wlSort', 'zoneAlert', 'legend', 'macroOpen', 'pickOn', 'market'];
const bakIs = k => k in BAK_JSON || BAK_TEXT.includes(k) || (k.startsWith('draw:') && CODE_RE.test(k.slice(5)));
const bakKeys = () => { const l = []; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (bakIs(k)) l.push(k); } return l; };
const bakTake = () => Object.fromEntries(bakKeys().map(k => [k, localStorage.getItem(k)]));
function bakOk(k, v) {
  if (typeof v !== 'string' || !bakIs(k)) return false;
  if (BAK_TEXT.includes(k)) return v.length < 200;
  let o; try { o = JSON.parse(v); } catch { return false; }
  const kind = k.startsWith('draw:') ? 'a' : BAK_JSON[k];
  if (kind === 'a' ? !Array.isArray(o) : kind === 'o' ? !o || typeof o !== 'object' || Array.isArray(o) : false) return false;
  if (k === 'folders') return o.length > 0 && o.every(f => f && typeof f.name === 'string' && Array.isArray(f.items));
  if (k === 'paper') return !!o.bal && Number.isFinite(o.bal.KRW) && Number.isFinite(o.bal.USDT) && !!o.pos && typeof o.pos === 'object' && Array.isArray(o.orders) && Array.isArray(o.hist);
  return true;
}
function bakSum(d) {
  const J = (k, z) => { try { return JSON.parse(d[k]) || z; } catch { return z; } };
  const f = J('folders', []), dr = Object.keys(d).filter(k => k.startsWith('draw:')).reduce((s, k) => s + J(k, []).length, 0);
  return `폴더 ${f.length}개(종목 ${f.reduce((s, x) => s + x.items.length, 0)}개) · 작도 ${dr}개 · 추적 ${Object.keys(J('track', {})).length}개 · 평단 ${Object.keys(J('hold', {})).length}개 · 가상매매 기록 ${(J('paper', {}).hist || []).length}건`;
}
// 통째로 바꿈. 도중에 실패하면(저장 공간 부족 등) 원래대로 되돌림
function bakPut(d) {
  const was = bakTake();
  const put = o => { bakKeys().forEach(k => localStorage.removeItem(k)); for (const [k, v] of Object.entries(o)) localStorage.setItem(k, v); };
  try { put(d); } catch (e) { try { put(was); } catch {} throw e; }
}
function bakReload() { store.set = () => {}; store.del = () => {}; location.reload(); } // 새로 열리기 전에 시세가 들어와 옛 기록을 덮어쓰지 않게
async function bakSave() {
  const d = new Date(), n = x => String(x).padStart(2, '0'), name = `SUBRO_backup_${d.getFullYear()}${n(d.getMonth() + 1)}${n(d.getDate())}_${n(d.getHours())}${n(d.getMinutes())}.json`;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify({ app: 'SUBRO', v: 1, at: d.toISOString(), data: bakTake() })], { type: 'application/json' }));
  a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  store.set('bakAt', String(Date.now())); bakInfo();
}
function bakInfo(msg, bad) {
  const at = +store.get('bakAt', '0') || 0;
  $('bakMsg').textContent = msg || (at ? `마지막 백업: ${trkWhen(at)} · '다운로드' 폴더에 있어요.` : '아직 백업한 적이 없어요.');
  $('bakMsg').classList.toggle('bad', !!bad);
  $('bakUndo').hidden = !store.get('bakPrev', '');
}
async function bakLoad(file) {
  let d;
  try {
    if (file.size > 5e6) throw 0;
    const o = JSON.parse(await file.text());
    if (o.app !== 'SUBRO' || !o.data || typeof o.data !== 'object') throw 0;
    d = Object.fromEntries(Object.entries(o.data).filter(([k, v]) => bakOk(k, v)));
    if (!d.folders) throw 0;
    d.at = o.at;
  } catch { bakInfo('SUBRO 백업 파일이 아니거나 내용이 깨졌어요. 바뀐 것은 없어요.', true); return; }
  const at = Date.parse(d.at); delete d.at;
  if (!(await ask({ title: '이 백업으로 바꿀까요?', text: `${at ? trkWhen(at) + '에 만든 백업: ' : ''}${bakSum(d)}. 지금 이 기기에 있는 것(${bakSum(bakTake())})은 이 내용으로 바뀌어요. 바꾼 뒤에도 설정에서 되돌릴 수 있어요.`, ok: '바꾸기', danger: true }))) return;
  bakApply(d);
}
function bakApply(d) {
  try { localStorage.setItem('bakPrev', JSON.stringify(bakTake())); bakPut(d); } catch { bakInfo('저장 공간이 모자라 불러오지 못했어요. 원래 내용은 그대로예요.', true); return; }
  try { sessionStorage.setItem('bakDone', '1'); } catch {}
  bakReload();
}
$('bakSave').addEventListener('click', () => bakSave().catch(() => bakInfo('파일을 만들지 못했어요.', true)));
$('bakLoad').addEventListener('click', () => { $('bakFile').value = ''; $('bakFile').click(); });
$('bakFile').addEventListener('change', () => { const f = $('bakFile').files[0]; if (f) bakLoad(f).finally(() => { $('bakFile').value = ''; }); }); // 비워야 같은 파일을 다시 골라도 동작함
$('bakUndo').addEventListener('click', async () => {
  let d; try { d = JSON.parse(store.get('bakPrev', '')); } catch { return; }
  if (await ask({ title: '불러오기 전으로 되돌릴까요?', text: `${bakSum(d)} 상태로 돌아가요.`, ok: '되돌리기', danger: true })) bakApply(d);
});
$('settings').addEventListener('click', () => bakInfo());
try { if (sessionStorage.getItem('bakDone')) { sessionStorage.removeItem('bakDone'); setTimeout(() => showToast('백업 내용으로 바꿨어요', 2500), 600); } } catch {}
// 앱으로 설치해 쓰는 기기에서는 저장 공간이 모자랄 때 브라우저가 기록을 지우지 않도록 부탁해 둠
if (matchMedia('(display-mode: standalone)').matches) { try { navigator.storage?.persist?.().catch(() => {}); } catch {} }
// ---------- 코인 소식: 업비트 공지와 코인 언론사 새 글 제목(중계 서버가 모아 줌). 누르면 원문으로 ----------
const NEWS = new Map(); // 코인 → { at, d }
const newsAgo = at => { const m = Math.max(0, Math.round((Date.now() - at) / 60000)); return m < 60 ? `${Math.max(1, m)}분 전` : m < 1440 ? `${Math.round(m / 60)}시간 전` : `${Math.round(m / 1440)}일 전`; };
const newsName = code => { const s = supBase(code), n = (mk('KRW-' + s) || {}).name || ''; return n.replace(/[^가-힣A-Za-z0-9 .()\/-]/g, '').slice(0, 30); };
async function newsGet(code) {
  const s = supBase(code), h = NEWS.get(s);
  if (h && !h.d.more && Date.now() - h.at < 300000) return h.d;
  if (!proxyBase) throw new Error('no relay');
  const r = await fetch(`${proxyBase}/v1/news?c=${encodeURIComponent(s)}&n=${encodeURIComponent(newsName(code))}`, { signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const o = await r.json(), ok = l => (Array.isArray(l) ? l : []).filter(x => x && typeof x.t === 'string' && /^https:\/\//.test(x.u) && x.at > 0);
  const d = { up: ok(o.up), news: ok(o.news), noUp: !!(o.err && o.err['업비트']), more: !!o.more };
  NEWS.set(s, { at: Date.now(), d });
  return d;
}
// 뉴스가 없어도 숫자로 알 수 있는 것: 오늘 오르내림, 비트코인과 비교, 평소 대비 거래대금
function newsMove(code) {
  const t = state.tickers[code], b = state.tickers['KRW-BTC'], k = pkDay[code], out = [];
  if (!t || !isFinite(t.rate)) return '';
  const p = v => `<em class="${cls(v)}">${v >= 0 ? '+' : ''}${(v * 100).toFixed(1)}%</em>`;
  out.push(`${exOf(code) === 'upbit' ? '오전 9시부터' : '24시간 동안'} ${p(t.rate)}${b && code !== 'KRW-BTC' && exOf(code) === 'upbit' ? ` (비트코인 ${p(b.rate)})` : ''}`);
  if (k && k.x.length > 4 && t.turnover > 0) { const x = k.x.slice(-20), m = t.turnover / (x.reduce((s, y) => s + y[1], 0) / x.length); if (isFinite(m)) out.push(`24시간 거래대금은 평소의 <b>${m >= 10 ? Math.round(m) : m.toFixed(1)}배</b>`); }
  return `<p class="nwmove">${out.join(' · ')}</p>`;
}
function newsLinks(code) {
  const s = supBase(code), n = newsName(code).split('(')[0].trim() || s, q = encodeURIComponent(`${n} ${s} 코인`), a = (u, t) => `<a href="${u}" target="_blank" rel="noopener noreferrer">${t}</a>`;
  return `<div class="nwlk">${a('https://www.google.com/search?tbm=nws&q=' + q, '구글 뉴스')}${a('https://search.naver.com/search.naver?where=news&sort=1&query=' + q, '네이버 뉴스')}${a('https://x.com/search?f=live&q=' + encodeURIComponent('$' + s), 'X(트위터)')}${a('https://upbit.com/service_center/notice', '업비트 공지')}</div>`;
}
function newsHtml(code, d, err) {
  const li = (x, s) => `<li><a href="${esc(x.u)}" target="_blank" rel="noopener noreferrer"><span>${esc(x.t)}</span><small>${esc(s)} · ${newsAgo(x.at)}</small></a></li>`;
  const body = err ? '<p class="hint3">소식을 받지 못했어요. 아래에서 직접 찾아보세요.</p>' : !d ? '<p class="hint3">소식을 찾는 중이에요…</p>'
    : (d.up.length || d.news.length ? `<ul class="nwl">${d.up.map(x => li(x, '업비트 공지')).join('')}${d.news.map(x => li(x, x.s || '뉴스')).join('')}</ul>` : d.more ? '<p class="hint3">소식을 찾는 중이에요…</p>' : '<p class="hint3">최근 새 글 제목에서는 이 코인을 찾지 못했어요. 뚜렷한 소식 없이 거래만 몰려 움직이는 경우도 많아요.</p>') + (d.noUp && !d.more ? '<p class="hint3">업비트 공지는 지금 받지 못했어요. 아래 업비트 공지에서 확인해 주세요.</p>' : '');
  return `<h3>소식 ${qm('news')}</h3>${newsMove(code)}${body}<p class="hint3">더 찾아보기</p>${newsLinks(code)}`;
}
async function newsShow() {
  const code = state.market, put = h => { if (state.market === code && $('newsBody').innerHTML !== h) $('newsBody').innerHTML = h; };
  put(newsHtml(code, NEWS.get(supBase(code))?.d));
  let d = null;
  // 늦게 오는 언론사가 있으면 두 번까지 이어서 채움
  for (let i = 0; i < 3; i++) {
    try { d = await newsGet(code); put(newsHtml(code, d)); } catch { if (!d) put(newsHtml(code, null, true)); return; }
    if (!d.more) return;
    await sleep(3500);
    if (state.market !== code || !$('flagDlg').open) return;
  }
}
$('flagBar').addEventListener('click', newsShow);
// ---------- 선물 상황: 바이낸스 펀딩비 3일 평균과 미결제약정 3일 변화 ----------
// 2년 기록에서 펀딩비 3일 평균이 하루 -0.2%보다 낮은 코인은 그 뒤 14일 성적이 뚜렷이 나빴음 → 목록에 경고
var FUT = { map: {}, busy: false, oi: {} }; // 선물 기호 → { at, d: 하루 평균 %, n, h: 자료 길이(시간) }
const FUT_BAD = -0.2, FUT_H = 3600e3;
try { const o = JSON.parse(store.get('fut', '{}')); for (const [k, v] of Object.entries(o && typeof o === 'object' ? o : {})) if (/^[A-Z0-9]+$/.test(k) && v && Number.isFinite(v.d) && v.h > 0 && Date.now() - v.at < 12 * FUT_H && v.at <= Date.now()) FUT.map[k] = { at: v.at, d: v.d, h: v.h }; } catch {}
// 업비트 코인에 맞는 선물 기호. 이름만 같은 다른 코인은 가격이 크게 다르므로 뺌
function futSym(code) {
  if (exOf(code) === 'binance') return code.slice(3);
  const b = labelOf(code), t = state.tickers[code], u = state.tickers['KRW-USDT'];
  for (const [p, k] of [['', 1], ['1000', 1e3], ['1000000', 1e6]]) {
    const s = p + b + 'USDT', m = prem.map[s];
    if (!m) continue;
    if (!(t && u && t.price > 0 && u.price > 0 && m.mark > 0) || Math.abs(Math.log(t.price * k / (m.mark * u.price))) > 0.3) continue;
    return s;
  }
  return null;
}
async function futFund(s) {
  const now = Date.now(), r = (await getJSON(`${BINANCE}/fundingRate?symbol=${encodeURIComponent(s)}&startTime=${now - 72 * FUT_H}&limit=1000`))
    .map(x => [+x.fundingTime, +x.fundingRate]).filter(x => x[0] > now - 72 * FUT_H && x[0] <= now + 60000 && Number.isFinite(x[1]));
  const h = r.length ? (now - r[0][0]) / FUT_H : 0;
  const o = { at: now, d: r.reduce((a, x) => a + x[1], 0) * 100 / 3, h };
  FUT.map[s] = o;
  return o;
}
const futBad = o => !!o && o.h >= 60 && o.d < FUT_BAD; // 상장한 지 얼마 안 돼 3일치가 없으면 판단하지 않음
function futBadge(code) {
  if (!FUT) return '';
  const s = futSym(code), o = s && FUT.map[s];
  return futBad(o) && Date.now() - o.at < 12 * FUT_H ? `<i class="bd fcau">펀딩 경고 ${o.d.toFixed(1)}%</i>` : '';
}
// 지금 펀딩비가 마이너스인 코인만 지난 3일치를 확인(1시간에 한 번, 한 번에 40개까지)
async function futScan() {
  if (FUT.busy || !navigator.onLine || !Object.keys(prem.map).length) return;
  FUT.busy = true;
  const codes = new Set([...Object.keys(state.markets).filter(c => c.startsWith('KRW-')), ...favs()]), want = new Map();
  for (const c of codes) {
    const s = futSym(c), p = s && prem.map[s], o = s && FUT.map[s];
    if (!p || (o && Date.now() - o.at < FUT_H)) continue;
    if (p.fund < -0.00005 || futBad(o)) want.set(s, p.fund);
  }
  let n = 0, bad = 0;
  for (const [s] of [...want].sort((a, b) => a[1] - b[1]).slice(0, 40)) {
    try { await futFund(s); n++; } catch { if (++bad >= 3) break; }
    await sleep(200);
  }
  if (n) { store.set('fut', JSON.stringify(FUT.map)); renderFlags(); }
  FUT.busy = false;
}
async function futOi(s) {
  const h = FUT.oi[s];
  if (h && Date.now() - h.at < 600000) return h.v;
  const r = (await getJSON(`${BINANCE.replace('/fapi/v1', '')}/futures/data/openInterestHist?symbol=${encodeURIComponent(s)}&period=4h&limit=19`)).map(x => [+x.timestamp, +x.sumOpenInterest]).filter(x => x[0] > 0 && x[1] > 0).sort((a, b) => a[0] - b[0]);
  const v = r.length >= 19 ? r[r.length - 1][1] / r[0][1] - 1 : null;
  FUT.oi[s] = { at: Date.now(), v };
  return v;
}
function futHtml(s, f, oi, busy) {
  const head = `<h3>선물 상황 ${qm('fut')}</h3>`;
  if (!s) return Object.keys(prem.map).length ? head + '<p class="hint3">바이낸스 선물에서 이 코인을 찾지 못했어요.</p>' : head + '<p class="hint3">바이낸스 자료를 받지 못했어요.</p>';
  if (busy) return head + '<p class="hint3">불러오는 중이에요…</p>';
  const row = (a, b, c) => `<div class="futr"><span>${a}</span><b>${b}</b><small>${c}</small></div>`;
  const fr = !f ? row('펀딩비', '-', '받지 못했어요') : f.h < 60 ? row('펀딩비 3일 평균', '-', '선물 상장한 지 3일이 안 됐어요') : row('펀딩비 3일 평균', `하루 ${f.d >= 0 ? '+' : ''}${f.d.toFixed(2)}%`, futBad(f) ? '숏에 많이 몰림' : f.d < -0.03 ? '숏이 조금 많음' : f.d > 0.06 ? '롱에 많이 몰림' : '보통');
  const or = row('미결제약정 3일 변화', oi == null ? '-' : `${oi >= 0 ? '+' : ''}${(oi * 100).toFixed(0)}%`, oi == null ? '받지 못했어요' : oi > 0.2 ? '선물 거래가 빠르게 몰림' : oi < -0.15 ? '선물에서 많이 빠져나감' : '보통');
  return head + fr + or + (futBad(f) ? `<p class="futw">지난 2년에 이런 코인은 2주 뒤 평균 7~9% 내렸어요. 같은 날 다른 코인보다 3~5%p 나빴어요.${oi > 0.2 ? ' 미결제약정까지 늘어난 경우도 비슷하게 나빴어요.' : ''} 짧게 튀는 경우도 있어 숏 신호는 아니에요.</p>` : '');
}
async function futShow() {
  const code = state.market, s = futSym(code), put = h => { if (state.market === code) $('futBody').innerHTML = h; };
  put(futHtml(s, null, null, !!s));
  if (!s) return;
  const h = FUT.map[s], [f, o] = await Promise.allSettled([h && Date.now() - h.at < 600000 ? h : futFund(s), futOi(s)]);
  put(futHtml(s, f.status === 'fulfilled' ? f.value : null, o.status === 'fulfilled' ? o.value : null));
}
$('flagBar').addEventListener('click', futShow);
// ---------- 관찰 기록: 서버가 매일 조건에 맞는 코인을 자동으로 적고 3일 뒤 결과를 남김(모두에게 같은 기록) ----------
var FWD = { at: 0, d: null, err: false };
const FW_N = 80, FW_D = 60; // 판단 기준: 끝난 거래 80번과 60일이 모두 넘으면
const fwPct = v => `<em class="${cls(v)}">${v >= 0 ? '+' : ''}${(v * 100).toFixed(1)}%</em>`;
async function fwGet() {
  if (FWD.d && Date.now() - FWD.at < 60000) return;
  if (!proxyBase) throw new Error('no relay');
  const r = await fetch(proxyBase + '/v1/forward', { signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const o = await r.json(), day = s => (/^\d{4}-\d\d-\d\d$/.test(s) ? s : null);
  if (!day(o.start) || !Array.isArray(o.tr)) throw new Error('bad');
  FWD.d = { start: o.start, done: day(o.done), last: o.last && Array.isArray(o.last.sig) ? o.last : null, tr: o.tr.filter(x => x && day(x.d) && CODE_RE.test(x.m) && x.p > 0).map(x => ({ d: x.d, m: x.m, p: +x.p, r: Number.isFinite(x.r) ? x.r : null, tp: !!x.tp, k: +x.k || 3, base: Number.isFinite(x.base) ? x.base : null })) };
  FWD.at = Date.now();
}
function fwStat(tr) {
  const a = tr.filter(x => x.r != null), avg = l => (l.length ? l.reduce((s, x) => s + x, 0) / l.length : 0), by = {};
  a.forEach(x => { by[x.d] = (by[x.d] || 0) + x.r; });
  const top = Object.keys(by).sort((p, q) => by[q] - by[p]).slice(0, 3), b = a.filter(x => x.base != null);
  return { n: a.length, avg: avg(a.map(x => x.r)), win: a.length ? a.filter(x => x.r > 0).length / a.length : 0, base: b.length ? avg(b.map(x => x.base)) : null, rest: avg(a.filter(x => !top.includes(x.d)).map(x => x.r)) };
}
const fwDay = s => `${+s.slice(5, 7)}/${+s.slice(8)}`, fwAdd = (s, k) => new Date(Date.parse(s + 'T00:00:00Z') + k * 864e5).toISOString().slice(0, 10);
function fwHtml() {
  const rule = `<div class="fwrule"><b>사는 조건</b> 일봉 RSI 40~55, 3일 연속 하락, 거래대금이 적은 편(하위 40%)<br><b>파는 방법</b> +10%에 익절, 아니면 3일 뒤 종가<br><b>비용</b> 한 번에 0.2% 뺌</div>`;
  const d = FWD.d;
  if (!d) return rule + `<p class="hint3">${FWD.err ? '기록을 받지 못했어요. 잠시 뒤 다시 열어 주세요.' : '불러오는 중이에요…'}</p>`;
  const s = fwStat(d.tr), open = d.tr.filter(x => x.r == null), end = d.tr.filter(x => x.r != null), days = d.done ? Math.max(0, Math.round((Date.parse(d.done) - Date.parse(d.start)) / 864e5) + 1) : 0;
  const ok = s.n >= FW_N && days >= FW_D, pass = ok && s.avg > 0 && s.rest > 0 && (s.base == null || s.avg > s.base);
  const verdict = !ok ? `<p class="fwv">아직 판단하기 일러요. <b>거래 ${s.n}/${FW_N}번 · ${days}/${FW_D}일</b><i style="width:${Math.round(100 * Math.min(1, s.n / FW_N, days / FW_D))}%"></i></p>`
    : `<p class="fwv ${pass ? 'ok' : 'no'}"><b>${pass ? '지금까지는 통과예요' : '통과하지 못했어요'}</b> 평균이 플러스이고, 가장 좋은 3일을 빼도 플러스이고, 아무 코인보다 나아야 통과예요.</p>`;
  const tile = (a, b) => `<div><small>${a}</small><b>${b}</b></div>`;
  const row = x => { const px = state.tickers[x.m]?.price, r = x.r != null ? x.r : px ? px / x.p - 1 : null; return `<li><button data-fwgo="${esc(x.m)}"><span class="plh"><b>${esc(labelOf(x.m))}</b>${r == null ? '' : fwPct(r)}</span><span class="plr">${x.r == null ? `${fwDay(fwAdd(x.d, 1))} 오전 9시에 ${fmtP(x.m, x.p)}원 · ${fwDay(fwAdd(x.d, 4))} 오전 9시까지` : `${fwDay(fwAdd(x.d, 1))} 매수 · ${x.tp ? `${x.k}일째 익절` : '3일 뒤 매도'}`}</span></button></li>`; };
  return rule + verdict + (s.n ? `<div class="fwt">${tile('한 번 평균', fwPct(s.avg))}${tile('이긴 비율', Math.round(s.win * 100) + '%')}${tile('아무 코인이나', s.base == null ? '-' : fwPct(s.base))}${tile('최고 3일 빼면', fwPct(s.rest))}</div>` : '')
    + `<h3>지금 보유 중 ${open.length}</h3>${open.length ? `<ul class="pll">${open.map(row).join('')}</ul>` : `<p class="hint3">${d.tr.length ? '지금은 없어요.' : `${fwDay(fwAdd(d.start, 1))} 오전 9시에 마감되는 일봉부터 기록해요.`}</p>`}`
    + (end.length ? `<h3>끝난 기록 ${end.length}</h3><ul class="pll">${end.slice(0, 60).map(row).join('')}</ul>${end.length > 60 ? '<p class="hint3">최근 60개만 보여요. 위 성적은 모두 더한 값이에요.</p>' : ''}` : '')
    + `<p class="hint3">사라는 신호가 아니에요. 과거 1년 9개월에서는 평균 +0.5%였지만 며칠의 큰 상승에 기댄 결과라, 앞으로도 맞는지 확인하는 중이에요. 앱을 꺼도 매일 오전 9시 5분쯤 자동으로 적고, 지난 기록은 고치지 않아요.${d.last ? ` 마지막 확인: ${fwDay(fwAdd(d.last.d, 1))} 오전 9시 마감, ${+d.last.n || 0}개 코인 비교.` : ''}</p>`;
}
async function fwOpen() {
  const put = () => { const h = fwHtml(); if ($('fwBody').innerHTML !== h) $('fwBody').innerHTML = h; };
  FWD.err = false; put();
  if (!$('fwDlg').open) $('fwDlg').showModal();
  $('fwDlg').scrollTop = 0;
  try { await fwGet(); } catch { FWD.err = true; }
  put();
  // 보유 중인 코인의 지금 가격
  const miss = FWD.d ? [...new Set(FWD.d.tr.filter(x => x.r == null && !state.tickers[x.m]).map(x => x.m))].slice(0, 60) : [];
  if (miss.length) { try { for (const t of await upbitSnapshot(miss)) if (!state.tickers[t.code]) state.tickers[t.code] = t; put(); } catch {} }
}
$('fwDlg').addEventListener('click', e => {
  if (e.target === $('fwDlg') || e.target.closest('[data-fwclose]')) { $('fwDlg').close(); return; }
  const go = e.target.closest('[data-fwgo]');
  if (go) { $('fwDlg').close(); if ($('paperDlg').open) $('paperDlg').close(); select(go.dataset.fwgo); location.hash = 'chart'; }
});
document.addEventListener('click', e => { if (e.target.closest('[data-fwopen]')) fwOpen(); });
// ---------- 매물대(볼륨 프로파일): 화면에 보이는 봉의 거래량을 가격대별로 쌓아 오른쪽에 가로 막대로 ----------
// 봉 하나의 거래량은 그 봉의 저가~고가에 고르게 나눠 담음(체결 하나하나의 가격은 받지 않으므로 어림값)
function volProfile(cs, from, to, n, vaPct) {
  let hi = -Infinity, lo = Infinity, tot = 0;
  for (let i = from; i <= to; i++) { const c = cs[i]; if (!(c.volume > 0)) continue; if (c.high > hi) hi = c.high; if (c.low < lo) lo = c.low; tot += c.volume; }
  if (!tot) return null;
  if (hi <= lo) { hi = lo * 1.0001; lo *= 0.9999; }
  const h = (hi - lo) / n, up = new Array(n).fill(0), dn = new Array(n).fill(0);
  for (let i = from; i <= to; i++) {
    const c = cs[i];
    if (!(c.volume > 0)) continue;
    const t = c.close >= c.open ? up : dn, a = Math.min(n - 1, Math.floor((c.low - lo) / h)), b = Math.min(n - 1, Math.floor((c.high - lo) / h));
    if (a === b) { t[a] += c.volume; continue; }
    const per = c.volume / (c.high - c.low);
    for (let k = a; k <= b; k++) t[k] += per * Math.max(0, Math.min(c.high, lo + (k + 1) * h) - Math.max(c.low, lo + k * h));
  }
  const sum = up.map((v, k) => v + dn[k]);
  let poc = 0;
  sum.forEach((v, k) => { if (v > sum[poc]) poc = k; });
  // 가장 큰 칸에서 시작해 위아래 중 큰 쪽을 붙여 가며 전체의 70%가 될 때까지
  let a = poc, b = poc, got = sum[poc];
  while (got < tot * vaPct / 100 && (a > 0 || b < n - 1)) {
    const x = a > 0 ? sum[a - 1] : -1, y = b < n - 1 ? sum[b + 1] : -1;
    if (y >= x) got += sum[++b]; else got += sum[--a];
  }
  return { lo, h, up, dn, sum, poc, a, b, tot, max: sum[poc], price: lo + (poc + 0.5) * h };
}
class VolProfile {
  constructor(get) { this.get = get; this.key = ''; this.p = null; this.views = [{ zOrder: () => 'bottom', renderer: () => ({ draw: t => this.draw(t) }) }]; }
  attached({ chart: c, series: s, requestUpdate: u }) { this.chart = c; this.series = s; this.redraw = u; }
  detached() { this.chart = null; }
  paneViews() { return this.views; }
  updateAllViews() {
    const { cs, code } = this.get();
    if (!isOn('vp') || !this.chart || !cs.length) { this.p = null; this.key = ''; return; }
    const r = this.chart.timeScale().getVisibleLogicalRange();
    if (!r) { this.p = null; this.key = ''; return; }
    const from = Math.max(0, Math.ceil(r.from)), to = Math.min(cs.length - 1, Math.floor(r.to)), l = cs[cs.length - 1];
    if (to < from) { this.p = null; this.key = ''; return; }
    const key = [code, cs.length, cs[0].time, from, to, pv('vp', 'n'), pv('vp', 'v'), to === cs.length - 1 ? l.volume + '|' + l.close : ''].join();
    if (key === this.key) return;
    this.key = key; this.code = code;
    this.p = volProfile(cs, from, to, pv('vp', 'n'), pv('vp', 'v'));
    if (this.onCalc) this.onCalc();
  }
  draw(target) {
    const p = this.p;
    if (!p) return;
    target.useBitmapCoordinateSpace(({ context: g, bitmapSize: B, horizontalPixelRatio: hr, verticalPixelRatio: vr }) => {
      const W = B.width, full = W * 0.26, y = v => this.series.priceToCoordinate(v);
      for (let k = 0; k < p.sum.length; k++) {
        if (!p.sum[k]) continue;
        const y1 = y(p.lo + (k + 1) * p.h), y0 = y(p.lo + k * p.h);
        if (y0 == null || y1 == null) continue;
        const t = Math.round(Math.min(y0, y1) * vr), hh = Math.max(1, Math.round(Math.abs(y0 - y1) * vr) - Math.max(1, Math.round(vr))), u = p.up[k] / p.max * full, d = p.dn[k] / p.max * full, on = k >= p.a && k <= p.b;
        g.fillStyle = on ? 'rgba(240,69,79,.34)' : 'rgba(240,69,79,.15)'; g.fillRect(Math.round(W - u), t, Math.ceil(u), hh);
        g.fillStyle = on ? 'rgba(61,127,255,.34)' : 'rgba(61,127,255,.15)'; g.fillRect(Math.round(W - u - d), t, Math.round(W - u) - Math.round(W - u - d), hh);
      }
      const c = y(p.price);
      if (c == null) return;
      const cy = Math.round(c * vr);
      g.save();
      g.strokeStyle = 'rgba(255,201,60,.75)'; g.lineWidth = Math.max(1, Math.round(vr)); g.setLineDash([6 * hr, 4 * hr]);
      g.beginPath(); g.moveTo(0, cy); g.lineTo(W, cy); g.stroke();
      g.restore();
    });
  }
}
// 표시용 반올림(가격 자릿수에 맞춤)
const tickRound = (code, v) => +v.toFixed(pdec(code, v));
const vpMain = new VolProfile(() => ({ cs: state.candles, code: state.market }));
// 가장 많이 거래된 가격은 왼쪽 위 지표 값 줄에(차트 위에 쓰면 캔들과 겹침). 화면을 옮기면 그 글자만 고침
function vpText() { const p = vpMain.p; return p && vpMain.code === state.market ? `매물 최다 ${fmtP(state.market, tickRound(state.market, p.price))}` : ''; }
vpMain.onCalc = () => { const e = $('legVp'); if (e) e.textContent = vpText(); };
candleS.attachPrimitive(vpMain);
var vpReady = true;
// ---------- RSI 다이버전스: 가격과 RSI의 저점(고점)끼리 이은 방향이 반대인 자리를 선으로 ----------
// 저점·고점은 양옆 w봉보다 낮거나(높거나) 같을 때만. 오른쪽 w봉이 마감된 뒤에야 확정되므로 그만큼 늦게 나오고, 나온 뒤에는 바뀌지 않음
// 업비트 원화 코인 2년 일봉으로 재 보니 아무 때나 산 것과 성적 차이가 거의 없었음 → 폴더 뱃지로는 쓰지 않고 차트 표시만
function rsiDivs(cs, r, w, far) {
  const out = [], n = cs.length - 1; // 마지막 봉은 아직 안 끝났으므로 뺌
  for (const s of [1, -1]) {
    let last = -1;
    for (let i = Math.max(20, w + 15); i + w < n; i++) {
      let ok = r[i] != null;
      for (let j = i - w; ok && j <= i + w; j++) if (r[j] == null || s * r[j] < s * r[i]) ok = false;
      if (!ok) continue;
      const p = k => (s > 0 ? cs[k].low : cs[k].high);
      if (last >= 0 && i - last >= 5 && i - last <= far && s * p(i) < s * p(last) && s * r[i] > s * r[last])
        out.push({ s, a: last, b: i, t: [cs[last].time, cs[i].time], p: [p(last), p(i)], r: [r[last], r[i]] });
      last = i;
    }
  }
  return out.sort((x, y) => x.b - y.b);
}
// 이름표가 서로 겹치지 않게: 한 번 그리는 동안 적은 자리를 차트마다 기억해 두고, 겹치면 위나 아래로 옮김
const LBL = new WeakMap();
function lblSpot(chart, id, x, y, w, h, dir, H) {
  const m = LBL.get(chart) || new Map(), hit = v => [...m].some(([k, q]) => k !== id && x < q.x + q.w && q.x < x + w && v < q.y + q.h && q.y < v + h);
  const c = v => Math.max(0, Math.min(H - h, v)); let v = c(y);
  for (let k = 1; k <= 8 && hit(v); k++) v = c(y + dir * (k <= 4 ? k : 4 - k) * (h + 1));
  m.set(id, { x, y: v, w, h }); LBL.set(chart, m);
  return v;
}
const lblFree = (chart, id) => { const m = chart && LBL.get(chart); if (m) m.delete(id); };
const DVG_C = { 1: '#b8f34a', '-1': '#ff9f45' };
// which: 'p' 캔들 위, 'r' RSI 창 위
class DivLines {
  constructor(get, which) { this.get = get; this.which = which; this.key = ''; this.list = []; this.views = [{ zOrder: () => 'top', renderer: () => ({ draw: t => this.draw(t) }) }]; }
  attached({ chart: c, series: s, requestUpdate: u }) { this.chart = c; this.series = s; this.redraw = u; }
  detached() { this.chart = null; }
  paneViews() { return this.views; }
  updateAllViews() {
    const { cs, code } = this.get(), n = cs.length;
    if (!isOn('dvg') || !this.chart || n < 40) { this.list = []; this.key = ''; return; }
    const key = [code, n, cs[0].time, cs[n - 1].time, cs[n - 2].close, pv('rsi', 'n'), pv('dvg', 'w'), pv('dvg', 'f')].join();
    if (key === this.key) return;
    this.key = key;
    const c = cs.filter(x => !x.fill);
    this.list = rsiDivs(c, rsi(c.map(x => x.close), pv('rsi', 'n')), pv('dvg', 'w'), pv('dvg', 'f'));
  }
  draw(target) {
    if (!this.list.length || !this.chart) return;
    const ts = this.chart.timeScale();
    target.useBitmapCoordinateSpace(({ context: g, bitmapSize: B, horizontalPixelRatio: hr, verticalPixelRatio: vr }) => {
      const named = {};
      if (this.which === 'p') { lblFree(this.chart, 'dvg1'); lblFree(this.chart, 'dvg-1'); }
      g.save();
      g.lineCap = 'round'; g.font = `600 ${Math.round(10.5 * vr)}px system-ui,sans-serif`;
      for (let k = this.list.length - 1; k >= 0; k--) {
        const d = this.list[k], x = d.t.map(t => ts.timeToCoordinate(t)), y = d[this.which].map(v => this.series.priceToCoordinate(v));
        if ([...x, ...y].some(v => v == null) || x[1] < 0 || x[0] * hr > B.width) continue;
        const off = d.s * (this.which === 'p' ? 5 : 3) * vr, X = x.map(v => v * hr), Y = y.map(v => v * vr + off);
        g.strokeStyle = g.fillStyle = DVG_C[d.s]; g.lineWidth = 2 * vr;
        g.beginPath(); g.moveTo(X[0], Y[0]); g.lineTo(X[1], Y[1]); g.stroke();
        for (const q of [0, 1]) { g.beginPath(); g.arc(X[q], Y[q], 2.6 * vr, 0, 7); g.fill(); }
        // 이름은 화면에서 가장 최근 것에만(캔들 쪽)
        if (this.which !== 'p' || named[d.s]) continue;
        named[d.s] = 1;
        const s = d.s > 0 ? '상승 다이버전스' : '하락 다이버전스', w = g.measureText(s).width, h = 15 * vr;
        const lx = Math.max(2 * hr, Math.min(B.width - w - 10 * hr, X[1] - w / 2 - 4 * hr)), ly = lblSpot(this.chart, 'dvg' + d.s, lx, d.s > 0 ? Y[1] + 6 * vr : Y[1] - 6 * vr - h, w + 8 * hr, h, d.s, B.height);
        g.fillStyle = 'rgba(14,17,22,.78)'; g.fillRect(lx, ly, w + 8 * hr, h);
        g.fillStyle = DVG_C[d.s]; g.textBaseline = 'middle'; g.fillText(s, lx + 4 * hr, ly + h / 2 + vr / 2);
      }
      g.restore();
    });
  }
}
const dvgMain = new DivLines(() => ({ cs: state.candles, code: state.market }), 'p');
candleS.attachPrimitive(dvgMain);
var dvgR = null, dvgReady = true;
// 지표 창을 새로 만들면 RSI 선도 새것이라 다시 붙임
function dvgBind(list, get) {
  const x = isOn('dvg') && list.find(q => q.id === 'rsi' && q.key === 'r');
  if (!x) return null;
  const v = new DivLines(get, 'r'); x.series.attachPrimitive(v); return v;
}

// ---------- 추세선: 최근 90봉의 저점들을 받치는 상승선, 고점들을 누르는 하락선을 자동으로 ----------
// '추세돌파' 폴더(trendBreak)와 비슷한 계산을 어느 차트 간격에서나. 일봉에서 그 폴더에 잡힌 코인은 폴더의 하락선(drawTrd)을 그대로 씀. s 1 상승(저점), -1 하락(고점). br: 넘어선 지 몇 봉째(0이면 아직 안 넘음)
// 업비트 2년 일봉(같은 날 평균 대비 7일): 상승선 안쪽 -0.1%p, 닿고 지킴 0.0, 이탈한 날 +0.1 / 하락선 안쪽 +0.1, 닿고 막힘 0.0, 돌파한 날 -0.5 → 매매 신호로 쓰지 않음
// 양옆 3봉보다 낮은(높은) 꺾인 자리 둘(10봉 이상 떨어진)을 이은 선 가운데, 종가가 한 번도 안 넘은 것만. 여러 번 닿고, 지금 가격에 가깝고, 긴 선을 고름
function tlFind(cs, s, day) {
  const n = cs.length - 1, y = i => s * (s > 0 ? cs[i].low : cs[i].high), c = i => s * cs[i].close, P = [], lo = Math.max(3, n - 105);
  for (let k = lo; k <= n - 3; k++) { let ok = true; for (let j = k - 3; ok && j <= k + 3; j++) if (y(j) < y(k) || (j < k && y(j) === y(k))) ok = false; if (ok) P.push(k); }
  const at = e => {
    let tr = 0, best = null; for (let k = e - 13; k <= e; k++) tr += (cs[k].high - cs[k].low) / 14;
    for (const a of P) for (const b of P) {
      if (a < e - 90 || b - a < 10 || b > e - 3) continue;
      const m = (y(b) - y(a)) / (b - a), f = k => y(a) + m * (k - a);
      if (!(m > 0) || m * (e - a) < (day ? 0.1 * Math.abs(y(a)) : tr * 3)) continue; // 거의 평평한 선은 뺌
      let ok = true, t = 2, last = -9;
      for (let k = a + 1; ok && k < e; k++) {
        if (c(k) < f(k) - tr * 1e-6 || y(k) < f(k) - tr * 0.5) ok = false;
        else if (k !== b && Math.abs(k - a) > 3 && Math.abs(k - b) > 3 && k - last > 3 && y(k) <= f(k) + tr * 0.25) { t++; last = k; }
      }
      if (!ok) continue;
      const q = t - Math.min(4, Math.abs(c(e) - f(e)) / (tr * 3)) + (b - a) / 90;
      if (!best || q > best.q) best = { s, a, b, m: s * m, p: s * y(a), q, t };
    }
    return best;
  }, in_ = (r, k) => s * (cs[k].close - r.p - r.m * (k - r.a)) >= 0;
  if (n < 45) return null;
  for (let d = 0; d <= 15 && n - d > 42; d++) { const e = n - d, r = at(e); if (r && !in_(r, e) && !in_(r, n)) return { ...r, br: d + 1 }; }
  const r = at(n);
  return r && in_(r, n) ? { ...r, br: 0 } : null;
}
const TL_C = { 1: '#5fe0ba', '-1': '#ff8fa3' };
const tlName = (l, day) => (l.s > 0 ? '상승 추세선' : '하락 추세선') + (l.br ? ` ${l.s > 0 ? '이탈' : '돌파'} ${l.br === 1 ? (day ? '오늘' : '지금 봉') : l.br + (day ? '일째' : '봉째')}` : '');
class TrendLines {
  constructor(get) { this.get = get; this.key = ''; this.list = []; this.views = [{ zOrder: () => 'top', renderer: () => ({ draw: t => this.draw(t) }) }]; }
  attached({ chart: c, series: s, requestUpdate: u }) { this.chart = c; this.series = s; this.redraw = u; }
  detached() { this.chart = null; }
  paneViews() { return this.views; }
  updateAllViews() {
    const { cs, code, day, skip } = this.get(), n = cs.length;
    if (!isOn('tl') || !this.chart || n < 45) { this.list = []; this.key = ''; return; }
    const z = cs[n - 1], key = [code, day, !!skip, n, cs[0].time, z.time, z.close, z.low, z.high].join();
    if (key === this.key) return;
    this.key = key; this.day = day;
    this.list = (skip ? [1] : [1, -1]).map(s => tlFind(cs, s, day)).filter(Boolean).map(l => ({ ...l, n: n - 1, t: [cs[l.a].time, z.time], dots: [l.a, l.b] }));
  }
  draw(target) {
    if (!this.list.length || !this.chart) { for (const s of [1, -1]) lblFree(this.chart, 'tl' + s); return; }
    const ts = this.chart.timeScale();
    target.useBitmapCoordinateSpace(({ context: g, bitmapSize: B, horizontalPixelRatio: hr, verticalPixelRatio: vr }) => {
      g.save(); g.font = `600 ${Math.round(10.5 * vr)}px system-ui,sans-serif`;
      for (const s of [1, -1]) lblFree(this.chart, 'tl' + s);
      for (const l of this.list) {
        const [x0, x1] = l.t.map(t => ts.timeToCoordinate(t));
        if (x0 == null || x1 == null || x1 < 0 || x0 * hr > B.width) continue;
        const X = k => (x0 + (x1 - x0) * (k - l.a) / (l.n - l.a)) * hr, Y = k => { const v = this.series.priceToCoordinate(l.p + l.m * (k - l.a)); return v == null ? null : v * vr; };
        const e = l.n + 4, ya = Y(l.a), ye = Y(e);
        if (ya == null || ye == null) continue;
        g.strokeStyle = g.fillStyle = TL_C[l.s]; g.lineWidth = 2 * vr; g.globalAlpha = l.br ? 0.85 : 1;
        g.setLineDash(l.br ? [5 * hr, 4 * hr] : [10 * hr, 4 * hr]);
        g.beginPath(); g.moveTo(X(l.a), ya); g.lineTo(X(e), ye); g.stroke(); g.setLineDash([]);
        for (const k of l.dots) { g.beginPath(); g.arc(X(k), Y(k), 2.8 * vr, 0, 7); g.fill(); }
        g.globalAlpha = 1;
        // 이름은 화면에 보이는 선의 앞쪽 1/3 지점(끝에 두면 최근 봉을 가림)
        const a = Math.max(0, X(l.a)), z = Math.min(B.width, X(l.n)), lx0 = a + (z - a) / 3, f = (lx0 - X(l.a)) / (X(e) - X(l.a)), yy = ya + (ye - ya) * f;
        const s = tlName(l, this.day), w = g.measureText(s).width, h = 15 * vr, lx = Math.max(2 * hr, Math.min(B.width - w - 10 * hr, lx0 - w / 2)), ly = lblSpot(this.chart, 'tl' + l.s, lx, l.s > 0 ? yy + 7 * vr : yy - 7 * vr - h, w + 8 * hr, h, l.s, B.height);
        g.fillStyle = 'rgba(14,17,22,.78)'; g.fillRect(lx, ly, w + 8 * hr, h);
        g.fillStyle = TL_C[l.s]; g.textBaseline = 'middle'; g.fillText(s, lx + 4 * hr, ly + h / 2 + vr / 2);
      }
      g.restore();
    });
  }
}
const tlMain = new TrendLines(() => ({ cs: state.candles, code: state.market, day: state.tf.id === '1d', skip: state.tf.id === '1d' && !!(TRD && TRD.line[state.market]) }));
candleS.attachPrimitive(tlMain);
// ---------- 주요 지지·저항: 최근 200일 일봉에서 가격이 두 번 이상 돌아선 자리 가운데 지금 가격에 가까운 것 ----------
// 업비트 원화 코인 2년 기록(닿은 뒤 1ATR 튕김 vs 뚫림): 돌아선 자리만으로는 아무 가격과 거의 같았고,
// 최근 60일 피보나치 되돌림과 겹치면 조금 나았음(지지 43→47%, 저항 45→48%). 그래도 절반이 안 되므로 신호가 아니라 참고 표시로만
const FIBR = [0.236, 0.382, 0.5, 0.618, 0.786];
function srLevels(cs, w = 3) {
  const n = cs.length - 1; // 마지막 봉은 아직 안 끝났으므로 뺌
  if (n < 30) return null;
  let a = 0;
  for (let i = n - 14; i < n; i++) a += Math.max(cs[i].high, cs[i - 1].close) - Math.min(cs[i].low, cs[i - 1].close);
  a /= 14;
  if (!(a > 0)) return null;
  const pv = [];
  for (let i = w; i + w < n; i++) {
    let hi = true, lo = true;
    for (let j = i - w; j <= i + w; j++) { if (cs[j].high > cs[i].high) hi = false; if (cs[j].low < cs[i].low) lo = false; }
    if (hi) pv.push([cs[i].high, i]);
    if (lo) pv.push([cs[i].low, i]);
  }
  // 가까운(반 ATR 안) 자리끼리 묶고, 많이 모인 곳부터 하나씩 떼어 냄
  pv.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  const tol = a / 2, cnt = pv.map(p => pv.filter(q => Math.abs(q[0] - p[0]) <= tol).length), used = new Set(), out = [];
  for (const k of pv.map((_, i) => i).sort((x, y) => cnt[y] - cnt[x])) {
    if (used.has(k)) continue;
    const m = pv.filter((q, j) => !used.has(j) && Math.abs(q[0] - pv[k][0]) <= tol);
    pv.forEach((q, j) => { if (m.includes(q)) used.add(j); });
    let t = 0, last = -99;
    for (const i of m.map(q => q[1]).sort((x, y) => x - y)) if (i - last >= w) { t++; last = i; }
    const ps = m.map(q => q[0]).sort((x, y) => x - y);
    if (t >= 2) out.push({ p: (ps[ps.length >> 1] + ps[(ps.length - 1) >> 1]) / 2, lo: ps[0], hi: ps[ps.length - 1], n: t });
  }
  // 최근 60일의 고점과 저점을 잇고, 나중에 나온 쪽에서 되돌린 비율
  let H = Math.max(0, n - 60), D = H;
  for (let i = H; i < n; i++) { if (cs[i].high > cs[H].high) H = i; if (cs[i].low < cs[D].low) D = i; }
  const hi = cs[H].high, lo = cs[D].low, fib = FIBR.map(q => [q, H > D ? hi - (hi - lo) * q : lo + (hi - lo) * q]);
  for (const x of out) { const f = fib.slice().sort((u, v) => Math.abs(u[1] - x.p) - Math.abs(v[1] - x.p))[0]; if (Math.abs(f[1] - x.p) <= a * 0.35) x.f = f[0]; }
  // 두 번 돌아선 자리가 모자란 쪽을 채울 후보: 피보나치 자리와 60일 고점·저점
  const more = [...fib.map(f => ({ p: f[1], t: '피보 ' + f[0] })), { p: hi, t: '60일 고점' }, { p: lo, t: '60일 저점' }].map(x => ({ ...x, lo: x.p, hi: x.p, n: 0 }));
  return { atr: a, list: out, more, cs: cs.slice(-40) };
}
// 지금 가격 위아래로 n개씩: 가까운 것부터 고르되 피보나치와 겹친 가장 가까운 자리는 꼭 넣음. 서로 너무 붙은 자리는 하나만. 방금 뚫려 역할이 바뀐 자리는 먼저 넣어서 사라지지 않게 함
function srNear(L, price, n) {
  const pick = s => {
    const near = l => l.filter(x => s * (x.p - price) > 0 && Math.abs(x.p / price - 1) <= 0.4).sort((x, y) => s * (x.p - y.p)), c = near(L.list), k = c.find(x => x.f), fl = [...c, ...near(L.more.filter(x => !/피보/.test(x.t)))].sort((x, y) => s * (x.p - y.p)).find(x => srFlip(L.cs, x.p, price, L.atr)), r = fl ? [fl] : [];
    if (k && k !== fl && r.length < n && !r.some(y => Math.abs(y.p - k.p) < L.atr * 0.8)) r.push(k);
    for (const x of [...c, ...near(L.more)]) if (r.length < n && !r.some(y => Math.abs(y.p - x.p) < L.atr * 0.8)) r.push(x);
    return r.sort((x, y) => s * (x.p - y.p)).map(x => ({ ...x, s }));
  };
  return [...pick(1), ...pick(-1)];
}
// 역할이 바뀐 자리: 닷새 넘게 한쪽에 있다가 20일 안에 일봉 종가가 반대로 넘어가 그대로 있는 선. s 1이면 깨진 지지(이제 저항), -1이면 뚫은 저항(이제 지지)
// 오늘 봉은 마감 전이라 now로 따로 알림. 2년 기록(깨진 지지 5천여 번)으로 재 보니 이런 선이 아무 선보다 더 잘 막지는 않았고(72% 대 74%),
// 다음 자리로 먼저 간 비율도 같은 날 다른 코인의 같은 거리와 같았음(58% 대 59%) → 위치를 읽는 데만 씀
// c: 확실한지(하루 평균 움직임의 30% 넘게 넘었거나 이틀 이상 유지). 저항을 살짝 넘은 경우 82%, 확실히 넘은 경우 66%, 이틀 유지한 경우 60%가 10일 안에 되돌아왔음
// fk: 닷새 안에 넘었다가 종가로 되돌아온 속임수. s는 넘으려던 방향 그대로
function srFlip(cs, L, price, a) {
  const n = cs.length - 1, sd = i => (cs[i].close >= L ? 1 : -1);
  if (n < 12) return null;
  const held = i => { let k = 0; while (i - k >= 0 && k < 5 && sd(i - k) === sd(i)) k++; return k >= 5; };
  const now = price >= L ? 1 : -1, last = sd(n - 1);
  if (now !== last) return held(n - 1) ? { s: -now, d: 0, now: true } : null;
  let i = n - 1;
  while (i > 0 && n - i < 20 && sd(i - 1) === last) i--;
  if (i < 1 || sd(i - 1) === last) return null;
  if (held(i - 1)) return { s: -last, d: n - i, c: n - i >= 2 || Math.abs(cs[n - 1].close - L) >= (a || 0) * 0.3 };
  let j = i - 1;
  while (j > 0 && sd(j - 1) === -last) j--;
  return n - i <= 5 && i - j <= 5 && j > 0 && held(j - 1) ? { s: last, d: n - i, fk: true } : null;
}
const flipTxt = f => (f.now ? (f.s > 0 ? '지지 깨는 중(마감 전)' : '저항 넘는 중(마감 전)') : f.fk ? (f.s > 0 ? '속임수 이탈' : '속임수 돌파') : f.s > 0 ? (f.c ? '깨진 지지' : '지지 깨짐 확인 중') : f.c ? '뚫은 저항' : '저항 돌파 확인 중');
var LV = { map: {}, busy: {} };
async function lvLoad(code) {
  const x = LV.map[code];
  if (LV.busy[code] || (x && Date.now() - x.at < (x.L ? 1800e3 : 60e3)) || !navigator.onLine) return;
  LV.busy[code] = 1;
  let L = x ? x.L : null;
  try { L = srLevels(await EX[exOf(code)].candles(code, TF.find(t => t.id === '1d'))); } catch {}
  LV.map[code] = { L, at: Date.now() };
  delete LV.busy[code];
  if (code === state.market) { lvMain.redraw?.(); if (state.candles.length) legend(); }
}
const lvPrice = code => { const t = state.tickers[code], l = state.candles[state.candles.length - 1]; return (t && t.price) || (l && l.close) || 0; };
function lvNow(code) {
  const x = LV.map[code], p = lvPrice(code);
  return isOn('lv') && x && x.L && p ? srNear(x.L, p, pv('lv', 'n')).map(v => ({ ...v, d: v.p / p - 1, fl: /피보/.test(v.t || '') ? null : srFlip(x.L.cs, v.p, p, x.L.atr) })) : [];
}
const LV_C = { 1: '#ff9fb8', '-1': '#5fe0c0' };
class SrLines {
  constructor() { this.list = []; this.views = [['bottom', 0], ['top', 1]].map(([z, k]) => ({ zOrder: () => z, renderer: () => ({ draw: t => this.draw(t, k) }) })); } // 선은 캔들 뒤, 글자는 캔들 앞
  attached({ chart: c, series: s, requestUpdate: u }) { this.chart = c; this.series = s; this.redraw = u; }
  detached() { this.chart = null; }
  paneViews() { return this.views; }
  updateAllViews() { this.list = this.chart && state.candles.length ? lvNow(state.market) : []; }
  draw(target, text) {
    if (!this.list.length) return;
    target.useBitmapCoordinateSpace(({ context: g, bitmapSize: B, horizontalPixelRatio: hr, verticalPixelRatio: vr }) => {
      const Y = v => this.series.priceToCoordinate(v), seen = [];
      g.save();
      g.font = `600 ${Math.round(10.5 * vr)}px system-ui,sans-serif`; g.textBaseline = 'middle';
      for (const x of this.list.slice().sort((p, q) => !!q.f - !!p.f)) {
        const y = Y(x.p), t = Y(x.hi), b = Y(x.lo);
        if (y == null || t == null || b == null || y < 0 || y * vr > B.height) continue;
        const cy = Math.round(y * vr) + 0.5;
        if (!text) {
        g.globalAlpha = x.f ? 0.2 : 0.07; g.fillStyle = LV_C[x.s]; g.fillRect(0, t * vr, B.width, Math.max(2 * vr, (b - t) * vr));
        g.globalAlpha = x.f ? 1 : 0.6; g.strokeStyle = LV_C[x.s]; g.lineWidth = Math.max(1, Math.round(vr * (x.f ? 1.6 : 1))); g.setLineDash(x.f ? [] : [2 * hr, 4 * hr]);
        g.beginPath(); g.moveTo(0, cy); g.lineTo(B.width, cy); g.stroke();
        continue; }
        if (seen.some(q => Math.abs(q - y) < 16)) continue;
        seen.push(y);
        const s = `${x.s > 0 ? '저항' : '지지'} ${pct(x.d)} · ${x.fl ? flipTxt(x.fl) : x.t || x.n + '번'}${x.f ? ` + 피보 ${x.f}` : ''}`, w = g.measureText(s).width + 8 * hr, h = 15 * vr, lx = 6 * hr;
        g.globalAlpha = 1; g.setLineDash([]); g.fillStyle = 'rgba(14,17,22,.82)'; g.fillRect(lx, cy - h / 2, w, h);
        g.fillStyle = LV_C[x.s]; g.fillText(s, lx + 4 * hr, cy + vr / 2);
      }
      g.restore();
    });
  }
}
// 화면 밖에 있어도 알 수 있게 가장 가까운 두 자리는 왼쪽 위 글자로도
function lvText() {
  const l = lvNow(state.market), f = (s, n) => { const x = l.find(q => q.s === s); return `<i style="color:${LV_C[s]}">${n} ${x ? `${fmtP(state.market, tickRound(state.market, x.p))} (${pct(x.d)}${x.f ? '·겹침' : ''})` : '없음'}</i>`; };
  return LV.map[state.market] && LV.map[state.market].L ? f(1, '저항') + f(-1, '지지') : '';
}
const lvMain = new SrLines();
candleS.attachPrimitive(lvMain);
var lvReady = true;
setInterval(() => { if (document.visibilityState === 'visible' && isOn('lv') && $('chart').offsetParent && state.candles.length) lvLoad(state.market); }, 1000);
// ---------- 여러 차트: 종목마다 차트를 위아래로 쌓아 보기 ----------
// 시간축과 십자선만 맞추고, 가격축·지표는 차트마다 따로(가격대가 달라도 각자 자동으로 맞춤)
const M_MAX = 8;
const M = {
  codes: (() => { try { const v = JSON.parse(store.get('multi', 'null')); if (Array.isArray(v)) return cleanList(v).slice(0, M_MAX); } catch {} return ['KRW-BTC', 'KRW-ETH', 'KRW-XRP']; })(),
  charts: new Map(),   // code → { code, el, chart, candleS, volS, ind: [], marks, cs, loadedAt, tf }
  active: null,        // 사용자가 지금 만지는 차트(여기서만 시간축·십자선을 다른 차트로 전달)
  picking: false,      // 검색 창이 '여러 차트에 추가' 모드인지
  view: null,          // 간격을 바꾸기 전 보던 위치
};
const mSave = () => store.set('multi', JSON.stringify(M.codes));
function multiOpen() { return !$('vMulti').hidden; }
// 가격축 너비를 같게 해서 차트끼리 시간 위치가 위아래로 맞게 함
const M_AXIS_W = 92;

function mCard(code) {
  const el = document.createElement('article');
  el.className = 'mcard';
  el.dataset.code = code;
  el.innerHTML = `
    <div class="mhead">
      <button class="mname" data-mopen="${esc(code)}">${avatar(code)}<span><b>${esc(exOf(code) === 'binance' ? labelOf(code) : nameOf(code))}</b>${exBadge(code)}<span class="mflag">${flagBadge(code)}</span><small>${esc(exOf(code) === 'binance' ? '바이낸스 선물' : labelOf(code) + '/KRW')}</small></span></button>
      <span class="mpx"><b>-</b><small>&nbsp;</small></span>
      <button class="mdel ghost icon" data-mdel="${esc(code)}" aria-label="${esc(labelOf(code))} 차트 빼기">✕</button>
    </div>
    <div class="mchart"></div>
    <div class="mmsg">차트를 불러오는 중…</div>`;
  return el;
}

function mCreate(code) {
  const el = mCard(code);
  mDragBind(el);
  $('mlist').appendChild(el);
  const box = el.querySelector('.mchart');
  const chart = LC.createChart(box, {
    autoSize: true,
    layout: { background: { color: '#101318' }, textColor: '#8a93a3', fontSize: 11, panes: { separatorColor: '#252b35', separatorHoverColor: '#3a4250', enableResize: false } },
    grid: { vertLines: { color: '#1b2029' }, horzLines: { color: '#1b2029' } },
    rightPriceScale: { borderColor: '#252b35', minimumWidth: M_AXIS_W, scaleMargins: { top: 0.1, bottom: 0.2 } },
    timeScale: { borderColor: '#252b35', timeVisible: true, secondsVisible: false, rightOffset: 6 },
    crosshair: { mode: LC.CrosshairMode.Normal },
    localization: { locale: 'ko-KR' },
    // 휠은 화면 스크롤에 양보(확대는 Ctrl+휠), 손가락 세로 밀기도 화면 스크롤
    handleScroll: { mouseWheel: false, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: false },
    handleScale: { mouseWheel: false, pinch: true, axisPressedMouseMove: true },
  });
  const candleS = chart.addSeries(LC.CandlestickSeries, { upColor: UP, downColor: DOWN, borderUpColor: UP, borderDownColor: DOWN, wickUpColor: UP, wickDownColor: DOWN });
  candleS.applyOptions(fitCandle(chart, () => o.cs));
  const o = { code, el, chart, candleS, volS: null, ind: [], marks: LC.createSeriesMarkers(candleS, []), cs: [], loadedAt: 0, tf: null, timer: null };
  o.vp = new VolProfile(() => ({ cs: o.cs, code }));
  candleS.attachPrimitive(o.vp);
  o.dvg = new DivLines(() => ({ cs: o.cs, code }), 'p');
  candleS.attachPrimitive(o.dvg);
  o.tl = new TrendLines(() => ({ cs: o.cs, code, day: o.tf === '1d' }));
  candleS.attachPrimitive(o.tl);
  M.charts.set(code, o);
  mBuild(o);

  // 이 차트를 만지는 동안만 동기화를 내보냄
  const mine = () => { M.active = o; };
  box.addEventListener('pointerenter', mine);
  box.addEventListener('pointerdown', mine);
  box.addEventListener('touchstart', mine, { passive: true });
  // Ctrl(맥은 Cmd)+휠 또는 트랙패드 핀치: 확대·축소. 그냥 휠은 화면 스크롤
  box.addEventListener('wheel', e => {
    if (!(e.ctrlKey || e.metaKey)) return;
    e.preventDefault();
    M.active = o;
    const ts = chart.timeScale(), r = ts.getVisibleLogicalRange();
    if (!r) return;
    const k = e.deltaY > 0 ? 1.15 : 1 / 1.15, w = Math.max(10, Math.min(2000, (r.to - r.from) * k));
    ts.setVisibleLogicalRange({ from: r.to - w, to: r.to });
  }, { passive: false });

  chart.timeScale().subscribeVisibleTimeRangeChange(range => {
    if (M.active !== o || !range) return;
    for (const x of M.charts.values()) if (x !== o && x.cs.length) { try { x.chart.timeScale().setVisibleRange(range); } catch {} }
  });
  chart.subscribeDblClick(() => { if ([...M.charts.values()].some(x => viewMoved(x.chart, x.cs.length))) fitMulti(); });
  chart.subscribeCrosshairMove(p => {
    if (M.active !== o) return;
    for (const x of M.charts.values()) {
      if (x === o) continue;
      const c = p && p.time ? x.cs.find(y => y.time === p.time) : null;
      if (c) x.chart.setCrosshairPosition(c.close, c.time, x.candleS); else x.chart.clearCrosshairPosition();
    }
  });
  return o;
}

// 켜 둔 지표를 그림: 캔들 위 지표 + 아래 창 지표
function mBuild(o) {
  o.dirty = true;
  if (o.vp) { o.vp.key = ''; o.vp.redraw?.(); }
  o.ind.forEach(x => o.chart.removeSeries(x.series));
  o.ind = [];
  if (o.volS) { o.chart.removeSeries(o.volS); o.volS = null; }
  if (isOn('vol')) {
    o.volS = o.chart.addSeries(LC.HistogramSeries, { priceScaleId: 'vol', priceFormat: { type: 'volume' }, lastValueVisible: false, priceLineVisible: false });
    o.chart.priceScale('vol').applyOptions({ scaleMargins: { top: 0.84, bottom: 0 } });
  }
  o.candleS.priceScale().applyOptions({ scaleMargins: { top: 0.1, bottom: isOn('vol') ? 0.2 : 0.06 } });
  for (const d of IND) {
    if (!d.on || d.pane !== 'main' || !SPEC[d.id]) continue;
    for (const [key, ln] of Object.entries(SPEC[d.id].lines)) {
      if (d.id === 'csr' && CSR_KEY_OPT[key] && !csrOpt(CSR_KEY_OPT[key])) continue;
      const s = o.chart.addSeries(LC.LineSeries, {
        color: ln.color, lineWidth: ln.lineWidth || 1, lineStyle: ln.lineStyle || 0, lineType: ln.steps ? 1 : 0,
        lineVisible: !ln.dots, pointMarkersVisible: !!ln.dots, pointMarkersRadius: 1.6,
        priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false,
        ...fitLine(o.chart, () => o.cs),
        ...(ln.breaks ? { autoscaleInfoProvider: () => null } : {}),
      });
      o.ind.push({ id: d.id, key, series: s, breaks: !!ln.breaks });
    }
  }
  // 아래 창 지표(RSI·스토캐스틱 RSI 등): 종목마다 자기 창에, 메인 차트에서 정한 수치·높이 비율 그대로
  let pane = 0;
  for (const d of IND) {
    if (!d.on || d.pane !== 'sub' || !SPEC[d.id]) continue;
    const sp = SPEC[d.id];
    pane++;
    if (sp.hist) {
      const h = o.chart.addSeries(LC.HistogramSeries, { priceLineVisible: false, lastValueVisible: false, base: 0, priceFormat: { type: 'custom', formatter: v => fmtP(o.code, v), minMove: 1e-8 } }, pane);
      o.ind.push({ id: d.id, key: sp.hist, series: h, hist: true });
    }
    let first = null;
    for (const [key, ln] of Object.entries(sp.lines)) {
      const s = o.chart.addSeries(LC.LineSeries, {
        color: ln.color, lineWidth: ln.lineWidth || 1, lineStyle: ln.lineStyle || 0,
        lineVisible: !ln.dots, pointMarkersVisible: !!ln.dots, pointMarkersRadius: 1.6,
        priceLineVisible: false, lastValueVisible: !!ln.lastValueVisible, crosshairMarkerVisible: false,
        ...(sp.fixed ? { autoscaleInfoProvider: () => ({ priceRange: { minValue: sp.fixed[0], maxValue: sp.fixed[1] } }) } : {}),
        priceFormat: { type: 'custom', formatter: sp.own ? sp.fmt : v => fmtP(o.code, v), minMove: 1e-8 },
      }, pane);
      first = first || s;
      o.ind.push({ id: d.id, key, series: s });
    }
    if (sp.levels && first) {
      const lv = typeof sp.levels === 'function' ? sp.levels() : sp.levels;
      const zone = ZONE_KEY[d.id] && lv.length === 2;
      lv.forEach((v, j) => first.createPriceLine({ price: v, color: zone ? (j ? ZONE_C.lo : ZONE_C.hi) : '#4a5260', lineWidth: 1, lineStyle: 2, axisLabelVisible: false }));
      if (zone) for (const s of zoneSeries(o.chart, pane, lv, sp.fixed)) o.ind.push({ id: d.id, key: ZONE_KEY[d.id], series: s });
    }
  }
  o.dvg.key = ''; o.dvgR = dvgBind(o.ind, o.dvg.get); o.dvg.redraw?.();
  // 남은 빈 창 정리 후 높이: 아래 창 하나당 카드가 그만큼 길어짐
  while (o.chart.panes().length > pane + 1) o.chart.removePane(o.chart.panes().length - 1);
  o.el.style.setProperty('--msub', pane);
  const ids = ['main', ...IND.filter(d => d.on && d.pane === 'sub' && SPEC[d.id]).map(d => d.id)];
  o.chart.panes().forEach((pn, i) => pn.setStretchFactor(paneFactor(ids[i]) * (i === 0 ? 1 : 1)));
}
function mDraw(o) {
  const t9 = performance.now(), live = o.dn === o.cs.length && o.d0 === o.cs[0]?.time && o.cs.length > 1 && !o.dirty;
  o.dn = o.cs.length; o.d0 = o.cs[0]?.time; o.dirty = false;
  // 앞쪽에 봉이 붙어 길어질 때 예전 지표 점이 남아 있으면 차트 라이브러리가 오류를 내서 먼저 비움
  const t0 = o.cs[0]?.time;
  if (o.t0 !== t0) { for (const x of o.ind) x.series.setData([]); if (o.volS) o.volS.setData([]); o.t0 = t0; }
  const endc = o.cs[o.cs.length - 1];
  if (live) { o.candleS.update(endc); if (o.volS) o.volS.update(volBar(endc)); }
  else { o.candleS.setData(o.cs); if (o.volS) o.volS.setData(o.cs.map(volBar)); }
  const cs = o.cs.filter(c => !c.fill); // 채워 넣은 빈 봉은 빼고 계산해야 큰 차트와 값이 같음
  const data = {};
  for (const d of IND) if (d.on && SPEC[d.id]) { try { data[d.id] = SPEC[d.id].calc(cs.map(c => c.close), cs); } catch { data[d.id] = {}; } }
  for (const x of o.ind) {
    const hueF = SPEC[x.id].hue, hue = (i, v) => (hueF ? { color: hueF(data[x.id], x.key, i) } : x.hist ? { color: v >= 0 ? 'rgba(240,69,79,.6)' : 'rgba(61,127,255,.6)' } : {});
    const arr = data[x.id]?.[x.key] || [];
    if (live && !x.breaks) {
      const j = cs.length - (x.key === 'lag' ? pv('ichi', 'd') : 1), v = arr[j];
      if (v != null) x.series.update({ time: cs[j].time, value: v, ...hue(j, v) });
      continue;
    }
    x.series.setData(x.breaks ? gapLine(arr, cs) : cs.flatMap((c, i) => (arr[i] == null ? [] : [{ time: c.time, value: arr[i], ...hue(i, arr[i]) }])));
  }
  o.marks.setMarkers([...stMarks(data, cs), ...(data.csr ? data.csr.marks.filter(m => m.t === 'L' || m.t === 'S').map(({ i, t }) => (t === 'L'
    ? { time: cs[i].time, position: 'belowBar', color: '#7cfc00', shape: 'arrowUp', size: 1.1 }
    : { time: cs[i].time, position: 'aboveBar', color: '#ff4fd8', shape: 'arrowDown', size: 1.1 })) : [])].sort((x, y) => x.time - y.time));
  o.cost = performance.now() - t9;
  if (live) return;
  const d = cs.length ? pdec(o.code, cs[cs.length - 1].close) : 2;
  o.candleS.applyOptions({ priceFormat: { type: 'custom', formatter: v => fmtP(o.code, v), minMove: 1 / 10 ** d } });
}
// 시세가 들어오면 마지막 봉만 고치고, 지표는 1초에 한 번만 다시 계산
function mScheduleDraw(o) {
  if (o.timer) return;
  o.timer = setTimeout(() => { o.timer = null; if (multiOpen()) mDraw(o); }, Math.min(4000, Math.max(1000, (o.cost || 0) * 8 * M.charts.size)));
}

// 거래가 없던 시간(업비트는 그 봉을 빼고 줌)을 직전 종가의 평평한 봉으로 채움
// → 차트마다 같은 시각이 같은 칸에 놓여서 시간축 동기화가 어긋나지 않음
function mFill(cs, sec) {
  if (!sec || cs.length < 2) return cs;
  const out = [cs[0]];
  for (let i = 1; i < cs.length; i++) {
    const prev = out[out.length - 1];
    let t = nextT(prev.time), k = 0;
    while (t < cs[i].time && k++ < 500) { out.push({ time: t, open: prev.close, high: prev.close, low: prev.close, close: prev.close, volume: 0, fill: true }); t = nextT(t); }
    out.push(cs[i]);
  }
  return out;
}
async function mLoad(o) {
  const msg = o.el.querySelector('.mmsg');
  msg.hidden = false;
  msg.textContent = '차트를 불러오는 중…';
  const tf = state.tf;
  try {
    const rows = await EX[exOf(o.code)].candles(o.code, tf, undefined, {
      onWait: until => { msg.textContent = `업비트 요청 제한 때문에 ${Math.max(1, Math.ceil((until - Date.now()) / 1000))}초 뒤에 불러와요`; },
    });
    // 기간이 긴 지표를 켰으면 과거 봉을 더 받음(카드가 여럿이라 1000봉까지만)
    const need = Math.min(1000, barsNeeded());
    if (exOf(o.code) === 'binance' || (proxyBase && !proxyDown)) for (let k = 0; k < 5 && rows.length && rows.length < need && tf === state.tf; k++) {
      let older = [];
      try { older = (await EX[exOf(o.code)].candles(o.code, tf, rows[0].t)).filter(c => c.t < rows[0].t); } catch {}
      if (!older.length) break;
      rows.unshift(...older);
    }
    if (tf !== state.tf || !M.charts.has(o.code)) return;
    if (!multiOpen()) { o.tf = null; return; } // 받는 사이 다른 화면으로 나갔으면 그리지 않고, 다시 들어올 때 받음
    o.got = need;
    o.cs = mFill(rows.map(c => ({ time: c.t + shift(), open: c.open, high: c.high, low: c.low, close: c.close, volume: c.volume })), tf.sec);
    o.tf = tf.id;
    o.loadedAt = Date.now();
    mDraw(o);
    msg.hidden = true;
    mAlign(o);
  } catch {
    msg.textContent = '차트를 불러오지 못했어요. 위로 당겨 새로고침하거나 간격 버튼을 다시 눌러 주세요.';
  }
}
// 처음 그릴 때: 이미 그려진 차트가 있으면 그 시간 범위에, 없으면 최근 90봉에 맞춤
function mAlign(o) {
  o.al = null;
  requestAnimationFrame(() => {
    // 위치를 이미 잡은 차트만 따라 함. 거의 동시에 받은 차트는 아직 기본 확대 상태라 따라 하면 혼자 크게 보임
    const ref = [...M.charts.values()].find(x => x !== o && x.cs.length && x.tf === o.tf && x.al === o.tf);
    o.al = o.tf; o.alAt = performance.now();
    const put = g => { o.alR = g; o.chart.timeScale().setVisibleLogicalRange(g); };
    // 이미 그려진 차트가 있으면 그 칸 위치(빈 시간을 채워서 차트끼리 칸이 같음)에, 없으면 간격을 바꾸기 전 보던 위치에
    // 지정한 범위는 다음 화면 갱신 때 적용되므로 방금 잡은 차트는 지정한 값을 그대로 씀
    const rr = ref && (performance.now() - ref.alAt < 600 ? ref.alR : ref.chart.timeScale().getVisibleLogicalRange());
    if (rr && ref.cs.length) {
      const mi = t => { const d = new Date(t * 1000); return d.getUTCFullYear() * 12 + d.getUTCMonth(); };
      const off = state.tf.id === '1M' ? mi(ref.cs[0].time) - mi(o.cs[0].time) : (ref.cs[0].time - o.cs[0].time) / (state.tf.sec || 1); // 같은 시각 = 같은 칸
      put({ from: rr.from + off, to: rr.to + off });
      return;
    }
    const n = o.cs.length;
    put(viewRange(o.cs, M.view) || { from: Math.max(0, n - 90), to: n + 4 });
  });
}
// 차트를 하나씩 차례로 불러옴(업비트 한도 때문에 동시에 보내지 않음)
let mQueue = Promise.resolve();
function mLoadAll(force) {
  for (const o of M.charts.values()) {
    if (!force && o.tf === state.tf.id && Date.now() - o.loadedAt < 60000 && (o.got || 0) >= Math.min(1000, barsNeeded())) continue;
    // 중계 서버가 있거나 바이낸스면 동시에, 업비트 직접 연결이면 하나씩 차례로
    if (exOf(o.code) === 'binance' || (proxyBase && !proxyDown)) mLoad(o);
    else mQueue = mQueue.then(() => mLoad(o));
  }
}

// 실시간 현재가로 이은 봉은 거래량이 없어서, 새 봉이 생기면 최근 봉을 다시 받아 고침(OBV·MFI·VWAP이 큰 차트와 어긋나지 않게)
async function mFix(o) {
  if (!multiOpen() || document.hidden || (exOf(o.code) === 'upbit' && (!proxyBase || proxyDown))) return;
  const tf = state.tf;
  try {
    const rows = await EX[exOf(o.code)].candles(o.code, tf);
    if (tf !== state.tf || o.tf !== tf.id || M.charts.get(o.code) !== o) return;
    const at = new Map(o.cs.map(c => [c.time, c]));
    for (const c of rows.map(toChart)) { const x = at.get(c.time); if (x) { Object.assign(x, c); delete x.fill; } }
    o.dirty = true;
    mDraw(o);
  } catch { /* 다음 봉에서 다시 */ }
}
function mTicker(t) {
  const o = M.charts.get(t.code);
  if (!o) return;
  const px = o.el.querySelector('.mpx'), c0 = cls(t.rate);
  px.innerHTML = `<b class="${c0}">${fmtP(t.code, t.price)}</b><small class="${c0}">${pctT(t)}</small>`;
  if (!o.cs.length || o.tf !== state.tf.id || !multiOpen()) return;
  // 실시간 체결 대신 현재가로 마지막 봉을 이어 그림(새 봉의 거래량은 0부터 시작하지 않고 표시만 생략)
  const time = bucket(Math.floor(Date.now() / 1000)), last = o.cs[o.cs.length - 1];
  if (time < last.time) return;
  let c;
  if (time === last.time) { c = last; c.high = Math.max(c.high, t.price); c.low = Math.min(c.low, t.price); c.close = t.price; }
  else {
    const sec = state.tf.sec;
    for (let g = nextT(last.time); sec && g < time; g = nextT(g)) { const f = { time: g, open: last.close, high: last.close, low: last.close, close: last.close, volume: 0, fill: true }; o.cs.push(f); o.candleS.update(f); }
    c = { time, open: last.close, high: Math.max(last.close, t.price), low: Math.min(last.close, t.price), close: t.price, volume: 0 }; o.cs.push(c);
    clearTimeout(o.fixT); o.fixT = setTimeout(() => mFix(o), 3000 + Math.random() * 4000);
  }
  o.candleS.update(c);
  mScheduleDraw(o);
}

// 차트 위치 바꾸기: 이름 줄을 마우스로는 바로, 손가락으로는 꾹 눌러서 끎(차트 안은 좌우로 넘기는 데 씀)
const MD = { el: null, mode: null, timer: null, x: 0, y: 0, x0: 0, y0: 0, over: null, smax: 0, suppress: false };
const mPlace = () => { MD.el.style.transform = `translate(${MD.x - MD.x0}px,${MD.y - MD.y0}px)`; };
function mGrab() {
  clearTimeout(MD.timer);
  if (MD.mode !== 'press' || !MD.el.isConnected || M.codes.length < 2) return;
  const list = $('mlist');
  MD.mode = 'drag'; MD.over = null; MD.smax = list.scrollHeight - list.clientHeight;
  navigator.vibrate?.(20);
  MD.el.classList.add('mdrag'); list.classList.add('sorting');
  mPlace(); requestAnimationFrame(mRoll);
}
// 끄는 차트의 가운데가 다른 차트 자리에 들어가면 그 자리로 옮김
function mStep() {
  const el = MD.el, a = el.getBoundingClientRect(), cx = a.left + a.width / 2, cy = a.top + a.height / 2;
  const all = [...$('mlist').querySelectorAll('.mcard')], last = all[all.length - 1];
  let over = all.find(c => { if (c === el) return false; const q = c.getBoundingClientRect(); return cx >= q.left && cx < q.right && cy >= q.top && cy < q.bottom; });
  if (!over && last !== el) { const q = last.getBoundingClientRect(); if (cy > q.bottom || (cy > q.top && cx > q.right)) over = last; } // 마지막 차트 뒤의 빈자리
  if (!over || over === MD.over) { MD.over = over || null; return; }
  const l = el.offsetLeft, t = el.offsetTop, i = all.indexOf(el), j = all.indexOf(over);
  // 끄는 차트를 떼었다 붙이면 터치가 끊길 수 있어 이웃들을 옮김
  if (j > i) for (let k = i + 1; k <= j; k++) el.before(all[k]);
  else for (let k = i - 1; k >= j; k--) el.after(all[k]);
  MD.x0 += el.offsetLeft - l; MD.y0 += el.offsetTop - t; MD.over = over;
  mPlace();
}
// 위아래 끝에 대고 있으면 계속 스크롤
function mRoll() {
  if (MD.mode !== 'drag') return;
  const list = $('mlist'), r = list.getBoundingClientRect(), was = list.scrollTop;
  const up = r.top + 36 - MD.y, dn = MD.y - (r.bottom - 36), d = Math.max(up, dn), v = 1 + Math.min(1, d / 50) * 5; // 끝에 가까울수록 빨라짐
  if (d <= 0) MD.et = 0; else if (!MD.et) MD.et = Date.now();
  if (d > 0 && Date.now() - MD.et > 250) list.scrollTop = up > 0 ? was - v : Math.max(was, Math.min(MD.smax, was + v));
  if (list.scrollTop !== was) { MD.y0 -= list.scrollTop - was; mPlace(); mStep(); }
  requestAnimationFrame(mRoll);
}
function mDragStart(el, x, y) {
  clearTimeout(MD.timer);
  Object.assign(MD, { el, x, y, x0: x, y0: y, mode: 'press', suppress: false });
  MD.timer = setTimeout(mGrab, 420);
}
function mDragMove(x, y, ev, mouse) {
  if (MD.mode === 'press' && Math.hypot(x - MD.x0, y - MD.y0) > 8) { if (mouse) mGrab(); else { clearTimeout(MD.timer); MD.mode = null; } }
  if (MD.mode !== 'drag') return;
  if (ev.cancelable) ev.preventDefault();
  MD.x = x; MD.y = y; mPlace(); mStep();
}
function mDragEnd() {
  clearTimeout(MD.timer);
  const was = MD.mode;
  MD.mode = null;
  if (was !== 'drag') return;
  MD.suppress = true;
  setTimeout(() => { MD.suppress = false; }, 400); // 떼고 나서 생기는 클릭만 무시
  MD.el.classList.remove('mdrag'); MD.el.style.transform = ''; $('mlist').classList.remove('sorting');
  M.codes = [...$('mlist').querySelectorAll('.mcard')].map(c => c.dataset.code);
  mSave();
}
function mDragBind(el) {
  const head = el.querySelector('.mhead');
  head.addEventListener('touchstart', e => {
    if (e.touches.length > 1 || e.target.closest('.mdel')) return;
    mDragStart(el, e.touches[0].clientX, e.touches[0].clientY);
    // 가격 칸은 시세마다 새것으로 바뀌므로 누른 요소에 직접 붙임
    const t = e.target, mv = ev => mDragMove(ev.touches[0].clientX, ev.touches[0].clientY, ev);
    const end = ev => {
      if (ev.touches.length) return;
      t.removeEventListener('touchmove', mv); t.removeEventListener('touchend', end); t.removeEventListener('touchcancel', end);
      mDragEnd();
    };
    t.addEventListener('touchmove', mv, { passive: false }); t.addEventListener('touchend', end); t.addEventListener('touchcancel', end);
  }, { passive: true });
  head.addEventListener('touchmove', () => {}, { passive: false });
  head.addEventListener('contextmenu', e => e.preventDefault());
  head.addEventListener('pointerdown', e => {
    if (e.pointerType !== 'mouse' || e.button !== 0 || e.target.closest('.mdel')) return;
    mDragStart(el, e.clientX, e.clientY);
    const mv = ev => mDragMove(ev.clientX, ev.clientY, ev, true);
    const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); mDragEnd(); };
    window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up);
  });
}

function mRender() {
  for (const code of M.codes) if (!M.charts.has(code)) mCreate(code);
  for (const [code, o] of M.charts) if (!M.codes.includes(code)) { o.chart.remove(); o.el.remove(); M.charts.delete(code); }
  // 순서 맞추기
  M.codes.forEach(code => $('mlist').appendChild(M.charts.get(code).el));
  $('mEmpty').hidden = M.codes.length > 0;
  $('mAdd').disabled = M.codes.length >= M_MAX;
  $('mCount').textContent = `${M.codes.length}/${M_MAX}`;
  for (const code of M.codes) if (state.tickers[code]) mTicker(state.tickers[code]);
}
function multiShow() {
  renderMTF();
  if (allFavs().concat(M.codes).some(c => exOf(c) === 'binance')) loadMarkets('binance');
  mRender();
  mLoadAll(false);
  loadTickers(M.codes);
}
function addMulti(code) {
  if (!M.codes.includes(code)) {
    if (M.codes.length >= M_MAX) { showToast(`여러 차트는 ${M_MAX}개까지 볼 수 있어요`, 2500); return; }
    M.codes.push(code);
    mSave();
    mRender();
    const o = M.charts.get(code);
    mQueue = mQueue.then(() => mLoad(o));
    loadTickers([code]);
    resubscribe();
  }
  // 새로 넣은(또는 이미 있던) 차트 위치로 이동
  requestAnimationFrame(() => M.charts.get(code).el.scrollIntoView({ behavior: 'smooth', block: 'start' }));
}
function renderMTF() {
  $('mtf').innerHTML = tfButtons();
}
$('mtf').addEventListener('click', e => {
  if (e.target.closest('[data-tfedit]')) { openTfPick(); return; }
  const b = e.target.closest('button[data-tf]');
  if (!b || b.dataset.tf === state.tf.id) return;
  // 간격은 차트 화면과 같이 씀: 차트 화면은 다음에 열 때 새 간격으로 불러옴
  const ref = M.active && M.active.cs.length ? M.active : [...M.charts.values()].find(x => x.cs.length);
  M.view = ref ? captureView(ref.chart, ref.cs) : null;
  ccSave(ccKey(), state.candles);
  state.tf = TF.find(t => t.id === b.dataset.tf);
  store.set('tf', state.tf.id);
  state.candles = []; state.seq++;
  renderTF(); renderMTF();
  for (const o of M.charts.values()) { o.cs = []; o.tf = null; mDraw(o); }
  mLoadAll(true);
  resubscribe();
});
$('mlist').addEventListener('click', async e => {
  if (MD.suppress) { MD.suppress = false; return; } // 끌어 옮긴 뒤 생기는 클릭은 무시
  const del = e.target.closest('button[data-mdel]');
  if (del) {
    const code = del.dataset.mdel;
    const ok = await ask({ title: '이 차트를 뺄까요?', text: `${labelOf(code)} 차트를 여러 차트 화면에서 뺍니다. 관심종목은 그대로예요.`, ok: '빼기', danger: true });
    if (!ok) return;
    M.codes = M.codes.filter(c => c !== code);
    mSave(); mRender(); resubscribe();
    return;
  }
  const open = e.target.closest('button[data-mopen]');
  if (open) { location.hash = 'chart'; select(open.dataset.mopen); }
});
$('mAdd').addEventListener('click', () => { M.picking = true; openSearch(); });
$('mAdd2').addEventListener('click', () => { M.picking = true; openSearch(); });
$('dlg').addEventListener('close', () => { M.picking = false; renderList(); });
$('mBack').addEventListener('click', () => { location.hash = 'watch'; });
$('mInd').addEventListener('click', () => { renderIndList(); $('indDlg').showModal(); });
// 지표를 켜고 끄면 여러 차트에도 반영
$('indList').addEventListener('change', () => { mRebuildAll(); if (multiOpen()) mLoadAll(false); });

function mRebuildAll() { for (const o of M.charts.values()) { mBuild(o); if (o.cs.length) mDraw(o); } }
// ---------- 작도: 추세선, 수평선, 피보나치 되돌림, 박스 ----------
// 종목마다 기기에 저장(간격을 바꿔도 같은 시각·가격에 그대로 보임). 점은 {t: 차트 시각, p: 가격}
var DRAW = { tool: null, pts: [], items: [], sel: -1, code: null, cur: null, downAt: null };
const FIB = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];
const FIB_COL = ['#9aa3b2', '#f0454f', '#ff8a3d', '#2ecc71', '#3dd6ff', '#3d7fff', '#9aa3b2'];
const TOOL_PTS = { trend: 2, hline: 1, fib: 2, box: 2, alert: 1 };
const isH = it => it.type === 'hline' || it.type === 'alert';
const TOOL_NAME = { trend: '추세선', hline: '수평선', fib: '피보나치', box: '박스' };

// 위치가 비어 있는 망가진 작도는 거름(하나 때문에 그리기가 멈추지 않게)
const drawOk = it => !!it && TOOL_PTS[it.type] > 0 && Array.isArray(it.pts) && it.pts.length >= TOOL_PTS[it.type] && it.pts.every(q => q && Number.isFinite(q.p) && (Number.isFinite(q.t) || isH(it)));
function drawLoad() {
  DRAW.code = state.market;
  try { DRAW.items = (JSON.parse(store.get('draw:' + state.market, '[]')) || []).filter(drawOk); } catch { DRAW.items = []; }
  DRAW.sel = -1; DRAW.pts = []; DRAW.cur = null; DRAW.tool = null; DRAW.drag = null;
  drawUi();
  // 그린 게 없는 종목으로 오면 화면을 다시 그리지 않아 앞 종목 선이 남아 보이던 문제: 한 번은 꼭 지우고 다시 그림
  dcv.dataset.dirty = 1;
  dctx.save(); dctx.setTransform(1, 0, 0, 1, 0, 0); dctx.clearRect(0, 0, dcv.width, dcv.height); dctx.restore();
}
function drawSave() { store.set('draw:' + DRAW.code, JSON.stringify(DRAW.items)); alertIndex(DRAW.code, DRAW.items); pushSoon(); }

const dcv = document.createElement('canvas');
dcv.className = 'drawcv';
$('chart').after(dcv);
const dctx = dcv.getContext('2d');

// 시각 ↔ 화면 x (봉이 없는 미래 시각도 간격만큼 이어서 계산)
function tToX(t) {
  const cs = state.candles, n = cs.length, sec = state.tf.sec;
  if (!n) return null;
  let li;
  if (t >= cs[n - 1].time) li = n - 1 + (t - cs[n - 1].time) / sec;
  else if (t <= cs[0].time) li = (t - cs[0].time) / sec;
  else {
    let lo = 0, hi = n - 1;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (cs[m].time <= t) lo = m; else hi = m - 1; }
    li = lo + (t - cs[lo].time) / ((cs[lo + 1].time - cs[lo].time) || sec);
  }
  return chart.timeScale().logicalToCoordinate(li);
}
function xToT(x) {
  const cs = state.candles, n = cs.length, sec = state.tf.sec;
  const li = chart.timeScale().coordinateToLogical(x);
  if (li == null || !n) return null;
  if (li >= n - 1) return cs[n - 1].time + (li - (n - 1)) * sec;
  if (li <= 0) return cs[0].time + li * sec;
  const i = Math.floor(li);
  return cs[i].time + (li - i) * (cs[i + 1].time - cs[i].time);
}
const pToY = p => candleS.priceToCoordinate(p);
const yToP = y => candleS.coordinateToPrice(y);

// 봉의 고가·저가·종가 근처(10px)면 거기에 붙임
function snap(x, y) {
  const cs = state.candles, li = Math.round(chart.timeScale().coordinateToLogical(x) ?? -1);
  let t = xToT(x), p = yToP(y);
  if (li >= 0 && li < cs.length) {
    const c = cs[li];
    let best = 10;
    for (const v of [c.high, c.low, c.close, c.open]) { const d = Math.abs(pToY(v) - y); if (d < best) { best = d; p = v; t = c.time; } }
  }
  return { t, p };
}

function paneBox() {
  const w = $('chart').clientWidth, h = $('chart').clientHeight;
  let ph = h;
  try { ph = chart.panes()[0].getHeight(); } catch {}
  let aw = 0;
  try { aw = chart.priceScale('right').width(); } catch {}
  return { w, h, pw: w - aw, ph };
}
function fitCanvas() {
  const { w, h } = paneBox(), r = devicePixelRatio || 1;
  if (dcv.width !== Math.round(w * r) || dcv.height !== Math.round(h * r)) {
    dcv.width = Math.round(w * r); dcv.height = Math.round(h * r);
    dcv.style.width = w + 'px'; dcv.style.height = h + 'px';
  }
  dctx.setTransform(r, 0, 0, r, 0, 0);
}

function pxOf(pt) { const x = tToX(pt.t), y = pToY(pt.p); return x == null || y == null ? null : { x, y }; }
function label(text, x, y, color, align = 'left') {
  dctx.font = '600 11px system-ui, sans-serif';
  const w = dctx.measureText(text).width + 8, { pw } = paneBox();
  let bx = align === 'right' ? x - w : x;
  if (bx + w > pw - 2) bx = Math.max(2, align === 'right' ? pw - 2 - w : x - 32 - w); // 오른쪽 끝에서 잘리면 점 왼쪽에
  dctx.fillStyle = 'rgba(16,19,24,.85)';
  dctx.fillRect(bx, y - 8, w, 16);
  dctx.fillStyle = color;
  dctx.fillText(text, bx + 4, y + 4);
}
function drawItem(it, selected) {
  const { pw } = paneBox(), [a, b] = it.pts.map(pxOf);
  if (!a || (TOOL_PTS[it.type] === 2 && !b)) return;
  dctx.save();
  dctx.lineWidth = selected ? 2.5 : 1.6;
  if (it.type === 'trend') {
    dctx.strokeStyle = '#ffc93c';
    dctx.beginPath(); dctx.moveTo(a.x, a.y); dctx.lineTo(b.x, b.y); dctx.stroke();
  } else if (it.type === 'hline') {
    dctx.strokeStyle = '#3dd6ff'; dctx.setLineDash([6, 4]);
    dctx.beginPath(); dctx.moveTo(0, a.y); dctx.lineTo(pw, a.y); dctx.stroke();
    dctx.setLineDash([]);
    label(fmtP(state.market, it.pts[0].p), pw - 2, a.y, '#3dd6ff', 'right');
  } else if (it.type === 'alert') {
    // 가격 알림선: 주황 점선 + 종 표시
    dctx.strokeStyle = '#ff8a3d'; dctx.setLineDash([2, 4]);
    dctx.beginPath(); dctx.moveTo(0, a.y); dctx.lineTo(pw, a.y); dctx.stroke();
    dctx.setLineDash([]);
    label('🔔 ' + fmtP(state.market, it.pts[0].p), pw - 2, a.y, '#ff8a3d', 'right');
  } else if (it.type === 'fib') {
    const x1 = Math.min(a.x, b.x), x2 = Math.max(Math.max(a.x, b.x), pw), p0 = it.pts[1].p, p1 = it.pts[0].p;
    // 0.5~0.618 구간 칠하기
    const y5 = pToY(p0 + (p1 - p0) * 0.5), y6 = pToY(p0 + (p1 - p0) * 0.618);
    if (y5 != null && y6 != null) { dctx.fillStyle = 'rgba(61,214,255,.08)'; dctx.fillRect(x1, Math.min(y5, y6), x2 - x1, Math.abs(y6 - y5)); }
    FIB.forEach((lv, k) => {
      const p = p0 + (p1 - p0) * lv, y = pToY(p);
      if (y == null) return;
      dctx.strokeStyle = FIB_COL[k];
      dctx.beginPath(); dctx.moveTo(x1, y); dctx.lineTo(x2, y); dctx.stroke();
      label(`${lv} (${fmtP(state.market, p)})`, x1 + 2, y - 9, FIB_COL[k]);
    });
    dctx.setLineDash([3, 3]); dctx.strokeStyle = 'rgba(154,163,178,.6)';
    dctx.beginPath(); dctx.moveTo(a.x, a.y); dctx.lineTo(b.x, b.y); dctx.stroke();
  } else if (it.type === 'box') {
    dctx.fillStyle = 'rgba(255,201,60,.10)'; dctx.strokeStyle = 'rgba(255,201,60,.8)';
    dctx.fillRect(a.x, a.y, b.x - a.x, b.y - a.y); dctx.strokeRect(a.x, a.y, b.x - a.x, b.y - a.y);
  }
  if (selected) {
    // 잡을 수 있는 끝점(손가락용으로 크게) + 가격 표시
    it.pts.forEach((pt, k) => {
      const q = [a, b][k];
      if (!q) return;
      const qx = isH(it) ? Math.min(pw - 90, Math.max(40, q.x)) : q.x;
      dctx.fillStyle = 'rgba(255,255,255,.18)'; dctx.beginPath(); dctx.arc(qx, q.y, 13, 0, Math.PI * 2); dctx.fill();
      dctx.fillStyle = '#fff'; dctx.beginPath(); dctx.arc(qx, q.y, 5, 0, Math.PI * 2); dctx.fill();
      if (it.type === 'trend' || it.type === 'box') label(fmtP(state.market, pt.p), qx + 16, q.y, '#fff'); // 피보는 단계 글자에 이미 가격이 있음
    });
  }
  dctx.restore();
}
function drawRender() {
  if ($('vChart').hidden) return;
  fitCanvas();
  const { w, h, pw, ph } = paneBox();
  dctx.clearRect(0, 0, w, h);
  dctx.save();
  dctx.beginPath(); dctx.rect(0, 0, pw, ph); dctx.clip();
  drawCloud();
  DRAW.items.forEach((it, i) => drawItem(it, i === DRAW.sel));
  if (DRAW.tool && DRAW.pts.length && DRAW.cur) drawItem({ type: DRAW.tool, pts: [DRAW.pts[0], DRAW.cur] }, true);
  dctx.restore();
}
// 차트가 움직이면 다시 그림(가격 축 자동 맞춤엔 이벤트가 없어 화면에 보일 때 매 프레임 확인)
(function loop() {
  requestAnimationFrame(loop); // 먼저 예약: 그리다 오류가 나도 다음 화면에서 이어짐
  if (!$('vChart').hidden && (DRAW.items.length || DRAW.tool || dcv.dataset.dirty || cloudOn())) { delete dcv.dataset.dirty; drawRender(); }
})();

// My Cloud SR 구름: 빠른선과 느린선 사이를 칠함(차트 라이브러리엔 두 선 사이 칠하기가 없어 여기서 그림)
function cloudOn() { return isOn('csr') && csrOpt('fill') && state.lastInd && state.lastInd.csr; }
function dcvDirty() { dcv.dataset.dirty = 1; }
// 창 크기나 목록 너비가 바뀌면 작도 캔버스도 차트 크기에 다시 맞춤(그린 게 없어도)
new ResizeObserver(dcvDirty).observe($('chart'));
function drawCloud() {
  if (!cloudOn()) return;
  const { eFast, eSlow } = state.lastInd.csr, cs = state.candles, ts = chart.timeScale(), r = ts.getVisibleLogicalRange();
  if (!r) return;
  const from = Math.max(1, Math.floor(r.from) - 1), to = Math.min(cs.length - 1, Math.ceil(r.to) + 1);
  for (let i = from; i <= to; i++) {
    const a1 = eFast[i - 1], b1 = eSlow[i - 1], a2 = eFast[i], b2 = eSlow[i];
    if (a1 == null || b1 == null || a2 == null || b2 == null) continue;
    const x1 = ts.logicalToCoordinate(i - 1), x2 = ts.logicalToCoordinate(i);
    const ya1 = pToY(a1), yb1 = pToY(b1), ya2 = pToY(a2), yb2 = pToY(b2);
    if (x1 == null || x2 == null || ya1 == null || yb1 == null || ya2 == null || yb2 == null) continue;
    dctx.fillStyle = a2 >= b2 ? 'rgba(46,204,113,.16)' : 'rgba(240,69,79,.16)';
    dctx.beginPath(); dctx.moveTo(x1, ya1); dctx.lineTo(x2, ya2); dctx.lineTo(x2, yb2); dctx.lineTo(x1, yb1); dctx.closePath(); dctx.fill();
  }
}

// ----- 그리기 조작 -----
function setTool(tool) {
  DRAW.tool = DRAW.tool === tool ? null : tool;
  DRAW.pts = []; DRAW.cur = null; DRAW.sel = -1;
  dcv.classList.toggle('active', !!DRAW.tool);
  if (DRAW.tool) { showToast(DRAW.tool === 'alert' ? '알림 받을 가격을 누르세요. 가격이 이 선을 지나면 알려 드려요' : TOOL_PTS[DRAW.tool] === 1 ? '가격을 한 번 누르면 수평선이 생겨요' : '시작점과 끝점을 차례로 누르세요(끌어도 돼요)', 2800); if (DRAW.tool === 'alert') askNotify(); }
  drawUi();
  dcv.dataset.dirty = 1;
}
function finish(pt, p1) {
  const pts = TOOL_PTS[DRAW.tool] === 1 ? [pt] : [p1 || DRAW.pts[0], pt];
  if (!drawOk({ type: DRAW.tool, pts })) { DRAW.pts = []; DRAW.cur = null; showToast('차트가 뜬 다음 다시 그려 주세요', 2000); return; }
  DRAW.items.push({ type: DRAW.tool, pts });
  drawSave();
  DRAW.tool = null; DRAW.pts = []; DRAW.cur = null;
  DRAW.sel = DRAW.items.length - 1;
  drawUi();
  if (DRAW.justMade !== false) showToast('끝점이나 선을 끌어서 위치를 맞추세요', 2500);
  dcv.dataset.dirty = 1;
}
const localXY = e => { const r = dcv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
dcv.addEventListener('pointerdown', e => {
  if (!DRAW.tool) { editDown(e); return; }
  e.preventDefault();
  const [x, y] = localXY(e), pt = snap(x, y);
  if (pt.t == null || pt.p == null) return;
  if (TOOL_PTS[DRAW.tool] === 1) { finish(pt); return; }
  if (!DRAW.pts.length) { DRAW.pts = [pt]; DRAW.cur = pt; DRAW.downAt = [x, y]; dcv.setPointerCapture(e.pointerId); }
  else finish(pt);
});
dcv.addEventListener('pointermove', e => {
  if (DRAW.drag) { editMove(e); return; }
  if (!DRAW.tool || !DRAW.pts.length) return;
  const [x, y] = localXY(e);
  DRAW.cur = snap(x, y);
});
dcv.addEventListener('pointerup', e => {
  if (DRAW.drag) { editUp(); return; }
  if (!DRAW.tool || DRAW.pts.length !== 1 || !DRAW.downAt) return;
  const [x, y] = localXY(e), [x0, y0] = DRAW.downAt;
  DRAW.downAt = null;
  if (Math.hypot(x - x0, y - y0) > 14) finish(snap(x, y)); // 끌어서 그린 경우
  else if (e.pointerType !== 'mouse') {
    // 손가락으로 한 번 누르면 기본 크기로 바로 만들고, 끝점을 끌어서 맞추게 함
    const { pw } = paneBox(), w = Math.min(170, pw * 0.5), x2 = Math.min(pw - 20, x0 + w), x1 = x2 - w;
    const dy = DRAW.tool === 'trend' ? -70 : 130; // 피보나치·박스는 글자가 겹치지 않게 넉넉히
    finish({ t: xToT(x2), p: yToP(y0 + (DRAW.tool === 'trend' ? dy : dy)) }, { t: xToT(x1), p: yToP(y0) });
  }
});
dcv.addEventListener('pointercancel', () => { DRAW.drag = null; });

// ----- 고른 작도 끌어서 고치기 -----
// 손가락이 점을 가리지 않도록 손가락이 움직인 만큼만 점을 옮김(점 위를 정확히 누를 필요 없음)
function editDown(e) {
  const [x, y] = localXY(e), touch = e.pointerType !== 'mouse';
  const it = DRAW.items[DRAW.sel];
  let mode = null, k = -1;
  if (it) {
    const { pw } = paneBox();
    it.pts.forEach((pt, i) => {
      const q = pxOf(pt);
      if (!q) return;
      const qx = isH(it) ? Math.min(pw - 90, Math.max(40, q.x)) : q.x;
      if (Math.hypot(x - qx, y - q.y) < (touch ? 26 : 12) && k < 0) k = i;
    });
    if (k >= 0 && !isH(it)) mode = 'pt';
    else if (hitTest(x, y, touch ? 22 : 10) === DRAW.sel) mode = 'move';
  }
  if (!mode) {
    const j = hitTest(x, y, touch ? 22 : 10);
    if (j >= 0) { DRAW.sel = j; mode = 'move'; }
    else { DRAW.sel = -1; drawUi(); dcv.dataset.dirty = 1; return; } // 빈 곳: 선택 풀고 차트를 다시 움직일 수 있게
  }
  e.preventDefault();
  const cur = DRAW.items[DRAW.sel];
  DRAW.drag = { mode, k, x, y, px: cur.pts.map(pxOf), moved: false };
  dcv.setPointerCapture(e.pointerId);
  drawUi(); dcv.dataset.dirty = 1;
}
function editMove(e) {
  const d = DRAW.drag, it = DRAW.items[DRAW.sel];
  if (!d || !it) return;
  const [x, y] = localXY(e), dx = x - d.x, dy = y - d.y;
  if (!d.moved && Math.hypot(dx, dy) < 3) return;
  d.moved = true;
  const at = (q, sx, sy) => ({ t: xToT(q.x + sx), p: yToP(q.y + sy) });
  if (d.mode === 'pt') {
    const q = d.px[d.k], s = snap(q.x + dx, q.y + dy);
    if (s.t != null && s.p != null) it.pts[d.k] = s;
  } else {
    it.pts = it.pts.map((pt, i) => { const q = d.px[i]; if (!q) return pt; const n = at(q, isH(it) ? 0 : dx, dy); return n.t == null || n.p == null ? pt : { t: isH(it) ? pt.t : n.t, p: n.p }; });
  }
  dcv.dataset.dirty = 1;
}
function editUp() {
  const d = DRAW.drag;
  DRAW.drag = null;
  if (d && d.moved) drawSave();
  dcv.dataset.dirty = 1;
}

// 그려 둔 것 고르기(누르면 선택 → 지우기 버튼)
function hitTest(x, y, tol = 10) {
  const near = (px, py, ax, ay, bx, by) => {
    const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy, k = L ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / L)) : 0;
    return Math.hypot(px - (ax + k * dx), py - (ay + k * dy));
  };
  const { pw } = paneBox();
  for (let i = DRAW.items.length - 1; i >= 0; i--) {
    const it = DRAW.items[i], [a, b] = it.pts.map(pxOf);
    if (!a) continue;
    if (isH(it) && Math.abs(y - a.y) < tol) return i;
    if (!b) continue;
    if (it.type === 'trend' && near(x, y, a.x, a.y, b.x, b.y) < tol) return i;
    if (it.type === 'box' && x >= Math.min(a.x, b.x) - 6 && x <= Math.max(a.x, b.x) + 6 && y >= Math.min(a.y, b.y) - 6 && y <= Math.max(a.y, b.y) + 6) return i;
    if (it.type === 'fib' && x >= Math.min(a.x, b.x) - 6 && x <= Math.max(Math.max(a.x, b.x), pw)) {
      for (const lv of FIB) { const yy = pToY(it.pts[1].p + (it.pts[0].p - it.pts[1].p) * lv); if (yy != null && Math.abs(y - yy) < tol) return i; }
    }
  }
  return -1;
}
chart.subscribeClick(p => {
  if (DRAW.tool || !p || !p.point) return;
  const i = hitTest(p.point.x, p.point.y, 18);
  if (i !== DRAW.sel) { DRAW.sel = i; drawUi(); dcv.dataset.dirty = 1; }
});

// ----- 도구 막대 -----
const dbar = document.createElement('div');
dbar.className = 'drawbar';
dbar.innerHTML = `
  <button class="dtog" data-d="toggle" aria-expanded="false" aria-label="작도 도구">
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16zM14 6l4 4" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>
  </button>
  <div class="dtools" hidden>
    <button data-d="trend" aria-label="추세선"><svg width="18" height="18" viewBox="0 0 24 24"><path d="M4 19L20 5" stroke="currentColor" stroke-width="2"/><circle cx="4" cy="19" r="2" fill="currentColor"/><circle cx="20" cy="5" r="2" fill="currentColor"/></svg><span>추세선</span></button>
    <button data-d="hline" aria-label="수평선"><svg width="18" height="18" viewBox="0 0 24 24"><path d="M3 12h18" stroke="currentColor" stroke-width="2" stroke-dasharray="4 3"/></svg><span>수평선</span></button>
    <button data-d="fib" aria-label="피보나치 되돌림"><svg width="18" height="18" viewBox="0 0 24 24"><path d="M4 5h16M4 9h16M4 12h16M4 15h16M4 19h16" stroke="currentColor" stroke-width="1.6"/></svg><span>피보</span></button>
    <button data-d="alert" aria-label="가격 알림"><svg width="18" height="18" viewBox="0 0 24 24"><path d="M6 16V11a6 6 0 0112 0v5l2 2H4zM10 20a2 2 0 004 0" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg><span>알림</span></button>
    <button data-d="box" aria-label="박스"><svg width="18" height="18" viewBox="0 0 24 24"><rect x="4" y="6" width="16" height="12" fill="none" stroke="currentColor" stroke-width="2"/></svg><span>박스</span></button>
    <button data-d="del" class="ddel" aria-label="고른 작도 지우기" hidden><svg width="18" height="18" viewBox="0 0 24 24"><path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13" fill="none" stroke="currentColor" stroke-width="2"/></svg><span>지우기</span></button>
    <button data-d="clear" aria-label="이 종목 작도 모두 지우기"><svg width="18" height="18" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2"/></svg><span>모두</span></button>
  </div>`;
dcv.after(dbar);
// 작도 켜기 버튼은 위쪽 지표 버튼 옆으로
const dtogBtn = dbar.querySelector('.dtog');
dtogBtn.classList.add('topicon');
$('indBtn').after(dtogBtn);
dtogBtn.addEventListener('click', () => { dbar.classList.toggle('open'); if (!dbar.classList.contains('open') && DRAW.tool) setTool(DRAW.tool); drawUi(); });
function drawUi() {
  const open = dbar.classList.contains('open');
  dbar.querySelector('.dtools').hidden = !open;
  dtogBtn.setAttribute('aria-expanded', String(open));
  dtogBtn.classList.toggle('has', DRAW.items.length > 0);
  dtogBtn.classList.toggle('on', open);
  dbar.querySelectorAll('[data-d]').forEach(b => b.classList.toggle('on', b.dataset.d === DRAW.tool));
  dbar.querySelector('.ddel').hidden = DRAW.sel < 0;
  // 고른 작도가 있으면 캔버스가 손가락을 받아서 끌어 고칠 수 있음(빈 곳을 누르면 선택이 풀리고 차트가 다시 움직임)
  dcv.classList.toggle('active', !!DRAW.tool || DRAW.sel >= 0);
  dcv.classList.toggle('editing', !DRAW.tool && DRAW.sel >= 0);
}
dbar.addEventListener('click', async e => {
  const b = e.target.closest('button[data-d]');
  if (!b) return;
  const d = b.dataset.d;
  if (d === 'toggle') { dbar.classList.toggle('open'); if (!dbar.classList.contains('open') && DRAW.tool) setTool(DRAW.tool); drawUi(); return; }
  if (d === 'del') { if (DRAW.sel >= 0) { DRAW.items.splice(DRAW.sel, 1); DRAW.sel = -1; drawSave(); drawUi(); dcv.dataset.dirty = 1; } return; }
  if (d === 'clear') {
    if (!DRAW.items.length) return;
    if (!(await ask({ title: '작도를 모두 지울까요?', text: `${labelOf(state.market)}에 그린 선 ${DRAW.items.length}개를 지웁니다.`, ok: '모두 지우기', danger: true }))) return;
    DRAW.items = []; DRAW.sel = -1; drawSave(); drawUi(); dcv.dataset.dirty = 1;
    return;
  }
  setTool(d);
});
document.addEventListener('keydown', e => {
  if ($('vChart').hidden) return;
  if (e.key === 'Escape' && DRAW.tool) setTool(DRAW.tool);
  if ((e.key === 'Delete' || e.key === 'Backspace') && DRAW.sel >= 0 && !e.target.closest('input')) { DRAW.items.splice(DRAW.sel, 1); DRAW.sel = -1; drawSave(); drawUi(); dcv.dataset.dirty = 1; }
});


// ---------- 가격 알림 ----------
// 종목별 알림 가격 목록(앱을 켜 둔 동안 시세가 선을 지나가면 알림·진동)
const ALERTS = {};
function alertIndex(code, items) {
  const ps = (items || []).filter(it => it.type === 'alert').map(it => it.pts[0].p);
  if (ps.length) ALERTS[code] = ps; else delete ALERTS[code];
}
for (let i = 0; i < localStorage.length; i++) {
  const k = localStorage.key(i);
  if (k && k.startsWith('draw:')) { try { alertIndex(k.slice(5), JSON.parse(localStorage.getItem(k))); } catch {} }
}
const lastPx = {};
function alertTick(code, price) {
  const prev = lastPx[code];
  lastPx[code] = price;
  const ps = ALERTS[code];
  if (!ps || prev == null || prev === price) return;
  const hit = ps.filter(p => (prev < p && price >= p) || (prev > p && price <= p));
  if (!hit.length) return;
  // 울린 알림은 지움(한 번만)
  const items = code === DRAW.code ? DRAW.items : (() => { try { return JSON.parse(store.get('draw:' + code, '[]')); } catch { return []; } })();
  const left = items.filter(it => !(it.type === 'alert' && hit.includes(it.pts[0].p)));
  if (code === DRAW.code) { DRAW.items = left; DRAW.sel = -1; drawUi(); dcv.dataset.dirty = 1; }
  store.set('draw:' + code, JSON.stringify(left));
  alertIndex(code, left);
  pushSoon();
  const up = price > prev;
  notify(`${labelOf(code)} ${up ? '▲ 위로' : '▼ 아래로'} ${fmtP(code, hit[0])} 돌파`, `지금 ${fmtP(code, price)}`, code, `subro-al-${code}-${hit[0]}`); // 서버 푸시와 같은 이름표라 두 번 쌓이지 않음
}
// 알림 보내기: 화면 안내 + 진동 + (허락했으면) 휴대폰 알림
function notify(title, body, code, tag) {
  showToast('🔔 ' + title, 6000);
  try { navigator.vibrate && navigator.vibrate([180, 80, 180]); } catch {}
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  const opts = { body, tag: tag || 'subro-' + (code || 'x') + '-' + Date.now(), icon: 'icons/neon-192.png', badge: 'icons/neon-badge-96.png', data: { code } };
  navigator.serviceWorker?.getRegistration().then(r => (r ? r.showNotification(title, opts) : new Notification(title, opts))).catch(() => { try { new Notification(title, opts); } catch {} });
}
function askNotify() {
  if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission().catch(() => {});
}

// ---------- 차트 캡처·공유 ----------
async function chartShot() {
  holdMark(false); // 남에게 보내는 그림이라 내 평단은 뺌
  let base;
  try { base = chart.takeScreenshot(); } finally { holdMark(true); }
  const W = base.width, H = base.height, r = W / $('chart').clientWidth;
  const head = Math.round(58 * r), foot = Math.round(20 * r);
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H + head + foot;
  const g = cv.getContext('2d');
  g.fillStyle = '#101318'; g.fillRect(0, 0, cv.width, cv.height);
  g.drawImage(base, 0, head);
  // 작도·구름 칠하기 겹치기
  try { const k = r / (devicePixelRatio || 1); g.drawImage(dcv, 0, head, dcv.width * k, dcv.height * k); } catch {}
  const code = state.market, t = state.tickers[code], last = state.candles.at(-1);
  const price = t ? t.price : last && last.close;
  g.textBaseline = 'middle';
  g.font = `800 ${Math.round(17 * r)}px system-ui, sans-serif`; g.fillStyle = '#e8ebf0';
  const name = (exOf(code) === 'binance' ? labelOf(code) + ' 무기한' : nameOf(code) + ' ' + labelOf(code) + '/KRW') + ' · ' + state.tf.label;
  g.fillText(name, 12 * r, head * 0.32);
  if (price != null) {
    g.font = `700 ${Math.round(14 * r)}px system-ui, sans-serif`;
    g.fillStyle = t && t.rate < 0 ? '#3d7fff' : '#f0454f';
    g.fillText(fmtP(code, price) + (t ? '  ' + (t.rate >= 0 ? '+' : '') + (t.rate * 100).toFixed(2) + '%' : ''), 12 * r, head * 0.72);
  }
  // 아래 창 지표 이름표도 같이
  const cTop = $('chart').getBoundingClientRect().top;
  g.font = `600 ${Math.round(11 * r)}px system-ui, sans-serif`;
  for (const l of gripBox.querySelectorAll('.plabel')) {
    const y = (l.getBoundingClientRect().top - cTop) * r + head + 8 * r;
    g.fillStyle = 'rgba(16,19,24,.75)'; const tx = l.firstChild ? l.firstChild.textContent : l.textContent, tw = g.measureText(tx).width;
    g.fillRect(4 * r, y - 8 * r, tw + 12 * r, 16 * r);
    g.fillStyle = '#c3cad6'; g.fillText(tx, 10 * r, y);
    const z = l.querySelector('.ztag');
    if (z && z.classList.length > 1 && z.textContent) { g.fillStyle = z.classList.contains('hi') ? '#ff6b74' : '#3ee08a'; g.beginPath(); g.arc(18 * r + tw, y, 4 * r, 0, 7); g.fill(); }
  }
  g.textAlign = 'left'; g.font = `500 ${Math.round(10 * r)}px system-ui, sans-serif`; g.fillStyle = '#5d6574';
  const d = new Date(), pad = n => String(n).padStart(2, '0');
  g.fillText(`SUBRO · ${d.getFullYear()}.${pad(d.getMonth() + 1)}.${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`, 12 * r, H + head + foot / 2);
  const blob = await new Promise(res => cv.toBlob(res, 'image/png'));
  const fname = `SUBRO_${labelOf(code)}_${state.tf.id}_${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}.png`;
  const file = new File([blob], fname, { type: 'image/png' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: name }); return 'shared'; } catch (e) { if (e && e.name === 'AbortError') return 'cancel'; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = fname;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  showToast('차트 이미지를 저장했어요', 2000);
  return 'saved';
}
$('shot').addEventListener('click', () => { chartShot().catch(() => showToast('캡처하지 못했어요', 2000)); });
// ---------- 앱을 꺼도 오는 가격 알림(웹 푸시) ----------
// 중계 서버가 대신 가격을 지켜봄. 보내는 것은 이 브라우저의 푸시 주소와 알림 가격뿐
var PUSH = { on: store.get('push', '') === '1', state: '', t: null, busy: false, again: false };
const PUSH_URL = DEFAULT_PROXY + '/v1/push/';
const pushCan = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const pushPost = (p, body, keep) => fetch(PUSH_URL + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), keepalive: !!keep });
// 겹친 지지·저항 알림: 지켜볼 코인 이름만 보내고, 자리 계산과 가격 확인은 서버가 함(업비트만, 50개까지)
var LVP = { on: store.get('lvPush', '') === '1', sent: '', n: 0 };
const lvCodes = () => (LVP.on ? [...new Set([...allFavs(), ...SHR.items])].filter(c => c.startsWith('KRW-')).slice(0, 50) : []);
const pushList = () => Object.entries(ALERTS).flatMap(([c, ps]) => ps.map(p => { const x = state.tickers[c]?.price; return { c, p, s: x > 0 ? (p >= x ? 1 : -1) : 0 }; }));
async function pushSub(ask) {
  const reg = await navigator.serviceWorker.ready, r = await fetch(PUSH_URL + 'key');
  if (r.status === 404) throw new Error('soon');
  if (!r.ok) throw new Error('server');
  const info = await r.json();
  const key = Uint8Array.from(atob(info.key.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
  let s = await reg.pushManager.getSubscription();
  // 서버 키가 바뀌었으면 새로 등록
  const old = s && s.options && s.options.applicationServerKey && new Uint8Array(s.options.applicationServerKey);
  if (old && (old.length !== key.length || old.some((v, i) => v !== key[i]))) { await s.unsubscribe(); s = null; }
  if (!s) {
    if (Notification.permission !== 'granted' && !(ask && (await Notification.requestPermission()) === 'granted')) throw new Error('denied');
    s = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  }
  PUSH.sub = s.toJSON();
  return PUSH.sub;
}
// 꺼져 있는 동안 울린 알림의 선을 차트에서 지움
function pushFired(list) {
  const by = {};
  for (const f of list || []) if (f && CODE_RE.test(f.c) && f.p > 0) (by[f.c] = by[f.c] || []).push(f.p);
  let n = 0;
  for (const [code, ps] of Object.entries(by)) {
    let items; try { items = code === DRAW.code ? DRAW.items : JSON.parse(store.get('draw:' + code, '[]')) || []; } catch { continue; }
    const left = items.filter(it => !(it.type === 'alert' && ps.includes(it.pts[0].p)));
    if (left.length === items.length) continue;
    n += items.length - left.length;
    if (code === DRAW.code) { DRAW.items = left; DRAW.sel = -1; drawUi(); dcv.dataset.dirty = 1; }
    store.set('draw:' + code, JSON.stringify(left));
    if (left.some(it => it.type === 'alert')) ALERTS[code] = left.filter(it => it.type === 'alert').map(it => it.pts[0].p); else delete ALERTS[code];
  }
  return n;
}
async function pushSync(ask) {
  if (!PUSH.on || !pushCan()) return;
  if (PUSH.busy) { PUSH.again = true; return; }
  PUSH.busy = true;
  try {
    const sub = ask || !PUSH.sub ? await pushSub(ask) : PUSH.sub;
    const lv = lvCodes(), r = await pushPost('sync', { sub, alerts: pushList(), lv });
    if (!r.ok) throw new Error('server');
    const o = await r.json(), n = pushFired(o.fired);
    PUSH.state = 'ok'; PUSH.count = o.count; LVP.sent = lv.join(); LVP.n = o.lv; LVP.all = lv.length;
    if (n) showToast(`🔔 앱이 꺼져 있는 동안 가격 알림 ${n}개가 울렸어요`, 4000);
  } catch (e) { PUSH.state = ['soon', 'denied'].includes(e.message) ? e.message : 'fail'; PUSH.sub = null; }
  PUSH.busy = false;
  pushInfo();
  if (PUSH.again) { PUSH.again = false; pushSoon(); }
}
function pushSoon() { if (!PUSH.on) return; clearTimeout(PUSH.t); PUSH.t = setTimeout(() => { PUSH.t = null; pushSync(); }, 1200); }
function pushInfo(msg) {
  const el = $('pushMsg');
  $('pushOn').checked = PUSH.on;
  $('pushTest').hidden = !(PUSH.on && PUSH.state === 'ok');
  $('lvOn').checked = PUSH.on && LVP.on;
  $('lvMsg').textContent = !(PUSH.on && LVP.on) ? '' : PUSH.state !== 'ok' ? '확인하는 중…' : LVP.n == null ? '서버를 준비하는 중이에요. 잠시 뒤 다시 열어 주세요.' : `코인 ${LVP.n}개를 지켜보고 있어요.${LVP.all >= 50 ? ' 50개까지만 볼 수 있어요.' : ''}`;
  el.textContent = msg || (!pushCan() ? '이 브라우저는 지원하지 않아요. 아이폰은 홈 화면에 추가한 뒤에 켤 수 있어요.'
    : !PUSH.on ? '켜면 앱을 완전히 닫아도 🔔 가격 알림이 와요.'
    : PUSH.state === 'ok' ? `켜져 있어요. 서버가 알림 ${PUSH.count}개를 20초마다 확인해요.`
    : PUSH.state === 'soon' ? '알림 서버를 준비하는 중이에요. 준비되면 켤 수 있어요.'
    : PUSH.state === 'denied' ? '휴대폰에서 알림이 막혀 있어요. 브라우저 설정에서 이 사이트의 알림을 허용해 주세요.'
    : PUSH.state === 'fail' ? '알림 서버에 연결하지 못했어요. 앱을 켜 둔 동안의 알림은 그대로 울려요.' : '확인하는 중…');
}
$('pushOn').addEventListener('change', async e => {
  if (e.target.checked) {
    if (!pushCan()) { pushInfo(); return; }
    PUSH.on = true; PUSH.state = ''; pushInfo();
    await pushSync(true);
    if (PUSH.state !== 'ok') PUSH.on = false;
    store.set('push', PUSH.on ? '1' : '');
    $('pushOn').checked = PUSH.on;
  } else {
    PUSH.on = false; store.set('push', ''); clearTimeout(PUSH.t); PUSH.t = null; pushInfo();
    try {
      const s = await (await navigator.serviceWorker.ready).pushManager.getSubscription();
      if (s) { await pushPost('off', { sub: s.toJSON() }).catch(() => {}); await s.unsubscribe(); }
    } catch {}
    PUSH.sub = null;
  }
});
$('lvOn').addEventListener('change', async e => {
  LVP.on = e.target.checked; store.set('lvPush', LVP.on ? '1' : '');
  if (LVP.on && !PUSH.on) { // 앱을 꺼도 오는 알림이 있어야 하므로 함께 켬
    if (!pushCan()) { LVP.on = false; store.set('lvPush', ''); pushInfo(); return; }
    PUSH.on = true; PUSH.state = ''; pushInfo();
    await pushSync(true);
    if (PUSH.state !== 'ok') { PUSH.on = LVP.on = false; store.set('lvPush', ''); }
    store.set('push', PUSH.on ? '1' : ''); pushInfo();
  } else { pushInfo(); pushSync(); }
});
// 폴더에 코인을 넣거나 빼면 지켜볼 목록도 바꿈
setInterval(() => { if (PUSH.on && PUSH.state === 'ok' && !PUSH.busy && !PUSH.t && lvCodes().join() !== LVP.sent) pushSoon(); }, 5000);
$('pushTest').addEventListener('click', async () => {
  pushInfo('시험 알림을 보내는 중…');
  try { const o = await (await pushPost('test', { sub: PUSH.sub })).json(); pushInfo(o.result === 'ok' ? '보냈어요. 몇 초 안에 휴대폰 위쪽에 알림이 떠요.' : o.error === 'slow down' ? '조금 뒤에 다시 눌러 주세요.' : '보내지 못했어요. 껐다가 다시 켜 보세요.'); } catch { pushInfo('서버에 연결하지 못했어요.'); }
});
// 앱을 켜 둔 채로 서버 알림이 먼저 오면 선만 지움
navigator.serviceWorker?.addEventListener('message', e => { if (e.data && e.data.fired) { pushFired([e.data.fired]); pushSoon(); } });
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') { pushSoon(); return; }
  // 알림을 긋자마자 앱을 닫아도 서버에 전해지게
  if (PUSH.on && PUSH.t && PUSH.sub) { clearTimeout(PUSH.t); PUSH.t = null; pushPost('sync', { sub: PUSH.sub, alerts: pushList(), lv: lvCodes() }, true).then(r => r.json()).then(o => pushFired(o.fired)).catch(() => {}); }
});
$('settings').addEventListener('click', () => pushInfo());
if (PUSH.on) setTimeout(pushSync, 4000); // 시세를 받은 뒤라야 위·아래 방향을 앎
// ---------- 가상매매: 가상 잔고로 롱·숏 연습(레버리지 1~20배, 수수료 업비트 0.05%·바이낸스 0.04%) ----------
const PFEE = { upbit: 0.0005, binance: 0.0004 };
const PSEED = { KRW: 10000000, USDT: 10000 };
var P = (() => {
  try { const v = JSON.parse(store.get('paper', 'null')); if (v && v.bal) return v; } catch {}
  return { bal: { ...PSEED }, pos: {}, orders: [], hist: [], seq: 0 };
})();
const paperSave = () => store.set('paper', JSON.stringify(P));
const pcur = code => quoteOf(code);                       // 'KRW' | 'USDT'
const fmtMoney = (code, v) => (pcur(code) === 'KRW' ? Math.round(v).toLocaleString('ko-KR') + '원' : v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' USDT');
const fmtMoneyC = (c, v) => (c === 'KRW' ? Math.round(v).toLocaleString('ko-KR') + '원' : v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' USDT');
const signed = (code, v) => (v > 0 ? '+' : v < 0 ? '−' : '') + fmtMoney(code, Math.abs(v));
function paperCodes() { return P ? [...new Set([...Object.keys(P.pos), ...P.orders.map(o => o.code)])] : []; }
const liqOf = pos => pos.entry * (1 - pos.side / pos.lev);  // 증거금이 다 사라지는 가격(유지증거금은 생략)
const upnl = (pos, price) => pos.side * (price - pos.entry) * pos.qty;

function openPos(code, side, price, margin, lev, sl, tp) {
  const fee = margin * lev * PFEE[exOf(code)], qty = margin * lev / price;
  const old = P.pos[code];
  if (old && old.side === side) {
    // 같은 방향이면 평균 단가로 합침(레버리지는 처음 것 유지)
    const q = old.qty + qty;
    old.entry = (old.entry * old.qty + price * qty) / q;
    old.qty = q; old.margin += margin; old.fee += fee;
    if (sl) old.sl = sl; if (tp) old.tp = tp;
  } else {
    P.pos[code] = { side, qty, entry: price, lev, margin, fee, sl: sl || null, tp: tp || null, at: Date.now() };
  }
}
function closePos(code, price, frac, reason) {
  const pos = P.pos[code];
  if (!pos) return;
  const q = pos.qty * frac, m = pos.margin * frac, openFee = pos.fee * frac;
  const fee = price * q * PFEE[exOf(code)];
  let pnl = pos.side * (price - pos.entry) * q;
  if (reason === 'liq') pnl = -m;                          // 강제 청산: 증거금 전부 잃음
  const back = Math.max(0, m + pnl - (reason === 'liq' ? 0 : fee));
  P.bal[pcur(code)] += back;
  const net = back - m - openFee;
  P.hist.unshift({ code, side: pos.side, lev: pos.lev, entry: pos.entry, exit: price, qty: q, margin: m, net, reason, at: pos.at, end: Date.now() });
  P.hist = P.hist.slice(0, 300);
  if (frac >= 0.999) delete P.pos[code];
  else { pos.qty -= q; pos.margin -= m; pos.fee -= openFee; }
}
const REASON = { manual: '직접 청산', sl: '손절', tp: '익절', liq: '강제 청산', flip: '반대 주문' };

// 시세가 들어올 때마다: 지정가 체결, 손절·익절·강제 청산
function paperTick(code, price) {
  if (!P || !price) return;
  let changed = false, note = null;
  for (const o of P.orders.filter(o => o.code === code)) {
    if ((o.side === 1 && price <= o.price) || (o.side === -1 && price >= o.price)) {
      P.orders = P.orders.filter(x => x !== o);
      P.bal[pcur(code)] += o.margin + o.fee;               // 묶어 둔 돈을 풀고 진입
      enter(code, o.side, o.price, o.margin, o.lev, o.sl, o.tp, true);
      note = `${labelOf(code)} 지정가 ${o.side === 1 ? '롱' : '숏'} 체결 · ${fmtP(code, o.price)}`;
      changed = true;
    }
  }
  const pos = P.pos[code];
  if (pos) {
    let why = null, at = price;
    if (pos.side * (price - liqOf(pos)) <= 0) { why = 'liq'; at = liqOf(pos); }
    else if (pos.sl && pos.side * (price - pos.sl) <= 0) { why = 'sl'; at = pos.sl; }
    else if (pos.tp && pos.side * (price - pos.tp) >= 0) { why = 'tp'; at = pos.tp; }
    if (why) {
      closePos(code, at, 1, why);
      const h = P.hist[0];
      note = `${labelOf(code)} ${REASON[why]} · ${signed(code, h.net)}`;
      changed = true;
    }
  }
  if (changed) { paperSave(); paperChanged(); if (note) showToast(note, 4000); }
  else if (pos || P.orders.some(o => o.code === code)) paperLive(code);
}
// 진입(반대 방향 포지션이 있으면 먼저 정리)
function enter(code, side, price, margin, lev, sl, tp, silent) {
  const c = pcur(code), fee = margin * lev * PFEE[exOf(code)];
  if (P.pos[code] && P.pos[code].side !== side) closePos(code, price, 1, 'flip');
  if (margin + fee > P.bal[c] + 1e-9) { if (!silent) showToast('주문 가능 금액이 모자라요', 2500); return false; }
  P.bal[c] -= margin + fee;
  openPos(code, side, price, margin, lev, sl, tp);
  return true;
}

// ----- 차트 위 선: 진입가, 손절, 익절, 청산가, 지정가 주문 -----
let pLines = [];
function paperLines() {
  pLines.forEach(l => { try { candleS.removePriceLine(l); } catch {} });
  pLines = [];
  const code = state.market, pos = P.pos[code];
  const add = (price, color, title, style = 2) => { if (price > 0) pLines.push(candleS.createPriceLine({ price, color, lineWidth: 1, lineStyle: style, axisLabelVisible: true, title })); };
  if (pos) {
    add(pos.entry, '#e8ecf2', `${pos.side === 1 ? '롱' : '숏'} ×${pos.lev}`, 0);
    if (pos.sl) add(pos.sl, '#ff8a3d', '손절');
    if (pos.tp) add(pos.tp, '#3dd6ff', '익절');
    if (pos.lev > 1) add(liqOf(pos), '#f0454f', '청산', 3);
  }
  for (const o of P.orders.filter(o => o.code === code)) add(o.price, '#ffc93c', `지정가 ${o.side === 1 ? '롱' : '숏'}`, 1);
}

// ----- 차트 아래 막대 -----
function paperBar() {
  const code = state.market, pos = P.pos[code], t = state.tickers[code];
  const info = $('pbInfo');
  if (pos && t) {
    const u = upnl(pos, t.price), r = u / pos.margin;
    info.innerHTML = `<b class="${pos.side === 1 ? 'up' : 'down'}">${pos.side === 1 ? '롱' : '숏'} ×${pos.lev}</b> <span class="${cls(u)}">${signed(code, u)} (${pct(r)})</span>`;
  } else {
    const n = P.orders.filter(o => o.code === code).length;
    info.innerHTML = `<span class="flat">가상매매 · ${fmtMoneyC(pcur(code), P.bal[pcur(code)])}</span>${n ? ` <small>지정가 ${n}건</small>` : ''}`;
  }
}
function paperLive(code) {
  if (code === state.market && !$('vChart').hidden) paperBar();
  if ($('paperDlg').open && code === state.market) renderPaperPos();
  const li = $('wl').querySelector(`li[data-code="${CSS.escape(code)}"] .bdg`);
  if (li) li.innerHTML = badgeHtml(code);
}
function paperChanged() {
  paperLines(); paperBar();
  if (state.lastInd) setMarks(state.lastInd);
  if ($('paperDlg').open) renderPaper();
  if (state.fi === PAPER_FI) renderWatch(); else renderFolders();
  resubscribe();
}
// 관심종목 줄 뱃지: 포지션 손익
function paperBadge(code) {
  const pos = P && P.pos[code], t = state.tickers[code];
  if (pos) {
    const r = t ? upnl(pos, t.price) / pos.margin : 0;
    return `<i class="bd ${pos.side === 1 ? 'plong' : 'pshort'}">${pos.side === 1 ? '롱' : '숏'}×${pos.lev} ${t ? pct(r) : ''}</i>`;
  }
  return P && P.orders.some(o => o.code === code) ? '<i class="bd pord">지정가 대기</i>' : '';
}

// ----- 주문 창 -----
const pf = { side: 1, type: 'market', lev: 1, tab: 'order' };
function openPaper(side) {
  if (side) pf.side = side;
  pf.tab = 'order';
  const t = state.tickers[state.market];
  $('pfPrice').value = t ? +t.price : '';
  $('pfMargin').value = '';
  $('pfSl').value = ''; $('pfTp').value = '';
  pf.lev = +store.get('paperLev', exOf(state.market) === 'binance' ? '10' : '1') || 1;
  $('pfLev').value = pf.lev;
  renderPaper();
  $('paperDlg').showModal();
}
function pfNum(id) { const v = parseFloat(String($(id).value).replace(/,/g, '')); return Number.isFinite(v) && v > 0 ? v : null; }
function renderPaper() {
  const code = state.market, c = pcur(code);
  $('pfTitle').textContent = `가상매매 · ${labelOf(code)}${exOf(code) === 'upbit' ? '/KRW' : ''}`;
  document.querySelectorAll('#paperDlg [data-ptab]').forEach(b => b.setAttribute('aria-selected', String(b.dataset.ptab === pf.tab)));
  $('pfOrder').hidden = pf.tab !== 'order';
  $('pfAcct').hidden = pf.tab !== 'acct';
  document.querySelectorAll('#paperDlg [data-pside]').forEach(b => b.setAttribute('aria-pressed', String(+b.dataset.pside === pf.side)));
  document.querySelectorAll('#paperDlg [data-ptype]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.ptype === pf.type)));
  $('pfPriceRow').hidden = pf.type !== 'limit';
  $('pfLevVal').textContent = '×' + pf.lev;
  $('pfAvail').textContent = fmtMoneyC(c, P.bal[c]);
  $('pfUnit').textContent = c === 'KRW' ? '원' : 'USDT';
  const t = state.tickers[code], price = pf.type === 'limit' ? pfNum('pfPrice') : t && t.price, m = pfNum('pfMargin');
  let est = '';
  if (price && m) {
    const qty = m * pf.lev / price, fee = m * pf.lev * PFEE[exOf(code)];
    est = `수량 ${qty.toLocaleString('en-US', { maximumSignificantDigits: 6 })} · 수수료 ${fmtMoneyC(c, fee)}`;
    if (pf.lev > 1) est += ` · 청산가 ${fmtP(code, price * (1 - pf.side / pf.lev))}`;
  }
  $('pfEst').textContent = est;
  const sb = $('pfSubmit');
  sb.textContent = `${pf.type === 'limit' ? '지정가 ' : ''}${pf.side === 1 ? '롱' : '숏'} 주문`;
  sb.className = 'solid psubmit ' + (pf.side === 1 ? 'long' : 'short');
  renderPaperPos();
  if (pf.tab === 'acct') renderAcct();
}
// 지금 가격: 실시간 시세 → 없으면 보고 있는 차트의 마지막 봉
function paperPx(code) {
  const t = state.tickers[code];
  if (t && t.price) return t.price;
  return code === state.market && state.candles.length ? state.candles[state.candles.length - 1].close : null;
}
function paperClose(code, frac) {
  if (!P.pos[code]) return;
  const px = paperPx(code);
  if (!px) { showToast('현재가를 받는 중이에요. 잠시 뒤 다시 눌러 주세요', 2500); return; }
  closePos(code, px, frac, 'manual');
  showToast(`${labelOf(code)} ${frac < 1 ? '절반 ' : ''}정리했어요 · ${signed(code, P.hist[0].net)}`, 2500);
  paperSave(); paperChanged();
}
let posSig = '';
function renderPaperPos() {
  const code = state.market, pos = P.pos[code], px = paperPx(code), t = px ? { price: px } : null;
  // 시세만 바뀐 거면 숫자만 고침. 통째로 다시 그리면 누르고 있던 청산 버튼이 사라져 클릭이 무시됨
  const sig = JSON.stringify([code, pos, P.orders.filter(o => o.code === code)]);
  if (sig === posSig && $('pfPos').innerHTML) {
    const live = $('pfPos').querySelector('.pposh span'), now = $('pfPos').querySelector('.pnow');
    if (pos && t && live && now) {
      const u = upnl(pos, px);
      live.className = cls(u); live.textContent = `${signed(code, u)} (${pct(u / pos.margin)})`;
      now.textContent = fmtP(code, px);
    }
    return;
  }
  posSig = sig;
  let h = '';
  if (pos) {
    const u = t ? upnl(pos, t.price) : 0;
    h += `<div class="ppos">
      <div class="pposh"><b class="${pos.side === 1 ? 'up' : 'down'}">${pos.side === 1 ? '롱' : '숏'} ×${pos.lev}</b><span class="${cls(u)}">${signed(code, u)} (${pct(u / pos.margin)})</span></div>
      <dl><dt>진입가</dt><dd>${fmtP(code, pos.entry)}</dd><dt>현재가</dt><dd class="pnow">${t ? fmtP(code, t.price) : '-'}</dd>
      <dt>증거금</dt><dd>${fmtMoney(code, pos.margin)}</dd><dt>청산가</dt><dd>${pos.lev > 1 ? fmtP(code, liqOf(pos)) : '없음'}</dd>
      <dt>손절</dt><dd>${pos.sl ? fmtP(code, pos.sl) : '-'}</dd><dt>익절</dt><dd>${pos.tp ? fmtP(code, pos.tp) : '-'}</dd></dl>
      <div class="pbtns"><button data-pclose="0.5" class="ghost">50% 청산</button><button data-pclose="1" class="solid">전체 청산</button></div>
    </div>`;
  }
  const os = P.orders.filter(o => o.code === code);
  if (os.length) h += `<ul class="pords">${os.map(o => `<li><span class="${o.side === 1 ? 'up' : 'down'}">지정가 ${o.side === 1 ? '롱' : '숏'} ×${o.lev}</span><span>${fmtP(code, o.price)} · ${fmtMoney(code, o.margin)}</span><button data-pcancel="${o.id}" class="ghost">취소</button></li>`).join('')}</ul>`;
  $('pfPos').innerHTML = h;
}
function renderAcct() {
  const rows = ['KRW', 'USDT'].map(c => {
    let eq = P.bal[c];
    for (const [code, pos] of Object.entries(P.pos)) if (pcur(code) === c) { const t = state.tickers[code]; eq += pos.margin + (t ? upnl(pos, t.price) : 0); }
    for (const o of P.orders) if (pcur(o.code) === c) eq += o.margin + o.fee;
    const r = eq / PSEED[c] - 1;
    return `<div class="pacc"><span>${c === 'KRW' ? '원화(업비트)' : 'USDT(바이낸스)'}</span><b>${fmtMoneyC(c, eq)}</b><small class="${cls(r)}">${pct(r)}</small></div>`;
  }).join('');
  const done = P.hist, win = done.filter(h => h.net > 0).length;
  const pos = Object.entries(P.pos).map(([code, p]) => {
    const t = state.tickers[code], u = t ? upnl(p, t.price) : 0;
    return `<li><button data-pgo="${esc(code)}">${esc(labelOf(code))}</button><span class="${p.side === 1 ? 'up' : 'down'}">${p.side === 1 ? '롱' : '숏'}×${p.lev}</span><span class="${cls(u)}">${pct(u / p.margin)}</span><button data-pcloseof="${esc(code)}" class="ghost pcl">정리</button></li>`;
  }).join('');
  const hist = done.slice(0, 50).map(h => `<li><span>${esc(labelOf(h.code))} <small class="${h.side === 1 ? 'up' : 'down'}">${h.side === 1 ? '롱' : '숏'}×${h.lev}</small></span><span><small>${REASON[h.reason] || ''}</small></span><span class="${cls(h.net)}">${signed(h.code, h.net)}</span></li>`).join('');
  $('pfAcct').innerHTML = `
    ${rows}
    <p class="pstat">거래 ${done.length}건 · 승률 ${done.length ? Math.round(win / done.length * 100) : 0}%</p>
    ${pos ? `<h3>보유 포지션</h3><ul class="plist plpos">${pos}</ul>` : ''}
    <label class="pmk"><input type="checkbox" id="pfMarks" ${store.get('paperMarks', '1') === '1' ? 'checked' : ''}> 차트에 매매한 자리 표시</label>
    <h3>거래 기록</h3>${hist ? `<ul class="plist">${hist}</ul>` : '<p class="hint2">아직 끝난 거래가 없어요.</p>'}
    <button id="pfReset" class="ghost preset">가상 계좌 처음부터 다시(원화 1,000만 원 · 1만 USDT)</button>`;
}
$('paperDlg').addEventListener('input', e => {
  if (e.target.id === 'pfMarks') { store.set('paperMarks', e.target.checked ? '1' : '0'); if (state.lastInd) setMarks(state.lastInd); return; }
  if (e.target.id === 'pfLev') { pf.lev = +e.target.value; store.set('paperLev', String(pf.lev)); }
  renderPaper();
});
$('paperDlg').addEventListener('click', async e => {
  const b = e.target.closest('button');
  if (!b) return;
  const code = state.market, c = pcur(code);
  if (b.dataset.ptab) { pf.tab = b.dataset.ptab; renderPaper(); return; }
  if (b.dataset.pside) { pf.side = +b.dataset.pside; renderPaper(); return; }
  if (b.dataset.ptype) { pf.type = b.dataset.ptype; renderPaper(); return; }
  if (b.dataset.ppct) {
    const k = +b.dataset.ppct / 100, avail = P.bal[c] / (1 + pf.lev * PFEE[exOf(code)]);
    $('pfMargin').value = c === 'KRW' ? Math.floor(avail * k) : Math.floor(avail * k * 100) / 100;
    renderPaper(); return;
  }
  if (b.dataset.psl) {
    const t = state.tickers[code], base = (pf.type === 'limit' ? pfNum('pfPrice') : t && t.price);
    if (!base) return;
    const k = +b.dataset.psl / 100, d = pdec(code, base);
    $(b.dataset.pfield).value = (base * (1 + (b.dataset.pfield === 'pfSl' ? -k : k) * pf.side)).toFixed(d);
    renderPaper(); return;
  }
  if (b.id === 'pfClose') { $('paperDlg').close(); return; }
  if (b.id === 'pfSubmit') {
    // 실시간 시세가 아직 없으면 차트의 마지막 봉 가격으로
    const lastC = code === state.market && state.candles.length ? state.candles[state.candles.length - 1].close : null;
    const t = state.tickers[code] || (lastC ? { price: lastC } : null), m = pfNum('pfMargin'), sl = pfNum('pfSl'), tp = pfNum('pfTp');
    if (!t) { showToast('현재가를 받는 중이에요. 잠시 뒤 다시 눌러 주세요', 2500); return; }
    if (!m) { showToast('증거금을 넣어 주세요', 2000); return; }
    const price = pf.type === 'limit' ? pfNum('pfPrice') : t.price;
    if (!price) { showToast('지정가를 넣어 주세요', 2000); return; }
    if (sl && pf.side * (sl - price) >= 0) { showToast(`손절가는 ${pf.side === 1 ? '진입가보다 낮게' : '진입가보다 높게'} 넣어 주세요`, 2500); return; }
    if (tp && pf.side * (tp - price) <= 0) { showToast(`익절가는 ${pf.side === 1 ? '진입가보다 높게' : '진입가보다 낮게'} 넣어 주세요`, 2500); return; }
    const fee = m * pf.lev * PFEE[exOf(code)];
    if (pf.type === 'limit' && pf.side * (t.price - price) > 0) {
      if (m + fee > P.bal[c]) { showToast('주문 가능 금액이 모자라요', 2500); return; }
      P.bal[c] -= m + fee;
      P.orders.push({ id: ++P.seq, code, side: pf.side, price, margin: m, fee, lev: pf.lev, sl, tp, at: Date.now() });
      showToast(`지정가 ${pf.side === 1 ? '롱' : '숏'} 주문을 걸었어요 · ${fmtP(code, price)}`, 2500);
    } else {
      // 지정가가 이미 현재가보다 유리하면 바로 체결
      if (!enter(code, pf.side, pf.type === 'limit' ? price : t.price, m, pf.lev, sl, tp)) return;
      showToast(`${pf.side === 1 ? '롱' : '숏'} ×${pf.lev} 진입 · ${fmtP(code, pf.type === 'limit' ? price : t.price)}`, 2500);
    }
    paperSave(); paperChanged();
    $('pfMargin').value = '';
    renderPaper();
    return;
  }
  if (b.dataset.pclose) {
    paperClose(code, +b.dataset.pclose); return;
  }
  if (b.dataset.pcloseof) { paperClose(b.dataset.pcloseof, 1); return; }
  if (b.dataset.pcancel) {
    const o = P.orders.find(x => x.id === +b.dataset.pcancel);
    if (!o) return;
    P.bal[pcur(o.code)] += o.margin + o.fee;
    P.orders = P.orders.filter(x => x !== o);
    paperSave(); paperChanged(); return;
  }
  if (b.dataset.pgo) { $('paperDlg').close(); location.hash = 'chart'; select(b.dataset.pgo); return; }
  if (b.id === 'pfReset') {
    if (!(await ask({ title: '가상 계좌를 처음부터 다시 시작할까요?', text: '포지션, 주문, 거래 기록이 모두 지워지고 잔고가 원화 1,000만 원 · 1만 USDT로 돌아가요.', ok: '다시 시작', danger: true }))) return;
    P = { bal: { ...PSEED }, pos: {}, orders: [], hist: [], seq: 0 };
    paperSave(); paperChanged(); return;
  }
});
$('pbLong').addEventListener('click', () => openPaper(1));
$('pbShort').addEventListener('click', () => openPaper(-1));
$('pbInfo').addEventListener('click', () => { openPaper(); pf.tab = P.pos[state.market] || P.orders.some(o => o.code === state.market) ? 'order' : 'acct'; renderPaper(); });

// 관심종목의 '가상매매' 폴더(포지션·주문이 있는 종목이 자동으로 모임)


// ---------- 원위치: 확대·이동·세로 늘리기를 한 번에 되돌림 ----------
// 기본 화면: 최근 90봉, 가격 축 자동 맞춤
function viewMoved(ch, n) {
  const r = ch.timeScale().getVisibleLogicalRange();
  if (!r || !n) return false;
  const k = (r.to - r.from) / (Math.min(n, 90) + 4);
  if (k < 0.65 || k > 1.6 || r.to < n - 1.5 || r.to > n + 25) return true;
  return ch.panes().some(pn => { try { return pn.priceScale('right').options().autoScale === false; } catch { return false; } });
}
function viewReset(ch, n) {
  ch.panes().forEach(pn => { try { pn.priceScale('right').applyOptions({ autoScale: true }); } catch {} });
  if (n) ch.timeScale().setVisibleLogicalRange({ from: Math.max(0, n - 90), to: n + 4 });
}
const FIT_SVG = '<svg width="17" height="17" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12a8 8 0 1 0 2.6-5.9M4 4v4.5h4.5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const fitBtn = document.createElement('button');
fitBtn.className = 'fitbtn'; fitBtn.hidden = true;
fitBtn.setAttribute('aria-label', '차트 원위치');
fitBtn.innerHTML = FIT_SVG;
$('chart').parentElement.appendChild(fitBtn);
function fitCheck() {
  if (!$('vChart').hidden) {
    const on = !state.loading && viewMoved(chart, state.candles.length);
    if (on) {
      const { pw, ph, w } = paneBox();
      fitBtn.style.top = Math.max(8, $('chart').offsetTop + ph - 42) + 'px';
      fitBtn.style.right = (w - pw + 8) + 'px';
    }
    fitBtn.hidden = !on;
  }
  if (!$('vMulti').hidden) $('mFit').hidden = ![...M.charts.values()].some(o => viewMoved(o.chart, o.cs.length));
}
function fitChart() {
  state.view = null;
  viewReset(chart, state.candles.length);
  fitBtn.hidden = true;
}
function fitMulti() {
  M.active = null; // 되돌리는 동안엔 서로 따라 움직이지 않게
  M.view = null;
  for (const o of M.charts.values()) viewReset(o.chart, o.cs.length);
  $('mFit').hidden = true;
}
fitBtn.addEventListener('click', fitChart);
$('mFit').addEventListener('click', fitMulti);
// 차트를 빠르게 두 번 두드려도 원위치(그리는 중이거나 작도를 고른 상태면 제외)
chart.subscribeDblClick(() => { if (!DRAW.tool && DRAW.sel < 0 && viewMoved(chart, state.candles.length)) fitChart(); });
setInterval(() => { if (document.visibilityState === 'visible') fitCheck(); }, 300);
// 아이폰은 위 설정을 무시할 수 있어 화면 확대 동작을 직접 막음
addEventListener('gesturestart', e => e.preventDefault(), { passive: false });
// ---------- PC 화면: 왼쪽 큰 차트 + 오른쪽 관심종목이 항상 같이 보임(폭 1024px 이상) ----------
// 어느 화면인지는 head.js의 isPc()로 판단하고, 모양은 style.css의 body.pc 규칙이 맡음
{
  const root = document.documentElement, MIN = 320, base = () => (innerWidth < 1280 ? 340 : 400), clampW = w => Math.round(Math.max(MIN, Math.min(w, Math.min(620, innerWidth * 0.45))));
  const setW = w => { root.style.setProperty('--side', clampW(w) + 'px'); return clampW(w); };
  let w = setW(+store.get('pcSide', '0') || base());
  const g = $('pcGrip');
  g.addEventListener('pointerdown', e => {
    if (e.button) return;
    e.preventDefault(); g.setPointerCapture(e.pointerId); g.classList.add('on');
    const mv = ev => { w = setW(innerWidth - ev.clientX); };
    const up = () => { g.removeEventListener('pointermove', mv); g.classList.remove('on'); store.set('pcSide', String(w)); };
    g.addEventListener('pointermove', mv); g.addEventListener('pointerup', up, { once: true }); g.addEventListener('pointercancel', up, { once: true });
  });
  g.addEventListener('dblclick', () => { w = setW(base()); store.del('pcSide'); });
  g.addEventListener('keydown', e => { const d = e.key === 'ArrowLeft' ? 20 : e.key === 'ArrowRight' ? -20 : 0; if (d) { e.preventDefault(); e.stopPropagation(); w = setW(w + d); store.set('pcSide', String(w)); } });
  addEventListener('resize', () => setW(+store.get('pcSide', '0') || base()));
  // 목록 접기: 차트를 넓게
  const fold = on => { document.body.classList.toggle('noside', on); $('pcFold').setAttribute('aria-pressed', String(on)); $('pcFold').textContent = on ? '목록 펼치기' : '목록 접기'; };
  fold(store.get('pcFold', '') === '1');
  $('pcFold').addEventListener('click', () => { const on = !document.body.classList.contains('noside'); fold(on); store.set('pcFold', on ? '1' : ''); });
  isPcQ.addEventListener('change', () => { route(); renderWatch(); });
}
// 지금 차트에 떠 있는 종목을 목록에서 표시
function pcMark(scroll) {
  for (const li of $('wl').children) {
    const on = isPc() && li.dataset.code === state.market;
    li.classList.toggle('cur', on);
    if (on && scroll) li.scrollIntoView({ block: 'nearest' });
  }
}
// 단축키: ↑↓ 종목, 1~9 간격, / 검색. 글자를 쓰는 중이거나 창이 열려 있으면 쉼
document.addEventListener('keydown', e => {
  if (!isPc() || e.ctrlKey || e.metaKey || e.altKey || e.isComposing || document.querySelector('dialog[open]') || e.target.closest('input,textarea,select,[contenteditable]')) return;
  if (e.key === '/') { e.preventDefault(); state.searchEx = exOf(state.market); openSearch(); return; }
  if (/^[1-9]$/.test(e.key)) {
    const b = [...$(multiOpen() ? 'mtf' : 'tf').querySelectorAll('button[data-tf]')][+e.key - 1];
    if (b) b.click();
    return;
  }
  if ((e.key !== 'ArrowUp' && e.key !== 'ArrowDown') || multiOpen() || state.editing) return;
  const L = sortedFavs();
  if (!L.length) return;
  e.preventDefault();
  const i = L.indexOf(state.market), n = i < 0 ? 0 : i + (e.key === 'ArrowDown' ? 1 : -1);
  if (L[n]) { select(L[n]); pcMark(true); }
});
// ---------- 코인 진단: 지금 자리의 좋은 점·걸리는 점, 가까운 저항·지지와 손익비, 잃을 돈에 맞춘 살 금액 ----------
// 업비트 2년 일봉(20일 거래대금 5억 이상, 30일 안)에서 저항·지지를 이 방식으로 잡아 보니 손익비가 클수록 목표에 먼저 닿는 비율이 낮아져
// 거래당 성적은 비슷하거나 나빴음(-0.10R → -0.19R). 그래서 손익비로 순위를 매기지 않고 닿은 비율을 함께 보여 줌
var DG = { code: '', d: null, stop: 0, tgt: 0, at: 0 };
const DG_HIT = [[0.7, 61], [1.2, 44], [2, 32], [Infinity, 20]];
const DG_FEE = 0.001; // 사고팔 때 수수료 합계(업비트 0.05%씩)
// cs: 일봉(마지막은 오늘), p: 지금 가격, btc: 비트코인 일봉
function dgCalc(cs, p, btc) {
  const n = cs.length - 1;
  if (n < 30 || !(p > 0)) return null;
  const c = [...cs.slice(0, n).map(x => x.close), p], ma = k => (c.length < k ? null : c.slice(-k).reduce((s, x) => s + x, 0) / k);
  let a = 0;
  for (let i = n - 14; i < n; i++) a += (Math.max(cs[i].high, cs[i - 1].close) - Math.min(cs[i].low, cs[i - 1].close)) / 14;
  // 앞뒤 3일보다 높은 고점·낮은 저점(최근 90일). 너무 가까운 자리는 평범한 흔들림에도 닿아서 뺌
  let R = Infinity, S = 0, fl = null;
  const cand = [];
  const up = []; // 지금 위에 있고 그 뒤로 종가가 아직 넘지 못한 고점들. '넘으면'에 쓰는 자리는 가장 가까운 고점 무리의 맨 위
  for (let i = Math.max(3, n - 90); i + 3 < n; i++) {
    const w = cs.slice(i - 3, i + 4);
    if (w.every(x => x.low >= cs[i].low)) cand.push([cs[i].low, 1]);
    if (w.every(x => x.high <= cs[i].high)) cand.push([cs[i].high, -1]);
    if (cs[i].high > p + a * 0.1 && w.every(x => x.high <= cs[i].high) && cs.slice(i + 1, n).every(x => x.close <= cs[i].high)) up.push(cs[i].high);
    if (cs[i].high > p + a / 2 && cs[i].high < R && w.every(x => x.high <= cs[i].high)) R = cs[i].high;
    if (cs[i].low < p - a * 0.7 && cs[i].low > S && w.every(x => x.low >= cs[i].low)) S = cs[i].low;
  }
  const v = cs.slice(Math.max(0, n - 20), n).map(x => x.volume * x.close).sort((x, y) => x - y), b = btc && btc.length > 30 ? btc[btc.length - 1].close / btc[btc.length - 31].close - 1 : null;
  // 가장 최근에 역할이 바뀐 자리(깨진 저점 또는 넘어선 고점). 같은 날이면 지금 가격에 가까운 것
  for (const [L, s] of cand) { const q = srFlip(cs, L, p, a); if (q && q.s === s && Math.abs(L - p) < a * 3 && (!fl || q.d < fl.d || (q.d === fl.d && Math.abs(L - p) < Math.abs(fl.p - p)))) fl = { ...q, p: L }; }
  const u0 = Math.min(...up), R1 = up.length ? Math.max(...up.filter(x => x <= u0 + a * 0.35)) : null;
  return { p, fl, R1, atr: a, m20: ma(20), m60: ma(60), rsi: rsi(c, 14)[c.length - 1], R: R < Infinity ? R : null, S: S || null, rr: R < Infinity && S ? (R - p) / (p - S) : null, v: v[v.length >> 1] || 0, r30: p / c[c.length - 31] - 1, b30: b };
}
// '지지 11.2 깨짐(2일 전) → 이제 저항 · 다음 지지 9.95'
function dgFlip(code, d) {
  const f = d.fl, F = v => fmtP(code, v);
  if (!f) return '';
  const nx = f.fk ? null : f.s > 0 ? d.S : d.R1 || d.R, a = f.s > 0 ? '지지' : '저항', b = f.s > 0 ? '저항' : '지지';
  return (f.now ? `${a} ${F(f.p)}을 오늘 ${f.s > 0 ? '깨는' : '넘는'} 중(마감 전)` : f.fk ? `${a} ${F(f.p)} ${f.s > 0 ? '깨졌다가' : '넘었다가'} ${f.d}일 전 되돌아옴(속임수)` : `${a} ${F(f.p)} ${f.s > 0 ? '깨짐' : '넘음'}(${f.d}일 전) → ${f.c ? `이제 ${b}` : '아직 확인 중'}`) + (nx ? ` · 다음 ${a} ${F(nx)}` : '');
}
function dgPoints(code, d) {
  const good = [], bad = [], sp = supOf(code), cap = capKrw(code), f = FLAG.map[code], u = nextUnlock(code), won = d.v * (exOf(code) === 'binance' ? usdtKrw() : 1), P = r => `${r >= 0 ? '+' : ''}${(r * 100).toFixed(Math.abs(r) < 0.1 ? 1 : 0)}%`;
  const W = won >= 1e10 ? fmtCap(won) : plWon(won), g20 = d.p / d.m20 - 1;
  if (g20 < 0) bad.push([`MA20 아래예요 (${P(g20)})`, `MA20 아래 ${P(g20)}`]);
  else if (g20 > 0.12) bad.push([`MA20보다 ${P(g20)} 위라 이미 많이 오른 자리예요`, `많이 오름 MA20 ${P(g20)}`]);
  else if (g20 < 0.005) bad.push([`MA20 바로 위(${P(g20)})라 쉽게 깨질 수 있어요`, `MA20 바로 위 ${P(g20)}`]);
  else good.push([`MA20 위에 있어요 (${P(g20)})`, `MA20 위 ${P(g20)}`]);
  if (d.m60) { const g = d.p / d.m60 - 1; (g >= 0 ? good : bad).push(g >= 0 ? [`MA60 위라 큰 흐름이 나쁘지 않아요 (${P(g)})`, `MA60 위 ${P(g)}`] : [`MA60 아래라 큰 흐름은 아직 하락이에요 (${P(g)})`, `MA60 아래 ${P(g)}`]); }
  if (d.rsi >= 70) bad.push([`일봉 RSI가 ${d.rsi.toFixed(0)}이라 과열 쪽이에요`, `과열 RSI ${d.rsi.toFixed(0)}`]);
  if (d.rsi <= 30) bad.push([`일봉 RSI가 ${d.rsi.toFixed(0)}이라 아직 많이 밀린 상태예요`, `과매도 RSI ${d.rsi.toFixed(0)}`]);
  if (d.b30 != null && !/(^|[-:])BTC/.test(code)) { const q = d.r30 - d.b30; if (q >= 0.05) good.push([`30일 동안 비트코인보다 강했어요 (${P(d.r30)}, 비트 ${P(d.b30)})`, `비트보다 강함 ${P(q)}p`]); if (q <= -0.05) bad.push([`30일 동안 비트코인보다 약했어요 (${P(d.r30)}, 비트 ${P(d.b30)})`, `비트보다 약함 ${P(q)}p`]); }
  if (won < 1e9) bad.push([`하루 거래가 약 ${W}원이라 사고팔 때 가격이 밀릴 수 있어요`, `거래 적음 하루 ${W}`]); else if (won >= 5e9) good.push([`거래가 넉넉해요 (하루 약 ${W}원)`, `거래 넉넉 하루 ${W}`]);
  if (cap != null) { if (cap < 1e11) bad.push([`시총이 ${fmtCap(cap)}원으로 작아 크게 흔들릴 수 있어요`, `시총 작음 ${fmtCap(cap)}`]); else if (cap >= 5e11) good.push([`시총이 큰 편이에요 (${fmtCap(cap)}원)`, `시총 큼 ${fmtCap(cap)}`]); }
  if (sp) { const k = sp[0] / sp[1]; if (k >= 0.8) good.push([`유통 ${pct0(k)}라 더 풀릴 물량이 적어요`, `유통 ${pct0(k)}`]); else if (k < 0.5) bad.push([`유통 ${pct0(k)}뿐이라 풀릴 물량이 많아요`, k < 0.3 ? '' : `유통 적음 ${pct0(k)}`]); }
  if (u && dday(u.d) <= 30) bad.push([`락업 해제가 ${ddayTxt(dday(u.d))}예요`, '']);
  if (f && f.w) bad.unshift(['업비트 유의 종목이에요', '']);
  if (f && f.c.length) bad.push([`업비트 주의: ${f.c.map(k => (FLAG_KO[k] ? FLAG_KO[k][1] : '기타')).join(', ')}`, '']);
  return { good, bad };
}
// 잃어도 되는 돈 → 살 금액. 손절에 닿으면 수수료까지 합쳐 딱 그만큼 잃음
const dgSize = (loss, p, stop) => (loss > 0 && stop > 0 && stop < p ? loss / ((p - stop) / p + DG_FEE) : 0);
function dgStops(d) {
  const o = [];
  if (d.S) o.push(['지지', d.S]);
  if (d.m20 < d.p * 0.995) o.push(['MA20', tickRound(DG.code, d.m20)]);
  o.push(['-5%', tickRound(DG.code, d.p * 0.95)], ['-10%', tickRound(DG.code, d.p * 0.9)]);
  return o;
}
function dgRender() {
  const d = DG.d, code = DG.code, F = v => fmtP(code, v), P = v => pct(v / d.p - 1);
  const { good, bad } = dgPoints(code, d), li = (a, c) => `<ul class="dgl ${c}">${a.map(x => `<li>${esc(x[0])}</li>`).join('')}</ul>`, hit = d.rr == null ? 0 : DG_HIT.find(x => d.rr < x[0])[1];
  $('dgTop').innerHTML = `<div class="dgnum"><span>지금 <b>${F(d.p)}</b></span><span>저항 <b>${d.R ? F(d.R) : '없음'}</b>${d.R ? `<em class="up">${P(d.R)}</em>` : ''}</span><span>지지 <b>${d.S ? F(d.S) : '없음'}</b>${d.S ? `<em class="down">${P(d.S)}</em>` : ''}</span><span>손익비 ${qm('rr')} <b>${d.rr == null ? '-' : d.rr.toFixed(1)}</b></span></div>`
    + (hit ? `<p class="hint3">업비트 2년 기록에서 손익비가 비슷할 때 30일 안에 저항에 먼저 닿은 경우는 <b>${hit}%</b>였어요. 손익비가 커도 평균 성적이 더 좋지는 않았어요.</p>` : `<p class="hint3">최근 90일 안에 ${d.R ? '아래쪽에 지지로' : d.S ? '위쪽에 저항으로' : '저항·지지로'} 볼 자리가 없어 손익비를 계산하지 않았어요.</p>`)
    + (dgFlip(code, d) ? `<p class="hint3"><b>바뀐 자리</b> ${dgFlip(code, d)}</p>` : '')
    + `<h3>좋은 점 <small>${good.length}개</small></h3>${good.length ? li(good, 'g') : '<p class="hint3">눈에 띄는 좋은 점이 없어요.</p>'}<h3>걸리는 점 <small>${bad.length}개</small></h3>${bad.length ? li(bad, 'b') : '<p class="hint3">눈에 띄는 문제가 없어요.</p>'}`;
  $('dgStops').innerHTML = dgStops(d).map(([t, v]) => `<button type="button" data-dgstop="${v}">${t}<small>${F(v)}</small></button>`).join('');
  $('dgAl').hidden = !d.R && !d.S;
}
function dgOut() {
  const d = DG.d, code = DG.code, cur = holdCur(code), loss = holdNum($('dgLoss').value), stop = holdNum($('dgStop').value), el = $('dgOut');
  $('dgStops').querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(+b.dataset.dgstop === stop)));
  if (!$('dgLoss').value.trim() || !$('dgStop').value.trim()) { el.innerHTML = '<p class="hint3">이번에 잃어도 되는 돈을 적으면 살 금액을 알려 드려요.</p>'; return; }
  if (!(loss > 0) || !(stop > 0)) { el.innerHTML = '<p class="holderr">금액과 가격을 숫자로 적어 주세요.</p>'; return; }
  if (stop >= d.p) { el.innerHTML = `<p class="holderr">손절 가격은 지금 가격(${fmtP(code, d.p)})보다 낮아야 해요.</p>`; return; }
  const amt = dgSize(loss, d.p, stop), q = amt / d.p, warn = [];
  if (d.v && amt > d.v * 0.01) warn.push(`하루 거래의 ${(amt / d.v * 100).toFixed(amt > d.v * 0.1 ? 0 : 1)}%나 되는 금액이에요. 나눠 사고, 손절 때 더 손해 볼 수 있다고 생각하세요.`);
  if (d.p - stop < d.atr * 0.7) warn.push('손절이 하루 평균 움직임보다 가까워서 평범한 흔들림에도 닿을 수 있어요.');
  if (cur === 'KRW' && amt < 5000) warn.push('업비트 최소 주문 금액(5,000원)보다 작아요.');
  if (cur !== 'KRW') warn.push('레버리지 전의 전체 포지션 크기예요. 롱 기준으로 계산했어요.');
  el.innerHTML = `<dl><dt>살 금액</dt><dd><b>${fmtMoneyC(cur, amt)}</b></dd><dt>수량</dt><dd>${q.toLocaleString('en-US', { maximumFractionDigits: q >= 100 ? 0 : q >= 1 ? 2 : 6 })}</dd><dt>손절까지</dt><dd class="down">${pct(stop / d.p - 1)}</dd>${d.R ? `<dt>저항에서 팔면</dt><dd class="up">${signC(cur, amt * (d.R / d.p - 1 - DG_FEE))}</dd>` : ''}</dl>` + warn.map(x => `<p class="hint3">${x}</p>`).join('');
}
async function dgOpen() {
  const code = state.market;
  DG.code = code; DG.d = null;
  $('dgTitle').textContent = `${labelOf(code)} 진단`;
  $('dgTop').innerHTML = '<p class="hint3">일봉을 보고 있어요…</p>'; $('dgCalc').hidden = true; $('dgAl').hidden = true;
  if (!$('dgDlg').open) $('dgDlg').showModal();
  $('dgScroll').scrollTop = 0;
  const day = TF.find(t => t.id === '1d'), up = code.startsWith('KRW-') || exOf(code) === 'upbit';
  try {
    const [cs, btc] = await Promise.all([EX[exOf(code)].candles(code, day), (up ? EX.upbit.candles('KRW-BTC', day) : EX.binance.candles('BN:BTCUSDT', day)).catch(() => null), loadFlags().catch(() => {})]);
    if (DG.code !== code || !$('dgDlg').open) return;
    DG.d = dgCalc(cs.slice(-200), state.tickers[code]?.price || cs[cs.length - 1].close, btc);
    if (!DG.d) { $('dgTop').innerHTML = '<p class="hint3">상장한 지 얼마 안 돼 일봉이 모자라요. 30일이 지나면 볼 수 있어요.</p>'; return; }
    $('dgUnit').textContent = holdCur(code) === 'KRW' ? '원' : 'USDT';
    const k = 'dgLoss:' + holdCur(code); $('dgLoss').value = store.get(k, '');
    $('dgStop').value = holdRaw(DG.d.S || tickRound(code, DG.d.p * 0.95));
    $('dgCalc').hidden = false;
    dgRender(); dgOut();
  } catch { if (DG.code === code) $('dgTop').innerHTML = '<p class="hint3">일봉을 받지 못했어요. 잠시 뒤 다시 열어 주세요.</p>'; }
}
$('dgBtn').addEventListener('click', dgOpen);
$('dgCalc').addEventListener('submit', e => { e.preventDefault(); document.activeElement?.blur(); });
$('dgCalc').addEventListener('input', () => {
  if (!DG.d) return;
  const v = holdNum($('dgLoss').value);
  store.set('dgLoss:' + holdCur(DG.code), v > 0 ? $('dgLoss').value.trim() : '');
  dgOut();
});
$('dgDlg').addEventListener('click', e => {
  if (e.target === $('dgDlg') || e.target.closest('[data-dgclose]')) { $('dgDlg').close(); return; }
  const s = e.target.closest('[data-dgstop]');
  if (s) { $('dgStop').value = holdRaw(+s.dataset.dgstop); dgOut(); return; }
  if (e.target.closest('#dgAl') && DG.d && DRAW.code === DG.code) {
    const have = ALERTS[DG.code] || [], add = [DG.d.R, DG.d.S].filter(p => p && !have.includes(p)), tm = state.candles[state.candles.length - 1]?.time || 0;
    for (const p of add) DRAW.items.push({ type: 'alert', pts: [{ t: tm, p }] });
    if (add.length) { drawSave(); drawUi(); dcv.dataset.dirty = 1; askNotify(); }
    $('dgDlg').close();
    showToast(add.length ? `${add.map(p => fmtP(DG.code, p)).join(', ')}에 닿으면 알려 드려요` : '이미 알림이 걸려 있어요', 3000);
  }
});

// ---------- SUBRO 폴더: 과매도·추세·상다 폴더에서 보이던 표시를 그대로 붙이고, 조언은 종목마다 펼쳐 봄 ----------
// 자동 폴더 목록과 상관없이 코인마다 같은 조건으로 직접 확인하므로, 거래대금이 줄어 자동 폴더에서 빠진 코인도 표시가 남음
var DGA = { m: {}, busy: false, open: new Set() };
try { const a = JSON.parse(store.get('dgOpen', '[]')); if (Array.isArray(a)) DGA.open = new Set(a.filter(c => CODE_RE.test(c))); } catch {}
store.del('dgAdv');
const dgaAll = () => SHR.items.length > 0 && SHR.items.every(c => DGA.open.has(c));
const dgaBtc = code => (exOf(code) === 'binance' ? 'BN:BTCUSDT' : 'KRW-BTC');
const dgaMine = () => state.fi === SUB_FI || state.fi < AUTO_FI; // 표시는 SUBRO와 내 폴더에, 조언은 SUBRO에만
function dgaSig(code) {
  if (!DGA || !dgaMine() || state.editing || !code.startsWith('KRW-')) return '';
  const b = pkDay[code], t = state.tickers[code];
  if (!b || b.d !== utcDay() || !t || !(t.price > 0)) return '';
  const x = DGA.m[code] || (DGA.m[code] = {});
  if (x.s != null && Date.now() - x.st < 4000) return x.s;
  const k = pkDay['KRW-BTC'], bp = state.tickers['KRW-BTC']?.price, btc = code !== 'KRW-BTC' && k && bp ? [...k.c, bp] : null, v = t.turnover || 0, out = [];
  const put = (n, c, w) => { if (w) out.push(`<span class="dgs"><i class="bd dgsrc" style="--sc:${c}">${n}</i>${w.tags.map(q => `<i class="bd ${q[1]}">${q[0]}</i>`).join('')}</span>`); };
  try {
    put('상다', '#b6f03c', dvfWhy(b, t.price, v, t.high, t.low));
    put('추세돌파', '#5fe0ba', trdWhy(b, t.price, v, t.low));
    put('과매도', '#7fb2ff', lowWhy(b, t.price, v, btc));
  } catch (e) { console.warn('신호 확인', e); }
  x.st = Date.now();
  // 조건이 끝난 코인은 최근 7일 안에 자동 폴더에서 빠진 이유를 대신 보여 줌(이 기기의 기록)
  if (!out.length) for (const [q, n] of [['dvg', '상다'], ['trd', '추세돌파'], ['low', '과매도']]) {
    const o = PLOG[q] && PLOG[q].out.find(z => z.c === code && Date.now() - z.t < PL_KEEP);
    if (o) { out.push(`<span class="dgs"><i class="bd dgsrc" style="--sc:#8b93a3">${n} 끝남</i><i class="dgend">${esc(o.r)}</i></span>`); break; }
  }
  return x.s = out.join('');
}
// 지금 자리를 한 마디로. 좋고 나쁨의 예측이 아니라 위치 설명
function dgaSpot(d) {
  const g = d.p / d.m20 - 1, base = Math.max(d.S || 0, d.m20 < d.p - d.atr * 0.7 ? d.m20 : 0) || null;
  const t = g > 0.12 ? ['많이 오른 자리', 'hotw'] : d.R1 && d.R1 - d.p < Math.min(d.atr, d.p * 0.08) ? [`저항 가까움 ${pct(d.R1 / d.p - 1)}`, 'hotw'] : base && d.p - base < Math.min(d.atr, d.p * 0.08) ? [`받치는 자리 가까움 ${pct(base / d.p - 1)}`, 'hold'] : g < 0 ? ['MA20 아래', 'short'] : ['중간 자리', 'fsup'];
  return { t, base: base && base / d.p > 0.75 ? base : null };
}
function dgAdvice(code) {
  if (!DGA.open.has(code)) return '';
  const x = DGA.m[code], p = state.tickers[code]?.price;
  if (!x || !x.cs) return `<span class="dga"><i class="dgw">${x && x.bad ? '일봉을 받지 못했어요. 곧 다시 해 볼게요' : '진단하는 중…'}</i></span>`;
  if (x.h && Date.now() - x.t < 4000) return x.h;
  const d = dgCalc(x.cs, p || x.cs[x.cs.length - 1].close, DGA.m[dgaBtc(code)]?.cs);
  x.t = Date.now();
  if (!d) return x.h = '<span class="dga"><i class="dgw">상장한 지 얼마 안 돼 아직 진단할 수 없어요 (일봉 30개부터)</i></span>';
  const F = v => fmtP(code, tickRound(code, v)), { t, base } = dgaSpot(d), { good, bad } = dgPoints(code, d), c = (a, k) => a.filter(q => q[1]).map(q => `<i class="bd ${k}">${esc(q[1])}</i>`).join('');
  return x.h = `<span class="dga"><i class="dgr"><i class="bd ${t[1]}">${t[0]}</i></i>${dgFlip(code, d) ? `<i class="dgr"><b>바뀐 자리</b>${dgFlip(code, d)}</i>` : ''}${base ? `<i class="dgr"><b>눌리면</b>${F(base)}~${F(Math.min(base + d.atr * 0.35, d.p))}에서 버틸 때</i>` : ''}${d.R1 ? `<i class="dgr"><b>넘으면</b>${F(d.R1)} 위에서 일봉 마감할 때</i>` : ''}${base ? `<i class="dgr"><b>손절</b>${F(base)} 아래에서 일봉 마감 (${pct(base / d.p - 1)})</i>` : ''}${good.some(q => q[1]) ? `<i class="dgr"><b>좋은 점</b>${c(good, 'hold')}</i>` : ''}${bad.some(q => q[1]) ? `<i class="dgr"><b>걸리는 점</b>${c(bad, 'hotw')}</i>` : ''}</span>`;
}
function dgaBox(code) {
  if (!DGA || state.fi !== SUB_FI || state.editing) return '';
  const on = DGA.open.has(code);
  return `<div class="dgbox${on ? ' on' : ''}"><button class="dgtg" data-act="dga" data-code="${esc(code)}" aria-expanded="${on}" aria-label="${esc(labelOf(code))} 조언 ${on ? '접기' : '펼치기'}">조언 ${on ? '접기 ▴' : '펼치기 ▾'}</button><div class="dgc">${dgAdvice(code)}</div></div>`;
}
function dgaShow(code) {
  if (state.fi !== SUB_FI || state.editing || !DGA.open.has(code)) return;
  const el = $('wl').querySelector(`li[data-code="${CSS.escape(code)}"] .dgc`), h = dgAdvice(code);
  if (el && el.dataset.h !== h) { el.innerHTML = h; el.dataset.h = h; }
}
function dgaSave() { store.set('dgOpen', JSON.stringify([...DGA.open].slice(-100))); shrNote(); }
function dgaToggle(code) {
  if (!DGA.open.delete(code)) DGA.open.add(code);
  const el = $('wl').querySelector(`li[data-code="${CSS.escape(code)}"] .dgbox`);
  if (el) { el.outerHTML = dgaBox(code); $('wl').querySelector(`li[data-code="${CSS.escape(code)}"] .dgtg`)?.focus({ preventScroll: true }); }
  dgaSave(); dgaLoad();
}
async function dgaLoad() {
  if (DGA.busy || !dgaMine() || state.editing || !navigator.onLine || document.visibilityState !== 'visible' || !$('vWatch').offsetParent) return;
  const now = Date.now(), d0 = utcDay();
  // 표시용 일봉(하루 한 번)과 조언용 일봉(펼친 코인만 10분마다)
  const sig = proxyBase && !proxyDown ? [...new Set(['KRW-BTC', ...favs().filter(c => c.startsWith('KRW-'))])].filter(c => pkDay[c]?.d !== d0 && !(now - (DGA.m[c]?.sf || 0) < 45e3)) : [];
  const fi = state.fi, op = fi === SUB_FI ? SHR.items.filter(c => DGA.open.has(c)) : [], old = c => { const x = DGA.m[c]; return !x || !x.at || now - x.at > (x.cs && !x.bad ? 600e3 : 45e3); };
  const adv = [...new Set([...op.map(dgaBtc), ...op])].filter(old);
  if (!sig.length && !adv.length) return;
  DGA.busy = true;
  try {
    for (const code of adv) {
      if (state.fi !== SUB_FI) break;
      const x = DGA.m[code] || (DGA.m[code] = {});
      try { x.cs = (await EX[exOf(code)].candles(code, TF.find(t => t.id === '1d'))).slice(-200); x.bad = 0; } catch { x.bad = 1; }
      x.at = Date.now(); x.h = '';
      if (code === dgaBtc(code)) for (const k in DGA.m) DGA.m[k].h = '';
      dgaShow(code);
      await sleep(120);
    }
    for (const code of sig) {
      if (state.fi !== fi) break;
      try { await pkBars(code); } catch { (DGA.m[code] || (DGA.m[code] = {})).sf = Date.now(); continue; }
      if (DGA.m[code]) DGA.m[code].s = null;
      const el = !state.editing && state.fi === fi && $('wl').querySelector(`li[data-code="${CSS.escape(code)}"] .bdg`);
      if (el) el.innerHTML = badgeHtml(code);
    }
  } finally { DGA.busy = false; }
}
setInterval(dgaLoad, 1500);
$('shrNote').addEventListener('click', e => {
  if (!e.target.closest('[data-dgadv]')) return;
  if (dgaAll()) SHR.items.forEach(c => DGA.open.delete(c)); else SHR.items.forEach(c => DGA.open.add(c));
  dgaSave(); renderWatch(); dgaLoad();
});
// ---------- 용어 설명: 용어 옆 '?'를 누르면 쉬운 설명이 뜸 ----------
// [묶음, 이름, 설명 문단들, 뱃지 글자를 알아보는 규칙(있을 때만)]
var HELP = {
  // 차트 지표
  ma: ['지표', '이동평균선(MA)', ['최근 며칠(봉)의 종가를 평균 내어 이은 선이에요. 자잘한 흔들림을 빼고 큰 방향을 봐요.', '가격이 선 위면 평균보다 비싸게, 아래면 싸게 거래되는 거예요. 숫자가 작을수록 빨리, 클수록 느리게 움직여요.', '이미 지난 가격의 평균이라 방향 전환은 늦게 나타나요.']],
  ema: ['지표', '지수이동평균선(EMA)', ['이동평균선과 같지만 최근 가격을 더 중요하게 쳐요. 그래서 MA보다 빨리 반응해요.', '빠른 대신 잠깐의 흔들림에도 더 잘 움직여요.']],
  bb: ['지표', '볼린저밴드', ['가운데 평균선 위아래로 평소 움직이는 폭을 띠로 그린 거예요.', '띠가 좁아지면 조용한 상태, 넓어지면 크게 움직이는 상태예요. 위쪽 띠에 닿으면 평소보다 많이 오른 것, 아래쪽이면 많이 내린 것이에요.', '강한 추세에서는 띠를 타고 계속 가기도 해서, 닿았다고 바로 되돌아오는 건 아니에요.']],
  ichi: ['지표', '일목균형표', ['전환선·기준선과 앞쪽에 미리 그려지는 구름(선행스팬)으로 추세를 봐요.', '가격이 구름 위면 상승 쪽, 아래면 하락 쪽, 구름 안이면 방향이 애매한 상태로 봐요. 구름이 두꺼울수록 뚫기 어렵다고 여겨요.']],
  psar: ['지표', '파라볼릭 SAR', ['캔들 위나 아래에 찍히는 점이에요. 점이 아래면 상승 추세, 위면 하락 추세로 봐요.', '점이 반대쪽으로 넘어가면 방향이 바뀐 거예요. 옆으로 움직이는 장에서는 자주 바뀌어 잘 안 맞아요.']],
  st: ['지표', '슈퍼트렌드', ['추세 방향을 선 하나로 보여 줘요. 초록 선이 캔들 아래면 상승, 분홍 선이 캔들 위면 하락 추세예요. 화살표는 방향이 바뀐 봉이에요.', '평소 움직임(ATR)의 3배만큼 떨어져 선을 긋고, 종가가 선을 넘으면 방향이 바뀌어요.', '횡보장에서는 틀린 신호가 많고, 봉이 끝나기 전 화살표는 사라질 수 있어요.']],
  vwap: ['지표', 'VWAP(거래량 가중 평균가)', ['오늘 거래된 가격을 거래량까지 따져 평균 낸 값이에요. 오늘 산 사람들의 평균 가격에 가까워요.', '가격이 위에 있으면 오늘 산 사람들이 평균적으로 이익, 아래면 손해인 셈이에요. 매일 오전 9시에 새로 시작해요.']],
  csr: ['지표', 'My Cloud SR', ['빠른·느린 평균선 사이를 구름으로 칠하고, 가격이 구름까지 되돌아왔을 때 롱·숏 신호를 표시해요. 구름이 초록이면 상승, 빨강이면 하락 쪽이에요.', '위에 나오는 거래 수·승률·R은 지금 불러온 봉으로 지나간 신호를 계산한 값이에요. R은 손절 폭의 몇 배를 벌었는지예요. 앞으로도 그럴 거라는 뜻은 아니에요.']],
  vp: ['지표', '매물대(볼륨 프로파일)', ['지금 화면에 보이는 기간에 어느 가격에서 많이 거래됐는지를 오른쪽 가로 막대로 보여 줘요. 막대가 길수록 그 가격에서 거래가 많았던 거예요. 빨강은 오른 봉, 파랑은 내린 봉의 거래량이에요.', '노란 점선은 가장 많이 거래된 가격이에요. 진한 막대는 거래의 약 70%가 몰린 핵심 구간이에요.', '두꺼운 매물대가 지금 가격 위에 있으면 본전에 팔려는 물량이 나올 수 있어 저항, 아래에 있으면 받쳐 주는 지지로 보는 사람이 많아요. 꼭 막히거나 받쳐 주는 건 아니에요.', '차트를 옮기거나 확대하면 보이는 구간으로 다시 계산해요. 봉의 거래량을 저가~고가에 고르게 나눈 어림값이에요.']],
  lv: ['지표', '주요 지지·저항', ['최근 200일 일봉에서 가격이 두 번 이상 돌아선 자리예요. 지금 가격 위에 있으면 저항(분홍), 아래에 있으면 지지(초록)예요. ‘저항 +3.2% · 4번’은 3.2% 위에 네 번 돌아선 자리가 있다는 뜻이에요.', '지지를 일봉 종가로 깨고 내려가면 그 선은 ‘깨진 지지’라고 적힌 저항이 되고, 한 칸 아래 자리가 다음 지지로 나와요. 저항을 뚫고 올라가면 반대로 ‘뚫은 저항’이 지지가 돼요. 슈퍼트렌드가 위아래로 뒤집히는 것과 비슷해요. 오늘 봉이 끝나기 전에는 되돌아올 수 있어 ‘마감 전’이라고 적어요.', '살짝만 넘었으면 ‘확인 중’이에요. 하루 평균 움직임의 30% 넘게 넘거나 이틀 이어지면 확실한 것으로 바뀌고, 닷새 안에 되돌아오면 ‘속임수’라고 적어요. 2년 기록에서 저항을 살짝 넘은 경우는 82%, 이틀 유지한 경우는 60%가 10일 안에 다시 내려왔어요. 확실해진 뒤에 사도 수익이 평균보다 좋지는 않았으니, 성급하게 따라 사지 않는 데 쓰세요.', '다음 자리는 참고할 위치이지 꼭 간다는 목표가 아니에요. 2년 기록에서 지지가 깨진 뒤 다음 자리에 먼저 닿은 경우는 58%였지만, 같은 날 다른 코인에서 같은 거리를 재도 59%였어요.', '굵은 실선과 ‘피보 0.618’은 피보나치 자리와 겹친 곳이에요. 최근 60일의 고점과 저점 사이를 0.236·0.382·0.5·0.618·0.786 비율로 나눈 가격이에요. 겹치지 않은 자리는 옅은 점선이에요. 두 번 돌아선 자리가 모자라면 피보나치 자리나 60일 고점·저점으로 채워요.', '업비트 코인 2년 기록에서 겹친 자리는 지지 47%, 저항 48%가 버텼어요. 아무 가격이나 찍었을 때(43%, 45%)보다 조금 나았어요. 겹치지 않은 자리는 차이가 거의 없었어요.', '겹친 자리도 절반 넘게 뚫렸으니 닿았다고 바로 사라는 뜻은 아니에요. 손절이나 목표 가격을 정할 때 참고하세요.']],
  lvpush: ['지표', '겹친 지지·저항 도착 알림', ['변곡 자리와 피보나치가 겹친 가격(차트의 굵은 실선)에 가까워지면 휴대폰으로 알려 줘요. 앱을 꺼 둬도 와요.', '하루 평균 움직임의 20% 안까지 다가오면 울려요. 같은 자리는 24시간에 한 번만 울리고, 여러 코인이 한꺼번에 도착하면 하나로 묶어요. 켤 때 이미 가까이 있던 자리는 울리지 않아요.', '내가 만든 폴더와 SUBRO 폴더에 있는 업비트 코인을 50개까지 지켜봐요. 바이낸스 선물은 아직 안 돼요.', '차트를 한번 볼 때라는 뜻이지 사라는 신호가 아니에요. 2년 기록에서 겹친 자리도 절반 넘게 뚫렸어요.']],
  tl: ['지표', '추세선(상승·하락)', ['초록 상승 추세선은 최근 90봉의 저점들을 아래에서 받치는 선, 분홍 하락 추세선은 고점들을 위에서 누르는 선이에요. 점 두 개가 선을 그은 자리예요. 여러 번 닿고 지금 가격에 가까운 선을 하나씩 골라요.', '종가가 상승선 아래로 내려가면 ‘이탈’, 하락선 위로 올라가면 ‘돌파’라고 적고 선이 흐려져요. 15봉쯤 지나면 지워요. 뚜렷한 선이 없으면 안 그려요. 오늘 봉은 마감 전이라 바뀔 수 있어요.', '업비트 2년 일봉 기록에서 상승선에 닿고 버텼을 때도, 깼을 때도 7일 뒤 성적은 같은 날 전체 평균과 거의 같았어요. 하락선을 돌파한 날 산 경우는 평균보다 0.5%p 낮았어요. 흐름을 보는 데만 쓰고 사고파는 신호로 쓰지 마세요.']],
  dvg: ['지표', 'RSI 다이버전스', ['가격과 RSI가 서로 다른 방향으로 가는 자리예요. 두 저점(고점)을 선으로 이어 보여 줘요.', '연두색 상승 다이버전스: 가격은 더 내려갔는데 RSI 저점은 올라간 경우예요. 내리는 힘이 약해졌다고 봐요. 주황색 하락 다이버전스: 가격은 더 올랐는데 RSI 고점은 낮아진 경우예요. 오르는 힘이 약해졌다고 봐요.', '저점인지는 뒤에 5봉이 더 나와야 알 수 있어서 그만큼 늦게 표시돼요. 대신 한 번 나온 선은 보통 나중에 바뀌지 않아요. RSI 지표를 켜면 RSI 창에도 같은 선이 보여요.', '업비트 원화 코인의 최근 2년 일봉으로 재 보니, 상승 다이버전스 뒤에 산 것과 아무 때나 산 것의 성적이 거의 같았어요. 이것만 보고 사고팔지는 마세요.']],
  vol: ['지표', '거래량', ['그 봉 동안 사고판 코인의 양이에요. 막대가 길수록 많이 거래된 거예요.', '거래량이 많이 붙은 움직임은 참여한 사람이 많다는 뜻이라, 적을 때의 움직임보다 더 눈여겨봐요.']],
  rsi: ['지표', 'RSI', ['최근 오른 힘과 내린 힘을 0~100으로 나타내요. 보통 70 이상을 과매수, 30 이하를 과매도라고 해요.', '과매도는 많이 내렸다는 뜻이지 바닥이라는 뜻은 아니에요. 강하게 내릴 때는 낮은 채로 더 내려가기도 해요.']],
  srsi: ['지표', '스토캐스틱 RSI', ['RSI가 최근 범위에서 위쪽인지 아래쪽인지를 0~100으로 나타내요. RSI보다 훨씬 빨리 움직여요.', '80 위는 과매수, 20 아래는 과매도예요. 하늘색 %K가 주황색 %D를 위로 넘으면 힘이 위로 도는 것으로 봐요.', '빠른 만큼 틀린 신호도 많아서 ①빠름 ②중간 ③느림을 같이 보기도 해요.']],
  stoch: ['지표', '스토캐스틱 슬로우', ['지금 가격이 최근 최고가와 최저가 사이 어디쯤인지를 0~100으로 나타내요.', '80 위면 최근 범위의 꼭대기, 20 아래면 바닥 근처예요.']],
  macd: ['지표', 'MACD', ['빠른 평균선과 느린 평균선의 차이예요. 추세의 방향과 힘을 봐요.', 'MACD 선이 시그널 선을 위로 넘으면 힘이 위로, 아래로 넘으면 힘이 아래로 도는 것으로 봐요. 막대는 두 선의 차이예요.']],
  sqz: ['지표', '스퀴즈 모멘텀', ['코인은 조용히 눌려 있다가 크게 움직일 때가 많아요. 그 조용한 구간과 힘의 방향을 보여 줘요.', '가운데 띠가 주황이면 눌림, 회색이면 평소예요. 빨간 막대는 위로, 파란 막대는 아래로 가는 힘이고, 진하면 힘이 세지는 중이에요.', '눌림이 풀려도 크게 안 움직이거나 반대로 갈 수 있어요.']],
  dmi: ['지표', 'DMI · ADX', ['+DI는 오르는 힘, -DI는 내리는 힘이에요. 위에 있는 쪽이 더 세요.', 'ADX는 방향과 상관없이 추세가 얼마나 뚜렷한지예요. 보통 25를 넘으면 추세가 있다고 봐요.']],
  cci: ['지표', 'CCI', ['가격이 평균에서 얼마나 벗어났는지예요. +100 위면 평소보다 많이 오른 상태, -100 아래면 많이 내린 상태로 봐요.']],
  willr: ['지표', '윌리엄스 %R', ['최근 범위에서 지금 가격의 위치예요. -20 위면 꼭대기 근처, -80 아래면 바닥 근처예요. 스토캐스틱과 비슷해요.']],
  mfi: ['지표', 'MFI', ['RSI에 거래량까지 더한 지표예요. 돈이 들어오는지 나가는지를 봐요. 80 위는 과매수, 20 아래는 과매도로 봐요.']],
  atr: ['지표', 'ATR(평균 변동폭)', ['봉 하나가 평균 얼마나 움직이는지를 가격으로 나타내요. 방향은 알려 주지 않아요.', '값이 크면 많이 출렁이는 코인이라 손절 폭을 정할 때 참고해요.']],
  obv: ['지표', 'OBV', ['오른 봉의 거래량은 더하고 내린 봉의 거래량은 빼서 쌓은 값이에요.', '가격은 그대로인데 OBV가 오르면 사는 쪽 거래가 많았다는 뜻으로 봐요. 숫자 크기보다 방향을 봐요.']],
  // 시세 화면
  book: ['시세', '매수 · 매도 · 봉 마감', ['매수는 사려는 사람이 부른 가장 높은 가격, 매도는 팔려는 사람이 부른 가장 낮은 가격이에요. 바로 사면 매도 가격, 바로 팔면 매수 가격에 거래돼요.', '가운데 막대는 위아래 5칸에 걸린 대기 물량의 비율이에요. 빨강이 길면 사려는 대기 물량이 더 많아요. 대기 주문은 언제든 취소될 수 있어요.', '봉 마감은 지금 봉이 끝날 때까지 남은 시간이에요.']],
  turnover: ['시세', '거래대금(24시간)', ['지난 24시간 동안 거래된 금액이에요. 클수록 사고팔기 쉽고, 작으면 조금만 거래해도 가격이 크게 움직여요.']],
  spark: ['시세', '흐름', ['최근 가격을 작은 선으로 그린 거예요. 지금 고른 차트 간격을 기준으로 해요.']],
  kimp: ['시세', '김프(김치 프리미엄)', ['업비트 가격이 해외(바이낸스)보다 얼마나 비싼지예요. +2%면 국내가 2% 더 비싸요. 마이너스면 국내가 더 싸고 역프라고 해요.']],
  fund: ['시세', '펀딩비', ['선물에서 롱과 숏이 정해진 시간마다 주고받는 돈이에요. 플러스면 롱이 숏에게, 마이너스면 숏이 롱에게 내요.', '플러스로 크면 롱에 많이 몰렸다는 뜻이에요.']],
  fut: ['시세', '선물 · 무기한 선물', ['코인을 직접 갖지 않고 가격이 오를지 내릴지에 거는 거래예요. 무기한은 만기가 없다는 뜻이에요.', '빌린 힘(레버리지)을 쓸 수 있어 이익도 손해도 커져요.'], /^선물$/],
  ma20: ['시세', 'MA20 · MA50 · MA200', ['비트코인 일봉의 20일·50일·200일 평균 가격이에요. 단기·중기·장기 흐름으로 봐요.', '‘위 8일째’는 8일 연속 그 평균보다 높게 마감했다는 뜻이에요. 오전 9시에 마감된 봉으로 세요.']],
  fng: ['시세', '공포·탐욕 지수', ['시장 분위기를 0~100으로 나타내요. 0에 가까우면 모두 겁먹은 상태, 100에 가까우면 모두 들뜬 상태예요. 하루에 한 번 바뀌어요.']],
  dom: ['시세', 'BTC 도미넌스', ['전체 코인 시가총액 가운데 비트코인이 차지하는 비율이에요.', '오르면 돈이 비트코인으로 몰리는 것, 내리면 다른 코인(알트)으로 퍼지는 것으로 봐요.']],
  high1: ['시세', '1년 고점 대비', ['지난 1년 가장 높았던 가격에서 지금 얼마나 내려와 있는지예요.']],
  cap: ['시세', '시총(시가총액)', ['가격 × 시장에 풀린 코인 수예요. 코인의 덩치예요. 작을수록 적은 돈에도 가격이 크게 움직여요.'], /^시총/],
  supply: ['시세', '유통량', ['만들어진 코인 가운데 실제로 시장에 풀려 거래되는 양이에요.', '‘유통 28%뿐’은 72%가 아직 묶여 있다는 뜻이고, 나중에 풀리면 파는 물량이 될 수 있어요. ‘유통 +3%’는 최근 7일쯤 사이 풀린 물량이 그만큼 늘었다는 뜻이에요.'], /^유통/],
  unlock: ['시세', '락업 · 락업 해제', ['팀이나 투자자의 코인을 정해진 날까지 못 팔게 묶어 두는 게 락업이에요. 그날이 되면 풀려서 팔 수 있어요.', '‘락업 D-19 · 36%’는 19일 뒤에 지금 유통량의 36%쯤 되는 물량이 풀릴 예정이라는 뜻이에요. 30일 안에 풀리는 것만 뱃지로 보이고, 5%가 안 되면 숫자는 빼요. 확인해 둔 코인만 나오니 뱃지가 없다고 락업이 없는 건 아니에요.'], /^락업/],
  // 목록 뱃지
  warn: ['뱃지', '유의', ['업비트가 거래 유의 종목으로 지정한 코인이에요. 문제가 해결되지 않으면 거래 지원이 끝날(상장폐지) 수 있어요.'], /^유의$/],
  caution: ['뱃지', '주의', ['업비트가 띄운 시장 경보예요. 급등락(가격이 크게 움직임), 거래량(거래 급증), 입금(업비트로 들어온 코인 급증), 가격차(해외와 가격 차이), 소수계정(적은 계정에 거래 집중)이 있어요.'], /^주의 /],
  brsi: ['뱃지', 'RSI 숫자 뱃지', ['지금 고른 차트 간격의 RSI가 30 이하이거나 70 이상일 때만 떠요. 30 이하는 많이 내린 상태, 70 이상은 많이 오른 상태예요.'], /^RSI/],
  bsr: ['뱃지', 'SR▲ · SR▼', ['방금 닫힌 봉에서 My Cloud SR 지표의 신호가 나온 거예요. ▲는 롱(오르는 쪽), ▼는 숏(내리는 쪽) 신호예요.'], / SR[▲▼]/],
  bvol: ['뱃지', '거래량×3', ['방금 닫힌 봉의 거래량이 앞 20봉 평균의 몇 배인지예요. ▲는 오른 봉, ▼는 내린 봉이에요.'], /거래량×/],
  bnew: ['뱃지', 'NEW', ['자동 폴더에 새로 들어온 코인이에요. 언제 들어왔는지 같이 보여요.'], /^NEW/],
  bback: ['뱃지', '재진입', ['최근 7일 안에 이 폴더에서 나갔다가 다시 들어온 코인이에요. ‘변화’ 버튼을 누르면 지난번에 왜 나갔는지도 보여요.', '다시 들어왔다고 더 오른다는 뜻은 아니에요. 조건 근처에서 오르내리는 코인일 수도 있어요.'], /^재진입/],
  btrk: ['뱃지', '추적', ['‘추적 시작’을 누른 때의 가격에서 지금까지 얼마나 움직였는지예요. 실제로 산 것과는 상관없어요.'], /^추적/],
  bmine: ['뱃지', '내 +○% · 평단', ['평단은 내가 산 평균 가격이에요. ‘평단’에 적어 둔 가격으로 계산한 내 수익률이 뱃지로 떠요. 수수료는 넣지 않았어요.'], /^내 /],
  bdump: ['과매도·추세 폴더', '거래 ○배 급락', ['최근 5일 안에 거래대금이 평소(앞 20일 평균)의 2배를 넘으면서 하루에 5% 넘게 내린 날이 있었다는 뜻이에요.', '많이 던져진 흔적일 뿐이고, 지난 기록에서 이런 코인이 더 잘 오르지는 않았어요.'], /급락/],
  bdvf: ['과매도·추세 폴더', '상승 다이버전스 폴더', ['일봉에서 가격 저점은 더 내려갔는데 RSI 저점은 올라간 코인이에요. 확정된 지 14일이 지나거나 두 번째 저점 아래로 내려가면 빠져요.', '‘두 번째 저점보다 +○%’가 크면 이미 많이 오른 거예요. ‘오늘 거래 ○배’는 최근 20일 평균과 비교한 24시간 거래대금이에요. ‘거래 늘어난 것만’을 누르면 2배 이상인 코인만 많이 늘어난 순서로 보여요. ‘거래 적음’은 하루 10억 원이 안 되는 코인이라 사고팔기 어렵고 크게 출렁일 수 있어요.'], /^(다이버전스 |두 번째 저점|오늘 거래|거래 적음|RSI \d+\.\d → |\d+\/\d+·\d+\/\d+ 저점)/],
  btch: ['과매도·추세 폴더', '슈퍼트렌드 터치', ['상승 다이버전스의 두 번째 저점이 나온 뒤, 일봉 슈퍼트렌드 하락선(분홍 선)에 고가가 2% 안까지 다가간 횟수예요. 3일 안에 또 닿으면 한 번으로 세요. 설정은 기본값(10, 3)이에요.', '‘선까지 ○%’는 지금 가격에서 더 올라야 넘는 폭이에요. ‘터치 뒤 돌파’는 최근 5일 안에 그 선을 넘은 코인이에요.', '지난 2년 기록에서 선에 닿은 날부터 14일 안에 넘은 경우는 첫 번째 터치 48%, 두 번째부터 54%였어요. 하지만 넘었다고 더 오르지는 않았어요. 한 번 닿은 뒤 넘은 날 샀다면 14일 뒤 오른 경우는 36%였어요.'], /^슈퍼트렌드 \d+번 터치/],
  news: ['시세', '소식', ['업비트 공지와 코인 언론사(블록미디어·코인리더스·디지털투데이·코인텔레그래프·코인데스크·디크립트)의 새 글 제목에서 이 코인 이름을 찾아 보여 줘요. 누르면 원문이 열려요.', '뉴스가 있다고 그 때문에 움직였다는 뜻은 아니에요. 이미 오른 뒤에 나오는 기사도 많아요. 영어 기사는 코인 기호로만 찾아서 빠지거나 다른 내용이 섞일 수 있어요.']],
  bfut: ['뱃지', '펀딩 경고', ['바이낸스 선물 펀딩비의 최근 3일 평균이 하루 -0.2%보다 낮을 때 떠요. 숏(하락 쪽)에 아주 많이 몰렸다는 뜻이에요.', '2025년 3월~2026년 11월 기록에서 이런 코인은 14일 뒤 평균 7~9% 내렸고, 같은 날 다른 코인보다 3~5%p 나빴어요. ‘숏이 몰렸으니 오르겠지’ 하고 사는 건 불리했어요.', '짧게 크게 튀는 경우도 있어서 숏 신호로도 쓰지 마세요. 1시간에 한 번 확인해요.'], /^펀딩 경고/],
  fut: ['시세', '선물 상황', ['바이낸스 선물에서 최근 3일 동안의 펀딩비 평균과 미결제약정(아직 정리하지 않은 선물 계약의 양) 변화예요.', '미결제약정이 3일에 20% 넘게 늘어난 코인은 2주 뒤 성적이 평균보다 2~3%p 나빴어요. 다만 그 대부분은 펀딩비가 크게 마이너스인 코인이었어요.']],
  bstill: ['과매도·추세 폴더', '아직 과매도', ['상승 다이버전스가 나왔는데도 지금 일봉 RSI가 35 이하인 코인이에요. 반등하지 못하고 다시 밀리는 중일 수 있어 조심하라는 표시예요.', '지난 2년 기록에서 이런 코인이 14일 뒤 오른 경우는 27%로, 전체 코인(34%)보다 낫지 않았어요. 다만 기록이 190번뿐이라 참고만 하세요.'], /^아직 과매도/],
  brsid: ['과매도·추세 폴더', '일봉 RSI', ['하루짜리 봉으로 계산한 RSI예요. 어제 마감 값과 비교해 오르는 중인지 내려가는 중인지도 보여요. 과매도 관찰 폴더는 35 이하를 모아요.'], /^일봉 RSI/],
  bbot: ['과매도·추세 폴더', '바닥권 ○일째', ['일봉 RSI가 35 이하로 내려온 지 며칠째인지예요. 가격이 바닥이라는 뜻은 아니에요.'], /^바닥권/],
  b60: ['과매도·추세 폴더', '60일 최저 · 60일 저점보다', ['지난 60일 가장 낮은 종가와 지금 가격을 비교한 거예요. ‘60일 최저’면 그보다 더 내려온 상태예요.'], /^60일/],
  bstar: ['과매도·추세 폴더', '★ 거래 붙고 버팀', ['최근 3일 거래대금이 평소의 1.5배를 넘는데 가격은 크게 밀리지 않은 코인이에요. 관찰용 표시이고 오른다는 뜻은 아니에요.'], /^★/],
  bvol3: ['과매도·추세 폴더', '거래대금 ○배', ['거래대금이 앞 20일 평균의 몇 배인지예요. ‘3일’은 최근 3일 평균, ‘돌파일’은 추세선을 넘은 날의 값이에요.'], /거래대금 [\d.]+배/],
  bhold: ['과매도·추세 폴더', '가격 유지 · 비트보다 · 비트 하락 버팀', ['‘5일 가격 유지’는 5일 동안 3% 안에서 움직인 것, ‘7일 비트보다’는 7일 수익률이 비트코인보다 높은 것이에요.', '‘비트 하락 5일 버팀’은 최근 14일 중 비트코인이 내린 5일 동안, 합쳐서 비트코인보다 덜 내렸다는 뜻이에요.'], /가격 유지|비트보다|버팀$/],
  bpb: ['과매도·추세 폴더', '돌파 뒤 눌림 · 추격 주의', ['‘돌파 뒤 MA20 눌림’은 하락 추세선을 넘은 지 2~15일 된 코인이 일봉 MA20 근처까지 내려왔지만 아직 MA20과 추세선 위에 있다는 뜻이에요. 그 사이 한 번이라도 MA20 아래에서 마감했으면 표시하지 않아요.', '2년 기록에서 7일 뒤 성적을 같은 날 전체 코인 평균과 비교했어요. 돌파한 날 산 경우 -1.3%p, 거래가 2배 터진 돌파 -3.0%p, 돌파 뒤 10% 더 오른 걸 산 경우 -1.7%p, MA20까지 눌렸을 때 +0.3%p였어요.', '눌림이 가장 나았지만 평균보다 확실히 좋은 건 아니에요. 산다면 MA20 아래에서 마감할 때를 손절 기준으로 삼는 식으로 쓰세요.', '상승 다이버전스의 ‘두 번째 저점 근처로 다시 눌림’은 그 저점 3% 안까지 내려왔다는 뜻이에요. 기록은 평균보다 +0.4%p로 비슷했고, 저점 아래에서 마감하면 폴더에서 빠져요.'], /MA20 눌림|추격 주의|다시 눌림/],
  dga: ['과매도·추세 폴더', '상다·추세 표시와 SUBRO 조언', ['‘상다’ ‘추세돌파’ ‘과매도’ 줄은 그 자동 폴더에서 보이던 표시예요. SUBRO나 내 폴더로 옮겨도 조건에 맞는 동안 그대로 따라와요. 조건이 끝나면 사라지고, 이 기기에 기록이 있으면 왜 끝났는지 적어요.', 'SUBRO 폴더에서 ‘조언 펼치기’를 누르면 코인마다 지금 자리, 볼 자리, 손절 기준, 좋은 점과 걸리는 점을 일봉으로 자동 계산해 붙여요. 가격이 바뀌면 따라 바뀌고, 누가 봐도 같은 기준이에요.', '‘눌리면’은 가까운 지지나 MA20 근처까지 내려왔을 때, ‘넘으면’은 최근 막혔던 고점들을 넘어 일봉이 마감했을 때 다시 볼 만하다는 뜻이에요. 손절은 그 지지나 MA20 아래에서 일봉이 마감할 때로 잡아요.', '오를 거라는 예측이 아니에요. 2년 기록에서 이런 자리의 성적은 평균과 비슷했어요. 피할 것을 거르고 크게 잃지 않는 데 쓰세요.'], /저항 가까움|받치는 자리|많이 오른 자리|중간 자리/],
  rr: ['지표', '손익비', ['저항까지 벌 폭을 지지까지 잃을 폭으로 나눈 값이에요. 2.0이면 잃을 때의 두 배를 벌 수 있는 자리라는 뜻이에요.', '저항·지지는 최근 90일 일봉에서 앞뒤 3일보다 높은 고점과 낮은 저점 가운데 지금 가격에 가까운 것이에요. 너무 가까운 자리는 평범한 흔들림에도 닿아서 빼요.', '높을수록 좋은 건 아니에요. 2년 기록에서 저항에 먼저 닿은 경우가 손익비 0.7 미만은 61%, 2 이상은 20%였고, 수수료를 빼면 어느 쪽도 평균은 손해였어요. 그래서 손익비로 코인 순위를 매기지 않아요.']],
  btrd: ['과매도·추세 폴더', '하락 추세선 돌파', ['고점들을 이은 내리막 선을 종가가 위로 넘었다는 뜻이에요. ‘10/6·11/20 고점 연결’은 어느 날 고점을 이은 선인지예요.', '넘었다가 다시 내려오는 경우도 많아요.'], /추세선|고점 연결/],
  bma20: ['과매도·추세 폴더', 'MA20 뱃지', ['일봉 20일 평균 가격과 비교한 거예요. ‘MA20 위 +5%’는 평균보다 5% 높다는 뜻, ‘MA20 돌파’는 최근 평균 위로 올라섰다는 뜻이에요.'], /^MA20/],
  bhigh: ['과매도·추세 폴더', '20일 신고가 · 상승 추세 · 과열 주의', ['‘20일 신고가’는 최근 20일 종가보다 높은 것, ‘상승 추세’는 가격이 20일선 위이고 20일선도 60일선 위에서 오르는 중인 것이에요.', '‘과열 주의’는 일봉 RSI가 75 이상이거나 하루에 15% 넘게 오른 것이에요.'], /신고가|상승 추세|과열/],
  // 가상매매
  side: ['가상매매', '롱 · 숏', ['롱은 오르면 이익, 숏은 내리면 이익인 거래예요. 숏은 가격이 오르면 손해예요.'], /^(롱|숏)×/],
  otype: ['가상매매', '시장가 · 지정가', ['시장가는 지금 가격에 바로 사고파는 것, 지정가는 내가 정한 가격이 오면 사고파는 거예요. 지정가는 그 가격이 안 오면 거래되지 않아요.'], /지정가 대기/],
  margin: ['가상매매', '증거금', ['이 거래에 거는 내 돈이에요. 증거금 100만 원에 레버리지 5배면 500만 원어치를 거래하는 셈이에요.']],
  lev: ['가상매매', '레버리지 · 청산가', ['가진 돈의 몇 배로 거래할지예요. 5배면 가격이 1% 움직일 때 내 돈은 5% 움직여요.', '반대로 많이 가면 증거금이 모두 사라지는데, 그 가격이 청산가예요. 5배면 약 20%, 20배면 약 5%만 반대로 가도 청산돼요.']],
  sltp: ['가상매매', '손절가 · 익절가', ['손절가는 손해가 더 커지기 전에 끝낼 가격, 익절가는 이익을 챙기고 끝낼 가격이에요. 적어 두면 앱이 켜져 있는 동안 그 가격에서 자동으로 끝내요.']],
};
const HELP_OF = id => (id === 'srsi2' || id === 'srsi3' ? 'srsi' : id);
function qm(id) {
  id = HELP_OF(id);
  const h = HELP[id];
  // 진짜 button으로 하면 label 안에서 체크박스·입력칸 대신 이 버튼이 눌린 것으로 처리돼 켜고 끄기가 안 됨
  return `<span role="button" tabindex="0" class="qm" data-help="${id}" aria-label="${h ? h[1] + ' 설명' : '용어 설명'}">?</span>`;
}
for (const s of document.querySelectorAll('[data-qm]')) s.outerHTML = qm(s.dataset.qm);
const helpItem = (id, open) => `<details class="hp" ${open ? 'open' : ''}><summary>${esc(HELP[id][1])}</summary>${HELP[id][2].map(t => `<p>${esc(t)}</p>`).join('')}</details>`;
// 지금 목록에 떠 있는 뱃지·지금 켜 둔 지표를 먼저 보여 줌
function helpNow(id) {
  if (id === '@chart') return ['지금 켜 둔 지표', [...new Set(IND.filter(d => d.on && HELP[HELP_OF(d.id)]).map(d => HELP_OF(d.id)))]];
  const tx = [...$('wl').querySelectorAll('.bd,.ex')].map(e => e.textContent.trim());
  const ids = Object.keys(HELP).filter(k => HELP[k][3] && tx.some(t => HELP[k][3].test(t)));
  if ($('wl').querySelector('.spark')) ids.push('spark');
  if (rowOpt('turnover')) ids.push('turnover');
  if (rowOpt('kimp')) ids.push('kimp', 'fund');
  return ['지금 목록에 보이는 것', ids];
}
function helpRender(first, title) {
  const groups = {};
  for (const k of Object.keys(HELP)) (groups[HELP[k][0]] = groups[HELP[k][0]] || []).push(k);
  const tags = Object.values(TAG_INFO).map(([n, d]) => `<details class="hp"><summary>${esc(n)}</summary><p>${esc(d)}</p></details>`).join('');
  $('helpBody').innerHTML = (first.length ? `${title ? `<h3>${title}</h3>` : ''}<div class="hpg">${first.map(k => helpItem(k, first.length === 1)).join('')}</div>` : '')
    + `<div id="helpAll" ${first.length ? 'hidden' : ''}><input id="helpQ" type="search" placeholder="용어 찾기 (예: 김프)" aria-label="용어 찾기" autocomplete="off">`
    + Object.entries(groups).map(([g, ks]) => `<section><h3>${g}</h3><div class="hpg">${ks.map(k => helpItem(k)).join('')}</div></section>`).join('')
    + `<section><h3>코인 종류</h3><div class="hpg">${tags}</div></section><p id="helpNone" class="hint3" hidden>찾는 용어가 없어요.</p></div>`
    + (first.length ? '<button type="button" id="helpMore" class="ghost">모든 용어 보기</button>' : '');
}
function openHelp(id) {
  if (id[0] === '@') { const [t, ids] = helpNow(id); helpRender(ids, t); } else helpRender(HELP[id] ? [id] : [], '');
  if (!$('helpDlg').open) $('helpDlg').showModal();
  $('helpDlg').scrollTop = 0;
}
$('helpDlg').addEventListener('click', e => {
  if (e.target === $('helpDlg') || e.target.closest('[data-helpclose]')) { $('helpDlg').close(); return; }
  if (e.target.id === 'helpMore') { $('helpAll').hidden = false; e.target.remove(); $('helpAll').scrollIntoView({ block: 'start' }); }
});
$('helpDlg').addEventListener('input', e => {
  if (e.target.id !== 'helpQ') return;
  const q = e.target.value.trim().toLowerCase().replace(/\s/g, '');
  let n = 0;
  for (const s of $('helpAll').querySelectorAll('section')) {
    let k = 0;
    for (const d of s.querySelectorAll('.hp')) { const ok = !q || d.textContent.toLowerCase().replace(/\s/g, '').includes(q); d.hidden = !ok; if (ok) k++; }
    s.hidden = !k; n += k;
  }
  $('helpNone').hidden = n > 0;
});
// 시세가 올 때마다 다시 그려지는 자리에도 있어서, 클릭 대신 누른 곳과 뗀 곳으로 판정(그 사이 버튼이 새것으로 바뀌어도 열림)
{
  let down = null, eat = false;
  document.addEventListener('pointerdown', e => {
    eat = false;
    const b = e.target.closest?.('[data-help]');
    down = b && !e.button ? { id: b.dataset.help, x: e.clientX, y: e.clientY } : null;
    if (b) e.stopPropagation();
  }, true);
  document.addEventListener('touchstart', e => { if (e.target.closest?.('[data-help]')) e.stopPropagation(); }, { capture: true, passive: true });
  document.addEventListener('pointercancel', () => { down = null; }, true);
  document.addEventListener('pointerup', e => {
    if (!down) return;
    const d = down; down = null;
    if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > 12) return;
    eat = true; setTimeout(() => { eat = false; }, 400);
    openHelp(d.id);
  }, true);
  document.addEventListener('click', e => {
    const b = e.target.closest?.('[data-help]');
    if (!b && !eat) return;
    e.preventDefault(); e.stopPropagation();
    if (b && !eat && !e.detail) openHelp(b.dataset.help); // 화면 읽기 도구·키보드로 누름
    eat = false;
  }, true);
  document.addEventListener('keydown', e => {
    const b = e.target.closest?.('span[data-help]');
    if (b && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); e.stopPropagation(); openHelp(b.dataset.help); }
  }, true);
}
// ---------- 시작 ----------
renderTF();
buildIndicators();
renderHeader();
renderWatch();
renderStatus();
route();
loadMarkets('upbit');
if (allFavs().concat(state.market).some(c => exOf(c) === 'binance')) loadMarkets('binance');
loadTickers([...favs(), state.market]);
connect();
setTimeout(prefetchFavs, 1500);
loadPremium();
macroOpen(store.get('macroOpen', '0') === '1'); loadMacro(); loadMacroX();
drawLoad(); paperLines(); paperBar();
$('ver').textContent = '버전 107';
// 알림 설정
$('zoneAlert').checked = store.get('zoneAlert', '0') === '1';
$('zoneAlert').addEventListener('change', e => { store.set('zoneAlert', e.target.checked ? '1' : '0'); if (e.target.checked) askNotify(); });
// 알림을 눌러 들어오면 그 종목 차트 열기
const openFromNotice = code => { if (code && CODE_RE.test(code)) { select(code); location.hash = '#chart'; } };
navigator.serviceWorker?.addEventListener('message', e => openFromNotice(e.data && e.data.open));
{ const q = new URLSearchParams(location.search).get('open'); if (q) { history.replaceState(null, '', location.pathname + '#chart'); openFromNotice(q); } }
// 테스트용: 화면 상태 읽기
window.SUBRO_DEBUG = { tl: tlMain, vp: vpMain, dvg: dvgMain, dvgR: () => dvgR, state, chart, M };
}
