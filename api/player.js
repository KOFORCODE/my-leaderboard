
import { getLeaderboard, getLatestTierChange, layout, esc, jsonLd, tierClass, SITE, DEFAULT_IMAGE } from './_seo.js';

export default async function handler(req, res) {
  // ห่อทุกอย่างไว้ใน try/catch เดียว: ห้ามให้ exception หลุดออกไปเป็น 500 ของ Vercel
  // (query อาจเป็น array ได้ถ้ามี ?uid= ซ้ำจาก rewrite + query เดิมของผู้ใช้)
  try {
    const rawUid = req && req.query ? req.query.uid : '';
    const uid = String(Array.isArray(rawUid) ? rawUid[0] : (rawUid || '')).trim();

    if (!/^\d{1,20}$/.test(uid)) {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=600');
      return res.status(404).send(notFound('ไม่พบผู้เล่นนี้'));
    }

    const { modes, players, score, rank, ranked, tiersByPlayer } = await getLeaderboard();

    // UID อาจซ้ำในฐานข้อมูล: เลือกคนที่มี Tier/คะแนนมากที่สุด เพื่อให้หน้าตรงกับ sitemap
    const matches = players.filter(x => String(x.uid) === uid);
    const p = matches.sort((a, b) =>
      ((tiersByPlayer.get(b.id) || []).length - (tiersByPlayer.get(a.id) || []).length) ||
      ((score.get(b.id) || 0) - (score.get(a.id) || 0))
    )[0];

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

    // ผู้เล่นที่ยังไม่มี Tier เลย = เนื้อหาบาง ไม่ควรถูก index
    const robots = myTiers.length ? 'index,follow,max-image-preview:large' : 'noindex,follow';

    const mainTier = myTiers[0]?.tier_type || null;

    const tierText = myTiers.length
      ? myTiers.map(t => `${modeName.get(t.mode_id) || 'โหมด'} ${t.tier_type}`).join(' · ')
      : 'ยังไม่มี Tier';

    const title = `${p.name} — Free Fire Tier List | AVEN TIER`;
    const description = rankNo
      ? `${p.name} (UID ${p.uid}) อยู่อันดับ #${rankNo} ของ AVEN TIER · ${points} คะแนน · ${tierText}`
      : `${p.name} (UID ${p.uid}) ${tierText} | Free Fire Tier List AVEN TIER`;

    const image = /^https:\/\//i.test(String(p.avatar || '')) ? p.avatar : DEFAULT_IMAGE;

    // เนื้อหาเฉพาะผู้เล่น (สร้างจากข้อมูลจริง) — ให้แต่ละหน้าไม่ซ้ำกัน
    const latestChange = await getLatestTierChange(p.id);
    const summaryParts = [];
    summaryParts.push(rankNo
      ? `${p.name} อยู่อันดับที่ #${rankNo} ของ AVEN TIER ด้วยคะแนน Overall ${points} คะแนน`
      : `${p.name} ยังไม่ถูกจัดอันดับ Overall ใน AVEN TIER`);
    summaryParts.push(myTiers.length
      ? `ได้รับ Tier แล้ว ${myTiers.length} โหมด ได้แก่ ${tierText}`
      : 'ยังไม่ได้รับการให้ Tier ในโหมดใด');
    const profileBits = [];
    if (p.region) profileBits.push(`ภูมิภาค ${p.region}`);
    if (p.badge) profileBits.push(`ป้าย ${p.badge}`);
    if (profileBits.length) summaryParts.push(`โปรไฟล์ระบุ ${profileBits.join(' และ ')}`);
    const summary = summaryParts.join(' ');

    let changeHtml = '';
    if (latestChange) {
      const cMode = modeName.get(latestChange.mode_id) || 'โหมด';
      const changeText = !latestChange.new_tier
        ? `ถูกลบ Tier ${latestChange.old_tier || ''}`.trim()
        : (!latestChange.old_tier
          ? `ได้รับ Tier ${latestChange.new_tier}`
          : `เปลี่ยนจาก ${latestChange.old_tier} เป็น ${latestChange.new_tier}`);
      const when = formatThaiDate(latestChange.changed_at);
      changeHtml = `<p class="sub" style="margin:10px 0 0">Tier ล่าสุด · ${esc(cMode)}: ${esc(changeText)}${when ? ` · ${esc(when)}` : ''}</p>`;
    } else {
      changeHtml = '<p class="sub" style="margin:10px 0 0">ยังไม่มีประวัติการเปลี่ยน Tier</p>';
    }

    let neighborPool = [];
    if (rankNo) {
      const idx = rankNo - 1;
      // เก็บผู้เล่นที่ใกล้อันดับที่สุดสลับก่อน/หลัง ให้ได้ 3–5 คนแม้อยู่หัวหรือท้ายตาราง
      for (let off = 1; off < ranked.length && neighborPool.length < 5; off++) {
        const before = idx - off;
        const after = idx + off;
        if (before >= 0) neighborPool.push(ranked[before]);
        if (after < ranked.length && neighborPool.length < 5) neighborPool.push(ranked[after]);
      }
    } else {
      neighborPool = ranked.filter(x => String(x.id) !== String(p.id)).slice(0, 5);
    }
    const neighbors = neighborPool
      .filter(x => String(x.id) !== String(p.id))
      .slice(0, 5)
      .map(n => {
        const nUid = String(n.uid ?? '').trim();
        if (!/^\d{1,20}$/.test(nUid)) return '';
        const nRank = rank.get(n.id);
        const nPts = score.get(n.id) ?? 0;
        return `<a class="mode" href="/p/${encodeURIComponent(nUid)}" style="text-decoration:none;color:inherit"><span class="n">${nRank ? `#${nRank} ` : ''}${esc(n.name)}</span><span class="pts">${nPts} pts</span></a>`;
      }).filter(Boolean).join('');

    const tierRows = myTiers.length
      ? myTiers.map(t => `<div class="mode"><span class="n">${esc(modeName.get(t.mode_id) || 'โหมด')}</span><span class="tier ${tierClass(t.tier_type)}">${esc(t.tier_type)}</span></div>`).join('')
      : `<div class="empty">ยังไม่มีการให้ Tier กับผู้เล่นนี้</div>`;

    const body = `
<section class="card">
  <div class="hero">
    <img class="av" src="${esc(image)}" alt="${esc(p.name)}" width="84" height="84" loading="eager" decoding="async">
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

  <a class="btn" href="/rankings">ดูอันดับทั้งหมด →</a>
</section>
<section class="card" style="margin-top:14px">
  <h2 style="font-family:'Oswald',sans-serif;font-size:15px;letter-spacing:.12em;text-transform:uppercase;color:#4d5268;margin:0 0 10px">สรุปโปรไฟล์</h2>
  <p style="margin:0;color:#c8ccd8;font-size:14px;line-height:1.7">${esc(summary)}</p>
  ${changeHtml}
</section>
${neighbors ? `<section class="card" style="margin-top:14px"><h2 style="font-family:'Oswald',sans-serif;font-size:15px;letter-spacing:.12em;text-transform:uppercase;color:#4d5268;margin:0 0 10px">ผู้เล่นใกล้อันดับ</h2><div class="modes">${neighbors}</div></section>` : ''}`;

    const structured = jsonLd({
      '@context': 'https://schema.org',
      '@graph': [
        {
          '@type': 'ProfilePage',
          '@id': canonical,
          url: canonical,
          name: title,
          breadcrumb: { '@id': `${canonical}#breadcrumb` },
          mainEntity: {
            '@type': 'Person',
            name: p.name,
            identifier: String(p.uid),
            image,
            url: canonical,
            description,
            ...(p.region ? { nationality: p.region } : {}),
          },
        },
        {
          '@type': 'BreadcrumbList',
          '@id': `${canonical}#breadcrumb`,
          itemListElement: [
            { '@type': 'ListItem', position: 1, name: 'หน้าแรก', item: `${SITE}/` },
            { '@type': 'ListItem', position: 2, name: 'อันดับทั้งหมด', item: `${SITE}/rankings` },
            { '@type': 'ListItem', position: 3, name: p.name, item: canonical },
          ],
        },
      ],
    });

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'public, s-maxage=600, stale-while-revalidate=3600');
    return res.status(200).send(layout({ title, description, canonical, image, jsonld: structured, body, robots }));
  } catch (e) {
    // log ฝั่งเซิร์ฟเวอร์ไว้ debug แต่ผู้ใช้เห็นแค่หน้า HTML ทั่วไป (ไม่ใช่ 500 ดิบ)
    console.error('[player]', e && e.stack ? e.stack : e);
    try {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      return res.status(502).send(notFound('โหลดข้อมูลไม่สำเร็จ กรุณาลองใหม่ภายหลัง', 502));
    } catch (e2) {
      console.error('[player] fallback failed', e2);
      return res.status(502).end('โหลดข้อมูลไม่สำเร็จ');
    }
  }
}

function formatThaiDate(value) {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  try {
    return new Intl.DateTimeFormat('th-TH', { day: 'numeric', month: 'long', year: 'numeric' }).format(d);
  } catch (e) {
    return d.toISOString().slice(0, 10);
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
