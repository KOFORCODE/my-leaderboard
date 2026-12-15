

import { createHash } from 'node:crypto';
import { isLockedAsync, recordFailAsync, clientIp } from './_login-limit.js';
import { roleFromRequest, roleFromPassword, makeSessionCookie, clearSessionCookie } from './_auth.js';

// รวม login/logout เข้าไฟล์นี้เพื่อลดจำนวน Serverless Functions
// (rewrites ใน vercel.json: /api/admin-login -> /api/admin?op=login, /api/admin-logout -> /api/admin?op=logout)
async function handleLogin(req, res) {
  res.setHeader('Cache-Control', 'no-store');

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }
  if (!process.env.ADMIN_PW || !(process.env.SESSION_SECRET || process.env.ADMIN_PW)) {
    return res.status(500).json({ error: 'ยังไม่ได้ตั้งค่า ADMIN_PW ใน Vercel' });
  }
  if (await isLockedAsync(req)) {
    return res.status(429).json({ error: 'ลองรหัสผิดหลายครั้ง รอ 15 นาทีแล้วลองใหม่' });
  }

  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch { body = null; }
  }
  const pw = body && typeof body === 'object' ? body.password : undefined;
  if (typeof pw !== 'string' || pw.length === 0 || pw.length > 200) {
    await recordFailAsync(req);
    return res.status(401).json({ error: 'Unauthorized' });
  }

  const role = roleFromPassword(pw);
  if (!role) {
    await recordFailAsync(req);
    return res.status(401).json({ error: 'Unauthorized' });
  }

  res.setHeader('Set-Cookie', makeSessionCookie(role));
  return res.status(200).json({ role });
}

function handleLogout(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }
  res.setHeader('Set-Cookie', clearSessionCookie());
  return res.status(200).json({ ok: true });
}

const TIERS = ['S', 'A+', 'A', 'A-', 'B+', 'B', 'B-', 'C+', 'C', 'C-', 'D+', 'D', 'D-', 'F'];
const REGIONS = [
  'TH', 'IND', 'BD', 'PK', 'SG', 'ID', 'VN', 'TW', 'BR', 'SAC',
  'US', 'NA', 'ME', 'RU', 'CIS', 'EUROPE', 'AS', 'EU',
];


const ACCESS = {
  admin: {
    modes: ['GET', 'POST', 'PATCH', 'DELETE'],
    players: ['GET', 'POST', 'PATCH', 'DELETE'],
    player_tiers: ['GET', 'POST', 'PATCH', 'DELETE'],
    site_settings: ['GET', 'PATCH'],
    event_signups: ['GET', 'PATCH', 'DELETE'],
    event_config: ['GET', 'PATCH'],
    event_bracket: ['GET', 'PATCH'],
    event_votes: ['GET'],
  },
  tester: {
    modes: ['GET'],
    players: ['GET', 'POST', 'PATCH'],
    player_tiers: ['GET', 'POST', 'PATCH'],
    site_settings: ['GET'],
    event_config: ['GET'],
    event_bracket: ['GET'],
  },
};

// คอลัมน์/ฟิลเตอร์ที่ tester เห็นได้ (ห้าม discord_id และข้อมูลส่วนตัวอื่น)
const TESTER_PLAYER_SELECT = 'id,name,avatar,region,badge,uid,cool_star_until';
const TESTER_PLAYER_QUERY_KEYS = ['id', 'uid', 'name', 'region', 'order', 'limit', 'select'];

