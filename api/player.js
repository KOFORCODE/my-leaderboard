// api/player.js
// หน้าโปรไฟล์ผู้เล่นแบบเรนเดอร์ฝั่งเซิร์ฟเวอร์ที่ /p/<uid>
// จุดประสงค์: ให้ Google/Bing เก็บเนื้อหา + ใช้เป็น canonical ของการแชร์
// (หน้า SPA เดิมยังใช้งานได้ที่ /?p=<uid>)

import { getLeaderboard, layout, esc, jsonLd, tierClass, SITE, DEFAULT_IMAGE } from './_seo.js';

export default async function handler(req, res) {
  const uid = String(req.query.uid || '').trim();

  if (!/^\d{1,20}$/.test(uid)) {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.status(404).send(notFound('ไม่พบผู้เล่นนี้'));
  }

  try {
    const { modes, players, score, rank, tiersByPlayer } = await getLeaderboard();
    const p = players.find(x => String(x.uid) === uid);

    if (!p) {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=600');
      return res.status(404).send(notFound('ไม่พบผู้เล่น UID นี้ในระบบ AVEN TIER'));
    }

    const canonical = `${SITE}/p/${encodeURIComponent(uid)}`;
    const rankNo = rank.get(p.id) ?? null;
    const points = score.get(p.id) ?? 0;
    const myTiers = tiersByPlayer.get(p.id) || [];
    const modeName = new Map((modes || []).map(m => [m.id, m.name]));

    const mainTier = myTiers[0]?.tier_type || null;

    const tierText = myTiers.length
      ? myTiers.map(t => `${modeName.get(t.mode_id) || 'โหมด'} ${t.tier_type}`).join(' · ')
      : 'ยังไม่มี Tier';

    const title = `${p.name} — Free Fire Tier List | AVEN TIER`;
    const description = rankNo
      ? `${p.name} (UID ${p.uid}) อยู่อันดับ #${rankNo} ของ AVEN TIER · ${points} คะแนน · ${tierText}`
      : `${p.name} (UID ${p.uid}) ${tierText} | Free Fire Tier List AVEN TIER`;

    const image = /^https:\/\//i.test(String(p.avatar || '')) ? p.avatar : DEFAULT_IMAGE;

    const tierRows = myTiers.length
      ? myTiers.map(t => `<div class="mode"><span class="n">${esc(modeName.get(t.mode_id) || 'โหมด')}</span><span class="tier ${tierClass(t.tier_type)}">${esc(t.tier_type)}</span></div>`).join('')
      : `<div class="empty">ยังไม่มีการให้ Tier กับผู้เล่นนี้</div>`;

    const body = `
<section class="card">
  <div class="hero">
    <img class="av" src="${esc(image)}" alt="${esc(p.name)}" width="84" height="84" loading="eager">
    <div>
      <h1>${esc(p.name)}</h1>
      <div class="meta">
        <span class="chip">UID ${esc(p.uid)}</span>
        ${p.region ? `<span class="chip">${esc(p.region)}</span>` : ''}
        ${p.badge ? `<span class="chip">${esc(p.badge)}</span>` : ''}
        ${mainTier ? `<span class="tier ${tierClass(mainTier)}">${esc(mainTier)}</span>` : ''}
      </div>
    </div>
  </div>

  <div class="stats">
    <div class="stat"><b>${rankNo ? '#' + rankNo : '—'}</b><span>อันดับ Overall</span></div>
    <div class="stat"><b>${points}</b><span>คะแนน</span></div>
    <div class="stat"><b>${myTiers.length}</b><span>โหมดที่มี Tier</span></div>
  </div>

  <h2 style="font-family:'Oswald',sans-serif;font-size:15px;letter-spacing:.12em;text-transform:uppercase;color:#4d5268;margin:0 0 10px">Tier แยกตามโหมด</h2>
  <div class="modes">${tierRows}</div>

  <a class="btn" href="/?p=${encodeURIComponent(uid)}">ดูการ์ดเต็มใน Tier List →</a>
</section>`;

    const structured = jsonLd({
      '@context': 'https://schema.org',
      '@type': 'ProfilePage',
      url: canonical,
      name: title,
      mainEntity: {
        '@type': 'Person',
        name: p.name,
        identifier: String(p.uid),
        image,
        url: canonical,
        description,
        ...(p.region ? { nationality: p.region } : {}),
      },
    });

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'public, s-maxage=600, stale-while-revalidate=3600');
    return res.status(200).send(layout({ title, description, canonical, image, jsonld: structured, body }));
  } catch (e) {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    return res.status(502).send(notFound('โหลดข้อมูลไม่สำเร็จ กรุณาลองใหม่ภายหลัง', 502));
  }
}

function notFound(message, status = 404) {
  const body = `
<section class="card" style="text-align:center;padding:48px 20px">
  <div style="font-size:40px;margin-bottom:8px">🔎</div>
  <h1 style="font-size:22px">${esc(message)}</h1>
  <p class="sub" style="margin-top:8px">ลองค้นหาด้วยชื่อหรือ UID ได้ที่หน้า Tier List</p>
  <a class="btn" href="/">ไปหน้า Tier List</a>
</section>`;
  return layout({
    title: `${message} | AVEN TIER`,
    description: message,
    canonical: `${SITE}/`,
    image: DEFAULT_IMAGE,
    body,
    robots: 'noindex,follow',
  });
}
