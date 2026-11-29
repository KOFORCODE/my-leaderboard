// api/sitemap.js
// sitemap.xml แบบ dynamic — ไล่ทุกผู้เล่นในระบบเป็นหน้า /p/<uid>
// (แทน sitemap.xml แบบไฟล์นิ่งที่มีแค่หน้าแรก)

import { SITE } from './_seo.js';

const SUPABASE_URL = process.env.SUPABASE_URL || 'https://qfdtnfhcdxucckxakrgu.supabase.co';
const SUPABASE_KEY = process.env.SUPABASE_ANON || 'sb_publishable_XGA4PQ3GY1LpEmSSRTyONg_2ogqR06G';

async function sb(path) {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` },
  });
  if (!r.ok) throw new Error(`Supabase ${r.status}`);
  return r.json();
}

export default async function handler(req, res) {
  try {
    const [players, lastChange] = await Promise.all([
      sb('players?select=uid&uid=not.is.null&order=name&limit=5000'),
      sb('tier_history?select=changed_at&order=changed_at.desc&limit=1').catch(() => []),
    ]);

    const lastmod = lastChange?.[0]?.changed_at ? String(lastChange[0].changed_at).slice(0, 10) : null;

    const urls = [];
    urls.push(`<url><loc>${SITE}/</loc>${lastmod ? `<lastmod>${lastmod}</lastmod>` : ''}<changefreq>daily</changefreq><priority>1.0</priority></url>`);
    urls.push(`<url><loc>${SITE}/rankings</loc>${lastmod ? `<lastmod>${lastmod}</lastmod>` : ''}<changefreq>daily</changefreq><priority>0.9</priority></url>`);

    for (const p of players) {
      if (!p.uid || !/^\d{1,20}$/.test(String(p.uid))) continue;
      urls.push(`<url><loc>${SITE}/p/${encodeURIComponent(p.uid)}</loc>${lastmod ? `<lastmod>${lastmod}</lastmod>` : ''}<changefreq>weekly</changefreq><priority>0.7</priority></url>`);
    }

    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.join('\n')}
</urlset>`;

    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Cache-Control', 'public, s-maxage=3600, stale-while-revalidate=86400');
    return res.status(200).send(xml);
  } catch (e) {
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    return res.status(502).send('sitemap unavailable');
  }
}
