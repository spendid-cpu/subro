// 겹친 지지·저항: 최근 200일 일봉에서 두 번 이상 돌아선 자리 가운데 60일 피보나치와 겹친 것. 앱(app.js의 srLevels)과 같은 계산
const FIBR = [0.236, 0.382, 0.5, 0.618, 0.786];
// cs: 오래된 순 {high, low, close}. 마지막 봉은 아직 안 끝난 오늘 봉이라 뺌
export function overlapLevels(cs, w = 3) {
  const n = cs.length - 1;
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
  pv.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  const tol = a / 2, cnt = pv.map(p => pv.filter(q => Math.abs(q[0] - p[0]) <= tol).length), used = new Set(), out = [];
  for (const k of pv.map((_, i) => i).sort((x, y) => cnt[y] - cnt[x])) {
    if (used.has(k)) continue;
    const m = pv.filter((q, j) => !used.has(j) && Math.abs(q[0] - pv[k][0]) <= tol);
    pv.forEach((q, j) => { if (m.includes(q)) used.add(j); });
    let t = 0, last = -99;
    for (const i of m.map(q => q[1]).sort((x, y) => x - y)) if (i - last >= w) { t++; last = i; }
    const ps = m.map(q => q[0]).sort((x, y) => x - y);
    if (t >= 2) out.push({ p: (ps[ps.length >> 1] + ps[(ps.length - 1) >> 1]) / 2, n: t });
  }
  let H = Math.max(0, n - 60), D = H;
  for (let i = H; i < n; i++) { if (cs[i].high > cs[H].high) H = i; if (cs[i].low < cs[D].low) D = i; }
  const hi = cs[H].high, lo = cs[D].low, fib = FIBR.map(q => [q, H > D ? hi - (hi - lo) * q : lo + (hi - lo) * q]), l = [];
  for (const x of out) { const f = fib.slice().sort((u, v) => Math.abs(u[1] - x.p) - Math.abs(v[1] - x.p))[0]; if (Math.abs(f[1] - x.p) <= a * 0.35) l.push([x.p, f[0], x.n]); }
  return { atr: a, l };
}
export const NEAR = 0.2, AWAY = 0.6, REST = 24 * 3600e3; // 하루 평균 변동폭의 20% 안이면 도착, 60% 넘게 벗어나야 다시 준비, 같은 자리는 24시간에 한 번
// st: 코인 하나의 자리별 상태 [자리 가격, 안에 있음(1/0), 마지막 알린 때]. 새로 도착한 자리를 돌려주고 st를 새 상태로 바꿈
export function arrivals(L, st, price, was, now) {
  const next = [], hit = [];
  for (const [p, f, n] of L.l) {
    // 날마다 다시 계산하면 자리가 조금씩 움직이므로 가까운 예전 상태를 이어받음
    const o = st.filter(x => Math.abs(x[0] - p) <= L.atr / 2).sort((x, y) => Math.abs(x[0] - p) - Math.abs(y[0] - p))[0];
    const d = Math.abs(price - p), crossed = was > 0 && (was - p) * (price - p) < 0;
    let inn = o ? o[1] : null, at = o ? o[2] : 0;
    if (d <= L.atr * NEAR || (crossed && inn === 0)) {
      if (inn === 0 && now - at >= REST) { hit.push({ p, f, n, s: (was > 0 ? was : price) >= p ? -1 : 1 }); at = now; }
      inn = 1;
    } else if (d >= L.atr * AWAY || inn == null) inn = 0;
    next.push([p, inn, at]);
  }
  st.splice(0, st.length, ...next);
  return hit.sort((x, y) => Math.abs(x.p - price) - Math.abs(y.p - price)).slice(0, 1);
}
