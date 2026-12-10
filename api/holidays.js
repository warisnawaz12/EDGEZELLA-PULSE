export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Cache-Control", "s-maxage=900, stale-while-revalidate=1800");
  if (req.method === "OPTIONS") return res.status(200).end();
  if (req.method !== "GET") return res.status(405).json({ ok:false, error:"Method not allowed" });

  const EXNESS_URL = "https://get.exness.help/hc/en-us/articles/17923046759836-Holiday-trading-hours";
  const NASDAQ_URL = "https://www.nasdaq.com/market-activity/stock-market-holiday-schedule";
  const clean = (value = "") => value
    .replace(/<br\\s*\\/?\\s*>/gi, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;|&#160;/gi, " ")
    .replace(/&amp;/gi, "&").replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'").replace(/&ndash;|&#8211;/gi, "–")
    .replace(/&mdash;|&#8212;/gi, "—").replace(/\\s+/g, " ").trim();
  const parseExnessDate = (value = "") => {
    const m = value.match(/\\b(\\d{1,2})\\.(\\d{1,2})\\.(\\d{4})\\b/);
    return m ? `${m[3]}-${m[2].padStart(2,"0")}-${m[1].padStart(2,"0")}` : null;
  };
  const parseNasdaqDate = (value = "") => {
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? null : `${d.getUTCFullYear()}-${String(d.getUTCMonth()+1).padStart(2,"0")}-${String(d.getUTCDate()).padStart(2,"0")}`;
  };
  const parseRows = (html, source) => {
    const out = [];
    const tableRe = /<table\\b[^>]*>([\\s\\S]*?)<\\/table>/gi;
    let table;
    while ((table = tableRe.exec(html))) {
      const rows = [...table[1].matchAll(/<tr\\b[^>]*>([\\s\\S]*?)<\\/tr>/gi)];
      let carriedInstrument = "";
      for (const row of rows) {
        const cells = [...row[1].matchAll(/<t[dh]\\b[^>]*>([\\s\\S]*?)<\\/t[dh]>/gi)].map(x => clean(x[1]));
        if (cells.length < 2) continue;
        if (source === "exness") {
          const joined = cells.join(" | ");
          const actionIndex = cells.findIndex(x => /^(close|open)$/i.test(x));
          if (actionIndex >= 0) {
            if (cells[0] && !/^(instrument\\(s\\)|instrument|day)$/i.test(cells[0])) carriedInstrument = cells[0];
            const action = cells[actionIndex].toUpperCase();
            const dateCell = cells[actionIndex + 1] || "";
            const timeCell = cells[actionIndex + 2] || "";
            const date = parseExnessDate(dateCell);
            if (date && carriedInstrument) out.push({ instrument:carriedInstrument, action, date, timeUtc:timeCell, raw:joined });
          }
        } else {
          const dateCell = cells.find(x => /(?:January|February|March|April|May|June|July|August|September|October|November|December)\\s+\\d{1,2},?\\s+\\d{4}/i.test(x));
          if (!dateCell) continue;
          const date = parseNasdaqDate(dateCell);
          if (!date) continue;
          const label = cells[0] || "US market date";
          const statusText = cells.slice(2).join(" ");
          const early = /early|1:00\\s*p\\.?m/i.test(statusText) || /early close/i.test(label);
          out.push({ date, name:label, status:early ? "EARLY CLOSE" : /closed/i.test(statusText) || /Christmas|Thanksgiving|Labor|Memorial|Independence|Juneteenth|New Year's|Martin Luther|Presidents|Good Friday/i.test(label) ? "CLOSED" : "NOTICE", closeEt:early ? "1:00 PM" : null });
        }
      }
    }
    return out;
  };

  const [exnessResult, nasdaqResult] = await Promise.allSettled([
    fetch(EXNESS_URL, { headers:{ "User-Agent":"Mozilla/5.0 EDGEZELLA-PULSE market calendar", "Accept":"text/html" }, signal:AbortSignal.timeout(12000) }),
    fetch(NASDAQ_URL, { headers:{ "User-Agent":"Mozilla/5.0 EDGEZELLA-PULSE market calendar", "Accept":"text/html" }, signal:AbortSignal.timeout(12000) })
  ]);
  const sources = {};
  let exnessChanges = [], exnessHolidayDates = [], exchangeHolidays = [];
  if (exnessResult.status === "fulfilled" && exnessResult.value.ok) {
    const html = await exnessResult.value.text();
    exnessChanges = parseRows(html, "exness");
    const text = clean(html);
    const dateMatches = [...text.matchAll(/([A-Za-z][A-Za-z’'() /,-]+?)\\s+(\\d{2}\\.\\d{2}\\.\\d{4})/g)];
    exnessHolidayDates = dateMatches.map(m => ({ name:m[1].trim(), date:parseExnessDate(m[2]) })).filter(x => x.date);
    const updated = text.match(/Updated\\s+([A-Za-z]+\\s+\\d{1,2},\\s+\\d{4}\\s+\\d{2}:\\d{2})/i);
    sources.exness = { status:"LIVE", url:EXNESS_URL, articleUpdated:updated ? updated[1] : null };
  } else {
    sources.exness = { status:"UNAVAILABLE", url:EXNESS_URL };
  }
  if (nasdaqResult.status === "fulfilled" && nasdaqResult.value.ok) {
    const html = await nasdaqResult.value.text();
    exchangeHolidays = parseRows(html, "nasdaq");
    sources.nasdaq = { status:exchangeHolidays.length ? "LIVE" : "UNAVAILABLE", url:NASDAQ_URL };
  } else {
    sources.nasdaq = { status:"UNAVAILABLE", url:NASDAQ_URL };
  }

  const deduped = [...new Map(exchangeHolidays.map(x => [x.date,x])).values()].sort((a,b)=>a.date.localeCompare(b.date));
  const now = new Date();
  return res.status(200).json({
    ok: true,
    updatedAt: now.toISOString(),
    timezone: "UTC",
    displayTimezone: "Asia/Karachi",
    sources,
    exchangeHolidays: deduped,
    exnessHolidayDates: [...new Map(exnessHolidayDates.map(x => [x.date,x])).values()].sort((a,b)=>a.date.localeCompare(b.date)),
    exnessChanges: exnessChanges.sort((a,b)=>a.date.localeCompare(b.date))
  });
}
