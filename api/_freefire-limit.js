// โควต้ารวมสำหรับ Free Fire API (ใช้คีย์เดียวกันทั้ง /api/freefire-public และ /api/freefire)
// ตรงตามแพ็กเกจ $4/เดือน: 5,000 req/เดือน, 30 req/นาที, 500 req/ชั่วโมง
import { hitLimit, peekLimit } from './_login-limit.js';

const MONTHLY_LIMIT = Number(process.env.FREEFIRE_MONTHLY_LIMIT) || 5000;
const PER_MINUTE_LIMIT = Number(process.env.FREEFIRE_PER_MINUTE_LIMIT) || 30;
const PER_HOUR_LIMIT = Number(process.env.FREEFIRE_PER_HOUR_LIMIT) || 500;

// คืน { ok: true } หรือ { ok: false, status, error }
export async function acquireFreefireQuota() {
  const now = Date.now();
  const monthKey = `ff:month:${new Date(now).toISOString().slice(0, 7)}`;
  const minuteKey = `ff:min:${Math.floor(now / 60000)}`;
  const hourKey = `ff:hour:${Math.floor(now / 3600000)}`;

  // เช็คโควต้าเดือนก่อนแบบไม่เพิ่มตัวนับ (คำขอที่ถูกปฏิเสธจะได้ไม่ไปกินโควต้าจริง)
  const monthly = await peekLimit(monthKey);
  if (monthly && monthly.count >= MONTHLY_LIMIT) {
    return { ok: false, status: 503, error: 'โควต้าค้นหา Free Fire เดือนนี้เต็มแล้ว กรุณาลองใหม่เดือนหน้า' };
  }

  const [minute, hour] = await Promise.all([
    hitLimit(minuteKey, { max: PER_MINUTE_LIMIT, windowMs: 60 * 1000 }),
    hitLimit(hourKey, { max: PER_HOUR_LIMIT, windowMs: 60 * 60 * 1000 }),
  ]);
  if (minute.limited || hour.limited) {
    return { ok: false, status: 429, error: 'ระบบค้นหาถี่เกินไป รอสักครู่แล้วลองใหม่' };
  }

  const monthQuota = await hitLimit(monthKey, { max: MONTHLY_LIMIT, windowMs: 35 * 24 * 60 * 60 * 1000 });
  if (monthQuota.limited) {
    return { ok: false, status: 503, error: 'โควต้าค้นหา Free Fire เดือนนี้เต็มแล้ว กรุณาลองใหม่เดือนหน้า' };
  }

  return { ok: true };
}
