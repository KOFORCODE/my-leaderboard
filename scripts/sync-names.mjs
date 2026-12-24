// sync-names.js — อัปเดตชื่อผู้เล่นให้ตรงกับชื่อล่าสุดในเกม (รันทุก 2 สัปดาห์)
// ใช้งาน:
//   node scripts/sync-names.js              -> อัปเดตจริง
//   node scripts/sync-names.js --dry-run    -> ดูว่าจะเปลี่ยนอะไร โดยไม่เขียนลงฐานข้อมูล
// ต้องมีไฟล์ .env ที่รากโปรเจกต์: SUPABASE_URL, SUPABASE_SECRET_KEY, FREEFIRE_API_KEY
// ใช้ fetch ตรงกับ REST ของ Supabase จึงไม่ต้องติดตั้ง dependency เพิ่ม

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DRY_RUN = process.argv.includes('--dry-run');
const DELAY_MS = 2500; // FF API จำกัด 30 req/นาที -> ~24 req/นาที ให้มีกันชน
const MAX_CALLS_PER_RUN = 450; // FF API จำกัด 500 req/ชั่วโมง เผื่อไว้ 50 ครั้ง
const RATE_LIMIT_WAIT_MS = 65000; // เจอ 429 รอ 1 นาทีแล้วลองคนเดิมอีกครั้ง
const FF_BASE = 'https://developers.freefirecommunity.com/api/v1';

function loadEnv() {
  try {
    for (const line of readFileSync(join(ROOT, '.env'), 'utf8').split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
      if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
    }
  } catch { /* ไม่มี .env ก็ใช้ environment variable ที่ตั้งไว้แทน */ }
}
loadEnv();

const { SUPABASE_URL, SUPABASE_SECRET_KEY, FREEFIRE_API_KEY } = process.env;
if (!SUPABASE_URL || !SUPABASE_SECRET_KEY || !FREEFIRE_API_KEY) {
  console.error('ขาด SUPABASE_URL / SUPABASE_SECRET_KEY / FREEFIRE_API_KEY (ใส่ใน .env)');
  process.exit(1);
}

// ลำดับแรงค์จากสูงไปต่ำ (ตรงกับหน้าเว็บ) และขั้นต่ำที่จะรีเฟรช
const TIER_ORDER = ["S", "A+", "A", "A-", "B+", "B", "B-", "C+", "C", "C-", "D+", "D", "D-", "F"];
const MIN_TIER = "D+";

const sbHeaders = {
  apikey: SUPABASE_SECRET_KEY,
  Authorization: `Bearer ${SUPABASE_SECRET_KEY}`,
  'Content-Type': 'application/json',
};

// คืน Map: player_id -> แรงค์ที่สูงสุดในทุกโหมด (index น้อยกว่า = สูงกว่า)
async function fetchBestTierIndex() {
  const best = new Map();
  for (let offset = 0; ; offset += 1000) {
    const r = await fetch(
      `${SUPABASE_URL}/rest/v1/player_tiers?select=player_id,tier_type&order=player_id&limit=1000&offset=${offset}`,
      { headers: sbHeaders },
    );
    if (!r.ok) throw new Error(`อ่าน player_tiers ไม่สำเร็จ: ${r.status} ${await r.text()}`);
    const rows = await r.json();
    for (const t of rows) {
      const idx = TIER_ORDER.indexOf(t.tier_type);
      if (idx < 0) continue;
      const cur = best.get(t.player_id);
      if (cur === undefined || idx < cur) best.set(t.player_id, idx);
    }
    if (rows.length < 1000) break;
  }
  return best;
}

async function fetchPlayers() {
  const all = [];
  for (let offset = 0; ; offset += 1000) {
    const r = await fetch(
      `${SUPABASE_URL}/rest/v1/players?select=id,uid,name,region&uid=not.is.null&order=id&limit=1000&offset=${offset}`,
      { headers: sbHeaders },
    );
    if (!r.ok) throw new Error(`อ่าน players ไม่สำเร็จ: ${r.status} ${await r.text()}`);
    const rows = await r.json();
    all.push(...rows);
    if (rows.length < 1000) break;
  }
  return all;
}

