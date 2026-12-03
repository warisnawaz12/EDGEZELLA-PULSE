export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  if (req.method === 'OPTIONS') return res.status(200).end();

  const now = new Date();
  const fromDate = new Date(now.getTime() - 36 * 3600 * 1000).toISOString();
  const toDate = new Date(now.getTime() + 21 * 24 * 3600 * 1000).toISOString();

  const fmtVal = (val, unit, scale) => {
    if (val === null || val === undefined || val === '') return '-';
    const s = scale && scale !== '1' ? scale : '';
    const u = unit || '';
    return `${val}${s}${u}`;
  };

  // Source 1: TradingView Official Economic Calendar API
  try {
    const tvUrl = `https://economic-calendar.tradingview.com/events?from=${encodeURIComponent(fromDate)}&to=${encodeURIComponent(toDate)}&countries=US,EU,GB,CA,JP,AU`;
    const r = await fetch(tvUrl, {
      headers: {
        'Origin': 'https://www.tradingview.com',
        'Referer': 'https://www.tradingview.com/',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        'Accept': 'application/json'
      }
    });
    if (r.ok) {
      const json = await r.json();
      const rows = Array.isArray(json?.result) ? json.result : [];
      if (rows.length > 0) {
        const events = rows
          .filter(ev => ev.importance >= 0) // Medium (0) & High (1)
          .map(ev => ({
            id: ev.id,
            utcIso: ev.date,
            curr: ev.currency || (ev.country === 'US' ? 'USD' : ev.country === 'EU' ? 'EUR' : ev.country === 'GB' ? 'GBP' : ev.country),
            impact: ev.importance === 1 ? 'HIGH' : 'MED',
            title: ev.title || 'Economic Event',
            actual: fmtVal(ev.actual, ev.unit, ev.scale),
            fcst: fmtVal(ev.forecast, ev.unit, ev.scale),
            prev: fmtVal(ev.previous, ev.unit, ev.scale),
            rawActual: ev.actual,
            rawFcst: ev.forecast,
            rawPrev: ev.previous
          }))
          .sort((a, b) => new Date(a.utcIso) - new Date(b.utcIso));

        res.setHeader('Cache-Control', 's-maxage=20, stale-while-revalidate=40');
        return res.status(200).json({ ok: true, source: 'TradingView Official Calendar', updatedAt: now.toISOString(), events });
      }
    }
  } catch (e) {}

  // Source 2: ForexFactory Official Weekly JSON Fallback
  try {
    const ffRes = await fetch('https://nfs.faireconomy.media/ff_calendar_thisweek.json', {
      headers: { 'User-Agent': 'Mozilla/5.0' }
    });
    if (ffRes.ok) {
      const ffRows = await ffRes.json();
      if (Array.isArray(ffRows) && ffRows.length > 0) {
        const events = ffRows
          .filter(ev => ev.impact === 'High' || ev.impact === 'Medium')
          .map((ev, idx) => ({
            id: `ff-${idx}`,
            utcIso: ev.date,
            curr: ev.country,
            impact: ev.impact === 'High' ? 'HIGH' : 'MED',
            title: ev.title,
            actual: ev.actual || '-',
            fcst: ev.forecast || '-',
            prev: ev.previous || '-'
          }))
          .sort((a, b) => new Date(a.utcIso) - new Date(b.utcIso));

        res.setHeader('Cache-Control', 's-maxage=20, stale-while-revalidate=40');
        return res.status(200).json({ ok: true, source: 'ForexFactory Live Feed', updatedAt: now.toISOString(), events });
      }
    }
  } catch (e) {}

  return res.status(502).json({ ok: false, error: 'Live calendar feeds temporarily unavailable' });
}
