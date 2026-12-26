// Pure gym logic: no DOM, no Firebase. Split assignment + double-progression,
// both plain code — the model never touches this math (see CLAUDE.md).

// wger.de's muscle names (Latin, matching exercises.json's `muscles` field)
// grouped into the labels our slot templates use.
export const MUSCLE_GROUPS = {
  chest: ["Pectoralis major"],
  lats: ["Latissimus dorsi"],
  upperBack: ["Trapezius"],
  shoulders: ["Anterior deltoid"],
  biceps: ["Biceps brachii", "Brachialis"],
  triceps: ["Triceps brachii"],
  quads: ["Quadriceps femoris"],
  hamstrings: ["Biceps femoris"],
  glutes: ["Gluteus maximus"],
  calves: ["Gastrocnemius", "Soleus"],
  abs: ["Rectus abdominis", "Obliquus externus abdominis"]
};

function musclesFor(...groups) {
  return groups.flatMap((g) => MUSCLE_GROUPS[g]);
}

// Bump this whenever SLOT_TEMPLATES/candidatesForSlot/PATTERNS changes in a
// way that should reach already-onboarded users, not just new signups.
// Stored on every split doc; app.js compares it on load and silently
// rebuilds (same daysPerWeek, no AI call, logged history untouched) if a
// user's stored split predates the current logic — otherwise a fix here
// would only apply to the next person who re-onboards or changes
// availability, not to anyone with an existing split already in Firestore.
export const SPLIT_ALGO_VERSION = 6;

// Equipment a user can pick from in Goals (exercises.json's `equipment`
// field, minus the two "no equipment needed" markers below, which are
// always treated as available — nobody needs to opt into bodyweight work).
export const EQUIPMENT_OPTIONS = [
  "Barbell",
  "SZ-Bar",
  "Dumbbell",
  "Kettlebell",
  "Cable machine",
  "Bench",
  "Incline bench",
  "Pull-up bar",
  "Resistance band",
  "Swiss Ball",
  "Gym mat",
  "Rings / TRX"
];
const NO_EQUIPMENT_NEEDED = new Set(["Bodyweight", "none (bodyweight exercise)"]);

// `availableEquipment` is a Set (what the user has) or null/undefined
// (no restriction — the default for anyone who hasn't set this up, so
// existing users see no behavior change until they opt in via Goals).
function hasAvailableEquipment(ex, availableEquipment) {
  if (!availableEquipment) return true;
  return ex.equipment.every((eq) => NO_EQUIPMENT_NEEDED.has(eq) || availableEquipment.has(eq));
}

// Human-readable muscle target shown in the UI alongside each slot's
// movement-pattern label (e.g. "Squat pattern — Quads"), so the muscle being
// trained is visible, not just the pattern name. Keyed by label text because
// the same label always targets the same muscle(s) across every day type
// that uses it (see SLOT_TEMPLATES below).
export const MUSCLE_LABEL_BY_SLOT = {
  "Squat pattern": "Quads",
  "Horizontal press": "Chest",
  "Horizontal pull": "Back",
  "Hip hinge": "Hamstrings & Glutes",
  "Shoulder press": "Shoulders",
  Core: "Abs",
  "Vertical pull": "Lats",
  Biceps: "Biceps",
  Triceps: "Triceps",
  "Leg press / lunge": "Quads & Glutes",
  Calves: "Calves",
  "Incline / fly": "Chest",
  "Lateral raise": "Shoulders",
  "Rear delt / upper back": "Upper Back"
};

