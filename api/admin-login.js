import { isLockedAsync, recordFailAsync } from './_login-limit.js';
import { roleFromPassword, makeSessionCookie } from './_auth.js';

export default async function handler(req, res) {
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
