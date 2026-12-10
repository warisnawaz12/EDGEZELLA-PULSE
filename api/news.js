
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

  // Normalize TradingView's published importance formats without guessing from event names.
  // Current calendar payloads can expose importance as "low"/"medium"/"high"
  // and importanceLevel as -1/0/1. Numeric importance uses -1/0/1 (LOW/MEDIUM/HIGH); legacy 2 is accepted as HIGH.
  const isKnownMediumRelease = (title = "") => /\bGDP\s*3[- ]Month\s*Avg\b/i.test(title);
  const isKnownLowRelease = (ev) =>
    (String(ev.currency || "").toUpperCase() === "PEN" || String(ev.country || "").toUpperCase() === "PE") &&
    /interest rate decision|policy rate decision|central bank rate decision/i.test(ev.title || "");
  const isGlobalMajorCurrency = (ev) =>
    ["USD","EUR","GBP","JPY","CAD","AUD","CHF","NZD","CNY"].includes(String(ev.currency || "").toUpperCase());
  const isMajorHighImpact = (title = "") =>
    /(?:\bcore\s+)?(?:CPI\b|consumer price index|inflation rate)|\bPCE\b|personal consumption expenditures|non[- ]?farm payroll|nonfarm employment|employment situation|average hourly earnings|producer price index|\bPPI\b|retail sales|unemployment rate|initial jobless claims|ISM manufacturing PMI|GDP(?:\s+(?:q\/?q|y\/?y|growth|advance|preliminary))?|FOMC|federal funds rate|interest rate decision|policy rate decision|monetary policy decision|central bank rate decision|ECB rate decision|BoE rate decision|BoJ rate decision|RBA rate decision|BoC rate decision|SNB rate decision/i.test(title);
  const classifyImpact = (ev) => {
    if (isKnownLowRelease(ev)) return null;
    if (isKnownMediumRelease(ev.title)) return { impact:"MED", reason:"Known medium-tier release" };

    const label = String(ev.importance ?? "").trim().toLowerCase();
    if (label === "high") return { impact:"HIGH", reason:"TradingView calendar: high" };
    if (label === "medium" || label === "med") return { impact:"MED", reason:"TradingView calendar: medium" };
    if (label === "low") return null;

    if (ev.importanceLevel !== undefined && ev.importanceLevel !== null && ev.importanceLevel !== "") {
      const level = Number(ev.importanceLevel);
      if (level === 1) return { impact:"HIGH", reason:"TradingView calendar importance level: high" };
      if (level === 0) return { impact:"MED", reason:"TradingView calendar importance level: medium" };
      return null;
    }

    if (ev.importance !== undefined && ev.importance !== null && ev.importance !== "" &&
        Number.isFinite(Number(ev.importance))) {
      const level = Number(ev.importance);
      if (level === 1 || level === 2) return { impact:"HIGH", reason:"TradingView calendar numeric importance: high" };
      if (level === 0) return { impact:"MED", reason:"TradingView calendar numeric importance: medium" };
      return null; // -1 is LOW; unknown numeric values are not promoted.
    }
    // Low, missing, malformed, or unknown importance is never promoted.
    return null;
  };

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
      countries: "US,EU,GB,CA,JP,AU,NZ,CH,CN,IN,KR,SG,ZA,BR,MX,TR,ID,SA,DE,FR,IT,ES,NL,SE,NO,DK,PL,CZ,HU,RO,IL,TH,MY,PH,TW,HK,AE,CL,CO,PE"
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
      .map((ev) => ({ ev, classification: classifyImpact(ev) }))
      .filter((item) => item.classification !== null)
      .map(({ ev, classification }) => ({
        id: String(ev.id || `${ev.date}-${ev.title}`),
        utcIso: new Date(ev.date).toISOString(),
        country: ev.country || null,
        curr: ev.currency || ({
          US: "USD", EU: "EUR", GB: "GBP", CA: "CAD", JP: "JPY", AU: "AUD", NZ: "NZD", CH: "CHF",
          CN: "CNY", IN: "INR", KR: "KRW", SG: "SGD", ZA: "ZAR", BR: "BRL", MX: "MXN", TR: "TRY",
          ID: "IDR", SA: "SAR", DE: "EUR", FR: "EUR", IT: "EUR", ES: "EUR", NL: "EUR", SE: "SEK",
          NO: "NOK", DK: "DKK", PL: "PLN", CZ: "CZK", HU: "HUF", RO: "RON", IL: "ILS", TH: "THB",
          MY: "MYR", PH: "PHP", TW: "TWD", HK: "HKD", AE: "AED", CL: "CLP", CO: "COP", PE: "PEN"
        }[ev.country] || ev.country || "OTHER"),
        impact: classification.impact,
        impactReason: classification.reason,
        sourceImportance: ev.importance ?? ev.importanceLevel ?? null,
        major: classification.impact === "HIGH" && isGlobalMajorCurrency(ev) && isMajorHighImpact(ev.title),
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
