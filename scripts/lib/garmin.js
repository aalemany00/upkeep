// Turns Garmin's answers into Upkeep entries and decides what to write. No
// network or database in here, so it can be checked with plain sample data.
// Field names come from Garmin's Personal API docs:
// https://developer.garmin.com/gc-developer-program/personal/swagger-docs/

const LB_PER_KG = 2.2046226218;
const METERS_PER_MILE = 1609.344;
const round = (n, places = 0) => Math.round(n * 10 ** places) / 10 ** places;
const positive = (n) => (Number.isFinite(Number(n)) && Number(n) > 0 ? Number(n) : 0);
const isKey = (k) => /^\d{4}-\d{2}-\d{2}$/.test(k || "");
const list = (x) => (Array.isArray(x) ? x : []);

// Their docs say "ms" but type these as date-time, so both are accepted.
function toMs(t) {
  if (typeof t === "number") return t;
  if (typeof t !== "string" || !t) return NaN;
  if (/^\d+$/.test(t)) return Number(t);
  return Date.parse(/(Z|[+-]\d\d:?\d\d)$/.test(t) ? t : `${t.replace(" ", "T")}Z`);
}
// A "local" time already has the offset added in, so reading it as UTC gives
// what the person's clock said.
const clock = (t) => { const ms = toMs(t); return Number.isFinite(ms) ? new Date(ms).toISOString().slice(11, 16) : null; };

// Lifting is left out on purpose: sets are logged in Fitness, in more detail.
const NOT_CARDIO = /strength|yoga|pilates|breath|meditat|mobility|stretch|gaming|esport|driving|motor|snowmobil|atv|flying|floor_climb|transition/;
export function cardioType(typeKey) {
  const k = String(typeKey || "").toLowerCase();
  if (NOT_CARDIO.test(k)) return null;
  if (/ruck/.test(k)) return "Rucking";
  if (/running|(^|_)run(_|$)/.test(k)) return "Running";
  if (/walk|hik/.test(k)) return "Walking";
  if (/cycl|bik|bmx/.test(k)) return "Cycling";
  if (/swim/.test(k)) return "Swimming";
  if (/(^|_)rowing/.test(k)) return "Rowing";
  if (/elliptical/.test(k)) return "Elliptical";
  return "Other";
}

// → [{ id, type, dateKey, at, ... }]. `at` is when it happened, in ms: the app
// orders by it, and importing old days must not look like new activity.
export function readGarmin({ steps, summaries, sleep, weight, activities }) {
  const out = [];
  const add = (id, type, dateKey, at, fields) => {
    if (isKey(dateKey)) out.push({ id: `garmin-${id}`, type, dateKey, at: Number.isFinite(at) ? at : Date.parse(`${dateKey}T20:00:00Z`), fields });
  };

  // Two lists cover steps. Either one is enough; only the second has calories.
  const days = new Map(list(steps).map((d) => [d.calendarDate, { steps: round(positive(d.totalSteps)), active: 0 }]));
  for (const d of list(summaries?.data)) {
    days.set(d.calendarDate, {
      steps: Math.max(days.get(d.calendarDate)?.steps || 0, round(positive(d.movement?.steps?.value))),
      active: round(positive(d.calories?.burnedActive))
    });
  }
  for (const [dateKey, d] of days) {
    if (!d.steps) continue; // watch not worn: not logged, rather than zero
    add(`steps-${dateKey}`, "activity", dateKey, NaN, { steps: d.steps, ...(d.active && { caloriesBurned: d.active }) });
  }

  for (const s of list(sleep)) {
    const hours = round(positive(s.sleepTimeSeconds) / 3600, 2);
    if (!hours || hours > 24) continue;
    const bedtime = clock(s.sleepStartTimestampLocal), wake = clock(s.sleepEndTimestampLocal);
    add(`sleep-${s.calendarDate}`, "sleep", s.calendarDate, toMs(s.sleepEndTimestampGMT), { hours, ...(bedtime && wake && { bedtime, wake }) });
  }

  for (const d of list(weight?.dailyWeightSummaries)) {
    const w = d.latestWeight || list(d.allWeightMetrics)[0];
    // Documented as kilograms. Garmin has used grams elsewhere, and nobody
    // weighs 1000 kg, so a number that big can only be grams.
    let kg = positive(w?.weight);
    if (kg > 1000) kg /= 1000;
    if (kg < 20 || kg > 500) continue;
    add(`weight-${d.summaryDate}`, "weight", d.summaryDate, toMs(w.timestampGMT), { lb: round(kg * LB_PER_KG, 1) });
  }

  for (const a of list(activities)) {
    // A multisport recording is a wrapper around its parts, which are listed
    // too. A gym visit is often one: treadmill, then lifting.
    if (a.isParent || /multi_?sport/i.test(a.activityType?.typeKey || "")) continue;
    const kind = cardioType(a.activityType?.typeKey);
    const durationMin = round(positive(a.duration) / 60);
    if (!kind || !durationMin || !/^\d+$/.test(String(a.activityId))) continue;
    const miles = round(positive(a.distance) / METERS_PER_MILE, 2);
    const kcal = round(positive(a.calories));
    const notes = String(a.activityName || "").replace(/\s+/g, " ").trim().slice(0, 120);
    add(`activity-${a.activityId}`, "cardio", String(a.startTimeLocal || "").slice(0, 10), toMs(a.startTimeGMT), {
      cardioType: kind, durationMin, ...(miles && { distanceMi: miles }), ...(kcal && { caloriesBurned: kcal }), ...(notes && { notes })
    });
  }
  return out;
}

