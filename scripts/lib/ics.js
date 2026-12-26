// Turns the text of a calendar feed into plain events for the app: repeats
// expanded, cancelled dates skipped, times moved into the user's own zone.
// No network and no Firestore in here.

import { createHash } from "node:crypto";
import ICAL from "ical.js";

const MAX_EVENTS = 400;       // per calendar, soonest first
const MAX_STEPS = 20000;      // per repeating event: daily for 50 years
const DAY = 86400000;

export const validZone = (zone) => {
  try { return typeof zone === "string" && !!new Intl.DateTimeFormat("en-US", { timeZone: zone }); } catch { return false; }
};

// The wall-clock date and time of an instant in a zone.
function wall(ms, zone) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { dateKey: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}

const pad = (n) => String(n).padStart(2, "0");
const keyOf = (t) => `${t.year}-${pad(t.month)}-${pad(t.day)}`;

function wallTime(time, zone) {
  if (time.zone && time.zone !== ICAL.Timezone.localTimezone) return wall(time.toUnixTime() * 1000, zone);
  // No zone given means "whatever time it is where you are". A named zone the
  // file didn't describe is looked up in Node's own list.
  const named = time.timezone && time.timezone !== "floating" ? time.timezone : null;
  if (!named || !validZone(named)) return { dateKey: keyOf(time), time: `${pad(time.hour)}:${pad(time.minute)}` };
  const asUtc = Date.UTC(time.year, time.month - 1, time.day, time.hour, time.minute);
  const offsetAt = (ms) => { const w = wall(ms, named); return Date.parse(`${w.dateKey}T${w.time}:00Z`) - ms; };
  let ms = asUtc - offsetAt(asUtc);
  ms = asUtc - offsetAt(ms); // again, in case the first guess crossed a clock change
  return wall(ms, zone);
}

function toFields(item, start, end, externalUid, repeats, zone) {
  const title = String(item.summary || "").replace(/\s+/g, " ").trim().slice(0, 200) || "Busy";
  if (start.isDate) {
    // An all-day event's end is the day after its last day.
    const last = end.clone();
    if (end.compare(start) > 0) last.adjust(-1, 0, 0, 0);
    return { externalUid, title, allDay: true, dateKey: keyOf(start), endDateKey: keyOf(last), startTime: null, endTime: null, recurring: repeats };
  }
  const from = wallTime(start, zone);
  let to = wallTime(end, zone);
  // Ending at midnight isn't an event on the next day.
  if (to.time === "00:00" && to.dateKey > from.dateKey) to = { dateKey: new Date(Date.parse(`${to.dateKey}T00:00:00Z`) - DAY).toISOString().slice(0, 10), time: "23:59" };
  if (to.dateKey < from.dateKey) to = from;
  return { externalUid, title, allDay: false, dateKey: from.dateKey, endDateKey: to.dateKey, startTime: from.time, endTime: to.time, recurring: repeats };
}

export function readCalendar(text, { from, to, zone }) {
  const root = new ICAL.Component(ICAL.parse(text));
  if (root.name !== "vcalendar") throw new Error("not a calendar");
  const cancelled = (c) => String(c.getFirstPropertyValue("status") || "").toUpperCase() === "CANCELLED";
  const parts = root.getAllSubcomponents("vevent").filter((c) => c.hasProperty("dtstart") && c.hasProperty("uid"));
  const masters = new Map();
  const changed = [];
  const singles = [];
  for (const c of parts) {
    if (c.hasProperty("recurrence-id")) changed.push(c);
    else if (c.hasProperty("rrule") || c.hasProperty("rdate")) { if (!cancelled(c)) masters.set(c.getFirstPropertyValue("uid"), new ICAL.Event(c, { strictExceptions: true, exceptions: [] })); }
    else if (!cancelled(c)) singles.push([new ICAL.Event(c), String(c.getFirstPropertyValue("uid"))]);
  }
  for (const c of changed) {
    const uid = c.getFirstPropertyValue("uid");
    if (masters.has(uid)) masters.get(uid).relateException(new ICAL.Event(c));
    else if (!cancelled(c)) singles.push([new ICAL.Event(c), `${uid}_${c.getFirstPropertyValue("recurrence-id")}`]);
  }

  const out = new Map();
  const add = (e) => { if (e.endDateKey >= from && e.dateKey <= to) out.set(e.externalUid, e); };
  for (const [event, uid] of singles) add(toFields(event, event.startDate, event.endDate, uid, false, zone));
  for (const [uid, event] of masters) {
    const dates = event.iterator();
    for (let i = 0, next = dates.next(); next && i < MAX_STEPS; i++, next = dates.next()) {
      if (keyOf(next) > to) break;
      // Cheap skip for years of past repeats, unless that date was changed.
      const id = next.toString();
      if (keyOf(next) < from && !event.exceptions[id] && event.duration.toSeconds() < DAY / 1000) continue;
      const { item, startDate, endDate } = event.getOccurrenceDetails(next);
      if (!cancelled(item.component)) add(toFields(item, startDate, endDate, `${uid}_${id}`, true, zone));
    }
  }
  return [...out.values()].sort((a, b) => a.dateKey.localeCompare(b.dateKey) || (a.startTime || "").localeCompare(b.startTime || "")).slice(0, MAX_EVENTS);
}

export const fingerprint = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 32);