// Movement-pattern keywords, matched against exercise names, so a slot
// prefers exercises that actually perform its pattern instead of just any
// exercise that happens to touch the right muscle. Without this, e.g. a
// squat (quads + glutes) satisfies the "Hip hinge" slot's muscle filter
// (hamstrings + glutes) too, so the same squat gets suggested for both a
// squat slot and a hinge slot on the same day. candidatesForSlot() falls
// back to the plain muscle filter if a pattern matches nothing, so this
// only narrows the pool, never empties it.
const LUNGE_VARIANT = /split|bulgarian|lunge|step[- ]?up/i;
const PATTERNS = {
  // Excludes lunge/split-squat variants so a "squat"-named lunge doesn't
  // compete with Leg press/lunge's own pool for the same slot-option set.
  squat: (name) => /squat/i.test(name) && !LUNGE_VARIANT.test(name),
  legPressLunge: /press|lunge|split squat|bulgarian|step[- ]?up/i,
  hipHinge: /deadlift|rdl|romanian|good morning|hip thrust|glute bridge|hyperextension|swing|hinge/i,
  horizontalPress: /bench press|chest press|push[- ]?up/i,
  inclineFly: /incline|fly|pec deck|decline/i,
  shoulderPress: /overhead press|shoulder press|military press|arnold press/i,
  lateralRaise: /lateral raise/i,
  verticalPull: /pull[- ]?up|pulldown|chin[- ]?up/i,
  horizontalPull: /row/i,
  rearDelt: /rear delt|face pull|reverse fly|shrug/i,
  curl: /curl/i,
  triceps: /tricep|pushdown|skull ?crusher|dip|extension/i,
  core: /plank|crunch|sit[- ]?up|leg raise|russian twist|ab wheel|mountain climber|dead bug|bicycle/i,
  calves: /calf/i
};

// One slot = one "kind" of movement for the day, with a muscle target the
// exercise catalog is filtered against (and, where it matters for avoiding
// overlap between slots, a movement-pattern keyword preference). The user
// can swap within the matching options; the first option is just a
// reasonable default.
const SLOT_TEMPLATES = {
  // Every day type's slots, combined across a full week of that split, must
  // cover every entry in MUSCLE_GROUPS at least once — this isn't goal-
  // specific (assignSplit doesn't look at goal type at all), so "don't skip
  // a body part" holds for every goal, not just recomposition. Full Body
  // used to stop at 6 slots and skip biceps/triceps/calves entirely for a
  // 1-day/week split; it now covers all 11 groups in one day.
  "Full Body": [
    { label: "Squat pattern", muscles: musclesFor("quads"), pattern: PATTERNS.squat },
    { label: "Horizontal press", muscles: musclesFor("chest"), pattern: PATTERNS.horizontalPress },
    { label: "Horizontal pull", muscles: musclesFor("lats", "upperBack"), pattern: PATTERNS.horizontalPull },
    { label: "Hip hinge", muscles: musclesFor("hamstrings", "glutes"), pattern: PATTERNS.hipHinge },
    { label: "Shoulder press", muscles: musclesFor("shoulders"), pattern: PATTERNS.shoulderPress },
    { label: "Biceps", muscles: musclesFor("biceps"), pattern: PATTERNS.curl },
    { label: "Triceps", muscles: musclesFor("triceps"), pattern: PATTERNS.triceps },
    { label: "Calves", muscles: musclesFor("calves"), pattern: PATTERNS.calves },
    { label: "Core", muscles: musclesFor("abs"), pattern: PATTERNS.core }
  ],
  Upper: [
    { label: "Horizontal press", muscles: musclesFor("chest"), pattern: PATTERNS.horizontalPress },
    { label: "Vertical pull", muscles: musclesFor("lats"), pattern: PATTERNS.verticalPull },
    { label: "Shoulder press", muscles: musclesFor("shoulders"), pattern: PATTERNS.shoulderPress },
    { label: "Horizontal pull", muscles: musclesFor("upperBack", "lats"), pattern: PATTERNS.horizontalPull },
    { label: "Biceps", muscles: musclesFor("biceps"), pattern: PATTERNS.curl },
    { label: "Triceps", muscles: musclesFor("triceps"), pattern: PATTERNS.triceps }
  ],
  Lower: [
    { label: "Squat pattern", muscles: musclesFor("quads"), pattern: PATTERNS.squat },
    { label: "Hip hinge", muscles: musclesFor("hamstrings", "glutes"), pattern: PATTERNS.hipHinge },
    { label: "Leg press / lunge", muscles: musclesFor("quads", "glutes"), pattern: PATTERNS.legPressLunge },
    { label: "Calves", muscles: musclesFor("calves"), pattern: PATTERNS.calves },
    { label: "Core", muscles: musclesFor("abs"), pattern: PATTERNS.core }
  ],
  Push: [
    { label: "Horizontal press", muscles: musclesFor("chest"), pattern: PATTERNS.horizontalPress },
    { label: "Shoulder press", muscles: musclesFor("shoulders"), pattern: PATTERNS.shoulderPress },
    { label: "Incline / fly", muscles: musclesFor("chest"), pattern: PATTERNS.inclineFly },
    { label: "Lateral raise", muscles: musclesFor("shoulders"), pattern: PATTERNS.lateralRaise },
    { label: "Triceps", muscles: musclesFor("triceps"), pattern: PATTERNS.triceps }
  ],
  Pull: [
    { label: "Vertical pull", muscles: musclesFor("lats"), pattern: PATTERNS.verticalPull },
    { label: "Horizontal pull", muscles: musclesFor("upperBack", "lats"), pattern: PATTERNS.horizontalPull },
    { label: "Rear delt / upper back", muscles: musclesFor("upperBack"), pattern: PATTERNS.rearDelt },
    { label: "Biceps", muscles: musclesFor("biceps"), pattern: PATTERNS.curl },
    { label: "Core", muscles: musclesFor("abs"), pattern: PATTERNS.core }
  ],
  Legs: [
    { label: "Squat pattern", muscles: musclesFor("quads"), pattern: PATTERNS.squat },
    { label: "Hip hinge", muscles: musclesFor("hamstrings", "glutes"), pattern: PATTERNS.hipHinge },
    { label: "Leg press / lunge", muscles: musclesFor("quads", "glutes"), pattern: PATTERNS.legPressLunge },
    { label: "Calves", muscles: musclesFor("calves"), pattern: PATTERNS.calves },
    { label: "Core", muscles: musclesFor("abs"), pattern: PATTERNS.core }
  ]
};

