// จำกัดการลองรหัสแอดมิน: ผิดเกิน MAX_FAILS ครั้งใน WINDOW_MS จะถูกล็อกจนหมดช่วง
// - ชั้นหลัก: เก็บตัวนับใน Supabase (public.rate_limits) ผ่าน RPC rate_limit_hit
//   ทำให้ cold start / หลาย instance ยังนับต่อเนื่องกัน (ต้องรัน sql/rate_limits.sql)
// - ชั้นสำรอง: ถ้าฐานข้อมูลล่ม/ยังไม่ตั้ง env จะใช้ Map ใน memory เหมือนเดิม
//   เพื่อไม่ให้ระบบ login ล่มไปด้วย
// IP: ใช้ x-vercel-forwarded-for (Vercel เขียนเอง แก้ไม่ได้) ก่อน
//     ถ้าไม่มี ใช้ค่าขวาสุดของ x-forwarded-for (ค่าที่ proxy ที่เชื่อถือได้ต่อท้าย)

const WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILS = 10;
const fails = new Map();

let remoteWarned = false;

export function clientIp(req) {
  const trusted = String(req.headers['x-vercel-forwarded-for'] || '').split(',')[0].trim();
  if (trusted) return trusted;
  const parts = String(req.headers['x-forwarded-for'] || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return parts.length ? parts[parts.length - 1] : (req.socket?.remoteAddress || 'unknown');
}

// ---------- memory fallback (เดิม) ----------
function memIsLocked(key) {
  const e = fails.get(key);
  if (!e) return false;
  if (Date.now() > e.reset) {
    fails.delete(key);
    return false;
  }
  return e.count >= MAX_FAILS;
}

function memRecordFail(key) {
  if (fails.size > 5000) fails.clear(); // กัน memory โตไม่จำกัด
  const now = Date.now();
  let e = fails.get(key);
  if (!e || now > e.reset) e = { count: 0, reset: now + WINDOW_MS };
  e.count++;
  fails.set(key, e);
}

// ---------- Supabase-backed helpers ----------
function sbConfig() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) return null;
  return { url: url.replace(/\/$/, ''), key };
}

function remoteWarn(err) {
  if (remoteWarned) return;
  remoteWarned = true;
  console.warn('[login-limit] ใช้ memory fallback เพราะติดต่อ Supabase ไม่ได้:', err?.message || err);
}

// อ่านค่าปัจจุบันโดยไม่เพิ่มตัวนับ
export async function peekLimit(key) {
  const cfg = sbConfig();
  if (!cfg) return null;
  try {
    const r = await fetch(
      `${cfg.url}/rest/v1/rate_limits?key=eq.${encodeURIComponent(key)}&select=count,reset_at&limit=1`,
      {
        headers: { apikey: cfg.key, Authorization: `Bearer ${cfg.key}` },
        signal: AbortSignal.timeout(4000),
      }
    );
    if (!r.ok) throw new Error(`Supabase ${r.status}`);
    const rows = await r.json();
    const row = Array.isArray(rows) ? rows[0] : null;
    if (!row) return { count: 0, resetAt: null };
    const resetMs = Date.parse(row.reset_at);
    if (Number.isFinite(resetMs) && resetMs <= Date.now()) return { count: 0, resetAt: row.reset_at };
    return { count: Number(row.count) || 0, resetAt: row.reset_at };
  } catch (e) {
    remoteWarn(e);
    return null;
  }
}

// เพิ่มตัวนับแบบ atomic แล้วคืน { limited, remaining, count, resetAt }
// ถ้า Supabase ใช้ไม่ได้ จะ fallback เป็น memory Map
export async function hitLimit(key, { max = MAX_FAILS, windowMs = WINDOW_MS } = {}) {
  const cfg = sbConfig();
  if (cfg) {
    try {
      const r = await fetch(`${cfg.url}/rest/v1/rpc/rate_limit_hit`, {
        method: 'POST',
        headers: {
          apikey: cfg.key,
          Authorization: `Bearer ${cfg.key}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ p_key: key, p_window_ms: windowMs }),
        signal: AbortSignal.timeout(4000),
      });
      if (!r.ok) throw new Error(`Supabase ${r.status}`);
      const raw = await r.json();
      const data = Array.isArray(raw) ? raw[0] : raw;
      const count = Number(data?.count) || 0;
      return {
        limited: count > max,
        remaining: Math.max(0, max - count),
        count,
        resetAt: data?.reset_at || null,
      };
    } catch (e) {
      remoteWarn(e);
      // ตกไปใช้ memory ด้านล่าง
    }
  }

  const now = Date.now();
  if (fails.size > 5000) fails.clear();
  let e = fails.get(key);
  if (!e || now > e.reset) e = { count: 0, reset: now + windowMs };
  e.count++;
  fails.set(key, e);
  return {
    limited: e.count > max,
    remaining: Math.max(0, max - e.count),
    count: e.count,
    resetAt: new Date(e.reset).toISOString(),
  };
}

// ---------- login lock (ใช้กับ /api/admin, /api/freefire, /api/admin-login) ----------
export async function isLockedAsync(req) {
  const key = `login:${clientIp(req)}`;
  const row = await peekLimit(key);
  if (row === null) return memIsLocked(key);
  return row.count >= MAX_FAILS;
}

export async function recordFailAsync(req) {
  const key = `login:${clientIp(req)}`;
  const cfg = sbConfig();
  if (cfg) {
    try {
      await hitLimit(key, { max: MAX_FAILS, windowMs: WINDOW_MS });
      return;
    } catch (e) {
      remoteWarn(e);
    }
  }
  memRecordFail(key);
}
export function isLocked(req) {
  return memIsLocked(`login:${clientIp(req)}`);
}

export function recordFail(req) {
  memRecordFail(`login:${clientIp(req)}`);
}
