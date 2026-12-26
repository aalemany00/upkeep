#!/usr/bin/env node
// Weekly coach review — half of the Artifact 3 "AI does real work every run"
// piece (coach-ask.js is the other half).
//
// For every signed-up user with something logged in the last 7 full days:
// plain code reads their log and works out every number (lib/data.js), Claude
// Code headless reads those facts and decides what matters and what to say,
// and the reply is checked against the expected shape before it's saved.
//
// It runs on one person's own Claude Code access, so it's for a handful of
// real people, not the public (see CLAUDE.md).
//
// Usage:  node coach-note.js            (skips anyone already reviewed for this week)
//         node coach-note.js --force    (writes another one anyway)
// Setup:  see README.md in this folder.

import { Timestamp } from "firebase-admin/firestore";
import { askClaude, parseJsonObject } from "./lib/claude.js";
import { connect, listAllUsers, loadUser, facts, availableExercises, localNow, HOUSE_RULES, isText, cleanList } from "./lib/data.js";
import { shiftKey } from "../insights.js";

const force = process.argv.includes("--force");
const { db, auth } = connect();

const SYSTEM = `${HOUSE_RULES}

Your job now is the weekly review. Decide what mattered most this week and say it well: a real coach's review, not a list of statistics. Compare with the week before and with the four-week lift trends. Read every note they left on an exercise or a day, and answer any question in there. If they skipped a body part and said why, offer an exercise that solves it. If your last review suggested something, say whether it happened.

The JSON shape:
{"summary": "2-3 sentences: the week in one read",
 "training": "3-6 sentences on what the lifts, effort ratings and notes show, and what to do about it. Empty string if no gym sessions",
 "nutrition": "2-5 sentences, naming their actual foods and one or two realistic changes. Empty string if no food logged",
 "recovery": "1-3 sentences on sleep, soreness, energy, steps. Empty string if nothing to go on",
 "wins": ["up to 4 short, specific"],
 "concerns": ["up to 4 short, specific"],
 "suggestions": ["up to 4 concrete actions for this week, most important first"],
 "nextWeek": ["one line per planned training day: the day, then what to focus on"],
 "exerciseNotes": ["up to 6: Exercise name: a form cue or an answer to what they wrote"],
 "answers": [{"question": "a question found in their notes, shortened", "answer": "a direct answer in 1-3 sentences"}],
 "flags": ["only something that needs a professional or urgent attention, otherwise empty"],
 "calorieGoalChange": whole number of kcal a day to add (negative to cut), or null. Only from a clear trend over several weeks}`;

function parseNote(raw) {
  const n = parseJsonObject(raw);
  if (!n || !isText(n.summary, 1500)) return null;
  const text = (v) => (isText(v, 3000) ? v.trim() : "");
  const change = Number.isFinite(n.calorieGoalChange) ? Math.round(n.calorieGoalChange) : null;
  return {
    summary: n.summary.trim(), training: text(n.training), nutrition: text(n.nutrition), recovery: text(n.recovery),
    wins: cleanList(n.wins, 4), concerns: cleanList(n.concerns, 4), suggestions: cleanList(n.suggestions, 4),
    nextWeek: cleanList(n.nextWeek, 7), exerciseNotes: cleanList(n.exerciseNotes, 6), flags: cleanList(n.flags, 4),
    answers: (Array.isArray(n.answers) ? n.answers : []).filter((a) => isText(a?.question, 400) && isText(a?.answer, 1200)).slice(0, 5).map(({ question, answer }) => ({ question, answer })),
    // The limit is in the prompt too, but it's enforced here.
    calorieGoalChange: change && Math.abs(change) <= 250 ? change : null
  };
}

async function reviewUser(uid, label, endKey) {
  const data = await loadUser(db, uid, endKey);
  const f = facts(data, endKey, 7);
  if (!f.activeDays && !f.workouts) return console.log(`  ${label}: nothing logged in the last 7 days, skipping.`);
  if (!force && data.coachNotes.some((n) => n.weekEnd === endKey)) return console.log(`  ${label}: already reviewed for the week ending ${endKey}, skipping.`);

  const previous = data.coachNotes.slice(0, 2).map((n) => `${n.weekStart} to ${n.weekEnd}: ${n.summary} Suggested: ${(n.suggestions || []).join(" | ")}`).join("\n");
  const prompt = `${f.text}

YOUR LAST REVIEWS
${previous || "(this is the first one)"}

EXERCISES THEY COULD SWAP TO IN THE APP
${availableExercises(data.goals)}

Write the review for ${shiftKey(endKey, -6)} to ${endKey}.`;

  console.log(`  ${label}: asking Claude...`);
  const note = parseNote(await askClaude({ system: SYSTEM, prompt }));
  if (!note) throw new Error("the reply didn't match the expected shape, so nothing was written");
  await db.collection("users").doc(uid).collection("coachNotes").add({
    ...note, numbers: f.numbers, progressionTable: f.progressionTable, weekStart: shiftKey(endKey, -6), weekEnd: endKey, createdAt: Timestamp.now()
  });
  console.log(`  ${label}: review written.`);
}

// Full days only: today counts once it's nearly over.
const now = localNow();
const endKey = now.hour >= 20 ? now.dateKey : shiftKey(now.dateKey, -1);
const users = await listAllUsers(auth);
console.log(`${users.length} signed-up user(s), week ending ${endKey}.`);
let failed = 0;
for (const [i, user] of users.entries()) {
  // Numbered, not named: these logs are public on GitHub.
  const label = `user ${i + 1}`;
  try {
    await reviewUser(user.uid, label, endKey);
  } catch (err) {
    failed++; // one person's failure shouldn't cost everyone else their review
    console.error(`  ${label}: ${err.message}`);
  }
}
console.log("Done.");
process.exit(failed ? 1 : 0);
