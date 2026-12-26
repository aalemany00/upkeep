// What the numbers say, worked out in plain code — no model, no DOM, no
// Firebase. The Coach tab shows this the moment you open it, any day of the
// week, and the coach scripts hand the same figures to Claude so it never has
// to add anything up itself.

import { targetFor, withCustomTargets, alternativesFor, formatSets, MUSCLE_GROUPS } from "./gym.js";

const DAY = 86400000;
export function shiftKey(dateKey, days) {
  const [y, m, d] = dateKey.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d) + days * DAY).toISOString().slice(0, 10);
}
export function keysEnding(dateKey, count) {
  return Array.from({ length: count }, (_, i) => shiftKey(dateKey, i - count + 1));
}
const avg = (list) => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : null);
const round = (n, places = 0) => Math.round(n * 10 ** places) / 10 ** places;

// One row per day that has anything logged.
export function dailyTotals(entries, keys) {
  const rows = new Map(keys.map((k) => [k, { dateKey: k, calories: 0, protein: 0, waterMl: 0, steps: 0, sleepHours: 0, weightLb: null, cardioMin: 0, foods: 0, any: false }]));
  for (const e of entries) {
    const row = rows.get(e.dateKey);
    if (!row) continue;
    row.any = true;
    if (e.type === "food") { row.calories += Number(e.calories) || 0; row.protein += Number(e.protein) || 0; row.foods++; }
    if (e.type === "water") row.waterMl += Number(e.ml) || 0;
    if (e.type === "activity") row.steps += Number(e.steps) || 0;
    if (e.type === "sleep") row.sleepHours += Number(e.hours) || 0;
    if (e.type === "weight" && row.weightLb == null) row.weightLb = Number(e.lb) || null;
    if (e.type === "cardio") row.cardioMin += Number(e.durationMin) || 0;
  }
  return [...rows.values()].filter((r) => r.any).map((r) => ({ ...r, protein: round(r.protein, 1), sleepHours: round(r.sleepHours, 1) }));
}

// Averages only count days that were actually logged, and leave out the last
// key when it's still in progress.
export function averages(days) {
  const having = (field) => days.map((d) => d[field]).filter((v) => v > 0);
  const out = {};
  for (const field of ["calories", "protein", "waterMl", "steps", "sleepHours"]) {
    const values = having(field);
    out[field] = values.length ? { average: round(avg(values), field === "sleepHours" ? 1 : 0), days: values.length } : null;
  }
  return out;
}

// Pounds per week from a straight line through every weigh-in, so one salty
// dinner doesn't decide it. Needs four weigh-ins across at least ten days.
export function weightTrend(entries, endKey, days = 35) {
  const start = shiftKey(endKey, -days);
  const points = entries
    .filter((e) => e.type === "weight" && e.lb > 0 && e.dateKey > start && e.dateKey <= endKey)
    .map((e) => ({ x: Date.parse(`${e.dateKey}T00:00:00Z`) / DAY, y: Number(e.lb) }))
    .sort((a, b) => a.x - b.x);
  if (points.length < 4 || points[points.length - 1].x - points[0].x < 10) return null;
  const mx = avg(points.map((p) => p.x));
  const my = avg(points.map((p) => p.y));
  const slope = points.reduce((a, p) => a + (p.x - mx) * (p.y - my), 0) / points.reduce((a, p) => a + (p.x - mx) ** 2, 0);
  return { lbPerWeek: round(slope * 7, 2), latest: points[points.length - 1].y, weighIns: points.length };
}

// Epley. Only used to compare a lift against itself.
const strength = (s) => (s.w ? s.w * (1 + Math.min(s.r, 15) / 30) : s.r);
const best = (entry) => Math.max(...entry.sets.map(strength));

