const hits = new Map();
function tooMany(ip, limit) {
  const now = Date.now();
  const list = (hits.get(ip) || []).filter(t => now - t < 60000);
  if (list.length >= limit) { hits.set(ip, list); return true; }
  list.push(now); hits.set(ip, list);
  if (hits.size > 5000) hits.clear();
  return false;
}
module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'method' });
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) return res.status(500).json({ error: 'no_key' });
  const code = process.env.ACCESS_CODE;
  if (code && String(req.headers['x-access-code'] || '') !== code) return res.status(401).json({ error: 'code' });
  const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'unknown';
  if (tooMany(ip, Number(process.env.PER_MIN) || 20)) return res.status(429).json({ error: 'rate' });
  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch (e) { body = {}; } }
  const prompt = body && body.prompt;
  if (typeof prompt !== 'string' || !prompt || prompt.length > 80000) return res.status(400).json({ error: 'bad_prompt' });
  try {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({ model: process.env.MODEL || 'claude-sonnet-5-5', max_tokens: Number(process.env.MAX_TOKENS) || 3000, messages: [{ role: 'user', content: prompt }] })
    });
    if (!r.ok) {
      const t = await r.text();
      console.error('anthropic error', r.status, t.slice(0, 500));
      if (/credit balance|spend limit|usage limit|billing/i.test(t)) return res.status(402).json({ error: 'credits' });
      if (r.status === 529 || r.status === 503) return res.status(503).json({ error: 'busy' });
      return res.status(r.status === 429 ? 429 : 502).json({ error: 'upstream', status: r.status });
    }
    const j = await r.json();
    const text = (j.content || []).filter(c => c.type === 'text').map(c => c.text).join('');
    return res.status(200).json({ text });
  } catch (e) {
    console.error('fetch failed', e);
    return res.status(502).json({ error: 'network' });
  }
};
