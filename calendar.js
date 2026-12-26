// Pure calendar logic: no DOM, no Firebase, no network — date and color
// helpers only (same separation as gym.js/nutrition.js). Imported calendars
// are read by scripts/sync-calendars.js, not by the browser.

export const DEFAULT_EVENT_COLOR = "#3fae6a";
export const DEFAULT_FEED_COLOR = "#4f8ef7";
export const GYM_EVENT_COLOR = "#c77dff";

export function dateKeyFor(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

// A webcal:// link is just an https:// ics feed with a different scheme —
// calendar apps treat it specially (open-in-app), browsers/fetch don't.
export function normalizeFeedUrl(url) {
  return url.trim().replace(/^webcal:\/\//i, "https://");
}

function parseDateKey(key) {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(y, m - 1, d);
}

// Expands a repeat pattern into the list of dateKeys it covers (inclusive),
// for building one event doc per occurrence rather than making a user add
// a recurring work shift or class one day at a time. "weekly"/"monthly"
// recur on the same weekday / day-of-month as startDateKey. Capped at
// maxOccurrences so a mistaken multi-year range can't create thousands of
// documents.
export function generateRecurrenceDates(startDateKey, pattern, untilDateKey, maxOccurrences = 366) {
  if (!pattern || pattern === "none") return [startDateKey];
  const start = parseDateKey(startDateKey);
  const until = parseDateKey(untilDateKey);
  const dates = [];
  const cur = new Date(start);
  while (cur <= until && dates.length < maxOccurrences) {
    const dow = cur.getDay();
    const include =
      pattern === "daily" ||
      (pattern === "weekday" && dow >= 1 && dow <= 5) ||
      (pattern === "weekend" && (dow === 0 || dow === 6)) ||
      (pattern === "weekly" && dow === start.getDay()) ||
      (pattern === "monthly" && cur.getDate() === start.getDate()) ||
      (pattern === "yearly" && cur.getDate() === start.getDate() && cur.getMonth() === start.getMonth());
    if (include) dates.push(dateKeyFor(cur));
    cur.setDate(cur.getDate() + 1);
  }
  return dates;
}

// Does this event occupy the given day? Multi-day events (start/end keys
// differing) span every date in between, inclusive.
export function occursOnDate(event, dateKey) {
  const endKey = event.endDateKey || event.dateKey;
  return dateKey >= event.dateKey && dateKey <= endKey;
}

// "Expired" means: the event's whole span is before today, or it ends
// earlier today (by clock time, for timed events only — an all-day event
// isn't "expired" until the calendar moves past its date entirely, handled
// by the first check since endDateKey < today covers that).
export function isEventExpired(event, nowDate = new Date()) {
  const todayKey = dateKeyFor(nowDate);
  const endKey = event.endDateKey || event.dateKey;
  if (endKey < todayKey) return true;
  if (endKey > todayKey) return false;
  if (event.allDay || !event.endTime) return false;
  const [hh, mm] = event.endTime.split(":").map(Number);
  const eventEnd = new Date(nowDate.getFullYear(), nowDate.getMonth(), nowDate.getDate(), hh, mm, 0, 0);
  return nowDate > eventEnd;
}
