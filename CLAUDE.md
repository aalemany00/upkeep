# Upkeep

TCSS 490 Artifact 3 ("AI Inside It"). A health tracker — food/calories/
protein, gym workouts, water, steps, sleep, weight, vitamins/supplements,
and goals — synced between phone and PC, with an AI coach that writes a
weekly review and answers questions in between. Built
for Adrian but usable by other people (friends/family/classmates) too: any
number of people can sign up, each sees only their own data.

**Read `PROJECT_STATE.md` first.** It's the living, topic-organized snapshot
of the whole project — current features, architecture, data model, dev
setup, known gaps, and testing conventions — meant to let a session with no
memory of prior conversations pick this up cold (no Remote Control access
on this account, so a new machine/session relies entirely on the repo + that
file). `LOG.md` below is the course-required chronological record (what was
asked/decided/abandoned, in order); update **both** whenever something
substantial lands — a new feature, a real bug fix, an architecture decision.

## Stack

- Plain HTML/CSS/JS, no build step, deployed as a static site to GitHub Pages
  (same approach as Artifact 2).
- Installable as a PWA (manifest + service worker) so it works full-screen on
  a phone home screen.
- Firebase (Auth + Firestore) for sign-in and multi-device sync. Free tier.
- No paid AI API. Account creation for any third-party service (Firebase,
  etc.) is Adrian's own action, not something I do for him.
- Exercise catalog (`exercises.json`) is a static, pre-built dataset seeded
  once from wger.de's open exercise database (free, no key, CC-BY-SA 4.0) via
  `scripts/seed-exercises.js` — not a live API call at runtime.