// Every exercise trained in the window, with where it's heading.
export function liftReport({ workoutLogs, exerciseFor, customFor = () => null, goals = {}, endKey, days = 28 }) {
  const start = shiftKey(endKey, -days);
  const byExercise = new Map();
  for (const log of [...workoutLogs].sort((a, b) => a.dateKey.localeCompare(b.dateKey))) {
    if (log.dateKey > endKey) continue;
    for (const e of log.entries || []) {
      if (!e.sets?.length) continue;
      if (!byExercise.has(e.exerciseId)) byExercise.set(e.exerciseId, []);
      byExercise.get(e.exerciseId).push({ dateKey: log.dateKey, ...e });
    }
  }
  const report = [];
  for (const [id, sessions] of byExercise) {
    const last = sessions[sessions.length - 1];
    if (last.dateKey <= start) continue;
    const meta = exerciseFor(id);
    if (!meta) continue;
    const recent = sessions.filter((s) => s.dateKey > start);
    const target = targetFor(sessions, withCustomTargets(meta, customFor(id)), { minIncrementLb: goals.minIncrementLb || 0, dumbbells: goals.dumbbells || [] });
    const sided = last.perSide ? last.sets.filter((s) => s.left > 0 && s.right > 0) : [];
    const gap = sided.reduce((a, s) => a + s.right - s.left, 0);
    const change = recent.length > 1 ? round(((best(last) - best(recent[0])) / best(recent[0])) * 100) : null;
    report.push({
      exerciseId: id,
      name: meta.name,
      muscles: meta.muscles,
      slotLabel: last.slotLabel || null,
      sessions: recent.length,
      lastDate: last.dateKey,
      first: formatSets(recent[0]),
      last: formatSets(last),
      weighted: last.sets.some((x) => x.w > 0),
      effort: last.effort || null,
      note: last.note || "",
      status: target.status,
      next: target.note,
      percentChange: change,
      sideGap: gap ? { weaker: gap > 0 ? "left" : "right", reps: Math.abs(gap), sets: sided.length } : null
    });
  }
  return report.sort((a, b) => b.lastDate.localeCompare(a.lastDate) || b.sessions - a.sessions);
}

const LOSING = new Set(["lean"]);  // goal ids from nutrition.js
const GAINING = new Set(["gain"]);

const names = (list, n = 3) => {
  const shown = list.slice(0, n);
  const rest = list.length - shown.length;
  return shown.join(", ") + (rest > 0 ? ` and ${rest} more` : "");
};

