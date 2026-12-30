// 코인별 소식: 업비트 공지 + 뉴스 제목. 본문은 받지 않고 제목·언론사·시각·원문 주소만 넘김
const get = async (u, accept) => {
  const r = await fetch(u, { headers: { accept, 'accept-language': 'ko-KR,ko;q=0.9' }, signal: AbortSignal.timeout(7000), cf: { cacheTtl: 300, cacheEverything: true } });
  if (!r.ok) { await r.body?.cancel(); throw new Error('HTTP ' + r.status); }
  return r;
};
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
export const plain = s => String(s || '').replace(/^\s*<!\[CDATA\[|\]\]>\s*$/g, '').replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, k) => { if (k[0] !== '#') return ENT[k.toLowerCase()] ?? m; const n = /^#x/i.test(k) ? parseInt(k.slice(2), 16) : +k.slice(1); return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ''; }).replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
const word = (t, s) => new RegExp(`(^|[^A-Za-z0-9])${s}([^A-Za-z0-9]|$)`).test(t);
const COIN = /코인|업비트|빗썸|토큰|가상자산|가상화폐|암호화폐|블록체인|거래소|상장|디파이|바이낸스|온체인|알트|크립토/;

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

let board = null;
async function notices() {
  if (board && board.until > Date.now()) return board.rows;
  const pages = await Promise.allSettled([1, 2, 3].map(async p => (await get(`https://api-manager.upbit.com/api/v1/announcements?os=web&page=${p}&per_page=20&category=all`, 'application/json')).json()));
  const rows = pages.flatMap(r => (r.status === 'fulfilled' ? r.value?.data?.notices || [] : [])).map(n => ({ t: plain(n.title).slice(0, 200), u: 'https://upbit.com/service_center/notice?id=' + +n.id, at: Date.parse(n.listed_at || n.first_listed_at) || 0 })).filter(n => n.t && n.at);
  if (!rows.length) throw pages.find(r => r.status === 'rejected')?.reason || new Error('empty');
  board = { until: Date.now() + 180000, rows };
  return rows;
}
export async function news(sym, name) {
  const names = [...new Set(name.split(/[()\/]/).map(s => s.trim()).filter(s => s.length > 1 && s !== sym))].slice(0, 3);
  const q = `(${[...names, sym].map(s => `"${s}"`).join(' OR ')}) (코인 OR 가상자산 OR 업비트) when:14d`;
  const [a, b] = await Promise.allSettled([notices(), get('https://news.google.com/rss/search?hl=ko&gl=KR&ceid=KR:ko&q=' + encodeURIComponent(q), 'application/rss+xml').then(r => r.text()).then(parseRss)]);
  const seen = new Set(), uniq = l => l.filter(x => { const k = x.t.replace(/[^가-힣A-Za-z0-9]/g, '').slice(0, 40); return !seen.has(k) && seen.add(k); });
  const err = r => (r.status === 'rejected' ? String(r.reason?.message || r.reason).slice(0, 60) : '');
  return {
    up: a.status === 'fulfilled' ? uniq(a.value.filter(n => word(n.t, sym) || names.some(x => n.t.includes(x)))).slice(0, 6) : [],
    news: b.status === 'fulfilled' ? uniq(b.value.filter(n => about(n.t, sym, names)).sort((x, y) => y.at - x.at)).slice(0, 12) : [],
    err: { up: err(a), news: err(b) },
  };
}