const alike = (a, b) => a === b || a === "Other" || b === "Other" || [a, b].sort().join() === "Rucking,Walking";
const isGarmin = (e) => e.source === "garmin";

// What to write and delete. Anything the person logged themselves wins, and
// anything from Garmin they deleted (`skip`) stays deleted.
//   existing: entries on those days, [{ id, type, dateKey, source, ... }]
//   activitiesRead: false when Garmin didn't answer, so nothing looks deleted
export function planChanges(incoming, existing, { skip = [], from, to, activitiesRead = true }) {
  const skipped = new Set(skip);
  const mine = existing.filter((e) => !isGarmin(e));
  const prior = new Map(existing.filter(isGarmin).map((e) => [e.id, e]));
  const usedCardio = new Set(); // one session of theirs hides one from Garmin

  const keep = incoming.filter((g) => {
    if (skipped.has(g.id) || g.dateKey < from || g.dateKey > to) return false;
    if (g.type !== "cardio") return !mine.some((e) => e.type === g.type && e.dateKey === g.dateKey);
    const same = mine.find((e) => e.type === "cardio" && e.dateKey === g.dateKey && !usedCardio.has(e.id)
      && alike(e.cardioType, g.fields.cardioType) && Math.abs(positive(e.durationMin) - g.fields.durationMin) <= Math.max(3, g.fields.durationMin * 0.25));
    if (same) usedCardio.add(same.id);
    return !same;
  });

  // Garmin counts a workout's calories in the day's active calories too, and
  // the app adds the two together.
  const cardioKcal = {};
  for (const c of [...mine.filter((e) => e.type === "cardio"), ...keep.filter((g) => g.type === "cardio").map((g) => ({ dateKey: g.dateKey, ...g.fields }))]) {
    cardioKcal[c.dateKey] = (cardioKcal[c.dateKey] || 0) + positive(c.caloriesBurned);
  }

  const writes = [];
  for (const g of keep) {
    const fields = { type: g.type, dateKey: g.dateKey, source: "garmin", ...g.fields };
    if (g.type === "activity" && fields.caloriesBurned) fields.caloriesBurned = Math.max(0, fields.caloriesBurned - (cardioKcal[g.dateKey] || 0));
    const old = prior.get(g.id);
    if (!old || Object.entries(fields).some(([k, v]) => old[k] !== v)) writes.push({ id: g.id, at: g.at, fields });
  }

  // Remove a Garmin entry once theirs replaces it, or the workout is gone
  // from Garmin. A missing day of steps or sleep is more likely a hiccup.
  const kept = new Set(keep.map((g) => g.id));
  const seen = new Set(incoming.map((g) => g.id));
  const deletes = [...prior.values()].filter((e) => !kept.has(e.id) && e.dateKey >= from && e.dateKey <= to
    && (seen.has(e.id) || (e.type === "cardio" && activitiesRead))).map((e) => e.id);
  return { writes, deletes };
}
