// api/_seo.js
// Helper กลางสำหรับหน้า SEO ที่เรนเดอร์ฝั่งเซิร์ฟเวอร์ (ให้ Google/Bing อ่านเนื้อหาได้จริง)
// ใช้ anon key อ่านข้อมูลสาธารณะเหมือนหน้าเว็บหลัก — ไม่แตะข้อมูลส่วนตัว

export const SITE = 'https://aventier.vercel.app';
export const DEFAULT_IMAGE = `${SITE}/logo.png`;

const SUPABASE_URL = process.env.SUPABASE_URL || 'https://qfdtnfhcdxucckxakrgu.supabase.co';
const SUPABASE_KEY = process.env.SUPABASE_ANON || 'sb_publishable_XGA4PQ3GY1LpEmSSRTyONg_2ogqR06G';

export const TIER_ORDER = ['S','A+','A','A-','B+','B','B-','C+','C','C-','D+','D','D-','F'];
export const TIER_SCORE = { S:100, 'A+':85, A:75, 'A-':65, 'B+':54, B:46, 'B-':38, 'C+':30, C:25, 'C-':20, 'D+':16, D:13, 'D-':10, F:0 };

export function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function tierClass(t) {
  return 't-' + String(t).replace(/\+/g, 'p').replace(/-/g, 'm');
}

export function jsonLd(obj) {
  return `<script type="application/ld+json">${JSON.stringify(obj).replace(/</g, '\\u003c')}</script>`;
}

