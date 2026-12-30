// 관찰 기록: 정해 둔 조건이 앞으로도 통하는지 매일 자동으로 확인. 기록은 나중에 고치거나 지우지 않음
// 살 조건(일봉 마감 기준): RSI(14) 40~55 + 3일 연속 하락 + 거래대금 하위 40%(5억 이상인 코인끼리)
// 파는 방법: +10% 닿으면 익절, 아니면 3일째 종가. 왕복 비용 0.2%. 같은 코인은 7일 안에 다시 사지 않음
import { DurableObject } from 'cloudflare:workers';

const DAY = 864e5, API = 'https://api.upbit.com/v1';
export const START = Date.parse('2026-12-30T00:00:00Z') / DAY; // 이날 봉이 마감될 때부터가 기록
const iso = d => new Date(d * DAY).toISOString().slice(0, 10);

// 봉 [날짜번호, 고, 저, 종, 거래대금](오래된 순) → 마지막 keep일의 상태
export function coinDays(b, keep = 20) {
  const n = b.length, out = [];
  let g = 0, l = 0, dn = 0, sum = 0;
  for (let i = 0; i < n; i++) {
    sum += b[i][4]; if (i >= 20) sum -= b[i - 20][4];
    let rsi = null;
    if (i) {
      const x = b[i][3] - b[i - 1][3], u = Math.max(x, 0), w = Math.max(-x, 0);
      dn = x < 0 ? dn + 1 : 0;
      if (i <= 14) { g += u / 14; l += w / 14; } else { g = (g * 13 + u) / 14; l = (l * 13 + w) / 14; }
      if (i >= 14 && g + l > 0) rsi = 100 * g / (g + l);
    }
    if (i >= n - keep) {
      const tv = i >= 19 ? Math.min(b[i][4], sum / 20) : b[i][4];
      out.push([b[i][0], i >= 130 && tv >= 5e8 ? 1 : 0, rsi == null ? null : +rsi.toFixed(4), dn, Math.round(tv), b[i][1], b[i][3]]);
    }
  }
  return out;
}
// d일 종가에 샀을 때 결과. 아직 3일이 안 지났으면 끝난 만큼만 봄
export function outcome(days, d, last) {
  const m = new Map(days.map(x => [x[0], x])), p = m.get(d)?.[6];
  if (!p) return null;
  let c = p;
  for (let k = 1; k <= 3; k++) {
    if (d + k > last) return null;
    const x = m.get(d + k);
    if (x) { if (x[5] >= p * 1.1) return { r: 0.1 - 0.002, k, tp: 1 }; c = x[6]; }
  }
  return { r: c / p - 1 - 0.002, k: 3, tp: 0 };
}
// d일 마감에 조건이 맞는 코인
export function signals(coins, d) {
  const a = [];
  for (const [m, days] of coins) { const x = days.find(y => y[0] === d); if (x && x[1]) a.push([m, x]); }
  if (a.length <= 20) return { n: a.length, sig: [] };
  a.sort((p, q) => p[1][4] - q[1][4]);
  return { n: a.length, sig: a.filter(([, x], i) => i / (a.length - 1) <= 0.4 && x[2] >= 40 && x[2] < 55 && x[3] >= 3).map(([m, x]) => ({ m, p: x[6] })) };
}
// 같은 날 조건 없이 아무 코인이나 샀을 때의 평균
export function baseline(coins, d, last) {
  let s = 0, n = 0;
  for (const [, days] of coins) { if (!days.find(y => y[0] === d)?.[1]) continue; const o = outcome(days, d, last); if (o) { s += o.r; n++; } }
  return n ? s / n : null;
}