// Which day types a week of N days cycles through. Deliberately simple,
// well-known splits rather than anything exotic.
// 2 and 3 days/week use Full Body rather than a body-part split (Upper/
// Lower, Push/Pull/Legs) — a body-part split only completes one cycle in
// a week at these day counts, so each muscle gets trained once/week, not
// the 2-3x/week frequency generally recommended for hypertrophy. PPL/
// Upper-Lower only deliver that frequency once there are enough sessions
// to repeat the cycle within the week (4+ days) — see 4/5/6 below, each of
// which already hits every muscle at least twice.
export const SPLIT_TEMPLATES = {
  1: { name: "Full Body", dayTypes: ["Full Body"] },
  2: { name: "Full Body x2", dayTypes: ["Full Body", "Full Body"] },
  3: { name: "Full Body x3", dayTypes: ["Full Body", "Full Body", "Full Body"] },
  4: { name: "Upper / Lower x2", dayTypes: ["Upper", "Lower", "Upper", "Lower"] },
  5: { name: "Push / Pull / Legs + Upper / Lower", dayTypes: ["Push", "Pull", "Legs", "Upper", "Lower"] },
  6: { name: "Push / Pull / Legs x2", dayTypes: ["Push", "Pull", "Legs", "Push", "Pull", "Legs"] }
};

function clampDays(daysPerWeek) {
  return Math.min(6, Math.max(1, Math.round(daysPerWeek) || 1));
}

function matchesPattern(pattern, name) {
  return typeof pattern === "function" ? pattern(name) : pattern.test(name);
}

// Common shorthand people actually write in a workout log (DB bench press,
// RDL, OH extension) that the wger catalog never abbreviates — expanded
// before matching so free-form search isn't limited to exact wording. Word-
// boundary matched so this doesn't mangle a word that merely contains these
// letters (e.g. "band").
const SEARCH_ABBREVIATIONS = [
  [/\bdb\b/gi, "dumbbell"],
  [/\bbb\b/gi, "barbell"],
  [/\bkb\b/gi, "kettlebell"],
  [/\boh\b/gi, "overhead"],
  [/\brdl\b/gi, "romanian deadlift"],
  [/\bohp\b/gi, "overhead press"]
];

function expandSearchAbbreviations(query) {
  return SEARCH_ABBREVIATIONS.reduce((q, [pattern, replacement]) => q.replace(pattern, replacement), query);
}

