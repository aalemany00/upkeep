#!/usr/bin/env node
// Cleans up and extends exercises.json in place. Run after seed-exercises.js
// (or any time the lists below change); running it twice changes nothing.
//
// Exercise ids are never reused or removed: logged history points at them, so
// an entry that shouldn't be suggested gets `hidden: true` instead of deleted.
//
// Fields this adds on top of the seed:
//   hidden  not a gym exercise (stretch, breathing drill, duplicate side) —
//           kept for old logs, left out of suggestions and search
//   aka     its previous name, still searchable
//   pop     hand-picked staples, lower = suggested first
//   tag     short reason shown next to it when you're picking a swap
//
// Usage: node refresh-catalog.js

import { readFileSync, writeFileSync } from "node:fs";
import { classify } from "./seed-exercises.js";

const FILE = new URL("../exercises.json", import.meta.url);
const catalog = JSON.parse(readFileSync(FILE, "utf8"));
const byId = new Map(catalog.map((e) => [e.id, e]));
const byName = new Map(catalog.map((e) => [e.name.toLowerCase(), e]));

// 1. Names wger's English entries left in another language, or misspelled.
const RENAMES = {
  "Curl De Muñeca Con Barra": "Barbell Wrist Curl (Seated)",
  "Back extensión": "Back Extension (Machine)",
  "Elevación lateral polea": "Cable Lateral Raise",
  "Jalón al pecho con agarre ancho": "Lat Pulldown (Wide Grip)",
  "Jalon caballero unialteral": "Single-Arm Lat Pulldown (Half-Kneeling)",
  "Bizeps Curls Trifecta": "Biceps Curl Trifecta",
  "Knieheben Beinhebemaschine": "Captain's Chair Knee Raise",
  "Knieheben Beinhebemaschine seitlich": "Captain's Chair Oblique Knee Raise",
  "Kreis Press DB": "Dumbbell Circle Press",
  "Isometria alle parallele": "Parallel Bar Isometric Hold",
  "Isometria trazioni impugnatura inversa": "Chin-Up Isometric Hold",
  "Patadas traseras": "Glute Kickback",
  "Remo alto polea alta": "High Cable Row",
  "Remo maquina agarre estrecho": "Machine Row (Close Grip)",
  "Remo maquina agarre estrecho supino": "Machine Row (Close Underhand Grip)",
  "Supino inclinado": "Incline Bench Press (Barbell, Alternate)",
  "Talons fesses": "Butt Kicks",
  "lento avanti seduto": "Seated Barbell Overhead Press",
  "Benchpress Dumbbells": "Dumbbell Bench Press",
  "Dumbell Tate Press": "Dumbbell Tate Press",
  "High-Cable Cross Tricep Extention - NB": "High-Cable Cross Triceps Extension",
  "Bent Over Rowing": "Bent Over Barbell Row",
  "Bent Over Rowing Reverse": "Bent Over Barbell Row (Underhand)",
  "Barbell Full Squat": "Barbell Back Squat",
  "Triceps Overhead (Dumbbell)": "Dumbbell Overhead Triceps Extension",
  "Shoulder Press, Dumbbells": "Dumbbell Shoulder Press",
  "Shoulder Press, Barbell": "Barbell Shoulder Press",
  "Shrugs, Dumbbells": "Dumbbell Shrug",
  "Shrugs, Barbells": "Barbell Shrug",
  "Biceps Curls With Barbell": "Barbell Biceps Curl",
  "Biceps Curls With SZ-bar": "SZ-Bar Biceps Curl",
  "Biceps Curls With Dumbbell": "Dumbbell Biceps Curl",
  "Incline Bench Press - Dumbbell": "Incline Dumbbell Bench Press",
  "Incline Bench Press - Barbell": "Incline Barbell Bench Press",
  "Bulgarian Squat with Dumbbells": "Bulgarian Split Squat (Dumbbells)",
  "Fly With Dumbbells": "Dumbbell Fly",
  "Fly With Cable": "Cable Fly",
  "Long-Pulley (low Row)": "Seated Low Cable Row",
  "Long-Pulley, Narrow": "Seated Low Cable Row (Narrow Grip)",
  "3008 Abdominal Crunch": "Abdominal Crunch (Machine)"
};
for (const [from, to] of Object.entries(RENAMES)) {
  const ex = byName.get(from.toLowerCase());
  if (ex && !ex.aka) { ex.aka = ex.name; ex.name = to; }
}

