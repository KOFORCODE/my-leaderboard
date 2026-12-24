

import { roleFromRequest } from './_auth.js';
import { isLockedAsync, hitLimit } from './_login-limit.js';

const FREEFIRE_API_BASE = 'https://developers.freefirecommunity.com/api/v1';

// cache ในหน่วยความจำ: ลดการเรียก upstream ซ้ำใน instance เดียวกัน
const CACHE_TTL_MS = 10 * 60 * 1000;
const cache = new Map(); // key: `${uid}:${region}` -> { nickname, uid, ts }

// rate limit กันยิง UID เดิมถี่เกินไป (เกราะชั้นที่ 2 หลัง cache)
const lastRequestByUid = new Map();
const RATE_LIMIT_MS = 3000;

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

  // endpoint นี้ต้องใช้ cookie: กัน CDN แชร์ผลลัพธ์ข้ามผู้ใช้
  res.setHeader('Vary', 'Cookie');

  // ต้อง login เป็นแอดมินหรือ tester ก่อนถึงจะเรียก API นี้ได้ (กันคนนอกยิงมาใช้โควตาคีย์ฟรี)
  if (await isLockedAsync(req)) {
    return res.status(429).json({ error: 'ลองรหัสผิดหลายครั้ง รอ 15 นาทีแล้วลองใหม่' });
  }
  const role = roleFromRequest(req);
  if (!role) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  res.setHeader('x-role', role);

  const { region, uid } = req.query;
  if (!region || !uid) {
    return res.status(400).json({ error: 'Missing region or uid' });
  }
  if (!/^\d{5,15}$/.test(String(uid)) || !/^[A-Za-z0-9_-]{1,20}$/.test(String(region))) {
    return res.status(400).json({ error: 'UID หรือ region ไม่ถูกต้อง' });
  }

  const now = Date.now();
  const apiRegion = normalizeRegion(region);
  const cacheKey = `${uid}:${apiRegion}`;

  // 1) cache 10 นาที — ไม่นับโควตาและไม่ยิง upstream
  prune(cache, CACHE_TTL_MS, now);
  const cached = cache.get(cacheKey);
  if (cached && now - cached.ts < CACHE_TTL_MS) {
    res.setHeader('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=600');
    return res.status(200).json({ nickname: cached.nickname, uid: cached.uid });
  }

  // 2) rate limit UID เดิม
  prune(lastRequestByUid, RATE_LIMIT_MS, now);
  const last = lastRequestByUid.get(uid);
  if (last && now - last < RATE_LIMIT_MS) {
    return res.status(429).json({ error: 'ค้น UID นี้ถี่เกินไป รอสักครู่แล้วลองใหม่' });
  }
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
    const timer = setTimeout(() => ctrl.abort(), 20000);
    const r = await fetch(url, {
      headers: {
        'x-api-key': FREEFIRE_API_KEY,
        'User-Agent': 'AVENTIER-Leaderboard/1.0 (+https://aventier.vercel.app)',
      },
      signal: ctrl.signal,
    });
    clearTimeout(timer);

    if (!r.ok) {
      if (r.status === 404) return res.status(404).json({ error: 'ไม่พบผู้เล่น' });
      return res.status(502).json({ error: 'เชื่อมต่อ Free Fire API ไม่สำเร็จ' });
    }

    const data = await r.json().catch(() => null);
    const nickname = extractNickname(data);
    if (!nickname) {
      return res.status(404).json({ error: 'ไม่พบผู้เล่น' });
    }

    // คืนแค่ชื่อกับ UID เท่านั้น ไม่ให้ tester เห็นเลเวล/แรงค์/กิลด์จาก upstream
    const result = { nickname, uid: String(uid) };
    cache.set(cacheKey, { ...result, ts: Date.now() });
    res.setHeader('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=600');
    return res.status(200).json(result);
  } catch (e) {
    return res.status(502).json({ error: e.name === 'AbortError' ? 'Free Fire API ตอบช้าเกินไป' : 'เชื่อมต่อ Free Fire API ไม่สำเร็จ' });
  }
}
