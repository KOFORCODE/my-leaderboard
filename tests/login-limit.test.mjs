// รัน: node tests/login-limit.test.mjs
import assert from 'node:assert/strict';
import { isLocked, recordFail } from '../api/_login-limit.js';

const req = (ip) => ({ headers: { 'x-forwarded-for': `${ip}` } });

// ผิดครบ 10 ครั้งแล้วต้องถูกล็อก
const a = req('1.1.1.1');
for (let i = 0; i < 9; i++) recordFail(a);
assert.equal(isLocked(a), false, 'ยังไม่ถึง 10 ครั้ง ต้องยังไม่ล็อก');
recordFail(a);
assert.equal(isLocked(a), true, 'ครบ 10 ครั้งต้องล็อก');

// IP อื่นต้องไม่ถูกกระทบ
assert.equal(isLocked(req('2.2.2.2')), false);

// ค่าแรกของ x-forwarded-for ที่ผู้ส่งแต่งได้ ต้องไม่หลบการล็อก
const spoofed = { headers: { 'x-forwarded-for': '9.9.9.9, 1.1.1.1' } };
assert.equal(isLocked(spoofed), true, 'ต้องใช้ IP ขวาสุดที่ Vercel ต่อท้าย');

console.log('login-limit: ผ่านทั้งหมด');