// The instant check-in. Each item: { tone: "good" | "fix" | "info", area,
// title, text, ask } — `ask` pre-fills a question if they want to go deeper.
export function checkIn({ entries, workoutLogs, goals, savedMeals = [], exerciseFor, customFor, catalog = [], hiddenIds = new Set(), todayKey, plannedWeekdays = [] }) {
  const items = [];
  const add = (tone, area, title, text, ask) => items.push({ tone, area, title, text, ask });
  const week = dailyTotals(entries, keysEnding(shiftKey(todayKey, -1), 7)); // the 7 full days before today
  const mean = averages(week);
  const today = dailyTotals(entries, [todayKey])[0];

  // Today
  if (goals.calorieGoal) {
    const left = goals.calorieGoal - (today?.calories || 0);
    const proteinLeft = Math.max(0, Math.round((goals.proteinGoal || 0) - (today?.protein || 0)));
    const fits = savedMeals
      .filter((m) => m.protein >= 12 && m.calories <= Math.max(left, 0))
      .sort((a, b) => b.protein / (b.calories || 1) - a.protein / (a.calories || 1))
      .slice(0, 2)
      .map((m) => `${m.name} (${m.protein}g)`);
    add("info", "Today", left >= 0 ? `${Math.round(left).toLocaleString()} kcal and ${proteinLeft}g protein left` : `${Math.round(-left).toLocaleString()} kcal over today`,
      left >= 0
        ? proteinLeft > 0 && fits.length ? `From your own meals, ${fits.join(" or ")} would fit best.` : proteinLeft > 0 ? "Spend what's left on protein first: eggs, Greek yogurt, chicken, tuna or a shake." : "Protein is done for today."
        : "One day over doesn't undo a week. Eat normally tomorrow instead of cutting to make up for it.");
  }

  // Food
  if (mean.protein && goals.proteinGoal) {
    const short = goals.proteinGoal - mean.protein.average;
    if (short > goals.proteinGoal * 0.12) add("fix", "Food", `Protein is about ${Math.round(short)}g short a day`, `You average ${mean.protein.average}g across ${mean.protein.days} logged day${mean.protein.days === 1 ? "" : "s"}, against a goal of ${goals.proteinGoal}g. The easiest fix is one more ${Math.min(40, Math.max(20, Math.round(short / 5) * 5))}g serving at the meal where you eat the least.`, `I'm averaging ${mean.protein.average}g of protein against ${goals.proteinGoal}g. What's a realistic change with the foods I already eat?`);
    else add("good", "Food", "Protein is on target", `You average ${mean.protein.average}g a day across ${mean.protein.days} logged day${mean.protein.days === 1 ? "" : "s"}.`);
  }
  if (mean.calories && goals.calorieGoal && mean.calories.days >= 3) {
    const off = mean.calories.average - goals.calorieGoal;
    if (Math.abs(off) > goals.calorieGoal * 0.12) add("fix", "Food", `Averaging ${mean.calories.average.toLocaleString()} kcal, ${Math.abs(Math.round(off))} ${off > 0 ? "over" : "under"} your goal`, off > 0 ? "Look for the one or two foods that show up most in your log. Changing a repeat meal moves the average more than skipping a treat." : "If that's everything you ate, you may be too low to recover well. If some meals didn't get logged, save them in My meals so they take one tap.", `I'm averaging ${mean.calories.average} kcal against a goal of ${goals.calorieGoal}. What should I change first?`);
  }
  // Someone who signed up yesterday hasn't missed anything yet.
  const weekAgo = shiftKey(todayKey, -7);
  if (week.filter((d) => d.foods).length < 4 && entries.some((e) => e.dateKey <= weekAgo)) add("info", "Food", `Food logged on ${week.filter((d) => d.foods).length} of the last 7 days`, "Averages get more trustworthy with more days. Even a rough entry beats an empty one.");

  // Weight
  const trend = weightTrend(entries, todayKey);
  if (trend) {
    const rate = trend.lbPerWeek;
    const moving = Math.abs(rate) < 0.15 ? "holding steady" : `${rate > 0 ? "up" : "down"} about ${Math.abs(rate)} lb a week`;
    const losing = LOSING.has(goals.goalType);
    const gaining = GAINING.has(goals.goalType);
    if (losing && rate > -0.2) add("fix", "Weight", `Weight is ${moving}`, "For fat loss you want a slow, steady drop. Check that everything is being logged for a week before lowering calories.", "My weight isn't dropping. What should I look at before cutting calories?");
    else if (losing && rate < -2) add("fix", "Weight", `Weight is ${moving}`, "That's fast enough to cost you strength and muscle. Consider eating a little more.", "I'm losing weight quickly. Should I eat more?");
    else if (gaining && rate < 0.1) add("fix", "Weight", `Weight is ${moving}`, "Building muscle is easier with a small surplus. Another 100 to 200 kcal a day is a sensible first step.", "I'm trying to build muscle but my weight isn't moving. What should I change?");
    else add("good", "Weight", `Weight is ${moving}`, `From ${trend.weighIns} weigh-ins over the last five weeks.`);
  }

  // Sleep
  const sleepGoal = goals.sleepGoal || 8;
  if (mean.sleepHours && mean.sleepHours.days >= 3 && mean.sleepHours.average < sleepGoal - 0.75) add("fix", "Sleep", `Sleeping about ${mean.sleepHours.average} hours`, `Your goal is ${sleepGoal}. Short sleep makes sets feel harder and hunger stronger. On a bad night, keep the weights and drop one set per exercise.`, `I'm averaging ${mean.sleepHours.average} hours of sleep. How should I adjust my training?`);

  // Training
  // Only what they're doing now; something last done weeks ago isn't this week's problem.
  const lifts = liftReport({ workoutLogs, exerciseFor, customFor, goals, endKey: todayKey }).filter((l) => l.lastDate > shiftKey(todayKey, -11));
  const weekKeys = new Set(keysEnding(todayKey, 7));
  const trained = workoutLogs.filter((w) => weekKeys.has(w.dateKey) && w.entries?.length).length;
  if (plannedWeekdays.length) {
    if (trained >= plannedWeekdays.length) add("good", "Training", `${trained} sessions in the last 7 days`, "That's every day you planned.");
    else if (workoutLogs.some((w) => w.dateKey <= weekAgo)) add("info", "Training", `${trained} of ${plannedWeekdays.length} planned sessions in the last 7 days`, "Missed one? Do it on your next free day and carry on from there. No need to double up.");
  }
  const form = lifts.filter((l) => l.effort === "form");
  if (form.length) add("fix", "Training", `Form slipped on ${names(form.map((l) => l.name))}`, "Keep the same weight next time and only count clean reps. If it slips again, the app will bring the weight down. Film one set from the side to see where it goes.", `My form is slipping on ${form[0].name} (${form[0].last}). ${form[0].note}`.trim());
  for (const l of lifts.filter((x) => x.sideGap).slice(0, 2)) add("fix", "Training", `${l.name}: ${l.sideGap.weaker} side is ${l.sideGap.reps} rep${l.sideGap.reps === 1 ? "" : "s"} behind`, `Start every set with your ${l.sideGap.weaker} side and match that number with the other. One extra set on the weaker side is enough. Expect it to take 6 to 8 weeks to even out.`, `My ${l.sideGap.weaker} side is behind on ${l.name} (${l.last}). How do I even it out?`);
  for (const l of lifts.filter((x) => x.status === "stall").slice(0, 2)) {
    const swap = l.slotLabel ? alternativesFor(l.slotLabel, catalog, { equipment: goals.equipment, hiddenIds }).filter((e) => e.id !== l.exerciseId).slice(0, 2).map((e) => e.name) : [];
    add("fix", "Training", `${l.name} hasn't moved in 3 sessions`, `${l.weighted ? "Take about 10% off and build back up" : "Take one easier session and build back up"}${swap.length ? `, or swap to ${swap.join(" or ")} for a few weeks` : ""}.`, `${l.name} has been stuck at ${l.last} for three sessions. What should I try?`);
  }
  const up = lifts.filter((l) => l.status === "up");
  if (up.length) add("good", "Training", `Ready to go up: ${names(up.map((l) => l.name))}`, "The new weight is already filled in for your next session.");
  const gains = lifts.filter((l) => l.percentChange >= 5 && l.sessions >= 3).sort((a, b) => b.percentChange - a.percentChange);
  if (gains.length) add("good", "Training", `Strongest progress: ${gains[0].name}`, `From ${gains[0].first} to ${gains[0].last} in four weeks.`);

  // Muscles that got little work this week, only once there's a week to judge.
  if (trained >= 2) {
    const sets = {};
    for (const w of workoutLogs) {
      if (!weekKeys.has(w.dateKey)) continue;
      for (const e of w.entries || []) {
        const muscles = exerciseFor(e.exerciseId)?.muscles || [];
        for (const [group, list] of Object.entries(MUSCLE_GROUPS)) if (muscles.some((m) => list.includes(m))) sets[group] = (sets[group] || 0) + (e.sets?.length || 0);
      }
    }
    const low = ["chest", "lats", "shoulders", "quads", "hamstrings", "glutes"].filter((g) => (sets[g] || 0) < 4);
    if (low.length && low.length < 5) add("fix", "Training", `Little work for ${low.join(", ")} this week`, "Under 4 sets in 7 days. If you skipped it because the exercise doesn't suit you, open that body part in Fitness and tap Swap.", `I keep skipping ${low[0]} exercises. What would work better for me?`);
  }

  const order = { fix: 0, info: 1, good: 2 };
  const [first, rest] = [items.filter((i) => i.area === "Today"), items.filter((i) => i.area !== "Today")];
  return [...first, ...rest.sort((a, b) => order[a.tone] - order[b.tone])];
}

