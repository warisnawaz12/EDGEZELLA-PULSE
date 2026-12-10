import { MANUAL_EVENTS } from "./manual-news.js";

const FF_WEEKLY_JSON = "https://nfs.faireconomy.media/ff_calendar_thisweek.json";
const DAY = 24 * 60 * 60 * 1000;

function validDate(value) {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}

function normalizeImpact(value) {
  const impact = String(value || "").toLowerCase();
  if (impact === "high") return "HIGH";
  if (impact === "medium") return "MED";
  if (impact === "low") return "LOW";
  return null;
}

function normalizeForexFactoryEvent(event) {
  const utcIso = event?.date ? new Date(event.date).toISOString() : null;
  const impact = normalizeImpact(event?.impact);
  if (!utcIso || !impact || !event?.title || !event?.country) return null;

  return {
    id: `ff-${event.country}-${utcIso}-${event.title}`,
    utcIso,
    curr: String(event.country).toUpperCase(),
    title: String(event.title),
    impact,
    source: "Forex Factory",
    sourceType: "forexfactory",
    major: false,
    actual: "-",
    fcst: event.forecast || "-",
    prev: event.previous || "-",
    impactReason: "Original Forex Factory impact label",
    url: "https://www.forexfactory.com/calendar"
  };
}

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  // Forex Factory's own weekly export should not be requested on every 2-minute UI refresh.
  res.setHeader("Cache-Control", "public, s-maxage=1800, stale-while-revalidate=3600");

  if (req.method === "OPTIONS") return res.status(200).end();
  if (req.method !== "GET") {
    return res.status(405).json({ ok: false, error: "Method not allowed" });
  }

  const now = new Date();
  const defaultFrom = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const defaultTo = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 4, 1));
  const fromDate = validDate(req.query?.from) ? new Date(req.query.from) : defaultFrom;
  const toDate = validDate(req.query?.to) ? new Date(req.query.to) : defaultTo;

  if (toDate <= fromDate || toDate - fromDate > 125 * DAY) {
    return res.status(400).json({ ok: false, error: "Invalid date range (maximum four months)" });
  }

  const fromMs = fromDate.getTime();
  const toMs = toDate.getTime();
  const inRange = event => {
    const timestamp = Date.parse(event.utcIso);
    return Number.isFinite(timestamp) && timestamp >= fromMs && timestamp < toMs;
  };

  let forexFactoryEvents = [];
  let forexFactoryUpdated = false;
  let feedError = null;

  try {
    const response = await fetch(FF_WEEKLY_JSON, {
      headers: { "Accept": "application/json" },
      signal: AbortSignal.timeout(9000)
    });
    if (!response.ok) throw new Error(`Forex Factory weekly export returned HTTP ${response.status}`);
    const raw = await response.json();
    if (!Array.isArray(raw)) throw new Error("Forex Factory weekly export format was not an event array");

    forexFactoryEvents = raw
      .map(normalizeForexFactoryEvent)
      .filter(Boolean)
      .filter(inRange);
    forexFactoryUpdated = true;
  } catch (error) {
    feedError = error?.message || "Forex Factory feed unavailable";
  }

  // Keep future scheduled placeholders until Forex Factory publishes their week.
  // Where the current weekly export exists, it always takes precedence.
  const manualEvents = MANUAL_EVENTS
    .filter(inRange)
    .map(event => ({
      ...event,
      source: event.source || "Manually scheduled",
      sourceType: "manual",
      actual: event.actual || "-",
      fcst: event.fcst || "-",
      prev: event.prev || "-"
    }));

  const feedKeys = new Set(forexFactoryEvents.map(event =>
    `${event.curr}|${event.utcIso}|${event.title.toLowerCase()}`
  ));
  const events = [
    ...forexFactoryEvents,
    ...manualEvents.filter(event =>
      !feedKeys.has(`${event.curr}|${event.utcIso}|${event.title.toLowerCase()}`)
    )
  ].sort((a, b) => Date.parse(a.utcIso) - Date.parse(b.utcIso));

  return res.status(200).json({
    ok: true,
    source: forexFactoryUpdated
      ? "Forex Factory official weekly JSON export + manually scheduled future releases"
      : "Manually scheduled future releases (Forex Factory feed temporarily unavailable)",
    sourceUrl: FF_WEEKLY_JSON,
    forexFactoryUpdated,
    feedError,
    updatedAt: now.toISOString(),
    timezone: "UTC",
    displayTimezone: "Asia/Karachi",
    count: events.length,
    impactCounts: {
      high: events.filter(event => event.impact === "HIGH").length,
      medium: events.filter(event => event.impact === "MED").length,
      low: events.filter(event => event.impact === "LOW").length
    },
    events
  });
}