// ---------- path ----------
// รับเฉพาะ "ชื่อตาราง" หรือ "ชื่อตาราง?query" ที่อยู่ในรายการอนุญาต
function parsePath(raw) {
  if (typeof raw !== 'string') return null; // กรณี ?path=a&path=b จะเป็น array
  if (raw.length === 0 || raw.length > 400) return null;
  // ห้ามอักขระควบคุม ช่องว่าง # \ และห้าม ".." (path traversal)
  if (/[\u0000-\u001f\u007f\s#\\]/.test(raw) || raw.includes('..')) return null;
  const q = raw.indexOf('?');
  const table = q === -1 ? raw : raw.slice(0, q);
  const query = q === -1 ? '' : raw.slice(q + 1);
  if (!Object.prototype.hasOwnProperty.call(ACCESS.admin, table)) return null;
  return { table, query };
}

// ---------- ตรวจข้อมูลที่เขียน ----------
const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isEmpty = (v) => v === undefined || v === null || v === '';
const isHttpUrl = (v) => typeof v === 'string' && v.length <= 500 && /^https?:\/\/[^\s<>"']+$/i.test(v);
const isId = (v) =>
  (Number.isSafeInteger(v) && v >= 0) || (typeof v === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(v));

const URL_MSG = 'URL ต้องขึ้นต้นด้วย http:// หรือ https:// และไม่เกิน 500 ตัวอักษร';

// แต่ละกฎคืนค่า null ถ้าผ่าน หรือข้อความ error ถ้าไม่ผ่าน
const FIELD_RULES = {
  players: {
    name: (v) => (typeof v === 'string' && v.trim().length >= 1 && v.length <= 100 ? null : 'ชื่อผู้เล่นต้องยาว 1–100 ตัวอักษร'),
    uid: (v) => (isEmpty(v) || /^\d{1,20}$/.test(String(v)) ? null : 'UID ต้องเป็นตัวเลขไม่เกิน 20 หลัก'),
    region: (v) => (REGIONS.includes(v) ? null : 'ภูมิภาคไม่ถูกต้อง'),
    badge: (v) => (isEmpty(v) || (typeof v === 'string' && v.length <= 50) ? null : 'Badge ต้องไม่เกิน 50 ตัวอักษร'),
    avatar: (v) => (isEmpty(v) || isHttpUrl(v) ? null : URL_MSG),
    cool_star_until: (v) => ((v === null || (typeof v === 'string' && v.length <= 40 && !Number.isNaN(Date.parse(v)))) ? null : 'วันหมดอายุคูลดาวไม่ถูกต้อง'),
  },
  player_tiers: {
    player_id: (v) => (isId(v) ? null : 'player_id ไม่ถูกต้อง'),
    mode_id: (v) => (isId(v) ? null : 'mode_id ไม่ถูกต้อง'),
    tier_type: (v) => (TIERS.includes(v) ? null : 'Tier ไม่ถูกต้อง'),
  },
  modes: {
    name: (v) => (typeof v === 'string' && v.trim().length >= 1 && v.length <= 60 ? null : 'ชื่อ mode ต้องยาว 1–60 ตัวอักษร'),
    icon: (v) => (isEmpty(v) || (typeof v === 'string' && v.length <= 16) ? null : 'Icon ต้องไม่เกิน 16 ตัวอักษร'),
    icon_url: (v) => (isEmpty(v) || isHttpUrl(v) ? null : URL_MSG),
    sort_order: (v) => (Number.isInteger(v) && v >= 0 && v <= 100000 ? null : 'sort_order ไม่ถูกต้อง'),
    include_in_overall: (v) => (typeof v === 'boolean' ? null : 'include_in_overall ต้องเป็น true/false'),
  },
  site_settings: {
    discord_url: (v) => (isEmpty(v) || isHttpUrl(v) ? null : URL_MSG),
    rankings_url: (v) => (isEmpty(v) || isHttpUrl(v) ? null : URL_MSG),
    api_docs_url: (v) => (isEmpty(v) || isHttpUrl(v) ? null : URL_MSG),
    poster_url: (v) => (isEmpty(v) || isHttpUrl(v) ? null : URL_MSG),
  },
  event_bracket: {
    a_uid: (v) => (isEmpty(v) || /^\d{1,20}$/.test(String(v)) ? null : 'UID ผู้เล่น A ต้องเป็นตัวเลข'),
    b_uid: (v) => (isEmpty(v) || /^\d{1,20}$/.test(String(v)) ? null : 'UID ผู้เล่น B ต้องเป็นตัวเลข'),
    winner_uid: (v) => (isEmpty(v) || /^\d{1,20}$/.test(String(v)) ? null : 'UID ผู้ชนะต้องเป็นตัวเลข'),
  },
  event_signups: {
    status: (v) => (['pending', 'approved', 'rejected'].includes(v) ? null : 'สถานะการสมัครไม่ถูกต้อง'),
  },
  event_config: {
    title: (v) => (typeof v === 'string' && v.trim().length >= 1 && v.length <= 80 ? null : 'ชื่อ event ต้องยาว 1–80 ตัวอักษร'),
    description: (v) => (typeof v === 'string' && v.length <= 300 ? null : 'คำอธิบายต้องไม่เกิน 300 ตัวอักษร'),
    is_open: (v) => (typeof v === 'boolean' ? null : 'is_open ต้องเป็น true/false'),
    tester_open: (v) => (typeof v === 'boolean' ? null : 'tester_open ต้องเป็น true/false'),
    min_tier: (v) => (TIERS.includes(v) ? null : 'Tier ไม่ถูกต้อง'),
    mode_name: (v) => (v === null || (typeof v === 'string' && v.length <= 60) ? null : 'ชื่อโหมดยาวเกินไป'),
    closes_at: (v) => (v === null || (typeof v === 'string' && v.length <= 40 && !Number.isNaN(Date.parse(v))) ? null : 'วันปิดรับสมัครไม่ถูกต้อง'),
    bracket_visible: (v) => (typeof v === 'boolean' ? null : 'bracket_visible ต้องเป็น true/false'),
  },
};

// ฟิลด์ที่ต้องมีตอน POST
const REQUIRED_ON_POST = {
  players: ['name'],
  player_tiers: ['player_id', 'mode_id', 'tier_type'],
  modes: ['name'],
};

function readBody(req) {
  let b = req.body;
  if (typeof b === 'string') {
    try {
      b = JSON.parse(b);
    } catch {
      return undefined;
    }
  }
  return b;
}

function validateBody(table, method, body, role) {
  if (!isPlainObject(body)) return 'ข้อมูลที่ส่งมาไม่ถูกต้อง';
  const rules = FIELD_RULES[table];
  if (!rules) return 'ตารางนี้เขียนข้อมูลไม่ได้';

  const keys = Object.keys(body);
  if (keys.length === 0) return 'ไม่มีข้อมูลให้บันทึก';

  // แก้ไข tier ได้เฉพาะ tier_type (ย้าย tier ข้ามผู้เล่น/mode ไม่ได้)
  const allowed = table === 'player_tiers' && method === 'PATCH' ? ['tier_type'] : Object.keys(rules);
  for (const k of keys) {
    if (!allowed.includes(k)) return 'มีฟิลด์ที่ไม่อนุญาตในข้อมูลที่ส่งมา';
  }

  if (method === 'POST') {
    for (const k of REQUIRED_ON_POST[table] || []) {
      if (body[k] === undefined) return `ต้องระบุ ${k}`;
    }
  }

  for (const k of keys) {
    const err = rules[k](body[k]);
    if (err) return err;
  }

  // tester ให้ Tier ได้สูงสุด C+ (ด่านจริงฝั่ง server แม้ UI ถูกเลี่ยง)
  if (role === 'tester' && table === 'player_tiers' && body.tier_type !== undefined &&
      TIERS.indexOf(body.tier_type) < TIERS.indexOf('C+')) {
    return 'บัญชี tester ให้ Tier ได้สูงสุด C+';
  }

  // tester: แก้ผู้เล่นได้เฉพาะการเพิ่มคูลดาว (PATCH cool_star_until) ตั้ง badge/รูป/คูลดาวตอนสร้างไม่ได้
  if (role === 'tester' && table === 'players') {
    if (method === 'PATCH') {
      if (keys.length !== 1 || keys[0] !== 'cool_star_until') return 'บัญชี tester แก้ได้เฉพาะการเพิ่มคูลดาว';
    } else if (!isEmpty(body.badge) || !isEmpty(body.avatar) || body.cool_star_until !== undefined) {
      return 'บัญชี tester ตั้ง badge, รูปผู้เล่น หรือคูลดาวตอนสร้างผู้เล่นไม่ได้';
    }
  }
  return null;
}

// ---------- audit log ----------
// เก็บเฉพาะ metadata (ไม่เก็บค่าในฟิลด์/รหัสผ่าน/ข้อมูลส่วนตัว)
function auditRowId(query) {
  const m = /^id=eq\.([A-Za-z0-9_-]{1,64})$/.exec(query || '');
  return m ? m[1] : null;
}

async function writeAudit({ url, key, role, method, table, rowId, summary, ipHash }) {
  try {
    const r = await fetch(`${url}/rest/v1/admin_audit`, {
      method: 'POST',
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
        Prefer: 'return=minimal',
      },
      body: JSON.stringify({
        role,
        action: method,
        table_name: table,
        row_id: rowId ? String(rowId) : null,
        ip_hash: ipHash,
        summary,
      }),
      signal: AbortSignal.timeout(4000),
    });
    if (!r.ok) console.error('[admin] audit insert failed', r.status);
  } catch (e) {
    // audit ล้มเหลวต้องไม่ทำให้คำสั่งหลักล้มเหลว
    console.error('[admin] audit error', e?.message || e);
  }
}

export default async function handler(req, res) {
  // ต้องไม่มี cache ทุกกรณี (รวม 401/429/500) ไม่ให้ CDN แคชผลลัพธ์ที่มีข้อมูลภายใน
  res.setHeader('Cache-Control', 'no-store');

  // route จาก rewrite: login/logout ใช้ไฟล์นี้แทน admin-login.js / admin-logout.js
  const op = req.query && req.query.op;
  if (op === 'login') return handleLogin(req, res);
  if (op === 'logout') return handleLogout(req, res);

  const SUPABASE_URL = process.env.SUPABASE_URL;
  const SUPABASE_SECRET_KEY = process.env.SUPABASE_SECRET_KEY;
  const HAS_SESSION_SECRET = Boolean(process.env.SESSION_SECRET || process.env.ADMIN_PW);

  if (!SUPABASE_URL || !SUPABASE_SECRET_KEY || !HAS_SESSION_SECRET) {
    return res.status(500).json({
      error: 'ยังไม่ได้ตั้งค่า Environment Variables (SESSION_SECRET หรือ ADMIN_PW / SUPABASE_URL / SUPABASE_SECRET_KEY) ใน Vercel',
    });
  }

  // ล็อกก่อนตรวจเซสชัน เพื่อไม่ให้ลองต่อได้แม้เซสชันจะถูก
  if (await isLockedAsync(req)) {
    return res.status(429).json({ error: 'ลองรหัสผิดหลายครั้ง รอ 15 นาทีแล้วลองใหม่' });
  }

  // อ่าน role จาก HttpOnly Cookie ที่ลงลายเซ็นแล้วเท่านั้น (ไม่มี Cookie/หมดอายุ = 401)
  const role = roleFromRequest(req);
  if (!role) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  // ให้ client รู้ว่าเป็น role อะไร (ใช้แสดง UI เท่านั้น ความปลอดภัยจริงอยู่ที่ด่านด้านล่าง)
  res.setHeader('x-role', role);

  const method = req.method;

  // path ต้องเป็นตารางที่อนุญาตเท่านั้น
  const parsed = parsePath(req.query && req.query.path);
  if (!parsed) {
    return res.status(400).json({ error: 'path ไม่ถูกต้อง' });
  }
  const { table } = parsed;
  let { query } = parsed;

  // ตรวจสิทธิ์ตาม role + ตาราง + method
  const allowedMethods = ACCESS[role][table] || [];
  if (!allowedMethods.includes(method)) {
    if (role === 'tester') {
      return res.status(403).json({ error: 'บัญชี tester ดูข้อมูลได้ เพิ่มผู้เล่น/Tier และแก้ไข Tier ได้เท่านั้น ลบไม่ได้' });
    }
    res.setHeader('Allow', allowedMethods.join(', '));
    return res.status(405).json({ error: 'Method not allowed' });
  }

  // ตรวจ query ตาม method
  if (method === 'GET') {
    if (!/^[A-Za-z0-9_=&.,*()\-]{0,300}$/.test(query)) {
      return res.status(400).json({ error: 'query ไม่ถูกต้อง' });
    }
    if (role === 'tester' && table === 'players') {
      // กัน tester ใช้ฟิลเตอร์เป็น oracle เดาค่า discord_id และบังคับ select ให้ปลอดภัย
      const parts = query.split('&').filter(Boolean);
      for (const part of parts) {
        const key = part.split('=')[0];
        if (!TESTER_PLAYER_QUERY_KEYS.includes(key)) {
          return res.status(400).json({ error: 'query นี้ไม่ได้รับอนุญาตสำหรับบัญชี tester' });
        }
      }
      query = parts.filter((p) => !p.startsWith('select=')).concat('select=' + TESTER_PLAYER_SELECT).join('&');
    }
  } else if (method === 'POST') {
    if (query) return res.status(400).json({ error: 'POST ห้ามมี query' });
  } else if (!/^id=eq\.[A-Za-z0-9_-]{1,64}$/.test(query)) {
    // PATCH / DELETE: ต้องระบุแถวด้วย id=eq.<id> เท่านั้น
    return res.status(400).json({ error: 'ต้องระบุแถวด้วย id=eq.<id> เท่านั้น' });
  }

  // ตรวจข้อมูลที่เขียน แล้วส่งต่อเฉพาะข้อมูลที่ผ่านแล้ว
  let bodyText;
  let auditFields = [];
  if (method === 'POST' || method === 'PATCH') {
    const body = readBody(req);
    const err = validateBody(table, method, body, role);
    if (err) return res.status(400).json({ error: err });
    auditFields = Object.keys(body);

    // tester ตั้งคูลดาวได้เฉพาะ "ตอนนี้ + 7 วัน" (กันตั้งวันหมดอายุไกลกว่านี้ผ่าน DevTools)
    if (role === 'tester' && table === 'players' && method === 'PATCH') {
      const next = Date.parse(body.cool_star_until);
      const now = Date.now();
      const TOLERANCE_MS = 60 * 1000; // เผื่อเวลาต่างกันระหว่าง client กับ server 1 นาที
      if (!(next >= now - TOLERANCE_MS && next <= now + 7 * 24 * 60 * 60 * 1000 + TOLERANCE_MS)) {
        return res.status(400).json({ error: 'เพิ่มคูลดาวได้ครั้งละ 7 วันนับจากตอนนี้เท่านั้น' });
      }
    }

    bodyText = JSON.stringify(body);
  }

  const url = `${SUPABASE_URL}/rest/v1/${table}${query ? '?' + query : ''}`;

  const headers = {
    apikey: SUPABASE_SECRET_KEY,
    Authorization: `Bearer ${SUPABASE_SECRET_KEY}`,
    'Content-Type': 'application/json',
    Prefer: method === 'POST' ? 'return=representation' : 'return=minimal',
  };

  const options = { method, headers };
  if (bodyText !== undefined) options.body = bodyText;

  try {
    const r = await fetch(url, options);
    const text = await r.text();

    if (!r.ok) {
      // รายละเอียด error เก็บไว้ฝั่งเซิร์ฟเวอร์เท่านั้น ไม่ส่ง raw text/status ของ Supabase ให้ client
      console.error('[admin] supabase error', method, table, r.status, String(text).slice(0, 500));
      return res.status(r.status >= 500 ? 502 : 400).json({ error: 'ดำเนินการไม่สำเร็จ กรุณาลองใหม่' });
    }

    // เขียน audit หลังคำสั่งเขียนสำเร็จ (POST/PATCH/DELETE)
    if (method === 'POST' || method === 'PATCH' || method === 'DELETE') {
      let rowId = auditRowId(query);
      if (!rowId && method === 'POST') {
        try {
          const created = JSON.parse(text || '[]');
          if (Array.isArray(created) && created[0] && created[0].id != null) rowId = created[0].id;
        } catch { /* ไม่ใช่ JSON array ปล่อยเป็น null */ }
      }
      const ipHash = createHash('sha256').update(`${clientIp(req)}|${SUPABASE_SECRET_KEY}`).digest('hex');
      const summary = auditFields.length ? `fields=${auditFields.join(',')}` : 'no-body';
      await writeAudit({
        url: SUPABASE_URL,
        key: SUPABASE_SECRET_KEY,
        role,
        method,
        table,
        rowId,
        summary,
        ipHash,
      });
    }

    res.status(r.status);
    res.setHeader('Content-Type', 'application/json');
    return res.send(text || '{}');
  } catch (e) {
    console.error('[admin] fetch error', e?.message || e);
    return res.status(502).json({ error: 'เชื่อมต่อฐานข้อมูลไม่สำเร็จ' });
  }
}
