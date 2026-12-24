
import { clientIp, hitLimit } from './_login-limit.js';

const FREEFIRE_API_BASE = 'https://developers.freefirecommunity.com/api/v1';

const lastRequestByIp = new Map();
const lastRequestByUid = new Map();
const RATE_LIMIT_PER_IP_MS = 4000;   // 1 IP ห้ามยิงถี่กว่า 4 วินาที
const RATE_LIMIT_PER_UID_MS = 15000; // UID เดิมห้ามยิงถี่กว่า 15 วินาที (กันคนเปลี่ยน IP ยิง UID เดิมซ้ำ)

// cache 10 นาที ลดการเรียก upstream ซ้ำ
const CACHE_TTL_MS = 10 * 60 * 1000;
const cache = new Map(); // key: `${uid}:${region}` -> { nickname, uid, ts }

const DAILY_LIMIT = Number(process.env.FREEFIRE_DAILY_LIMIT) || 800;

function prune(map, ttl, now) {
  if (map.size <= 5000) return;
  const cutoff = now - ttl;
  for (const [k, v] of map) if (v < cutoff) map.delete(k);
  if (map.size > 5000) map.clear();
}

// Free Fire Community API v2 รับ region แค่ sg / ind / br
// โดย sg ครอบคลุม SG, ID, ME, VN, TH, CIS, EU, TW, MY, PK, BD
function normalizeRegion(region) {
  const r = String(region || '').toLowerCase();
  if (r === 'ind' || r === 'india') return 'ind';
  if (['br', 'us', 'na', 'latam'].includes(r)) return 'br';
  return 'sg';
}

function extractNickname(data) {
  const info = data?.basicInfo || data?.basicinfo || data?.data?.basicInfo || data?.data?.basicinfo;
  return info?.nickname || info?.accountName || info?.name || null;
}

export default async function handler(req, res) {
  const FREEFIRE_API_KEY = process.env.FREEFIRE_API_KEY;
  if (!FREEFIRE_API_KEY) {
    return res.status(500).json({ error: 'ยังไม่ได้ตั้งค่า FREEFIRE_API_KEY ใน Vercel' });
  }

  const { region, uid } = req.query;
  if (!region || !uid) {
    return res.status(400).json({ error: 'Missing region or uid' });
  }
  // uid/region ต้องเป็นรูปแบบที่คาดหวัง กันคนยิง payload แปลกๆ เข้ามา
  if (!/^\d{5,15}$/.test(String(uid)) || !/^[A-Za-z0-9_-]{1,20}$/.test(String(region))) {
    return res.status(400).json({ error: 'UID หรือ region ไม่ถูกต้อง' });
  }

  const now = Date.now();
  const apiRegion = normalizeRegion(region);
  const cacheKey = `${uid}:${apiRegion}`;

  // 1) cache 10 นาที — ตอบซ้ำได้โดยไม่นับโควตา/ไม่ยิง upstream
  prune(cache, CACHE_TTL_MS, now);
  const cached = cache.get(cacheKey);
  if (cached && now - cached.ts < CACHE_TTL_MS) {
    res.setHeader('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=600');
    return res.status(200).json({ nickname: cached.nickname, uid: cached.uid });
  }

  // 2) rate limit ต่อ IP / ต่อ UID
  prune(lastRequestByIp, RATE_LIMIT_PER_IP_MS, now);
  prune(lastRequestByUid, RATE_LIMIT_PER_UID_MS, now);

  const ip = clientIp(req);
  const lastIp = lastRequestByIp.get(ip);
  if (lastIp && now - lastIp < RATE_LIMIT_PER_IP_MS) {
    return res.status(429).json({ error: 'ค้นหาถี่เกินไป รอสักครู่แล้วลองใหม่' });
  }
  const lastUid = lastRequestByUid.get(uid);
  if (lastUid && now - lastUid < RATE_LIMIT_PER_UID_MS) {
    return res.status(429).json({ error: 'UID นี้เพิ่งถูกค้นหาไปเมื่อกี้ รอสักครู่แล้วลองใหม่' });
  }
  lastRequestByIp.set(ip, now);
  lastRequestByUid.set(uid, now);

  // 3) โควต้ารวมต่อวัน (เก็บใน Supabase ผ่าน P1-2)
  const day = new Date().toISOString().slice(0, 10);
  const quota = await hitLimit(`ff:quota:${day}`, { max: DAILY_LIMIT, windowMs: 24 * 60 * 60 * 1000 });
  if (quota.limited) {
    return res.status(503).json({ error: 'โควต้าค้นหา Free Fire วันนี้เต็มแล้ว กรุณาลองใหม่พรุ่งนี้' });
  }

  const url = `${FREEFIRE_API_BASE}/info?region=${encodeURIComponent(apiRegion)}&uid=${encodeURIComponent(uid)}`;

  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 15000);
    const r = await fetch(url, {
      headers: {
        'x-api-key': FREEFIRE_API_KEY,
        'User-Agent': 'AVENTIER-Leaderboard/1.0 (+https://aventier.vercel.app)',
      },
      signal: ctrl.signal,
    });
    clearTimeout(timer);

    if (!r.ok) {
      return res.status(r.status === 404 ? 404 : 502).json({ error: r.status === 404 ? 'ไม่พบผู้เล่น' : 'เชื่อมต่อ Free Fire API ไม่สำเร็จ' });
    }

    const data = await r.json().catch(() => null);
    const nickname = extractNickname(data);
    if (!nickname) {
      return res.status(404).json({ error: 'ไม่พบผู้เล่น' });
    }

    // คืนกลับแค่ชื่อกับ UID เท่านั้น ไม่คืนข้อมูลอื่น (เลเวล, แรงค์เกม, กิลด์ ฯลฯ)
    const result = { nickname, uid: String(uid) };
    cache.set(cacheKey, { ...result, ts: Date.now() });
    res.setHeader('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=600');
    return res.status(200).json(result);
  } catch (e) {
    return res.status(502).json({ error: e.name === 'AbortError' ? 'Free Fire API ตอบช้าเกินไป' : 'เชื่อมต่อ Free Fire API ไม่สำเร็จ' });
  }
}