// Common body-part words don't share a text stem with the catalog names
// that train them ("abs" isn't a substring of "Abdominal Crunch" or "Ab
// wheel" — "ab" and "abdominal" are different word stems). Each query word
// below also checks these alternate forms against the exercise name itself,
// so a name match (the strongest signal) still fires for a same-muscle
// word the name happens to spell differently.
const SEARCH_WORD_ALTERNATES = {
  abs: ["ab", "abdominal", "core"],
  ab: ["abs", "abdominal", "core"],
  core: ["abs", "ab", "abdominal"],
  legs: ["leg", "quad", "quadriceps", "hamstring"],
  leg: ["legs", "quad", "quadriceps", "hamstring"],
  // "butt" is deliberately left out of the alternates lists below (not just
  // dropped for its own entry) — it's a substring of unrelated names like
  // "Butterfly", so including it would surface those as false matches for
  // *every* word that maps to it, not just when someone actually types "butt".
  glutes: ["glute", "gluteus", "booty"],
  glute: ["glutes", "gluteus", "booty"],
  booty: ["glute", "glutes", "gluteus"],
  butt: ["glute", "glutes", "gluteus", "booty"],
  arms: ["arm", "bicep", "tricep"],
  arm: ["arms", "bicep", "tricep"],
  back: ["lat", "lats"],
  calves: ["calf"],
  calf: ["calves"],
  chest: ["pec", "pecs", "pectoral"],
  shoulders: ["shoulder", "delt", "deltoid"],
  shoulder: ["shoulders", "delt", "deltoid"]
};

// Plain-English words for each of wger's Latin muscle names, so searching
// works for someone who knows what a movement *feels like* ("ab workout")
// but not its catalog name or the Latin muscle it targets. Appended to each
// exercise's searchable text, never shown in the UI.
const MUSCLE_SEARCH_SYNONYMS = {
  "Pectoralis major": "chest pecs pectorals",
  "Latissimus dorsi": "lats back",
  Trapezius: "traps upper back",
  "Anterior deltoid": "shoulders delts deltoid",
  "Biceps brachii": "biceps arms",
  Brachialis: "biceps arms",
  "Triceps brachii": "triceps arms",
  "Quadriceps femoris": "quads quadriceps legs thighs",
  "Biceps femoris": "hamstrings legs",
  "Gluteus maximus": "glutes butt booty",
  Gastrocnemius: "calves legs",
  Soleus: "calves legs",
  "Rectus abdominis": "abs core abdominals stomach",
  "Obliquus externus abdominis": "obliques abs core side"
};

// Free-form exercise search used by the Gym tab's "add any other exercise"
// box. A plain whole-phrase substring match on just the name (the original
// implementation) fails two ways: a different word order or an abbreviation
// the catalog doesn't use (e.g. "seated DB shoulder press" when the catalog
// just has "Shoulder Press, Dumbbells"), and anyone searching by what a
// movement targets rather than its name (e.g. "ab workout" for an exercise
// whose catalog name doesn't contain "ab" at all). This scores every
// exercise against its name *and* its muscle/category/equipment — in
// plain-English synonyms, not wger's Latin muscle names — by how many of
// the typed words match, so a partial, reordered, abbreviated, or
// body-part-only search still surfaces the closest real exercises instead
// of "no matches."
export function searchExercises(query, catalog, limit = 10) {
  const words = expandSearchAbbreviations(query.toLowerCase())
    .split(/\s+/)
    .map((w) => w.trim())
    .filter(Boolean);
  if (!words.length) return [];

  return catalog
    .filter((ex) => !ex.hidden)
    .map((ex) => {
      const muscleWords = ex.muscles.map((m) => MUSCLE_SEARCH_SYNONYMS[m] || "").join(" ");
      const haystack = `${ex.name} ${ex.aka || ""} ${ex.tag || ""} ${ex.category} ${ex.equipment.join(" ")} ${muscleWords}`.toLowerCase();
      const nameLower = ex.name.toLowerCase();
      // Matching the exercise's own name (directly, or via a same-muscle
      // word the name spells differently) is worth more than matching only
      // via category/equipment/muscle synonyms, so a direct name hit always
      // ranks above a body-part-only one.
      const matchCount = words.reduce((total, w) => {
        const forms = [w, ...(SEARCH_WORD_ALTERNATES[w] || [])];
        if (forms.some((f) => nameLower.includes(f))) return total + 2;
        if (forms.some((f) => haystack.includes(f))) return total + 1;
        return total;
      }, 0);
      return { ex, matchCount };
    })
    .filter((s) => s.matchCount > 0)
    .sort((a, b) => b.matchCount - a.matchCount || a.ex.name.localeCompare(b.ex.name))
    .slice(0, limit)
    .map((s) => s.ex);
}