export class Forward extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT);
      CREATE TABLE IF NOT EXISTS part (m TEXT PRIMARY KEY, v TEXT);
      CREATE TABLE IF NOT EXISTS tr (d INTEGER, m TEXT, p REAL, r REAL, k INTEGER, tp INTEGER, base REAL, PRIMARY KEY (d, m));`);
  }
  get(k, d = null) { const r = this.sql.exec('SELECT v FROM meta WHERE k = ?', k).toArray()[0]; return r ? JSON.parse(r.v) : d; }
  put(k, v) { this.sql.exec('INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v', k, JSON.stringify(v)); }
  async fetch() {
    if (await this.ctx.storage.getAlarm() == null) await this.ctx.storage.setAlarm(Date.now() + 500);
    const tr = this.sql.exec('SELECT d, m, p, r, k, tp, base FROM tr ORDER BY d DESC, m LIMIT 1500').toArray(), done = this.get('done');
    return Response.json({ start: iso(START), done: done == null ? null : iso(done), last: this.get('last'), busy: !!this.get('run'), tr: tr.map(x => ({ ...x, d: iso(x.d) })) });
  }
  async alarm() {
    let wait = 20 * 60000;
    try { wait = await this.step(); } catch (e) { this.put('err', String(e?.message || e).slice(0, 200)); }
    await this.ctx.storage.setAlarm(Date.now() + wait);
  }
  async step() {
    const now = Date.now(), D = Math.floor(now / DAY) - 1, done = this.get('done', START - 2);
    const next = () => Math.max(60000, (Math.floor(Date.now() / DAY) + 1) * DAY + 5 * 60000 - Date.now()); // 다음 마감 5분 뒤
    if (done >= D) return next();
    if (now % DAY < 3 * 60000) return 3 * 60000; // 막 닫힌 봉이 확정될 시간
    let run = this.get('run');
    if (!run || run.D !== D) {
      const r = await fetch(`${API}/market/all`, { signal: AbortSignal.timeout(10000) });
      if (!r.ok) return 60000;
      run = { D, left: (await r.json()).map(x => x.market).filter(m => m.startsWith('KRW-')), all: 0, idle: 0 };
      run.all = run.left.length;
      if (run.all < 50) return 60000;
      this.sql.exec('DELETE FROM part'); this.put('run', run);
    }
    // 한 번에 40개씩(요청 한도), 0.13초 간격
    let got = 0; const again = [];
    for (const m of run.left.splice(0, 40)) {
      if (again.length >= 3) { again.push(m); continue; }
      try {
        const r = await fetch(`${API}/candles/days?market=${encodeURIComponent(m)}&count=200`, { signal: AbortSignal.timeout(8000) });
        if (!r.ok) { await r.body?.cancel(); throw new Error('HTTP ' + r.status); }
        const b = (await r.json()).map(x => [Date.parse(x.candle_date_time_utc + 'Z') / DAY, x.high_price, x.low_price, x.trade_price, x.candle_acc_trade_price]).filter(x => x[0] <= D && x[3] > 0).sort((p, q) => p[0] - q[0]);
        this.sql.exec('INSERT OR REPLACE INTO part (m, v) VALUES (?, ?)', m, JSON.stringify(coinDays(b))); got++;
      } catch { again.push(m); }
      await new Promise(s => setTimeout(s, 130));
    }
    run.left.push(...again); run.idle = got ? 0 : run.idle + 1;
    this.put('run', run);
    if (run.left.length && run.idle < 8) return again.length ? 15000 : 2000;
    if (run.left.length > run.all * 0.03) { this.sql.exec("DELETE FROM meta WHERE k = 'run'"); return 20 * 60000; } // 너무 많이 빠졌으면 처음부터 다시
    this.settle(done, D, run);
    this.sql.exec("DELETE FROM part"); this.sql.exec("DELETE FROM meta WHERE k = 'run'");
    return next();
  }
  settle(done, D, run) {
    const coins = new Map(this.sql.exec('SELECT m, v FROM part').toArray().map(x => [x.m, JSON.parse(x.v)]));
    // 1) 산 지 3일이 지난 기록 마감
    const close = () => {
      const base = new Map();
      for (const o of this.sql.exec('SELECT d, m FROM tr WHERE r IS NULL').toArray()) {
        const days = coins.get(o.m), x = days && outcome(days, o.d, D);
        if (!x) continue;
        if (o.d + 3 <= D && !base.has(o.d)) base.set(o.d, baseline(coins, o.d, D));
        if (o.d + 3 <= D) this.sql.exec('UPDATE tr SET r = ?, k = ?, tp = ?, base = ? WHERE d = ? AND m = ? AND r IS NULL', x.r, x.k, x.tp, base.get(o.d), o.d, o.m);
      }
    };
    // 2) 빠진 날까지 순서대로 새 신호 기록
    let s;
    for (let d = Math.max(done + 1, D - 15); d <= D; d++) {
      s = signals(coins, d);
      if (d < START) continue;
      for (const { m, p } of s.sig) if (!this.sql.exec('SELECT 1 FROM tr WHERE m = ? AND d > ? LIMIT 1', m, d - 7).toArray().length) this.sql.exec('INSERT OR IGNORE INTO tr (d, m, p) VALUES (?, ?, ?)', d, m, p);
    }
    close();
    this.put('last', { d: iso(D), n: s.n, miss: run.left.length, sig: s.sig.map(x => x.m), at: Date.now() });
    this.put('done', D);
  }
}
