// 앱이 꺼져 있어도 오는 가격 알림(웹 푸시)
// - 알림이 하나라도 있으면 20초마다 가격을 확인하고, 닿으면 휴대폰으로 푸시를 보냄. 없으면 아무 일도 하지 않음
// - 푸시 서명 키는 처음 쓸 때 스스로 만들어 이 저장소(Durable Object) 안에만 보관. 따로 넣을 비밀값이 없음
// - 겹친 지지·저항 알림을 켠 기기는 지켜볼 코인 목록도 받음. 자리는 서버가 매일 일봉으로 직접 계산
// - 저장하는 것: 푸시 받을 주소(브라우저가 만든 임의의 주소)와 알림 가격, 지켜볼 코인뿐. 이름·이메일·계좌 정보는 받지 않음
import { DurableObject } from 'cloudflare:workers';
import { overlapLevels, arrivals } from './levels.js';

const EVERY = 20000, MAX_DEV = 300, MAX_AL = 50, MAX_LV = 50, MAX_BODY = 16000, TTL = 3600;
const CODE = /^(KRW-[A-Z0-9]{1,15}|BN:[A-Z0-9]{2,20}USDT)$/;
// 푸시 회사 주소만 허용(아무 주소로나 요청을 보내게 하지 못하도록)
const PUSH_HOST = /^(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|web\.push\.apple\.com|[a-z0-9-]+\.push\.apple\.com|[a-z0-9-]+\.notify\.windows\.com)$/;
const SITE = 'https://spendid-cpu.github.io/subro/';

const te = new TextEncoder();
const b64 = b => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64 = s => Uint8Array.from(atob(String(s).replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const cat = (...a) => { const o = new Uint8Array(a.reduce((s, x) => s + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o; };
async function hkdf(salt, ikm, info, len) {
  const k = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, k, len * 8));
}
// RFC 8291: 받는 기기만 풀 수 있게 내용을 암호화
async function seal(text, p256dh, auth) {
  const ua = unb64(p256dh), me = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const pub = new Uint8Array(await crypto.subtle.exportKey('raw', me.publicKey));
  const peer = await crypto.subtle.importKey('raw', ua, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const sec = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: peer }, me.privateKey, 256));
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const ikm = await hkdf(unb64(auth), sec, cat(te.encode('WebPush: info\0'), ua, pub), 32);
  const cek = await hkdf(salt, ikm, te.encode('Content-Encoding: aes128gcm\0'), 16);
  const iv = await hkdf(salt, ikm, te.encode('Content-Encoding: nonce\0'), 12);
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const body = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, cat(te.encode(text), new Uint8Array([2]))));
  return cat(salt, new Uint8Array([0, 0, 16, 0, pub.length]), pub, body);
}

// [이름, 가격 받기(기본 이름, 바이낸스 이름, 배수)]. 1000PEPE처럼 묶음 단위인 종목은 다른 곳에선 1개 가격이라 배수를 곱함
const BN_SRC = [
  ['futures', async (g, b, sym) => +(await g('https://fapi.binance.com/fapi/v1/ticker/price?symbol=' + sym)).price],
  ['www', async (g, b, sym) => +(await g('https://www.binance.com/fapi/v1/ticker/price?symbol=' + sym)).price],
  ['okx', async (g, b, sym, k) => +(await g(`https://www.okx.com/api/v5/market/ticker?instId=${b}-USDT-SWAP`)).data[0].last * k],
  ['gate', async (g, b, sym, k) => +(await g(`https://api.gateio.ws/api/v4/futures/usdt/tickers?contract=${b}_USDT`))[0].last * k],
  ['spot', async (g, b, sym, k) => +(await g(`https://data-api.binance.vision/api/v3/ticker/price?symbol=${b}USDT`)).price * k],
];
const SRC_NOTE = { okx: ' (OKX 선물 시세 기준)', gate: ' (Gate 선물 시세 기준)', spot: ' (현물 시세 기준)' };
const nameOf = c => (c.startsWith('BN:') ? c.slice(3) + '.P' : c.slice(4));
const fmt = p => p.toLocaleString('en-US', { maximumFractionDigits: p >= 1000 ? 2 : p >= 1 ? 4 : 8 });

