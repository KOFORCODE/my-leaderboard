// Top AVEN ELO — public read-only endpoint
// duel_elo.discord_id = players.discord_id (คอลัมน์นี้ anon อ่านไม่ได้ จึงอ่านฝั่งเซิร์ฟเวอร์ด้วย secret key)
export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'public, max-age=30');
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const SUPABASE_URL = process.env.SUPABASE_URL;
  const SUPABASE_SECRET_KEY = process.env.SUPABASE_SECRET_KEY;
  if (!SUPABASE_URL || !SUPABASE_SECRET_KEY) {
    return res.status(500).json({ error: 'ยังไม่ได้ตั้งค่า SUPABASE_URL / SUPABASE_SECRET_KEY' });
  }

  const headers = {
    apikey: SUPABASE_SECRET_KEY,
    Authorization: `Bearer ${SUPABASE_SECRET_KEY}`,
  };

  async function allRows(table, select) {
    const out = [];
    const size = 1000;
    for (let page = 0; page < 20; page++) {
      const r = await fetch(
        `${SUPABASE_URL}/rest/v1/${table}?select=${select}&limit=${size}&offset=${page * size}`,
        { headers }
      );
      if (!r.ok) throw new Error(`${table} ${r.status}`);
      const batch = await r.json();
      out.push(...batch);
      if (batch.length < size) break;
    }
    return out;
  }

  try {
    const [players, eloRows] = await Promise.all([
      allRows('players', 'id,discord_id'),
      allRows('duel_elo', 'discord_id,elo,updated_at'),
    ]);

    eloRows.sort((a, b) => String(b.updated_at || '').localeCompare(String(a.updated_at || '')));

    const playerIdByDiscord = new Map(
      players
        .filter((p) => p.discord_id !== null && p.discord_id !== undefined && p.discord_id !== '')
        .map((p) => [String(p.discord_id), String(p.id)])
    );

    const seen = new Set();
    const rows = [];
    for (const row of eloRows) {
      const playerId = playerIdByDiscord.get(String(row.discord_id));
      const elo = Number(row.elo);
      if (!playerId || !Number.isFinite(elo) || seen.has(playerId)) continue;
      seen.add(playerId);
      rows.push({ player_id: playerId, elo, updated_at: row.updated_at || null });
    }
    return res.status(200).json(rows);
  } catch (e) {
    return res.status(502).json({ error: 'โหลดข้อมูล ELO ไม่สำเร็จ' });
  }
}
