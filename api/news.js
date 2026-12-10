
export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Cache-Control", "s-maxage=60, stale-while-revalidate=120");

  if (req.method === "OPTIONS") {
    return res.status(200).end();
  }

  if (req.method !== "GET") {
    return res.status(405).json({
      ok: false,
      error: "Method not allowed"
    });
  }

  const now = new Date();

  const from = req.query?.from;
  const to = req.query?.to;

  const validDate = (value) =>
    value && !Number.isNaN(Date.parse(value));

  const fromDate = validDate(from)
    ? new Date(from)
    : new Date(now.getTime() - 36 * 60 * 60 * 1000);

  const toDate = validDate(to)
    ? new Date(to)
    : new Date(now.getTime() + 21 * 24 * 60 * 60 * 1000);

  if (toDate <= fromDate ||
      toDate - fromDate > 100 * 24 * 60 * 60 * 1000) {
    return res.status(400).json({
      ok: false,
      error: "Invalid date range"
    });
  }

  // TradingView's importance labels can differ from Forex Factory on major releases.
  // Keep source HIGH ratings and promote widely recognized market-moving releases.
  const isMajorHighImpact = (title = "") => /(?:\bcore\s+)?(?:CPI\b|consumer price(?: index)?|inflation rate)|\bPCE\b|personal consumption expenditures|non[- ]?farm payroll|nonfarm employment|employment situation|employment change|average hourly earnings|producer price(?: index)?|\bPPI\b|retail sales|unemployment rate|initial jobless claims|ISM manufacturing PMI|FOMC|federal funds rate|interest rate decision|policy rate decision|monetary policy decision|central bank rate decision/i.test(title);
  const isKnownMediumRelease = (title = "") => /\bGDP\s*3[- ]Month\s*Avg\b/i.test(title);

  const formatValue = (value, unit, scale) => {
    if (value === null || value === undefined || value === "") {
      return "-";
    }

    return `${value}${scale && scale !== "1" ? scale : ""}${unit || ""}`;
  };

  try {
    const params = new URLSearchParams({
      from: fromDate.toISOString(),
      to: toDate.toISOString(),
      countries: "US,EU,GB,CA,JP,AU,NZ,CH,CN,IN,KR,SG,ZA,BR,MX,TR,ID,SA,DE,FR,IT,ES,NL,SE,NO,DK"
    });

    const response = await fetch(
      `https://economic-calendar.tradingview.com/events?${params}`,
      {
        headers: {
          "Origin": "https://www.tradingview.com",
          "Referer": "https://www.tradingview.com/",
          "Accept": "application/json"
        },
        signal: AbortSignal.timeout(10000)
      }
    );

    if (!response.ok) {
      throw new Error(`Calendar source returned ${response.status}`);
    }

    const data = await response.json();

    if (!Array.isArray(data?.result)) {
      throw new Error("Invalid calendar response");
    }

    const events = data.result
      .filter((ev) => ev.date && ev.title && Number.isFinite(Date.parse(ev.date)))
      // TradingView importance: 0 = low, 1 = medium, 2 = high.
      .filter((ev) => isKnownMediumRelease(ev.title) || Number(ev.importance) >= 1 || isMajorHighImpact(ev.title))
      .map((ev) => ({
        id: String(ev.id || `${ev.date}-${ev.title}`),
        utcIso: new Date(ev.date).toISOString(),
        curr: ev.currency || ({
          US: "USD",
          EU: "EUR",
          GB: "GBP",
          CA: "CAD",
          JP: "JPY",
          AU: "AUD",
          NZ: "NZD",
          CH: "CHF"
        }[ev.country] || ev.country || "OTHER"),
        impact: isKnownMediumRelease(ev.title) ? "MED" : (Number(ev.importance) >= 2 || isMajorHighImpact(ev.title)) ? "HIGH" : "MED",
        title: ev.title,
        actual: formatValue(ev.actual, ev.unit, ev.scale),
        fcst: formatValue(ev.forecast, ev.unit, ev.scale),
        prev: formatValue(ev.previous, ev.unit, ev.scale),
        rawActual: ev.actual ?? null,
        rawFcst: ev.forecast ?? null,
        rawPrev: ev.previous ?? null
      }))
      .sort((a, b) =>
        new Date(a.utcIso) - new Date(b.utcIso)
      );

    return res.status(200).json({
      ok: true,
      source: "TradingView Economic Calendar",
      updatedAt: new Date().toISOString(),
      timezone: "UTC",
      displayTimezone: "Asia/Karachi",
      count: events.length,
      impactCounts: { high: events.filter((event) => event.impact === "HIGH").length, medium: events.filter((event) => event.impact === "MED").length },
      events
    });

  } catch (error) {
    return res.status(502).json({
      ok: false,
      source: "TradingView Economic Calendar",
      error: "Live economic calendar is temporarily unavailable",
      updatedAt: new Date().toISOString()
    });
  }
}
