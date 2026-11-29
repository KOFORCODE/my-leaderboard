// api/rankings.js
// หน้า /rankings — รายการอันดับทั้งหมดแบบ HTML จริง (ให้ crawler อ่านและตามลิงก์ไปหน้า /p/<uid> ได้)

import { getLeaderboard, layout, esc, jsonLd, tierClass, SITE, DEFAULT_IMAGE } from './_seo.js';

export default async function handler(req, res) {
  try {
    const { modes, ranked, score, tiersByPlayer } = await getLeaderboard();
    const modeName = new Map((modes || []).map(m => [m.id, m.name]));
    const top = ranked.slice(0, 200);

    const rows = top.map((p, i) => {
      const tiers = (tiersByPlayer.get(p.id) || [])
        .slice(0, 3)
        .map(t => `<span class="tier ${tierClass(t.tier_type)}" title="${esc(modeName.get(t.mode_id) || 'โหมด')}">${esc(t.tier_type)}</span>`)
        .join(' ');
      return `<tr>
        <td class="rank">#${i + 1}</td>
        <td><a href="/p/${encodeURIComponent(p.uid)}">${esc(p.name)}</a></td>
        <td class="pts">${score.get(p.id) ?? 0}</td>
        <td>${tiers || '<span class="pts">—</span>'}</td>
      </tr>`;
    }).join('');

    const body = `
<h1>อันดับ Free Fire Tier List — AVEN TIER</h1>
<p class="sub">รายชื่อผู้เล่นที่ถูกจัดอันดับแล้ว ${ranked.length} คน เรียงตามคะแนน Overall · กดชื่อเพื่อดูโปรไฟล์และ Tier แยกโหมด</p>
<section class="card" style="padding:8px 14px">
  <table>
    <thead><tr><th>#</th><th>ผู้เล่น</th><th>คะแนน</th><th>Tier</th></tr></thead>
    <tbody>${rows || '<tr><td colspan="4" class="empty">ยังไม่มีผู้เล่นที่ถูกจัดอันดับ</td></tr>'}</tbody>
  </table>
</section>`;

    const structured = jsonLd({
      '@context': 'https://schema.org',
      '@type': 'ItemList',
      name: 'AVEN TIER — อันดับ Free Fire Tier List',
      numberOfItems: top.length,
      itemListElement: top.map((p, i) => ({
        '@type': 'ListItem',
        position: i + 1,
        url: `${SITE}/p/${encodeURIComponent(p.uid)}`,
        name: p.name,
      })),
    });

    const canonical = `${SITE}/rankings`;
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'public, s-maxage=600, stale-while-revalidate=3600');
    return res.status(200).send(layout({
      title: 'อันดับ Free Fire Tier List ทั้งหมด | AVEN TIER',
      description: `รายชื่อผู้เล่น Free Fire ที่ถูกจัดอันดับโดย AVEN TIER ทั้งหมด ${ranked.length} คน พร้อมคะแนนและ Tier แยกโหมด`,
      canonical,
      image: DEFAULT_IMAGE,
      jsonld: structured,
      body,
    }));
  } catch (e) {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    return res.status(502).send(layout({
      title: 'โหลดอันดับไม่สำเร็จ | AVEN TIER',
      description: 'ไม่สามารถโหลดรายการอันดับได้ในขณะนี้',
      canonical: `${SITE}/rankings`,
      image: DEFAULT_IMAGE,
      robots: 'noindex,follow',
      body: `<h1>โหลดอันดับไม่สำเร็จ</h1><p class="sub">กรุณาลองใหม่ภายหลัง</p><a class="btn" href="/">ไปหน้า Tier List</a>`,
    }));
  }
}