// Free Fire Community API v2 รับ region แค่ sg / ind / br
function normalizeRegion(region) {
  const r = String(region || '').toLowerCase();
  if (r === 'ind' || r === 'india') return 'ind';
  if (['br', 'us', 'na', 'latam'].includes(r)) return 'br';
  return 'sg';
}

// คืน { nickname } | { error, status } — ดึงชื่อแบบเดียวกับ api/freefire-public.js
async function lookupNickname(uid, region) {
  const url = `${FF_BASE}/info?region=${encodeURIComponent(normalizeRegion(region))}&uid=${encodeURIComponent(uid)}`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15000);
  try {
    const r = await fetch(url, { headers: { 'x-api-key': FREEFIRE_API_KEY }, signal: ctrl.signal });
    if (!r.ok) return { error: `HTTP ${r.status}`, status: r.status };
    const data = await r.json().catch(() => null);
    const info = data?.basicInfo || data?.basicinfo || data?.data?.basicInfo || data?.data?.basicinfo;
    const nickname = info?.nickname || info?.accountName || info?.name;
    return nickname ? { nickname } : { error: 'ไม่พบชื่อในผลลัพธ์', status: 404 };
  } catch (e) {
    return { error: e.name === 'AbortError' ? 'timeout' : e.message, status: 0 };
  } finally {
    clearTimeout(timer);
  }
}

async function updateName(id, name) {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/players?id=eq.${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { ...sbHeaders, Prefer: 'return=minimal' },
    body: JSON.stringify({ name }),
  });
  if (!r.ok) throw new Error(`อัปเดต id=${id} ไม่สำเร็จ: ${r.status} ${await r.text()}`);
}

const sleep = (ms) => new Promise((res) => setTimeout(res, ms));

(async () => {
  const minIdx = TIER_ORDER.indexOf(MIN_TIER);
  const bestTier = await fetchBestTierIndex();
  const all = await fetchPlayers();
  // เฉพาะผู้เล่นที่มีแรงค์ D+ ขึ้นไปในอย่างน้อยหนึ่งโหมด
  const players = all.filter((p) => {
    const idx = bestTier.get(p.id);
    return idx !== undefined && idx <= minIdx;
  });
  console.log(`ผู้เล่นทั้งหมดที่มี UID: ${all.length} คน, แรงค์ ${MIN_TIER} ขึ้นไป: ${players.length} คน${DRY_RUN ? ' (dry-run ไม่เขียนลงฐานข้อมูล)' : ''}`);

  let calls = 0, changed = 0, failed = 0;
  for (const p of players) {
    if (calls >= MAX_CALLS_PER_RUN) {
      console.warn(`ถึงเพดาน ${MAX_CALLS_PER_RUN} ครั้งต่อรอบแล้ว ที่เหลือจะทำรอบถัดไป`);
      break;
    }
    let res = await lookupNickname(p.uid, (p.region || 'th').toLowerCase());
    calls++;
    // โดน rate limit (429) รอ 1 นาทีแล้วลองคนเดิมอีกครั้ง
    if (res.status === 429) {
      console.warn(`โดน rate limit รอ ${RATE_LIMIT_WAIT_MS / 1000} วินาที`);
      await sleep(RATE_LIMIT_WAIT_MS);
      res = await lookupNickname(p.uid, (p.region || 'th').toLowerCase());
      calls++;
    }
    // ถ้าคีย์ผิด/หมดสิทธิ์ หยุดทันที
    if (res.status === 401 || res.status === 403 || res.status === 429) {
      console.error(`หยุดการทำงาน: FF API ตอบ ${res.status} (ตรวจคีย์หรือโควตา)`);
      break;
    }
    if (res.error) {
      failed++;
      console.warn(`ข้าม uid=${p.uid}: ${res.error}`);
    } else if (res.nickname !== p.name) {
      changed++;
      console.log(`${p.uid}: "${p.name ?? ''}" -> "${res.nickname}"`);
      if (!DRY_RUN) await updateName(p.id, res.nickname);
    }
    await sleep(DELAY_MS);
  }

  console.log(`เสร็จ: เรียก API ${calls} ครั้ง, เปลี่ยนชื่อ ${changed} คน, ล้มเหลว ${failed} คน`);
})().catch((e) => {
  console.error('sync-names failed:', e.message);
  process.exit(1);
});
