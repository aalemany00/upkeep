// Apple Health → Upkeep. An iPhone shortcut sends plain text (see the setup
// steps in Settings); this turns it into entries and decides what to save.
// Pure functions: no DOM, no Firebase.
//
// steps, one line a day:            date | number
// sleep, one line a Health record:  kind | start | end

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const HOUR = 3600000;
const round = (n, places = 0) => Math.round(n * 10 ** places) / 10 ** places;
const pad = (n) => String(n).padStart(2, "0");
const keyOf = (wall) => new Date(wall).toISOString().slice(0, 10);
const clockOf = (wall) => new Date(wall).toISOString().slice(11, 16);

// Shortcuts writes dates as ISO 8601 or the way the phone shows them ("Dec 25,
// 2026 at 11:00 PM"), depending on one setting, so both work.
// → what the clock said, as if it were UTC. The phone's own time is what
// matters here, wherever Upkeep happens to be open.
export function readDate(text) {
  const t = String(text ?? "").replace(/[\u00a0\u202f\u2009]/g, " ").trim();
  let m = t.match(/^(\d{4})-(\d\d)-(\d\d)(?:[T ](\d\d):(\d\d))?/);
  if (m) return Date.UTC(+m[1], m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0));
  let y, mo, d;
  if ((m = t.match(/([A-Za-z]{3})[a-z]*\.? (\d{1,2}),? (\d{4})/))) { y = +m[3]; mo = MONTHS.indexOf(m[1].toLowerCase()); d = +m[2]; }
  else if ((m = t.match(/(\d{1,2}) ([A-Za-z]{3})[a-z]*\.?,? (\d{4})/))) { y = +m[3]; mo = MONTHS.indexOf(m[2].toLowerCase()); d = +m[1]; }
  else if ((m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})/))) { y = +m[3] < 100 ? 2000 + +m[3] : +m[3]; mo = +m[1] - 1; d = +m[2]; }
  else return NaN;
  if (mo < 0) return NaN;
  const c = t.match(/(\d{1,2}):(\d\d)(?::\d\d)? ?([AaPp])?/);
  let h = c ? +c[1] : 0;
  if (c?.[3]) h = (h % 12) + (/p/i.test(c[3]) ? 12 : 0);
  return Date.UTC(y, mo, d, h, c ? +c[2] : 0);
}

const lines = (text) => String(text ?? "").split(/\r?\n/).map((l) => l.split("|").map((p) => p.trim())).filter((p) => p.length > 1);

// "The last 7 days" starts part-way through a day, so the oldest one is
// always incomplete. Left out, unless it's all there is.
const dropOldest = (rows) => (rows.length > 1 ? rows.sort((a, b) => a.dateKey.localeCompare(b.dateKey)).slice(1) : rows);

export function readSteps(text) {
  const days = new Map();
  for (const [date, count] of lines(text)) {
    const at = readDate(date), n = Number((count.match(/[\d.,]+/)?.[0] || "").replace(/,/g, ""));
    if (Number.isFinite(at) && n >= 0 && n < 200000) days.set(keyOf(at), round(n));
  }
  return dropOldest([...days].map(([dateKey, steps]) => ({ dateKey, steps }))).filter((d) => d.steps > 0)
    .map((d) => ({ id: `health-steps-${d.dateKey}`, type: "activity", dateKey: d.dateKey, time: "12:00", fields: { steps: d.steps } }));
}

// Overlapping records (two apps, or stages inside one long block) count once.
function merge(spans, gap = 0) {
  const out = [];
  for (const s of [...spans].sort((a, b) => a.from - b.from)) {
    const last = out[out.length - 1];
    if (last && s.from <= last.to + gap) last.to = Math.max(last.to, s.to);
    else out.push({ ...s });
  }
  return out;
}
const total = (spans) => spans.reduce((sum, s) => sum + s.to - s.from, 0);
const inside = (spans, w) => spans.map((s) => ({ from: Math.max(s.from, w.from), to: Math.min(s.to, w.to) })).filter((s) => s.to > s.from);

export function readSleep(text) {
  const spans = { asleep: [], awake: [], bed: [] };
  for (const [kind, start, end] of lines(text)) {
    const from = readDate(start), to = readDate(end);
    if (!(to > from) || to - from > 24 * HOUR) continue;
    spans[/awake/i.test(kind) ? "awake" : /bed/i.test(kind) ? "bed" : "asleep"].push({ from, to });
  }
  const asleep = merge(spans.asleep), awake = merge(spans.awake), bed = merge(spans.bed);
  const nights = new Map(); // the longest stretch ending on each day; naps lose
  for (const w of merge([...asleep, ...(asleep.length ? [] : bed)], 2 * HOUR)) {
    const slept = inside(asleep.length ? asleep : bed, w);
    // Time awake is only taken off where a record says "asleep" over it.
    const lost = slept.reduce((sum, s) => sum + total(inside(awake, s)), 0);
    const hours = round((total(slept) - lost) / HOUR, 2);
    const dateKey = keyOf(w.to);
    if (hours > 0 && hours <= 24 && !(nights.get(dateKey)?.fields.hours >= hours)) nights.set(dateKey, { id: `health-sleep-${dateKey}`, type: "sleep", dateKey, time: clockOf(w.to), fields: { hours, bedtime: clockOf(w.from), wake: clockOf(w.to) } });
  }
  return dropOldest([...nights.values()]);
}

// What to write and delete. What the person logged themselves wins, then
// Apple Health, then Garmin. `skip`: entries they deleted.
export function planHealth(incoming, existing, skip = []) {
  const writes = [], deletes = [];
  for (const h of incoming) {
    const sameDay = existing.filter((e) => e.type === h.type && e.dateKey === h.dateKey);
    const old = sameDay.find((e) => e.id === h.id);
    if (sameDay.some((e) => e.source !== "apple" && e.source !== "garmin")) { if (old) deletes.push(h.id); continue; }
    if (skip.includes(h.id)) continue;
    deletes.push(...sameDay.filter((e) => e.source === "garmin").map((e) => e.id));
    const fields = { type: h.type, dateKey: h.dateKey, source: "apple", ...h.fields };
    if (!old || Object.entries(fields).some(([k, v]) => old[k] !== v)) writes.push({ id: h.id, time: h.time, fields });
  }
  return { writes, deletes };
}
