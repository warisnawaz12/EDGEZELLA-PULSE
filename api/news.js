import { MANUAL_EVENTS } from "./manual-news.js";

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Cache-Control", "public, s-maxage=300, stale-while-revalidate=600");

  if (req.method === "OPTIONS") return res.status(200).end();
  if (req.method !== "GET") {
    return res.status(405).json({ ok: false, error: "Method not allowed" });
  }

  const now = new Date();
  const validDate = value => value && !Number.isNaN(Date.parse(value));
  const fromDate = validDate(req.query?.from)
    ? new Date(req.query.from)
    : new Date("2026-12-11T00:00:00.000Z");
  const toDate = validDate(req.query?.to)
    ? new Date(req.query.to)
    : new Date("2027-04-01T00:00:00.000Z");

  if (toDate <= fromDate || toDate - fromDate > 100 * 24 * 60 * 60 * 1000) {
    return res.status(400).json({ ok: false, error: "Invalid date range" });
  }

  const events = MANUAL_EVENTS
    .filter(event => {
      const time = Date.parse(event.utcIso);
      return Number.isFinite(time) && time >= fromDate.getTime() && time <= toDate.getTime();
    })
    .map(event => ({
      ...event,
      actual: "-",
      fcst: "-",
      prev: "-"
    }))
    .sort((a, b) => Date.parse(a.utcIso) - Date.parse(b.utcIso));

  return res.status(200).json({
    ok: true,
    source: "Manually verified official release schedules",
    scheduleWindow: { from: "2026-12-11", to: "2027-03-31" },
    updatedAt: now.toISOString(),
    timezone: "UTC",
    displayTimezone: "Asia/Karachi",
    count: events.length,
    impactCounts: {
      high: events.filter(event => event.impact === "HIGH").length,
      medium: events.filter(event => event.impact === "MED").length
    },
    events
  });
}
