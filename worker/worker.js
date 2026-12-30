// SUBRO 업비트 중계 서버 (Cloudflare Worker)
// 업비트는 브라우저 요청(Origin 헤더 포함)을 10초에 1번만 받아 줘서, 이 Worker가 대신 요청하고 결과를 돌려줌.
// 시세 조회용 공개 API 세 가지만 통과시키고, 허용한 사이트에서 온 요청만 받음.

export { AlertHub } from './alerts.js'; // 앱을 꺼도 오는 가격 알림
export { Forward } from './forward.js'; // 관찰 기록(매일 자동)
import { news } from './news.js'; // 코인별 공지·뉴스 제목

const UPSTREAM = 'https://api.upbit.com';

// 이 사이트들에서 온 요청만 받음. 다른 곳에 앱을 올리면 여기에 주소를 추가
const ALLOW_ORIGINS = [
  'https://spendid-cpu.github.io',
];
const isLocal = o => /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(o);

const ALLOW_PATHS = [
  /^\/v1\/candles\/(minutes\/(1|3|5|10|15|30|60|240)|days|weeks|months)$/,
  /^\/v1\/ticker$/,
  /^\/v1\/market\/all$/,
];

// 같은 요청이 몰리면 잠깐 저장해 둔 응답을 돌려줌(초)
function ttlOf(url) {
  if (url.pathname === '/v1/market/all') return 3600;
  if (url.searchParams.has('to')) return 300;   // 과거 봉은 바뀌지 않음
  if (url.pathname === '/v1/ticker') return 1;
  return 2;                                      // 최신 봉
}

const memo = new Map(); // 키 → { until, status, body }
const MEMO_MAX = 300;

export default {
  async fetch(req, env, ctx) {
    const origin = req.headers.get('Origin') || '';
    const allowed = ALLOW_ORIGINS.includes(origin) || isLocal(origin);
    const cors = {
      'Access-Control-Allow-Origin': allowed ? origin : ALLOW_ORIGINS[0],
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Accept, Content-Type',
      'Access-Control-Max-Age': '86400',
      'Vary': 'Origin',
    };
    const reply = (body, status = 200, extra = {}) =>
      new Response(body, { status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...cors, ...extra } });

    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    // 가격 알림과 'SUBRO' 공유 폴더: 저장소 하나(AlertHub)가 모두 맡음
    const p0 = new URL(req.url).pathname;
    const isShared = p0 === '/v1/shared';
    if (p0.startsWith('/v1/push/') || isShared || p0.startsWith('/v1/shared/')) {
      if (!allowed) return reply('{"error":"origin not allowed"}', 403);
      if (!env.ALERTS) return reply('{"error":"not ready"}', 404);
      if (req.method !== (p0 === '/v1/push/key' || isShared ? 'GET' : 'POST')) return reply('{"error":"method not allowed"}', 405);
      try {
        const r = await env.ALERTS.get(env.ALERTS.idFromName('main'), { locationHint: 'apac' }).fetch(req);
        return reply(await r.text(), r.status, { 'Cache-Control': 'no-store' });
      } catch { return reply('{"error":"unavailable"}', 503); }
    }
    if (req.method !== 'GET') return reply('{"error":"method not allowed"}', 405);

    const url = new URL(req.url);
    if (url.pathname === '/' || url.pathname === '') return reply('{"ok":true,"name":"subro-proxy"}');
    if (!allowed) return reply('{"error":"origin not allowed"}', 403);
    if (url.pathname === '/v1/forward') {
      const h = memo.get('forward');
      if (h && h.until > Date.now()) return reply(h.body, 200, { 'X-Subro-Cache': 'HIT' });
      if (!env.FORWARD) return reply('{"error":"not ready"}', 404);
      try {
        const r = await env.FORWARD.get(env.FORWARD.idFromName('main'), { locationHint: 'apac' }).fetch('https://do/'), body = await r.text();
        if (!r.ok) throw new Error('bad');
        memo.set('forward', { until: Date.now() + 60000, status: 200, body });
        return reply(body, 200, { 'Cache-Control': 'public, max-age=60' });
      } catch { return reply('{"error":"unavailable"}', 503); }
    }
    if (url.pathname === '/v1/news') {
      const c = url.searchParams.get('c') || '', n = (url.searchParams.get('n') || '').trim();
      if (!/^[A-Z0-9]{1,15}$/.test(c) || n.length > 30 || !/^[가-힣A-Za-z0-9 .()\/-]*$/.test(n)) return reply('{"error":"bad coin"}', 400);
      const k = `news|${c}|${n}`, h = memo.get(k);
      if (h && h.until > Date.now()) return reply(h.body, 200, { 'X-Subro-Cache': 'HIT' });
      const o = await news(c, n, p => ctx.waitUntil(p)), body = JSON.stringify(o), sec = o.more ? 2 : 300;
      if (memo.size >= MEMO_MAX) memo.delete(memo.keys().next().value);
      memo.set(k, { until: Date.now() + sec * 1000, status: 200, body });
      return reply(body, 200, { 'Cache-Control': o.more ? 'no-store' : 'public, max-age=' + sec, 'X-Subro-Cache': 'MISS' });
    }
    if (!ALLOW_PATHS.some(r => r.test(url.pathname))) return reply('{"error":"not found"}', 404);

    const key = url.pathname + url.search;
    const now = Date.now();
    const hit = memo.get(key);
    if (hit && hit.until > now) return reply(hit.body, hit.status, { 'X-Subro-Cache': 'HIT' });

    let res;
    for (let i = 0; i < 3; i++) {
      res = await fetch(UPSTREAM + key, { headers: { accept: 'application/json' } });
      if (res.status !== 429) break;
      await new Promise(r => setTimeout(r, 200 * (i + 1)));
    }
    const body = await res.text();
    if (res.ok) {
      if (memo.size >= MEMO_MAX) memo.delete(memo.keys().next().value);
      memo.set(key, { until: now + ttlOf(url) * 1000, status: res.status, body });
    }
    return reply(body, res.status, { 'Cache-Control': 'public, max-age=' + ttlOf(url), 'X-Subro-Cache': 'MISS' });
  },
};
