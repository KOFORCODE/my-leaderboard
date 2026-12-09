// api/rankings.js
// หน้า /rankings — รายการอันดับทั้งหมดแบบ HTML จริง (ให้ crawler อ่านและตามลิงก์ไปหน้า /p/<uid> ได้)
// รองรับ ?page=N (100 คน/หน้า) พร้อม canonical ของตัวเอง + ลิงก์ก่อนหน้า/ถัดไปที่เป็น <a href> จริง

import { getLeaderboard, layout, esc, jsonLd, tierClass, SITE, DEFAULT_IMAGE } from './_seo.js';

const PER_PAGE = 100;

function profileUid(p) {
  const u = String(p && p.uid != null ? p.uid : '').trim();
  return /^\d{1,20}$/.test(u) ? u : '';
}

export default async function handler(req, res) {
  try {
    const { modes, ranked, score, tiersByPlayer } = await getLeaderboard();
    const modeName = new Map((modes || []).map(m => [m.id, m.name]));
    const total = ranked.length;
    const totalPages = Math.max(1, Math.ceil(total / PER_PAGE));

    const rawPage = req.query && req.query.page;
    const hasPage = rawPage != null && String(rawPage).trim() !== '';
    let page = 1;
    if (hasPage) {
      page = Number(rawPage);
      if (!Number.isInteger(page) || page < 1) {
        return res.redirect(301, `${SITE}/rankings`);
      }
      if (page > totalPages) {
        return res.redirect(301, totalPages === 1 ? `${SITE}/rankings` : `${SITE}/rankings?page=${totalPages}`);
      }
    }

    const start = (page - 1) * PER_PAGE;
    const top = ranked.slice(start, start + PER_PAGE);
    const canonical = page === 1 ? `${SITE}/rankings` : `${SITE}/rankings?page=${page}`;

    const rows = top.map((p, i) => {
      const position = start + i + 1;
      const uid = profileUid(p);
      const nameCell = uid ? `<a href="/p/${encodeURIComponent(uid)}">${esc(p.name)}</a>` : esc(p.name);
      const tiers = (tiersByPlayer.get(p.id) || [])
        .slice(0, 3)
        .map(t => `<span class="tier ${tierClass(t.tier_type)}" title="${esc(modeName.get(t.mode_id) || 'โหมด')}">${esc(t.tier_type)}</span>`)
        .join(' ');
      return `<tr>
        <td class="rank">#${position}</td>
        <td>${nameCell}</td>
        <td class="pts">${score.get(p.id) ?? 0}</td>
        <td>${tiers || '<span class="pts">—</span>'}</td>
      </tr>`;
    }).join('');

    const prevHref = page > 1 ? (page === 2 ? '/rankings' : `/rankings?page=${page - 1}`) : '';
    const nextHref = page < totalPages ? `/rankings?page=${page + 1}` : '';
    const pager = `<nav class="pager">
      ${prevHref ? `<a href="${prevHref}" rel="prev">← ก่อนหน้า</a>` : '<span></span>'}
      ${nextHref ? `<a href="${nextHref}" rel="next">ถัดไป →</a>` : '<span></span>'}
    </nav>`;

    const rangeText = total ? `${start + 1}–${start + top.length}` : '0';
    const pageSuffix = page > 1 ? ` (หน้า ${page})` : '';
    const pageNote = totalPages > 1 ? ` · หน้า ${page}/${totalPages}` : '';

    const body = `
<h1>อันดับ Free Fire Tier List — AVEN TIER${pageSuffix}</h1>
<p class="sub">รายชื่อผู้เล่นที่ถูกจัดอันดับแล้ว ${total} คน (อันดับ ${rangeText}) เรียงตามคะแนน Overall · กดชื่อเพื่อดูโปรไฟล์และ Tier แยกโหมด${pageNote}</p>
<section class="card" style="padding:8px 14px">
  <table>
    <thead><tr><th>#</th><th>ผู้เล่น</th><th>คะแนน</th><th>Tier</th></tr></thead>
    <tbody>${rows || '<tr><td colspan="4" class="empty">ยังไม่มีผู้เล่นที่ถูกจัดอันดับ</td></tr>'}</tbody>
  </table>
</section>
${pager}`;

    const itemList = {
      '@type': 'ItemList',
      '@id': `${canonical}#ranking`,
      name: `AVEN TIER — อันดับ Free Fire Tier List${pageSuffix}`,
      numberOfItems: top.length,
      itemListElement: top.map((p, i) => {
        const uid = profileUid(p);
        return {
          '@type': 'ListItem',
          position: start + i + 1,
          ...(uid ? { url: `${SITE}/p/${encodeURIComponent(uid)}` } : {}),
          name: p.name,
        };
      }),
    };

    const breadcrumbItems = [
      { '@type': 'ListItem', position: 1, name: 'หน้าแรก', item: `${SITE}/` },
      { '@type': 'ListItem', position: 2, name: 'อันดับทั้งหมด', item: `${SITE}/rankings` },
    ];
    if (page > 1) {
      breadcrumbItems.push({ '@type': 'ListItem', position: 3, name: `หน้า ${page}`, item: canonical });
    }
    const breadcrumb = {
      '@type': 'BreadcrumbList',
      '@id': `${canonical}#breadcrumb`,
      itemListElement: breadcrumbItems,
    };

    const structured = jsonLd({ '@context': 'https://schema.org', '@graph': [itemList, breadcrumb] });

    const title = page === 1
      ? 'อันดับ Free Fire Tier List ทั้งหมด | AVEN TIER'
      : `อันดับ Free Fire Tier List หน้า ${page} | AVEN TIER`;
    const description = page === 1
      ? `รายชื่อผู้เล่น Free Fire ที่ถูกจัดอันดับโดย AVEN TIER ทั้งหมด ${total} คน พร้อมคะแนนและ Tier แยกโหมด`
      : `อันดับ Free Fire Tier List หน้า ${page}/${totalPages} ของ AVEN TIER — ผู้เล่นอันดับ ${rangeText} พร้อมคะแนนและ Tier แยกโหมด`;

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'public, s-maxage=600, stale-while-revalidate=3600');
    return res.status(200).send(layout({
      title,
      description,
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
