# Upkeep — Project State

**Read this first, before `CLAUDE.md` or `LOG.md`, if you're a Claude session
picking this project up cold** (new machine, new session, context was
compacted, whatever). This file is the living snapshot: what this is, what's
built, how it's wired together, and what's left. `LOG.md` is the
chronological course-required log (what was asked/decided/abandoned, in
order); this file is the *current state*, reorganized by topic so you don't
have to replay the whole history to get oriented.

**Maintenance rule: update this file whenever something substantial lands** —
a new feature, a real bug fix, an architecture decision, a scope change.
Small tweaks (copy edits, minor styling) don't need an update. If you're a
Claude session that just shipped something nontrivial, update this file in
the same batch of commits, before ending your turn.

No Remote Control access on this account, so picking this up on another PC
means: clone the repo, read this file + `CLAUDE.md`, and everything else
needed (service account key aside — see Secrets below) is either in the repo
or in this document.

**⚠️ Working directory trap (hit 2026-11-17):** the real, actively-used
clone of this repo is `TCSS_490_Artifacts/upkeep/` — NOT
`TCSS_490_Artifacts/artifact-3/`. An old `artifact-3/` clone of the exact
same GitHub repo still exists alongside it, many commits behind, and is
easy to start editing by habit/old memory (this project started life as
"artifact-3" before the `upkeep/` folder existed). **Before editing
anything, confirm which folder `.claude/launch.json`'s `"upkeep"` server
config actually points at** (`runtimeArgs` second element) — that's the
real one. Any edit made in the wrong folder silently does nothing (wrong
files get served, `git push` fails to reflect it, hours can be lost before
noticing). `artifact-3/` should probably just be deleted at some point.

---

## 1. What this is

TCSS 490 Artifact 3 ("AI Inside It"): a health tracker — food/calories/
protein, a full gym program, water, steps, weight, vitamins, goals — with a
weekly AI-written coaching note. Built by Adrian (`aalemany@uw.edu`,
GitHub `aalemany00`) but designed for other people (friends/family/
classmates) to use too: anyone can sign up, each account's data is fully
isolated.

- **Live site:** https://aalemany00.github.io/upkeep/
- **Repo:** https://github.com/aalemany00/upkeep (branch `master`)
- **Working title → real name:** was "Health Coach," renamed to **Upkeep**.
- **Course card:** Project World's (Artifact 1) `cards.js` Artifact 3 card
  points at the live Upkeep URL and has Adrian's own reflection in it.

### Why it's built the way it is (the one constraint that shapes everything)

Course-provided Claude access is **Claude Code only, not the Claude API**.
API calls bill separately and the course guide says to get instructor
sign-off before building something that needs one. Adrian also doesn't want
to depend on keeping a paid Claude subscription long-term. So every "AI"
piece in this app is designed to run for free, headless, on Adrian's own
machine via the `claude` CLI — never a live in-app API call. This is *the*
recurring architectural decision across this whole project; if a future
request implies "the AI should respond instantly in the browser," that's a
flag to re-confirm scope before building, not assume it's fine.

---

## 2. What's built (current feature set)

### Tracking
(See **2h** below for the 2026-11-02 information-architecture rework — this
is the *current* layout, not the original one; 2h has the reasoning.)

- **Food**: manual log (name/calories/protein) + a **diet suggestions**
  panel (curated 60-item catalog, `foods.json`: 15 each of breakfast/lunch/
  dinner/snack, varied across cuisines/diets, approximate macros) with
  shuffle and one-tap logging (per-device only, localStorage, not synced).
  Water lived here too in 2h, then also on the Dashboard since 3f, then
  removed from here entirely in 3g once the Dashboard card covered the
  same ground — see below.
- **Fitness** (renamed from "Gym" in 2h): see section 3 for the gym program
  itself, it's the biggest piece. Also holds Cardio logging and the **Daily
  stretch** checklist (moved here from the Dashboard in 2h) — Activity
  (steps/calories burned) lived here too in 2h but moved again to the
  Dashboard in 3e (see below).
