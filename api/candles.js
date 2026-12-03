export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  if (req.method === 'OPTIONS') return res.status(200).end();

  const { symbol = 'GC=F', interval = '1h', range = '10d' } = req.query || {};
  const allowedSym = /^[A-Za-z0-9=._^-]{1,20}$/;
  const allowedInt = /^(1m|2m|5m|15m|30m|60m|1h|1d|1wk)$/;
  const allowedRng = /^(1d|2d|5d|10d|1mo|3mo|4mo|6mo|1y)$/;

  if (!allowedSym.test(symbol) || !allowedInt.test(interval) || !allowedRng.test(range)) {
    return res.status(400).json({ error: 'Invalid query parameters' });
  }

  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=${range}&interval=${interval}`;
  try {
    const upstream = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        'Accept': 'application/json'
      }
    });
    if (!upstream.ok) {
      return res.status(upstream.status).json({ error: 'Upstream error' });
    }
    const data = await upstream.json();
    res.setHeader('Cache-Control', 's-maxage=30, stale-while-revalidate=60');
    return res.status(200).json(data);
  } catch (err) {
    return res.status(502).json({ error: 'Fetch failed' });
  }
}