async function sb(path) {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` },
  });
  if (!r.ok) throw new Error(`Supabase ${r.status}`);
  return r.json();
}

// ดึงทุกแถวแบบแบ่งหน้า (Supabase จำกัดจำนวนแถวต่อ request)
export async function allRows(table, select, order) {
  const out = [];
  const size = 1000;
  for (let page = 0; page < 20; page++) {
    const q = `${table}?select=${encodeURIComponent(select)}${order ? `&order=${encodeURIComponent(order)}` : ''}&limit=${size}&offset=${page * size}`;
    const batch = await sb(q);
    out.push(...batch);
    if (batch.length < size) break;
  }
  return out;
}

// โหลดอันดับ overall + tier แยกโหมด พร้อมคำนวณอันดับ
export async function getLeaderboard() {
  const [modes, players, tiers] = await Promise.all([
    allRows('modes', 'id,name,include_in_overall,sort_order', 'sort_order'),
    allRows('players', 'id,name,uid,avatar,region,badge', 'name'),
    allRows('player_tiers', 'id,player_id,mode_id,tier_type', 'id'),
  ]);

  const overallIds = new Set((modes || []).filter(m => m.include_in_overall).map(m => m.id));
  const score = new Map();
  const firstId = new Map();
  const tiersByPlayer = new Map();

  for (const t of tiers) {
    if (!tiersByPlayer.has(t.player_id)) tiersByPlayer.set(t.player_id, []);
    tiersByPlayer.get(t.player_id).push(t);
    if (!overallIds.has(t.mode_id)) continue;
    score.set(t.player_id, (score.get(t.player_id) || 0) + (TIER_SCORE[t.tier_type] || 0));
    if (!firstId.has(t.player_id) || t.id < firstId.get(t.player_id)) firstId.set(t.player_id, t.id);
  }

  const ranked = players
    .filter(p => score.has(p.id))
    .sort((a, b) => (score.get(b.id) - score.get(a.id)) || ((firstId.get(a.id) ?? 0) - (firstId.get(b.id) ?? 0)));

  const rank = new Map(ranked.map((p, i) => [p.id, i + 1]));

  return { modes, players, tiers, ranked, score, rank, tiersByPlayer, overallIds };
}

// ประวัติการเปลี่ยน Tier ล่าสุดของผู้เล่น (คอลัมน์จริง: player_id, mode_id, old_tier, new_tier, changed_at)
export async function getLatestTierChange(playerId) {
  try {
    const rows = await sb(`tier_history?player_id=eq.${encodeURIComponent(String(playerId))}&select=mode_id,old_tier,new_tier,changed_at&order=changed_at.desc&limit=1`);
    return Array.isArray(rows) && rows.length ? rows[0] : null;
  } catch (e) {
    return null;
  }
}

const TIER_CSS = `
.t-S{background:#e8b84b18;color:#e8b84b;border-color:#e8b84b50}
.t-Ap{background:#ff4d4d18;color:#ff6b6b;border-color:#ff4d4d50}
.t-A{background:#ff7a2718;color:#ff9355;border-color:#ff7a2750}
.t-Am{background:#ffaa0018;color:#ffbe44;border-color:#ffaa0050}
.t-Bp{background:#a8ff2718;color:#c3ff5a;border-color:#a8ff2750}
.t-B{background:#44ff8818;color:#5fffaa;border-color:#44ff8850}
.t-Bm{background:#00d4aa18;color:#00e8bb;border-color:#00d4aa50}
.t-Cp{background:#27b8ff18;color:#55cbff;border-color:#27b8ff50}
.t-C{background:#2787ff18;color:#55a3ff;border-color:#2787ff50}
.t-Cm{background:#6c63ff18;color:#9d97ff;border-color:#6c63ff50}
.t-Dp{background:#aa44ff18;color:#cc77ff;border-color:#aa44ff50}
.t-D{background:#ff44bb18;color:#ff77cc;border-color:#ff44bb50}
.t-Dm{background:#ff446618;color:#ff7788;border-color:#ff446650}
.t-F{background:#44444418;color:#999;border-color:#44444450}
`;

const BASE_CSS = `
*{box-sizing:border-box}
html{scroll-behavior:smooth}
body{margin:0;background:#08090d;color:#f4f5f9;font-family:'Inter',system-ui,-apple-system,sans-serif;line-height:1.55;letter-spacing:.01em}
a{color:#f2b93e;text-decoration:none}
a:hover{text-decoration:underline}
.nav{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:14px 20px;background:#12141c;border-bottom:1px solid #ffffff18;position:sticky;top:0;z-index:5}
.brand{display:flex;align-items:center;gap:10px;font-family:'Oswald',sans-serif;font-size:20px;font-weight:600;letter-spacing:.03em;color:#f4f5f9;text-transform:uppercase}
.brand:hover{text-decoration:none}
.brand img{width:34px;height:34px;border-radius:9px;object-fit:cover;display:block;flex-shrink:0;box-shadow:0 0 0 1px #ffffff14}
.brand span{color:#f2b93e}
.links{display:flex;gap:18px;font-size:14px;font-weight:600}
.links a{color:#8d93a8}
.links a:hover{color:#f4f5f9;text-decoration:none}
main{max-width:880px;margin:0 auto;padding:30px 20px 64px}
h1{font-family:'Oswald',sans-serif;font-size:30px;font-weight:600;margin:0 0 6px;line-height:1.2}
.sub{color:#8d93a8;font-size:14px;margin:0 0 24px}
.card{background:linear-gradient(180deg,#171a24,#12141c);border:1px solid #ffffff18;border-radius:16px;padding:20px}
.hero{display:flex;align-items:center;gap:16px;flex-wrap:wrap;margin-bottom:6px}
.av{width:84px;height:84px;border-radius:16px;object-fit:cover;background:#1f2330;border:2px solid #ffffff18;flex-shrink:0}
.hero h1{margin:0}
.meta{display:flex;gap:8px;flex-wrap:wrap;margin-top:8px;font-size:13px;color:#8d93a8}
.chip{display:inline-flex;align-items:center;gap:4px;padding:3px 10px;border-radius:999px;background:#1f2330;border:1px solid #ffffff18;font-family:'JetBrains Mono',monospace;font-size:12px;font-weight:600;color:#8d93a8}
.stats{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin:20px 0}
.stat{background:#1f2330;border:1px solid #ffffff12;border-radius:12px;padding:12px 8px;text-align:center}
.stat b{display:block;font-family:'Oswald',sans-serif;font-size:22px;font-weight:600;color:#f2b93e}
.stat span{font-size:10px;letter-spacing:.1em;text-transform:uppercase;color:#4d5268}
.modes{display:flex;flex-direction:column;gap:8px}
.mode{display:flex;align-items:center;justify-content:space-between;gap:12px;background:#1f2330;border:1px solid #ffffff12;border-radius:12px;padding:10px 14px}
.mode .n{font-size:14px;font-weight:600}
.tier{font-family:'JetBrains Mono',monospace;font-size:13px;font-weight:700;padding:3px 12px;border-radius:6px;border:1px solid;white-space:nowrap}
table{width:100%;border-collapse:collapse;font-size:14px}
th{text-align:left;color:#4d5268;font-size:11px;letter-spacing:.12em;text-transform:uppercase;padding:9px 10px;border-bottom:1px solid #ffffff12}
td{padding:11px 10px;border-bottom:1px solid #ffffff0c}
tr:hover td{background:#ffffff05}
.rank{font-family:'Oswald',sans-serif;font-weight:600;color:#f2b93e;width:52px}
.pts{font-family:'JetBrains Mono',monospace;font-size:12px;color:#8d93a8}
.btn{display:inline-block;margin-top:22px;padding:11px 20px;border-radius:12px;background:#f2b93e;color:#000;font-weight:700;font-size:14px}
.btn:hover{text-decoration:none;filter:brightness(1.08)}
.foot{max-width:880px;margin:0 auto;padding:0 20px 44px;color:#4d5268;font-size:13px;text-align:center}
.foot a{color:#8d93a8}
.empty{text-align:center;color:#4d5268;padding:40px 0}
.pager{display:flex;justify-content:space-between;gap:12px;margin-top:16px;font-size:14px;font-weight:600}
.pager a,.pager span{padding:9px 14px;border-radius:10px;border:1px solid #ffffff18;background:#1f2330}
.pager a{color:#f2b93e}
.pager a:hover{text-decoration:none;filter:brightness(1.15)}
.pager span{color:#4d5268}
@media(max-width:560px){h1{font-size:24px}.stats{grid-template-columns:repeat(3,1fr);gap:6px}.stat b{font-size:18px}}
`;

// โครงหน้า HTML กลาง (nav + footer + analytics)
export function layout({ title, description, canonical, image, jsonld = '', body, robots = 'index,follow,max-image-preview:large' }) {
  return `<!DOCTYPE html>
<html lang="th">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<meta name="robots" content="${esc(robots)}">
<link rel="canonical" href="${esc(canonical)}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="AVEN TIER">
<meta property="og:locale" content="th_TH">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:url" content="${esc(canonical)}">
<meta property="og:image" content="${esc(image)}">
<meta name="twitter:card" content="summary">
<meta name="twitter:title" content="${esc(title)}">
<meta name="twitter:description" content="${esc(description)}">
<meta name="twitter:image" content="${esc(image)}">
<meta name="theme-color" content="#0e0f13">
<link rel="icon" href="/favicon.ico?v=2" sizes="any">
<link rel="icon" type="image/svg+xml" href="/favicon.svg?v=2">
<link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png?v=2">
<link rel="icon" type="image/png" sizes="192x192" href="/logo-192.png?v=2">
<link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png?v=2">
<link rel="manifest" href="/site.webmanifest?v=2">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Oswald:wght@600;700&family=Inter:wght@400;600;700&family=JetBrains+Mono:wght@600;700&display=swap" rel="stylesheet">
<style>${BASE_CSS}${TIER_CSS}</style>
${jsonld}
</head>
<body>
<header class="nav">
  <a class="brand" href="/"><img src="/logo.png" alt="AVEN TIER logo" width="34" height="34"><span>AVEN</span> TIER</a>
  <nav class="links">
    <a href="/rankings">Rankings</a>
    <a href="/">Tier List</a>
  </nav>
</header>
<main>${body}</main>
<footer class="foot">
  <a href="/">← กลับหน้า Tier List</a>
  <span>·</span>
  <a href="/rankings">อันดับทั้งหมด</a>
  <span>·</span>
  <a href="/sitemap.xml">Sitemap</a>
</footer>
<script defer src="/_vercel/insights/script.js"></script>
</body>
</html>`;
}