export class AlertHub extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql; this.skip = {}; this.via = {};
    this.sql.exec(`CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT);
      CREATE TABLE IF NOT EXISTS dev (id TEXT PRIMARY KEY, ep TEXT, p256dh TEXT, auth TEXT, at INTEGER, test INTEGER DEFAULT 0);
      CREATE TABLE IF NOT EXISTS al (dev TEXT, code TEXT, price REAL, side INTEGER, PRIMARY KEY (dev, code, price));
      CREATE TABLE IF NOT EXISTS fired (dev TEXT, code TEXT, price REAL, at INTEGER);`);
    try { this.sql.exec('ALTER TABLE dev ADD COLUMN lv TEXT'); } catch {} // 이미 있으면 그대로
    try { this.lv = JSON.parse(this.meta('lv')) || {}; } catch { this.lv = {}; } // 코인 → { day, atr, l, st, px }
  }
  one(q, ...a) { return this.sql.exec(q, ...a).toArray()[0]; }
  meta(k) { return this.one('SELECT v FROM meta WHERE k = ?', k)?.v; }
  put(k, v) { this.sql.exec('INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v', k, String(v)); }
  async keys() {
    if (!this.vapid) {
      this.vapid = (async () => {
        let j = this.meta('vapid');
        if (!j) {
          const k = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
          j = JSON.stringify({ priv: await crypto.subtle.exportKey('jwk', k.privateKey), pub: b64(await crypto.subtle.exportKey('raw', k.publicKey)) });
          this.put('vapid', j);
        }
        const o = JSON.parse(j);
        return { pub: o.pub, priv: await crypto.subtle.importKey('jwk', o.priv, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']) };
      })();
      this.vapid.catch(() => { this.vapid = null; });
    }
    return this.vapid;
  }
  drop(id) { for (const t of ['al', 'fired']) this.sql.exec(`DELETE FROM ${t} WHERE dev = ?`, id); this.sql.exec('DELETE FROM dev WHERE id = ?', id); }
  async push(d, msg) {
    const { pub, priv } = await this.keys(), u = new URL(d.ep);
    const head = b64(te.encode('{"typ":"JWT","alg":"ES256"}')) + '.' + b64(te.encode(JSON.stringify({ aud: u.origin, exp: Math.floor(Date.now() / 1000) + 6 * 3600, sub: SITE })));
    const sig = b64(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, priv, te.encode(head)));
    const body = await seal(JSON.stringify(msg), d.p256dh, d.auth);
    for (let i = 0; i < 2; i++) {
      let r;
      try {
        r = await fetch(d.ep, { method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(8000), headers: { Authorization: `vapid t=${head}.${sig}, k=${pub}`, 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: String(TTL), Urgency: 'high' }, body });
        await r.body?.cancel();
      } catch { continue; }
      if (r.status === 404 || r.status === 410) { this.drop(d.id); return 'gone'; } // 앱을 지웠거나 알림을 끈 기기
      if (r.ok) return 'ok';
      if (r.status < 500 && r.status !== 429) return 'fail ' + r.status;
    }
    return 'fail';
  }
  async arm() {
    const has = this.one('SELECT 1 AS x FROM al UNION ALL SELECT 1 FROM dev WHERE lv IS NOT NULL LIMIT 1'), at = await this.ctx.storage.getAlarm();
    if (has && at == null) await this.ctx.storage.setAlarm(Date.now() + 1000);
    if (!has && at != null) await this.ctx.storage.deleteAlarm();
  }

  async fetch(req) {
    const J = (o, s = 200) => Response.json(o, { status: s });
    const path = new URL(req.url).pathname;
    if (path === '/v1/push/key') return J({ key: (await this.keys()).pub, last: +(this.meta('last') || 0), bn: this.meta('bn') || '' });
    if (path === '/v1/shared') { const x = this.shared(); return J({ v: x.v, items: x.items, ready: this.owner() }); }
    const text = await req.text();
    if (text.length > MAX_BODY) return J({ error: 'too big' }, 413);
    let o; try { o = JSON.parse(text); } catch { return J({ error: 'bad json' }, 400); }
    if (path.startsWith('/v1/shared/')) return this.sharedPost(path, o || {}, req, J);
    const s = o && o.sub;
    let ok = false;
    try { const u = new URL(s.endpoint); ok = u.protocol === 'https:' && !u.port && PUSH_HOST.test(u.hostname) && s.endpoint.length < 1000 && unb64(s.keys.p256dh).length === 65 && unb64(s.keys.auth).length === 16; } catch {}
    if (!ok) return J({ error: 'bad subscription' }, 400);
    const id = b64(await crypto.subtle.digest('SHA-256', te.encode(s.endpoint)));
    if (path === '/v1/push/off') { this.drop(id); await this.arm(); return J({ ok: true }); }
    const had = this.one('SELECT id, test FROM dev WHERE id = ?', id);
    if (path === '/v1/push/test') {
      if (!had) return J({ error: 'unknown' }, 404);
      if (Date.now() - had.test < 5000) return J({ error: 'slow down' }, 429);
      this.sql.exec('UPDATE dev SET test = ? WHERE id = ?', Date.now(), id);
      return J({ result: await this.push({ id, ep: s.endpoint, p256dh: s.keys.p256dh, auth: s.keys.auth }, { title: '알림이 잘 와요 👍', body: '이제 앱을 꺼도 가격 알림을 보내 드려요.', tag: 'subro-test' }) });
    }
    if (path !== '/v1/push/sync') return J({ error: 'not found' }, 404);
    const want = new Map();
    for (const a of Array.isArray(o.alerts) ? o.alerts.slice(0, MAX_AL) : []) if (a && CODE.test(a.c) && typeof a.p === 'number' && a.p > 0 && Number.isFinite(a.p)) want.set(a.c + '|' + a.p, { c: a.c, p: a.p, s: a.s === 1 || a.s === -1 ? a.s : 0 });
    if (!had && this.one('SELECT COUNT(*) AS n FROM dev').n >= MAX_DEV) {
      // 자리가 모자라면 알림 없이 가장 오래된 기기를 지움
      const old = this.one('SELECT id FROM dev WHERE id NOT IN (SELECT dev FROM al) AND lv IS NULL ORDER BY at LIMIT 1');
      if (!old) return J({ error: 'full' }, 503);
      this.drop(old.id);
    }
    this.sql.exec('INSERT INTO dev (id, ep, p256dh, auth, at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth, at = excluded.at', id, s.endpoint, s.keys.p256dh, s.keys.auth, Date.now());
    // 꺼져 있는 동안 울린 것은 알려 주고, 앱이 아직 모르고 다시 보낸 것은 되살리지 않음
    const fired = this.sql.exec('SELECT code AS c, price AS p, at FROM fired WHERE dev = ? ORDER BY at', id).toArray();
    this.sql.exec('DELETE FROM fired WHERE dev = ?', id);
    for (const f of fired) want.delete(f.c + '|' + f.p);
    for (const r of this.sql.exec('SELECT code, price FROM al WHERE dev = ?', id).toArray()) if (!want.has(r.code + '|' + r.price)) this.sql.exec('DELETE FROM al WHERE dev = ? AND code = ? AND price = ?', id, r.code, r.price);
    // 이미 지켜보던 알림의 방향은 그대로 둠
    for (const a of want.values()) this.sql.exec('INSERT INTO al (dev, code, price, side) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING', id, a.c, a.p, a.s);
    // 겹친 지지·저항을 지켜볼 코인(예전 앱은 보내지 않으므로 그때는 그대로 둠)
    if (Array.isArray(o.lv)) {
      const l = [...new Set(o.lv.filter(c => typeof c === 'string' && c.startsWith('KRW-') && CODE.test(c)))].slice(0, MAX_LV);
      this.sql.exec('UPDATE dev SET lv = ? WHERE id = ?', l.length ? JSON.stringify(l) : null, id);
    }
    await this.arm();
    return J({ ok: true, fired, count: want.size, lv: JSON.parse(this.one('SELECT lv FROM dev WHERE id = ?', id)?.lv || '[]').length });
  }

  // 'SUBRO' 공유 폴더: 누구나 읽고, 운영자 비밀번호(OWNER_KEY, Cloudflare에만 있음)를 아는 사람만 바꿈
  owner() { return String(this.env.OWNER_KEY || '').trim().length >= 10; }
  shared() { try { return JSON.parse(this.meta('shared')) } catch { return { v: 0, items: [] }; } }
  async mac(text) {
    const k = await crypto.subtle.importKey('raw', te.encode(String(this.env.OWNER_KEY).trim()), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    return new Uint8Array(await crypto.subtle.sign('HMAC', k, te.encode(text)));
  }
  async sharedPost(path, o, req, J) {
    if (!this.owner()) return J({ error: 'no owner' }, 404);
    const same = (a, b) => a.length === b.length && crypto.subtle.timingSafeEqual(a, b);
    if (path === '/v1/shared/login') {
      // 비밀번호 맞혀 보기 막기: 10분에 한 곳에서 5번, 모두 합쳐 60번까지만 틀릴 수 있음
      const now = Date.now(), ip = req.headers.get('CF-Connecting-IP') || '';
      this.fails = (this.fails || []).filter(x => now - x.t < 600000);
      if (this.fails.length >= 60 || this.fails.filter(x => x.ip === ip).length >= 5) return J({ error: 'slow down' }, 429);
      const h = async x => new Uint8Array(await crypto.subtle.digest('SHA-256', te.encode(x)));
      if (typeof o.pw !== 'string' || !same(await h(o.pw.trim()), await h(String(this.env.OWNER_KEY).trim()))) { this.fails.push({ t: now, ip }); return J({ error: 'wrong' }, 401); }
      const n = b64(crypto.getRandomValues(new Uint8Array(16)));
      return J({ token: n + '.' + b64(await this.mac('subro-owner:' + n)) }); // 비밀번호를 바꾸면 예전 확인표는 모두 무효
    }
    if (path !== '/v1/shared/set') return J({ error: 'not found' }, 404);
    let ok = false;
    try { const [n, m] = String(o.token).split('.'); ok = same(unb64(m), await this.mac('subro-owner:' + n)); } catch {}
    if (!ok) return J({ error: 'not owner' }, 401);
    if (!Array.isArray(o.items) || o.items.length > 50 || !o.items.every(c => typeof c === 'string' && CODE.test(c))) return J({ error: 'bad items' }, 400);
    const cur = this.shared();
    if (o.v !== cur.v) return J({ error: 'conflict', v: cur.v, items: cur.items }, 409);
    const v = Math.max(Date.now(), cur.v + 1);
    this.put('shared', JSON.stringify({ v, items: [...new Set(o.items)] }));
    return J({ v });
  }

  async prices(codes) {
    const out = {}, get = async u => { const r = await fetch(u, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(8000) }); if (!r.ok) { await r.body?.cancel(); throw new Error(r.status); } return r.json(); };
    const up = codes.filter(c => c.startsWith('KRW-')).sort(), bn = codes.filter(c => c.startsWith('BN:')).sort();
    const jobs = [];
    if (up.length) jobs.push((async () => {
      let rows;
      // 상장 폐지된 종목이 섞이면 전체가 거절되므로 그때는 원화 시장 전체를 받음
      try { if (up.length > 80) throw 0; rows = await get('https://api.upbit.com/v1/ticker?markets=' + up.join(',')); } catch { rows = await get('https://api.upbit.com/v1/ticker/all?quote_currencies=KRW'); }
      for (const r of rows) if (r.trade_price > 0) out[r.market] = r.trade_price;
    })());
    // 바이낸스 선물이 서버 위치 때문에 막히면 아래 순서대로 다른 공개 시세를 씀. 받지 못한 종목만 다음 곳에서 찾음
    if (bn.length) jobs.push((async () => {
      const why = [];
      let left = bn.slice(0, 12), via = '';
      this.via = {};
      for (const [name, one] of BN_SRC) {
        if (this.skip[name] > Date.now()) continue; // 방금 막힌 곳은 10분 동안 건너뜀
        let n = 0, err = '';
        await Promise.all(left.map(async c => {
          const m = c.slice(3, -4).match(/^(10{3,})?(.+)$/), k = m[1] ? +m[1] : 1;
          try { const p = await one(get, m[2], c.slice(3), k); if (p > 0) { out[c] = +p.toPrecision(12); this.via[c] = name; n++; } } catch (e) { err = String(e.message || 'err').slice(0, 20); }
        }));
        if (n) via = via || name; else { why.push(name + ':' + (err || 'none')); if (/^(403|451|418|429)$/.test(err)) this.skip[name] = Date.now() + 600000; }
        left = left.filter(c => !out[c]);
        if (!left.length) break;
      }
      this.bn((via || 'blocked') + (why.length ? ' (' + why.join(' ') + ')' : ''));
    })());
    await Promise.allSettled(jobs);
    return out;
  }
  bn(v) { if (this.bnWas !== v) { this.bnWas = v; this.put('bn', v); } }

  // 자리 계산(하루 한 번, 한 번에 여섯 코인씩)과 도착 확인
  async levels(devs, codes, px, jobs) {
    const now = Date.now(), day = Math.floor((now - 120000) / 864e5), today = new Date(now).toISOString().slice(0, 10); // 봉 마감 2분 뒤부터 새로 계산
    let dirty = false;
    for (const c of Object.keys(this.lv)) if (!codes.includes(c)) { delete this.lv[c]; dirty = true; }
    const need = codes.filter(c => px[c] && this.lv[c]?.day !== day && !(this.lv[c]?.retry > now)).slice(0, 6);
    await Promise.all(need.map(async c => {
      const was = this.lv[c] || { st: [], atr: 0, l: [] };
      try {
        const q = await fetch(`https://api.upbit.com/v1/candles/days?market=${c}&count=200`, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(8000) });
        if (!q.ok) { await q.body?.cancel(); throw new Error(q.status); }
        const rows = (await q.json()).reverse(), cs = rows.map(x => ({ high: x.high_price, low: x.low_price, close: x.trade_price }));
        if (rows.length && rows[rows.length - 1].candle_date_time_utc.slice(0, 10) < today) cs.push(cs[cs.length - 1]); // 오늘 첫 체결 전이면 어제 봉까지 다 끝난 봉
        const L = overlapLevels(cs);
        this.lv[c] = { ...was, atr: L ? L.atr : 0, l: L ? L.l : [], day, retry: 0 };
      } catch { this.lv[c] = { ...was, retry: now + 300000 }; }
      dirty = true;
    }));
    const hits = {};
    for (const c of codes) {
      const x = this.lv[c], p = px[c];
      if (!x || !p) continue;
      const b = JSON.stringify(x.st), h = x.l.length ? arrivals(x, x.st, p, x.px || 0, now) : [];
      x.px = p;
      if (h.length) hits[c] = h[0];
      if (JSON.stringify(x.st) !== b) dirty = true;
    }
    if (dirty) this.put('lv', JSON.stringify(this.lv));
    for (const d of devs) {
      const l = d.l.filter(c => hits[c]);
      if (!l.length || jobs.length >= 25) continue;
      const dev = this.one('SELECT id, ep, p256dh, auth FROM dev WHERE id = ?', d.id);
      if (!dev) continue;
      const say = c => `${nameOf(c)} ${hits[c].s === 1 ? '저항' : '지지'} ${fmt(hits[c].p)}`, h = hits[l[0]];
      jobs.push(this.push(dev, l.length === 1
        ? { title: `${say(l[0])} 근처`, body: `지금 ${fmt(px[l[0]])} · ${h.n}번 돌아선 자리 + 피보 ${h.f}. 튕긴다는 뜻은 아니에요.`, tag: `subro-lv-${l[0]}`, code: l[0] }
        : { title: `겹친 자리 도착 ${l.length}개`, body: l.slice(0, 5).map(say).join(' · ') + (l.length > 5 ? ` 외 ${l.length - 5}개` : ''), tag: 'subro-lv', code: l[0] })); // 한꺼번에 움직이면 하나로 묶음
    }
  }

  async alarm() {
    // 도중에 실패해도 다음 확인은 이어지도록 먼저 예약
    const al = this.sql.exec('SELECT DISTINCT code FROM al LIMIT 400').toArray().map(r => r.code);
    await this.ctx.storage.setAlarm(Date.now() + (al.length ? EVERY : 60000)); // 지지·저항만 지켜볼 때는 1분마다
    const lvDev = this.sql.exec('SELECT id, lv FROM dev WHERE lv IS NOT NULL').toArray().map(d => ({ id: d.id, l: JSON.parse(d.lv) }));
    const lvCodes = [...new Set(lvDev.flatMap(d => d.l))], codes = [...new Set([...al, ...lvCodes])];
    if (!codes.length) { await this.ctx.storage.deleteAlarm(); return; }
    const px = await this.prices(codes);
    if (Object.keys(px).length) this.put('last', Date.now());
    const jobs = [];
    for (const a of this.sql.exec('SELECT dev, code, price, side FROM al').toArray()) {
      const p = px[a.code];
      if (!p) continue;
      if (!a.side) { this.sql.exec('UPDATE al SET side = ? WHERE dev = ? AND code = ? AND price = ?', a.price >= p ? 1 : -1, a.dev, a.code, a.price); if (a.price !== p) continue; }
      if (a.side === 1 ? p < a.price : a.side === -1 ? p > a.price : false) continue;
      if (jobs.length >= 25) break; // 한 번에 보낼 수 있는 요청 수 한도. 남은 것은 20초 뒤에
      // 먼저 지우고 보냄: 같은 알림이 두 번 울리지 않게
      this.sql.exec('DELETE FROM al WHERE dev = ? AND code = ? AND price = ?', a.dev, a.code, a.price);
      this.sql.exec('INSERT INTO fired (dev, code, price, at) VALUES (?, ?, ?, ?)', a.dev, a.code, a.price, Date.now());
      const d = this.one('SELECT id, ep, p256dh, auth FROM dev WHERE id = ?', a.dev);
      if (d) jobs.push(this.push(d, { title: `${nameOf(a.code)} ${a.side === -1 ? '▼ 아래로' : '▲ 위로'} ${fmt(a.price)} 도달`, body: `지금 ${fmt(p)}${SRC_NOTE[this.via[a.code]] || ''}`, tag: `subro-al-${a.code}-${a.price}`, code: a.code, price: a.price }));
    }
    if (lvCodes.length) { try { await this.levels(lvDev, lvCodes, px, jobs); } catch {} }
    await Promise.allSettled(jobs);
    await this.arm();
  }
}