// 2. Not gym exercises, or one-side-only copies of another entry.
const NOT_AN_EXERCISE = /stretch|foam roll|breath|kegel|pelvic (wave|endurance)|meditation|\brest\b|\bswim|schwimmen|\bbobbing|stroke-and-roll|kick with board|neck (circles|tilts)|head (tilts|turns)|\bpose\b|cow-cat|cat-cow|radio taiso|limber 11|blackroll|smr |happy baby|chin tuck|neck cars|neck half circles|circles$|\b(left|right)$|^test|bus drivers|ice cream maker|^walking$|^run\b|jogging|treadmill|stationary bike|recumbent bike|elliptical|cycling|hd$/i;
for (const ex of catalog) {
  if (NOT_AN_EXERCISE.test(ex.name) && !/ball crunches/i.test(ex.name)) ex.hidden = true;
}

// 3. Rep ranges and loading that were wrong.
for (const ex of catalog) {
  // The same hinge shouldn't have a different target just because you moved
  // from dumbbells to a bar.
  if (/romanian deadlift|stiff-legged|\brdl\b|good morning/i.test(ex.name)) Object.assign(ex, { lo: 8, hi: 12 });
  // Calf raises are loaded with whatever you have. Only the machine versions need a machine.
  if (/calf|calves/i.test(ex.name) && !ex.hidden && !/machine|leg press|one legged/i.test(ex.name)) {
    ex.inc = Math.max(ex.inc, 5);
    if (ex.equipment.includes("Cable machine")) ex.equipment = ["Bodyweight"];
  }
}

