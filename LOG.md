# Plans/Changes Log — Artifact 3 (Upkeep)

Course requirement: a record of what I set out to build, what I asked the
agent for, what I decided, what I abandoned. Kept here, in this artifact's
own repo, as required.

## 2026-10-22 — Kickoff

- Changed my mind from the original "Learning Improver" placeholder
  (Project World's Artifact 3 card). Building a general health tracker
  instead: food/calories/protein, gym activity, water, steps/calories burned,
  weight, vitamins, goals, and AI-generated advice — used like a coach.
- Looked at two existing student/public projects for inspiration
  (MuseCoach, overload67.com) — explicitly asked Claude not to copy either,
  just to use them as reference points for what a "coach" feature can look
  like.
- Key open question going in: how does the "AI coach" part actually run,
  given course Claude Code access doesn't include the paid Claude API?
  Worked through it with Claude:
  - Asked whether a free claude.ai account could power in-app AI coaching.
    Answer: no — claude.ai (free or paid) and the Claude API are separate
    products; API access needs a billed Anthropic Console key regardless of
    claude.ai subscription tier.
  - Looked at how overload67.com does its AI feature: a weekly batch note
    ("Claude reads your own logs each week and writes a short note"), not a
    live chat — and that's clearly running on their own paid backend key.
  - Decided: copy the *shape* (periodic note, not live chat) but implement it
    for free, using a headless `claude -p` script I run myself against my
    logged data — the course guide's own example of a free Artifact 3 shape.
    This avoids the "ask an instructor before a paid key" situation entirely.
- Decision: Firebase (Auth + Firestore) for storage/multi-device sync, same
  as Artifact 2 — no build step, static site, GitHub Pages deploy.

## 2026-10-22 — First build pass

- Built the full app shell: sign-in/sign-up, Dashboard (today's calories/
  protein/water/steps/weight vs. goals, vitamins checklist, latest coach
  note preview), Log (quick-add forms for food/gym/water/weight/activity/
  vitamins + today's entry list with delete), Goals (daily targets + which
  vitamins to track), Coach (list of past weekly notes).
- Firebase Auth + Firestore for storage, scoped per-user via
  `firestore.rules`; data model is `users/{uid}/entries` (one doc per log),
  `users/{uid}/meta/goals`, `users/{uid}/coachNotes`.
- Wrote `scripts/coach-note.js`: the Artifact 3 AI piece. Reads 7 days of
  Firestore entries + goals, builds a prompt, runs it through `claude -p`
  headless, validates the JSON shape that comes back before writing
  anything (so a malformed response never silently reaches the app).
- Tested locally by serving the static files and clicking through all four
  tabs plus the sign-up flow. Caught and fixed a real bug: the `.screen`
  CSS class's `display: flex` was overriding the native `[hidden]`
  attribute, so the auth screen would never actually hide once signed in —
  added an explicit `[hidden] { display: none !important; }` rule.
- Couldn't test the signed-in data flows (entries syncing, dashboard math
  against real numbers, the coach script's full round trip) — that needs an
  actual Firebase project, which per Artifact 2's convention is my own
  action to set up, not the agent's. `firebase-config.js` still has
  placeholder values.

## 2026-10-22 — Firebase wired up and verified live

- Created the `health-coach-36a28` Firebase project myself (Standard edition
  Firestore, `nam5` multi-region, Production mode), enabled Email/Password
  auth, published `firestore.rules` as-is.
- Gave Claude the real `firebaseConfig` values to drop into
  `firebase-config.js` (safe to commit — it's a public client identifier,
  not a secret).
- First test run hit `auth/configuration-not-found` (expected — Auth wasn't
  enabled yet) and then `permission-denied` on every Firestore read/write
  even after enabling Auth and publishing the rules (rules propagation lag).
  Waited and retried — a real test account, a real food log entry (650
  kcal / 45g protein), and the dashboard math all worked end to end.
- Left the `test-coach@example.com` throwaway test account + its one food
  entry in the project; harmless since rules scope everything per-uid, but
  should delete it from Authentication → Users before this is "done."

## 2026-10-22 — Weekly coach script upgraded + first real run

- Shared a spec/prototype from an unrelated past Claude.ai chat project
  ("Lift Log," a gym tracker) as a "not sure if this is useful" reference.
  Decided with Claude what to actually take from it rather than building
  that separate app: its AI-feedback system-prompt safety framing (not
  medical/dietitian advice, treat free-text notes as untrusted data, flag
  concerning things without diagnosing) and its "AI suggests a goal change,
  I tap Apply" pattern. Explicitly did not adopt its paid-API architecture.
- Added `flags` and `calorieGoalChange` fields to the coach note's JSON
  shape, plus an "Apply" button in the Coach tab that nudges the calorie
  goal by the suggested amount — mirrors Lift Log's pattern but stays on
  the free `claude -p` approach.
- Told Claude multiple people (not just me) will use this app. Clarified
  scope: not a public auto-scaling service (that needs the paid API +
  instructor sign-off, which I explicitly don't want to depend on since I
  may not keep my Claude subscription long-term) — just the coach script
  looping over every signed-up Firebase user instead of one hardcoded UID,
  still run manually by me on my own Claude Code access. Firebase Auth +
  Firestore rules already supported multiple users without any change.
- Installed Node.js (wasn't on this machine) via winget so the script could
  actually run, then installed its npm dependencies.
- Downloaded my own Firebase service account key and dropped it into
  `scripts/serviceAccountKey.json` (gitignored). Note to self: I pasted the
  raw key file contents into chat by mistake instead of just giving the
  path — it got auto-read into the session. Not exposed anywhere public,
  but next time just give Claude the path.
- Ran `node coach-note.js` for real for the first time — found 1 signed-up
  user, generated a real note via `claude -p`, wrote it to Firestore. It
  correctly said there wasn't enough data yet rather than inventing detail,
  which is exactly the boundary check working as intended.

## 2026-10-22 — Gym expansion: split tabs, real exercise catalog, progression

- Asked for a much bigger gym feature: Food and Gym as their own tabs (not
  shared with the general Log), a gym section "as in-depth as Overload" —
  every exercise, suggested progression, form images, a calendar — plus an
  onboarding flow (bio, goal, availability) where the coach suggests a split
  from my free time, adjustable anytime.
- Scoped it down with Claude before building: confirmed calendar import
  (Google Calendar, etc.) is a separate, much bigger piece (real OAuth setup)
  and deferred it — this round ships Upkeep's own built-in calendar, no
  external import yet.
- Exercise data: seeded `exercises.json` (932 exercises) from wger.de's open
  database — free, no API key, CC-BY-SA 4.0, not scraped from Overload.
  About 30% have a real form photo; the rest fall back to text cues. Good
  enough, not "every exercise has a photo."
- Split assignment and the double-progression engine (`gym.js`) are plain
  code, not an AI call — same design shape as the Lift Log spec I shared
  earlier, built fresh for Upkeep's own exercise categories, not copied.
  Recomputes instantly whenever availability changes in Goals.
- Hit a real multi-hour debugging detour testing this: intermittent
  `Failed to fetch` / `net::ERR_CONNECTION_RESET` loading the exercise
  catalog. Chased two wrong leads first (a service-worker install race, then
  Python's basic dev server choking on concurrent requests) before finding
  the real, boring cause — a split document that had been saved earlier with
  an empty catalog (from one of those broken test runs), so every exercise
  slot pointed at nothing. Fixed by rebuilding the split, and hardened
  `rebuildSplit` to refuse to save silently if the catalog isn't loaded.
  Also replaced the local dev server with a tiny dependency-free Node
  server (`.claude/dev-server.js`) since Python's really was flakier under
  concurrent load, even though it wasn't this bug's actual cause.
- Verified the whole loop for real: onboarding → split assigned → logged a
  real set on the exercise catalog's "Barbell Clean and press" → came back
  on the next scheduled day and got a correct "same weight, beat last time's
  12/11/10 with 13/12/11" progression target → ran `coach-note.js` and got a
  note that correctly named the actual exercise, weight, and reps logged.

## 2026-10-22 — Onboarding review screen + account settings

- Asked for two things: a way to review the coach's main suggestions right
  after giving it my info, and an account settings area to view/change that
  info later.
- Confirmed the architecture limit again before building: there's no way to
  trigger a live AI call the instant a setting is saved without a backend,
  which goes back to the paid-API tradeoff already ruled out. Landed on:
  the onboarding review is the plain-code split summary made visible (no AI
  involved, since the split itself was never AI-generated), and settings
  changes instantly recompute the split (already free) plus show a banner
  that a fresh coach review is due, since actually generating one still
  needs `coach-note.js` run by hand.
- Added the review screen (shown once, right after onboarding, before the
  app itself) and a "Your info" section in Goals (age/sex/height/weight,
  editable anytime — previously onboarding-only with no way back to it).
- Found two real bugs testing this with a second throwaway account on the
  same device without reloading the page: `renderCoachPreview` silently
  left a previous account's coach note on screen when the new account had
  none (it only handled "has a note," not "really has zero"), and the
  onboarding form/review screen could do the same to a fresh account if a
  previous one in the same tab had just finished onboarding. Fixed both —
  every account switch now explicitly re-renders every view instead of
  leaving whatever the last account's state happened to be on screen. This
  was never a real Firestore/security leak (confirmed each account's actual
  data was correctly isolated), just a client-side rendering gap, but
  worth catching given multiple people share this app.
- Asked Claude to actually test the full flow itself: create an account,
  fill in onboarding, then go change the settings. Good thing I asked —
  it found a third real bug this way: saving a changed availability in
  Goals silently kept the old split. The profile write's own live-sync
  listener was resetting the day-picker state mid-submit, before the goals
  doc got written with the new days. Fixed by snapshotting the selected
  days at the start of the save instead of re-reading that variable after
  the write. Confirmed fixed by re-running the exact same test (new
  account → onboarding → change days in Goals → checked Firestore directly
  for the new split).

## 2026-10-22 — Delete account

- Asked for an in-app way to permanently delete an account and its data
  from Firebase, not just stop using it.
- Added a "Delete account" danger zone to Goals: re-enter your password
  (Firebase won't let you delete an account without a recent sign-in),
  then it deletes every Firestore doc under that user and the Firebase
  Auth user itself, in that order — deleting Auth first would lock out the
  Firestore cleanup, since the security rules check who's signed in.
- Tested the whole thing with a throwaway account: wrong password shows a
  clear error and changes nothing; the correct password actually deletes
  it, confirmed with the Admin SDK that the Auth user was really gone
  afterward (not just signed out).

## 2026-10-22 — More goal types, coach-computed daily goals, diet catalog, free-form exercise logging

- Four asks at once: more goal types than just build-muscle/lose-fat; daily
  calorie/protein/water/steps goals computed for me instead of typed in
  (except target weight and vitamins, which stay manual since the app has
  no way to know those); an in-depth diet suggestion system with real
  variety, not the same food every day; and gym logging that's both
  suggestion-based (what's already there) and fully free-form, like
  Overload's exercise search.
- Confirmed scope with Claude first: six goal types (added maintain,
  endurance, general health); the computed goals are defaults I can still
  override by hand, not locked; added a daily-activity-level question to
  onboarding since the calorie formula needs it to mean anything.
- Nutrition math (`nutrition.js`) is plain code — Mifflin-St Jeor BMR ×
  activity factor × goal offset, protein per pound of bodyweight — not an
  AI call, same reasoning as the gym split/progression engine.
- Diet suggestions: a curated 60-item food catalog (`foods.json`, 15 each
  of breakfast/lunch/dinner/snack, deliberately varied across cuisines and
  diets) shown in Food with shuffle + one-tap logging, alongside the
  existing manual entry for anything not in the list.
- Gym: kept the suggested-slot UI, added a real exercise search (the same
  932-exercise catalog) so I can log anything, not just what's assigned —
  own progression target, own set grid, same Save.
- Found two real bugs while testing this myself (new account → change
  goal type → check the saved number; log a free-form exercise → reload →
  check it's still there):
  1. The daily-goals override logic initially would have silently
     clobbered a manual edit on every save, not just when something
     relevant changed — caught before it shipped by tracing through what
     "editable default" actually requires.
  2. A genuinely saved free-form exercise vanished on page reload. The
     Gym day's in-memory draft gets built (and then cached) from whatever
     `workoutLogs` holds the moment the tab first renders, which can
     happen before Firestore's live listener delivers its first real
     batch — so the draft got built empty, cached, and never rebuilt even
     after the real data arrived a moment later. Fixed by forcing exactly
     one rebuild the first time that listener actually delivers data.
     Confirmed fixed by re-running the same test.

## 2026-10-23 — PROJECT_STATE.md added

- About to run out of usage and hit a context compaction, with no Remote
  Control access to this account — asked for a persistent, topic-organized
  project snapshot (not just this chronological log) so a future session on
  any machine can pick this up cold from the repo alone.
- Added `PROJECT_STATE.md`: current feature set, architecture, data model,
  file map, dev environment setup, known gaps, and testing conventions.
  `CLAUDE.md` now points to it first. Maintenance rule going forward: update
  both this log and `PROJECT_STATE.md` whenever something substantial lands.

## 2026-10-25 — UI redesign to match ChatGPT mockups

- Had ChatGPT mock up a full redesign (light/dark themes, sidebar nav,
  progress-ring dashboard cards, a pixel-art coach character). Asked Claude
  to implement it in three passes: design system + reskin, then a weekly
  activity chart + accessibility pass, then a full rebuild once I pointed
  out the first pass didn't actually match the mockup images — it had
  worked from the written brief instead of looking at the screenshots
  directly.
- Collapsible coach notes: the full note was too long sitting open on the
  Dashboard. Now collapsed by default, labeled by week, with the most
  recent note open in the Coach tab.
- Replaced the single generic coach avatar with 5 named characters (Atlas,
  Pixel, Mira, Rex, Luna), each with their own look, title, and line. First
  attempt was Claude hand-drawing pixel-rect versions of my reference art —
  didn't match at all. Fixed by actually cropping my reference sprite sheet
  into real images instead of redrawing it.
- Added a click-to-motivate feature: clicking the coach gives a short
  animated "talk" with a line pulled from past coach notes (or their own
  signature line before any notes exist).
- Open: a couple of the cropped sprites (Atlas's, for one) still have a
  small sliver of the reference sheet's speech-bubble border in frame —
  tried a few automated fixes, one of them visibly broke the crop, so I had
  Claude revert and leave it for later rather than risk the art.

---

**Artifact 3 submission ends here** (submitted 2026-10-25). Everything
below is later work on Upkeep, after Artifact 3 was graded — kept in this
same log rather than a separate one since it's the same project, just past
the point Chris's Unit 3 feedback asked to mark.

---

## 2026-11-16 — Mobile audit, Dashboard quick-add moves, pixel-art theme merged, Food tab cleanup

- Asked for a mobile-view pass. Fixed a sticky-hover CSS bug, a cramped
  Fitness header, a clipped placeholder, and leftover "Gym tab" copy that
  never got updated when that tab was renamed.
- Asked to move Steps from the Fitness tab's Activity form onto its own
  tap-to-edit card on the Dashboard, matching how Water/Sleep/Weight
  already worked there. Then asked for the same treatment for Water
  specifically ("as well" — so it's a Dashboard quick-add card *alongside*
  the Food tab's existing water form, not a replacement at that point).
- Had ChatGPT build a full pixel-art visual redesign on its own branch
  (cozy bedroom theme, warm/forest palettes, a pixel coach standing in a
  bedroom scene). Asked Claude to review it, decide whether it was worth
  merging, fix anything real, then merge.
  - Found one real issue before merging: Pixelify Sans's digits (5
    especially) were genuinely hard to tell apart from 8/S — got "5000
    steps" misread as "8000" multiple times during testing. Fixed by
    making the legible system font the default everywhere a number can
    appear, keeping Pixelify Sans only for decorative headings/nav.
  - Verified sign-up, onboarding, every stat card's edit form, every tab,
    light/dark mode, and mobile with a throwaway account before merging.
    Merged clean (fast-forward, no conflicts).
- Once Water had its own Dashboard card, asked to remove the now-redundant
  water form from the Food tab — Dashboard is the only place to log it now.

## 2026-11-16 — Reviewed the animated-coaches branch (not merged yet)

- Asked Claude to check out a second ChatGPT branch adding 3 new coach
  personalities (8 total) and replacing the static pixel-art coach with a
  live animated character (walks, exercises, talks) inside the bedroom
  scene from the theme merge above.
- Reviewed the code (no unsafe patterns) and tested it live: onboarding
  picker, Dashboard room animation + talk interaction, Settings
  coach-switching, Coach tab hero, mobile viewport, dark mode — all
  working, one pre-existing benign console-noise pattern investigated and
  ruled out as unrelated.
- Decision: told Claude not yet to merge. Sitting on its own branch for
  now, reviewed and ready whenever I say go.

## 2026-11-17 — Mobile overflow bugs: took two tries to actually fix

- Reported two spots where a box ran past its panel's right edge on
  mobile: the Dashboard's Sleep edit card, and the date picker at the top
  of the Food tab.
- First fix (didn't actually work): Claude traced the Food/Log date
  input's overflow to a real CSS bug (a `width:100%` date input inside a
  plain inline `<label>`, resolving its percentage width against the
  whole panel instead of the label) and fixed that, plus made the Sleep
  card expand to full width while its edit form is open. Verified in the
  dev browser — looked right there.
- I sent screenshots from my actual iPhone right after that shipped: the
  Food date row was still broken, and the Calendar event form's
  Starts/Ends row (never even touched by the first fix) was too. Told
  Claude which device this was on, which turned out to matter.
- Real fix: iOS Safari's native date/time picker controls have their own
  minimum rendering width that just doesn't shrink to fit a CSS box the
  way the dev browser's did — no amount of `min-width`/flex tweaking
  changes that. The actual fix was to stop asking a date/time field to
  share a row with anything else: the Food/Log date row and both Calendar
  rows (Starts/Ends, Start time/End time) now stack into full-width rows
  on mobile instead of trying to resize. Checked on the live site and
  localhost this time, not just the dev pane.
- Still need to confirm the second fix looks right on my actual phone
  once GitHub Pages redeploys — that's on me to check.

## 2026-11-17 — Session gap: found a duplicate project folder + a stray credential, fixed the Sleep card sizing

- New Claude session, no memory of the ~70 commits of work done since the
  last one (sleep tracking, the everything-calendar, a full pixel-art
  redesign, GitHub Actions automation, USDA food API, and more). Caught up
  by reading `LOG.md`/`PROJECT_STATE.md`, but those were in a stale local
  clone — a second, abandoned `artifact-3/` folder sitting next to the
  real `upkeep/` one, both pointing at the same GitHub repo but the local
  one many commits behind. Pulled it up to date, confirmed `upkeep/` is
  the one `.claude/launch.json` actually serves, and stopped touching
  `artifact-3/` (reverted one stray edit I'd made there before noticing).
  Worth deleting that folder at some point to stop this happening again.
- Also noticed a loose Firebase service account key
  (`health-coach-36a28-firebase-adminsdk-fbsvc-7d380ac963.json`) sitting
  in the shared `TCSS_490_Artifacts` root, outside any repo/gitignore
  protection. Not committed anywhere, but worth moving into
  `upkeep/scripts/` (where it's actually gitignored) or deleting if it's a
  leftover duplicate of the one already in place.
- Reported two mobile issues: the Food/Log date box still overflowing
  despite the 2l fix, and specifically asked that the Sleep edit card go
  back to its original half-width size instead of expanding (2k's fix) —
  "I liked it better when the box stayed the same size and you just put
  in the time."
- **Sleep**: removed the `grid-column:span 2`-on-edit override in
  `pixel-theme.css`. The two time fields already stack vertically inside
  `.stat-card-edit-form`, so the card didn't actually need the extra room —
  verified at 375px width, no page overflow, card stays half-width.
- **Food date box**: re-checked the actual deployed code (not just the
  local dev pane) — the 2l stacking fix for `.log-date-row` genuinely is
  live on GitHub Pages, and `sw.js` is network-first, not cache-first, so
  a stale PWA cache shouldn't be the explanation either. Couldn't find a
  code-level reason it would still be broken. Given this project's own
  established lesson about dev-pane vs. real-iPhone-Safari rendering,
  didn't want to guess a third time — asked for a fresh screenshot from
  the actual phone instead of changing code with no new evidence.
- Bumped `sw.js`'s `CACHE_NAME` (v3→v4) as cheap insurance alongside the
  Sleep fix, even though the network-first fetch handler shouldn't need it.

## 2026-11-17 — Food tab: date row replaced with a Dashboard-style header

- Asked to drop the plain "Logging for" date-input row at the top of the
  Food tab (the thing the overflow fix above never fully resolved on real
  phones) and replace it with a header like the Dashboard's — a day label,
  prev/next arrows, a "jump to today" link when not on today, and the full
  date on the right — placed at the top of the Diet suggestions panel
  instead of its own separate row.
- Removed `#food-log-date`/`#food-log-date-today` from `index.html`
  entirely; the Log tab keeps its own separate date row (`#log-log-date`),
  unaffected.
- Added `renderFoodDateHeader()` (`app.js`), mirroring
  `renderDashboardHeader()`: "Today"/weekday+date heading, "Logging for
  today" vs. a "Jump to today" link, full date on the right. Wired to the
  same `selectedDateKey` the Dashboard/Gym/Log tabs already share, via the
  existing `gymJumpDay`/`gymJumpToDate` functions — no new date-state
  logic, just a new view of the same state. Called from `renderDashboard()`
  (so every existing date-navigation path already refreshes it for free)
  and from `setSelectedDate()` (the Log tab's picker and the calendar).
- Verified at 375px width via the dev pane: no horizontal overflow
  (`scrollWidth === innerWidth`), all header elements measured well within
  the viewport via `getBoundingClientRect`, and prev/today navigation both
  update the heading/subtitle correctly. This sidesteps the native
  `<input type="date">` entirely — it was that control's own intrinsic
  mobile-Safari width that the 2l/2m fixes couldn't pin down — so there's
  nothing left for iOS Safari to render differently.

## 2026-11-17 to 2026-11-19 — Animated coaches (ChatGPT-built PR #2), reviewed, fixed, merged

- A second AI tool (ChatGPT/Codex) opened its own PR against this repo —
  an animated pixel-art coach that walks/exercises/stretches/talks in the
  Dashboard room, built from real uploaded cutout sprite sheets (7
  coaches: Atlas, Pixel, Mira, Rex, Luna, Scout, Blaze). Reviewed and
  fixed it over several rounds before merging, rather than merging it
  blind:
  - **Breaking bug**: a mangled comment in `sw.js` swallowed
    `var SHELL_FILES = [` into itself, so the array was never declared —
    `cache.addAll(SHELL_FILES)` threw on every install, meaning the
    service worker never installed for anyone. Fixed, verified by
    forcing a clean install and confirming all 18 shell files actually
    cached.
  - Dead CSS left over from a refactor, a speech bubble that needed an
    internal scrollbar for a real coach-note-length line, and a
    background-activity timer that polled every ~1.2s forever even on
    tabs other than Dashboard (replaced with an `IntersectionObserver`
    that only restarts the routine when the Dashboard is actually
    visible).
  - **Content review, not just code review**: went through all 7
    coaches' actual source sprite sheets frame-by-frame. Nearly every
    one had animations splicing together two unrelated real motions —
    Luna's "stretch" was bookended by a meditation-breathing frame and
    her "exercise" was a seated breathing clip with a standing frame
    jump-cut into the middle of it; Pixel's/Mira's/Scout's/Blaze's
    "exercise" turned out to be holding up a stats chart / journaling /
    reading a map / checking a tablet — not a workout at all, just
    whatever hand-busy frame existed. Rewrote every coach's
    `ANIMATIONS` map so each action only ever plays frames from one
    consistent motion, and gave each action (and some per-coach
    sequences) their own pacing instead of one flat speed shared by
    everything (`FRAME_SPEEDS`/`SPEED_OVERRIDES` in
    `pixel-coach-sprites.js`).
  - Added a randomized "stare at the tablet/map for a beat before
    putting it away" pause (`DEVICE_HOLDS`) for the four coaches whose
    exercise is really checking a device — this needed `doActivity`'s
    frame stepper to become a self-rescheduling step instead of a flat
    `setInterval` so a single step could have its own delay.
  - **Self-inflicted regression, caught and fixed same day**: that
    stepper rewrite never told the step loop when its activity ended,
    so every exercise/stretch left an orphaned loop still running
    forever underneath whatever came next — reported back as "all messed
    up and super fast" with a tablet frame flashing in mid-walk. Root
    cause was multiple concurrent loops stacking up, not one broken
    animation. Fixed with a local `active` flag the loop checks before
    recursing.
  - Found (by rendering frame-by-frame comparison strips, not just
    eyeballing the sheet) that Mira's walk frame 4 is cropped visibly
    shorter/smaller than her other two walk frames on the source sheet
    — a real registration mistake in that one frame, not a CSS bug —
    causing a shrink-pop every third step right as she stopped to pull
    out the tablet, which read as "sliding." Checked all 7 coaches the
    same way; isolated to that one frame. Dropped it, walks on the two
    good frames.
  - Fixed a tan letterbox gap beside the room image on wide/non-phone
    aspect ratios (a split-screen pane, a tablet): `pixel-room-scenes.css`
    redeclared the same mobile breakpoint `pixel-theme.css` already had
    working with `background-size:cover`, and the redeclaration
    accidentally reverted it to `auto 100%`, which only matches the
    fixed-height mobile room to the image's height and leaves gaps on
    the sides once the container is wider than a single-column phone.
  - Merged into `master` via `gh pr merge` (merge commit, branch kept)
    once the above were all fixed and approved.
- **Testing note for next time**: this browser-pane's screenshot capture
  is unreliable specifically at narrow mobile emulation widths — it
  visually rendered a 2-column settings grid as one overlapping full-
  width card while `getBoundingClientRect()` on the same live page
  confirmed two clean, non-overlapping 150px columns. Same lesson as
  2l/2m: trust direct DOM measurement over this pane's own screenshots
  for layout checks, especially at mobile widths.

## 2026-11-19 — Animations on/off toggle for the Dashboard coach

- Added a toggle in the top-left corner of the Dashboard room (a small
  pixel-styled switch, "Animations") that turns the coach's autonomous
  wandering/exercise/stretch routine off and on.
- **Off**: the coach walks smoothly to the middle of the room (a fixed
  `CENTER_SPOT`, not wherever they happened to be wandering) and settles
  facing right, as if just standing there — even if turned off mid-walk
  or mid-talk. Never a teleport: reuses the same CSS-transition walk
  mechanism as the normal wander (`parkAtCenter()` in
  `pixel-room-scenes.js`), just with a fixed destination instead of a
  random waypoint.
- **On**: resumes the normal routine from wherever the coach currently
  is (center, since that's where "off" leaves them) — smooth walking
  resumes via the existing `startAutonomous()`/`nextActivity()` chain,
  no snapping anywhere.
- Preference is per-device only (`localStorage`, same treatment as the
  diet-suggestion shuffle picks) — cosmetic, not real data, so it
  doesn't need Firestore sync.
- Verified live: toggled off mid-walk (confirmed the CSS transition
  retargeted to 50% smoothly, not a jump), confirmed it stays parked for
  several seconds with no drift, reloaded the page and confirmed it
  loads already parked with the toggle correctly unchecked, then toggled
  on and confirmed the resumed walk started from the parked position
  with its own normal transition duration — never from 0 or snapping.
  Also checked the toggle's layout at mobile width (375px): no overflow,
  switch shrinks and drops its text label below 380px to stay compact.

## 2026-12-26 — Asked for a thorough site review; found a real onboarding bug

- Asked Claude to look the whole site over and suggest improvements —
  not a bug report, just "go see what's there."
- Claude went through every tab on a throwaway account, desktop and
  mobile, and found one real bug: every coach portrait on the onboarding
  "Let's set you up" screen rendered as scrambled noise instead of the
  character art, even though the identical picker in Settings looked
  fine. Root cause was a CSS scoping gap — the fix-up rules for the
  sprite-sheet renderer were all scoped to `#app`, but the onboarding
  screen lives outside `#app` in the DOM, so none of them applied there.
- Also flagged a smaller one in passing: one exercise name had a leaked
  German word ("Military Press mit SZ-Bar").
- Said yes to fixing both. Claude added `#onboarding-screen` alongside
  `#app` on the relevant rules in `pixel-room-scenes.css`, and changed
  "mit" to "with" in `exercises.json` (left "SZ-Bar" itself alone — it's
  the equipment's name everywhere else in the catalog and the Goals
  picker, so translating just that one word would've been inconsistent).
  Verified locally on a fresh account, desktop and 375px mobile, before
  committing.
- Also surfaced for later (not acted on this round): Dashboard's "Daily
  Overview" and "Nutrition" panels show the same calorie/protein numbers
  twice back-to-back; `app.js` is now 3,585 lines and could be split into
  smaller ES modules whenever that starts to matter; the service worker
  failed to register in the test browser pane (unconfirmed on a real
  browser); everything else checked out clean.

## 2026-12-26 — "The site looks different on PC vs. phone"

- Said the site looked different between my PC and my phone. Asked
  Claude to find out why rather than guess.
- Turned out to be real: light/dark theme was only ever saved in
  localStorage, defaulting to whatever each device's OS dark-mode
  setting happened to be — not an actual design bug, just two devices
  disagreeing on which (very different-looking) palette to use, with no
  way for one device's manual toggle to reach the other.
- Asked Claude to make it sync through the account instead. It added the
  theme choice to the same `goals` doc/live-sync already used for the
  coach picker and gym availability.
- Caught its own bug before telling me it was done: the first version
  compared against the wrong thing (`localStorage`, which turned out to
  be shared across browser tabs on the same device) instead of what was
  actually painted on screen, so a second tab could silently stay on the
  old theme forever. Found it by actually testing with two tabs signed
  into the same throwaway account, not just reading the code back. Fixed
  and re-verified live (one tab's toggle updating the other with no
  reload) before calling it done.

## 2026-12-26 — Reworked Fitness, Food and the coach from my own complaints

- Gave Claude a list after using the site for a couple of months: the
  Dashboard's "+ Log water" button went to a page with no water on it, the
  coach could only help at the end of the week, trying a different exercise
  meant scrolling to the bottom of the page, I couldn't save my own meals,
  and I kept leaving the site to look up calories. Also asked it to read the
  notes on my own account for problems I hadn't listed.
- **Dashboard**: the water button opens the water card right there. Weight
  moved up next to water and sleep; coach notes and vitamins are last.
- **Fitness**: everything for a body part now happens inside its drop-down —
  swap, add another, make your own exercise, change the targets, rate the
  effort, write a note. The search box and the general notes at the bottom
  are gone. The general note became a "How was today?" note on the Log tab,
  for any day, not only gym days.
- From my notes it added: logging left and right separately, a list of the
  dumbbells I own (so it stops suggesting ones I don't have), options that
  are easier on stiff ankles, and effort ratings that decide whether the
  next target goes up or holds.
- **Exercise list**: renamed the ones in other languages, hid stretches and
  other things that aren't gym exercises, fixed wrong equipment and rep
  ranges, added 36 common ones, and put the common ones first.
- **Food**: "Diet" is fully editable and saved to the account. "My meals"
  saves anything for one-tap logging. Calories and protein can come from a
  search with real serving sizes, a barcode, a photo of a nutrition label
  (read on the device), or a photo of the meal.
- **Coach**: an instant check-in any day (plain code), quick answers to
  common problems, and a question box Claude answers during the week. The
  weekly review got longer and reads all the new notes.
- **Decided against**: a live chat, because that needs the paid API. Meal
  photos and questions wait in a queue that a scheduled job works through on
  my Claude Code access, with a daily limit since anyone can sign up.
- **Security problem it found in its own earlier work**: the weekly script
  ran Claude with its tools switched on, in the same folder as the Firebase
  admin key, on text that any user could write. It now runs with no tools.
- Other bugs it found on the way: days older than about two weeks looked
  empty, moving a training day could drop you to bodyweight-only
  suggestions, deleting an account left some data behind, and leaving the
  app open overnight kept logging to yesterday.

## 2026-12-26 — Keeping My meals short

- Asked what happens when I've saved too many meals. The list showed 8 and
  then one long unsearchable list.
- Went with a search box (shows up past 8 meals), a star to keep favorites
  at the top, and newest-used first after that. Decided against folders,
  because I'd have to sort every meal myself.
- Also had Claude delete what was left in Firebase from 6 old accounts that
  no longer had a login.

## 2026-12-26 — Calendar import was broken, moved it to a scheduled job

- Asked how to add my Apple calendar. The app already had an import for it,
  but Claude tested it and all four free outside services it fetched
  calendars through had stopped working for the live site.
- Had it fixed: a GitHub job now reads the calendars every few hours and
  puts the events in my account, so no outside service sees the links.
- Repeating events used to show up only once. Now every repeat shows, a year
  ahead, including moved and cancelled ones.
- Deleting an imported event in Upkeep now sticks. Before, the next sync
  brought it back.
- Trade-off: a new calendar isn't instant, because GitHub can run late.
- A mistake testing caught: the job's safety check, meant to block private
  network addresses, was blocking every normal address too.

## 2026-12-26 — Date and time boxes sticking out on my iPhone

- Sent two screenshots: the calendar's date boxes and the Sleep card's time
  boxes ran past their frames on my phone.
- Claude had "fixed" this twice in November by giving the boxes more room.
  That was the wrong cause. Measuring my screenshots showed every box was too
  wide by exactly its own padding and border, which means iPhone Safari
  ignores one sizing rule for these boxes.
- This time it reproduced the problem by forcing that behavior in the test
  browser, then fixed all 8 date and time boxes in one place.
- Also fixed the coach's head being cut off in the phone header, and the
  "Workout plan" title being unreadable in dark mode.

## 2026-12-26 — New versions load right away

- The iPhone fix looked like it hadn't worked. My phone was just still
  showing the old version, and a few minutes later it was fine.
- Had Claude make updates load right away. The app now checks when it opens
  and when I come back to it. It switches by itself if I haven't touched
  anything, and shows a Reload button if I have, so I don't lose typing.
- Claude practiced real updates from the old version to the new one in a
  separate browser. That showed the same stale page I'd seen, and caught a
  shortcut in its first try that still missed some updates.

## 2026-12-26 — Garmin import

- Asked if Upkeep could read from Apple Health and Garmin and send data back.
  Claude looked it up: Garmin now gives people a personal key for their own
  data, but it can only read. Apple Health would need an iPhone shortcut.
- Decided to build Garmin first. Steps, sleep, weight and cardio come in about
  every half hour. Anything I log myself is used instead, and a Garmin entry
  I delete stays deleted. Lifting is left out because I log sets in Fitness.
- Tested with a stand-in for Garmin and made-up data, because the key is
  mine to create.
- First sync with my real account worked, but showed a mistake the made-up
  data had missed. I record gym visits in Garmin as Multisport, and 12 of them
  came in as about 95 minutes of cardio. Now only the real cardio parts do.
- Garmin's sleep and weight for Dec 25 matched what I'd typed. Its steps are
  close on days I wear the watch and far too low on days I don't.
- Also removed an empty gap in the Log tab's date box on phones.

## 2026-12-26 — Steps and sleep from Apple Health

- I carry my phone more than I wear my watch, so I asked for steps to come from
  Apple Health, and sleep too. Garmin steps are off. Garmin still brings
  sleep, weight and cardio, and Apple Health's sleep is used over Garmin's.
- A website can't read Apple Health, so an iPhone shortcut sends the last week
  to a private drop box in the database. Settings has the steps.
- Claude tested it with pretend phone data on a local copy of the database.
- I approved the new database rules. Claude published them and checked them on
  the live database with a test account.
- Made the shortcut on my iPhone and steps came through. No sleep had arrived
  from it when Claude checked, so sleep still comes from Garmin or from me.

## 2026-12-26 — The Apple Health address showed my data

- I pasted what my shortcut got back, and it held my whole week of steps.
  Claude had told me the private address couldn't be used to see anything.
  That was wrong: the database answers every save with the whole document, and
  Claude had only tested reading it directly.
- I approved a fix. Steps and sleep now have separate addresses, a save that
  changes nothing is refused, and each box is emptied once Upkeep has filed
  it. The old address is shut off.
- Testing caught a mistake in the fix before it went live: the app started
  watching the new boxes before they existed, so nothing was filed.
- Settings now says when only steps or only sleep has arrived.
- Still open: my shortcut needs the two new addresses, and its sleep text was
  arriving empty.

## 2026-12-30 — Garmin entries slow to show up, and a 31-hour night

- I said things I enter in Garmin Connect don't show up in Upkeep. The sync
  worked, but GitHub was running it about every 7 hours instead of every 30
  minutes. It now also runs after the other two scheduled jobs, which should
  make it about every 2 hours. Settings no longer promises half an hour.
- Claude noticed my Dec 29 sleep had saved as 31.2 hours. A bedtime after
  midnight was counted from the day before. Fixed for new entries.

## 2026-12-30 — A Sync now button

- I'd rather sync when I choose, so I asked for one button that syncs
  everything. It's on the Dashboard: it starts the Garmin and calendar syncs,
  and on my iPhone it also runs the Apple Health shortcut.
- Garmin refuses calls from web pages, so the button starts the job on GitHub.
  That needs a GitHub key I make once a year, allowed to do only that.
- The automatic syncs are still on, for days I don't press it.
- I added my real key and it worked: that night's sleep came in from Garmin.
- Claude then found the button wasn't refreshing calendars checked in the last
  3 hours. Its test had faked the calendar job, so it missed that. Fixed, and
  tested with the real job.
- Still to do: set up Apple Health again with the new addresses, and try the
  shortcut part of the button on my iPhone.

## Open items

- Delete the `test-coach@example.com` test account and its food entry from
  Firebase once real use starts (there's also now a real test coach note
  attached to it).
- ~~Decide on a real name~~ — named **Upkeep** (2026-10-22), picked from a
  shortlist (Upkeep, Baseline, Pulsecheck, CoachLog).
- First real week of logged data + first generated coach note, to see if the
  advice is actually useful or needs prompt changes.
- Push to its own GitHub repo and enable Pages (not done yet — only a local
  repo so far).
- Update the Artifact 3 card in Project World's `cards.js` once deployed.
- ~~Calendar import~~ — done through sharing links instead of OAuth, see
  2026-12-26.
- Exercise images are only ~30% covered by wger's data; could swap in a
  better-covered source later if the gaps bother me in practice.
- Clean up the leftover speech-bubble sliver in a few of the coach sprite
  crops (Atlas's especially) without risking the art — revisit later.

## Where Claude misread or I had to correct it

- When I said other people would use this, Claude's first instinct was a
  "bring your own AI account/API key" design — the opposite of what I
  wanted. I wanted pure convenience (tracking health stuff is already a
  hassle); the fix was one shared, free mechanism (the coach script loops
  over every signed-up user) instead of pushing setup or cost onto them.
- The first mobile date/time overflow fix (2026-11-17) got called "fixed,
  verified" after only checking it in Claude's own dev browser pane —
  which, it turned out, doesn't reproduce how iOS Safari actually renders
  native date/time pickers. It took me sending real phone screenshots for
  Claude to realize the dev-pane check wasn't good enough and find the
  real cause. Lesson for next time: "verified" on a mobile CSS fix should
  mean an actual phone, not just a resized browser window.