function candidatesForSlot(catalog, muscles, excludeIds, pattern, availableEquipment) {
  const byMuscle = catalog.filter(
    (ex) => !ex.hidden && !excludeIds.has(ex.id) && ex.muscles.some((m) => muscles.includes(m))
  );
  // Prefer exercises the user can actually do with their equipment. Falls
  // back to the unfiltered muscle match if that would leave nothing (e.g.
  // someone with almost no equipment selected) — equipment should narrow
  // the pool, never leave a slot with zero options.
  const eqFiltered = byMuscle.filter((ex) => hasAvailableEquipment(ex, availableEquipment));
  const equipmentPool = eqFiltered.length ? eqFiltered : byMuscle;
  // Prefer exercises that actually match this slot's movement pattern (e.g.
  // a real hinge for "Hip hinge", not just anything that happens to touch
  // hamstrings/glutes). Fall back to the equipment-filtered match if the
  // pattern filter would leave nothing — a pattern should narrow the pool,
  // never empty it.
  const preferred = pattern ? equipmentPool.filter((ex) => matchesPattern(pattern, ex.name)) : [];
  const pool = preferred.length ? preferred : equipmentPool;
  return pool.sort(byStaplesFirst).slice(0, 6);
}

// Hand-picked staples (`pop`, set by scripts/refresh-catalog.js) before
// anything else, then exercises with a photo, then alphabetical.
function byStaplesFirst(a, b) {
  return (a.pop ?? 99) - (b.pop ?? 99) || (b.image ? 1 : 0) - (a.image ? 1 : 0) || a.name.localeCompare(b.name);
}

// Which muscles each slot trains, by label — the same label always means the
// same muscles whichever day type it's on.
const MUSCLES_BY_SLOT = {};
for (const slots of Object.values(SLOT_TEMPLATES)) {
  for (const slot of slots) MUSCLES_BY_SLOT[slot.label] = { muscles: slot.muscles, pattern: slot.pattern };
}
export function musclesForSlot(label) {
  return MUSCLES_BY_SLOT[label]?.muscles || MUSCLE_GROUPS[label] || [];
}

// Everything you could do for one body part, best fits first — what the
// Fitness tab's "Swap" and "Add another" lists show. Unlike the split's own
// six options per slot this is the whole catalog for those muscles, so
// "none of these work for me" always has somewhere to go.
export function alternativesFor(label, catalog, { equipment = null, hiddenIds = new Set(), query = "" } = {}) {
  const muscles = musclesForSlot(label);
  const pattern = MUSCLES_BY_SLOT[label]?.pattern;
  const available = equipment && equipment.length ? new Set(equipment) : null;
  const pool = catalog.filter((ex) => !ex.hidden && !hiddenIds.has(String(ex.id))
    && ex.muscles.some((m) => muscles.includes(m)) && hasAvailableEquipment(ex, available));
  if (query.trim()) return searchExercises(query, pool, 40);
  return pool.sort((a, b) =>
    (b.custom ? 1 : 0) - (a.custom ? 1 : 0)
    || (pattern && matchesPattern(pattern, b.name) ? 1 : 0) - (pattern && matchesPattern(pattern, a.name) ? 1 : 0)
    || byStaplesFirst(a, b));
}

