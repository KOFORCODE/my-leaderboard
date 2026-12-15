// เซสชันแบบ HttpOnly Cookie ที่ลงลายเซ็น HMAC (ไม่มี state ฝั่ง server)
// ใช้ร่วมกันโดย admin.js, freefire.js, admin-login.js, admin-logout.js
import { createHmac, createHash, timingSafeEqual } from 'node:crypto';

export const COOKIE_NAME = 'admin_session';
export const SESSION_TTL_SEC = 12 * 60 * 60; // 12 ชั่วโมง

function secret() {
  return process.env.SESSION_SECRET || process.env.ADMIN_PW || '';
}

function sign(payload) {
  return createHmac('sha256', secret()).update(payload).digest('base64url');
}

export function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const ha = createHash('sha256').update(a).digest();
  const hb = createHash('sha256').update(b).digest();
  return timingSafeEqual(ha, hb);
}

// คืน 'admin' | 'tester' | null ตามรหัสผ่านที่ส่งมา
export function roleFromPassword(pw) {
  const ADMIN_PW = process.env.ADMIN_PW;
  const TESTER_PW = process.env.TESTER_PW; // ไม่บังคับ
  if (ADMIN_PW && safeEqual(pw, ADMIN_PW)) return 'admin';
  if (TESTER_PW && safeEqual(pw, TESTER_PW)) return 'tester';
  return null;
}

export function makeSessionCookie(role) {
  const exp = Math.floor(Date.now() / 1000) + SESSION_TTL_SEC;
  const payload = `${role}.${exp}`;
  const value = `${payload}.${sign(payload)}`;
  return `${COOKIE_NAME}=${value}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${SESSION_TTL_SEC}`;
}

export function clearSessionCookie() {
  return `${COOKIE_NAME}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0`;
}

function readCookie(req, name) {
  const header = String(req.headers?.cookie || '');
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i === -1) continue;
    if (part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}

export function roleFromRequest(req) {
  if (!secret()) return null;
  const raw = readCookie(req, COOKIE_NAME);
  if (!raw) return null;
  const parts = raw.split('.');
  if (parts.length !== 3) return null;
  const [role, exp, sig] = parts;
  if (role !== 'admin' && role !== 'tester') return null;
  if (!safeEqual(sig, sign(`${role}.${exp}`))) return null;
  if (!(Number(exp) > Date.now() / 1000)) return null;
  return role;
}
