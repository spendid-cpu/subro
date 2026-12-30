// 코인별 소식: 업비트 공지 + 뉴스 제목. 본문은 받지 않고 제목·언론사·시각·원문 주소만 넘김
const get = async (u, accept) => {
  const r = await fetch(u, { headers: { accept, 'accept-language': 'ko-KR,ko;q=0.9' }, signal: AbortSignal.timeout(7000), cf: { cacheTtl: 300, cacheEverything: true } });
  if (!r.ok) { await r.body?.cancel(); throw new Error('HTTP ' + r.status); }
  return r;
};
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
export const plain = s => String(s || '').replace(/^\s*<!\[CDATA\[|\]\]>\s*$/g, '').replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, k) => { if (k[0] !== '#') return ENT[k.toLowerCase()] ?? m; const n = /^#x/i.test(k) ? parseInt(k.slice(2), 16) : +k.slice(1); return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ''; }).replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
const word = (t, s) => new RegExp(`(^|[^A-Za-z0-9])${s}([^A-Za-z0-9]|$)`).test(t);
const COIN = /코인|업비트|빗썸|토큰|가상자산|가상화폐|암호화폐|블록체인|거래소|상장|디파이|바이낸스|온체인|알트|크립토|crypto|token|price|rally|surge|altcoin|blockchain/i;

export function parseRss(xml) {
  const out = [];
  for (const [, x] of xml.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/g)) {
    const f = k => plain((x.match(new RegExp(`<${k}\\b[^>]*>([\\s\\S]*?)</${k}>`)) || [])[1]);
    const s = f('source'), u = f('link'), at = Date.parse(f('pubDate'));
    let t = f('title');
    if (s && t.endsWith(' - ' + s)) t = t.slice(0, -s.length - 3);
    if (t && at && /^https:\/\//.test(u)) out.push({ t: t.slice(0, 200), u, s: s.slice(0, 40), at });
  }
  return out;
}
// 이름이 제목에 있는 것만. 영문 기호(RED 등)는 흔한 낱말일 수 있어 코인 관련 말이 같이 있어야 함
export const about = (t, sym, names) => names.some(n => t.includes(n)) && (names.some(n => n.length > 2 && t.includes(n)) || COIN.test(t)) || (sym.length > 1 && word(t, sym) && COIN.test(t));

// 언론사가 공개하는 새 글 목록(RSS). q가 있는 곳은 코인 이름으로 찾은 지난 글도 받음. 막히면 그곳만 잠시 쉼
export const FEEDS = [
  ['블록미디어', 'https://www.blockmedia.co.kr/feed', n => 'https://www.blockmedia.co.kr/?feed=rss2&s=' + encodeURIComponent(n)],
  ['코인리더스', 'https://www.coinreaders.com/rss/rss_news.php'],
  ['디지털투데이', 'https://www.digitaltoday.co.kr/rss/allArticle.xml'],
  ['코인텔레그래프', 'https://cointelegraph.com/rss'],
  ['코인데스크', 'https://www.coindesk.com/arc/outboundfeeds/rss/'],
  ['디크립트', 'https://decrypt.co/feed'],
];
// 같은 주소는 sec초 동안 한 번만 받음. 실패하면 2분 쉬고, 전에 받은 것이 있으면 그것을 씀
const box = new Map();
async function once(u, sec, load) {
  const h = box.get(u), now = Date.now();
  if (h && h.until > now) { if (h.v) return h.v; throw new Error(h.err || 'slow'); } // 다른 요청이 받는 중이면 기다리지 않음(Worker는 요청끼리 결과를 기다려 줄 수 없음)
  if (box.size > 200) box.delete(box.keys().next().value);
  const e = { until: now + 9000, v: h?.v, err: '' };
  box.set(u, e);
  try { e.v = await load(); e.until = Date.now() + sec * 1000; } catch (x) { e.err = String(x?.message || x).slice(0, 60); e.until = Date.now() + 120000; if (!e.v) throw new Error(e.err); }
  return e.v;
}
const feed = (u, s, sec) => once(u, sec, async () => parseRss(await (await get(u, 'application/rss+xml, application/xml, text/xml')).text()).map(x => ({ ...x, s }))).then(l => {
  // 한국 시각을 GMT로 잘못 적어 보내는 곳이 있음: 새 글이 미래로 나오면 그 피드 전체를 9시간 당김
  const off = l.some(x => x.at > Date.now() + 900000) ? 9 * 3600e3 : 0;
  return off ? l.map(x => ({ ...x, at: x.at - off })) : l;
});
const notices = () => once('upbit', 180, async () => {
  const j = await (await get('https://api-manager.upbit.com/api/v1/announcements?os=web&page=1&per_page=20&category=all', 'application/json')).json();
  return (j?.data?.notices || []).map(n => ({ t: plain(n.title).slice(0, 200), u: 'https://upbit.com/service_center/notice?id=' + +n.id, at: Date.parse(n.listed_at || n.first_listed_at) || 0 })).filter(n => n.t && n.at);
});
// 2.5초 안에 온 것부터 돌려줌. 늦은 곳은 뒤에서 마저 받아 두고 more로 알림
export async function news(sym, name, keep = () => {}, wait = 2500) {
  const names = [...new Set(name.split(/[()\/]/).map(s => s.trim()).filter(s => s.length > 1 && s !== sym))].slice(0, 3);
  const jobs = [['업비트', notices()]];
  for (const [s, u, q] of FEEDS) { jobs.push([s, feed(u, s, 300)]); if (q && names[0]) jobs.push([s + ' 검색', feed(q(names[0]), s, 900)]); }
  keep(Promise.allSettled(jobs.map(j => j[1])));
  const late = new Promise((_, no) => setTimeout(() => no(new Error('slow')), wait));
  late.catch(() => {});
  const rs = await Promise.allSettled(jobs.map(j => Promise.race([j[1], late]))), err = {}, old = Date.now() - 30 * 86400e3;
  const seen = new Set(), uniq = l => l.filter(x => { const k = x.t.replace(/[^가-힣A-Za-z0-9]/g, '').slice(0, 40); return !seen.has(k) && seen.add(k); });
  let up = [], all = [];
  rs.forEach((r, i) => { if (r.status === 'rejected') err[jobs[i][0]] = String(r.reason?.message || r.reason).slice(0, 60); else if (i) all = all.concat(r.value); else up = r.value; });
  return {
    // 'BTC, USDT 마켓' 같은 마켓 이름은 그 코인 소식이 아님
    up: uniq(up.map(n => ({ ...n, k: n.t.replace(/\([^()]*마켓[^()]*\)/g, '') })).filter(n => word(n.k, sym) || names.some(x => n.k.includes(x))).map(({ k, ...n }) => n)).slice(0, 6),
    news: uniq(all.filter(n => n.at > old && about(n.t, sym, names)).sort((x, y) => y.at - x.at)).slice(0, 12),
    err, n: all.length, more: Object.values(err).includes('slow'),
  };
}