// Builds a full split from scratch. Deterministic, instant, no AI call —
// this is "plain code decides the mechanical mapping" (see CLAUDE.md);
// the weekly coach note is where qualitative judgment comes in.
// `equipmentInput`: either a flat array of EQUIPMENT_OPTIONS strings applied
// to every day (legacy/simple case), or an array of arrays — one equipment
// list per split day, same order as `daysPerWeek`/`preferredDays` — so a
// Monday-at-home, Wednesday-at-the-gym kind of week can suggest differently
// per day instead of one all-or-nothing equipment setting. null/undefined
// or an empty list means no restriction (everything available) for that day.
export function assignSplit(daysPerWeek, catalog, equipmentInput) {
  const days = clampDays(daysPerWeek);
  const template = SPLIT_TEMPLATES[days];
  const perDayEquipment = Array.isArray(equipmentInput) && Array.isArray(equipmentInput[0])
    ? equipmentInput
    : null; // flat list (or nothing) — same equipment set broadcast to every day below

  // How many times this dayType has already appeared earlier in the
  // template, e.g. for "Full Body x3" the 2nd and 3rd "Full Body" entries
  // get occurrence 1 and 2. Used below to default each repeat of the same
  // day type to a *different* exercise per slot (options[1], options[2], ...
  // instead of always options[0]) — without this, every "Full Body" day in
  // the week defaulted to the exact same exercise for every slot, since
  // candidatesForSlot() is deterministic given the same inputs. This is
  // what gives a Full Body x3 week actual exercise variety across Mon/Wed/
  // Fri instead of three identical copies of the same workout, while still
  // letting the user manually override any slot regardless.
  const occurrenceSoFar = {};

  return {
    name: template.name,
    daysPerWeek: days,
    algoVersion: SPLIT_ALGO_VERSION,
    days: template.dayTypes.map((dayType, i) => {
      const occurrence = occurrenceSoFar[dayType] || 0;
      occurrenceSoFar[dayType] = occurrence + 1;
      const usedToday = new Set();
      const dayEquipmentList = perDayEquipment ? perDayEquipment[i] : equipmentInput;
      const availableEquipment = dayEquipmentList && dayEquipmentList.length ? new Set(dayEquipmentList) : null;
      return {
        key: `${dayType.replace(/\s+/g, "")}${i}`,
        dayType,
        slots: SLOT_TEMPLATES[dayType].map((slot) => {
          const options = candidatesForSlot(catalog, slot.muscles, usedToday, slot.pattern, availableEquipment);
          // Exclude every option shown for this slot, not just the default,
          // from every later slot today — otherwise the same exercise can
          // sit in two slots' dropdowns at once (not literally recommended
          // twice, but the pools overlap, which is the same practical
          // problem: picking it for one slot quietly narrows another).
          options.forEach((o) => usedToday.add(o.id));
          // Wraps around if a slot has fewer candidates than this day type
          // has weekly occurrences (e.g. only 2 real options but trained
          // 3x/week) — degrades to alternating between what's actually
          // available rather than forcing a 3rd, worse-fitting exercise.
          const defaultIndex = options.length ? occurrence % options.length : 0;
          return {
            label: slot.label,
            muscleLabel: MUSCLE_LABEL_BY_SLOT[slot.label] ?? "",
            options: options.map((o) => o.id),
            defaultId: options[defaultIndex]?.id ?? null
          };
        })
      };
    })
  };
}

// ---------------------------------------------------------------------
// Double-progression engine (same shape as a standard "double progression"
// program: stay at one weight until every set hits the top of the rep
// range, then add weight and restart at the bottom).
// ---------------------------------------------------------------------

// history: array of past logs for ONE exercise, oldest to newest, each
// `{ sets: [{ w, r }, ...] }` with r > 0. exerciseMeta: `{ sets, lo, hi, inc }`.
// `minIncrementLb`: the smallest weight jump actually available (e.g. a
// gym whose dumbbells only go up by 5lb) — 0/undefined means "trust each
// exercise's own built-in increment as-is" (prior behavior, so anyone who
// hasn't set this in Goals sees no change). Only applied to exercises that
// are loadable at all (inc > 0); it never forces a weight jump onto a
// bodyweight-classified movement (inc === 0), since those progress by
// reps/tempo, not plates.
// Rest between sets, by rep range — not a researched-per-exercise value
// (the catalog doesn't carry one), just the standard strength-vs-
// hypertrophy guidance: heavier/lower-rep work needs longer recovery
// between sets than lighter/higher-rep or isometric work.
function restFor(lo, unit) {
  if (unit === "sec") return "45-60 sec";
  if (lo <= 6) return "2-3 min";
  if (lo <= 10) return "90 sec-2 min";
  return "60-90 sec";
}