- Local dev server: `node .claude/dev-server.js <dir> <port>` (see repo
  root's `.claude/launch.json`), not Python's `http.server` — Python's
  single-request-at-a-time handling caused real `net::ERR_CONNECTION_RESET`s
  under this app's concurrent asset requests during testing.

## Gym: split assignment and progression (plain code, not the model)

- `gym.js` is pure functions, no DOM/Firebase: `assignSplit(daysPerWeek,
  catalog)` deterministically maps availability to a standard split (1-3
  days = Full Body ×N, 4 = Upper/Lower ×2, 5 = PPL + Upper/Lower, 6 = PPL
  ×2 — chosen so every day count actually hits each muscle 2-3x/week,
  not just once; a body-part split like PPL only delivers that once there
  are enough sessions to repeat the cycle within the week), filling each
  slot from the catalog by target muscle group. `targetFor(history,
  exerciseMeta)` is a double-progression engine (same shape as a standard
  lifting program: hit the top of your rep range on every set → add weight
  next time; flat for 3 sessions → suggests a swap).
- Both run instantly in the browser, no AI call, every time: onboarding, and
  again whenever availability changes in Goals (old logged history is never
  touched, only the forward-looking split).
- The weekly coach note's prompt explicitly says not to recompute per-set
  targets itself — that's this module's job — and only comment on
  cross-session patterns (stalling, skipped days, uneven effort).
- Onboarding ends on a plain "Your plan" review screen (split, days/week,
  default exercise per slot) before dropping into the app — still no AI
  call, just the `assignSplit` output made visible instead of silent.
- Goals has a "Delete account" danger zone: re-enter your password (Firebase
  requires a recent sign-in before it allows deletion), then it wipes every
  Firestore doc under that user (entries, workoutLogs, coachNotes, goals,
  profile, split) before deleting the Firebase Auth user itself. Tested
  both paths (wrong password → clear error, correct password → account and
  data actually gone, confirmed via the Admin SDK).
- "Your info" in Goals doubles as account settings (age/sex/height/weight,
  editable anytime, not just at onboarding). Saving any of it, the goal, or
  availability bumps `profile.updatedAt`; if that's newer than the latest
  coach note, a banner says a fresh coach review is due — there's no backend
  to trigger `coach-note.js` automatically the instant you save, so this is
  a visible reminder, not a live regeneration.
- Six goal types (`nutrition.js`'s `GOAL_LABELS`): build muscle, lose fat,
  recomposition, maintain, endurance, general health.
- Daily calorie/protein/water/steps goals are computed by `nutrition.js`
  (BMR × activity-level factor × goal offset, plus a protein-per-lb target)
  from profile + goal + activity level — plain code, not the model, same
  boundary as the split/progression logic. They're defaults, not locked:
  saving Goals only overwrites a field if something that feeds the formula
  changed AND the field wasn't manually edited away from what was already
  stored (tested both paths — a manual override survives an unrelated
  save, and changing the goal type recomputes it).
- Sleep goal is **not** computed like calories/protein/water/steps — general
  sleep guidance doesn't scale with BMR/activity the way energy needs do, so
  it's a flat default (8h, same "always manual" treatment as target weight)
  shown via a fallback (`goals.sleepGoal || 8`) wherever it's displayed,
  rather than written to Firestore until the user actually changes it in
  Goals.
- Food tab (`food.js`, lookups in `food-lookup.js`): **Diet** is an editable
  list of meals synced in `meta/diet` (starts from the `foods.json` ideas);
  **My meals** is `users/{uid}/foods`. One shared editor fills calories and
  protein from a USDA search with real portions, a barcode (USDA, then Open
  Food Facts), a nutrition-label photo (Tesseract, on the device, never
  uploaded), or by hand. Every value is shown for checking before saving.
- Fitness day panel (`gym-day.js`): one drop-down per body part, and
  **everything about that body part stays inside it** — swap, add another,
  custom exercise, targets, left/right reps, effort, note. Don't add
  page-level exercise controls back at the bottom. Entries carry
  `slotLabel` (which drop-down), and `extra: true` for the second and later
  exercise in one. Older extras have no `slotLabel` and are placed by muscle.
- `targetFor` reads effort ("Form slipped" holds the weight, "Too easy"
  raises it) and the owned-dumbbell list in Goals, so it never suggests a
  weight that isn't there. Per-exercise overrides are in `meta/exercisePrefs`.
- The catalog is `seed-exercises.js` then `refresh-catalog.js` (renames,
  hidden non-exercises, corrected gear, additions, staples first). Ids are
  never removed or reused, because logged history points at them.
- Garmin import (`scripts/sync-garmin.js`): one-way, one account, plain code.
  What the person logs themselves always wins over Garmin's version.
- Apple Health (`health.js`): an iPhone shortcut leaves steps and sleep in
  two `healthInbox` documents, and the open app files them. Typed entries win, then
  Apple Health, then Garmin.
- Sync now (`sync-now.js`): starts the Garmin and calendar jobs with the
  person's own GitHub key, and opens the Apple Health shortcut on an iPhone.
- Anything typed by a user, read from a photo or feed, or written by the
  model goes through `esc()` (`ui.js`) before it reaches `innerHTML`.

## Where the AI is (the Artifact 3 requirement)

The model does real, deciding work every time the coaching script runs — it
is not just the tool used to build this app.

- **What the model owns:** judgment and wording. `scripts/coach-note.js`
  writes the weekly review; `scripts/coach-ask.js` answers questions sent
  from the Coach tab and estimates calories/protein from meal photos. Both
  run Claude Code **headless** (`claude -p`, no API key, Adrian's course
  access).
- **What plain code owns:** every figure. `insights.js` works out daily
  totals, averages, the weight trend and where each lift is heading; the
  scripts hand those to the model finished, and the app uses the same file
  for the instant "Right now" check-in, which involves no model at all.
- **What plain code checks:** replies must parse as JSON in the expected
  shape, with limits enforced in code too (calorie changes within 250,
  plausible protein for the calories, list lengths). Anything else is
  dropped and nothing is written.
- **The model gets no tools** (`scripts/lib/claude.js`). Prompts contain text
  from anyone who signed up, on a machine holding the Firebase admin key.
  Never call `claude -p` any other way in this project.
- **Limits:** 5 requests a day per person, 25 for everyone, counted in
  `coachUsage`, which the security rules let no user reach.
- **Why this shape, not a live in-app chat:** a live chat coach would need an
  Anthropic API key, which bills separately from Claude Code access — the
  course guide says to check with an instructor before that. The weekly-note
  shape (inspired by how overload67.com frames its own AI feature, without
  copying its implementation) gets the same "your coach reviewed your week"
  value for free. Mid-week questions use the same trick with a queue: the app
  writes a request, a scheduled job answers it. It isn't live, and the app
  says so.
- **How to generate a note:** see `scripts/README.md`. It's a manual/
  scheduled step Adrian runs himself (there's no server to trigger it from
  the static site), not a button in the web app. It loops over every
  signed-up user (via Admin Auth `listUsers`), not just Adrian — but it's
  still one person (Adrian) manually running it on his own Claude Code
  access for everyone, not a public auto-scaling service. That's a
  deliberate limit, not a gap: scaling further needs the paid API, which
  needs instructor sign-off first (see "Stack" above).

## Working with Adrian

- Adrian reviews and decides; I write the code. Explain changes in plain
  language rather than expecting him to read every line.
- Never ghost-write his course reflections or "where the AI misread me"
  notes — those are his words, though I can help with wording he's stuck
  on. `LOG.md` entries themselves are fair game for me to write and
  maintain directly (Adrian's call, Nov 2026) — same as the course's own
  sanctioned "the log can be agent-maintained" policy.
- Batch changes rather than many tiny round trips.
- Keep a running log of what was asked, what changed, and what was abandoned
  in `LOG.md` as we go (course requirement for every artifact).
- No paid services, no API keys committed to the repo. Firebase config is
  public-safe (restricted by Firestore security rules, not secrecy); a
  service-account key for the coach script stays local and gitignored.
