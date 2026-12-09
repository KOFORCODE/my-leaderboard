// api/sitemap.js
// sitemap.xml แบบ dynamic — เฉพาะผู้เล่นที่มี Tier อย่างน้อย 1 รายการ
// - lastmod ต่อ URL จาก tier_history (ถ้าไม่มีก็ไม่ใส่)
// - ถ้าจำนวน URL เกิน 5,000 จะตอบเป็น sitemap index -> /sitemap-N.xml
// - ไม่ใส่ changefreq/priority (Google ไม่ใช้แล้ว)

import { SITE, allRows } from './_seo.js';

const PER_FILE = 5000; // จำนวน URL สูงสุดต่อไฟล์ (ต่ำกว่าเพดาน 50,000 ของ Google)

function lastmodTag(value) {
  const day = String(value || '').slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(day) ? `<lastmod>${day}</lastmod>` : '';
}

function urlset(urls) {
  const items = urls.map(u => `<url><loc>${u.loc}</loc>${lastmodTag(u.lastmod)}</url>`);
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${items.join('\n')}
</urlset>`;
}

function sitemapIndex(totalPages) {
  const items = [];
  for (let i = 1; i <= totalPages; i++) {
    items.push(`<sitemap><loc>${SITE}/sitemap-${i}.xml</loc></sitemap>`);
  }
  return `<?xml version="1.0" encoding="UTF-8"?>
<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${items.join('\n')}
</sitemapindex>`;
}

function sendXml(res, xml) {
  res.setHeader('Content-Type', 'application/xml; charset=utf-8');
  res.setHeader('Cache-Control', 'public, s-maxage=3600, stale-while-revalidate=86400');
  return res.status(200).send(xml);
}

export default async function handler(req, res) {
  try {
    const [players, tierRows, historyRows] = await Promise.all([
      allRows('players', 'id,uid', 'uid'),
      allRows('player_tiers', 'player_id', 'player_id'),
      allRows('tier_history', 'player_id,changed_at', 'changed_at.desc').catch(() => []),
    ]);

    const withTier = new Set((tierRows || []).map(t => String(t.player_id)));

    // tier_history ถูกเรียงจากใหม่ไปเก่า: ครั้งแรกที่เจอผู้เล่น = lastmod ล่าสุด
    const lastmodByPlayer = new Map();
    for (const h of historyRows || []) {
      const pid = String(h.player_id);
      if (!lastmodByPlayer.has(pid)) lastmodByPlayer.set(pid, h.changed_at);
    }

    const urls = [
      { loc: `${SITE}/` },
      { loc: `${SITE}/rankings` },
    ];
    const seen = new Set(urls.map(u => u.loc));

    for (const p of players || []) {
      const uid = String(p.uid ?? '');
      if (!/^\d{1,20}$/.test(uid)) continue;
      if (!withTier.has(String(p.id))) continue;
      const loc = `${SITE}/p/${encodeURIComponent(uid)}`;
      if (seen.has(loc)) continue; // กัน UID ซ้ำ
      seen.add(loc);
      urls.push({ loc, lastmod: lastmodByPlayer.get(String(p.id)) });
    }

    const totalPages = Math.max(1, Math.ceil(urls.length / PER_FILE));
    const rawPage = req.query && req.query.page;
    const asked = rawPage != null && String(rawPage).trim() !== '';

    if (asked) {
      const page = Number(rawPage);
      if (!Number.isInteger(page) || page < 1 || page > totalPages) {
        return res.redirect(301, `${SITE}/sitemap.xml`);
      }
      const chunk = urls.slice((page - 1) * PER_FILE, page * PER_FILE);
      return sendXml(res, urlset(chunk));
    }

    if (totalPages === 1) return sendXml(res, urlset(urls));
    return sendXml(res, sitemapIndex(totalPages));
  } catch (e) {
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    return res.status(502).send('sitemap unavailable');
  }
}