// "110×8, 110×8" or, when each side was logged on its own, "30×L10/R12".
export function formatSets(entry) {
  return (entry.sets || []).map((s) => {
    const reps = entry.perSide && s.left != null ? `L${s.left}/R${s.right}` : s.r || 0;
    return s.w ? `${s.w}×${reps}` : `${reps}`;
  }).join(", ") || "no sets logged";
}

// Effort you can rate each exercise with. It changes the next target, so the
// question "do I go up or stay and fix my form?" gets answered the same day.
export const EFFORT_LEVELS = [
  { id: "easy", label: "Too easy", hint: "4+ reps left" },
  { id: "good", label: "Good", hint: "2-3 reps left" },
  { id: "hard", label: "Hard", hint: "0-1 reps left" },
  { id: "form", label: "Form slipped", hint: "last reps weren't clean" }
];
export const EFFORT_LABEL = Object.fromEntries(EFFORT_LEVELS.map((e) => [e.id, e.label]));

// Applies someone's own sets / rep range / weight step to a catalog entry.
export function withCustomTargets(exerciseMeta, custom) {
  if (!custom) return exerciseMeta;
  const out = { ...exerciseMeta };
  for (const key of ["sets", "lo", "hi", "inc"]) if (custom[key] > 0) out[key] = custom[key];
  if (out.hi < out.lo) out.hi = out.lo;
  return out;
}

// A dumbbell rack isn't evenly spaced (15s, then nothing until 30s), so the
// next weight has to be one that's actually on it. Above the heaviest one
// listed you're clearly using something else, and normal steps apply.
function onDumbbellRack(exerciseMeta, dumbbells, weight) {
  return dumbbells.length > 0 && exerciseMeta.equipment?.includes("Dumbbell") && weight <= Math.max(...dumbbells);
}

const BIG_JUMP = 0.34;      // more than a third heavier
const BIG_JUMP_REPS = 5;    // so earn it with this many reps past the usual top