// Gear the source left off, which made these look like bodyweight moves.
const GEAR = [
  [/\btrx\b|\brings?\b/i, "Rings / TRX"],
  [/\(machine\)|\bmachine row|multi ?press|- mp$|hack squats|abductor|adductor machine/i, "Cable machine"],
  [/^incline bench press \(barbell/i, "Barbell", "Incline bench"],
  [/^dumbbell side squat/i, "Dumbbell"],
  [/^rowing, lying on bench/i, "Barbell", "Bench"],
  [/front raises with plates|plate pinch/i, "Barbell"],
  [/^banded/i, "Resistance band"]
];
for (const ex of catalog) {
  if (!ex.equipment.every((q) => /bodyweight/i.test(q))) continue;
  const gear = GEAR.find(([name]) => name.test(ex.name));
  if (gear) ex.equipment = gear.slice(1);
}

// 4. Common movements the source database doesn't have (or only has with
//    equipment most home gyms don't). Ids start at 900001 so they can never
//    collide with a wger id.
const M = {
  chest: ["Pectoralis major"], lats: ["Latissimus dorsi"], back: ["Latissimus dorsi", "Trapezius"], traps: ["Trapezius"],
  delts: ["Anterior deltoid"], bi: ["Biceps brachii"], tri: ["Triceps brachii"], quads: ["Quadriceps femoris"],
  quadGlute: ["Quadriceps femoris", "Gluteus maximus"], hams: ["Biceps femoris"], hinge: ["Biceps femoris", "Gluteus maximus"],
  glutes: ["Gluteus maximus"], calves: ["Gastrocnemius"], abs: ["Rectus abdominis"],
  obliques: ["Obliquus externus abdominis"], core: ["Rectus abdominis", "Obliquus externus abdominis"]
};
const ANKLES = "Easier on stiff ankles";
const NO_LOAD = "No weights needed";
const ADDED = [
  // [id, name, category, muscles, equipment, cue, overrides]
  [900001, "Heel-Elevated Goblet Squat", "Legs", M.quads, ["Dumbbell"], "Stand with your heels on plates or a wedge and hold one dumbbell at your chest. Sit straight down between your knees. The raised heels let you stay upright and reach depth when your ankles don't bend far.", { tag: ANKLES, pop: 3 }],
  [900002, "Heel-Elevated Barbell Squat", "Legs", M.quads, ["Barbell"], "Back squat with your heels on small plates. Keep your whole foot heavy and your chest up. Start lighter than your normal squat until the balance feels steady.", { tag: ANKLES, pop: 4 }],
  [900003, "Goblet Squat to Bench", "Legs", M.quadGlute, ["Bench", "Dumbbell"], "Hold a dumbbell at your chest, sit back until you lightly touch the bench, then stand. The bench gives you the same depth every rep.", { tag: ANKLES, pop: 5 }],
  [900004, "Spanish Squat (Band)", "Legs", M.quads, ["Resistance band"], "Loop a thick band behind your knees, anchored in front of you. Lean back into it and squat with your shins close to vertical. Hard on the quads with very little ankle bend.", { tag: ANKLES, lo: 12, hi: 20 }],
  [900005, "Reverse Nordic (Assisted)", "Legs", M.quads, ["Bodyweight"], "Kneel tall, squeeze your glutes, and lean back slowly from the knees. Hold a band or a post to help on the way up.", { tag: ANKLES, lo: 6, hi: 12 }],
  [900006, "Dumbbell Step-Up", "Legs", M.quadGlute, ["Bench", "Dumbbell"], "Put your whole foot on the bench and stand up through that leg without pushing off the floor. Lower under control. Finish one side, then the other.", { tag: ANKLES, pop: 12 }],
  [900007, "Barbell Hip Thrust (Bench)", "Legs", M.glutes, ["Barbell", "Bench"], "Upper back on the bench, bar over your hips with a pad. Drive through your heels until your hips are level, pause, then lower.", { lo: 8, hi: 12, pop: 5 }],
  [900008, "Sliding Leg Curl (Towel)", "Legs", M.hams, ["Bodyweight"], "Lie on your back, heels on towels or sliders, hips up. Slide your feet out slowly, then drag them back without dropping your hips.", { tag: NO_LOAD, lo: 6, hi: 15, pop: 9 }],
  [900009, "B-Stance Dumbbell RDL", "Legs", M.hinge, ["Dumbbell"], "Most of your weight on the front leg, back toe down for balance. Push your hips back with a flat back until you feel the hamstring, then stand. Useful when your dumbbells are light.", { pop: 8 }],
  [900010, "Dumbbell Pullover", "Back", M.lats, ["Bench", "Dumbbell"], "Lie on the bench with one dumbbell over your chest. Keep a slight elbow bend and lower it behind your head until you feel your lats stretch, then pull it back over.", { lo: 10, hi: 15, pop: 9 }],
  [900012, "Seal Row (Barbell)", "Back", M.back, ["Barbell", "Bench"], "Lie face down on a raised flat bench and row the bar up to the bench. Nothing for your lower back to hold, so your back does the work.", { tag: "Takes your lower back out of it", lo: 8, hi: 12, pop: 7 }],
  [900014, "Band-Assisted Chin-Up", "Back", ["Latissimus dorsi", "Biceps brachii"], ["Pull-up bar", "Resistance band"], "Palms facing you, band under a foot or knee. Start from a full hang and get your chin over the bar without swinging. Note which band you used.", { lo: 5, hi: 12, pop: 3 }],
  [900015, "Negative Pull-Up", "Back", M.lats, ["Pull-up bar"], "Step or jump to the top, then lower yourself for 3 to 5 seconds. The quickest way to build toward your first strict pull-up.", { lo: 3, hi: 8, pop: 6 }],
  [900016, "Band Lat Pulldown", "Back", M.lats, ["Resistance band"], "Anchor a band high, kneel, and pull your elbows down to your sides. Pause for a second at the bottom.", { lo: 12, hi: 20, pop: 8 }],
  [900017, "Band Face Pull", "Shoulders", M.traps, ["Resistance band"], "Anchor a band at face height. Pull toward your eyes with your elbows high, and turn your knuckles back at the end.", { lo: 12, hi: 20, pop: 2 }],
  [900018, "Seated Dumbbell Shoulder Press", "Shoulders", M.delts, ["Bench", "Dumbbell"], "Sit against an upright bench, ribs down. Press up and slightly in, and lower to about ear height.", { pop: 2 }],
  [900019, "Half-Kneeling Single-Arm Press", "Shoulders", M.delts, ["Dumbbell"], "Kneel on the side you're pressing with. Squeeze that glute and press straight up. Good for evening out a weaker arm.", { tag: "Good for a weaker side", pop: 6 }],
  [900020, "Lean-Away Dumbbell Lateral Raise", "Shoulders", M.delts, ["Dumbbell"], "Hold something solid and lean away from it. Raise the dumbbell to shoulder height with your elbow leading. Light weights feel much heavier this way.", { lo: 12, hi: 20, pop: 3 }],
  [900021, "Band Lateral Raise", "Shoulders", M.delts, ["Resistance band"], "Stand on the band and raise your arms to shoulder height, leading with your elbows. Lower slowly.", { lo: 12, hi: 25, pop: 4 }],
  [900022, "Dumbbell Floor Press (Paused)", "Chest", M.chest, ["Dumbbell"], "Lie on the floor, lower until your upper arms rest, pause, then press. Safe to take close to failure without a spotter.", { tag: "Safe without a spotter", pop: 7 }],
  [900023, "Deficit Push-Up (Dumbbells)", "Chest", M.chest, ["Dumbbell"], "Hands on two dumbbells so your chest can sink below them. Lower for 3 seconds and press up.", { inc: 0, lo: 8, hi: 20, pop: 6 }],
  [900024, "Incline Dumbbell Squeeze Press", "Chest", M.chest, ["Dumbbell", "Incline bench"], "Press the dumbbells together the whole time as you push up. Makes light dumbbells work much harder.", { lo: 10, hi: 20, pop: 6 }],
  [900025, "Single-Arm Overhead Triceps Extension", "Arms", M.tri, ["Dumbbell"], "One dumbbell behind your head, elbow pointing up. Lower to a full stretch and extend. Start with your weaker arm and match it with the other.", { tag: "Good for a weaker side", pop: 3 }],
  [900026, "Two-Arm Overhead Triceps Extension", "Arms", M.tri, ["Dumbbell"], "Hold one dumbbell with both hands behind your head. Keep your elbows in and extend fully.", { pop: 2 }],
  [900027, "Band Triceps Pushdown", "Arms", M.tri, ["Resistance band"], "Anchor the band high, pin your elbows to your sides, and push down until your arms are straight. Pause, then return slowly.", { lo: 12, hi: 25, pop: 5 }],
  [900028, "Close-Grip Push-Up", "Arms", M.tri, ["Bodyweight"], "Hands just inside shoulder width, elbows brushing your ribs. Go to your knees if your hips sag.", { tag: NO_LOAD, lo: 6, hi: 20, pop: 7 }],
  [900029, "Strict Curl Against Wall", "Arms", M.bi, ["Barbell"], "Head, back and hips against a wall while you curl. You can't lean back, so every rep is honest. Use less weight than your normal curl.", { tag: "Stops you leaning back", pop: 5 }],
  [900030, "Incline Dumbbell Hammer Curl", "Arms", M.bi, ["Dumbbell", "Incline bench"], "Sit back on an incline bench with your arms hanging. Curl with your palms facing each other and lower for 3 seconds.", { pop: 6 }],
  [900031, "Band Biceps Curl", "Arms", M.bi, ["Resistance band"], "Stand on the band and curl with your elbows still. Hold the top for a second.", { lo: 12, hi: 25, pop: 9 }],
  [900032, "Barbell Standing Calf Raise (Plates)", "Calves", M.calves, ["Barbell"], "Bar on your back, balls of your feet on plates. Drop into a full stretch, rise, and pause. Use a rack to steady yourself if you tip.", { lo: 10, hi: 20, pop: 2 }],
  [900033, "Single-Leg Dumbbell Calf Raise", "Calves", M.calves, ["Dumbbell"], "One foot on a step, dumbbell in one hand, other hand on a wall for balance. Full stretch at the bottom, pause at the top.", { tag: "Hold a wall for balance", lo: 8, hi: 20, inc: 2.5, pop: 1 }],
  [900034, "Weighted Plank", "Abs", M.abs, ["Bodyweight"], "Forearm plank with a plate on your upper back. Tuck your hips and pull your elbows toward your toes.", { unit: "sec", lo: 20, hi: 60, inc: 5, pop: 6 }],
  [900035, "Hard-Style (RKC) Plank", "Abs", M.abs, ["Bodyweight"], "Same plank, but squeeze everything as hard as you can and pull your elbows toward your toes. 15 to 30 seconds should be tough. Try this when long planks tire your arms before your abs.", { unit: "sec", lo: 10, hi: 30, inc: 0, pop: 4 }],
  [900036, "Ab Circuit", "Abs", M.core, ["Bodyweight"], "Any circuit of your own. Log each round as a set and put total reps, or seconds, in the reps box. List the moves in the note.", { lo: 20, hi: 60, inc: 0, pop: 8 }],
  [900037, "Hanging Knee Raise (Slow)", "Abs", M.abs, ["Pull-up bar"], "Hang still, curl your knees toward your chest by rounding your lower back, and take 3 seconds to lower.", { lo: 6, hi: 15, inc: 0, pop: 5 }],
  [900038, "Suitcase Hold", "Abs", M.obliques, ["Dumbbell"], "Hold one heavy dumbbell at your side and don't let it tip you over. Do both sides.", { unit: "sec", lo: 20, hi: 45, inc: 5, pop: 10 }]
];
for (const [id, name, category, muscles, equipment, cue, over = {}] of ADDED) {
  const entry = { id, name, category, muscles, equipment, image: null, cue, ...classify(name, category, equipment), ...over };
  if (byId.has(id)) Object.assign(byId.get(id), entry);
  else { catalog.push(entry); byId.set(id, entry); }
}

// 5. Staples first. Everything else still follows, just further down.
const STAPLES = {
  "Barbell Back Squat": 1, "Dumbbell Goblet Squat": 2, "Front Squats": 6, "Dumbbell Front Squat": 7, "Box squat": 8, "Leg Press": 9, "Leg Extension": 10, "Hack Squats": 11,
  "Bench Press": 1, "Dumbbell Bench Press": 2, "Incline Barbell Bench Press": 3, "Incline Dumbbell Bench Press": 4, "Push-Up": 5, "Dumbbell Fly": 6, "Cable Fly": 7, "Machine Chest Press": 8, "Dips": 9,
  "Bent Over Barbell Row": 1, "Incline Chest-Supported Dumbbell Row": 2, "Dumbbell single arm row": 3, "Seated Cable Row": 4, "Pendelay Rows": 5, "Inverted Rows": 6, "T-Bar row": 8,
  "Pull-ups": 1, "Assisted Pull-Up": 2, "Chin Up": 4, "Machine Lat Pulldown": 5, "Close-grip Lat Pull Down": 7,
  "Barbell Romanian Deadlift (RDL)": 1, "Dumbbell Romanian Deadlift": 2, "Deadlifts": 3, "Dumbbell Hip Thrust": 4, "Kettlebell Swings": 6, "Leg Curls (laying)": 7,
  "Barbell Shoulder Press": 1, "Dumbbell Shoulder Press": 3, "Arnold Shoulder Press": 4, "Push Press": 5, "Dumbbell Lateral Raise": 1, "Cable Lateral Raise": 2,
  "Facepull": 1, "Dumbbell Bent-Over Reverse Fly": 3, "Dumbbell Shrug": 4,
  "Barbell Biceps Curl": 1, "Dumbbell Incline Curl": 2, "Alternating dumbbell hammer curl": 3, "Dumbbell Biceps Curl": 4, "Single-arm Preacher Curl": 7, "SZ-Bar Biceps Curl": 8,
  "Dumbbell Overhead Triceps Extension": 1, "Tricep Pushdown on Cable": 4, "Skullcrusher SZ-bar": 6, "Skullcrusher Dumbbells": 8,
  "Standing Calf Raises": 3, "Seated Dumbbell Calf Raise": 4, "Calf raises, one legged": 5,
  "Front Plank": 1, "Hanging Leg Raises": 2, "Deadbug": 3, "Reverse crunch": 7, "Hollow Hold": 9, "Crunches With Cable": 11,
  "Bulgarian Split Squat (Dumbbells)": 1, "Dumbbell Lunges Walking": 2, "Dumbbell Rear Lunge": 3
};
const TAGS = { "Incline Chest-Supported Dumbbell Row": "Takes your lower back out of it", "Assisted Pull-Up": "Note which band you used", "Single-arm dumbbell shoulder press": "Good for a weaker side" };
const missing = [];
const current = new Map(catalog.map((e) => [e.name.toLowerCase(), e]));
for (const [name, pop] of Object.entries(STAPLES)) {
  const ex = current.get(name.toLowerCase());
  if (ex) ex.pop = pop; else missing.push(name);
}
for (const [name, tag] of Object.entries(TAGS)) {
  const ex = current.get(name.toLowerCase());
  if (ex) ex.tag = tag; else missing.push(name);
}
if (missing.length) console.warn("Not in the catalog:", missing.join(", "));

catalog.sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name));
writeFileSync(FILE, JSON.stringify(catalog, null, 2));
console.log(`${catalog.length} entries: ${catalog.filter((e) => !e.hidden).length} suggested/searchable, ${catalog.filter((e) => e.hidden).length} kept for old logs only.`);
console.log("Hidden:", catalog.filter((e) => e.hidden).map((e) => e.name).join(" | "));