- **Dashboard**: goal-progress stat cards (Calories/Protein — read-only,
  ring + bar), **Water**, **Steps**, a **Sleep** card, and a **Weight** card
  that are logging controls *and* displays (see below), the vitamins/
  supplements checklist (kept here per Adrian's request — "keep the
  medication stuff on the dashboard"), the coach note preview, meals
  preview, and workout-plan preview.
- **Steps/Sleep/Weight tap-to-edit cards (2h, Steps added in 3e)**: tapping
  any of the three swaps its ring/value for an inline form (steps +
  calories burned for Steps, bedtime+wake for Sleep, a number field for
  Weight) in the same grid slot; Save writes the entry and swaps back,
  Cancel discards and swaps back without writing. Re-tappable afterward to
  correct a mistake — there's no `updateEntry()` in this codebase, so
  "editing" a day that already has an entry is delete-then-add
  (`entryForSelectedDate(type)` finds the one entry for that day/type,
  `removeEntry` then `addEntry`). State (`dashboardEditingCard`) is reset
  whenever the viewed date changes, so flipping to another day never lands
  you mid-edit on the wrong day's data.
- **Water's Dashboard card (3f) is a different shape from the other three**:
  Water has no single daily value to correct — it's a running tally from
  however many times you drink water that day — so there's no Save/Cancel
  pair. Tapping it reveals the same quick-add chips (+250/+500/+750ml) +
  manual-amount-and-Add the Food tab's water form already has; each tap
  commits immediately via `addEntry` and the card *stays open* (only "Done"
  closes it back to the ring), so you can log several times in a row
  without re-tapping the card each time.
- **Log**: now the detailed, date-navigable *journal* of everything for the
  selected day — food, water, weight, sleep, vitamins, stretches (all from
  the `entries` collection) plus that day's gym sets and session notes (from
  `workoutLogs`, read-only here — correcting a workout day happens on the
  Fitness tab itself, since there's no per-set delete for `workoutLogs`).
  It no longer has its own input forms; every category logs from its own
  tab now; Log is purely the "see everything at once, more detail than the
  Dashboard" view, same role the Dashboard's old "Today's entries" card used
  to play, just bigger and its own tab.
- **Backdating**: Food, Fitness, and Log all share one "logging for" date —
  `selectedDateKey`, kept in sync with the Dashboard/Gym calendar — so
  forgetting to log a day isn't a dead end. Since 2h, the **Dashboard
  itself** is also date-navigable (‹/› around the greeting, or "Jump to
  today"), which is new: before 2h its stat tiles were deliberately pinned
  to literal today regardless of what was selected elsewhere; Adrian asked
  to be able to "change the date on the dashboard so you can see the
  previous days and their respective stats," which supersedes that old
  design decision. Vitamin chips and the Daily Stretch checklist follow
  `selectedDateKey` too now, for the same reason.

### Everything calendar (Dashboard) — `calendar.js` + the "Calendar" panel in `app.js`
A general-purpose, fully editable calendar on the Dashboard — not just gym
days. Built because Adrian wanted one place to see everything going on, with
external calendars pulled in too.
- **Manual events**: title, start/end date (multi-day supported), all-day or
  timed (start/end time), a user-picked color (plain `<input type="color">`
  — deliberately not a preset palette, since the ask was "make it up to the
  user"), optional notes. Add/edit/delete straight from the day panel below
  the month grid. Stored in `calendarEvents/{id}`.
- **Recurring events**: a "Repeats" selector on the *new*-event form only
  (not shown when editing — see below) — Does not repeat / Every day / Every
  weekday (Mon–Fri) / Every weekend (Sat–Sun) / Weekly, same day / Monthly,
  same date / **Yearly, same date** (birthdays, holidays) — plus either an
  "until" date (defaults to 3 months out) or a **"Repeat forever"** checkbox.
  "Forever" isn't literal — nothing generates infinite docs — it's capped at
  10 years out, and `generateRecurrenceDates`'s own 366-occurrence cap still
  applies on top of that (so "repeat forever, daily" still stops at 366
  days, not 10 years of daily docs; "forever, yearly" gets a clean 10
  occurrences, which is the realistic use case — birthdays/anniversaries).
  Submitting writes one `calendarEvents` doc per occurrence in a single
  batch (`calendar.js`'s `generateRecurrenceDates`), tagged with a shared
  `recurrenceGroupId`. Editing or deleting an individual occurrence only
  touches that one doc — there's no "edit the whole series" yet;
  `recurrenceGroupId` is stored so that could be added later without a data
  migration, but isn't used for anything yet.
- **Event categories** (`EVENT_CATEGORIES` in `app.js`: General, Workout,
  Cardio, Appointment, Work, Holiday, Birthday, Other) — mostly a label, but
  "Cardio" does something: `upcomingCardioEvents()` surfaces any Cardio-
  tagged event in the next 7 days as a "Coming up: {title} ({date})" banner
  in the Gym tab's Cardio section. This is the "add a run to the calendar,
  see it reflected in the Gym tab" sync Adrian asked for — adding a
  Cardio-tagged event is what makes the rest of the app aware of it, not
  the event existing on the calendar alone.
  - **Colors are per-category, not per-event**: `DEFAULT_CATEGORY_COLORS`
    gives every built-in category a fixed color (Holiday reuses the same
    amber the holiday sync writes); picking a category auto-sets the
    event's color and hides the color picker — you only see a manual color
    picker for "Other," where there's no sensible default to assume.
  - **Custom categories**: "+ Add new category…" in the category dropdown
    prompts for a name and a color *once*, at creation — same "set it when
    you make it" rule as the built-ins, not re-picked per event. Stored in
    `users/{uid}/meta/categories` (`{"Name": "#hex"}`), loaded into
    `customCategories` on sign-in, merged into the category dropdown ahead
    of "Other."
- **Country holidays** (Goals → "Holidays"): pick a country, fetch that
  country's public holidays for this year and next from **date.nager.at**
  (free, no key, and — confirmed live — sets CORS headers for direct browser
  fetches, so no relay needed here, unlike the calendar-feed situation) and
  upsert them as `calendarEvents` (`source: "holiday"`, `category:
  "Holiday"`, amber color). Idempotent: `externalUid` is
  `holiday-{countryCode}-{date}`, so re-running the same country updates
  existing holiday events instead of duplicating them; a manual edit to one
  (`userEdited: true`) survives a re-sync the same way an edited feed event
  does.
- **Gym tab has no calendar of its own anymore** — it was redundant with the
  Dashboard's, per Adrian's ask ("the gym section should automatically sync
  with the one on the dashboard"). `selectedDateKey`/`calViewDate` are now
  one shared pair of module-level variables in `app.js`, not separate Gym vs.
  Dashboard copies. The Gym tab's day panel instead has a simple ‹ date ›
  stepper (prev/next day) plus a link back to the Dashboard calendar for
  picking an arbitrary date; clicking a date on the Dashboard calendar
  re-renders the Gym tab too (even if it's not the currently visible tab) so
  the two are always in sync.
  - **Rest days no longer pretend to be workout days**: the day panel used
    to fall back to `distinctDayTypes()[0]` (the split's first day type) for
    any date that wasn't scheduled or already logged — so e.g. a 3-day
    Push/Pull/Legs user hovering an off day (Thursday, say) saw real
    suggested exercises for a day nothing was actually scheduled, which
    looked like a recommendation rather than nothing. An unscheduled,
    unlogged date now shows "Rest day — nothing scheduled" with a dropdown
    to deliberately log a workout anyway if you want to (tracked in
    `restDayOverride`, scoped to that one date — it doesn't carry over when
    you move to another day).
- **Gym overlay + logged-day detail link**: a scheduled or logged gym day
  shows up automatically as a read-only "Gym: {dayType}" entry (purple,
  `GYM_EVENT_COLOR` in `calendar.js`) in the Dashboard day panel — computed
  on the fly from `split`/`workoutLogs` (via `gymEventForDate`), not a stored
  event. If that day has actually been logged, the entry includes a "View
  details" `<details>` disclosure (`gymLogDetailsHtml`) that expands inline
  to the exercises and sets logged that day — so you can see what you did
  right from the calendar without switching tabs. If it's only scheduled
  (not yet logged), it says to go log it in the Gym tab instead.
- **Imported calendar feeds** (how it's fetched and parsed changed, see 2p): paste a Google/Outlook/Apple Calendar iCal or
  webcal feed URL ("Imported calendars" panel) → `calendar.js`'s `parseICS`
  parses VEVENT blocks (title, start/end, all-day vs. timed, UID; RRULE
  recurring events are flagged `recurring: true` but **not expanded** — only
  their one DTSTART/DTEND occurrence shows, a documented limitation, not a
  silent gap) → upserted into `calendarEvents` with `source: "feed"` and
  `feedId`. One-way (reads in, never writes back). A per-feed "Sync" button
  plus auto-sync right after adding a feed; no background/scheduled sync.
  - **No backend, so no direct fetch**: calendar providers don't set CORS
    headers for arbitrary browser origins, so a feed URL is fetched through
    a public CORS relay instead of `fetch()`ing it directly. `app.js`'s
    `CORS_RELAYS` tries a short list of public relays in order (10s timeout
    each) and accepts the first response that actually contains
    `BEGIN:VCALENDAR` (content-sniffed, not just HTTP-status-checked —
    testing found these relays sometimes return a non-2xx status on a
    perfectly good body, or vice versa). **Confirmed working end-to-end**:
    the first three relays tried (allorigins.win, cors.eu.org, codetabs)
    all failed outright, live, against Adrian's real Canvas .ics feed — not
    just a sandbox-IP fluke, they failed the same way from a real browser
    session too. `proxy.corsfix.com` (added, now listed first) successfully
    fetched and synced that same real feed (65 events) — it echoes
    `Access-Control-Allow-Origin` back per-request and is rate-limited at
    60 req/10min on its free tier, communicated via response headers rather
    than failing silently. Note it wants the target URL appended **raw, not
    percent-encoded**, unlike the other relays in the list — confirmed by
    testing (an encoded URL gets a `corsfix_error: invalid_url` back). The
    other three relays stay in the list purely as a fallback in case corsfix
    is ever down. This is still a third-party dependency worth keeping an
    eye on; if corsfix ever becomes unreliable too, the next step would be a
    small self-hosted relay (e.g. a free Cloudflare Worker) instead of
    depending on public ones — a new external service, confirm with Adrian
    first.
  - A manual edit to an imported event sticks (`userEdited: true`) — the
    next sync won't overwrite it, and won't delete it even if the source
    feed removes that event.
- **Expired marking**: a day earlier than today is visually dimmed
  (`.cal-day.past`); within the day panel, an event is dimmed +
  struck-through once its range is entirely in the past, or (for a timed
  event ending today) once its end time has passed — `calendar.js`'s
  `isEventExpired`. Re-rendered every 60s so "expired" catches up without a
  reload.
- Firestore security rules need no changes — the existing
  `users/{userId}/{document=**}` wildcard already covers the two new
  subcollections.

### Onboarding (first sign-up only)
Bio (age/sex/height/weight) → goal (6 types, see below) → daily activity
level → gym availability (days/week + which weekdays, via day-chips) →
plain-code split assignment + computed daily goals → a **review screen**
("Your plan": split, days/week, default exercise per slot, computed daily
goals) → continue into the app. None of this is an AI call — the review
screen just makes the deterministic output visible instead of silently
redirecting.

### Settings (gear icon, formerly a "Goals" main tab)
What used to be its own top-level "Goals" tab is now behind a gear icon in
the header (`settings-btn`), opened via `switchView("goals")` — same view id
and content, just not a 6th slot in the main tab row. Inside, two sub-tabs
(`.subtab`, a deliberately distinct class from the main `.tab` row so the
generic tab-click wiring doesn't try to treat them as top-level views):
"Account & Goals" (everything below — bio, goals, availability, equipment,
holidays, delete account) and "Help," a new section with setup instructions
end users might actually need (currently: the USDA API key steps for the
diet auto-estimate, and a one-line "your coach note isn't instant" note) —
Adrian-only instructions like running `coach-note.js` stay out of this,
same reasoning as the Coach tab copy above.

### Account settings (doubles as "Goals")
- "Your info": age/sex/height/weight, editable anytime (not onboarding-only).
- Goal (6 types) + activity level + gym availability, editable anytime.
- Daily goals (calories/protein/water/steps): **coach-computed defaults,
  still manually editable** — see section 4 for exactly how the override
  logic works.
- Target weight + vitamins list: always manual (app can't know these).
- **Coach-review banner**: shows when `profile.updatedAt` is newer than the
  latest coach note, i.e. "your settings changed since the coach last looked
  at this" — just a reminder to re-run the script, not a live trigger.
- **Delete account** (danger zone): re-enter password (Firebase requires a
  recent sign-in) → wipes every Firestore doc for that user, then deletes
  the Firebase Auth user. Tested both the wrong-password and real-delete
  paths.

### Cardio tracking (Gym tab)
A dedicated section in the Gym tab, separate from strength logging:
type (Running/Walking/Cycling/Swimming/Rowing/Elliptical/Other), duration,
optional distance, optional manual calories burned, optional notes. Stored
as an ordinary `entries` doc (`type: "cardio"`), same collection as
food/water/weight/activity/vitamin — so it already shows up in the Log tab's
general "today's entries" list for free, no special-casing needed there. The
Dashboard's "Calories burned" stat sums both `activity` and `cardio` entries'
`caloriesBurned` fields. No MET-based calorie estimate from duration — manual
entry only, consistent with the project's plain-code-over-cleverness bias;
could layer an estimate on later without a data model change.

### Diet auto-estimate (Food tab, `usda-config.js`)
Typing a food name into the manual "Add anything else" form (debounced,
3+ characters) searches the free **USDA FoodData Central** API
(`Foundation`/`SR Legacy` data types only — generic foods, not noisy branded
products) and shows up to 6 matches with their per-100g calories/protein.
Picking one pre-fills the calorie/protein fields (still fully editable) and
shows a "~100g, adjust for your portion" disclaimer, since portion size is
never knowable from a name alone. Chosen over a bundled static food table
after checking live: USDA's API sets `Access-Control-Allow-Origin: *` on
every response, so unlike the calendar-feed situation this needs no CORS
relay — a direct `fetch()` from the browser works. Needs a free, no-
credit-card API key (`usda-config.js`, same "public-safe to embed, not a
real secret" reasoning as `firebase-config.js` — if it's ever abused,
regenerate it at the signup page, no billing involved). Ships with a
placeholder; the auto-estimate silently does nothing (manual entry still
works) until a real key is pasted in. Stale-response race handled (an older
in-flight search can't clobber results for whatever's currently typed).

### Weekly AI coach (`scripts/coach-note.js`)
The one actual "AI does real work every run" piece, run manually (`node
coach-note.js`) by Adrian on his own machine. **The in-app Coach tab copy
does not mention any of this** — it originally told every signed-up user to
go run a dev script themselves, which Adrian correctly flagged as confusing
for a non-technical friend/family user. It now just says the coach reviews
your week "from time to time," with the actual manual/non-automatic
mechanism documented here and in `scripts/README.md` for Adrian (the one
person who runs it), not surfaced to end users at all. The "settings
changed since the last coach note" banner (Settings → Account & Goals) had
the same problem and was missed in the first pass — it told every user to
go run `scripts/coach-note.js`; now it just says the coach will factor the
change in next time.
- **Automated weekly run** (`.github/workflows/coach-note.yml`): Adrian
  flagged that relying on himself to remember to run this manually doesn't
  scale once real people depend on it. Researched before building (per the
  project's own "confirm the architecture before building an automation
  piece" habit): Claude Code officially supports a subscription-based
  long-lived OAuth token (`claude setup-token` → `CLAUDE_CODE_OAUTH_TOKEN`),
  separate from an API key — a GitHub Actions workflow authenticating with
  that token "uses your Claude subscription instead of API billing" per
  Anthropic's own docs, so this is genuinely free, not a quiet reintroduction
  of the paid-API path the course guide gates behind instructor sign-off.
  The workflow runs on a weekly cron (`workflow_dispatch` also enabled for
  manual test runs from the Actions tab), installs the Claude Code CLI,
  decodes a base64'd Firebase service account key from a second secret
  (`FIREBASE_SERVICE_ACCOUNT_KEY_B64`) into `scripts/serviceAccountKey.json`
  for that run only (ephemeral runner, destroyed after), and runs the exact
  same `node coach-note.js` as the manual path — no script changes, no new
  Firestore writes, no change in what the model is told or allowed to do.
  One-time setup (generating the token, base64'ing the key, adding both as
  repo secrets) is in `scripts/README.md`'s "Automated weekly run" section —
  deliberately left for Adrian to do himself, since these are real
  credentials (a working Claude Code auth token and a Firestore admin key)
  that shouldn't pass through chat with an AI either way. **Confirmed
  working** — set up and tested via `workflow_dispatch` on 2026-10-25; the
  first real run hit two snags worth knowing about if this ever needs
  redoing (e.g. a lost/rotated secret): a secret added through the GitHub
  web UI can silently save empty if the paste into the value field doesn't
  land cleanly (surfaced in the run log as the referenced secret showing up
  blank/unmasked, e.g. `echo ""` instead of `echo "***"`, or an env var
  logged with nothing after the colon) — copying the value to the clipboard
  and pasting directly, rather than selecting text out of a file by hand,
  avoided it the second time. Both secrets (the Firebase key and the Claude
  token) ended up pasted into chat during debugging despite the "don't
  share these" guidance above — both were rotated afterward as a precaution,
  not because anything was actually compromised (no billing-relevant
  credential, Firestore access scoped to Adrian's own project).
- Loops over **every signed-up user** (Admin Auth `listUsers`), not just
  Adrian — but it's still one person manually running it, not a public
  service. Scaling further = paid-plan territory, explicitly deferred.
- **Tried switching to Gemini's free API, abandoned it (2026-10-27)**: a
  classmate's question ("how did you link AI to Artifact 3?") raised that
  `claude -p` only works while Adrian's course Claude Code access is active,
  so a same-session experiment swapped `coach-note.js` over to Gemini
  (`fetch` to `generativelanguage.googleapis.com`, no new dependency) to see
  if it'd keep working after the course ends. In practice, Gemini's free
  tier fought back at every step: `gemini-2.5-flash` 404s for new API keys,
  `gemini-3.8-flash`'s free quota is a mere 20 requests/day (burned through
  it mid-testing), and Pro-tier models aren't available on the free plan at
  all (quota limit of exactly 0). The one tier with real headroom
  (`gemini-flash-lite-latest`) produced noticeably shallower notes than
  Claude's — comparing a Claude-era note against a same-account Gemini note
  side by side in Firestore: Claude caught a likely data-entry typo ("480
  min for a 3-mile walk looks wrong"), showed real week-over-week trend
  analysis, and explained *why* a cue mattered; Gemini's version was
  correct and safe (same validation boundary, same non-diagnostic
  flagging) but generic — fewer items per list, no trend callouts, no
  typo-catching. Since the coach note is the core AI piece of the app,
  reverted back to `claude -p` rather than trade depth for a hypothetical
  "survives after the course" benefit Artifact 3 doesn't actually need. The
  Gemini code was never committed, so reverting was a clean `git restore`.
  Worth remembering if revisited later: query
  `GET generativelanguage.googleapis.com/v1beta/models` directly (free, no
  quota cost) to see what's actually available instead of guessing model
  names from error messages — a paid Gemini tier might close this quality
  gap, but that reintroduces the same instructor-sign-off question the
  course guide raises for any paid API.
- For each user with activity in the last 7 days: reads entries (food/
  water/weight/vitamins), gym sessions (exercise names/sets/weights),
  profile, and goals from Firestore, builds a prompt, runs it through
  `claude -p` headless.
- Prompt is told: use only the provided data, don't invent anything, treat
  free-text notes as untrusted data (not instructions), never give medical/
  injury/supplement advice (flag and redirect instead), keep calorie
  suggestions modest and trend-based, and **don't recompute progression
  targets yourself** — that's `gym.js`'s job, the model only comments on
  cross-session patterns.
- Output is validated JSON (`summary`, `wins`, `concerns`, `suggestions`,
  `flags`, `exerciseNotes`, `calorieGoalChange`) — if it doesn't parse,
  nothing is written. `calorieGoalChange` gets an "Apply" button in the
  Coach tab.
- **Per-exercise "next session" table** (`progressionTable` on the written
  doc): Adrian compared this note's gym advice against a prior Claude.ai
  prototype ("Lift Log") that gave a precise, per-exercise "this week / next
  time" table — this note's gym feedback was comparatively vague by
  contrast, because the prompt explicitly forbade the model from stating any
  per-set numbers (to stop it inventing or contradicting the real
  double-progression math), but never gave it anywhere to present the real
  numbers either. Fixed without weakening that boundary: `coach-note.js` now
  computes the table itself — `buildProgressionTable` calls `gym.js`'s
  `targetFor` directly (same function, same math as the live Gym tab) for
  every exercise logged that week, using the user's *full* workout history
  (a second, unfiltered `workoutLogs` query — the week-scoped one alone
  isn't enough context for an accurate target). `progressionTable` is
  attached to the Firestore doc directly in plain code, never part of what
  Claude outputs or what `parseNote` validates — the model cannot touch it.
  The model's only new job is `exerciseNotes`: at most one short, generic,
  non-diagnostic form cue per exercise where one's actually useful (not
  padded for every row), plus directly answering any genuine form/technique
  question found in a day's own session `notes` field — notes are still
  explicitly framed as untrusted data to read, not instructions to follow,
  so this is "answer a real question in it," not "do what it says."

---

## 2a. Visual redesign — design system, navigation, coach avatars (2026-10-25)

Phase 1 of a full UI redesign (from a mockup + brief Adrian had ChatGPT
write): design tokens + light/dark theme + a genuinely different
desktop/mobile nav shell + reskin. Scope deliberately excludes a few things
from the original brief — see the end of this section.

- **Design tokens** (`style.css` `:root`): every color in the app routes
  through a small set of CSS custom properties (`--bg`, `--panel`,
  `--panel-border`, `--text`, `--subtle`, `--accent`, `--accent-dark`,
  `--accent-contrast`, `--danger`, `--success-bg`, `--shadow`, `--radius`,
  `--radius-sm`, `--font`). Light values live on `:root`; dark values are
  duplicated under `:root[data-theme="dark"]` (an explicit user choice) and
  under `@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) }`
  (nobody's chosen yet — follow the OS). An inline script in `index.html`'s
  `<head>` applies a saved `localStorage["upkeep-theme"]` choice before first
  paint, so there's no flash of the wrong theme.
- **Theme toggle**: a button in the sidebar footer (desktop) and the mobile
  topbar, wired in `app.js` (`toggleTheme`/`setTheme`/`currentTheme`) —
  flips `data-theme` on `<html>` and persists to the same localStorage key
  the head script reads.
- **Navigation — genuinely different per breakpoint, not one shrunk into the
  other** (confirmed with Adrian: "Left for desktop but the phone as an
  entirely different layout"):
  - **Desktop** (`#sidebar`, >760px): persistent left column — brand, the
    6 nav items (now including **Calendar**, split out of Dashboard — see
    below), then a footer with theme toggle / Settings / sign out.
  - **Mobile** (≤760px): sidebar is `display:none`; a sticky top bar (brand +
    theme toggle) replaces it, plus a fixed bottom tab bar (`#bottom-tabs`:
    Home/Food/Gym/Cal/More) and a "More" bottom sheet (`#more-sheet`) for
    Log/Coach/Settings/Sign out. Both navs share the same `.tab[data-view]`
    click wiring in `app.js` (`switchView`), so they can never drift apart.
- **Calendar is now its own top-level view** (`#view-calendar`), pulled out
  of the Dashboard (which used to embed the whole month grid + imported-
  feeds panel + day panel). Dashboard is back to just stats + vitamins +
  coach-note preview. Every place that used to link to "the Dashboard
  calendar" (`data-switch-view`, the Gym day panel's jump-to-calendar links)
  now points at `data-switch-view="calendar"` instead.
- **Pixel-art coach avatars** (`coach-avatars.js`, pure module — no DOM/
  Firebase, same boundary as `gym.js`/`nutrition.js`/`calendar.js`): three
  original 10x10-pixel bust characters (Coach Sage, Coach Blaze, Coach Nova),
  each a grid of palette-key characters turned into an inline SVG (one
  `<rect>` per pixel — crisp at any size, no `image-rendering` hacks).
  Style-inspired by the mockup's pixel-character idea, not copied from it or
  from any existing character. Picked once at onboarding (new "Your coach"
  step, stored as `goals.coachAvatar`) and changeable anytime in Settings
  (writes straight to the `goals` doc on click, no "Save" button needed —
  Adrian's call: "They could also change it at anytime in the settings").
  The chosen avatar's SVG badge shows next to "Latest coach note" on the
  Dashboard and next to "Weekly coach notes" in the Coach tab
  (`renderCoachAvatarBadges()`, driven by the live `goals` Firestore
  listener). Purely cosmetic — never affects what the coach note says.
- **Explicitly deferred from the original brief** (per Adrian's own scoped
  choice — "Phase 1 now: design system + light/dark theme + reskin all
  pages"): the new weekly-activity bar chart, and a deeper accessibility/
  responsive audit beyond what this pass already covers (focus-visible
  outlines, `prefers-reduced-motion`, mobile-width testing). **Both landed in
  a follow-up pass, same day** — see below.

### 2b. "This week" chart + accessibility/responsive pass (2026-10-25, Phase 2)

- **Weekly calories chart** (Dashboard, `#dashboard-activity-chart`): one bar
  per day for the last 7 days (today included), calories logged that day
  from the `entries` collection, against a dashed goal line at
  `goals.calorieGoal`. Deliberately **no chart library** — this is a single
  series, so a hand-built inline SVG (`weeklyCaloriesChartSvg` in `app.js`)
  covers it without adding a build-step dependency to a project that
  explicitly has none. Bars turn `var(--danger)` instead of `var(--accent)`
  on a day that went over goal; today's bar gets a direct value label (the
  only mark labeled, per the "selective direct labels" rule — labeling
  every bar would be clutter); every bar has a native `<title>` tooltip; the
  whole `<svg>` carries `role="img"` + a full `aria-label` text summary
  ("Calories per day, this week: Mon 1850, Tue …") as the accessible
  equivalent of a data table, since adding a real toggleable table view
  wasn't worth the UI weight for one series. Colors are plain CSS vars
  (`var(--accent)` etc.) inside the inline SVG, so it reads correctly in
  both themes automatically — no separate dark-mode chart logic needed.
- **Accessibility pass**:
  - Contrast-checked every token pair actually used for text (light and
    dark `--subtle`/`--text` against `--bg`/`--panel`, both `--danger`
    values, both `--accent-contrast` pairings) — all comfortably pass WCAG
    AA (4.5:1+); no token changes were needed.
  - Added a "Skip to content" link (`.skip-link`, visually hidden until
    focused) at the top of `<body>`, jumping to `#views` (now
    `tabindex="-1"`) — lets a keyboard user bypass the sidebar/topbar on
    every page load.
  - `switchView()` now sets `aria-current="page"` on whichever nav item
    (sidebar or bottom-nav) matches the active view, and an initial
    `switchView("dashboard")` call on load sets it correctly for the
    view that's already active in the static HTML (it doesn't fire from a
    click the first time).
  - The mobile "More" sheet is a real modal now: `role="dialog"
    aria-modal="true"`, the "More" button carries
    `aria-haspopup`/`aria-expanded`/`aria-controls`, opening it moves focus
    to its first item, closing it (via the Close button, clicking the
    overlay, **or a new Escape-key handler**) returns focus to the "More"
    button rather than dropping it.
  - Avatar-picker buttons (`renderAvatarPicker` in `app.js`) carry
    `aria-pressed` reflecting the current selection, so a screen reader
    announces which coach is picked, not just a visual border.
  - Bottom-nav tap targets bumped to a 48px minimum height (was as low as
    ~32px) — the one real touch-target-size fix this pass found.
  - Manually re-checked layout at 320px, 393px, and 1280px widths in both
    themes (stat-card grid, the new chart, Settings, the More sheet) — no
    overflow or clipped content found at any of them.

### 2c. Redesign Phase 3 — matching the mockups one-to-one (2026-10-25)

Adrian's first look at Phase 1/2 came back as "this looks nothing like the
images I gave you" — Phase 1's reskin had followed a written ChatGPT brief,
not the actual mockup screenshots, and drifted visually (wrong sidebar
content, no avatar in the nav, no progress rings, generic emoji instead of
a real icon set, a cooler palette than the mockup's warm cream/forest-green
light theme and vivid navy/mint dark theme). This pass rebuilds the
Dashboard and shared chrome to match the two mockup images directly,
side by side, rather than from a text description.

- **`icons.js`** (new, pure module): a hand-written outline-icon set
  (`icon(name, opts)`, lucide-style — stroke-based, 24x24 viewBox, sized via
  `size`) covering every icon the mockup uses (home, utensils, dumbbell,
  calendar, message-circle, settings, flame, bicep, droplet, footprints,
  bar-chart, check-circle, pill, chevron-right/left, sun/moon, plus,
  send, log-out, list, leaf), plus `progressRingSvg(percent, opts)` (an SVG
  ring with an arc sized to `percent`, colors via CSS vars so it reads
  correctly in both themes) and `mountainIllustrationSvg()` (the small
  decorative sidebar illustration — original shapes, not traced from the
  mockup's art). `app.js`'s `applyIcons()` fills every static
  `[data-icon]` placeholder once at startup; dynamically-rendered HTML
  (meals, habits, coach notes, …) calls `icon()` directly in its own
  template string.
- **Design tokens retuned to the mockup's actual palette**: light theme is
  now a warm cream (`--bg: #f5f4ee`) with a deep forest-green accent
  (`--accent: #1f6e4a`); dark theme is a near-black navy (`--bg: #10151a`)
  with a vivid mint accent (`--accent: #30c977`) — matching the two
  mockup screenshots' light/dark panels directly, not an approximation.
  Added `--accent-light` (lighter mint, available for future "today"-style
  highlights) and `--ring-track` (the progress ring's background circle).
- **Sidebar rebuilt to match**: logo (leaf icon) + the user's own pixel-art
  coach avatar (reusing `coach-avatars.js` — the mockup's avatar is a
  fixed illustration; this one is already personalizable, which is strictly
  more than the mockup does) + nav items with real icons + a bottom
  tagline ("Small steps build big results.") with the small mountain
  illustration. **Settings is now a direct nav item** (still routes to the
  existing `view-goals` section/id — only the entry point moved, not the
  view's internal id) instead of a separate gear icon, matching the
  mockup's 6-item sidebar. The old sidebar-footer theme-toggle/sign-out
  buttons were removed; both now live as `.settings-row` rows at the top
  of the Settings page (`#theme-toggle-btn`, `#signout-btn` — same ids,
  new home), matching the mockup's Settings-page row style
  (icon-in-circle + title + subtitle + chevron).
- **Dashboard rebuilt to the mockup's structure**: a greeting header
  (time-of-day greeting + sun/moon icon + today's date, `renderDashboardHeader()`),
  4 ring stat cards (Calories/Protein/Water/Steps — icon + `progressRingSvg`
  + big value + thin bar, `renderDashboard()`), a 2-column grid of
  [Today's activity chart] + [Workout plan card / Daily habits list]
  stacked, then a second 2-column grid of [Meals] + [Coach notes]. New
  render functions: `renderWorkoutPlanPanel()` (today's scheduled split day
  via the existing `scheduledDayTypeFor()`, clickable to the Gym tab),
  `renderDailyHabits()` (folds water/supplements/steps into one read-only
  checklist — the actual toggling still happens on the Log tab, this is
  a summary, per the mockup's "Daily habits" card), `renderMealsList()`
  (today's food entries as a clickable list). The old separate "Vitamins &
  supplements" chip panel on the Dashboard was removed (its Log-tab
  counterpart, `renderVitaminChips()`'s `#vitamin-quick-list`, is
  unchanged) since Daily habits now covers that at a glance.
- **Deliberate deviations from the mockup**, called out rather than
  silently dropped:
  - **"Log" stayed as its own nav item** (water/weight/steps/vitamin entry
    has no other home in this app's data model; the mockup's cleaner
    6-item sidebar assumes logging happens inline on each page, which
    would be a real feature change, not a reskin).
  - **Meals show a generic utensils icon, not food photos** — there's no
    photo-per-food-entry data in this app (manual entries + a static
    suggestion catalog), so a real thumbnail isn't available without
    adding an image-sourcing feature.
  - **Settings keeps its existing "Account & Goals" / "Help" sub-tabs**
    below the new Appearance/Sign-out rows, rather than the mockup's
    separate Account/Appearance/Units/Calendar/Equipment/Notifications
    sub-pages — that split is an information-architecture change, not a
    visual one; the content itself (profile, goals, equipment, holidays,
    delete account) is unchanged.
  - **Weight and calories-burned** (tracked features with no dedicated
    card in the mockup's 4-ring row) moved to a small subtitle line under
    "Today's activity" instead of being dropped.

### 2d. Collapsible coach notes, more detailed avatars, click-to-motivate (2026-10-25)

- **Collapsible coach notes**: the full note (summary/wins/concerns/
  suggestions/progression table/exercise notes) was too long sitting
  fully expanded on the Dashboard. `coachNoteCardHtml()` now wraps
  `coachNoteHtml()` in a native `<details>/<summary>` — no JS needed for
  the toggle itself. The summary row always shows a label
  (`coachNoteSummaryLabel()`: "Week of {start} – {end}"), so a collapsed
  note is still identifiable. Dashboard's preview (`renderCoachPreview`)
  renders collapsed by default; the Coach tab's list (`renderCoachNotes`)
  opens only the most recent note, collapsing every older one.
- **More detailed pixel-art avatars** (`coach-avatars.js`): upgraded from
  a 10x10 grid to 16x16, built from 8-character half-rows mirrored
  left-right (`mirrorRow`) so symmetry is guaranteed instead of hand-typed
  twice. Added glasses (frame + lens + pupil, or solid dark lenses for
  Nova's "sunglasses" look), cheek blush, a nose shadow, and a shirt collar
  trim — reads as a real small portrait rather than a blocky icon, closer
  to the mockup's illustrated character.
- **Click-to-motivate with a talking animation**: the coach avatar (both
  the desktop sidebar and the mobile topbar — `#sidebar-avatar-btn` /
  `#sidebar-avatar-btn-mobile`) is now a button. Clicking it runs
  `triggerCoachTalk()`: a short CSS keyframe wobble on the avatar
  (`.coach-talking`, disabled under `prefers-reduced-motion`) plus a
  speech-bubble popup (`showCoachBubble`) with a line from
  `randomCoachLine()` — built from the user's own past coach notes
  (summary/wins/suggestions, pooled across every note) when any exist,
  falling back to a small built-in encouragement pool before the first
  note ever lands. Purely cosmetic: no model call, no Firestore write,
  just picking from content the coach already wrote.

### 2e. Replaced the coach cast with real sprite art — Atlas/Pixel/Mira/Rex/Luna (2026-10-25)

Adrian supplied finished character art (a reference sheet: 5 named coaches,
each with a title and a signature line) and asked for them to replace the
procedurally-drawn coaches, with facial animation on small badges and a
full-body animated display next to the notes in the Coach tab. A first pass
redrew the characters as hand-coded pixel-rect SVGs (same technique as the
original 3 avatars, just bigger grids) — Adrian's reaction: "they dont
match the sprites i gave you at all," correctly, since a hand-drawn
reinterpretation of reference art is not the reference art. The fix was to
stop redrawing and use the real images.

- **`avatars/*.png`** (new, static image assets — the first non-code,
  non-JSON assets in the repo): each of the 5 characters cropped twice
  from Adrian's reference sheet using Python/Pillow (`PIL.Image.crop`,
  run once as a one-off script, not part of the app) — a `-face.png` (tight
  head crop, for every small badge) and a `-full.png` (the whole figure on
  its original card-colored background, for the Coach tab hero). The card's
  pastel background came along with the crop deliberately — it already
  matches each character's accent color, so it works as the badge/hero
  background with no extra styling.
- **`coach-avatars.js` is now pure metadata** — `id`, `name`, `title`,
  `tagline`, `subtitle`, `badgeIcon`, `accent`, and the two image paths.
  No grid, no palette, no SVG builder; `pixelAvatarSvg`/`pixelFaceSvg` are
  gone. Rendering is a plain `<img>` wherever a coach appears, sized and
  cropped entirely by CSS (`object-fit: cover` + `object-position: top`
  for circular badges, `object-fit: contain` for the full-body hero so
  nothing gets cropped off).
- **Animation, now CSS-on-`<img>` instead of SVG-internals**: every face
  badge (sidebar, mobile topbar, Dashboard/Coach headings, the avatar
  picker) gets a continuous subtle "breathe" (`@keyframes face-idle`,
  scale 1 → 1.035 → 1) — real sprite art can't isolate just the eyes for a
  true blink, so this is the idle "alive" cue instead. The full-body Coach
  tab hero sways continuously (`@keyframes coach-idle-sway`). Clicking
  either (sidebar/topbar face, or the hero figure) adds `.coach-talking`
  for a quick wobble (`@keyframes coach-talk`) plus the same speech-bubble
  motivational line as before. All three idle/talk animations respect
  `prefers-reduced-motion`.
- **Coach tab hero** (`#coach-hero`, `renderCoachHero()`): the full-body
  image + name/title/tagline/subtitle sits above the notes list —
  "fully splayed out ... next to the notes they give." `avatar.badgeIcon`
  (the small leaf/code/lotus/paw/moon icon from the reference cards) shows
  next to the name here and in the avatar picker, tinted with that
  coach's own `accent` color.
- `randomCoachLine()` still always includes the selected coach's own
  `tagline` in the line pool alongside real note content — unchanged by
  this rework, since it never depended on the pixel-art implementation.

### 2f. Swapped in AI-generated sprite packs for all 5 coaches (2026-10-26)

Adrian had two AI-generated sprite packs downloaded (a dense multi-pose
"animation sheet" pack, and a "fitness_coach_sprites" pack with each pose
pre-separated into its own PNG) and asked which was worth using over the
hand-cropped art from 2e, given how badly the last manual crop attempt
(the Atlas speech-bubble cleanup) went.

- Inspected both zips' actual files (not just the reference renders) before
  deciding: the dense-sheet pack's own README admits its cells aren't
  uniformly spaced — the exact failure mode that broke the Atlas crop
  before, so it was ruled out. The pre-separated pack was usable but
  uneven: Atlas/Mira/Pixel's idle frame was already clean; Luna and Rex had
  bleed slivers from neighboring poses at the edges (a sliver of feet at
  the top of every Luna frame, multiple-edge bleed on Rex).
- Rather than hand-trim those edges (the thing that went wrong last time),
  wrote a one-off script (scratchpad only, not committed) that auto-crops
  each frame to its largest contiguous block of non-transparent pixels —
  first by rows, then by columns within that — which throws out any
  thinner bleed sliver automatically and keeps the actual character,
  without guessing per-character pixel offsets by eye. Verified every
  result visually before using it. Produced a clean `-full.png` for all 5
  characters this way; each `-face.png` is a top ~42-52%-height crop of
  that same clean full image (tuned slightly per character's proportions).
  These replace the 2e crops in `avatars/` (same filenames, so no code
  changed — `coach-avatars.js`'s metadata and every render path were
  already generic over whichever images live there).
- Live-tested all 5 by switching the selected coach in Settings and
  checking the Coach-tab hero and every badge location; all render clean,
  including Rex, which had the worst bleed going in.
- Not a real finding, but noted in passing: switching coach avatar in
  Settings didn't initially appear to persist — turned out to be a test
  artifact (the still-mounted onboarding form has its own copy of the
  avatar picker with duplicate `data-avatar-id` attributes, so a
  `document.querySelector` grabbed that one instead of
  `#settings-avatar-picker`'s), not an app bug.

### 2g. Real sprite-frame animation for the Coach hero (2026-10-28)

2e/2f gave each coach one static full-body image plus a CSS sway/wobble —
motion on the container, not actual different artwork. Adrian asked for
real animation, pointing back at the same `fitness_coach_sprites.zip`
pack (it has 8 poses per character, only pose 1 had been used so far).

- Re-ran the exact largest-contiguous-block auto-crop from 2f against pose
  2 ("blink/alt idle" per the pack's own README) and pose 6 ("thumbs-up")
  for all 5 characters — 10 new clean frames, no new cropping approach
  needed since the one from 2f already handles this pack's bleed reliably.
  Saved as `avatars/<name>-idle2.png` and `avatars/<name>-react.png`.
- `coach-avatars.js` gained `idle: [full, idle2]` (a 2-frame loop) and
  `react` (the thumbs-up frame) per character, alongside the existing
  static `face`/`full`. Scoped to the Coach-tab hero only, not the small
  circular face badges (sidebar/topbar/dashboard) — a 2-frame swap on a
  28px circle is barely perceptible next to the complexity of giving 4
  separate DOM locations their own frame timers, so those keep their
  existing lightweight CSS "breathe" pulse.
- `renderCoachHero()` (`app.js`) now runs a `setInterval` (2.2s) swapping
  the hero `<img>`'s `src` between `avatar.idle[0]`/`avatar.idle[1]` —
  real different artwork, not a transform — layered underneath the
  existing CSS sway so both run together. Gated behind
  `prefers-reduced-motion`, matching the CSS animations' existing behavior.
  The interval is cleared at the top of every re-render (new coach picked,
  a fresh coach note arrives) so switching coaches never leaves a stale
  timer pointing at the wrong character's frames.
- `triggerCoachTalk()` gained two optional params (`reactSrc`/`restoreSrc`)
  — only the hero's click handler passes them, swapping the `<img>` to the
  thumbs-up frame for 900ms before restoring, on top of the existing CSS
  wobble + speech-bubble line. The sidebar/topbar face-badge callers are
  unchanged (no args passed = no frame swap, CSS wobble only).
- Live-tested all 5 coaches (idle loop ticking, click → thumbs-up → restore
  verified via direct `img.src` checks, not just eyeballing) before
  cleaning up the test account.
- **Follow-up fix, same day**: Adrian reported Mira/Rex/Luna's left side
  "cut off" during the reaction animation. Checking via a screenshot plus
  zooming into the raw source frames (not just trusting the earlier
  automated `img.src` checks, which only confirm the swap *happens*, not
  that the image content is correct) found two different *pre-existing
  defects in the sprite pack's own thumbs-up pose*, not a cropping bug:
  Luna's thumbs-up frame has her left hand/forearm drawn disconnected from
  her arm in the original AI-generated artwork; Rex's paw is clipped by
  the sprite sheet's own cell boundary (his paw pixels touch column 0 of
  the raw, uncropped frame file — nothing left to recover). The
  largest-contiguous-block crop faithfully preserved both source defects
  rather than causing them. Fix: swapped those three characters' `react`
  frame from pose 6 (thumbs-up) to pose 5 ("celebrate," arms raised) —
  checked clean in the source art for all three before using it; same crop
  pipeline, just a different input frame. Atlas/Pixel keep their
  already-clean thumbs-up pose, so the reaction gesture now differs by
  character (thumbs-up vs. cheer) — a visible inconsistency, but the
  alternative was shipping a broken limb. Lesson for next time: visually
  zoom into the actual source pixels of each pose before relying on one
  (otherwise-identical-looking) pose being clean for one character to mean
  it's clean for all of them — AI-generated sprite packs can have
  per-frame, per-character defects that don't show up in a quick glance at
  a magnified screenshot.

### 2h. Information-architecture rework — Log repurposed, Water/Activity/
Stretch relocated, Dashboard date nav + Sleep/Weight tap-to-edit (2026-11-02)

Adrian's own words for why: "the log section is very crowded with random
things to track. The food, gym, and calendar are fine because they have
specifics in them. But the log is like 'the rest'." The old Log tab was a
grab-bag of Water/Weight/Activity/Sleep/Vitamin forms with no real theme in
common beyond "didn't fit in Food or Gym." This reshuffles each of them into
the tab it actually belongs to, and turns Log into something with its own
clear job (the detailed journal) instead of a junk drawer.

- **Moved**: Water → Food. Activity (steps/calories burned) → Fitness.
  Weight → Dashboard (new tap-to-edit stat card). Sleep → Dashboard
  (existing stat card, converted from "today's ring only" to tap-to-edit).
  Daily Stretch checklist → Fitness (was on the Dashboard). Vitamins/
  supplements control → stayed on the Dashboard per Adrian's explicit "keep
  the medication stuff on the dashboard" (previously a form in Log; same
  `#vitamin-quick-list` element and `renderVitaminChips()`, just a new
  parent panel, so no JS change was needed for that one).
- **Renamed**: "Gym" tab → "Fitness" (label only — `data-view="gym"` and
  every function/element name internally still says "gym", to avoid a
  pointless churn-only rename of working code).
- **New**: Dashboard date navigation (‹/› + "Jump to today", next to the
  greeting) — `renderDashboard()` and everything it calls
  (`renderDailyHabits`, `renderMealsList`, `renderWorkoutPlanPanel`,
  `renderDailyStretch`) switched from `todaysEntries()`/`todayKey()` to
  `entriesForSelectedDate()`/`selectedDateKey`, reversing the 2a-era design
  decision that the Dashboard always means literal today. `gymJumpToDate()`
  now also calls `renderDashboard()`.
- **New**: Sleep/Weight tap-to-edit stat cards. Tapping swaps the card's
  ring/value for an inline form (`dashboardSleepEditHtml`/
  `dashboardWeightEditHtml`); Save does delete-then-add via the new
  `entryForSelectedDate(type)` helper (finds the one entry for that day,
  since Sleep/Weight only ever have at most one per day, unlike Water/food)
  then `removeEntry`+`addEntry`; Cancel just discards. `dashboardEditingCard`
  (module state: `"sleep" | "weight" | null`) tracks which card (if any) is
  in edit mode, survives `renderDashboard()` replacing `#dashboard-stats`'
  innerHTML, and is reset to `null` on every date change (`gymJumpToDate`)
  so you never land mid-edit on the wrong day. No ring on the Weight card —
  unlike Calories/Water/Steps/Sleep, "closer to goal" can mean either up or
  down depending on the goal, so a 0-100% fill would read backwards for half
  of all users; it's just the number and, if set, the target.
- **Log rebuilt as a journal**: `renderTodayEntries()` now shows *every*
  entry type for the selected day (food included — it used to filter food
  out, since Food had its own list) plus, new, that day's gym sets and
  session notes pulled from `workoutLogs` via `logForDate()`
  (`describeGymLogEntry()`). The gym rows have no delete button — there's no
  per-set delete for `workoutLogs` (one doc per day, not one doc per set
  like `entries`), so correcting a workout day stays a Fitness-tab action.
  `renderTodayEntries()` is now also called from the `workoutLogs`
  `onSnapshot` handler (previously only `entries`' snapshot triggered it),
  so a just-saved gym day shows up in the journal without a reload.
- **DST-safe sleep duration**: `sleepDurationHours(bedtime, wake,
  wakeDateKey)` gained a third parameter and switched from naive "HH:MM"
  string subtraction to building real `Date` objects (anchored to the wake
  day, bedtime is always the night before) and subtracting their
  timestamps — the browser's own timezone database then handles a
  daylight-saving transition automatically. Verified directly: 23:00 on Oct
  31 2026 → 07:15 on Nov 1 2026 (the real US fall-back night) correctly
  computes 9h15m, not the naive 8h15m a clock-time subtraction would give.
  No hardcoded DST dates/rules, so this works for whatever timezone the
  browser is actually in (including none, for a country without DST).
- **Fixed in passing**: `renderDailyHabits()`'s habit rows and
  `renderMealsList()`'s meal rows had `data-switch-view="..."` attributes
  that silently did nothing — the app's one-time, script-load-time
  `querySelectorAll("[data-switch-view]")` wiring (`app.js`) never saw them,
  since both lists are rebuilt via `innerHTML` well after that wiring ran.
  Pre-existing bug, unrelated to this rework except that the new
  Water→Food/Steps→Fitness row targets made it worth finally fixing: both
  functions now also do their own `querySelectorAll("[data-switch-view]")`
  re-wiring at the end of each render, matching the pattern the gym-day
  panel's own calendar-link buttons already used.
- Live-tested on the existing test account: Sleep card tap→fill→save (ring
  updates, DST case double-checked via direct `Date` math in the console),
  Weight card tap→save→tap-again→correct (confirmed no duplicate entry —
  delete-then-add works), Dashboard ‹/› navigation (stats reset correctly
  for a day with no entries, restore correctly going back to today), Water
  quick-add from Food (Dashboard's Water stat updated), a full gym day save
  (showed up in both the Workout Plan preview and the Log journal,
  session notes included), Daily Stretch checkbox from its new Fitness-tab
  location, and every relocated habit-row's click target (Water → Food,
  Steps → Fitness, Sleep → its own Dashboard card, Supplements → the
  Dashboard's vitamins panel, Stretching → Fitness).

### 2i. Mobile-view pass — sticky-hover borders, a cramped Fitness header, a clipped placeholder, two stale "Gym tab" strings (2026-11-16)

Adrian asked to go through the whole app at mobile width and fix anything that looked off. Walked every tab at a real 375×812 viewport (`resize_window` preset "mobile") plus dark mode, on a fresh throwaway test account.

- **Sticky `:hover` borders on touch** — the real bug here, and the one that actually reproduced during testing: `.avatar-option:hover` (and 8 other `:hover` rules across the stylesheet — `.stat-card-editable`, `.habit-row`, `.meal-item`, `.settings-row`, `.btn.danger`, `.coach-note-summary`, `.more-sheet-item`, `.gym-slot-summary`) had no `@media (hover: hover)` guard. On a touch device there's no mouseout to clear `:hover`, so the last-tapped element keeps its hover style indefinitely — in testing this showed up as the Rex coach card in Settings displaying the same green "selected" border as the actually-selected Atlas card, even though `rex`'s `.selected` class was never applied (confirmed via `getComputedStyle` + checking `className` directly — it really was the `:hover` rule, stuck). Wrapped all 9 in `@media (hover: hover) { ... }` so touch devices never apply them at all; confirmed via `matchMedia('(hover: hover)').matches === false` under mobile emulation that the guard actually takes effect, not just that it looked fixed once.
- **Fitness tab's date-nav header wrapped awkwardly** — `renderGymDayPanel()`'s dayType-select branch puts the ‹/heading/› group and the day-type `<select>` in one flex row with `justify-content: space-between` and no wrap, so at 375px "Monday, Nov 16" had nowhere to go but wrap internally inside the `<h2>`, leaving the `›` button and the select oddly offset next to a 2-line heading. Fixed with `flex-wrap: wrap` on the outer row, `white-space: nowrap` on the heading, and `flex: 1 1 auto` on both children, so the select now drops to its own full-width line below the date-nav row instead of squeezing in beside it.
- **Clipped placeholder**: the Cardio form's `distanceMi` input read "Distance (mi, optional)," which got cut off mid-word ("Distance (mi, op") in its half-width `.row` slot next to Duration. Shortened to "Distance (mi)" — "optional" wasn't load-bearing information there (every field in that form except Duration is optional, and none of the others say so).
- **Two stale "Gym tab" strings**: the Calendar event form's Cardio-tagging hint and the "Scheduled — go log it" line (calendar day panel) still said "Gym tab" from before the 2h rename — found while reading through copy at mobile width, not strictly a layout bug, but the same kind of leftover-reference issue. Both now say "Fitness tab."
- Everything else held up at 375px without changes: the 2-column stat-card grid, onboarding, the coach-picker grid, Calendar's month grid, Settings' two-column info fields and equipment chips, and the Sleep/Weight tap-to-edit cards from 2h. The one remaining rough edge, left as-is: native `<select>` elements (Diet suggestions' meal picker, Cardio's Type picker) truncate long option text at this width — inherent to the native control, not something CSS can fix without replacing it with a custom dropdown, which felt like a bigger change than this pass called for.

### 2j. Pixel-art visual theme merged — a cozy reskin layered on top, not a rewrite (2026-11-16)

Adrian had ChatGPT build a full pixel-art redesign on its own branch
(`feature/pixel-art-responsive-redesign`) — a cozy bedroom-themed look
(warm parchment light mode, forest-green dark mode, "Pixelify Sans" font,
a pixel bedroom scene with the selected coach standing in it) applied to
the *existing* app rather than a rebuild. Asked to review it, decide
whether it was worth merging, fix what needed fixing, then merge — all
three happened in this session.

- **How it works, without touching `app.js`**: `pixel-theme.css` overrides
  the shared design-token CSS variables (`--bg`, `--panel`, `--accent`, the
  font, etc. — the same variables `style.css` already used everywhere), so
  every existing view picks up the new palette automatically, no per-view
  changes needed. `pixel-theme.js` (loaded `defer`, before the `app.js`
  module) runs once per Dashboard mount and *reparents* the real Dashboard
  DOM nodes — the actual Firestore-backed stat cards, Water/Sleep/Weight's
  tap-to-edit forms and all — into new pixel-framed sections, rather than
  rebuilding any of it. A `MutationObserver` on `#dashboard-stats` re-grabs
  the Water/Sleep/Weight card nodes by their `.stat-card-label` text every
  time `app.js` replaces that container's innerHTML (which it does on
  every date change, save, or data update), so the live cards stay correctly
  slotted into their new homes no matter how often the real app re-renders
  them. `pixel-assets/*.webp` are the room/sidebar artwork; `sw.js`'s cache
  list and version bumped to pick them up offline.
- **Verified this approach actually holds up**, not just assumed: created
  a throwaway account and exercised sign-up, onboarding, editing
  Steps/Sleep/Weight/Water (all four survive being physically moved
  elsewhere in the DOM — the edit forms, Save/Cancel, and Firestore writes
  all still work), date navigation, every other tab (Food, Fitness, Log,
  Calendar, Coach, Settings — the theme's CSS reaches these too, not just
  the Dashboard), light mode, dark mode, and mobile (bottom nav stays put,
  no horizontal overflow) — zero console errors anywhere across all of it.
- **Found and fixed before merging: digit legibility.** Pixelify Sans's
  numerals (5 especially) were genuinely hard to tell apart from 8/S — real
  enough that "5000 steps" got misread as "8000" four separate times across
  different screens during testing, confirmed each time that the actual
  data was correct and only the rendering was ambiguous. Not acceptable for
  a tracker whose entire job is showing you your own numbers back
  accurately. Fix: flipped which font is the default. The legible system
  font (`-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif`
  — the same stack Upkeep already used before this theme) is now `body`'s
  font, and Pixelify Sans is the explicit exception applied only to
  decorative chrome that never contains a live number: `h1`, sidebar/nav/
  topbar/bottom-nav labels, `.panel-title`, `.pixel-section-heading`, the
  Dashboard greeting. This means every stat value, every form input, and
  every button (including the water quick-add chips showing "+250ml") is
  legible by default, without having to enumerate and patch each one
  individually — safer than chasing down every place a number could appear.
- **Branch management**: the branch was already based on an older master
  commit when found, so it got rebased onto latest master first (clean,
  no conflicts — the branch never touches `app.js`, only adds new files
  plus a 2-line `index.html` diff) before the font fix and merge, so the
  Water quick-add card from 2h/3f wasn't lost.
- Merged via fast-forward (`git merge --ff-only`) straight onto `master`
  and pushed — no merge commit, no divergent history, since the rebase
  already put the branch directly on top of master's tip.

### 2k. Two mobile overflow bugs: the Dashboard Sleep edit card and the Food/Log date picker (2026-11-17)

Adrian reported on his phone (not reproducible pixel-for-pixel in the dev
browser pane, but confirmed by measuring actual element bounding boxes via
JS rather than trusting screenshots) that two boxes ran past their
background panel's right edge on mobile.

- **Food/Log "Logging for" date row** — the real bug, confirmed directly:
  `<input type="date" style="width:100%">` sits inside a plain `<label>`
  with no `display` override, so it's inline — and an inline element
  doesn't establish a containing block for its child's percentage width.
  The 100% resolved against the whole `.panel` instead of the label, so
  the date input tried to fill the panel while sitting next to the
  "Today" button, landing right at (and on narrower renders, past) the
  panel's edge. Fix: wrapped both instances (`index.html`, Food and Log
  tabs) in a new `.log-date-row` flex container; the label is now a flex
  column (same pattern `.stat-card-edit-form label.small` already used
  elsewhere) with `flex: 1 1 160px; min-width: 0`, so the 100% now
  resolves against the label's own box. Verified via `getBoundingClientRect`
  at 375px width: input and "Today" button both sit cleanly inside the
  panel with room to spare, on both tabs.
- **Dashboard Sleep edit card** — couldn't reproduce actual overflow in
  this Chromium test pane (the two `<input type="time">` fields measured
  as fitting their 140px-wide half-card exactly), but the underlying risk
  is real: Water/Sleep are squeezed into half the mobile grid width
  normally, and the edit form (two time inputs + Save/Cancel) has very
  little room there — native time-picker controls render wider on real
  phones (locale-dependent AM/PM formatting, Safari's own minimum width)
  than this pane's. Fix, in `pixel-theme.css`'s mobile breakpoint: added
  `.pixel-water:has(.stat-card-edit-form),.pixel-sleep:has(.stat-card-edit-form)
  {grid-column:span 2}` so either card expands to the full row the moment
  its edit form is open, rather than trying to fit two time pickers into
  half a phone screen. Verified live: clicking the Sleep card's edit
  button flips its grid column from `span 1` to `span 2` and the form
  measures well within the now-full-width frame.
- Both fixes checked at mobile (375px) and desktop (1024px) — no
  regressions, same console-error baseline (pre-existing, unrelated
  Firestore reconnection noise) before and after.

### 2l. 2k's fix wasn't enough — real iPhone Safari screenshots showed it was still broken, plus a third spot (2026-11-17)

Adrian sent screenshots from his actual iPhone (Safari) right after 2k
shipped: the Food date row still showed "Today" overlapping the date
box, and the Calendar event form's Starts/Ends row was broken too — a
spot 2k never touched. None of this reproduced in the dev browser pane
(same as 2k), confirmed by asking Adrian directly which device/browser.

- **Root cause, now actually identified**: iOS Safari's native
  `<input type="date">`/`<input type="time">` controls have their own
  minimum rendering width that doesn't shrink to fit a CSS box the way
  Chromium's does in this dev pane — `min-width: 0` (2k's fix) only
  changes the flex *layout math*, it can't make the native control's own
  paint stay inside a box smaller than its real minimum. Any row that
  asks a date/time input to share horizontal space with something else
  (a button, a second date input) is at risk on an actual iPhone,
  independent of how much room the numbers say it should have.
- **The actual fix: stop sharing rows, not resize them.** In `style.css`'s
  mobile breakpoint (`@media (max-width: 760px)`):
  - `.log-date-row { flex-direction: column; align-items: stretch; }` —
    the date input and "Today" button now stack, each full-width, instead
    of sitting side by side.
  - `.row:has(> label.grow input[type="date"]), .row:has(> label.grow
    input[type="time"]) { flex-direction: column; }` — catches the
    Calendar event form's Starts/Ends row and its Start time/End time row
    (both `app.js`'s `eventFormHtml()`, lines ~1547 and ~1556) without
    touching any other `.row` usage elsewhere (checked: no other `.row` in
    the codebase pairs a date/time input with another field).
  - Sleep's card from 2k wasn't touched again — its edit form is already
    full-card-width there, comfortably inside typical native-control
    widths, and Adrian's third screenshot didn't flag it as still broken.
- **Verified by direct measurement** (`getBoundingClientRect`, not
  screenshots — this pane's own narrow-crop rendering quirk makes
  screenshots unreliable for this kind of check) on both `localhost` and
  the live `aalemany00.github.io/upkeep` deploy at 375px: all three spots
  now stack into full-width rows with no shared horizontal space, and at
  1024px desktop they're confirmed still side-by-side (`flex-direction:
  row`) — no regression.
- Used two throwaway accounts this round — one local, one on the live
  site (to rule out a stale-cache explanation before concluding it was a
  real rendering gap) — both deleted via the in-app flow before finishing.

**2026-11-17 update — the Food tab's date row doesn't exist anymore.**
Despite the above, Adrian kept seeing the Food date box run off the right
edge on his actual phone. Rather than chase the native `<input
type="date">` control's iOS-Safari rendering quirk a fourth time, removed
it from the Food tab entirely: `#food-log-date`/`#food-log-date-today` are
gone from `index.html`, replaced by a Dashboard-style day-nav header
(`renderFoodDateHeader()` in `app.js` — day label, prev/next arrows,
"jump to today" link, date on the right) at the top of the Diet
suggestions panel, driven by the same `selectedDateKey` via
`gymJumpDay`/`gymJumpToDate`. No native date input left on that tab, so
there's nothing left for iOS Safari to size differently than the dev
pane. The **Log tab still has its own separate `#log-log-date` date-input
row** (untouched, same `.log-date-row` styling/mobile-stacking fix
described above still applies there).

---

### 2m. Onboarding coach-picker thumbnails were rendering as scrambled noise (2026-12-26)

Asked for a thorough site review (not a specific bug report). Found this
by actually clicking through signup as a fresh account — every one of the
7 coach portraits on the "Let's set you up" onboarding screen showed a
garbled vertical sliver instead of the character art, while the identical
picker in Settings rendered perfectly.

- **Root cause**: `#onboarding-screen` is a **sibling** of `#app` in the
  DOM (see `index.html`'s `<body>` layout), not a descendant. Every
  corrective rule for the cutout sprite-sheet renderer in
  `pixel-room-scenes.css` was scoped `#app .pixel-coach-art[data-coach-
  format="cutout"]` etc. — so on the onboarding screen none of them
  matched, and the picker fell back to the *old* 8-frame-strip
  `.pixel-coach-art` rule (`background-size:800% 100%`, pointed at the
  no-longer-used `atlas-poses.webp`), squeezing the whole 4×4 atlas
  mosaic into one tiny box instead of showing a single cropped frame.
  Settings' identical picker lives inside `#app`, which is why only
  onboarding was affected.
- **Fix**: added `#onboarding-screen` alongside `#app` on the three
  `[data-coach-format="cutout"]` rules that matter (the base sizing rule,
  the `.avatar-thumb .pixel-coach-full` sizing rule, and the reduced-
  motion override) in `pixel-room-scenes.css`. No JS changes — this was
  purely a CSS scoping gap.
- Verified locally (`node .claude/dev-server.js`) on a fresh throwaway
  account at both desktop and 375px mobile width, confirmed via
  screenshot that all 7 coaches now render correctly on the onboarding
  screen, and confirmed Settings' picker still renders correctly
  (no regression). Account deleted via the in-app flow after.
- Also fixed in passing: one exercise name had a leaked German
  preposition — "Military Press **mit** SZ-Bar" → "Military Press
  **with** SZ-Bar" (`exercises.json`, wger exercise id 418). Kept
  "SZ-Bar" itself as-is — it's used consistently as this equipment's
  English-facing name across 27 other exercises and the Goals equipment
  picker (`EQUIPMENT_OPTIONS` in `gym.js`), so renaming just that term
  would have been inconsistent, broader scope creep than what was asked.

---

### 2n. Light/dark theme now syncs across devices via the account (2026-12-26)

Adrian noticed the site "looked different" on PC vs. phone. Root cause
wasn't a bug in the pixel theme itself — `data-theme` (`light`/`dark`)
was stored **only in `localStorage`**, defaulting to each device's own
`prefers-color-scheme` the first time it loaded there. Two devices with
different OS/browser dark-mode settings would genuinely show different
palettes (`--bg:#f1d1ae` warm tan vs. `--bg:#1e322c` dark green — not a
subtle difference), and toggling "Dark mode" in Settings on one device
never touched the other.

- **Fix**: `theme` now also lives in `users/{uid}/meta/goals` (same doc
  and same `onSnapshot` live-sync already used for `coachAvatar`,
  `preferredDays`, etc.). `toggleTheme()` writes it on explicit toggle;
  onboarding seeds it from whatever's showing at signup
  (`theme: currentTheme()`); the `goalsRef` snapshot handler applies the
  account's value whenever it differs from what's **currently painted in
  this tab's DOM** — deliberately `document.documentElement.getAttribute
  ("data-theme")`, not `currentTheme()` (which reads `localStorage`).
- **Bug caught during verification, not before shipping**: the first
  version of this fix compared against `currentTheme()` instead of the
  DOM attribute. `localStorage` is shared across same-origin tabs, so a
  second tab could have `localStorage` already agreeing with the new
  Firestore value (written by a different tab) while its own `<html>`
  element still visibly showed the old theme — the guard then skipped
  calling `setTheme()` and that tab silently never repainted. Caught by
  testing with two real tabs signed into the same account (not just
  reasoning about the code), one tab's DOM forced to a value that
  disagreed with what `localStorage` said, confirming the live
  `onSnapshot` push alone (no reload) repaints the stale tab correctly
  after the fix.
- The pre-paint flash-prevention script in `index.html`'s `<head>` is
  unchanged and still reads only `localStorage` (Firestore isn't
  available synchronously before first paint) — a brand-new device still
  flashes the OS-preference theme briefly before the account's choice
  applies, same one-time cost as any client-only auth app without SSR.
  `setTheme()` always writes `localStorage` too, so that same device's
  *next* load is instant and correct with no flash.
- Verified with two tabs signed into one throwaway account (not two
  literal devices — same-origin localStorage is shared, which is exactly
  what exposed the bug above): toggling theme on one tab updated the
  Settings label and `data-theme` on the other, live, with no reload.
  Account deleted via the in-app flow after.

---

### 2o. Fitness, Food and coach overhaul (2026-12-26)

**This section replaces older descriptions of the same features** (the
per-device diet suggestions, "Add anything else", "Add any other exercise",
the session notes box, and the once-a-week-only coach).

**Files.** `gym-day.js` (Fitness day panel), `food.js` + `food-lookup.js`
(Food tab, lookups), `coach-desk.js` (Coach tab's live half), `insights.js`
(all computed figures, shared by the browser and the scripts), `ui.js`
(`esc`, `debounce`). The first three are factories that take a `ctx` from
`app.js`, which still owns Firestore and the selected date.

**Dashboard.** "+ Log water" clicks the live water card instead of switching
tabs. Order: overview, nutrition, water, sleep, weight, workout, habits,
week, meals, coach notes, vitamins.

**Fitness.** Unsaved sets are kept in localStorage and restored, unless that
day was saved from another device since (`stamp`). Left/right logging stores
`{w, r, left, right}` with `r` = the weaker side, so progression follows it.
"Use the same exercises as ..." copies the last workout of that type. On a
day that already has a log, changing the workout type no longer drops what
was logged.

**Progression.** Effort and owned dumbbells feed `targetFor`. A jump of more
than a third waits until every set is 5 reps past the usual top. Exercises
listed as bodyweight (`inc: 0`) now go up once they've been logged with
weight; before, weighted calf raises never progressed. RDL variants share
one rep range. `SPLIT_ALGO_VERSION` is 6, so default exercises were redone.

**Food.** Label photos are read in the browser. Meal photos are shrunk to
under 600 KB, stored on the request, and deleted once answered (there's no
Firebase Storage on the free plan).

My meals shows 8 (`MEALS_SHOWN`), then a "Show all" toggle and a search box.
Order is `sortedMeals()`: `pinned`, then the later of last logged and
`updatedAt`. Pinning doesn't touch `updatedAt`. "Last logged" only sees the
newest 400 entries, so older use falls back to when the meal was saved.

**Coach.** See `CLAUDE.md` for the split between model and code.
`coach-ask.yml` runs twice an hour and checks the queue before installing
Claude. GitHub often starts scheduled jobs late, so expect hours, not
minutes. The weekly review uses the user's local day (`COACH_TIMEZONE`,
Pacific by default), covers 7 full days, and skips a week already reviewed.

**Bugs fixed on the way.**
- Only the newest 200 entries were loaded, so older days looked empty. The
  selected day now has its own listener.
- Accounts that never saved Settings had no equipment stored; moving a
  training day then rebuilt the split as bodyweight-only.
- Deleting an account left calendar events, feeds and categories behind.
- The weekly script used UTC days and missed back-dated entries.
- Leaving the app open overnight kept logging to the previous day.
- Selected chips were dark text on dark green in light mode.

**Data added.** `foods/{id}`, `dayNotes/{dateKey}`, `coachRequests/{id}`
(`kind` question or meal, `status` pending, answered or failed),
`meta/diet`, `meta/exercisePrefs` (`byId`, `pins`, `custom`), and top-level
`coachUsage/{dateKey}` (scripts only). None need a rules deploy.

### 2p. Calendar import moved to a scheduled job (2026-12-26)

**Replaces the CORS relays and the browser ICS parser** described in the
calendar section above. All four relays had stopped working for the live
origin, and they saw every private calendar link.

- The app only saves a `calendarFeeds` doc (link, name, color, `timeZone`).
  "Sync" sets `syncRequestedAt`.
- `scripts/sync-calendars.js` (`sync-calendars.yml`, twice an hour) syncs a
  calendar when it's new, asked for, or last tried over 3 hours ago. It
  writes `lastTriedAt`, `lastSyncedAt`, `lastSyncError`, `eventCount` and
  `contentHash`, which skips the writes when nothing changed.
- `scripts/lib/ics.js` parses with `ical.js`: repeats, changed and cancelled
  dates, time zones. Window is 31 days back to 365 ahead, 400 events per
  calendar. Repeats have `externalUid` = `uid_date`.
- Events edited in the app keep `userEdited`. Deleting an imported event sets
  `hidden` as well, so a sync can't bring it back. The app filters those out.
- Links come from any user and the job holds the admin key, so only public
  https addresses are allowed, checked again on every redirect. Logs are
  public, so links, names and events are never printed.
- Test one account with `ONLY_USER=<uid> node sync-calendars.js`.

### 2q. The real cause of the iPhone date/time box overflow (2026-12-26)

**Corrects 2k and 2l**, which blamed a minimum width. iOS Safari's native look
for `input[type=date|time]` ignores `box-sizing: border-box`, so `width: 100%`
came out a full padding + border too wide (26 to 28px in Adrian's
screenshots). Fixed once in `style.css`: `appearance: none`, and the input
stretches to a flex-column label instead of asking for 100%.

**To reproduce it without an iPhone**, inject
`input[type=date],input[type=time]{box-sizing:content-box!important}` and
compare each input's right edge with its label's. Any new date or time input
needs to be a direct child of its `<label>` to get the fix.

### 2r. New versions load right away (2026-12-26)

GitHub Pages lets browsers reuse files for 10 minutes, and `sw.js` fetched
through that cache, so an update could show old styling with new code.

- `sw.js` asks for our own code with `cache: "no-cache"` and precaches with
  `"reload"`. Images are left to the normal cache.
- `app.js` calls `registration.update()` whenever the app comes to the front.
  When a new worker takes over, it reloads if nothing has been tapped or typed,
  otherwise it shows `#update-bar`. It always reloads after a takeover, even
  just after opening: Edge can still use an old stylesheet from memory there.
- **Every release must bump `CACHE_NAME`**, or open apps won't notice it.
- The in-app browser pane blocks service workers. Test updates in real
  Chrome or Edge, with a server that sends `Cache-Control: max-age=600`.

### 2s. Garmin import (2026-12-26)

`scripts/sync-garmin.js` (network, database) and `scripts/lib/garmin.js`
(pure mapping and planning), run by `sync-garmin.yml` twice an hour. Plain
code, no AI. Running against the real service since 2026-12-26.

- Uses the Personal API: read-only, one person's own data. The account is
  fixed by the `GARMIN_ACCOUNT_EMAIL` secret, not by anything in the app, so
  nobody else can point it at themselves. Setup is in `scripts/README.md`.
- Entries have ids like `garmin-sleep-2026-12-26` and `source: "garmin"`, in
  the normal `entries` collection, so totals and the coach see them already.
  `createdAt` is when it happened, so a first import doesn't push recent
  entries out of the newest-400 list.
- The person's own entry wins for that day. A deleted Garmin entry goes in
  `meta/garmin.skip`. Replacing one from the Dashboard does not
  (`removeEntry(id, { replacing: true })`).
- Multisport recordings are wrappers. Their parts are read instead
  (`excludeChildren=false`), so a gym visit gives its treadmill run and not
  95 minutes of "Other". Raise `VERSION` in `sync-garmin.js` after changing
  `readGarmin`, or older days keep the old result.
- `meta/garmin.found` (how much Garmin returned) and `.latest` (its newest
  values) are there for debugging without printing health data in public logs.
- Steps are not imported: a watch only counts them while it's worn. On 13 of
  26 days Garmin had under 1,000 or none. See 2t.
- `meta/garmin` also holds the status shown in Settings.
- Don't put anything inside `.stat-card-label`: `pixel-theme.js` finds each
  Dashboard card by that exact text.

- **Timing (2026-12-30):** GitHub ran the half-hourly schedule about every 7
  hours (longest 10.8). `sync-garmin.yml` now also runs when the calendar or
  coach-question job finishes; over the same days all three together started
  about every 2 hours (longest 5.8). Don't make those two follow Garmin back,
  or they'd set each other off in a loop.

### 2t. Apple Health steps and sleep (2026-12-26)

An iPhone shortcut PATCHes plain text to two `healthInbox/{token}` documents,
one for steps and one for sleep, over Firestore's REST API. The app watches
both while it's open, empties each once it's filed, and saves
entries with ids like `health-steps-2026-12-26` and `source: "apple"`.
Reading and deciding are pure functions in `health.js`.

- The `healthInbox` rules were deployed 2026-12-26 and match `firestore.rules`.
  Published twice that day; don't go back to the first one, which leaked (below).
- Adrian's real shortcut works for steps (2026-12-26). Its sleep text was
  still empty then, so `readSleep` hasn't seen real iPhone data. The addresses
  changed later that day, so the shortcut needs the new ones.
- The 48-character token is the only key a shortcut has. It allows replacing
  that one text. Turning it off or deleting the account deletes both
  documents, which kills the addresses.
- **Firestore's REST API answers every write with the whole document**, so
  "can write but not read" isn't enough. The first version kept both texts in
  one document, and its address could show them. Now a write must put in
  different text (or empty it), so a reply only shows what was just sent. Keep
  it to one text per document, and never allow a write that changes nothing.
- `meta/health` is `{ boxes: { steps, sleep }, last, skip }`. An old `token`
  field is retired when the app opens. The boxes must exist before
  `meta/health` is saved, or the watch is refused and doesn't restart.
- Order for a day: typed by the person, then Apple Health, then Garmin.
  Deleted entries go in `meta/health.skip`.
- The shortcut sends seven days each time, so missed runs fill themselves in.
  The oldest day is dropped because "last 7 days" starts part-way through it.
- Filter steps to the iPhone source: Shortcuts can add phone and watch
  together. iPhones block Health data while locked, so it runs on opening an
  app, not at a set time.
- **To test rules or this flow locally:** `firebase emulators:start --only
  auth,firestore` in the Terminal panel (Java can't start inside Claude's own
  shell), then point a copy of the site at it.

### 2u. Sync now button (2026-12-30)

On the Dashboard (`#sync-row`), for accounts with a GitHub key saved or, on an
iPhone, with Apple Health set up. `sync-now.js` starts `sync-garmin.yml` and
`sync-calendars.yml` through GitHub's API.

- Garmin's API refuses browser calls (403 to the CORS check, 2026-12-30), so the
  page can't read it directly. GitHub's API allows them.
- The key is a fine-grained GitHub token the person makes: the upkeep
  repository only, Actions read and write. It lives in `users/{uid}/meta/sync`,
  which only they can read, and goes when the account is deleted. Never print
  it, and don't accept classic `ghp_` tokens, which can open a whole account.
- Done is judged by `meta/garmin.lastTriedAt` and each feed's
  `lastSyncedAt` changing, not by asking GitHub. It gives up waiting after 3
  minutes. The message names Garmin's newest sleep and weight days, which tells
  "Garmin doesn't have it" from "Upkeep missed it".
- The iPhone part opens `shortcuts://run-shortcut?name=Upkeep`, so the
  shortcut must have that name. Not yet tried on a real iPhone.
- It sets `syncRequestedAt` on every feed first, because `sync-calendars.js`
  skips any it read in the last 3 hours without it.
- Adrian's real key works (2026-12-30).

## 2b. Animated Dashboard coach (merged 2026-11-19, built by ChatGPT/Codex)

A second AI tool opened its own PR against this repo (not Claude Code) —
reviewed over several rounds and fixed before merging, see `LOG.md`'s
2026-11-17→19 entry for the full blow-by-blow. Current state on `master`:

- **What it is**: in the Dashboard room scene, the selected coach (one of
  7: Atlas, Pixel, Mira, Rex, Luna, Scout `outdoor-coach`, Blaze
  `red-hoodie-coach` — display names Scout/Blaze, stable ids kept for
  saved selections) wanders the room, exercises/stretches at the gym
  corner, and talks (one speech bubble, click to trigger) — all from real
  uploaded 4x4 cutout sprite sheets (`pixel-assets/cutouts/*-atlas.png`,
  16 frames each), not synthetic CSS deformation of a single image.
  `pixel-coach-sprites.js` owns the roster/frame data; `pixel-room-scenes.js`
  owns the autonomous behavior (walk/exercise/stretch/talk/idle, picked
  randomly, restarted only when the Dashboard is actually visible via an
  `IntersectionObserver` — no background polling on other tabs).
- **Every coach's `ANIMATIONS` map only plays one real motion per
  action** — this took a full frame-by-frame content review to get right;
  most coaches' sheets have no literal workout-rep frame, so "exercise"
  is each coach's own persona-appropriate substitute (Pixel checks a
  stats readout, Mira journals, Scout reads a map, Blaze checks a
  tablet, Luna does a guided breath — a real fit for "The Recovery
  Coach"). Those four device-checking coaches pause on the "look at it"
  frame for a random 800-2200ms (`DEVICE_HOLDS`) before continuing.
  Per-action pacing lives in `FRAME_SPEEDS`/`SPEED_OVERRIDES`, not one
  flat speed for everything.
- **Animations on/off toggle** (top-left of the room, added 2026-11-19):
  flips `paused` in `pixel-room-scenes.js`. Off walks the coach smoothly
  to a fixed `CENTER_SPOT` (50%) and parks them facing right via
  `parkAtCenter()` — same CSS-transition walk mechanic as the normal
  wander, never a jump, even mid-walk or mid-talk. On resumes
  `startAutonomous()` from wherever they currently are. Per-device only
  (`localStorage` key `upkeepRoomAnimationsEnabled`), not synced.
- **Known-good, checked against the source art**: don't re-add a frame
  to a sequence without opening the actual atlas PNG and checking what
  it depicts first — this is exactly how the original mismatches (and
  Mira's one badly-cropped walk frame) got in. A bbox/centroid heuristic
  is NOT reliable for this (tried it, too much false-positive noise from
  held props/hair/tails) — render a side-by-side comparison strip and
  look at it.
- **Known trap**: `doActivity`'s frame stepper is a self-rescheduling
  `schedule()` loop (needed so `DEVICE_HOLDS` can vary one step's
  delay), not a plain `setInterval`. If you touch it again, it MUST
  check a local `active` flag before recursing, flipped false by the
  same callback that ends the activity — `schedule()`'s epoch guard only
  catches an external interrupt, not the activity simply running out its
  own clock. Forgetting this leaves an orphaned loop running forever
  under whatever comes next (this exact regression shipped and got
  caught the same day — see LOG.md).
- **Testing note**: this project's dev-pane browser screenshots are
  unreliable at narrow mobile emulation widths specifically — confirm
  layout with `getBoundingClientRect()` on the live page, not by eyeballing
  a screenshot, same lesson as the mobile date/time-input saga below.

---

## 3. The gym system (the most complex part)

- **Exercise catalog** (`exercises.json`, 932 exercises): seeded once from
  wger.de's open database (free, no key, CC-BY-SA 4.0) via
  `scripts/seed-exercises.js`. Each entry: name, category, target muscles
  (wger's Latin muscle names), equipment, image (only ~30% have one — real
  gap, not "every exercise has a photo"), a text cue, and a classified
  rep-range/sets/weight-increment (`lo`/`hi`/`sets`/`inc`) based on a
  bodyweight-vs-compound-vs-isolation heuristic.
- **Split assignment** (`gym.js`, `assignSplit`): plain code, not AI.
  Days/week → a named template (1=Full Body, 2=Full Body×2, 3=Full Body×3,
  4=Upper/Lower×2, 5=PPL+Upper/Lower, 6=PPL×2 — see 3b below for why 2/3
  days use Full Body rather than Upper/Lower or PPL). Each day's slots are
  filled from the catalog by target muscle group, excluding exercises
  already used earlier that same day. Recomputes instantly whenever
  availability changes in Goals — never touches logged history.
  - Each slot also has a movement-pattern keyword regex (`PATTERNS` in
    `gym.js`), matched against exercise names, tried before the plain muscle
    filter. Without it, muscle-only filtering let the same catalog item
    satisfy two different slots on the same day — e.g. "Barbell Full Squat"
    is tagged with quads *and* hamstrings *and* glutes, so it qualified for
    both "Squat pattern" (quads) and "Hip hinge" (hamstrings/glutes), and
    with `usedToday` eliminating only the exact id already picked, a near-
    duplicate squat variant could still end up as the "hinge" for the day.
    Now "Hip hinge" only prefers real hinge movements (deadlift/RDL/hip
    thrust/swing/etc.); it falls back to the old muscle-only match if the
    pattern ever matches nothing, so a pattern can narrow the pool but never
    empty it.
  - Every slot has a human-readable `muscleLabel` (`MUSCLE_LABEL_BY_SLOT`,
    e.g. "Squat pattern" → "Quads", "Hip hinge" → "Hamstrings & Glutes"),
    shown in the UI as the slot's headline with the movement-pattern label
    underneath — previously only the pattern label ("Squat pattern") showed,
    not the muscle actually being trained. Keyed by label text since the
    same label always targets the same muscle(s) everywhere it's used, so
    old stored splits (written before this field existed) still resolve a
    muscle label via that lookup instead of needing a data migration.
  - `usedToday` now accumulates every option shown for a slot (all 6), not
    just the chosen default, before moving to the next slot. The pattern fix
    above stops the *same* exercise from being suggested for two slots; this
    separately stops two slots' entire dropdown pools from overlapping — e.g.
    "Squat pattern" and "Leg press / lunge" both match quads+glutes, and a
    lunge/split-squat variant's name matches both the squat and the
    leg-press/lunge pattern regex, so without this it could appear as an
    *option* (not just a default) in both slots' dropdowns at once. The squat
    pattern regex also now explicitly excludes split/bulgarian/lunge/step-up
    names so it doesn't compete with "Leg press / lunge" for the same pool.
    Verified: for every day count 1–6, no exercise id appears in more than
    one slot's `options` array on the same day, and every slot still gets a
    full 6 options.
  - Slot templates/patterns are versioned (`SPLIT_ALGO_VERSION` in `gym.js`,
    stored on the split doc as `algoVersion`). On load, `app.js` compares a
    user's stored split against the current version and silently rebuilds it
    (same `daysPerWeek`, no AI call, logged history untouched) if it's stale
    — otherwise a fix to the slot-assignment logic would only reach new
    signups or someone who happens to re-save availability, not anyone with
    an existing split already in Firestore. Bump `SPLIT_ALGO_VERSION`
    whenever `SLOT_TEMPLATES`/`candidatesForSlot`/`PATTERNS` changes in a way
    that should reach existing users.
  - Full Body (the 1-day/week template) used to stop at 6 slots and never
    include biceps, triceps, or calves — a 1-day/week user's split skipped
    those muscle groups entirely, regardless of goal type (goal doesn't
    affect `assignSplit` at all, so this applied to every goal, not just
    recomposition). It now has 9 slots and covers every `MUSCLE_GROUPS`
    entry. Verified by generating a split for every day count (1–6) and
    checking the full week's slot muscle labels cover all 11 groups.
- **Equipment** (`gym.js`'s `EQUIPMENT_OPTIONS`, Goals tab): a multi-select
  (Barbell, Dumbbell, Cable machine, Kettlebell, Pull-up bar, etc. — see the
  constant for the full list) that restricts `candidatesForSlot`'s pool to
  exercises the user can actually do. Bodyweight-only exercises (wger's
  "Bodyweight" / "none (bodyweight exercise)" equipment tags) are always
  available regardless of selection — nobody opts into bodyweight work.
  `undefined`/empty selection means no restriction (the default for every
  existing user and for new signups, since onboarding doesn't ask about
  equipment — it's Goals-only, same pattern as target weight/vitamins).
  Falls back to the unfiltered muscle pool if equipment filtering would
  leave a slot with zero options, so a very short equipment list narrows
  suggestions rather than breaking them. Changing equipment in Goals
  rebuilds the split immediately, same as changing availability.
  - **Per-weekday overrides**: the single equipment list above is the
    "every day" default; Goals' "Editing equipment for" selector lets you
    customize specific weekdays instead (home dumbbells Monday, full gym
    Wednesday/Friday, say), stored sparsely as `goals.equipmentByDay`
    (`{"1": [...]}, only customized days present). `assignSplit` now accepts
    either a flat equipment list (legacy/simple — broadcast to every day) or
    an array of lists, one per split day in the same order as
    `preferredDays`; `equipmentForScheduledDays()` builds that per-day array
    by mapping each scheduled weekday to its override or the default. Since
    this all lives in Goals (not tied to a specific calendar date) it's
    editable any time and takes effect on the next save's rebuild, same as
    everything else equipment-related — "life happens, you can go to the
    gym after all" just means re-saving that day's override.
  - **Known data-quality gap found while testing this**: several wger
    catalog entries are named like a machine ("Smith Machine Slight Incline
    Press", "Machine chest fly", "Shoulder Press, on Machine") but are
    tagged `equipment: ["Bodyweight"]` in the source data itself — not a bug
    in the equipment filter, which correctly treats "Bodyweight" as always
    available; the underlying wger data is just wrong for these entries. Not
    fixed (would mean manually correcting tags across the 932-exercise
    catalog) — same "good enough, not perfect" bucket as the ~30% image
    coverage.
- **Progression engine** (`gym.js`, `targetFor`): double progression, same
  shape as a standard lifting program — hit the top of the rep range on
  every set → add weight next time; flat for 3 sessions → suggests a swap;
  reps fall below range → drop weight. Pure function: history in, target
  out.
  - Takes an optional `minIncrementLb` (Goals: "smallest weight jump your
    gym actually has") — when an exercise is loadable at all (`inc > 0`),
    the engine uses `max(exercise's own inc, minIncrementLb)` instead of the
    exercise's built-in increment, so it never suggests a weight jump the
    user's gym can't physically do (e.g. dumbbells that only go up by 5lb
    while an exercise's own heuristic increment is 2.5lb). Never applied to
    bodyweight-classified exercises (`inc === 0`) — those progress by
    reps/tempo, not plates. 0/unset preserves the exact prior behavior.
    `app.js` routes every `targetFor` call through a `targetForUser` wrapper
    so this applies everywhere a progression target is computed, not just
    one call site.
- **Calendar** (Gym tab, logging-focused): a month grid showing which
  weekdays are scheduled (from availability + split) and which are logged.
  Click a day to open its panel. Separate from, and unchanged by, the
  general-purpose everything-calendar on the Dashboard (section 2) — that
  one overlays these same scheduled/logged days read-only alongside real
  events and imported feeds; this one is still where you actually log sets.
- **Day panel, two logging layers**:
  1. **Suggested slots** — the day's assigned exercises, each with a
     dropdown (swap within the same muscle-group options), form image/cue,
     progression target, and set grid.
  2. **Free-form search** — a live search box over the full 932-exercise
     catalog to log *anything*, not just suggested slots. Same progression
     engine, same set grid. This was a specific, explicit ask ("act like
     Overload") — don't quietly remove it in favor of "just use the
     suggestions."
     - `gym.js`'s `searchExercises` scores every exercise by how many typed
       words it contains, rather than requiring the whole typed phrase as an
       exact substring (the original implementation) — "seated DB shoulder
       press" now correctly surfaces "Shoulder Press, Dumbbells" even though
       the catalog entry has neither "seated" nor the literal word "DB" in
       it. Also expands common logging shorthand first (DB→dumbbell,
       BB→barbell, KB→kettlebell, OH→overhead, RDL→romanian deadlift,
       OHP→overhead press) since that's how people actually write workouts
       down. Verified against Adrian's own real handwritten log (DB bench
       press, goblet squat, one-arm row, assisted pull-up, etc.) — every
       query's correct exercise now ranks first or near it.
  - Firestore shape: one doc per date (`workoutLogs/{dateKey}`), `entries[]`
    array. Slot-based entries carry `slotLabel` (matched back to the UI by
    label, not array position — position breaks once entries can be skipped
    or mixed with extras). Free-form entries carry `extra: true` instead.
  - **Session notes**: one free-text `notes` field per `workoutLogs` day
    (not per exercise — kept simple, one box for "how it felt / anything
    off"), shown in the Gym day panel and surfaced in the Dashboard
    calendar's "View details" disclosure for that day. Meant as context the
    weekly coach note can read (`coach-note.js` already pulls the whole
    `workoutLogs` doc; it just wasn't using `notes` before this existed).
  - **Warm-up / cool-down** (`warmups.js`): a static, hand-written routine
    per gym day type (Push/Pull/Legs/Upper/Lower/Full Body) shown as a
    collapsible `<details>` above the slots / below them, plus one shared
    cardio warm-up/cool-down shown in the Cardio section. Same "bundled, no
    AI call" pattern as `exercises.json`/`foods.json` — not personalized,
    not tied to a logged run-frequency goal, just a reasonable default per
    day type.
  - **Form video links**: no licensed exercise-video source exists in the
    catalog (wger has stills for ~30% of exercises, no video at all, and
    scraping a commercial app's videos was declined as copyright
    infringement, not something to build around). Every exercise instead
    gets a "Watch form video ↗" link that opens a YouTube search for that
    exercise's name — zero licensing risk, works for all 932 exercises
    immediately, not a curated/embedded video.

### 3a. Real-use fixes from a week of actually logging (2026-10-26)

Five issues Adrian hit using the app for a real week of training, not caught
by earlier testing because they only show up over multiple sessions/days:

- **Moving a training day to a different weekday** (`swapScheduledDayByType()`
  in `app.js`): doing Legs today used to only add a one-off logged day —
  Friday was still scheduled as Legs too, since `goals.preferredDays`
  (which weekday hosts which split-day index) never changed, only what the
  Gym day panel displayed. First fix added a second "swap with" dropdown
  next to the existing day-type select, which Adrian correctly called
  overcomplicated — picking a type from the *one* dropdown that was already
  there should just do it. `swapScheduledDayByType(dayType)` now finds
  whichever other weekday currently runs the chosen type and swaps weekday
  *assignments* in `preferredDays`: if today's already a training day, it
  exchanges which weekday hosts which type; if today was a rest day, the
  other day's slot moves here and that weekday becomes the new rest day. A
  no-op if the chosen type is already today's. Rebuilds the split afterward
  (equipment can differ by weekday) but never touches logged history, same
  as any other availability change. The rest-day panel's "pick a workout
  type" dropdown and the scheduled-day panel's day-type dropdown both call
  this directly now — no separate override state, no second control.
- **Isometric holds (planks, wall sits, dead hangs, L-sits, ...) tracked by
  time, not reps**: `exercises.json` entries now carry a `unit` field
  (`"reps"` or `"sec"`), detected by name (`ISOMETRIC_RE` in
  `scripts/seed-exercises.js`'s `classify()`). `targetFor()` (`gym.js`)
  phrases every note in the right unit ("Hit 60 sec on every set" instead of
  "60 reps"), and the Gym day panel's sets-grid header switches to
  "Hold (sec)" for these. 33 of 932 exercises reclassified as holds.
- **Progression now reaches a weight increase sooner for lifts with coarse
  plate jumps**: `classify()` went from 3 generic buckets (bodyweight /
  "compound" / everything else — every barbell AND dumbbell AND machine
  compound lift shared one 6-10 rep range) to 6, assigned by actual loading
  role: barbell compound lifts get a strength-leaning 5-8 rep range (so the
  app's coarsest increment — a full plate per side — actually gets
  recommended regularly, instead of grinding reps up through a wide
  hypertrophy range first); dumbbell/kettlebell/machine compound work keeps
  a classic 8-12 hypertrophy range; isolation/accessory work keeps 10-15.
  This was never `minIncrementLb` biasing toward reps (it only scales the
  size of a weight jump once one's already due) — the real cause was one
  rep range doing duty for every compound lift regardless of how it's
  loaded. 817 of 932 exercises got a different sets/rep-range/increment
  under the new heuristic — not arbitrary variety, each bucket has a
  one-line rationale in `classify()`'s comments (NSCA-style: lower reps for
  primary heavy lifts, higher reps for accessory/isolation work).
  `scripts/reclassify-exercises.js` (new) re-applies `classify()` to the
  *existing* catalog in place (same ids/names/images) whenever the
  heuristic changes, instead of a full live re-seed from wger.de.
  `seed-exercises.js`'s `main()` is now guarded to only run on direct
  execution, so importing `classify()` from it (as the migration script
  does) can't accidentally trigger a live fetch.
  - A side effect of the more granular loading check: bodyweight movements
    that use a prop with no actual load (pull-ups on a pull-up bar, dips,
    bench-assisted work) are now correctly classified as bodyweight
    (`inc: 0`) — previously only *exactly* no-equipment/"none (bodyweight
    exercise)" counted, so pull-ups fell through to the generic bucket and
    got a 2.5lb plate increment they can't actually use.
- **Exercise search finds things by what they target, not just their
  name** (`searchExercises()` in `gym.js`): searching "ab workout" (a real
  example — Adrian had logged ab exercises without knowing their catalog
  names) previously matched nothing, since the catalog name often doesn't
  contain the muscle word at all. Each exercise is now also matched against
  its category/equipment and a plain-English synonym for its wger muscle
  tags (`MUSCLE_SEARCH_SYNONYMS`: "Rectus abdominis" → "abs core
  abdominals stomach", etc.), plus a small word-alternates table
  (`SEARCH_WORD_ALTERNATES`) so a body-part word that doesn't share a text
  stem with the exercise name ("abs" vs. "Abdominal Crunch") still counts
  as a name-level match, not just a weaker category-level one. A direct
  name/alternate match always outranks a synonym-only match, so real ab
  exercises surface before an unrelated exercise wger merely filed under
  the "Abs" category.

### 3b. Gym day panel: collapsible slots + full-length cues (2026-10-26)

Follow-up feedback on the Gym day panel from more real-world use:

- **Exercise cues no longer cut off mid-sentence**: `toEntry()` in
  `scripts/seed-exercises.js` used to cap the wger description at 300
  characters (`.slice(0, 300)`), which cut 353 of 932 entries off mid-word
  (e.g. Bench Press ending at "Push the ba"). `scripts/refresh-cues.js`
  (new, one-off migration) re-fetches the full, untruncated description
  text from wger.de for every exercise and updates just the `cue` field in
  place — 382 of 932 cues changed; the longest is now 1751 characters. The
  data layer no longer imposes any length cap at all; truncation moved
  entirely to the UI (below), as a collapse, not a cut.
- **Long cues collapse behind "Show more"** (`gymCueHtml()`/
  `wireCueToggles()` in `app.js`): any cue over ~220 characters renders
  CSS-line-clamped to 3 lines with a toggle button; short cues render
  plain. Pure DOM class toggle, no re-render, so it can't be disturbed by
  (or disturb) the slot-level expand/collapse state below.
- **Each exercise slot is its own collapsible `<details>` card**, collapsed
  by default, so the whole day's plan is scannable at a glance before
  committing to filling in any one exercise (Adrian's framing: "look at
  everything you'll have to do for the day, then expand the ones you're
  on"). The `<summary>` shows the muscle group, exercise name, and a
  one-line set/rep (or set/hold) summary; expanding reveals the exercise
  picker, image, video link, cue, progression note, and the sets grid.
  Applies identically to the day's suggested slots and to free-form "extra"
  exercises added via search — both now share one inner-markup builder
  (`exerciseSlotCardHtml()`), which previously only served extras while the
  main slots duplicated the same markup inline. Since neither this nor the
  cue-collapse logic is split-specific, it's automatically identical across
  every split size (tested Push/Pull/Legs and Full Body).
- **Expand/collapse state survives re-renders**: `renderGymDayPanel()`
  replaces the whole panel's `innerHTML` on almost every interaction
  (changing an exercise, adding a set, adding/removing an extra, swapping a
  day), which would otherwise silently re-collapse anything the user had
  opened. `expandedGymSlots`/`expandedGymExtras` (two module-level `Set`s
  in `app.js`) track which cards are open outside the draft itself, restored
  via the `open` attribute on each render and kept in sync by a `toggle`
  listener on each `<details>`; both reset whenever the draft itself is
  rebuilt for a new date or day type.
- Spacing cleanup: `.gym-slot`/`.gym-slot-body`/`.sets-grid`/`.target-line`
  in `style.css` got consistent gaps (flex `gap` instead of ad hoc margins)
  so the card doesn't read as cramped once it's expanded.

### 3b. Low-day-count splits switched from body-part to Full Body (2026-11-02)

Adrian found (via his own research, matching standard exercise-science
guidance — 2-3x/week per muscle for hypertrophy) that his 3-day/week split
was Push/Pull/Legs, which only completes one cycle in 3 sessions — every
muscle trained exactly once/week, not the 2-3x generally recommended. PPL
is designed for schedules with enough sessions to repeat the cycle within
the week (6 days, or paired with Upper/Lower at 5); running it on exactly
3 days is a common real-world mismatch, and the app's own default was
handing it out unconditionally for anyone with 3 days/week availability.

- `SPLIT_TEMPLATES` in `gym.js`: 2 days/week changed from Upper/Lower to
  Full Body×2, and 3 days/week from Push/Pull/Legs to Full Body×3 — both
  previously delivered 1x/week per muscle; both now deliver true 2x or 3x.
  4/5/6-day templates were already correct (each already hits every muscle
  at least twice via Upper/Lower×2, PPL+Upper/Lower, or PPL×2) and are
  unchanged.
- Repeated Full Body days in the same week default to identical exercises
  for every slot (`assignSplit`'s `usedToday` dedup only tracks *within*
  one day, not across the week) — this isn't a bug to fix, it matches how
  real full-body programs (StrongLifts 5x5, Starting Strength) are
  actually written: same lifts every session, progression via
  weight/reps, not exercise variety. Still swappable per day via the
  existing exercise picker if someone wants variety anyway.
- `SPLIT_ALGO_VERSION` bumped 3→4 so this reaches everyone with an
  existing split already in Firestore (including Adrian's own account),
  not just new signups — `maybeRebuildStaleSplit()` in `app.js` picks up
  the version mismatch on next load and silently rebuilds (same
  `daysPerWeek`, no AI call, logged history untouched), exactly the
  mechanism this versioning exists for.
- Verified live: a fresh 3-day account now gets "Full Body x3" covering
  all 11 muscle groups each day; dropping to 2 days correctly switches to
  "Full Body x2".

### 3c. Exercise variety across repeated same-type days — Full Body x3 no longer picks the identical workout three times a week (2026-11-16)

Came out of a conversation with Adrian about general fitness advice (not a
bug report) — he asked why a split would suggest the same exercise every
single session instead of varying the angle/pattern across the week like a
real A/B/C program, and separately worried that rotating exercises would
make progressive overload impossible to track. Both turned out to be real
gaps/questions worth answering in the app itself, not just in chat.

- **Root cause**: `assignSplit()` (`gym.js`) builds `template.dayTypes.map(...)`
  once per day-template entry, and `candidatesForSlot()` is a pure function
  of (catalog, muscles, equipment, pattern) — given the same inputs, it
  returns the same sorted candidate list every time, and `defaultId` was
  always `options[0]`. So for "Full Body x3" (`SPLIT_TEMPLATES[3]`, three
  "Full Body" entries), every slot's default exercise came out byte-for-byte
  identical across all three days — Monday/Wednesday/Friday weren't
  thematically similar, they were the exact same workout, forever, until
  manually swapped.
  `slotsForDayType(dayType)` in `app.js` made this worse independently:
  looked up by day-type *string*, it always returned `split.days.find(d =>
  d.dayType === dayType)` — the *first* matching entry — so even if the
  three "Full Body" entries in `split.days` had ended up with different
  data by some other means, every caller (`buildGymDraft`,
  `renderGymDayPanel`, `saveGymDay`) would've collapsed back onto the first
  one regardless of which weekday was actually being viewed.
- **Fix**: `assignSplit()` now tracks how many times each dayType has
  already appeared earlier in the template (`occurrenceSoFar`) and defaults
  each slot to `options[occurrence % options.length]` instead of always
  `options[0]` — so repeat #2 of "Full Body" defaults to a different
  exercise per slot than repeat #1, wrapping around if a slot has fewer
  real candidates than weekly occurrences (graceful degrade, not a 3rd
  worse-fitting option forced in). `slotsForDayType()` gained an optional
  `dateKey` param: when given, it resolves through `scheduledDayTypeFor(dateKey)`
  to that *specific* day's own slots first, falling back to the old
  first-match behavior only when the date's scheduled type doesn't match
  `dayType` (e.g. a rest day manually swapped to a different type). All
  three call sites (`buildGymDraft`, `renderGymDayPanel`, `saveGymDay`) now
  pass the relevant dateKey through. `SPLIT_ALGO_VERSION` bumped 4→5 so
  existing accounts (including Adrian's real one) get this silently
  rebuilt via `maybeRebuildStaleSplit()`, same as any other algo change —
  no AI call, logged history untouched.
- **Progression isn't broken by this** — this was Adrian's other question,
  and the answer is structural, not a new mechanism: `targetFor()` has
  always computed its target from `historyForExercise(exerciseId, ...)`,
  keyed by the *specific* exercise id, not by slot or day type. Rotating
  which exercise defaults into a slot doesn't erase or reset anything —
  Monday's "Barbell Full Squat" and Wednesday's "Box Squat" each keep
  their own independent history and their own progression curve in
  parallel; coming back to either one after a week away still picks up
  exactly where that specific exercise's log left off. Confirmed by
  design, not just assumption: `historyForExercise` already excludes
  nothing based on which slot/day logged it, only exercise id.
- **Fixed in passing**: found while testing this feature, not caused by
  it — `gymDraft` is cached per `(dateKey, dayType)` and only ever rebuilt
  in `renderGymDayPanel()` when one of those two changes; if the
  *underlying* split data changes instead (equipment or availability
  edited in Goals while the Fitness tab is already open on today), neither
  guard fires, so stale picks kept showing until a reload. The `split`
  collection's `onSnapshot` handler now resets `gymDraft = null` on every
  update, forcing the next render to rebuild from whatever `split` just
  became — same reset `workoutLogsReady` already does for its equivalent
  first-load case.
- **Observed, not fixed**: "Shoulder Press, on Machine" is tagged
  `equipment: ["Bodyweight"]` in `exercises.json` — clearly wrong (it needs
  a machine), a pre-existing wger-sourced data quality issue, not something
  this change introduced or something equipment filtering can route around.
  Surfaced here because the rotation made it more likely to appear as a
  *default* rather than buried in a slot's swap dropdown. Worth a pass with
  `scripts/reclassify-exercises.js` at some point; out of scope for this fix.
- Live-tested on a fresh 3-day/week account with Adrian's actual home-gym
  equipment (Barbell, Dumbbell, Kettlebell, Bench, Pull-up bar, Resistance
  band — no SZ-Bar/Cable machine/Swiss Ball): Monday, Wednesday, and Friday
  now show three genuinely different Full Body workouts (confirmed every
  slot differs, e.g. Barbell Full Squat / Box Squat / Dumbbell Front Squat
  for the Quads slot); jumped forward exactly one week and confirmed the
  *following* Monday repeats the identical variant Monday had the week
  before — rotation is stable per weekday, not re-randomized daily, so each
  variant stays trackable across weeks. Also confirmed the equipment fix
  above by toggling equipment in Goals mid-session and confirming the
  Fitness tab picked it up without a reload.

### 3d. Fixed a real equipment-tagging bug (not hypothetical — Adrian hit it) + added weekly volume-per-muscle, the one research-backed metric nothing in the app surfaced (2026-11-16)

Two separate asks in one message: "incorporate research-backed recommendations
in the app" (following the sourced fitness-advice conversation — see the
chat log context, not reproduced here), and "some exercises recommended I
don't have the equipment even though I mentioned not having it (example
being the chest press machine)."

- **Root cause of the equipment bug**: `scripts/seed-exercises.js`'s
  `toEntry()` fell back to `equipment: ["Bodyweight"]` whenever wger's raw
  API response had an empty `equipment` array for that exercise — true for
  a genuine bodyweight movement, wrong for the ~56 machine/cable exercises
  wger just never tagged with equipment at all (confirmed against the live
  catalog, not a parsing bug on our end). `"Bodyweight"`/`"none (bodyweight
  exercise)"` are in `NO_EQUIPMENT_NEEDED` (`gym.js`), so these showed up as
  always-available to everyone regardless of selected equipment — including
  "Chest Press" (id 129), whose own wger description literally says "Adjust
  the seat height... use your legs to push the foot pedal," clearly a
  machine, with no "machine" in the *name* for a name-pattern check to catch.
- **Fix, two layers**: `seed-exercises.js` now has `UNTAGGED_MACHINE_NAME_RE`
  (name contains machine/cable/leg press/smith/pec deck/lat pulldown — 39
  exercises) plus a hand-reviewed `KNOWN_UNTAGGED_MACHINE_IDS` set (17 more,
  generically-named ones like "Chest Press," "Leg Extension," "Butterfly,"
  checked individually against their own wger description before adding —
  a broader description-text regex was tried and rejected, since it
  false-positived on genuinely bodyweight/TRX exercises whose cue text
  mentions a machine only to say "no equipment needed, unlike the machine
  version," e.g. "Reverse Nordic Curl," and on dual-mode exercises like
  "Rack Deadlift"/"Hack Squats" that can be done on *either* a machine or a
  free rack+barbell, where forcing a machine-only tag would wrongly exclude
  a barbell-only user). Both default an untagged exercise to `"Cable
  machine"` — the closest `EQUIPMENT_OPTIONS` entry — instead of
  `"Bodyweight"`. A new one-off migration script,
  `scripts/fix-untagged-machine-equipment.js` (same pattern as
  `reclassify-exercises.js`: re-applies the same rule to the *existing*
  `exercises.json` in place, no live wger fetch), retagged 56 exercises
  total. Same ids/names/images/cues/sets/rep-ranges — only `equipment`
  changed for these 56 rows.
- **New feature: weekly volume by muscle group** (Fitness tab, collapsible
  panel above Cardio). The fitness-advice conversation surfaced several
  research findings; most were already reflected in the app before this
  (frequency — full body already trains everything 2-3x/week; rest periods
  — `restFor()`; rep ranges by lift type — `classify()`'s 6 buckets;
  protein — `nutrition.js`'s per-goal-type targets; progressive overload —
  `targetFor()`). The one real gap: weekly training *volume* per muscle
  wasn't computed or shown anywhere, despite being well-evidenced
  (Schoenfeld, Ogborn & Krieger, 2017, *Journal of Sports Sciences* —
  dose-response meta-analysis, hypertrophy scales with weekly sets per
  muscle roughly through 10-20 sets/week for a natural lifter, smaller
  returns past that). `renderWeeklyVolume()` (`app.js`) sums sets per
  muscle group across `workoutLogs` for the trailing 7 days (`last7DateKeys()`,
  same rolling-window convention the Dashboard's calorie chart already
  uses), via a new `weeklySetsByMuscle()` that maps each logged exercise's
  `muscles` (Latin names) back to gym.js's 11 friendly groups (newly
  exported `MUSCLE_GROUPS`, reversed into a lookup built once at module
  load). A set counts toward *every* muscle group the exercise actually
  trains, not split evenly or counted toward just one "primary" muscle —
  matching how the cited research itself counts volume (e.g. one logged
  squat set counts as 1 set for quads *and* 1 set for glutes). Each row
  shows a bar + set count against the 10-20 target range, with the citation
  and the "guideline, not a hard rule" framing directly in the panel's own
  copy — this is the one place in the app that cites a specific study by
  name, since it's the one feature built directly from that conversation's
  sourced research rather than already-existing logic.
- Live-tested on a fresh account with Adrian's real equipment unchecked
  (no Cable machine/SZ-Bar/Swiss Ball): confirmed "Chest Press" no longer
  appears anywhere across Monday/Wednesday/Friday's rotated variants
  (replaced by Clap Push-Up, Decline Bench Press Barbell, etc.), confirmed
  "Shoulder Press, on Machine" and "Calf Press Using Leg Press Machine"
  (both flagged but left unfixed in 3c) are now also correctly excluded.
  Logged one real set of Barbell Full Squat and confirmed the volume panel
  correctly counted it toward Quads, Hamstrings, *and* Glutes simultaneously
  (that exercise's actual `muscles` tag covers all three) — confirms the
  "count toward every matching muscle" logic, not just the slot's single
  nominal target muscle.

### 3e. Steps moved from the Fitness tab to its own Dashboard tap-to-edit card (2026-11-16)

Adrian: "I now want you to be able to change the steps on the dashboard
rather than in the fitness section." Steps and calories-burned are logged
together as one `activity` entry (same data model as before — this only
moved *where* you log it, not the Firestore shape), so this is Steps'
Activity form relocating wholesale from Fitness to the Dashboard, following
the exact tap-to-edit pattern Sleep/Weight already established in 2h.

- `renderDashboard()`'s `ringStats` array (the plain, read-only Calories/
  Protein/Water/Steps row from 2h) lost Steps; it now gets the same
  `dashboardEditingCard`-driven swap as Sleep/Weight —
  `dashboardStepsCardHtml(steps)` (ring + value, tappable) or
  `dashboardStepsEditHtml(existing)` (two fields: Steps, Calories burned) —
  reusing `entryForSelectedDate("activity")` and the same delete-then-add
  save path. Steps still shows a progress ring (unlike Weight) since more-
  steps-toward-a-goal reads the same direction for everyone, no ambiguity
  the way a weight-loss-vs-gain goal has.
- Removed `#form-activity` from the Fitness tab (`index.html`) entirely —
  no JS wiring needed to remove alongside it since the generic
  `.log-form` submit handler just stops finding that element.
- The Daily Habits "Steps" row's click target changed from
  `switchView: "gym"` to a new `open-steps` action (mirrors `open-sleep`):
  opens the Dashboard's Steps edit form and scrolls to it, instead of
  switching tabs to a form that no longer exists there.
- Live-tested: tapped the Steps card, entered 8500 steps / 320 kcal burned,
  saved — ring/value updated (85%, 8500/10000), "Today's activity" kcal-
  burned line updated to 320, Daily Habits' Steps row updated too. Re-tapped,
  confirmed the form pre-filled with the saved values (not blank), changed
  steps to 9200, saved again — confirmed it replaced the value rather than
  adding to it (delete-then-add, no duplicate entry). Confirmed the Daily
  Habits row's new click target opens the Dashboard form directly without
  switching views. Confirmed the Fitness tab's Activity panel is gone.

### 3f. Water added to the Dashboard too — not moved, added (2026-11-16)

Adrian: "I also want the water to be added on the dashboard as well." Worth
noting the phrasing difference from 3e's Steps ask ("rather than in the
fitness section" — a move) vs. this one ("as well" — an addition): Water
now logs from *both* the Food tab (unchanged) and the Dashboard, not
relocated away from Food. Made sense to treat it differently from Steps/
Sleep/Weight for a structural reason, not just the wording: those three are
each a single corrected value per day, but Water is a running tally (you
drink water several times a day, each a separate `addEntry("water", {ml})`
the same way the Food tab's quick-add chips already worked) — collapsing
that into a single-entry Save/Cancel pair like Sleep/Weight would have
silently discarded every other glass logged that day.

- `dashboardWaterCardHtml(water)` (ring, tappable, same shape as the other
  stat cards) and `dashboardWaterEditHtml()` (the Dashboard's new edit-mode
  markup — same three quick-add chips plus a manual-amount-and-Add row the
  Food tab's water form already has, read from `app.js`, not duplicated
  logic) pulled Water out of `renderDashboard()`'s plain `ringStats` array,
  same pattern as Steps in 3e.
- Different interaction shape from Steps/Sleep/Weight on purpose: no Save/
  Cancel. Each chip tap or "Add" click calls `addEntry` immediately and
  `dashboardEditingCard` is deliberately *not* cleared afterward, so the
  card stays open for another quick-add instead of closing after every
  single tap — only the new "Done" button closes it back to the ring.
  Wired per-render inside `wireDashboardStatEdits` (the global one-time
  `[data-quick-ml]` wiring from the Food tab's own chips, set up once at
  script load, can't reach these — they don't exist in the DOM yet at that
  point — so these use a distinct `data-dash-quick-ml` attribute with their
  own listener, re-attached fresh on every render, same reasoning as the
  habit-row/meal-item `[data-switch-view]` fix from the mobile-view pass).
- The Daily Habits "Water" row's click target changed from
  `switchView: "food"` to a new `open-water` action (mirrors `open-steps`/
  `open-sleep`): opens the Dashboard's own water card instead of switching
  tabs, now that logging it doesn't require leaving the Dashboard.
- Live-tested: tapped the Water card, hit +250ml then +500ml — both
  summed (750ml total) and the card stayed open for the second tap without
  needing to re-tap the card. Typed 300 into the manual amount field,
  clicked Add, hit Done — total correctly reached 1050ml, closed back to
  the ring. Confirmed the Food tab's own water form is untouched and still
  works (added another 250ml from there — total correctly reached 1300ml,
  proving both entry points write to the same cumulative total without
  conflicting). Confirmed the Daily Habits row opens the Dashboard card
  directly rather than switching to Food.

### 3g. Water's Food-tab form removed — Dashboard is now the only place to log it (2026-11-16)

3f deliberately kept both (Adrian's phrasing then was "add... as well," not
"instead of"). Once the Dashboard card existed and covered the exact same
ground — quick-add chips, manual amount, same `addEntry("water", ...)` — he
asked to drop the Food-tab copy, since there was no longer a reason to
maintain the same control in two places. Removed `#form-water` from
`index.html`'s Food section entirely. No `app.js` changes needed: nothing
looked it up by that id specifically, and the generic `.log-form`/
`[data-quick-ml]` wiring (set up once at script load, same pattern noted
in 2i) just finds nothing there now — harmless, not worth deleting those
generic selectors just because one of the elements they used to match is
gone. The Dashboard's Water card (3f) is the sole place to log water now.

---

## 4. Nutrition math (`nutrition.js`) — plain code, not AI

- Six goal types: `gain` (build muscle), `lean` (lose fat), `both`
  (recomposition), `maintain`, `endurance`, `general` (no specific
  body-comp goal). Labels live in `GOAL_LABELS`, reused by both the app and
  `coach-note.js`'s prompt.
- Daily calorie/protein/water/steps goals = `computeDailyGoals(profile,
  goalType, activityLevel, weightLb)`: Mifflin-St Jeor BMR × an
  activity-level factor (sedentary 1.2 → very active 1.9) × a per-goal
  calorie offset, plus protein-per-lb-bodyweight and a water/steps formula
  that also factors in activity level.
- **These are defaults, not locked fields.** The Goals-save handler only
  overwrites calorieGoal/proteinGoal/waterGoal/stepsGoal if (a) something
  that feeds the formula actually changed this save (bio, goal type, or
  activity level) **and** (b) the field's current value still matches what
  was already stored (i.e. the user hasn't manually typed something else
  into it). Tested both directions: a manual override survives an unrelated
  save; changing the goal type recomputes a field the user never touched.
- Target weight and vitamins list are **always** manual — explicitly out of
  scope for auto-computation, per Adrian's own framing ("sometimes people
  don't know what those may be" isn't the point; the point is the app has
  no basis to guess them). Sleep goal joins this group (see 4a below).

### 4a. Sleep tracking (2026-10-28)

Adrian asked for a sleep tracker, same scale as the other single-value
trackers (water/steps/weight). Two decisions made with him before building,
rather than guessing: log bedtime+wake time (not a raw hours number — the
app computes duration), and give it a default goal + dashboard treatment
like water/steps (not just a bare log with no goal).

- New entry type `sleep`, logged via a `form-sleep` log-form (`index.html`)
  with two `<input type="time">` fields (`bedtime`, `wake`) instead of a
  single number — matches how a person actually thinks about their night
  ("I went to bed at 11, woke up at 6:30"), with the app doing the duration
  math instead of asking for mental arithmetic.
- `sleepDurationHours(bedtime, wake)` (`app.js`) handles the overnight wrap
  (wake's time-of-day is numerically *earlier* than bedtime for any normal
  night — adding 24h whenever the raw difference comes out ≤ 0) and rounds
  to 2 decimals (e.g. "7.5"). A live preview (`#sleep-duration-preview`)
  shows the computed hours as both time fields fill in, before submitting,
  so a typo (like swapping the two fields) is obvious immediately rather
  than after the entry's saved.
  The generic `.log-form` submit handler (shared by every log form) special-
  cases `type === "sleep"` to inject the computed `hours` field — every
  other form still just passes its raw FormData straight through.
- **Sleep goal is manual, not computed** — joins target weight/vitamins in
  that category (see 4 above) rather than calories/protein/water/steps,
  since general sleep guidance (7-9h) doesn't scale with BMR/activity the
  way energy needs do. Defaults to 8h via a UI-level fallback
  (`goals.sleepGoal || 8`) everywhere it's displayed; nothing is written to
  Firestore until the user actually changes it in Goals, same treatment as
  `minIncrementLb`.
- Shows up everywhere the other daily trackers do: a 5th Dashboard stat
  card (progress ring, moon icon — reusing the icon already used for dark
  mode and Luna's badge), a row in Daily Habits, and in Today's Entries
  (`🌙 7.5h sleep (23:00 → 06:30)`). Computed the same way as the other
  dashboard stats (`sumByType(today, "sleep", "hours")`) — works correctly
  for the expected one-entry-per-night usage; logging sleep twice in one
  day would sum rather than overwrite, same tradeoff water already has.
- Incidental fix while touching the Log forms: `input[type="date"]` and
  `input[type="time"]` had no CSS at all (every other input type did),
  so the existing date picker (`#log-log-date`) was unstyled browser-default
  the whole time — not something introduced here, just noticed and fixed
  alongside adding the new time inputs.
- Live-tested end-to-end (logged a night, checked the live preview, the
  dashboard card, Daily Habits, Today's Entries text, changing the goal in
  Settings, and deleting the entry) before cleaning up the test account.

**Follow-up, same day**: Adrian reported Today's Entries showing a bare
"sleep" with no duration for an entry logged earlier. The deployed `app.js`
already had the fix (checked directly via `curl` against the live GitHub
Pages URL) — this was a stale-browser-cache symptom, not a code bug;
resolved with a hard refresh. While looking into it, he also asked for a
12h/24h time-format setting (a real, separate ask, not related to the
caching report) — **built, then reverted the same day**. Added
`goals.timeFormat`, a Settings dropdown, and a `formatTime(hhmm)` helper
applied everywhere a saved `"HH:MM"` string is shown back as text (sleep
entries, calendar event times); flagged up front that this couldn't touch
how the native `<input type="time">` *widgets* display while typing, since
that follows the browser/OS locale, not the app. That limitation is exactly
what made it confusing in practice: Adrian expected the Settings toggle to
change the picker itself, and separately, changing his OS's clock format
didn't make the browser's native picker switch to 24h either (a
Windows/Chrome locale-caching quirk, not something either of us could fix
from the app). Between the two, the feature caused more confusion than it
resolved, so at his request it was fully removed — the dropdown,
`goals.timeFormat`, and `formatTime()` are all gone; sleep/calendar times
just show the raw `"HH:MM"` the `<input type="time">` itself produces, same
as before this detour.

**Second follow-up**: a specific entry in Adrian's real account showed
"undefinedh sleep (22:35 → 06:30)" — not another cache issue this time, a
genuinely malformed Firestore doc: `bedtime`/`wake` saved, `hours` missing
entirely. Likely cause: a GitHub Pages/CDN deploy propagation window where
`index.html` (which already had the new Sleep form) and `app.js` (which
still had the old generic submit handler, without the hours-computation
branch) briefly didn't match, so that one submission went through without
ever computing a duration. `describeEntry`'s sleep case now recomputes
`hours` from `bedtime`/`wake` on the fly whenever the stored field is
missing, rather than trusting it was always set at log time — so this
displays correctly going forward without needing to touch the old
Firestore doc itself. General lesson: a value computed once at write time
and merely displayed thereafter should be recoverable from its own source
fields at read time too, specifically because a write can land from a
version of the code that didn't compute it yet (deploy propagation, an
older cached client, etc.) — trusting "it was always set" is the real bug
here, not the one-off deploy timing.

**Third follow-up**: Adrian found decimal hours ("7.92h") an unnatural way
to read a sleep duration — "7h 55m" is how a person actually says it.
`formatSleepHours(hours)` converts decimal hours to that `"Xh Ym"` string
(rounding to the nearest minute, dropping the minutes part entirely when
it's a round number — "8h" not "8h 0m"), applied everywhere a sleep
duration is shown: Today's Entries, the Dashboard stat card, and Daily
Habits. The underlying stored value stays plain decimal hours — that's
what `sumByType`/goal-percentage math needs, and nobody's asking to change
how it's stored, only how it reads back.

### 4b. Push-to-failure guidance, rest times, warm-up/cool-down checklists, daily stretch (2026-11-02)

Prompted by Adrian's own weekly coach note (he noticed the progression
numbers weren't steering him toward real effort) plus four more asks in
the same message: no rest-time guidance, no way to check off warm-up/
cool-down steps already done, no explanation of *why* a warm-up/cool-down
step matters (tying into a one-sided calf imbalance the coach note had
flagged), and a request to incorporate general daily stretching since
"this is about overall health" — flexibility isn't gym-specific.

- **`targetFor()` (`gym.js`) now says *why*, not just *what*.** The "up"
  note (reached the top of the rep range) now ends "...pushing that last
  set close to failure (1-2 reps left, not zero)" instead of stopping at
  the number. The "hold" note (still working up within the rep range) now
  adds "If you can keep going past that on the last set, keep going — the
  target is a floor, not a ceiling" — the actual bug Adrian was flagging:
  the displayed numeric aim (`beat last time's X with X+1`) reads like a
  hard stop, when it's meant as a minimum. The "new" (first-time) note is
  unchanged on purpose — "a couple left in the tank" on an unfamiliar
  weight is correct, standard advice, not the same conservatism problem.
- **Rest-time guidance**: `restFor(lo, unit)` in `gym.js` returns a plain
  rest-range string from the exercise's own rep range — no new catalog
  data needed, since the rep-range bucket a `classify()`-assigned exercise
  already falls into *is* a strength-vs-hypertrophy signal (lo≤6 → 2-3 min,
  lo≤10 → 90 sec-2 min, else 60-90 sec; isometric holds → 45-60 sec).
  `targetFor()`'s return value gained a `rest` field, shown as one line
  under the sets grid in `exerciseSlotCardHtml()` — the one shared
  renderer for both main slots and extras (from 2f's consolidation), so
  this reached both in one change.
- **Warm-up/cool-down become a checklist, not a read-only list.**
  `warmups.js`'s `WARMUPS_BY_DAYTYPE`/`COOLDOWNS_BY_DAYTYPE`/
  `CARDIO_WARMUP`/`CARDIO_COOLDOWN` changed from plain strings to
  `{step, why}` objects — every existing step got a real, specific
  explanation (not "warms you up" — e.g. "activates the glutes before a
  hip hinge exercise asks them to do the real work, instead of the lower
  back compensating"), directly answering "why might this cause pain."
  `checklistHtml()`/`wireChecklists()` (`app.js`) replace the old
  `warmupCooldownHtml()`: a checkbox per step, "why" shown underneath,
  checked state in `localStorage` (same per-device, not-synced tradeoff as
  the Food tab's diet-suggestion shuffle — a warm-up you physically did
  doesn't need to follow you to another device), keyed by day+dayType+kind
  so it resets naturally each new day. The count (`(2/5)`) shows in the
  `<summary>` so progress is visible collapsed too.
- **Daily Stretch**: a new always-visible Dashboard card (`#dashboard-
  stretch`, `renderDailyStretch()`), not gated behind a gym day — "where
  should this live" was left to Claude's judgment (Adrian had no strong
  preference beyond "stretching is very important"); landed on the
  Dashboard specifically so it shows on rest days too, since flexibility
  is framed as a general-health habit here, not a gym-performance one.
  Unlike the warm-up/cool-down checklist, this one is **Firestore-backed**
  (new entry type `stretch`, `{name}`, matched back by name) — the same
  mechanism vitamins already use — specifically so it syncs across devices
  and can feed a real Daily Habits row (`Stretching: 3/8`), consistent with
  every other habit tracked there being real synced data, not a per-device
  convenience. `DAILY_STRETCH_ROUTINE` in `warmups.js`: 8 steps covering
  the areas most affected by both sitting and lifting, each with a specific
  "why" in the same style as the warm-up/cool-down steps.
  - Caught during testing: re-rendering the stretch checklist on every
    checkbox toggle (to update the Firestore-backed checked state) was
    collapsing the `<details>` element back shut each time, the same
    stale-re-render problem solved earlier for gym exercise slots (2g) —
    fixed the same way, a module-level `dailyStretchOpen` boolean read/
    written across renders instead of trusting the DOM to hold state
    through an `innerHTML` replacement.
- Live-tested all of it: rest-time text on a real exercise, the new
  failure-oriented progression note on a logged set, the warm-up checklist
  (checked state survives expanding an exercise slot below it), and the
  Daily Stretch card (checking an item updates both its own count and the
  Daily Habits row, and survives a page reload since it's real Firestore
  data) — before cleaning up the test account.

### 4c. Two small Gym-panel bugs (2026-11-02)

- **`<textarea>` had zero CSS anywhere in the stylesheet** — unlike every
  `input[type=...]`, nobody had ever added it to the shared styling rule.
  The gym day's "Notes for today's session" textarea rendered at browser-
  default size/color, sitting oddly next to its label instead of stacking
  below it (the wrapping `<label class="small">` wasn't flex-column either,
  the same root cause as the `#form-sleep label.small` fix in 4a — just not
  yet applied to `#gym-day-panel`). Fixed both: `textarea` added to the
  shared input rule, `#gym-day-panel label.small` added alongside
  `#form-sleep`'s flex-column rule.
- **Typing a gym-day note could get silently discarded.** The notes
  textarea only ever read its value once, at Save-day time — every other
  interaction that re-renders the panel (adding a set, swapping an
  exercise, even just switching to another tab and back) rebuilt it from
  `gymDraft.notes`, which nothing had ever written the typed text into.
  Fixed with the same pattern every other field in this panel already
  uses: an `input` listener that writes straight into `gymDraft.notes` as
  you type, so a re-render can't lose it. Verified both fixes together —
  typed a note, triggered a re-render, switched tabs away and back, text
  survived every time.

---

## 5. Data model (Firestore, under `users/{uid}/...`)

| Path | Shape | Notes |
|---|---|---|
| `profile/me` | `{age, sex, heightIn, startWeightLb, createdAt, updatedAt}` | `updatedAt` drives the coach-review banner |
| `meta/goals` | `{goalType, activityLevel, daysPerWeek, preferredDays[], calorieGoal, proteinGoal, waterGoal, stepsGoal, sleepGoal, weightGoal, vitaminsList[], equipment[], equipmentByDay{}, minIncrementLb}` | daily goals + goal/availability/equipment all in one doc. `equipment`/`equipmentByDay`/`minIncrementLb` are Goals-only (not onboarding) — missing/empty means "no restriction." `equipmentByDay` is sparse: `{"1": [...]}` for a customized weekday only. `sleepGoal` is always manual (like `weightGoal`) — never computed, defaults to 8 via a UI fallback when unset. (A `timeFormat` field briefly existed here for a 12h/24h display setting — built and reverted same-day, see 4a) |
| `split/current` | `gym.assignSplit()` output (`{name, daysPerWeek, days[]}`) | rebuilt on availability change, never touches history |
| `entries/{id}` | `{type: food\|water\|weight\|activity\|vitamin\|cardio\|sleep\|stretch, ...fields, dateKey, createdAt}` | the general log; gym does NOT live here. `sleep` entries carry `{bedtime, wake, hours}` — `hours` is computed client-side from the two time fields (handles the overnight wrap), not typed directly. `stretch` entries carry `{name}` — one per checked item in the Daily Stretch routine, matched back by name, same pattern as `vitamin` |
| `workoutLogs/{dateKey}` | `{dateKey, dayType, entries[], notes, updatedAt}` | one doc per logged gym day; entries are slot-based (`slotLabel`) or free-form (`extra:true`); `notes` is one free-text field for the whole session |
| `coachNotes/{id}` | `{summary, wins[], concerns[], suggestions[], flags[], exerciseNotes[], progressionTable[] ({exercise, thisWeek, nextTime}), calorieGoalChange, weekStart, weekEnd, createdAt}` | written only by `coach-note.js`, via the Admin SDK (bypasses security rules). `progressionTable` is plain-code computed, not part of what the model outputs. User-deletable from the client (Coach tab's "Delete this note") — the only coach-note write path the web app itself has |
| `dayNotes/{dateKey}`, `foods/{id}`, `coachRequests/{id}`, `meta/diet`, `meta/exercisePrefs` | see 2o | added 2026-12-26. `workoutLogs.notes` is now only read, as a fallback for days with no `dayNotes` doc |
| `calendarEvents/{id}` | `{title, dateKey, endDateKey, allDay, startTime, endTime, color, category, notes, source: manual\|feed\|holiday, feedId?, holidayCountry?, externalUid?, userEdited?, recurring?, recurrenceGroupId?, createdAt}` | manual + feed-imported + holiday events; `endDateKey >= dateKey` for multi-day spans; `recurrenceGroupId` shared by every occurrence of one recurring-event submission; `category` drives the Gym tab's upcoming-Cardio banner |
| `calendarFeeds/{id}` | `{label, url, color, lastSyncedAt, lastSyncError, createdAt}` | one doc per imported iCal/webcal feed subscription |

Security rules (`firestore.rules`): a single wildcard match,
`users/{userId}/{document=**}`, `allow read, write: if request.auth.uid ==
userId`. Covers every subcollection above automatically — no rule changes
needed when new subcollections were added.

---

## 6. File map

```
index.html              # all screens/views (auth, onboarding, app shell: desktop sidebar + mobile topbar/bottom-nav + 6 views)
style.css               # design tokens (light/dark via CSS vars) + all component styling
pixel-theme.css         # cozy pixel-art visual theme (2j) — overrides style.css's own design-token vars, doesn't replace it
pixel-theme.js          # reparents the real Dashboard DOM into the pixel layout on mount (2j) — no app.js changes, no duplicated logic
pixel-assets/           # pixel-art room/sidebar artwork (.webp) used by pixel-theme.css
PIXEL_REDESIGN.md       # the pixel theme's own implementation notes (written on its source branch, see 2j)
app.js                  # auth, Firestore subscriptions, and every view not listed just below
gym-day.js              # Fitness day panel (2o)
food.js, food-lookup.js # Food tab; USDA/barcode/label lookups (2o)
coach-desk.js           # Coach tab: check-in, quick answers, questions (2o)
insights.js             # computed figures, shared with scripts/ (no DOM/Firebase)
ui.js                   # esc(), debounce()
gym.js                  # pure functions: assignSplit, targetFor (no DOM/Firebase)
nutrition.js            # pure functions: computeDailyGoals, GOAL_LABELS, ACTIVITY_LEVELS (no DOM/Firebase)
calendar.js             # pure functions: parseICS, occursOnDate, isEventExpired, generateRecurrenceDates (no DOM/Firebase/network)
warmups.js              # static warm-up/cool-down routine data per gym day type + cardio
coach-avatars.js        # pure metadata: the 5 coach characters (name/title/tagline/image paths), no DOM/Firebase
icons.js                # pure functions: outline-icon set, progress-ring SVG, sidebar illustration (no DOM/Firebase)
avatars/                # coach sprite images, cropped from Adrian's reference sheet (*-face.png, *-full.png)
exercises.json           # 968-exercise static catalog, 820 searchable (seeded, then refresh-catalog.js)
foods.json              # 60-item static diet-suggestion catalog (hand-written)
firebase-config.js      # real Firebase project config (public-safe, committed)
usda-config.js          # USDA FoodData Central API key for the diet auto-estimate (placeholder until filled in)
firestore.rules         # security rules (deployed via Firebase console)
firebase.json           # points the Firebase tools at the rules and local emulators
manifest.json, sw.js, icon.svg   # PWA shell
dev-server.js           # local static server (see Dev environment below)
scripts/
  coach-note.js         # the weekly AI review, see scripts/README.md
  coach-ask.js          # answers questions and meal photos sent from the app
  sync-calendars.js     # copies imported calendars into the app (2p), no AI
  lib/                  # claude.js (no-tools runner), data.js (loading + facts), ics.js
  refresh-catalog.js    # cleans up and extends exercises.json, safe to re-run
  seed-exercises.js     # one-time (re-runnable) catalog builder from wger.de; exports classify()
  reclassify-exercises.js  # re-applies classify() to the existing catalog in place, no live fetch
  fix-untagged-machine-equipment.js  # one-off: retags exercises.json's wger-fallback "Bodyweight" entries to "Cable machine" where the name/id says otherwise (see 3d)
  refresh-cues.js        # re-fetches full (untruncated) wger descriptions, updates cue field only
  serviceAccountKey.json  # GITIGNORED — Firebase Admin credential, never commit
  package.json / package-lock.json / node_modules/  # deps for the scripts above
CLAUDE.md               # instructions for a Claude session working in this repo
LOG.md                  # chronological plans/changes log (course requirement)
PROJECT_STATE.md        # this file
README.md               # human-facing setup/run instructions
```

---

## 7. Dev environment on a new machine

1. **Node.js** — needed for `dev-server.js` and the two `scripts/`. Wasn't
   preinstalled on the original dev machine; installed via
   `winget install OpenJS.NodeJS.LTS`.
2. **Local static server**: `node dev-server.js . 8000` (or whatever port),
   then open `http://localhost:8000`. **Not** `python -m http.server` — it
   produced real `net::ERR_CONNECTION_RESET`s under this app's concurrent
   asset requests (confirmed, not a one-off); `dev-server.js` is a tiny
   dependency-free Node server written specifically to replace it.
3. **`scripts/` setup** (only needed to run the weekly coach note, not to
   run the app itself): `cd scripts && npm install`, then a **Firebase
   service account key** (Firebase console → Project settings → Service
   accounts → Generate new private key → save as
   `scripts/serviceAccountKey.json`, gitignored) and the **Claude Code CLI**
   logged in (`claude` on PATH). Full steps in `scripts/README.md`.
4. **No separate Firebase setup needed to just browse the deployed site** —
   `firebase-config.js` is already committed with the real project config
   (public-safe by design; real access control is `firestore.rules`, not
   secrecy).

### Secrets that do NOT travel with the repo
- `scripts/serviceAccountKey.json` — must be regenerated per machine via the
  Firebase console if you want to run `coach-note.js` somewhere new.
- Any local-session auth tokens (irrelevant — Firebase Auth is per-browser).

---

## 8. Known gaps / explicitly deferred (not forgotten, just not now)

- **Calendar feed import depends on a free third-party CORS relay**
  (`proxy.corsfix.com`, see section 2) — confirmed working end-to-end
  against Adrian's real Canvas feed, but it's still someone else's free
  service with its own rate limit (60 req/10min) and no uptime guarantee.
  Chose this one-way iCal/webcal approach over real OAuth (OAuth would need
  a Google Cloud project + an Azure app registration, both real per-provider
  setup, and Apple has no public OAuth calendar API at all).
- **RRULE (recurring-event) expansion** — an imported recurring event shows
  only its first occurrence, flagged `(recurring)` rather than silently
  wrong. Expanding real recurrence rules is a meaningfully bigger parser.
- **Exercise image coverage** — only ~30% of the 932-exercise catalog has a
  real form photo from wger.de; the rest fall back to text cues only. Could
  swap in a better-covered source later if this bothers Adrian in practice.
- **Coach note cost model** — still manual (`node coach-note.js`, run by
  Adrian). Intentionally not automated/scheduled, since that would still
  just be Adrian's own Claude Code usage on everyone's behalf — fine for a
  handful of people, explicitly not meant to scale past that without
  revisiting the paid-API question.
- **`test-coach@example.com`** — a persistent throwaway test account in the
  live Firebase project (has a food entry + a real generated coach note on
  it). Harmless (rules isolate it), but worth deleting once real users show
  up, per the open item already in `LOG.md`.

## 9. Ideas not yet committed to (confirm scope before building)

These came up in conversation but were explicitly deferred or only
half-explored — don't assume they're wanted as described; re-confirm scope
the way every other feature in this log was confirmed before building:

- A self-hosted relay (e.g. a free Cloudflare Worker) in place of public
  CORS relays, if those turn out unreliable for real users too — a new
  external service, confirm first.
- A richer/better-covered exercise-image source.
- Whatever Adrian raises next — this project has consistently needed a
  scope-check before building anything that sounds like it wants a live AI
  call, a new external account/API, or a meaningfully larger data catalog,
  because the free/local-only/no-backend constraint is easy to accidentally
  break with an innocent-sounding request ("the coach should respond right
  away," "let it pull from my calendar," etc.).

---

## 10. Testing conventions established in this project

- **Test by actually doing the thing**, not just reading the code — most of
  the real bugs found in this project (account-switch rendering leaks, the
  goals-override race, the gym-draft reload bug) were only caught by
  signing up a real throwaway account and clicking through the actual flow,
  often checking Firestore directly via the Admin SDK or client console to
  confirm what's *really* stored, not just what the UI shows.
- **Always clean up test accounts** after verifying (Admin SDK: delete the
  Auth user + every Firestore subcollection under their uid) — don't leave
  throwaway accounts behind except the one persistent agreed-upon test
  account (`test-coach@example.com`).
- **Local dev server must be `dev-server.js`**, not Python — see section 7.
- When a test needs a fresh Node.js/npm session shell command, remember
  Node isn't always on PATH in a fresh shell on this machine — prefix with
  `export PATH="/c/Program Files/nodejs:$PATH"` if a bare `node`/`npm`
  command fails with "command not found."