// options: { minIncrementLb, dumbbells: [5, 10, 15, 30] }. A bare number is
// still accepted as minIncrementLb.
export function targetFor(history, exerciseMeta, options = {}) {
  const { minIncrementLb = 0, dumbbells = [] } = typeof options === "number" ? { minIncrementLb: options } : options;
  const { sets: targetSets, lo, hi, inc: exerciseInc, unit = "reps" } = exerciseMeta;
  const unitWord = unit === "sec" ? "sec" : "reps";
  const rest = restFor(lo, unit);

  if (!history.length) {
    return { status: "new", weight: null, rest, note: `First time — pick a weight where your first set lands in ${lo}-${hi} ${unitWord} with a couple left in the tank.` };
  }

  const last = history[history.length - 1];
  const lastSets = last.sets;
  const topWeight = Math.max(...lastSets.map((s) => s.w || 0));
  // A movement listed as bodyweight can still be done with weight (calf
  // raises with a bar). Once there's a weight in the log, it can go up.
  const inc = exerciseInc > 0 ? Math.max(exerciseInc, minIncrementLb || 0) : topWeight > 0 ? Math.max(5, minIncrementLb || 0) : 0;
  const rack = onDumbbellRack(exerciseMeta, dumbbells, topWeight);
  const heavier = rack ? dumbbells.filter((d) => d > topWeight) : [topWeight + inc];
  const lighter = rack ? dumbbells.filter((d) => d < topWeight) : [Math.max(0, topWeight - Math.max(inc, 2.5))];
  const next = heavier.length ? Math.min(...heavier) : null;
  const previous = lighter.length ? Math.max(...lighter) : topWeight;
  const bigJump = rack && next !== null && topWeight > 0 && (next - topWeight) / topWeight > BIG_JUMP;

  const allAtTop = lastSets.length >= targetSets && lastSets.every((s) => s.r >= hi);
  const allInRange = lastSets.length >= targetSets && lastSets.every((s) => s.r >= lo);
  const avgReps = lastSets.reduce((a, s) => a + s.r, 0) / lastSets.length;
  const lastReps = lastSets.map((s) => s.r).join("/");
  const at = topWeight > 0 ? `${topWeight} lb` : "this level";

  // Clean reps come before more weight, whatever the rep count says.
  if (last.effort === "form") {
    const twice = history.length >= 2 && history[history.length - 2].effort === "form";
    if (twice && topWeight > 0 && previous < topWeight) {
      return { status: "down", weight: previous, rest, note: `Form slipped two sessions in a row — drop to ${previous} lb and own every rep there before coming back up.` };
    }
    return { status: "hold", weight: topWeight, aim: lastSets.map((s) => Math.min(hi, s.r)), rest, note: `Form slipped last time — stay at ${at} and only count clean reps. Stop the set when the form goes, even if that's fewer than ${lastReps}.` };
  }

  if (allAtTop || (last.effort === "easy" && allInRange && topWeight > 0 && !bigJump && next !== null)) {
    if (topWeight === 0) {
      return { status: "up", weight: 0, rest, note: `Hit ${hi} ${unitWord} on every set — make it harder (slower tempo${unit === "sec" ? "" : ", added weight if possible"}, or a tougher variation), then rebuild from ${lo}. Want to keep going longer instead? Raise the range under "Change targets".` };
    }
    if (next === null) {
      return { status: "hold", weight: topWeight, aim: lastSets.map((s) => s.r + 1), rest, note: `${topWeight} lb is your heaviest dumbbell. Keep adding reps, lower for 3 seconds, or swap to a one-sided or barbell version.` };
    }
    if (bigJump && !lastSets.every((s) => s.r >= hi + BIG_JUMP_REPS)) {
      return { status: "hold", weight: topWeight, aim: lastSets.map((s) => Math.min(hi + BIG_JUMP_REPS, s.r + 1)), rest, note: `Your next dumbbell is ${next} lb, a big jump from ${topWeight}. Build to ${hi + BIG_JUMP_REPS} reps on every set first (last time: ${lastReps}).` };
    }
    if (bigJump) {
      return { status: "up", weight: next, rest, note: `You've earned the ${next}s. Expect a lot fewer reps at first — even 4-5 clean ones is a good start. Finish any set you can't at ${topWeight}.` };
    }
    const why = allAtTop ? `Hit ${hi} on every set last time` : "Last time felt too easy";
    return { status: "up", weight: next, rest, note: `${why} — go up to ${next} and aim for ${lo}+ ${unitWord}, pushing that last set close to failure (1-2 reps left, not zero).` };
  }

  if (history.length >= 3) {
    const last3 = history.slice(-3);
    const weights = last3.map((h) => Math.max(...h.sets.map((s) => s.w || 0)));
    const totalReps = last3.map((h) => h.sets.reduce((a, s) => a + s.r, 0));
    if (weights[0] === weights[1] && weights[1] === weights[2] && totalReps[2] <= totalReps[0]) {
      return { status: "stall", weight: topWeight, rest, note: `Flat for 3 sessions at ${at} — swap in a different exercise for this body part, or ${topWeight > 0 ? "drop about 10% and rebuild" : "take a lighter session, then rebuild"}.` };
    }
  }

  if (avgReps < lo - 0.5 && topWeight > 0 && previous < topWeight) {
    return { status: "down", weight: previous, rest, note: `${unit === "sec" ? "Hold time" : "Reps"} dropped below ${lo} last time — drop to ${previous} and rebuild toward ${hi}.` };
  }

  const aim = lastSets.map((s) => Math.min(hi, s.r + 1));
  return { status: "hold", weight: topWeight, aim, rest, note: `Same ${topWeight > 0 ? `weight (${topWeight})` : "difficulty"} — beat last time's ${lastReps} with ${aim.join("/")}. If you can keep going past that on the last set, keep going — the target is a floor, not a ceiling.` };
}