// Common mid-week problems with an answer that doesn't need to wait for
// anyone. General training knowledge, written once — not generated.
export const QUICK_HELP = [
  { q: "Should that rep count?", a: "Count it if you moved the weight through your full range without swinging, bouncing or leaning to finish. If the last part needed your back or legs to help, it doesn't count. Write down the clean number and mark the exercise \"Form slipped\". Next time's target will hold the weight." },
  { q: "Add weight or fix my form first?", a: "Form first, but it rarely takes long. Stay at the weight until every set is clean at the top of the rep range, then go up. If only the last one or two reps get messy, you're at the right weight. If it's messy from rep three, go down a step." },
  { q: "My dumbbells jump too far", a: "Build past the normal rep range before you jump: if the range is 10 to 15, get to 20 on every set. Lowering for 3 seconds or pausing at the bottom makes the light one harder too. Add the weights you own in Settings, under Equipment, and your targets will follow them." },
  { q: "One arm is weaker", a: "Tap \"Log left / right\" on that exercise. Always start with the weaker arm and stop the stronger one at the same number, even if it could do more. Use dumbbells or one-arm versions while you catch up, because a barbell lets the strong side take over." },
  { q: "I can't squat deep", a: "Raise your heels on plates or a wedge, hold the weight in front (goblet), and turn your toes out a little. In Fitness, open Quads, tap Swap and search \"ankles\" to see the options that ask less of your ankles. Work on ankle mobility on the side; you don't have to wait for it to train." },
  { q: "I feel rows in my lower back", a: "Usually that's your back holding you up, not the row. Take some weight off, brace before you pull, and stop the set when your chest starts rising. If it keeps happening, swap to a chest-supported row so there's nothing to hold up. Sharp pain, or pain down a leg, is a reason to stop and see a professional." },
  { q: "I missed a workout", a: "Do it on the next free day, then continue in order. Don't squeeze two sessions into one. If you've been away more than a week, take about 10% off for the first session back." },
  { q: "I'm short on time", a: "Do the first exercise for your three biggest body parts, two hard sets each, and leave. That keeps nearly all of your progress. Save what you did; you don't need to fill in the rest." },
  { q: "I'm sore. Do I train?", a: "Normal muscle soreness that eases as you warm up is fine to train through. If it's still sharp after warming up, or it's a joint and not a muscle, swap that body part and train something else." },
  { q: "I'm hungry all the time", a: "Check protein first, then fibre: potatoes, beans, fruit and vegetables fill you up for few calories. Spread protein across the day. If you're still hungry after a week of that, your goal may be too low." },
  { q: "I went way over my calories", a: "Log it honestly and carry on as normal tomorrow. What counts is the weekly average, and one day moves it less than you'd think. Skipping meals to make up for it usually leads to another big day." }
];
