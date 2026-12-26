import { firebaseConfig } from "./firebase-config.js";
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.13.2/firebase-app.js";
import {
  getAuth, onAuthStateChanged, signInWithEmailAndPassword,
  createUserWithEmailAndPassword, signOut, deleteUser,
  reauthenticateWithCredential, EmailAuthProvider
} from "https://www.gstatic.com/firebasejs/10.13.2/firebase-auth.js";
import {
  getFirestore, collection, doc, addDoc, setDoc, getDoc, getDocs, deleteDoc,
  query, orderBy, limit, onSnapshot, writeBatch, Timestamp
} from "https://www.gstatic.com/firebasejs/10.13.2/firebase-firestore.js";
import { assignSplit, targetFor, MUSCLE_LABEL_BY_SLOT, MUSCLE_GROUPS, SPLIT_ALGO_VERSION, EQUIPMENT_OPTIONS, searchExercises } from "./gym.js";
import { computeDailyGoals, GOAL_LABELS } from "./nutrition.js";
import { parseICS, normalizeFeedUrl, occursOnDate, isEventExpired, generateRecurrenceDates, DEFAULT_EVENT_COLOR, DEFAULT_FEED_COLOR, GYM_EVENT_COLOR } from "./calendar.js";
import { USDA_API_KEY } from "./usda-config.js";
import { WARMUPS_BY_DAYTYPE, COOLDOWNS_BY_DAYTYPE, CARDIO_WARMUP, CARDIO_COOLDOWN, DAILY_STRETCH_ROUTINE } from "./warmups.js";
import { COACH_AVATARS, coachAvatarById } from "./coach-avatars.js";
import { icon, progressRingSvg, mountainIllustrationSvg } from "./icons.js";

// Fills every static [data-icon] placeholder (sidebar nav, settings rows,
// panel headers, etc.) with its SVG — run once at startup for markup
// that's already in index.html. Dynamically-rendered HTML (meals, habits,
// coach notes, ...) calls icon() directly in its own template string
// instead of relying on this pass.
function applyIcons(root = document) {
  root.querySelectorAll("[data-icon]").forEach((el) => {
    el.innerHTML = icon(el.dataset.icon, { size: Number(el.dataset.iconSize) || 20 });
  });
}
applyIcons();
document.getElementById("sidebar-illustration")?.insertAdjacentHTML("beforeend", mountainIllustrationSvg(140, 56));

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => navigator.serviceWorker.register("sw.js"));
}

// ---------------------------------------------------------------------
// State
// ---------------------------------------------------------------------
let currentUid = null;
let unsubEntries = null;
let unsubGoals = null;
let unsubCoach = null;
let unsubProfile = null;
let unsubSplit = null;
let unsubWorkouts = null;
let unsubCalEvents = null;
let unsubCalFeeds = null;
let unsubCategories = null;

let entries = [];      // last 200 log entries (food/water/weight/activity/vitamin), newest first
let goals = {};        // daily goals + vitamin list + goal type + availability
let coachNotes = [];   // generated weekly notes, newest first
let profile = null;    // bio: age/sex/height/starting weight — null until onboarding finishes
let split = null;      // the assigned workout split (gym.assignSplit output)
let workoutLogs = [];  // one doc per logged gym day, newest first
let calendarEvents = []; // everything-calendar events, manual + imported-from-feed
let calendarFeeds = [];  // imported calendar subscriptions (label, url, color)

// All targetFor() calls route through this so "smallest weight jump
// available" (Goals) is applied consistently everywhere a progression
// target is computed, not just in one place.
function targetForUser(history, exerciseMeta) {
  return targetFor(history, exerciseMeta, goals.minIncrementLb || 0);
}
let workoutLogsReady = false; // has the live workoutLogs subscription delivered its first real snapshot yet

let exerciseCatalog = [];
let exerciseById = new Map();
let foodCatalog = [];
let foodById = new Map();
let dietPicks = {}; // { breakfast: id, lunch: id, dinner: id, snack1: id, snack2: id } — per-device, not synced

// One shared calendar/selected-date pair for both the Dashboard's
// everything-calendar and the Gym tab's day panel — the Gym tab no longer
// has its own calendar grid, it just follows whatever day is selected here.
let calViewDate = new Date();   // month currently shown on the Dashboard
let selectedDateKey = null;     // date both the Dashboard and Gym day panels show
let showingOnboardingReview = false; // gate: stay on onboarding screen to show the just-built plan
let dashboardEditingCard = null; // "water" | "steps" | "sleep" | "weight" | null — which Dashboard stat card (if any) shows its inline edit form instead of its normal ring/value; survives renderDashboard() replacing dashboard-stats' innerHTML, cleared on Save/Cancel/Done

async function fetchJsonWithRetry(url, attempts = 2) {
  for (let i = 0; i < attempts; i++) {
    try {
      const res = await fetch(url);
      return await res.json();
    } catch (err) {
      if (i === attempts - 1) throw err;
    }
  }
}

let catalogError = null;
const catalogReady = fetchJsonWithRetry("exercises.json")
  .then((list) => {
    exerciseCatalog = list;
    exerciseById = new Map(list.map((e) => [e.id, e]));
    renderGym();
  })
  .catch((err) => {
    console.error("Could not load exercise catalog", err);
    catalogError = err;
    renderGym();
  });

const foodCatalogReady = fetchJsonWithRetry("foods.json")
  .then((list) => {
    foodCatalog = list;
    foodById = new Map(list.map((f) => [f.id, f]));
    renderDietSuggestions();
  })
  .catch((err) => console.error("Could not load food catalog", err));

// ---------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------
function todayKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function todaysEntries() {
  const key = todayKey();
  return entries.filter((e) => e.dateKey === key);
}

// Food/Log/Cardio/Dashboard entries are all logged against whatever date is
// currently selected (shared across the Dashboard/Gym calendar — see
// selectedDateKey), not always literally today, so you can back-log a day
// you forgot or review a past day's stats from the Dashboard's own date
// navigator.
function entriesForSelectedDate() {
  const key = selectedDateKey || todayKey();
  return entries.filter((e) => e.dateKey === key);
}

// The one entry of `type` logged for the selected day, or null — used for
// the Dashboard's Sleep/Weight cards, which only ever expect at most one
// entry per day (unlike water/food, which can have many). `entries` is
// ordered newest-created-first, so [0] is also "most recently edited" if
// more than one somehow exists for the same day.
function entryForSelectedDate(type) {
  const key = selectedDateKey || todayKey();
  return entries.find((e) => e.type === type && e.dateKey === key) || null;
}

function selectedDateLabel() {
  const key = selectedDateKey || todayKey();
  return key === todayKey() ? "Today" : dateFromKey(key).toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" });
}

function sumByType(list, type, field) {
  return list.filter((e) => e.type === type).reduce((total, e) => total + (Number(e[field]) || 0), 0);
}

function barWidth(value, goal) {
  if (!goal) return 0;
  return Math.max(0, Math.min(100, (value / goal) * 100));
}

// Still used for the onboarding/profile "starting weight" default — the
// Dashboard's own Weight card now shows the selected day's entry instead
// (see entryForSelectedDate), not this sticky "last known" reading.
function latestWeightLb() {
  const weightEntries = entries.filter((e) => e.type === "weight");
  return weightEntries.length ? weightEntries[0].lb : null;
}

// ---------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------
const authForm = document.getElementById("auth-form");
const authEmail = document.getElementById("auth-email");
const authPassword = document.getElementById("auth-password");
const authError = document.getElementById("auth-error");

document.getElementById("auth-signin-btn").addEventListener("click", (e) => {
  e.preventDefault();
  signInWithEmailAndPassword(auth, authEmail.value, authPassword.value).catch(showAuthError);
});

document.getElementById("auth-signup-btn").addEventListener("click", (e) => {
  e.preventDefault();
  createUserWithEmailAndPassword(auth, authEmail.value, authPassword.value).catch(showAuthError);
});

authForm.addEventListener("submit", (e) => e.preventDefault());

document.getElementById("signout-btn").addEventListener("click", () => signOut(auth));
document.getElementById("signout-btn-mobile")?.addEventListener("click", () => signOut(auth));

function showAuthError(err) {
  authError.textContent = err.message.replace("Firebase: ", "");
  authError.hidden = false;
}

onAuthStateChanged(auth, (user) => {
  if (user) {
    currentUid = user.uid;
    document.getElementById("auth-screen").hidden = true;
    subscribeAll(user.uid);
  } else {
    currentUid = null;
    document.getElementById("auth-screen").hidden = false;
    document.getElementById("onboarding-screen").hidden = true;
    document.getElementById("app").hidden = true;
    teardownSubscriptions();
  }
});

function updateScreenVisibility() {
  const hasProfile = !!profile;
  if (hasProfile && showingOnboardingReview) {
    document.getElementById("onboarding-screen").hidden = false;
    document.getElementById("app").hidden = true;
    return;
  }
  document.getElementById("onboarding-screen").hidden = hasProfile;
  document.getElementById("app").hidden = !hasProfile;
}

// ---------------------------------------------------------------------
// Onboarding (bio + goal + availability) — shown once, before the profile
// doc exists. The split that comes out of this is plain-code math
// (gym.assignSplit), not an AI call — instant, and recomputed the same way
// whenever availability changes later in Goals.
// ---------------------------------------------------------------------
const WEEKDAY_LABELS = ["S", "M", "T", "W", "T", "F", "S"];
const DEFAULT_DAY_PATTERN = {
  1: [3], 2: [1, 4], 3: [1, 3, 5], 4: [1, 2, 4, 5], 5: [1, 2, 3, 4, 5], 6: [1, 2, 3, 4, 5, 6]
};

function renderDayChips(container, selectedDays, onToggle) {
  container.innerHTML = WEEKDAY_LABELS
    .map((label, i) => `<button type="button" class="chip-btn ${selectedDays.includes(i) ? "taken" : ""}" data-day="${i}">${label}</button>`)
    .join("");
  container.querySelectorAll("[data-day]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const day = Number(btn.dataset.day);
      const next = selectedDays.includes(day) ? selectedDays.filter((d) => d !== day) : [...selectedDays, day].sort((a, b) => a - b);
      onToggle(next);
    });
  });
}

// Equipment multi-select, same toggle-chip pattern as the weekday picker.
function renderEquipmentChips(container, selectedEquipment, onToggle) {
  container.innerHTML = EQUIPMENT_OPTIONS
    .map((eq) => `<button type="button" class="chip-btn ${selectedEquipment.includes(eq) ? "taken" : ""}" data-eq="${eq}">${eq}</button>`)
    .join("");
  container.querySelectorAll("[data-eq]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const eq = btn.dataset.eq;
      const next = selectedEquipment.includes(eq) ? selectedEquipment.filter((e) => e !== eq) : [...selectedEquipment, eq];
      onToggle(next);
    });
  });
}

// Maps each scheduled weekday (goals.preferredDays, in split-day order) to
// its own equipment list — equipmentByDay[weekday] if that day's been
// customized, else the global default — so assignSplit can suggest
// differently per day (home dumbbells Monday, full gym Wednesday, etc).
function equipmentForScheduledDays(preferredDays, defaultEquipment, equipmentByDay) {
  return preferredDays.map((weekday) => equipmentByDay?.[weekday] || defaultEquipment);
}

async function rebuildSplit(daysPerWeek, equipmentList) {
  if (!currentUid) return;
  await catalogReady;
  if (!exerciseCatalog.length) {
    alert("Couldn't load the exercise catalog, so your split wasn't rebuilt. Reload the page and try again.");
    return;
  }
  const newSplit = assignSplit(daysPerWeek, exerciseCatalog, equipmentList);
  await setDoc(doc(db, "users", currentUid, "split", "current"), newSplit);
  return newSplit;
}

// A split built under an older slot-assignment algorithm (e.g. before a bug
// fix to which exercises get suggested) otherwise never refreshes until the
// user happens to change availability or equipment — silently rebuild it
// instead, same daysPerWeek/equipment, no AI call, logged history untouched.
// Called from both the split and goals listeners (whichever's snapshot
// arrives last has both pieces of data loaded) so the rebuild uses real
// equipment prefs instead of running once, before goals has loaded, with no
// restriction.
let staleSplitRebuildInFlight = false;
function maybeRebuildStaleSplit() {
  if (!split || split.algoVersion === SPLIT_ALGO_VERSION || staleSplitRebuildInFlight) return;
  staleSplitRebuildInFlight = true;
  const perDay = equipmentForScheduledDays(goals.preferredDays || [], goals.equipment, goals.equipmentByDay);
  rebuildSplit(split.daysPerWeek, perDay).finally(() => {
    staleSplitRebuildInFlight = false;
  });
}

// ---------------------------------------------------------------------
// Coach avatars — shared between onboarding, Settings, and the small badge
// shown next to coach notes. Picking one is cosmetic only (see
// coach-avatars.js); it never changes what the coach says.
// ---------------------------------------------------------------------
function pixelCoachMarkup(avatar, face = false) {
  const art = window.UpkeepCoachSprites;
  if (face) {
    // A separate head-and-shoulders crop of the same original character,
    // never a zoomed background strip or an adjacent pose.
    const src = art?.portrait(avatar.id) || avatar.face;
    return `<img class="pixel-coach-portrait" src="${src}" alt="${avatar.name}, head and shoulders" />`;
  }
  return art?.markup(avatar.id, "pixel-coach-full") ||
    `<img src="${avatar.full}" alt="${avatar.name}" />`;
}

function renderAvatarPicker(container, selectedId, onPick) {
  if (!container) return;
  // Older accounts may have selected one of the three unfinished coaches.
  // Display Atlas as the valid fallback until the user chooses another.
  selectedId = coachAvatarById(selectedId).id;
  container.innerHTML = COACH_AVATARS.map((a) => `
    <button type="button" class="avatar-option${a.id === selectedId ? " selected" : ""}" data-avatar-id="${a.id}" title="${a.tagline}" aria-pressed="${a.id === selectedId}">
      <span class="avatar-thumb">${pixelCoachMarkup(a)}</span>
      <span class="avatar-name"><span class="avatar-badge-icon" style="color:${a.accent}">${icon(a.badgeIcon, { size: 13 })}</span>${a.name}</span>
      <span class="avatar-title subtle small">${a.title}</span>
    </button>
  `).join("");
  container.querySelectorAll("[data-avatar-id]").forEach((btn) => {
    btn.addEventListener("click", () => { window.UpkeepRoomCoach?.select(btn.dataset.avatarId); onPick(btn.dataset.avatarId); });
  });
}

// Every small inline badge (Dashboard/Coach tab headings, sidebar, mobile
// topbar) shows just the coach's face — "fully splayed out" full-body art
// is reserved for the one hero panel at the top of the Coach tab.
function renderCoachAvatarBadges() {
  const avatar = coachAvatarById(goals.coachAvatar);
  const faceImg = pixelCoachMarkup(avatar, true);
  const dashBadge = document.getElementById("dashboard-coach-avatar");
  const coachBadge = document.getElementById("coach-view-avatar");
  const sidebarAvatar = document.getElementById("sidebar-avatar");
  const sidebarAvatarMobile = document.getElementById("sidebar-avatar-mobile");
  if (dashBadge) dashBadge.innerHTML = faceImg;
  if (coachBadge) coachBadge.innerHTML = faceImg;
  if (sidebarAvatar) sidebarAvatar.innerHTML = faceImg;
  if (sidebarAvatarMobile) sidebarAvatarMobile.innerHTML = faceImg;
  renderCoachHero();
  window.UpkeepRoomCoach?.select(avatar.id);
}

// The Coach tab's "meet your coach" panel: full body, idle animation,
// name/title/tagline, sitting right above the notes list it's paired with.
//
// "Idle animation" is real sprite-frame cycling, not just a CSS wiggle on
// one static image — avatar.idle is a 2-frame loop (same pose, blink/alt-
// idle variant) swapped on an interval, and a click briefly swaps in
// avatar.react (a distinct thumbs-up frame) before resuming the loop. The
// CSS sway/wobble (style.css) still runs on the container underneath this,
// so the two layer together rather than replacing each other.
let coachIdleTimer = null;
let coachHeroReactTimer = null;
function renderCoachHero() {
  const el = document.getElementById("coach-hero");
  if (!el) return;
  clearInterval(coachIdleTimer);
  clearInterval(coachHeroReactTimer);
  const avatar = coachAvatarById(goals.coachAvatar);
  const art = window.UpkeepCoachSprites;
  el.innerHTML = `
    <button type="button" class="coach-hero-figure" id="coach-hero-figure" aria-label="Get a note from ${avatar.name}">
      ${pixelCoachMarkup(avatar)}
    </button>
    <div class="coach-hero-text">
      <h3><span class="avatar-badge-icon" style="color:${avatar.accent}">${icon(avatar.badgeIcon, { size: 16 })}</span>${avatar.name} <span class="subtle">· ${avatar.title}</span></h3>
      <p class="coach-hero-tagline">${avatar.tagline}</p>
      <p class="subtle small">${avatar.subtitle}</p>
    </div>
  `;
  const figure = el.querySelector("#coach-hero-figure");
  const sprite = figure?.querySelector(".pixel-coach-art");
  if (sprite && art) {
    let idleIndex = 0;
    const idleFrames = art.frameSequence(avatar.id, "idle");
    art.setFrame(sprite, idleFrames[0]);
    if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      coachIdleTimer = setInterval(() => {
        if (!sprite.isConnected) { clearInterval(coachIdleTimer); return; }
        art.setFrame(sprite, idleFrames[++idleIndex % idleFrames.length]);
      }, 700);
    }
  }
  figure?.addEventListener("click", () => {
    triggerCoachTalk("coach-hero-figure", "coach-bubble-hero");
    if (!sprite || !art) return;
    clearInterval(coachIdleTimer);
    clearInterval(coachHeroReactTimer);
    const talkFrames = art.frameSequence(avatar.id, "talk");
    let step = 0;
    figure.classList.add("is-talking");
    art.setFrame(sprite, talkFrames[0]);
    if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      coachHeroReactTimer = setInterval(() => {
        if (!sprite.isConnected) { clearInterval(coachHeroReactTimer); return; }
        art.setFrame(sprite, talkFrames[++step % talkFrames.length]);
      }, 280);
    }
    setTimeout(() => {
      if (!figure.isConnected) return;
      clearInterval(coachHeroReactTimer);
      figure.classList.remove("is-talking");
      if (sprite.isConnected) art.setFrame(sprite, art.frameSequence(avatar.id,"idle")[0]);
    }, 1700);
  });
}

// Clicking the coach avatar in the sidebar gives a short pep talk — pulled
// from the coach's own past notes when there are any (so it's "inspired by
// the notes he gave you", not generic filler), falling back to a small
// built-in pool before the first note ever lands. Purely a fun touch: it
// never writes anything or calls the model, just picks from what the coach
// has already said.
const FALLBACK_COACH_LINES = [
  "Keep going — every small step adds up.",
  "You don't have to be perfect today, just consistent.",
  "Log something today and future-you will thank you.",
  "Progress isn't always visible day to day — trust the process.",
  "One more set, one more glass of water, one more good choice."
];

function randomCoachLine() {
  const avatar = coachAvatarById(goals.coachAvatar);
  // The coach's own signature line is always in the mix — not just a
  // placeholder for before notes exist, but a recurring part of their
  // personality even once real note-derived lines are available.
  const pool = [avatar.tagline];
  for (const note of coachNotes) {
    if (note.summary) pool.push(note.summary);
    (note.wins || []).forEach((w) => pool.push(w));
    (note.suggestions || []).forEach((s) => pool.push(s));
  }
  if (pool.length === 1) pool.push(...FALLBACK_COACH_LINES);
  return pool[Math.floor(Math.random() * pool.length)];
}

const coachBubbleTimers = {};
function hideCoachBubbles() {
  // Only one message is ever visible, regardless of where it originated.
  for (const id of ["coach-bubble", "coach-bubble-mobile", "coach-bubble-hero"]) {
    clearTimeout(coachBubbleTimers[id]);
    const bubble = document.getElementById(id);
    if (!bubble) continue;
    bubble.classList.remove("show");
    bubble.hidden = true;
  }
}
function showCoachBubble(bubbleId, text) {
  hideCoachBubbles();
  const onDashboard = document.getElementById("view-dashboard")?.classList.contains("active");
  if (onDashboard && window.UpkeepRoomCoach) {
    // The illustrated coach owns the ONLY visible dialogue on Dashboard.
    // Do not show an extra sidebar/topbar bubble behind it.
    window.UpkeepRoomCoach.talk(text);
    return;
  }
  // Do not leave a stale room message behind when talking elsewhere.
  window.UpkeepRoomCoach?.dismiss();
  const onCoachTab = document.getElementById("view-coach")?.classList.contains("active");
  const id = onCoachTab ? "coach-bubble-hero" : bubbleId;
  const bubble = document.getElementById(id);
  if (!bubble) return;
  bubble.textContent = text;
  bubble.hidden = false;
  bubble.classList.remove("show");
  void bubble.offsetWidth;
  bubble.classList.add("show");
  coachBubbleTimers[id] = setTimeout(() => {
    bubble.classList.remove("show");
    bubble.hidden = true;
  }, 5500);
}
document.addEventListener("upkeep:request-room-coach-dialogue", event => {
  if (!window.UpkeepRoomCoach) return;
  event.detail.handled = true;
  hideCoachBubbles();
  window.UpkeepRoomCoach.talk(randomCoachLine());
});

// reactSrc/restoreSrc are only passed for the hero figure (it has real
// sprite frames to swap to); the small face badges just get the CSS wobble
// below with no frame change.
const coachReactTimers = {};
function triggerCoachTalk(faceId, bubbleId, reactSrc, restoreSrc) {
  const face = document.getElementById(faceId);
  if (face) {
    face.classList.remove("coach-talking");
    void face.offsetWidth;
    face.classList.add("coach-talking");
    // Alternate mouth frames instead of holding a single static reaction.
    // Keep the hero's artwork from the same sprite renderer as Settings.
    if (reactSrc) {
      const img = face.querySelector("img");
      if (img) {
        const existing = coachReactTimers[faceId];
        if (existing) { clearInterval(existing.interval); clearTimeout(existing.timeout); }
        let mouthOpen = true;
        img.src = reactSrc;
        const interval = setInterval(() => {
          if (!img.isConnected) { clearInterval(interval); return; }
          mouthOpen = !mouthOpen;
          img.src = mouthOpen ? reactSrc : restoreSrc;
        }, 190);
        const timeout = setTimeout(() => {
          clearInterval(interval);
          if (img.isConnected) img.src = restoreSrc;
          delete coachReactTimers[faceId];
        }, 1700);
        coachReactTimers[faceId] = { interval, timeout };
      }
    }
  }
  const line = randomCoachLine();
  showCoachBubble(bubbleId, line);
  // showCoachBubble already synchronizes this line with the room scene.
}
document.getElementById("sidebar-avatar-btn")?.addEventListener("click", () => triggerCoachTalk("sidebar-avatar", "coach-bubble"));
document.getElementById("sidebar-avatar-btn-mobile")?.addEventListener("click", () => triggerCoachTalk("sidebar-avatar-mobile", "coach-bubble-mobile"));

let onboardingCoachAvatar = "atlas";
const onboardingAvatarPickerEl = document.getElementById("onboarding-avatar-picker");
function drawOnboardingAvatarPicker() {
  renderAvatarPicker(onboardingAvatarPickerEl, onboardingCoachAvatar, (id) => {
    onboardingCoachAvatar = id;
    drawOnboardingAvatarPicker();
  });
}
drawOnboardingAvatarPicker();

const settingsAvatarPickerEl = document.getElementById("settings-avatar-picker");
function drawSettingsAvatarPicker() {
  renderAvatarPicker(settingsAvatarPickerEl, goals.coachAvatar || "atlas", async (id) => {
    if (!currentUid) return;
    await setDoc(doc(db, "users", currentUid, "meta", "goals"), { coachAvatar: id }, { merge: true });
  });
}

let onboardingDays = DEFAULT_DAY_PATTERN[3];
const onboardingForm = document.getElementById("onboarding-form");
const onboardingDaysEl = document.getElementById("onboarding-days");

function drawOnboardingDays() {
  renderDayChips(onboardingDaysEl, onboardingDays, (next) => { onboardingDays = next; drawOnboardingDays(); });
}
drawOnboardingDays();

onboardingForm.daysPerWeek.addEventListener("input", (e) => {
  const n = Math.min(6, Math.max(1, Number(e.target.value) || 1));
  onboardingDays = DEFAULT_DAY_PATTERN[n];
  drawOnboardingDays();
});

function renderOnboardingReview(newSplit, goalType, dailyGoals) {
  const el = document.getElementById("onboarding-review-content");
  const dayList = newSplit.days
    .map((day) => {
      const names = day.slots
        .map((s) => {
          const muscleLabel = s.muscleLabel || MUSCLE_LABEL_BY_SLOT[s.label] || s.label;
          return `${muscleLabel}: ${exerciseById.get(s.defaultId)?.name || "—"}`;
        })
        .join(", ");
      return `<li><strong>${day.dayType}:</strong> ${names}</li>`;
    })
    .join("");
  el.innerHTML = `
    <p><strong>${newSplit.name}</strong> — ${newSplit.daysPerWeek} day${newSplit.daysPerWeek === 1 ? "" : "s"}/week, goal: ${GOAL_LABELS[goalType] || goalType}</p>
    <ul>${dayList}</ul>
    <p><strong>Daily goals (computed, editable in Goals):</strong></p>
    <ul>
      <li>${dailyGoals.calorieGoal} kcal</li>
      <li>${dailyGoals.proteinGoal}g protein</li>
      <li>${dailyGoals.waterGoal}ml water</li>
      <li>${dailyGoals.stepsGoal} steps</li>
    </ul>
  `;
}

onboardingForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!currentUid || !onboardingDays.length) return;
  const data = new FormData(onboardingForm);

  const startWeightLb = Number(data.get("startWeightLb"));
  const goalType = data.get("goalType");
  const activityLevel = data.get("activityLevel");
  const onboardingProfile = {
    age: Number(data.get("age")),
    sex: data.get("sex"),
    heightIn: Number(data.get("heightIn")),
    startWeightLb
  };

  await setDoc(doc(db, "users", currentUid, "profile", "me"), {
    ...onboardingProfile,
    createdAt: Timestamp.now(),
    updatedAt: Timestamp.now()
  });

  const dailyGoals = computeDailyGoals(onboardingProfile, goalType, activityLevel, startWeightLb);

  await setDoc(doc(db, "users", currentUid, "meta", "goals"), {
    goalType,
    activityLevel,
    daysPerWeek: onboardingDays.length,
    preferredDays: onboardingDays,
    coachAvatar: onboardingCoachAvatar,
    theme: currentTheme(),
    ...dailyGoals
  }, { merge: true });

  const newSplit = await rebuildSplit(onboardingDays.length);
  await addEntry("weight", { lb: startWeightLb });

  showingOnboardingReview = true;
  onboardingForm.hidden = true;
  document.getElementById("onboarding-review").hidden = false;
  renderOnboardingReview(newSplit, goalType, dailyGoals);
  updateScreenVisibility();
});

document.getElementById("onboarding-continue-btn").addEventListener("click", () => {
  showingOnboardingReview = false;
  updateScreenVisibility();
});

// ---------------------------------------------------------------------
// Firestore subscriptions (live sync across devices)
// ---------------------------------------------------------------------
function subscribeAll(uid) {
  teardownSubscriptions();

  const entriesQuery = query(collection(db, "users", uid, "entries"), orderBy("createdAt", "desc"), limit(200));
  unsubEntries = onSnapshot(entriesQuery, (snap) => {
    entries = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    renderDashboard();
    renderTodayEntries();
    renderFoodEntries();
    renderVitaminChips();
    renderGymCardioEntries();
  });

  const goalsRef = doc(db, "users", uid, "meta", "goals");
  unsubGoals = onSnapshot(goalsRef, (snap) => {
    goals = snap.exists() ? snap.data() : {};
    // Cross-device theme sync: the account's stored choice wins over
    // whatever this device had locally (OS preference or an older local
    // toggle), same live-sync mechanism as coachAvatar/preferredDays below.
    // Compare against the DOM attribute, not currentTheme() -- localStorage
    // is shared across same-origin tabs, so another tab's write can make
    // currentTheme() already match goals.theme while THIS tab's own
    // document still shows the stale theme, and the guard would then wrongly
    // skip applying it here. setTheme() is idempotent, so just call it.
    if ((goals.theme === "light" || goals.theme === "dark") &&
        goals.theme !== document.documentElement.getAttribute("data-theme")) {
      setTheme(goals.theme);
    }
    fillGoalsForm();
    renderDashboard();
    renderVitaminChips();
    maybeRebuildStaleSplit();
    drawSettingsAvatarPicker();
    renderCoachAvatarBadges();
  });

  const coachQuery = query(collection(db, "users", uid, "coachNotes"), orderBy("createdAt", "desc"), limit(20));
  unsubCoach = onSnapshot(coachQuery, (snap) => {
    coachNotes = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    renderCoachNotes();
    renderCoachReviewBanner();
  });

  const profileRef = doc(db, "users", uid, "profile", "me");
  unsubProfile = onSnapshot(profileRef, (snap) => {
    profile = snap.exists() ? snap.data() : null;
    updateScreenVisibility();
    fillGoalsForm();
    renderCoachReviewBanner();
  });

  const splitRef = doc(db, "users", uid, "split", "current");
  unsubSplit = onSnapshot(splitRef, (snap) => {
    split = snap.exists() ? snap.data() : null;
    // gymDraft caches picks/sets built from whatever `split` was at the time
    // — if availability/equipment changes (or the per-weekday exercise
    // rotation below picks something new) rebuild split/current while the
    // Fitness tab is already open on today's date/dayType, the dateKey/
    // dayType guard in renderGymDayPanel() never notices the *data behind*
    // that dayType changed, so it kept showing stale picks until a reload.
    // Dropping gymDraft here forces the next render to rebuild it from the
    // fresh split (matches the same reset `workoutLogsReady` already does
    // for the equivalent first-load case).
    gymDraft = null;
    renderGym();
    renderDashCalendar(); // the dashboard calendar overlays scheduled gym days too
    maybeRebuildStaleSplit();
    renderWorkoutPlanPanel();
  });

  const workoutsQuery = query(collection(db, "users", uid, "workoutLogs"), orderBy("dateKey", "desc"), limit(200));
  unsubWorkouts = onSnapshot(workoutsQuery, (snap) => {
    workoutLogs = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    // gymDraft gets built (and cached by dateKey+dayType) from whatever's
    // in `workoutLogs` the moment the Gym tab first renders — which can
    // happen before this listener's first delivery. Force exactly one
    // rebuild once real data arrives, so a previously-saved day (extras
    // included) doesn't get permanently masked by an empty draft built
    // from the pre-load state (confirmed via testing: without this, a
    // saved "extra" exercise silently vanished on reload).
    if (!workoutLogsReady) { workoutLogsReady = true; gymDraft = null; }
    renderGym();
    renderDashCalendar();
    renderDashDayPanel();
    renderWorkoutPlanPanel();
    renderTodayEntries(); // Log tab's journal includes the day's gym sets too
  });

  const eventsQuery = query(collection(db, "users", uid, "calendarEvents"), orderBy("dateKey", "desc"), limit(500));
  unsubCalEvents = onSnapshot(eventsQuery, (snap) => {
    calendarEvents = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    renderDashCalendar();
    renderDashDayPanel();
    renderGymCardioEntries();
  });

  const feedsQuery = query(collection(db, "users", uid, "calendarFeeds"), orderBy("createdAt", "asc"));
  unsubCalFeeds = onSnapshot(feedsQuery, (snap) => {
    calendarFeeds = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    renderCalendarFeeds();
  });

  const categoriesRef = doc(db, "users", uid, "meta", "categories");
  unsubCategories = onSnapshot(categoriesRef, (snap) => {
    customCategories = snap.exists() ? snap.data() : {};
  });
}

function teardownSubscriptions() {
  if (unsubEntries) unsubEntries();
  if (unsubGoals) unsubGoals();
  if (unsubCoach) unsubCoach();
  if (unsubProfile) unsubProfile();
  if (unsubSplit) unsubSplit();
  if (unsubWorkouts) unsubWorkouts();
  if (unsubCalEvents) unsubCalEvents();
  if (unsubCalFeeds) unsubCalFeeds();
  if (unsubCategories) unsubCategories();
  entries = [];
  goals = {};
  coachNotes = [];
  profile = null;
  split = null;
  workoutLogs = [];
  workoutLogsReady = false;
  gymDraft = null;
  calendarEvents = [];
  calendarFeeds = [];
  customCategories = {};

  // Reset UI left over from a previous account in this same browser tab
  // (shared devices, multiple people signing in/out) so nothing stale
  // lingers for the next person who signs in.
  showingOnboardingReview = false;
  document.getElementById("onboarding-form").hidden = false;
  document.getElementById("onboarding-review").hidden = true;
  onboardingCoachAvatar = "atlas";
  drawOnboardingAvatarPicker();
  drawSettingsAvatarPicker();
  renderCoachAvatarBadges();
  resetDeleteAccountUi();
  loadDietPicks();
  renderDietSuggestions();
  renderDashboard();
  renderTodayEntries();
  renderFoodEntries();
  renderVitaminChips();
  renderGym();
  fillGoalsForm();
  renderCoachNotes();
  renderCoachReviewBanner();
  renderDashCalendar();
  renderCalendarFeeds();
  syncLogDatePickers();
}

async function addEntry(type, fields, dateKeyOverride) {
  if (!currentUid) return;
  await addDoc(collection(db, "users", currentUid, "entries"), {
    type,
    ...fields,
    dateKey: dateKeyOverride || selectedDateKey || todayKey(),
    createdAt: Timestamp.now()
  });
}

async function removeEntry(id) {
  if (!currentUid) return;
  await deleteDoc(doc(db, "users", currentUid, "entries", id));
}

// ---------------------------------------------------------------------
// Tabs
// ---------------------------------------------------------------------
// Nav items exist twice (desktop sidebar + mobile bottom nav/more sheet),
// both tagged with the same data-view — switching one keeps both in sync.
document.querySelectorAll(".tab[data-view]").forEach((btn) => {
  btn.addEventListener("click", () => switchView(btn.dataset.view));
});

document.querySelectorAll(".more-sheet-item[data-view]").forEach((btn) => {
  btn.addEventListener("click", () => {
    switchView(btn.dataset.view);
    closeMoreSheet();
  });
});

document.querySelectorAll("[data-switch-view]").forEach((btn) => {
  btn.addEventListener("click", () => switchView(btn.dataset.switchView));
});

function switchView(view) {
  document.querySelectorAll(".tab[data-view]").forEach((b) => {
    const active = b.dataset.view === view;
    b.classList.toggle("active", active);
    if (active) b.setAttribute("aria-current", "page");
    else b.removeAttribute("aria-current");
  });
  document.querySelectorAll(".view").forEach((v) => v.classList.toggle("active", v.id === `view-${view}`));
}
switchView("dashboard"); // sets aria-current for the view that's already active in the static HTML

const moreSheet = document.getElementById("more-sheet");
const bottomMoreBtn = document.getElementById("bottom-more-btn");
function openMoreSheet() {
  if (!moreSheet) return;
  moreSheet.hidden = false;
  bottomMoreBtn?.setAttribute("aria-expanded", "true");
  moreSheet.querySelector(".more-sheet-item")?.focus();
}
function closeMoreSheet() {
  if (!moreSheet || moreSheet.hidden) return;
  moreSheet.hidden = true;
  bottomMoreBtn?.setAttribute("aria-expanded", "false");
  bottomMoreBtn?.focus();
}
bottomMoreBtn?.addEventListener("click", openMoreSheet);
document.getElementById("more-sheet-close")?.addEventListener("click", closeMoreSheet);
moreSheet?.addEventListener("click", (e) => {
  if (e.target === moreSheet) closeMoreSheet();
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && moreSheet && !moreSheet.hidden) closeMoreSheet();
});

// Theme toggle — mirrors the flash-prevention script in index.html's <head>.
// Lives as an "Appearance" row inside Settings (matching the mockup's
// settings-page list), not a standalone sidebar icon.
function currentTheme() {
  const saved = localStorage.getItem("upkeep-theme");
  if (saved === "light" || saved === "dark") return saved;
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}
function setTheme(theme) {
  document.documentElement.setAttribute("data-theme", theme);
  try {
    localStorage.setItem("upkeep-theme", theme);
  } catch (e) {}
  const subtitle = document.getElementById("theme-toggle-subtitle");
  const iconEl = document.getElementById("theme-toggle-icon");
  if (subtitle) subtitle.textContent = theme === "dark" ? "Dark mode" : "Light mode";
  if (iconEl) iconEl.innerHTML = icon(theme === "dark" ? "moon" : "sun", { size: 18 });
}
// Only the explicit toggle writes to Firestore — applying a theme that just
// arrived FROM a goals snapshot (see subscribeAll's unsubGoals below) must
// not write it right back, or every device would echo the change at every
// other device forever.
function toggleTheme() {
  const next = currentTheme() === "dark" ? "light" : "dark";
  setTheme(next);
  if (currentUid) {
    setDoc(doc(db, "users", currentUid, "meta", "goals"), { theme: next }, { merge: true }).catch(() => {});
  }
}
document.getElementById("theme-toggle-btn")?.addEventListener("click", toggleTheme);
setTheme(currentTheme()); // sync the Settings row's label/icon with whatever the head script already applied
document.querySelectorAll("[data-settings-subview]").forEach((btn) => {
  btn.addEventListener("click", () => {
    const target = btn.dataset.settingsSubview;
    document.querySelectorAll("[data-settings-subview]").forEach((b) => b.classList.toggle("active", b === btn));
    document.querySelectorAll(".settings-subview").forEach((v) => {
      v.classList.toggle("active", v.id === `settings-subview-${target}`);
      v.hidden = v.id !== `settings-subview-${target}`;
    });
  });
});

// Log tab's "Logging for" date picker — a shared selectedDateKey (also
// used by the Dashboard/Gym calendar and the Food tab's day-nav header), so
// picking a past date here and logging something actually backdates it,
// instead of every entry always landing on today. Changing it, or the
// Dashboard calendar, or the Gym tab's stepper, moves everything together.
function syncLogDatePickers() {
  const key = selectedDateKey || todayKey();
  const logInput = document.getElementById("log-log-date");
  if (logInput) logInput.value = key;
}

function setSelectedDate(dateKey) {
  selectedDateKey = dateKey;
  syncLogDatePickers();
  renderDashCalendar();
  renderDashDayPanel();
  renderGym();
  renderTodayEntries();
  renderFoodEntries();
  renderDietSuggestions();
  renderFoodDateHeader();
}

document.getElementById("log-log-date")?.addEventListener("change", (e) => setSelectedDate(e.target.value));
document.getElementById("log-log-date-today")?.addEventListener("click", () => setSelectedDate(todayKey()));

// ---------------------------------------------------------------------
// Dashboard
// ---------------------------------------------------------------------
function timeOfDayGreeting() {
  const hour = new Date().getHours();
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

function renderDashboardHeader() {
  const greetingText = document.getElementById("dash-greeting-text");
  const greetingIcon = document.getElementById("dash-greeting-icon");
  const dateText = document.getElementById("dash-date-text");
  const subtitle = document.getElementById("dash-subtitle");
  const viewingToday = (selectedDateKey || todayKey()) === todayKey();
  const hour = new Date().getHours();
  const shownDate = dateFromKey(selectedDateKey || todayKey());

  if (greetingText) greetingText.textContent = viewingToday ? timeOfDayGreeting() : shownDate.toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" });
  if (greetingIcon) greetingIcon.innerHTML = viewingToday ? icon(hour >= 6 && hour < 19 ? "sun" : "moon", { size: 22 }) : "";
  if (dateText) dateText.textContent = shownDate.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", year: "numeric" });
  if (subtitle) {
    subtitle.innerHTML = viewingToday
      ? "Your daily overview"
      : `<button type="button" class="link-btn" id="dash-day-today">Jump to today</button>`;
  }
  // dash-day-today is rebuilt into subtitle.innerHTML above, so it needs a
  // fresh listener every render; dash-day-prev/next are static elements in
  // index.html wired once below, not here (re-wiring them on every render
  // would stack duplicate listeners).
  document.getElementById("dash-day-today")?.addEventListener("click", () => gymJumpToDate(todayKey()));
}
document.getElementById("dash-day-prev")?.addEventListener("click", () => gymJumpDay(-1));
document.getElementById("dash-day-next")?.addEventListener("click", () => gymJumpDay(1));

// Food tab's day-nav header — same "which day am I logging for" header as
// the Dashboard's, just scoped to the Diet suggestions panel. Replaced the
// old plain "Logging for" date-input row (that row's native date input ran
// off the right edge of the card on mobile Safari and couldn't be reliably
// fixed with CSS alone — see PROJECT_STATE.md).
function renderFoodDateHeader() {
  const headingText = document.getElementById("food-heading-text");
  const dateText = document.getElementById("food-date-text");
  const subtitle = document.getElementById("food-subtitle");
  const viewingToday = (selectedDateKey || todayKey()) === todayKey();
  const shownDate = dateFromKey(selectedDateKey || todayKey());

  if (headingText) headingText.textContent = viewingToday ? "Today" : shownDate.toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" });
  if (dateText) dateText.textContent = shownDate.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", year: "numeric" });
  if (subtitle) {
    subtitle.innerHTML = viewingToday
      ? "Logging for today"
      : `<button type="button" class="link-btn" id="food-day-today">Jump to today</button>`;
  }
  // food-day-today is rebuilt into subtitle.innerHTML above, so it needs a
  // fresh listener every render; food-day-prev/next are static elements in
  // index.html wired once below, not here.
  document.getElementById("food-day-today")?.addEventListener("click", () => gymJumpToDate(todayKey()));
}
document.getElementById("food-day-prev")?.addEventListener("click", () => gymJumpDay(-1));
document.getElementById("food-day-next")?.addEventListener("click", () => gymJumpDay(1));

function renderDashboard() {
  renderDashboardHeader();
  renderFoodDateHeader();

  const today = entriesForSelectedDate();
  const calories = sumByType(today, "food", "calories");
  const protein = sumByType(today, "food", "protein");
  const water = sumByType(today, "water", "ml");
  const steps = sumByType(today, "activity", "steps");
  const sleep = sumByType(today, "sleep", "hours");
  const burned = sumByType(today, "activity", "caloriesBurned") + sumByType(today, "cardio", "caloriesBurned");
  const sleepEntry = entryForSelectedDate("sleep");
  const weightEntry = entryForSelectedDate("weight");
  const activityEntry = entryForSelectedDate("activity");

  const ringStats = [
    { label: "Calories", iconName: "flame", value: calories, goal: goals.calorieGoal, unit: "" },
    { label: "Protein", iconName: "bicep", value: protein, goal: goals.proteinGoal, unit: "g" }
  ];

  const container = document.getElementById("dashboard-stats");
  container.innerHTML = ringStats
    .map((s) => {
      const hasGoal = !!s.goal;
      const pct = hasGoal ? barWidth(s.value, s.goal) : 0;
      const over = hasGoal && s.value > s.goal;
      const valueText = s.displayValue ?? `${s.value}${s.unit}`;
      const goalText = s.displayGoal ?? `${s.goal}${s.unit}`;
      return `
        <div class="stat-card">
          <div class="stat-card-top">
            <span class="stat-card-icon">${icon(s.iconName, { size: 18 })}</span>
            ${hasGoal ? progressRingSvg(pct, { size: 44, stroke: 4 }) : ""}
          </div>
          <div class="stat-card-label">${s.label}</div>
          <div class="stat-card-value">${valueText}${hasGoal ? `<span class="stat-goal"> / ${goalText}</span>` : ""}</div>
          ${hasGoal ? `<div class="bar-track"><div class="bar-fill ${over ? "over" : ""}" style="width:${pct}%"></div></div>` : ""}
        </div>`;
    })
    .join("")
    + (dashboardEditingCard === "water" ? dashboardWaterEditHtml() : dashboardWaterCardHtml(water))
    + (dashboardEditingCard === "steps" ? dashboardStepsEditHtml(activityEntry) : dashboardStepsCardHtml(steps))
    + (dashboardEditingCard === "sleep" ? dashboardSleepEditHtml(sleepEntry) : dashboardSleepCardHtml(sleep))
    + (dashboardEditingCard === "weight" ? dashboardWeightEditHtml(weightEntry) : dashboardWeightCardHtml(weightEntry));

  wireDashboardStatEdits(container);

  const weightLine = document.getElementById("dashboard-weight-line");
  if (weightLine) weightLine.textContent = `${burned} kcal burned`;
  const activityHeading = document.getElementById("dashboard-activity-heading");
  if (activityHeading) activityHeading.textContent = `${selectedDateLabel()}'s activity`;

  renderCoachPreview();
  renderWeeklyActivityChart();
  renderDailyHabits();
  renderDailyStretch();
  renderMealsList();
  renderWorkoutPlanPanel();
}

// Water is unlike Sleep/Weight/Steps: there's no single "the" value for a
// day, it's a running tally from however many times you drank water today
// (quick-add chips, same as the Food tab's own water form, still there
// unchanged — this is "added on the Dashboard as well," not moved away).
// So instead of a Save/Cancel pair that commits one corrected value and
// closes, each chip/Add tap here commits immediately (addEntry, same as
// Food's chips) and the card stays open in edit mode (dashboardEditingCard
// isn't cleared) so you can log a few times in a row without re-tapping —
// only "Done" closes it back to the ring.
function dashboardWaterCardHtml(water) {
  const goal = goals.waterGoal;
  const hasGoal = !!goal;
  const pct = hasGoal ? barWidth(water, goal) : 0;
  const over = hasGoal && water > goal;
  return `
    <button type="button" class="stat-card stat-card-editable" data-edit-card="water">
      <div class="stat-card-top">
        <span class="stat-card-icon">${icon("droplet", { size: 18 })}</span>
        ${hasGoal ? progressRingSvg(pct, { size: 44, stroke: 4 }) : ""}
      </div>
      <div class="stat-card-label">Water</div>
      <div class="stat-card-value">${water}ml${hasGoal ? `<span class="stat-goal"> / ${goal}ml</span>` : ""}</div>
      ${hasGoal ? `<div class="bar-track"><div class="bar-fill ${over ? "over" : ""}" style="width:${pct}%"></div></div>` : ""}
    </button>`;
}

function dashboardWaterEditHtml() {
  return `
    <div class="stat-card stat-card-edit-form" data-edit-form="water">
      <div class="stat-card-label">Water</div>
      <div class="chip-row">
        <button type="button" class="chip-btn" data-dash-quick-ml="250">+250ml</button>
        <button type="button" class="chip-btn" data-dash-quick-ml="500">+500ml</button>
        <button type="button" class="chip-btn" data-dash-quick-ml="750">+750ml</button>
      </div>
      <div class="row" style="margin-top:8px;">
        <input type="number" id="dash-water-input" min="0" placeholder="Amount (ml)" />
        <button type="button" class="btn primary small" id="dash-water-add">Add</button>
      </div>
      <button type="button" class="btn small" id="dash-water-done" style="margin-top:8px;">Done</button>
    </div>`;
}

// Steps/calories-burned are logged together as one "activity" entry
// (matches the data model from when this lived in the Fitness tab's
// Activity form — moved here per Adrian's ask so Steps follows the same
// tap-to-edit pattern as Sleep/Weight instead of a separate-tab form).
function dashboardStepsCardHtml(steps) {
  const goal = goals.stepsGoal;
  const hasGoal = !!goal;
  const pct = hasGoal ? barWidth(steps, goal) : 0;
  const over = hasGoal && steps > goal;
  return `
    <button type="button" class="stat-card stat-card-editable" data-edit-card="steps">
      <div class="stat-card-top">
        <span class="stat-card-icon">${icon("footprints", { size: 18 })}</span>
        ${hasGoal ? progressRingSvg(pct, { size: 44, stroke: 4 }) : ""}
      </div>
      <div class="stat-card-label">Steps</div>
      <div class="stat-card-value">${steps}${hasGoal ? `<span class="stat-goal"> / ${goal}</span>` : ""}</div>
      ${hasGoal ? `<div class="bar-track"><div class="bar-fill ${over ? "over" : ""}" style="width:${pct}%"></div></div>` : ""}
    </button>`;
}

function dashboardStepsEditHtml(existing) {
  return `
    <div class="stat-card stat-card-edit-form" data-edit-form="steps">
      <div class="stat-card-label">Steps</div>
      <label class="small">Steps<input type="number" id="dash-steps-input" min="0" value="${existing?.steps ?? ""}" /></label>
      <label class="small">Calories burned<input type="number" id="dash-steps-calories-input" min="0" value="${existing?.caloriesBurned ?? ""}" /></label>
      <div class="row" style="margin-top:8px;gap:6px;">
        <button type="button" class="btn primary small" id="dash-steps-save">Save</button>
        <button type="button" class="btn small" id="dash-steps-cancel">Cancel</button>
      </div>
    </div>`;
}

function dashboardSleepCardHtml(sleepHours) {
  const goal = goals.sleepGoal || 8;
  const pct = barWidth(sleepHours, goal);
  const over = sleepHours > goal;
  return `
    <button type="button" class="stat-card stat-card-editable" data-edit-card="sleep">
      <div class="stat-card-top">
        <span class="stat-card-icon">${icon("moon", { size: 18 })}</span>
        ${progressRingSvg(pct, { size: 44, stroke: 4 })}
      </div>
      <div class="stat-card-label">Sleep</div>
      <div class="stat-card-value">${formatSleepHours(sleepHours) || "0h"}<span class="stat-goal"> / ${formatSleepHours(goal)}</span></div>
      <div class="bar-track"><div class="bar-fill ${over ? "over" : ""}" style="width:${pct}%"></div></div>
    </button>`;
}

// No progress ring here — unlike Calories/Water/Steps, "closer to goal" for
// weight can mean either up or down depending on the goal, so a single 0-100%
// fill would read backwards for half of all users. Just the number and,
// if set, the target to aim for.
function dashboardWeightCardHtml(weightEntry) {
  const goalText = goals.weightGoal ? `<span class="stat-goal"> / ${goals.weightGoal} lb goal</span>` : "";
  return `
    <button type="button" class="stat-card stat-card-editable" data-edit-card="weight">
      <div class="stat-card-top">
        <span class="stat-card-icon">${icon("scale", { size: 18 })}</span>
      </div>
      <div class="stat-card-label">Weight</div>
      <div class="stat-card-value">${weightEntry ? `${weightEntry.lb} lb` : "Not logged"}${goalText}</div>
    </button>`;
}

function dashboardSleepEditHtml(existing) {
  return `
    <div class="stat-card stat-card-edit-form" data-edit-form="sleep">
      <div class="stat-card-label">Sleep</div>
      <label class="small">Bedtime<input type="time" id="dash-sleep-bedtime" value="${existing?.bedtime || ""}" /></label>
      <label class="small">Wake time<input type="time" id="dash-sleep-wake" value="${existing?.wake || ""}" /></label>
      <div class="row" style="margin-top:8px;gap:6px;">
        <button type="button" class="btn primary small" id="dash-sleep-save">Save</button>
        <button type="button" class="btn small" id="dash-sleep-cancel">Cancel</button>
      </div>
    </div>`;
}

function dashboardWeightEditHtml(existing) {
  return `
    <div class="stat-card stat-card-edit-form" data-edit-form="weight">
      <div class="stat-card-label">Weight</div>
      <label class="small">Weight (lb)<input type="number" id="dash-weight-input" min="0" step="0.1" value="${existing?.lb ?? ""}" /></label>
      <div class="row" style="margin-top:8px;gap:6px;">
        <button type="button" class="btn primary small" id="dash-weight-save">Save</button>
        <button type="button" class="btn small" id="dash-weight-cancel">Cancel</button>
      </div>
    </div>`;
}

// Sleep/Weight/Steps only ever have at most one entry per day (see
// entryForSelectedDate), so "editing" an already-logged day means delete the
// old entry and add the corrected one — there's no updateEntry() in this
// codebase, only addEntry()/removeEntry() (see CLAUDE.md/PROJECT_STATE.md).
function wireDashboardStatEdits(container) {
  container.querySelectorAll("[data-edit-card]").forEach((cardEl) => {
    cardEl.addEventListener("click", () => {
      dashboardEditingCard = cardEl.dataset.editCard;
      renderDashboard();
    });
  });

  const waterForm = container.querySelector('[data-edit-form="water"]');
  if (waterForm) {
    waterForm.querySelectorAll("[data-dash-quick-ml]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        await addEntry("water", { ml: Number(btn.dataset.dashQuickMl) });
        renderDashboard(); // dashboardEditingCard stays "water", so this re-opens in edit mode for another quick-add
      });
    });
    document.getElementById("dash-water-add").addEventListener("click", async () => {
      const ml = Number(document.getElementById("dash-water-input").value);
      if (!ml) return;
      await addEntry("water", { ml });
      renderDashboard();
    });
    document.getElementById("dash-water-done").addEventListener("click", () => {
      dashboardEditingCard = null;
      renderDashboard();
    });
  }

  if (container.querySelector('[data-edit-form="steps"]')) {
    document.getElementById("dash-steps-cancel").addEventListener("click", () => {
      dashboardEditingCard = null;
      renderDashboard();
    });
    document.getElementById("dash-steps-save").addEventListener("click", async () => {
      const steps = document.getElementById("dash-steps-input").value;
      const caloriesBurned = document.getElementById("dash-steps-calories-input").value;
      if (!steps && !caloriesBurned) return;
      const dateKey = selectedDateKey || todayKey();
      const fields = {};
      if (steps !== "") fields.steps = Number(steps);
      if (caloriesBurned !== "") fields.caloriesBurned = Number(caloriesBurned);
      const existing = entryForSelectedDate("activity");
      if (existing) await removeEntry(existing.id);
      await addEntry("activity", fields, dateKey);
      dashboardEditingCard = null;
      renderDashboard();
    });
  }

  if (container.querySelector('[data-edit-form="sleep"]')) {
    document.getElementById("dash-sleep-cancel").addEventListener("click", () => {
      dashboardEditingCard = null;
      renderDashboard();
    });
    document.getElementById("dash-sleep-save").addEventListener("click", async () => {
      const bedtime = document.getElementById("dash-sleep-bedtime").value;
      const wake = document.getElementById("dash-sleep-wake").value;
      if (!bedtime || !wake) return;
      const wakeDateKey = selectedDateKey || todayKey();
      const hours = sleepDurationHours(bedtime, wake, wakeDateKey);
      const existing = entryForSelectedDate("sleep");
      if (existing) await removeEntry(existing.id);
      await addEntry("sleep", { bedtime, wake, hours }, wakeDateKey);
      dashboardEditingCard = null;
      renderDashboard();
    });
  }

  if (container.querySelector('[data-edit-form="weight"]')) {
    document.getElementById("dash-weight-cancel").addEventListener("click", () => {
      dashboardEditingCard = null;
      renderDashboard();
    });
    document.getElementById("dash-weight-save").addEventListener("click", async () => {
      const lb = Number(document.getElementById("dash-weight-input").value);
      if (!lb) return;
      const dateKey = selectedDateKey || todayKey();
      const existing = entryForSelectedDate("weight");
      if (existing) await removeEntry(existing.id);
      await addEntry("weight", { lb }, dateKey);
      dashboardEditingCard = null;
      renderDashboard();
    });
  }
}

async function applyCalorieChange(delta) {
  if (!currentUid) return;
  const current = goals.calorieGoal || 0;
  await setDoc(doc(db, "users", currentUid, "meta", "goals"), { calorieGoal: current + delta }, { merge: true });
}

function wireApplyButtons(container) {
  container.querySelectorAll("[data-apply-calorie]").forEach((btn) => {
    btn.addEventListener("click", () => {
      applyCalorieChange(Number(btn.dataset.applyCalorie));
      btn.textContent = "Applied";
      btn.disabled = true;
    });
  });
}

function renderCoachPreview() {
  const el = document.getElementById("dashboard-coach-preview");
  if (!coachNotes.length) {
    el.innerHTML = `<p class="subtle">No coach note yet — your first one shows up here once your coach has reviewed a week of activity.</p>`;
    return;
  }
  el.innerHTML = coachNoteCardHtml(coachNotes[0], { open: false });
  wireApplyButtons(el);
}

function renderWorkoutPlanPanel() {
  const el = document.getElementById("dashboard-workout-plan");
  if (!el) return;
  const dateKey = selectedDateKey || todayKey();
  const scheduled = scheduledDayTypeFor(dateKey);
  const loggedThatDay = workoutLogs.some((w) => w.dateKey === dateKey);
  const subtitle = !scheduled
    ? "Rest day"
    : `${scheduled.dayType}${loggedThatDay ? " · Logged" : ""}`;
  el.innerHTML = `
    <span class="workout-plan-icon">${icon("dumbbell", { size: 18 })}</span>
    <span class="workout-plan-text">
      <span class="panel-title">Workout plan</span>
      <span class="subtle small">${subtitle}</span>
    </span>
    <span class="tab-icon">${icon("chevron-right", { size: 18 })}</span>
  `;
}

// Folds water/steps/supplements into the single "Daily habits" checklist the
// mockup shows — the underlying data (entries + goals.vitaminsList) and the
// toggling itself still live on the Log tab; this is a read-only summary.
function renderDailyHabits() {
  const el = document.getElementById("dashboard-habits");
  if (!el) return;
  const today = entriesForSelectedDate();
  const water = sumByType(today, "water", "ml");
  const steps = sumByType(today, "activity", "steps");
  const vitaminsList = goals.vitaminsList || [];
  const vitaminsTaken = today.filter((e) => e.type === "vitamin").length;
  const sleep = sumByType(today, "sleep", "hours");
  const sleepGoal = goals.sleepGoal || 8;
  const stretchesTaken = today.filter((e) => e.type === "stretch").length;

  const rows = [
    {
      iconName: "droplet",
      label: "Water",
      detail: `${(water / 1000).toFixed(1)} / ${goals.waterGoal ? (goals.waterGoal / 1000).toFixed(1) : "—"} L`,
      met: !!goals.waterGoal && water >= goals.waterGoal,
      action: "open-water" // logged right on the Dashboard's own stat card now too, not just the Food tab
    },
    {
      iconName: "pill",
      label: "Supplements",
      detail: vitaminsList.length ? `${vitaminsTaken} / ${vitaminsList.length}` : "none set up",
      met: vitaminsList.length > 0 && vitaminsTaken >= vitaminsList.length,
      action: "open-vitamins" // logged right on the Dashboard now, not the Log tab
    },
    {
      iconName: "footprints",
      label: "Steps",
      detail: `${steps.toLocaleString()} / ${goals.stepsGoal ? goals.stepsGoal.toLocaleString() : "—"}`,
      met: !!goals.stepsGoal && steps >= goals.stepsGoal,
      action: "open-steps" // logged right on the Dashboard's own stat card now, not the Fitness tab
    },
    {
      iconName: "moon",
      label: "Sleep",
      detail: `${formatSleepHours(sleep) || "0h"} / ${formatSleepHours(sleepGoal)}`,
      met: sleep >= sleepGoal,
      action: "open-sleep" // Sleep is logged right on the Dashboard's own stat card now, not the Log tab
    },
    {
      iconName: "lotus",
      label: "Stretching",
      detail: `${stretchesTaken} / ${DAILY_STRETCH_ROUTINE.length}`,
      met: stretchesTaken >= DAILY_STRETCH_ROUTINE.length,
      action: "open-stretch" // managed right here on the Dashboard, not the Log tab
    }
  ];

  el.innerHTML = rows
    .map(
      (r) => `
      <button type="button" class="habit-row${r.met ? " met" : ""}" ${r.action ? `data-habit-action="${r.action}"` : `data-switch-view="${r.switchView}"`}>
        <span class="habit-row-icon">${icon(r.iconName, { size: 16 })}</span>
        <span class="habit-row-text">${r.label}<span class="subtle">${r.detail}</span></span>
        <span class="habit-row-check">${icon("check-circle", { size: 18 })}</span>
      </button>`
    )
    .join("");
  el.querySelector('[data-habit-action="open-stretch"]')?.addEventListener("click", () => {
    dailyStretchOpen = true;
    switchView("gym");
    const panel = document.getElementById("fitness-stretch");
    panel.querySelector("details")?.setAttribute("open", "");
    panel.scrollIntoView({ behavior: "smooth", block: "center" });
  });
  el.querySelector('[data-habit-action="open-water"]')?.addEventListener("click", () => {
    dashboardEditingCard = "water";
    renderDashboard();
    document.getElementById("dashboard-stats")?.scrollIntoView({ behavior: "smooth", block: "center" });
  });
  el.querySelector('[data-habit-action="open-steps"]')?.addEventListener("click", () => {
    dashboardEditingCard = "steps";
    renderDashboard();
    document.getElementById("dashboard-stats")?.scrollIntoView({ behavior: "smooth", block: "center" });
  });
  el.querySelector('[data-habit-action="open-sleep"]')?.addEventListener("click", () => {
    dashboardEditingCard = "sleep";
    renderDashboard();
    document.getElementById("dashboard-stats")?.scrollIntoView({ behavior: "smooth", block: "center" });
  });
  el.querySelector('[data-habit-action="open-vitamins"]')?.addEventListener("click", () => {
    document.getElementById("dashboard-vitamins-panel")?.scrollIntoView({ behavior: "smooth", block: "center" });
  });
  // Rebuilt via innerHTML above, so any [data-switch-view] rows need their
  // own listener here — the app-wide one-time querySelectorAll (wired at
  // script load, before this ever renders) never sees these.
  el.querySelectorAll("[data-switch-view]").forEach((btn) => {
    btn.addEventListener("click", () => switchView(btn.dataset.switchView));
  });
}

function renderMealsList() {
  const el = document.getElementById("dashboard-meals");
  if (!el) return;
  const meals = entriesForSelectedDate().filter((e) => e.type === "food");
  if (!meals.length) {
    el.innerHTML = `<p class="subtle small">Nothing logged yet${selectedDateKey && selectedDateKey !== todayKey() ? "" : " today"}.</p>`;
    return;
  }
  el.innerHTML = meals
    .map(
      (m) => `
      <button type="button" class="meal-item" data-switch-view="food">
        <span class="meal-icon">${icon("utensils", { size: 16 })}</span>
        <span class="meal-text">${m.name}<span class="subtle">${m.calories || 0} cal &middot; ${m.protein || 0}g protein</span></span>
        <span class="tab-icon">${icon("chevron-right", { size: 16 })}</span>
      </button>`
    )
    .join("");
  el.querySelectorAll("[data-switch-view]").forEach((btn) => {
    btn.addEventListener("click", () => switchView(btn.dataset.switchView));
  });
}

// ---------------------------------------------------------------------
// "This week" chart (Dashboard) — calories logged per day for the last 7
// days against the daily calorie goal. Plain inline SVG, no chart library
// (deliberately deferred adding one — see PROJECT_STATE.md): one bar per
// day is all this needs, and a hand-built bar chart keeps the "no build
// step" constraint intact. Single series, so no legend — the goal dashed
// line and the panel title carry what each mark means.
// ---------------------------------------------------------------------
function last7DateKeys() {
  const t = new Date();
  const out = [];
  for (let i = 6; i >= 0; i--) {
    out.push(todayKey(new Date(t.getFullYear(), t.getMonth(), t.getDate() - i)));
  }
  return out;
}

function weeklyCaloriesChartSvg(dateKeys, valuesByKey, goal) {
  const width = 700;
  const height = 200;
  const chartTop = 14;
  const chartBottom = 150;
  const chartHeight = chartBottom - chartTop;
  const barWidth = 56;
  const gap = (width - barWidth * dateKeys.length) / (dateKeys.length + 1);

  const values = dateKeys.map((k) => valuesByKey[k] || 0);
  const max = Math.max(goal || 0, ...values, 1) * 1.15;
  const todayK = todayKey();

  const bars = dateKeys
    .map((key, i) => {
      const value = values[i];
      const x = gap + i * (barWidth + gap);
      const barHeight = (value / max) * chartHeight;
      const y = chartBottom - barHeight;
      const isToday = key === todayK;
      const over = !!goal && value > goal;
      const color = over ? "var(--danger)" : "var(--accent)";
      const dayLabel = WEEKDAY_LABELS[weekdayOf(key)];
      const valueLabel = isToday && value > 0
        ? `<text x="${x + barWidth / 2}" y="${y - 6}" text-anchor="middle" font-size="12" fill="var(--text)">${value}</text>`
        : "";
      return `
        <g>
          <rect x="${x}" y="${y}" width="${barWidth}" height="${Math.max(barHeight, value > 0 ? 2 : 0)}" rx="4" fill="${color}">
            <title>${dateFromKey(key).toLocaleDateString(undefined, { weekday: "long" })}: ${value} kcal${over ? " (over goal)" : ""}</title>
          </rect>
          ${valueLabel}
          <text x="${x + barWidth / 2}" y="172" text-anchor="middle" font-size="12" fill="${isToday ? "var(--text)" : "var(--subtle)"}" font-weight="${isToday ? "700" : "400"}">${dayLabel}</text>
        </g>`;
    })
    .join("");

  const goalLine = goal
    ? `<line x1="0" y1="${chartBottom - (goal / max) * chartHeight}" x2="${width}" y2="${chartBottom - (goal / max) * chartHeight}" stroke="var(--subtle)" stroke-width="1.5" stroke-dasharray="5 4"/>`
    : "";

  const summary = dateKeys.map((k, i) => `${WEEKDAY_LABELS[weekdayOf(k)]} ${values[i]}`).join(", ");
  const ariaLabel = `Calories per day, this week: ${summary}.${goal ? ` Goal ${goal} kcal per day.` : ""}`;

  return `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="${ariaLabel}" style="width:100%; height:auto; display:block;">
    <line x1="0" y1="${chartBottom}" x2="${width}" y2="${chartBottom}" stroke="var(--panel-border)" stroke-width="1"/>
    ${goalLine}
    ${bars}
  </svg>`;
}

function renderWeeklyActivityChart() {
  const el = document.getElementById("dashboard-activity-chart");
  if (!el) return;
  const dateKeys = last7DateKeys();
  const valuesByKey = {};
  for (const key of dateKeys) {
    valuesByKey[key] = sumByType(entries.filter((e) => e.dateKey === key), "food", "calories");
  }
  el.innerHTML = weeklyCaloriesChartSvg(dateKeys, valuesByKey, goals.calorieGoal);
}

// ---------------------------------------------------------------------
// Everything calendar (Dashboard) — manual events the user adds directly,
// plus events pulled in from imported iCal/webcal feeds (Google/Outlook/
// Apple all export one from their sharing settings). The gym tab keeps its
// own calendar for logging sets (unchanged); this one additionally overlays
// scheduled/logged gym days as a read-only entry so it's the one place to
// see everything going on, per Adrian's ask.
//
// No backend: an imported feed is fetched through a public CORS relay
// (api.allorigins.win) since calendar providers don't set CORS headers for
// arbitrary browser fetches — this is a real third-party dependency (could
// go down or rate-limit) and the feed URL is sent to it on every sync, not
// just to Firestore. One-way (reads events in, never writes back to the
// source calendar). RRULE (recurring events) isn't expanded — a recurring
// event shows only its first occurrence, flagged "(recurring)" in the UI
// rather than silently wrong. See calendar.js for the actual parsing.
// ---------------------------------------------------------------------
// Free public CORS relays are individually flaky (seen both real outages
// and relays that return a non-2xx status code while still delivering a
// perfectly good body) — tried in order, first one whose response actually
// looks like an ICS file wins, rather than trusting any single relay or its
// HTTP status code alone. corsfix.com confirmed working (tested live against
// a real Canvas feed) and listed first; the rest are fallbacks in case it's
// ever down or rate-limited (60 req/10min on its free tier) — note it wants
// the target URL appended raw, not percent-encoded, unlike the others.
const CORS_RELAYS = [
  (url) => `https://proxy.corsfix.com/?${url}`,
  (url) => `https://api.allorigins.win/raw?url=${encodeURIComponent(url)}`,
  (url) => `https://cors.eu.org/${url}`,
  (url) => `https://api.codetabs.com/v1/proxy?quest=${encodeURIComponent(url)}`
];

async function fetchViaCorsRelay(url) {
  const errors = [];
  for (const buildRelayUrl of CORS_RELAYS) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    try {
      const res = await fetch(buildRelayUrl(url), { signal: controller.signal });
      const text = await res.text();
      if (text.includes("BEGIN:VCALENDAR")) return text;
      errors.push(`relay returned no calendar data (HTTP ${res.status})`);
    } catch (err) {
      errors.push(String(err.message || err));
    } finally {
      clearTimeout(timeout);
    }
  }
  throw new Error(`all calendar relays failed — ${errors.join("; ")}`);
}

function gymEventForDate(dateKey) {
  const existing = logForDate(dateKey);
  const scheduled = scheduledDayTypeFor(dateKey);
  const dayType = existing?.dayType || scheduled?.dayType;
  if (!dayType) return null;
  return {
    id: `gym-${dateKey}`,
    title: `Gym: ${dayType}`,
    color: GYM_EVENT_COLOR,
    allDay: true,
    dateKey,
    endDateKey: dateKey,
    gym: true,
    logged: !!existing
  };
}

function manualEventsForDate(dateKey) {
  return calendarEvents.filter((e) => occursOnDate(e, dateKey));
}

function allEventsForDate(dateKey) {
  const gymEvent = gymEventForDate(dateKey);
  const manual = manualEventsForDate(dateKey)
    .slice()
    .sort((a, b) => (a.allDay === b.allDay ? (a.startTime || "").localeCompare(b.startTime || "") : a.allDay ? -1 : 1));
  return gymEvent ? [gymEvent, ...manual] : manual;
}

function renderDashCalendar() {
  const weekdaysEl = document.getElementById("ecal-weekdays");
  const daysEl = document.getElementById("ecal-days");
  const label = document.getElementById("ecal-month-label");
  if (!weekdaysEl) return;

  weekdaysEl.innerHTML = WEEKDAY_LABELS.map((l) => `<div class="cal-weekday">${l}</div>`).join("");
  label.textContent = calViewDate.toLocaleDateString(undefined, { month: "long", year: "numeric" });

  const year = calViewDate.getFullYear();
  const month = calViewDate.getMonth();
  const firstWeekday = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const today = todayKey();

  let html = "";
  for (let i = 0; i < firstWeekday; i++) html += `<div class="cal-day empty"></div>`;
  for (let day = 1; day <= daysInMonth; day++) {
    const dateKey = `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    const dayEvents = allEventsForDate(dateKey);
    const classes = ["cal-day"];
    if (dateKey < today) classes.push("past");
    if (dateKey === today) classes.push("today");
    if (dateKey === selectedDateKey) classes.push("selected");
    const dots = [...new Set(dayEvents.map((e) => e.color || DEFAULT_EVENT_COLOR))]
      .slice(0, 4)
      .map((c) => `<span class="cal-dot" style="background:${c}"></span>`)
      .join("");
    html += `<button type="button" class="${classes.join(" ")}" data-date="${dateKey}">${day}<span class="cal-dots">${dots}</span></button>`;
  }
  daysEl.innerHTML = html;

  daysEl.querySelectorAll("[data-date]").forEach((btn) => {
    btn.addEventListener("click", () => setSelectedDate(btn.dataset.date));
  });
}

// A category tags what an event *is*, not just how it looks. "Cardio" is
// the one that currently does something beyond labeling — it surfaces an
// upcoming-cardio reminder in the Gym tab (see upcomingCardioEvents), so
// adding a run to the calendar makes the rest of the app aware of it.
// Every built-in category already has a sensible color, so picking one sets
// the event's color automatically — the manual color picker only shows up
// for "Other," where there's no sensible default to assume.
const DEFAULT_CATEGORY_COLORS = {
  General: DEFAULT_EVENT_COLOR,
  Workout: "#4f8ef7",
  Cardio: "#00b8a9",
  Appointment: "#f2994a",
  Work: "#8d6e63",
  Holiday: "#e0a030",
  Birthday: "#ff5c9e"
};
const EVENT_CATEGORIES = [...Object.keys(DEFAULT_CATEGORY_COLORS), "Other"];
const ADD_CATEGORY_VALUE = "__add_new__";

// User-defined categories beyond the built-in list, each with its own
// color chosen once at creation time (not re-picked per event, same as the
// built-ins) — users/{uid}/meta/categories, {"Name": "#hex", ...}.
let customCategories = {};

function categoryColor(category) {
  return DEFAULT_CATEGORY_COLORS[category] || customCategories[category] || DEFAULT_EVENT_COLOR;
}

function eventFormHtml(prefix, ev = {}) {
  const dateKey = ev.dateKey || selectedDateKey || todayKey();
  return `
    <form class="log-form" id="${prefix}-form" data-id="${ev.id || ""}">
      <input type="text" name="title" placeholder="Event title" value="${ev.title ? ev.title.replace(/"/g, "&quot;") : ""}" required />
      <div class="row">
        <label class="small grow">Starts
          <input type="date" name="dateKey" value="${dateKey}" required />
        </label>
        <label class="small grow">Ends
          <input type="date" name="endDateKey" value="${ev.endDateKey || dateKey}" required />
        </label>
      </div>
      <label class="small"><input type="checkbox" name="allDay" ${ev.allDay !== false && !ev.startTime ? "checked" : ""} /> All day</label>
      <div class="row" data-time-row ${ev.allDay !== false && !ev.startTime ? "hidden" : ""}>
        <label class="small grow">Start time
          <input type="time" name="startTime" value="${ev.startTime || ""}" />
        </label>
        <label class="small grow">End time
          <input type="time" name="endTime" value="${ev.endTime || ""}" />
        </label>
      </div>
      <div class="row">
        <label class="small grow">Category
          <select name="category">
            ${EVENT_CATEGORIES.filter((c) => c !== "Other")
              .map((c) => `<option value="${c}" ${ev.category === c ? "selected" : ""}>${c}</option>`)
              .join("")}
            ${Object.keys(customCategories)
              .map((c) => `<option value="${c}" ${ev.category === c ? "selected" : ""}>${c}</option>`)
              .join("")}
            <option value="Other" ${ev.category === "Other" ? "selected" : ""}>Other</option>
            <option value="${ADD_CATEGORY_VALUE}">+ Add new category…</option>
          </select>
        </label>
        <label class="small" data-event-color-row ${(ev.category || "General") !== "Other" ? "hidden" : ""}>Color
          <input type="color" name="color" value="${ev.color || categoryColor(ev.category) || DEFAULT_EVENT_COLOR}" />
        </label>
      </div>
      <div class="row" data-new-category-row hidden>
        <input type="text" data-new-category-name placeholder="New category name" class="grow" />
        <input type="color" data-new-category-color value="${DEFAULT_EVENT_COLOR}" />
        <button type="button" class="btn ghost small" data-save-category>Save category</button>
      </div>
      <input type="text" name="notes" placeholder="Notes (optional)" value="${ev.notes ? ev.notes.replace(/"/g, "&quot;") : ""}" />
      ${ev.category === "Cardio" || !ev.id ? `<p class="subtle small">Tagging this "Cardio" makes it show up as an upcoming reminder in the Fitness tab.</p>` : ""}
      ${ev.id ? "" : `
        <label class="small">Repeats
          <select name="repeat">
            <option value="none">Does not repeat</option>
            <option value="daily">Every day</option>
            <option value="weekday">Every weekday (Mon–Fri)</option>
            <option value="weekend">Every weekend (Sat–Sun)</option>
            <option value="weekly">Weekly, same day</option>
            <option value="monthly">Monthly, same date</option>
            <option value="yearly">Yearly, same date (birthdays, holidays)</option>
          </select>
        </label>
        <label class="small" data-repeat-until-row hidden>
          <input type="checkbox" name="repeatForever" /> Repeat forever (no end date)
        </label>
        <label class="small" data-repeat-until-date-row hidden>Repeat until
          <input type="date" name="repeatUntil" />
        </label>`}
      <div class="row">
        <button type="submit" class="btn primary small">${ev.id ? "Save" : "Add event"}</button>
        ${ev.id ? `<button type="button" class="btn ghost small" data-cancel-edit>Cancel</button>` : ""}
      </div>
    </form>`;
}

function wireEventForm(prefix, container) {
  const form = container.querySelector(`#${prefix}-form`);
  if (!form) return;
  form.querySelector('[name="allDay"]').addEventListener("change", (e) => {
    form.querySelector("[data-time-row]").hidden = e.target.checked;
  });
  const cancelBtn = form.querySelector("[data-cancel-edit]");
  if (cancelBtn) cancelBtn.addEventListener("click", () => { editingEventId = null; renderDashDayPanel(); });

  const repeatSelect = form.querySelector('[name="repeat"]');
  if (repeatSelect) {
    const foreverRow = form.querySelector("[data-repeat-until-row]");
    const untilDateRow = form.querySelector("[data-repeat-until-date-row]");
    repeatSelect.addEventListener("change", (e) => {
      const repeating = e.target.value !== "none";
      foreverRow.hidden = !repeating;
      untilDateRow.hidden = !repeating || form.repeatForever.checked;
      if (repeating && !form.repeatUntil.value) {
        // Default "until" to 3 months out so a weekly work shift doesn't
        // need the end date typed by hand every time.
        const start = new Date(form.dateKey.value);
        form.repeatUntil.value = todayKey(new Date(start.getFullYear(), start.getMonth() + 3, start.getDate()));
      }
    });
    form.repeatForever.addEventListener("change", (e) => {
      untilDateRow.hidden = e.target.checked;
    });
  }

  const categorySelect = form.querySelector('[name="category"]');
  const colorRow = form.querySelector("[data-event-color-row]");
  const newCategoryRow = form.querySelector("[data-new-category-row]");
  categorySelect.addEventListener("change", (e) => {
    if (e.target.value === ADD_CATEGORY_VALUE) {
      newCategoryRow.hidden = false;
      colorRow.hidden = true;
      return;
    }
    newCategoryRow.hidden = true;
    const isOther = e.target.value === "Other";
    colorRow.hidden = !isOther;
    if (!isOther) form.color.value = categoryColor(e.target.value);
  });
  newCategoryRow.querySelector("[data-save-category]").addEventListener("click", async () => {
    if (!currentUid) return;
    const name = newCategoryRow.querySelector("[data-new-category-name]").value.trim();
    const color = newCategoryRow.querySelector("[data-new-category-color]").value;
    if (!name) return;
    await setDoc(doc(db, "users", currentUid, "meta", "categories"), { [name]: color }, { merge: true });
    customCategories[name] = color;
    const opt = document.createElement("option");
    opt.value = name;
    opt.textContent = name;
    categorySelect.insertBefore(opt, categorySelect.querySelector(`option[value="Other"]`));
    categorySelect.value = name;
    newCategoryRow.hidden = true;
    colorRow.hidden = true;
    form.color.value = color;
  });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!currentUid) return;
    const data = new FormData(form);
    const allDay = data.get("allDay") === "on";
    const startKey = data.get("dateKey");
    const endKey = data.get("endDateKey") < startKey ? startKey : data.get("endDateKey");
    const fields = {
      title: data.get("title").trim(),
      allDay,
      startTime: allDay ? null : (data.get("startTime") || null),
      endTime: allDay ? null : (data.get("endTime") || null),
      color: data.get("color") || DEFAULT_EVENT_COLOR,
      category: data.get("category") || "General",
      notes: data.get("notes")?.trim() || null
    };
    const id = form.dataset.id;
    if (id) {
      // Edits to a feed-imported event stick — the next sync won't clobber
      // a manual correction (see syncFeed's userEdited check below).
      await setDoc(doc(db, "users", currentUid, "calendarEvents", id), {
        ...fields, dateKey: startKey, endDateKey: endKey, userEdited: true
      }, { merge: true });
    } else {
      const repeat = data.get("repeat") || "none";
      const spanDays = Math.round((dateFromKey(endKey) - dateFromKey(startKey)) / 86400000);
      // "Forever" isn't literal — nothing is — it's capped at 10 years out,
      // same safety net as generateRecurrenceDates' own 366-occurrence cap
      // (which also still applies: a "forever" daily event still stops at
      // 366 days, not 10 years of daily docs).
      const untilKey = data.get("repeatForever") === "on"
        ? todayKey(new Date(dateFromKey(startKey).getFullYear() + 10, dateFromKey(startKey).getMonth(), dateFromKey(startKey).getDate()))
        : (data.get("repeatUntil") || startKey);
      const occurrenceStarts = repeat === "none"
        ? [startKey]
        : generateRecurrenceDates(startKey, repeat, untilKey);
      const recurrenceGroupId = repeat !== "none" && occurrenceStarts.length > 1 ? `rec-${Date.now()}` : null;
      const batch = writeBatch(db);
      for (const occStart of occurrenceStarts) {
        const occEnd = todayKey(new Date(dateFromKey(occStart).getTime() + spanDays * 86400000));
        batch.set(doc(collection(db, "users", currentUid, "calendarEvents")), {
          ...fields, dateKey: occStart, endDateKey: occEnd, source: "manual", createdAt: Timestamp.now(),
          ...(recurrenceGroupId ? { recurrenceGroupId } : {})
        });
      }
      await batch.commit();
    }
    editingEventId = null;
    renderDashDayPanel();
    renderDashCalendar();
  });
}

let editingEventId = null;

// A small "mini-link" (native <details>, no extra JS state needed) that
// expands the day panel's gym entry into the exercises actually logged —
// so you can see what you did right from the calendar, without switching
// to the Gym tab.
function gymLogDetailsHtml(dateKey) {
  const log = logForDate(dateKey);
  if (!log) return "";
  const rows = (log.entries || [])
    .map((e) => {
      const name = e.exerciseName || exerciseById.get(e.exerciseId)?.name || "Exercise";
      const setsLabel = (e.sets || []).map((s) => `${s.w || 0}x${s.r || 0}`).join(", ") || "no sets logged";
      return `<li>${name} — ${setsLabel}</li>`;
    })
    .join("");
  return `<details><summary class="link-btn" style="display:inline;">View details</summary><ul class="subtle small">${rows}</ul>${log.notes ? `<p class="subtle small">Notes: ${log.notes}</p>` : ""}</details>`;
}

function renderDashDayPanel() {
  const el = document.getElementById("ecal-day-panel");
  if (!el) return;
  if (!selectedDateKey) selectedDateKey = todayKey();
  const dateKey = selectedDateKey;
  const dateLabel = dateFromKey(dateKey).toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" });
  const now = new Date();
  const events = allEventsForDate(dateKey);

  const editing = events.find((e) => e.id === editingEventId && !e.gym);

  const listHtml = events.length
    ? `<ul class="entry-list">${events.map((e) => {
        const expired = !e.gym && isEventExpired(e, now);
        const timeLabel = e.allDay ? "All day" : [e.startTime, e.endTime].filter(Boolean).join(" – ") || "";
        return `
          <li class="entry-row ${expired ? "expired" : ""}">
            <span>
              <span class="cal-dot" style="background:${e.color || DEFAULT_EVENT_COLOR}"></span>
              <strong>${e.title}</strong>
              ${e.recurring ? `<span class="subtle small">(recurring)</span>` : ""}
              ${timeLabel ? `<span class="subtle small"> — ${timeLabel}</span>` : ""}
              ${e.notes ? `<br/><span class="subtle small">${e.notes}</span>` : ""}
              ${e.gym
                ? e.logged
                  ? `<br/>${gymLogDetailsHtml(dateKey)}`
                  : `<br/><span class="subtle small">Scheduled — go log it in the Fitness tab.</span>`
                : ""}
            </span>
            ${e.gym ? "" : `
              <span class="row" style="gap:6px;">
                <button type="button" class="btn ghost small" data-edit-event="${e.id}">Edit</button>
                <button type="button" class="btn ghost small" data-delete-event="${e.id}">Delete</button>
              </span>`}
          </li>`;
      }).join("")}</ul>`
    : `<p class="subtle small">Nothing on this day.</p>`;

  el.innerHTML = `
    <h2>${dateLabel}</h2>
    ${listHtml}
    ${editing ? eventFormHtml("ecal-event", editing) : eventFormHtml("ecal-event")}
  `;

  wireEventForm("ecal-event", el);

  el.querySelectorAll("[data-edit-event]").forEach((btn) => {
    btn.addEventListener("click", () => { editingEventId = btn.dataset.editEvent; renderDashDayPanel(); });
  });
  el.querySelectorAll("[data-delete-event]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (!currentUid) return;
      await deleteDoc(doc(db, "users", currentUid, "calendarEvents", btn.dataset.deleteEvent));
      if (editingEventId === btn.dataset.deleteEvent) editingEventId = null;
    });
  });
}

document.getElementById("ecal-toggle-feeds-btn")?.addEventListener("click", () => {
  const panel = document.getElementById("ecal-feeds-panel");
  panel.hidden = !panel.hidden;
});

document.getElementById("ecal-prev")?.addEventListener("click", () => {
  calViewDate = new Date(calViewDate.getFullYear(), calViewDate.getMonth() - 1, 1);
  renderDashCalendar();
});
document.getElementById("ecal-next")?.addEventListener("click", () => {
  calViewDate = new Date(calViewDate.getFullYear(), calViewDate.getMonth() + 1, 1);
  renderDashCalendar();
});

// Re-render once a minute so "expired" status (timed events crossing their
// end time) updates live without needing a reload.
setInterval(() => { renderDashCalendar(); renderDashDayPanel(); }, 60000);

// ---------------------------------------------------------------------
// Imported calendar feeds
// ---------------------------------------------------------------------
function renderCalendarFeeds() {
  const el = document.getElementById("ecal-feeds-list");
  if (!el) return;
  el.innerHTML = calendarFeeds.length
    ? calendarFeeds.map((f) => {
        const status = f.lastSyncError
          ? `<span class="error small">Sync failed: ${f.lastSyncError}</span>`
          : f.lastSyncedAt
            ? `<span class="subtle small">Last synced ${f.lastSyncedAt.toDate().toLocaleString()}</span>`
            : `<span class="subtle small">Never synced</span>`;
        return `
          <li class="entry-row">
            <span>
              <span class="cal-dot" style="background:${f.color || DEFAULT_FEED_COLOR}"></span>
              <strong>${f.label}</strong><br/>${status}
            </span>
            <span class="row" style="gap:6px;">
              <button type="button" class="btn ghost small" data-sync-feed="${f.id}">Sync</button>
              <button type="button" class="btn ghost small" data-remove-feed="${f.id}">Remove</button>
            </span>
          </li>`;
      }).join("")
    : `<p class="subtle small">No calendars imported yet.</p>`;

  el.querySelectorAll("[data-sync-feed]").forEach((btn) => {
    btn.addEventListener("click", () => syncFeed(btn.dataset.syncFeed));
  });
  el.querySelectorAll("[data-remove-feed]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (!currentUid) return;
      const feedId = btn.dataset.removeFeed;
      const batch = writeBatch(db);
      calendarEvents.filter((e) => e.feedId === feedId).forEach((e) => batch.delete(doc(db, "users", currentUid, "calendarEvents", e.id)));
      batch.delete(doc(db, "users", currentUid, "calendarFeeds", feedId));
      await batch.commit();
    });
  });
}

document.getElementById("ecal-feed-form")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!currentUid) return;
  const data = new FormData(e.target);
  const newFeed = {
    label: data.get("label").trim(),
    url: normalizeFeedUrl(data.get("url")),
    color: data.get("color") || DEFAULT_FEED_COLOR,
    createdAt: Timestamp.now(),
    lastSyncedAt: null,
    lastSyncError: null
  };
  const docRef = await addDoc(collection(db, "users", currentUid, "calendarFeeds"), newFeed);
  e.target.reset();
  // Sync immediately using what we just wrote, rather than looking it up in
  // calendarFeeds — the live listener that populates that array hasn't
  // necessarily delivered this new doc yet (confirmed by testing: the
  // lookup silently missed and no sync ever ran).
  syncFeed(docRef.id, newFeed);
});

async function syncFeed(feedId, feedOverride) {
  if (!currentUid) return;
  const feed = feedOverride || calendarFeeds.find((f) => f.id === feedId);
  if (!feed) return;
  const feedRef = doc(db, "users", currentUid, "calendarFeeds", feedId);
  try {
    const text = await fetchViaCorsRelay(feed.url);
    const parsed = parseICS(text);

    const existing = calendarEvents.filter((e) => e.feedId === feedId);
    const existingByUid = new Map(existing.map((e) => [e.externalUid, e]));
    const parsedUids = new Set(parsed.map((p) => p.externalUid));

    const batch = writeBatch(db);
    for (const p of parsed) {
      const prior = existingByUid.get(p.externalUid);
      if (prior) {
        // A manual edit after import sticks — don't clobber it on resync.
        if (prior.userEdited) continue;
        batch.set(doc(db, "users", currentUid, "calendarEvents", prior.id), {
          ...p, feedId, source: "feed", color: feed.color
        }, { merge: true });
      } else {
        batch.set(doc(collection(db, "users", currentUid, "calendarEvents")), {
          ...p, feedId, source: "feed", color: feed.color, createdAt: Timestamp.now()
        });
      }
    }
    // Drop events this feed no longer has, unless the user edited them.
    for (const e of existing) {
      if (!parsedUids.has(e.externalUid) && !e.userEdited) {
        batch.delete(doc(db, "users", currentUid, "calendarEvents", e.id));
      }
    }
    batch.set(feedRef, { lastSyncedAt: Timestamp.now(), lastSyncError: null }, { merge: true });
    await batch.commit();
  } catch (err) {
    await setDoc(feedRef, { lastSyncError: String(err.message || err) }, { merge: true });
  }
}

// Public holidays via date.nager.at — free, no key, and (confirmed live)
// sets CORS headers for direct browser fetches, unlike the calendar-feed
// situation, so no relay needed here. Idempotent: externalUid is derived
// from country+date, so re-running for the same country just updates
// existing holiday events instead of duplicating them.
async function syncHolidays(countryCode) {
  const statusEl = document.getElementById("goals-holiday-status");
  if (!currentUid || !countryCode) return;
  statusEl.textContent = "Adding holidays…";
  try {
    const thisYear = new Date().getFullYear();
    const [yearNow, yearNext] = await Promise.all(
      [thisYear, thisYear + 1].map((y) =>
        fetch(`https://date.nager.at/api/v3/PublicHolidays/${y}/${countryCode}`).then((r) => {
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          return r.json();
        })
      )
    );
    const holidays = [...yearNow, ...yearNext];
    const existing = calendarEvents.filter((e) => e.source === "holiday" && e.holidayCountry === countryCode);
    const existingByUid = new Map(existing.map((e) => [e.externalUid, e]));

    const batch = writeBatch(db);
    for (const h of holidays) {
      const externalUid = `holiday-${countryCode}-${h.date}`;
      const prior = existingByUid.get(externalUid);
      const fields = {
        title: h.localName, dateKey: h.date, endDateKey: h.date, allDay: true,
        startTime: null, endTime: null, color: DEFAULT_CATEGORY_COLORS.Holiday, category: "Holiday",
        source: "holiday", holidayCountry: countryCode, externalUid
      };
      if (prior) {
        if (!prior.userEdited) batch.set(doc(db, "users", currentUid, "calendarEvents", prior.id), fields, { merge: true });
      } else {
        batch.set(doc(collection(db, "users", currentUid, "calendarEvents")), { ...fields, createdAt: Timestamp.now() });
      }
    }
    await batch.commit();
    statusEl.textContent = `Added ${holidays.length} holidays for ${countryCode} (this year and next).`;
  } catch (err) {
    statusEl.textContent = `Couldn't add holidays: ${err.message || err}`;
  }
}

document.getElementById("goals-holiday-sync-btn")?.addEventListener("click", () => {
  syncHolidays(document.getElementById("goals-holiday-country").value);
});

// ---------------------------------------------------------------------
// Log view
// ---------------------------------------------------------------------
// Bedtime → wake time. wakeDateKey is the day being logged for (bedtime is
// always the night *before* it). Building real Date objects — not just
// subtracting "HH:MM" clock times — means a daylight-saving transition
// between those two timestamps is handled correctly by the browser's own
// timezone rules, for whatever country/timezone the browser is in, with no
// hardcoded DST dates: a spring-forward night is really one hour shorter on
// the clock, and Date arithmetic reflects that automatically, where naive
// minute subtraction would not.
function sleepDurationHours(bedtime, wake, wakeDateKey) {
  const wakeDay = dateFromKey(wakeDateKey || todayKey());
  const [wh, wm] = wake.split(":").map(Number);
  wakeDay.setHours(wh, wm, 0, 0);

  const bedDay = new Date(wakeDay);
  bedDay.setDate(bedDay.getDate() - 1);
  const [bh, bm] = bedtime.split(":").map(Number);
  bedDay.setHours(bh, bm, 0, 0);

  const ms = wakeDay.getTime() - bedDay.getTime();
  return Math.round((ms / 3600000) * 100) / 100;
}

// Decimal hours (what's actually stored/summed, so goal-percentage math
// stays simple) read as "7.92h" to a person — "7h 55m" is the natural way
// to say a night's sleep out loud, so that's what every display of a sleep
// duration uses; only the underlying number stays decimal.
function formatSleepHours(hours) {
  if (hours == null) return null;
  const totalMinutes = Math.round(hours * 60);
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  return m === 0 ? `${h}h` : `${h}h ${m}m`;
}

document.querySelectorAll(".log-form").forEach((form) => {
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const type = form.dataset.type;
    const data = Object.fromEntries(new FormData(form).entries());
    const fields = {};
    for (const [key, value] of Object.entries(data)) {
      if (value === "") continue;
      fields[key] = isNaN(Number(value)) ? value : Number(value);
    }
    await addEntry(type, fields);
    form.reset();
  });
});

document.querySelectorAll("[data-quick-ml]").forEach((btn) => {
  btn.addEventListener("click", () => addEntry("water", { ml: Number(btn.dataset.quickMl) }));
});

// One row per set of an exercise logged that day. No delete button — gym
// sets live in the separate workoutLogs collection (one doc per day, not
// one doc per set like `entries`), and there's no updateEntry()/per-set
// delete helper for it — correcting a workout day happens on the Fitness
// tab itself, where the whole day's log is editable.
function describeGymLogEntry(e) {
  const setsText = e.sets.map((s) => `${s.w}×${s.r}`).join(", ");
  return `🏋 ${e.exerciseName || "Exercise"} — ${setsText}`;
}

// The Log tab is the detailed, date-navigable journal of *everything* for
// the selected day — food, gym sets, cardio, water, weight, sleep, vitamins,
// stretches — unlike the Dashboard's read-only summary cards/rings, or the
// Food/Fitness tabs' own single-category lists.
function renderTodayEntries() {
  const list = document.getElementById("today-entries");
  const heading = document.getElementById("today-entries-heading");
  if (heading) heading.textContent = `${selectedDateLabel()}'s entries`;
  const today = entriesForSelectedDate();
  const gymLog = logForDate(selectedDateKey || todayKey());

  if (!today.length && !gymLog) {
    list.innerHTML = `<li class="entry-row subtle">Nothing logged yet${selectedDateKey && selectedDateKey !== todayKey() ? "" : " today"}.</li>`;
    return;
  }

  const entryRows = today
    .map((e) => `
      <li class="entry-row">
        <span>${describeEntry(e)}</span>
        <button class="remove-btn" data-remove-id="${e.id}" title="Delete">&times;</button>
      </li>`)
    .join("");

  const gymRows = gymLog
    ? gymLog.entries
        .map((e) => `<li class="entry-row"><span>${describeGymLogEntry(e)}</span></li>`)
        .join("") + (gymLog.notes ? `<li class="entry-row subtle">📝 ${gymLog.notes}</li>` : "")
    : "";

  list.innerHTML = entryRows + gymRows;

  list.querySelectorAll("[data-remove-id]").forEach((btn) => {
    btn.addEventListener("click", () => removeEntry(btn.dataset.removeId));
  });
}

function renderFoodEntries() {
  const list = document.getElementById("food-entries");
  const heading = document.getElementById("food-entries-heading");
  if (heading) heading.textContent = `${selectedDateLabel()}'s food`;
  const today = entriesForSelectedDate().filter((e) => e.type === "food");
  if (!today.length) {
    list.innerHTML = `<li class="entry-row subtle">Nothing logged yet${selectedDateKey && selectedDateKey !== todayKey() ? "" : " today"}.</li>`;
    return;
  }
  list.innerHTML = today
    .map((e) => `
      <li class="entry-row">
        <span>${describeEntry(e)}</span>
        <button class="remove-btn" data-remove-id="${e.id}" title="Delete">&times;</button>
      </li>`)
    .join("");

  list.querySelectorAll("[data-remove-id]").forEach((btn) => {
    btn.addEventListener("click", () => removeEntry(btn.dataset.removeId));
  });
}

// ---------------------------------------------------------------------
// Manual food entry's auto-estimate — looks up whatever name you typed
// against the USDA FoodData Central database (free, no key-management
// server needed: it sets CORS headers for direct browser fetches, unlike
// the calendar-feed situation) and pre-fills calories/protein from the
// closest match's per-100g values. Still fully editable — this is a
// convenience estimate, not an exact measurement, since portion size is
// never known from a name alone.
// ---------------------------------------------------------------------
function debounce(fn, ms) {
  let t;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
}

// People type things like "2 servings of tyson chicken tenders," not just
// a bare food name — strip the leading quantity/filler so the search term
// that actually reaches USDA is just "tyson chicken tenders".
function stripQuantityPrefix(q) {
  return q.replace(/^\s*\d+(\.\d+)?\s*(servings?|cups?|oz|ounces?|grams?|g|lbs?|pounds?|pieces?|slices?|tbsp|tablespoons?|tsp|teaspoons?)?\s*(of\s+)?/i, "").trim() || q;
}

async function searchUsdaFoodsWithDataType(query, dataType) {
  const url = `https://api.nal.usda.gov/fdc/v1/foods/search?api_key=${encodeURIComponent(USDA_API_KEY)}&query=${encodeURIComponent(query)}&pageSize=6${dataType ? `&dataType=${dataType}` : ""}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  return (data.foods || [])
    .map((f) => {
      const kcal = f.foodNutrients.find((n) => n.nutrientId === 1008)?.value;
      const protein = f.foodNutrients.find((n) => n.nutrientId === 1003)?.value;
      return { description: f.description, kcalPer100g: kcal, proteinPer100g: protein };
    })
    .filter((f) => f.kcalPer100g != null);
}

// Foundation/SR Legacy are generic foods (less noisy, more reliable macros)
// — tried first. A brand name like "Tyson" only exists in Branded data, so
// that's the fallback, not the default (it's noisier: packaging variants,
// odd serving sizes, prepared-meal combos).
async function searchUsdaFoods(rawQuery) {
  const query = stripQuantityPrefix(rawQuery);
  const generic = await searchUsdaFoodsWithDataType(query, "Foundation,SR%20Legacy");
  if (generic.length) return generic;
  return searchUsdaFoodsWithDataType(query, "Branded");
}

const foodNameInput = document.getElementById("food-name-input");
const foodUsdaResultsEl = document.getElementById("food-usda-results");
if (foodNameInput && foodUsdaResultsEl) {
  const runSearch = debounce(async (q) => {
    if (q.trim().length < 3) {
      foodUsdaResultsEl.innerHTML = "";
      return;
    }
    if (USDA_API_KEY === "YOUR_API_KEY_HERE") {
      foodUsdaResultsEl.innerHTML = `<p class="subtle small">Auto-estimate isn't set up yet — add a free USDA API key to <code>usda-config.js</code> (see README) to enable it. You can still type calories/protein yourself.</p>`;
      return;
    }
    let results;
    try {
      results = await searchUsdaFoods(q.trim());
    } catch (err) {
      foodUsdaResultsEl.innerHTML = `<p class="subtle small">Couldn't reach the food database right now — type calories/protein yourself for now.</p>`;
      return;
    }
    if (foodNameInput.value.trim() !== q.trim()) return; // stale response, input moved on
    foodUsdaResultsEl.innerHTML = results.length
      ? `<ul class="entry-list">${results
          .map(
            (r, i) => `
          <li class="entry-row">
            <span>${r.description} <span class="subtle small">(~100g: ${Math.round(r.kcalPer100g)} kcal, ${(r.proteinPer100g ?? 0).toFixed(1)}g protein)</span></span>
            <button type="button" class="btn ghost small" data-pick-usda="${i}">Use this</button>
          </li>`
          )
          .join("")}</ul>`
      : `<p class="subtle small">No match in the food database — type calories/protein yourself.</p>`;
    foodUsdaResultsEl.querySelectorAll("[data-pick-usda]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const r = results[Number(btn.dataset.pickUsda)];
        const form = document.getElementById("form-food");
        form.calories.value = Math.round(r.kcalPer100g);
        form.protein.value = (r.proteinPer100g ?? 0).toFixed(1);
        document.getElementById("food-estimate-note").hidden = false;
        foodUsdaResultsEl.innerHTML = "";
      });
    });
  }, 450);
  foodNameInput.addEventListener("input", (e) => {
    document.getElementById("food-estimate-note").hidden = true;
    runSearch(e.target.value);
  });
}

// ---------------------------------------------------------------------
// Diet suggestions — a curated, varied food catalog (foods.json), picked
// per slot and shuffleable, logged with one tap. Per-device only (like
// Lift Log's meal builder) — not synced, since it's just "what am I
// thinking of eating," not real data.
// ---------------------------------------------------------------------
const DIET_SLOTS = [
  { key: "breakfast", label: "Breakfast", category: "breakfast" },
  { key: "lunch", label: "Lunch", category: "lunch" },
  { key: "dinner", label: "Dinner", category: "dinner" },
  { key: "snack1", label: "Snack 1", category: "snack" },
  { key: "snack2", label: "Snack 2", category: "snack" }
];

function dietPicksStorageKey() {
  return `upkeep.dietPicks.${currentUid}`;
}

function loadDietPicks() {
  if (!currentUid) { dietPicks = {}; return; }
  try {
    dietPicks = JSON.parse(localStorage.getItem(dietPicksStorageKey())) || {};
  } catch {
    dietPicks = {};
  }
}

function saveDietPicks() {
  if (!currentUid) return;
  try {
    localStorage.setItem(dietPicksStorageKey(), JSON.stringify(dietPicks));
  } catch { /* localStorage unavailable — picks just won't persist across reloads */ }
}

function foodsInCategory(category) {
  return foodCatalog.filter((f) => f.category === category);
}

function pickForSlot(slot, excludeId) {
  const options = foodsInCategory(slot.category);
  if (!options.length) return null;
  const current = dietPicks[slot.key];
  const pool = options.filter((f) => f.id !== (excludeId ?? current)) ;
  const chosen = pool.length ? pool[Math.floor(Math.random() * pool.length)] : options[0];
  return chosen.id;
}

function renderDietSuggestions() {
  const el = document.getElementById("diet-suggestions");
  if (!el) return;
  if (!foodCatalog.length) {
    el.innerHTML = `<p class="subtle">Loading diet suggestions...</p>`;
    return;
  }

  el.innerHTML = DIET_SLOTS.map((slot) => {
    const options = foodsInCategory(slot.category);
    if (!dietPicks[slot.key] || !foodById.get(dietPicks[slot.key])) {
      dietPicks[slot.key] = options[0]?.id;
    }
    const food = foodById.get(dietPicks[slot.key]);
    if (!food) return "";
    const optionsHtml = options
      .map((f) => `<option value="${f.id}" ${f.id === food.id ? "selected" : ""}>${f.name} (${f.calories} kcal, ${f.protein}g)</option>`)
      .join("");

    return `
      <div class="log-form">
        <h3>${slot.label}</h3>
        <select data-diet-slot="${slot.key}">${optionsHtml}</select>
        <p class="subtle small">${food.detail}</p>
        <p class="subtle small"><strong>${food.calories} kcal, ${food.protein}g protein</strong></p>
        <div class="row">
          <button type="button" class="btn ghost small" data-diet-shuffle="${slot.key}">Shuffle</button>
          <button type="button" class="btn primary small" data-diet-log="${slot.key}">Log this</button>
        </div>
      </div>`;
  }).join("");

  el.querySelectorAll("[data-diet-slot]").forEach((sel) => {
    sel.addEventListener("change", (e) => {
      dietPicks[e.target.dataset.dietSlot] = Number(e.target.value);
      saveDietPicks();
      renderDietSuggestions();
    });
  });
  el.querySelectorAll("[data-diet-shuffle]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const slot = DIET_SLOTS.find((s) => s.key === btn.dataset.dietShuffle);
      dietPicks[slot.key] = pickForSlot(slot);
      saveDietPicks();
      renderDietSuggestions();
    });
  });
  el.querySelectorAll("[data-diet-log]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const food = foodById.get(dietPicks[btn.dataset.dietLog]);
      if (food) addEntry("food", { name: food.name, calories: food.calories, protein: food.protein });
    });
  });
}

document.getElementById("food-shuffle-all-btn").addEventListener("click", () => {
  DIET_SLOTS.forEach((slot) => { dietPicks[slot.key] = pickForSlot(slot); });
  saveDietPicks();
  renderDietSuggestions();
});

function describeEntry(e) {
  switch (e.type) {
    case "food": return `🍽 ${e.name} — ${e.calories || 0} kcal${e.protein ? `, ${e.protein}g protein` : ""}`;
    case "water": return `💧 ${e.ml}ml water`;
    case "weight": return `⚖ ${e.lb} lb`;
    case "activity": return `🚶 ${e.steps ? `${e.steps} steps` : ""}${e.steps && e.caloriesBurned ? ", " : ""}${e.caloriesBurned ? `${e.caloriesBurned} kcal burned` : ""}`;
    case "cardio": return `🏃 ${e.cardioType || "Cardio"} — ${e.durationMin || 0} min${e.distanceMi ? `, ${e.distanceMi} mi` : ""}${e.caloriesBurned ? `, ${e.caloriesBurned} kcal burned` : ""}`;
    case "vitamin": return `💊 ${e.name}`;
    case "stretch": return `🧘 ${e.name}`;
    case "sleep": {
      // hours is normally computed and stored at log time, but recompute
      // from bedtime/wake here too — belt and suspenders against any entry
      // that ended up saved without it (seen once: a GitHub Pages/CDN
      // deploy propagation window where index.html and app.js briefly
      // didn't match, so the old submit handler ran without the hours
      // calculation it now has).
      const hours = e.hours ?? (e.bedtime && e.wake ? sleepDurationHours(e.bedtime, e.wake, e.dateKey) : null);
      const durationText = hours != null ? formatSleepHours(hours) : null;
      return `🌙 ${durationText ? `${durationText} ` : ""}sleep${e.bedtime && e.wake ? ` (${e.bedtime} → ${e.wake})` : ""}`;
    }
    default: return e.type;
  }
}

function renderVitaminChips() {
  const list = (goals.vitaminsList || []);
  const selectedTaken = entriesForSelectedDate().filter((e) => e.type === "vitamin");
  const logEl = document.getElementById("vitamin-quick-list");
  if (!logEl) return;

  if (!list.length) {
    logEl.innerHTML = `<p class="subtle small">No vitamins set up yet — add some in Settings.</p>`;
    return;
  }

  function chipsHtmlFor(taken) {
    return list
      .map((name) => {
        const takenEntry = taken.find((e) => e.name === name);
        return `<button class="chip-btn ${takenEntry ? "taken" : ""}" data-vitamin="${name}" data-entry-id="${takenEntry ? takenEntry.id : ""}">${takenEntry ? "✓ " : ""}${name}</button>`;
      })
      .join("");
  }

  logEl.innerHTML = chipsHtmlFor(selectedTaken);
  logEl.querySelectorAll("[data-vitamin]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (btn.dataset.entryId) await removeEntry(btn.dataset.entryId);
      else await addEntry("vitamin", { name: btn.dataset.vitamin });
    });
  });
}

// A daily stretch routine, shown in the Fitness tab every day regardless of
// whether it's a gym day — flexibility work is a general-health habit, not
// a gym-performance one, so it's its own checklist rather than nested inside
// a specific workout day. Firestore-backed (not the localStorage checklist
// pattern the warm-up/cool-down lists use) specifically so it syncs across
// devices and shows up in Daily Habits like the app's other real habits —
// mirrors how vitamins are tracked (one entry per checked item, matched back
// by name), just rendered as a checklist-with-why instead of compact chips,
// since the "why" explanations are the point here (what prompted this
// feature). Follows selectedDateKey like the rest of the Fitness tab, so you
// can back-check a day you forgot.
let dailyStretchOpen = false; // survives renderDailyStretch() replacing its own innerHTML on every checkbox toggle
function renderDailyStretch() {
  const el = document.getElementById("fitness-stretch");
  if (!el) return;
  const today = entriesForSelectedDate().filter((e) => e.type === "stretch");
  const rows = DAILY_STRETCH_ROUTINE
    .map((s, i) => {
      const takenEntry = today.find((e) => e.name === s.step);
      return `
        <li>
          <label class="checklist-item">
            <input type="checkbox" data-stretch-index="${i}" data-entry-id="${takenEntry ? takenEntry.id : ""}" ${takenEntry ? "checked" : ""} />
            <span>
              <span class="checklist-step">${s.step}</span>
              <span class="subtle small checklist-why">${s.why}</span>
            </span>
          </label>
        </li>`;
    })
    .join("");
  const done = today.length;
  el.innerHTML = `
    <details class="panel checklist-panel"${dailyStretchOpen ? " open" : ""}>
      <summary class="link-btn" style="display:inline;">
        <span class="tab-icon" style="vertical-align:middle;">${icon("lotus", { size: 16 })}</span>
        Daily stretch <span class="subtle small">(${done}/${DAILY_STRETCH_ROUTINE.length})</span>
      </summary>
      <p class="subtle small" style="margin-top:10px;">A few minutes a day for flexibility and injury prevention — not tied to a gym day, since this matters on rest days too.</p>
      <ul class="checklist-list">${rows}</ul>
    </details>`;
  const detailsEl = el.querySelector("details");
  detailsEl.addEventListener("toggle", () => { dailyStretchOpen = detailsEl.open; });
  el.querySelectorAll("[data-stretch-index]").forEach((box) => {
    box.addEventListener("change", async () => {
      const name = DAILY_STRETCH_ROUTINE[Number(box.dataset.stretchIndex)].step;
      if (box.dataset.entryId) await removeEntry(box.dataset.entryId);
      else await addEntry("stretch", { name });
      renderDailyStretch();
      renderDailyHabits();
    });
  });
}

// ---------------------------------------------------------------------
// Goals view
// ---------------------------------------------------------------------
function renderCoachReviewBanner() {
  const banner = document.getElementById("coach-review-banner");
  if (!banner) return;
  const updatedAt = profile?.updatedAt;
  const latestNoteAt = coachNotes[0]?.createdAt;
  const needsReview = !!updatedAt && (!latestNoteAt || updatedAt.toMillis() > latestNoteAt.toMillis());
  banner.hidden = !needsReview;
}

const goalsForm = document.getElementById("goals-form");
const goalsDaysEl = document.getElementById("goals-days");
const goalsEquipmentEl = document.getElementById("goals-equipment");
const goalsEquipmentDaySelect = document.getElementById("goals-equipment-day-select");
const goalsEquipmentResetDayBtn = document.getElementById("goals-equipment-reset-day");
let goalsDays = [1, 3, 5];
let goalsEquipment = EQUIPMENT_OPTIONS.slice();      // the "every day" default
let goalsEquipmentByDay = {};                        // sparse: {"1": [...], ...} — only customized weekdays
let goalsEquipmentEditingDay = "default";            // which one the chip row below currently edits

function drawGoalsDays() {
  renderDayChips(goalsDaysEl, goalsDays, (next) => { goalsDays = next; drawGoalsDays(); });
}

function currentlyEditedEquipmentList() {
  if (goalsEquipmentEditingDay === "default") return goalsEquipment;
  return goalsEquipmentByDay[goalsEquipmentEditingDay] || goalsEquipment.slice();
}

function drawGoalsEquipment() {
  const list = currentlyEditedEquipmentList();
  goalsEquipmentResetDayBtn.hidden = goalsEquipmentEditingDay === "default" || !goalsEquipmentByDay[goalsEquipmentEditingDay];
  renderEquipmentChips(goalsEquipmentEl, list, (next) => {
    if (goalsEquipmentEditingDay === "default") goalsEquipment = next;
    else goalsEquipmentByDay[goalsEquipmentEditingDay] = next;
    drawGoalsEquipment();
  });
}

goalsEquipmentDaySelect.addEventListener("change", (e) => {
  goalsEquipmentEditingDay = e.target.value;
  drawGoalsEquipment();
});
goalsEquipmentResetDayBtn.addEventListener("click", () => {
  delete goalsEquipmentByDay[goalsEquipmentEditingDay];
  drawGoalsEquipment();
});

function fillGoalsForm() {
  goalsForm.age.value = profile?.age ?? "";
  goalsForm.sex.value = profile?.sex || "male";
  goalsForm.heightIn.value = profile?.heightIn ?? "";
  goalsForm.startWeightLb.value = profile?.startWeightLb ?? "";

  goalsForm.calorieGoal.value = goals.calorieGoal ?? "";
  goalsForm.proteinGoal.value = goals.proteinGoal ?? "";
  goalsForm.waterGoal.value = goals.waterGoal ?? "";
  goalsForm.stepsGoal.value = goals.stepsGoal ?? "";
  goalsForm.sleepGoal.value = goals.sleepGoal ?? "";
  goalsForm.weightGoal.value = goals.weightGoal ?? "";
  goalsForm.vitaminsList.value = (goals.vitaminsList || []).join(", ");
  goalsForm.goalType.value = goals.goalType || "both";
  goalsForm.activityLevel.value = goals.activityLevel || "moderate";
  goalsForm.daysPerWeek.value = goals.daysPerWeek ?? 3;
  goalsDays = goals.preferredDays || DEFAULT_DAY_PATTERN[goals.daysPerWeek || 3];
  drawGoalsDays();

  goalsForm.minIncrementLb.value = goals.minIncrementLb ?? "";
  goalsEquipment = goals.equipment && goals.equipment.length ? goals.equipment : EQUIPMENT_OPTIONS.slice();
  goalsEquipmentByDay = { ...(goals.equipmentByDay || {}) };
  goalsEquipmentEditingDay = "default";
  goalsEquipmentDaySelect.value = "default";
  drawGoalsEquipment();
}

goalsForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!currentUid) return;
  const data = new FormData(goalsForm);
  const vitaminsList = (data.get("vitaminsList") || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  // Snapshot goalsDays/goalsEquipment now — writing the profile doc below
  // triggers its onSnapshot listener, which calls fillGoalsForm() and would
  // otherwise reset these module-level variables mid-submit (the same race
  // that silently dropped availability changes before — confirmed by
  // testing — would do the same to equipment).
  const selectedDays = goalsDays.slice();
  const selectedEquipment = goalsEquipment.slice();
  const selectedEquipmentByDay = { ...goalsEquipmentByDay };

  const availabilityChanged = selectedDays.length !== (goals.daysPerWeek || 0)
    || JSON.stringify(selectedDays) !== JSON.stringify(goals.preferredDays || []);
  const priorEquipment = goals.equipment && goals.equipment.length ? goals.equipment : EQUIPMENT_OPTIONS;
  const equipmentChanged = JSON.stringify(selectedEquipment.slice().sort())
    !== JSON.stringify(priorEquipment.slice().sort())
    || JSON.stringify(selectedEquipmentByDay) !== JSON.stringify(goals.equipmentByDay || {});
  const minIncrementLb = Number(data.get("minIncrementLb")) || null;
  const minIncrementChanged = minIncrementLb !== (goals.minIncrementLb ?? null);
  const goalType = data.get("goalType");
  const activityLevel = data.get("activityLevel");
  const goalTypeChanged = goalType !== goals.goalType;
  const activityLevelChanged = activityLevel !== goals.activityLevel;

  const newProfileFields = {
    age: Number(data.get("age")),
    sex: data.get("sex"),
    heightIn: Number(data.get("heightIn")),
    startWeightLb: Number(data.get("startWeightLb"))
  };
  const bioChanged = ["age", "sex", "heightIn", "startWeightLb"].some(
    (key) => newProfileFields[key] !== (profile?.[key] ?? (key === "sex" ? undefined : NaN))
  );
  const settingsChanged = availabilityChanged || goalTypeChanged || bioChanged || activityLevelChanged
    || equipmentChanged || minIncrementChanged;

  await setDoc(doc(db, "users", currentUid, "profile", "me"), {
    ...newProfileFields,
    ...(settingsChanged ? { updatedAt: Timestamp.now() } : {})
  }, { merge: true });

  // Calories/protein/water/steps are coach-computed by default (plain-code
  // formula, see nutrition.js) but stay user-editable: only overwrite a
  // field here if it wasn't manually changed away from what was already
  // stored AND something that feeds the formula actually changed.
  const shouldRecompute = bioChanged || goalTypeChanged || activityLevelChanged;
  const typedGoalValues = {
    calorieGoal: Number(data.get("calorieGoal")) || null,
    proteinGoal: Number(data.get("proteinGoal")) || null,
    waterGoal: Number(data.get("waterGoal")) || null,
    stepsGoal: Number(data.get("stepsGoal")) || null
  };
  let finalGoalValues = typedGoalValues;
  if (shouldRecompute) {
    const weightLb = latestWeightLb() ?? newProfileFields.startWeightLb;
    const computed = computeDailyGoals(newProfileFields, goalType, activityLevel, weightLb);
    finalGoalValues = {};
    for (const key of Object.keys(typedGoalValues)) {
      const untouched = typedGoalValues[key] === (goals[key] ?? null);
      finalGoalValues[key] = untouched ? computed[key] : typedGoalValues[key];
    }
  }

  await setDoc(doc(db, "users", currentUid, "meta", "goals"), {
    ...finalGoalValues,
    sleepGoal: Number(data.get("sleepGoal")) || null,
    weightGoal: Number(data.get("weightGoal")) || null,
    vitaminsList,
    goalType,
    activityLevel,
    daysPerWeek: selectedDays.length,
    preferredDays: selectedDays,
    equipment: selectedEquipment,
    equipmentByDay: selectedEquipmentByDay,
    minIncrementLb
  }, { merge: true });

  if ((availabilityChanged || equipmentChanged) && selectedDays.length) {
    await rebuildSplit(selectedDays.length, equipmentForScheduledDays(selectedDays, selectedEquipment, selectedEquipmentByDay));
  }

  const saved = document.getElementById("goals-saved");
  saved.hidden = false;
  setTimeout(() => (saved.hidden = true), 2000);
});

// ---------------------------------------------------------------------
// Delete account — irreversible: wipes every Firestore doc under this
// user, then the Firebase Auth user itself. Firebase requires a recent
// sign-in to delete an account, so this re-asks for the password rather
// than silently using the existing (possibly old) session.
// ---------------------------------------------------------------------
const deleteStartBtn = document.getElementById("delete-account-start-btn");
const deleteForm = document.getElementById("delete-account-form");
const deleteCancelBtn = document.getElementById("delete-account-cancel-btn");
const deletePasswordInput = document.getElementById("delete-account-password");
const deleteErrorEl = document.getElementById("delete-account-error");
const deleteProgressEl = document.getElementById("delete-account-progress");

function resetDeleteAccountUi() {
  deleteForm.hidden = true;
  deleteStartBtn.hidden = false;
  deleteForm.reset();
  deleteErrorEl.hidden = true;
  deleteProgressEl.hidden = true;
  deleteForm.querySelector("button[type=submit]").disabled = false;
}

deleteStartBtn.addEventListener("click", () => {
  deleteStartBtn.hidden = true;
  deleteForm.hidden = false;
  deletePasswordInput.focus();
});

deleteCancelBtn.addEventListener("click", resetDeleteAccountUi);

async function deleteAllDocs(colRef) {
  const snap = await getDocs(colRef);
  const docs = snap.docs;
  for (let i = 0; i < docs.length; i += 450) {
    const batch = writeBatch(db);
    docs.slice(i, i + 450).forEach((d) => batch.delete(d.ref));
    await batch.commit();
  }
}

deleteForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!currentUid || !auth.currentUser) return;

  deleteErrorEl.hidden = true;
  deleteProgressEl.hidden = false;
  const submitBtn = deleteForm.querySelector("button[type=submit]");
  submitBtn.disabled = true;

  try {
    const credential = EmailAuthProvider.credential(auth.currentUser.email, deletePasswordInput.value);
    await reauthenticateWithCredential(auth.currentUser, credential);

    const uid = currentUid;
    await deleteAllDocs(collection(db, "users", uid, "entries"));
    await deleteAllDocs(collection(db, "users", uid, "workoutLogs"));
    await deleteAllDocs(collection(db, "users", uid, "coachNotes"));
    await deleteDoc(doc(db, "users", uid, "meta", "goals"));
    await deleteDoc(doc(db, "users", uid, "profile", "me"));
    await deleteDoc(doc(db, "users", uid, "split", "current"));

    await deleteUser(auth.currentUser);
    // onAuthStateChanged fires with null from here, which returns to the
    // sign-in screen and resets this form via teardownSubscriptions.
  } catch (err) {
    deleteErrorEl.textContent = err.message.replace("Firebase: ", "");
    deleteErrorEl.hidden = false;
    deleteProgressEl.hidden = true;
    submitBtn.disabled = false;
  }
});

// ---------------------------------------------------------------------
// Gym view: split summary, calendar, day panel with progression targets
// ---------------------------------------------------------------------
function dateFromKey(key) {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(y, m - 1, d);
}

function weekdayOf(dateKey) {
  return dateFromKey(dateKey).getDay();
}

function distinctDayTypes() {
  if (!split) return [];
  return [...new Set(split.days.map((d) => d.dayType))];
}

// `dateKey`, when given, resolves to that specific day's own slots (via
// scheduledDayTypeFor) rather than just the first split day matching
// `dayType` — Full Body x3 has 3 separate "Full Body" entries in split.days,
// one per scheduled weekday, each now defaulting to a different exercise
// per slot (see assignSplit's occurrence rotation in gym.js) specifically
// so Monday/Wednesday/Friday aren't three copies of the same workout.
// Without threading dateKey through, every caller would collapse back onto
// split.days[0] regardless of which weekday is actually being viewed.
// Falls back to the old "first match" behavior when dateKey is omitted, or
// doesn't resolve to this dayType (e.g. a rest day manually swapped to a
// type other than what's scheduled that weekday) — same fallback as before.
function slotsForDayType(dayType, dateKey) {
  if (dateKey) {
    const scheduled = scheduledDayTypeFor(dateKey);
    if (scheduled?.dayType === dayType) return scheduled.slots;
  }
  const day = split?.days.find((d) => d.dayType === dayType);
  return day ? day.slots : [];
}

function logForDate(dateKey) {
  return workoutLogs.find((w) => w.dateKey === dateKey) || null;
}

// All past sets logged for one exercise, oldest to newest, excluding the
// date currently being edited (so "today" never informs its own target).
function historyForExercise(exerciseId, excludeDateKey) {
  return workoutLogs
    .filter((w) => w.dateKey !== excludeDateKey && w.dateKey < excludeDateKey)
    .sort((a, b) => a.dateKey.localeCompare(b.dateKey))
    .flatMap((w) => w.entries.filter((e) => e.exerciseId === exerciseId).map((e) => ({ sets: e.sets })));
}

// Which split day (if any) this date's weekday is scheduled for.
function scheduledDayTypeFor(dateKey) {
  const preferredDays = goals.preferredDays;
  if (!split || !preferredDays || !preferredDays.length) return null;
  const idx = preferredDays.indexOf(weekdayOf(dateKey));
  if (idx === -1) return null;
  return split.days[idx] || null;
}

// Picking a day type from the panel's one dropdown (scheduled day or rest
// day alike) actually moves that training day here, rather than just
// logging a one-off type for today — the bug Adrian hit: doing Legs today
// used to leave Friday still scheduled as Legs too, since nothing about
// the schedule itself changed. This finds whichever OTHER weekday
// currently runs the chosen type and swaps with it: if today's already a
// training day, it exchanges which weekday hosts which type; if today was
// a rest day, the other day's slot moves here and that weekday becomes the
// new rest day. A no-op if the chosen type is already today's (nothing to
// swap with). Exercise selections get rebuilt (equipment can differ by
// weekday) but logged history is never touched, same as any other
// availability change.
async function swapScheduledDayByType(dayType) {
  if (!currentUid || !split) return;
  const preferredDays = (goals.preferredDays || []).slice();
  const todayWeekday = weekdayOf(selectedDateKey);
  const todayIdx = preferredDays.indexOf(todayWeekday);
  const otherIdx = split.days.findIndex((d, i) => d.dayType === dayType && i !== todayIdx);
  if (otherIdx === -1) {
    gymDraft = buildGymDraft(selectedDateKey, dayType);
    renderGymDayPanel();
    return;
  }
  const otherWeekday = preferredDays[otherIdx];
  if (todayIdx !== -1) {
    [preferredDays[todayIdx], preferredDays[otherIdx]] = [preferredDays[otherIdx], preferredDays[todayIdx]];
  } else {
    preferredDays[otherIdx] = todayWeekday;
  }
  await setDoc(doc(db, "users", currentUid, "meta", "goals"), { preferredDays }, { merge: true });
  await rebuildSplit(preferredDays.length, equipmentForScheduledDays(preferredDays, goals.equipment, goals.equipmentByDay));
  gymDraft = null;
  renderGymDayPanel();
}

let gymDraft = null; // { dateKey, dayType, picks: [exerciseId...], sets: [[{w,r}...]...], extra: [{exerciseId, sets}] }

// Which slot/extra <details> cards are manually expanded — tracked outside
// gymDraft because renderGymDayPanel() replaces the panel's innerHTML on
// almost every interaction, which would otherwise silently re-collapse an
// open card. Reset whenever the draft itself is rebuilt for a new day.
let expandedGymSlots = new Set();
let expandedGymExtras = new Set();
function resetGymExpandState() {
  expandedGymSlots = new Set();
  expandedGymExtras = new Set();
}

// A one-line "still to log / logged" summary for a collapsed slot card, so
// the whole day's plan can be scanned without opening every exercise.
function gymSlotSummaryLine(ex, sets) {
  const unitWord = ex.unit === "sec" ? "sec" : "reps";
  const done = sets.length && sets.every((s) => s.r !== "" && s.r != null);
  const range = `${sets.length} x ${ex.lo}-${ex.hi} ${unitWord}`;
  return done ? `${range} — logged` : range;
}

// Template-slot entries are matched by slotLabel (not array position) so a
// day that skipped a slot, or has extras mixed in, doesn't misalign.
function buildGymDraft(dateKey, dayType) {
  const slots = slotsForDayType(dayType, dateKey);
  const existing = logForDate(dateKey);
  const existingBySlotLabel = new Map((existing?.entries || []).filter((e) => !e.extra).map((e) => [e.slotLabel, e]));

  const picks = slots.map((slot) => existingBySlotLabel.get(slot.label)?.exerciseId ?? slot.defaultId);
  const sets = slots.map((slot, i) => {
    const exId = picks[i];
    const existingSets = existingBySlotLabel.get(slot.label)?.sets;
    if (existingSets && existingSets.length) {
      return existingSets.map((s) => ({ w: String(s.w ?? ""), r: String(s.r ?? "") }));
    }
    const exMeta = exerciseById.get(exId);
    const tgt = exMeta ? targetForUser(historyForExercise(exId, dateKey), exMeta) : null;
    const n = exMeta?.sets || 3;
    return Array.from({ length: n }, () => ({ w: tgt?.weight != null ? String(tgt.weight) : "", r: "" }));
  });

  const extra = (existing?.entries || [])
    .filter((e) => e.extra)
    .map((e) => ({
      exerciseId: e.exerciseId,
      sets: (e.sets || []).map((s) => ({ w: String(s.w ?? ""), r: String(s.r ?? "") }))
    }));

  return { dateKey, dayType, picks, sets, extra, notes: existing?.notes || "" };
}

// No licensed exercise-video source in the catalog (wger has stills only) —
// this links out to a YouTube search for the exercise name instead of
// embedding or hosting any video ourselves.
function youtubeSearchLinkHtml(exerciseName) {
  const q = encodeURIComponent(`${exerciseName} exercise form`);
  return `<a class="link-btn" href="https://www.youtube.com/results?search_query=${q}" target="_blank" rel="noopener">Watch form video &#8599;</a>`;
}

// Per-device, per-day checklist state (same "not synced, just reflects what
// you're doing right now" tradeoff as the Food tab's diet-suggestion
// shuffle) — a warm-up you physically did doesn't need to follow you to
// another device, and resets naturally each day since it's keyed by date.
function checklistStorageKey(kind, dateKey) {
  return `upkeep-checklist-${currentUid || "anon"}-${dateKey || todayKey()}-${kind}`;
}
function readChecklistState(kind, dateKey) {
  try {
    return new Set(JSON.parse(localStorage.getItem(checklistStorageKey(kind, dateKey)) || "[]"));
  } catch {
    return new Set();
  }
}
function writeChecklistState(kind, dateKey, checkedSet) {
  try {
    localStorage.setItem(checklistStorageKey(kind, dateKey), JSON.stringify([...checkedSet]));
  } catch {
    // localStorage unavailable (private window, quota, etc.) — checklist
    // just won't persist across a re-render; not worth surfacing an error
    // for a per-device convenience feature.
  }
}

// Shared by gym warm-up/cool-down, cardio warm-up/cool-down, and the daily
// stretch routine — a checkable list (so "did I already do this" survives
// a re-render) with each step's "why" shown underneath it, not just the
// instruction alone.
function checklistHtml(steps, label, kind, dateKey) {
  if (!steps || !steps.length) return "";
  const checked = readChecklistState(kind, dateKey);
  const rows = steps
    .map((s, i) => `
      <li>
        <label class="checklist-item">
          <input type="checkbox" data-checklist-index="${i}" ${checked.has(i) ? "checked" : ""} />
          <span>
            <span class="checklist-step">${s.step}</span>
            <span class="subtle small checklist-why">${s.why}</span>
          </span>
        </label>
      </li>`)
    .join("");
  return `<details class="panel checklist-panel" style="margin-bottom:10px;" data-checklist-kind="${kind}" data-checklist-date="${dateKey || todayKey()}">
    <summary class="link-btn" style="display:inline;">${label} <span class="subtle small checklist-count"></span></summary>
    <ul class="checklist-list">${rows}</ul>
  </details>`;
}

// Wires every checklist rendered inside `container` — call after setting
// .innerHTML, same pattern as the other wireX() helpers in this file.
function wireChecklists(container) {
  container.querySelectorAll("[data-checklist-kind]").forEach((panel) => {
    const kind = panel.dataset.checklistKind;
    const dateKey = panel.dataset.checklistDate;
    const boxes = [...panel.querySelectorAll("[data-checklist-index]")];
    const updateCount = () => {
      const done = boxes.filter((b) => b.checked).length;
      const countEl = panel.querySelector(".checklist-count");
      if (countEl) countEl.textContent = done ? `(${done}/${boxes.length})` : "";
    };
    updateCount();
    boxes.forEach((box) => {
      box.addEventListener("change", () => {
        const current = readChecklistState(kind, dateKey);
        const i = Number(box.dataset.checklistIndex);
        if (box.checked) current.add(i);
        else current.delete(i);
        writeChecklistState(kind, dateKey, current);
        updateCount();
      });
    });
  });
}

// Exercise cues come straight from wger's own description text (no length
// cap at the data layer anymore — a 300-char cap used to cut some off
// mid-sentence, even mid-word). Long ones clamp to a few lines with a
// "Show more" toggle instead, so a long cue doesn't dominate the card.
const CUE_CLAMP_THRESHOLD = 220;
function gymCueHtml(cue) {
  if (!cue || cue.length <= CUE_CLAMP_THRESHOLD) {
    return `<p class="gym-cue">${cue || ""}</p>`;
  }
  return `
    <p class="gym-cue clamped" data-cue>${cue}</p>
    <button type="button" class="link-btn small" data-cue-toggle>Show more</button>`;
}

function exerciseSlotCardHtml(ex, tgt, sets, rowAttrs) {
  const isHold = ex.unit === "sec";
  const rows = sets
    .map((row, j) => `
      <span class="n">${j + 1}</span>
      <input type="number" inputmode="decimal" step="any" min="0" placeholder="lb" value="${row.w}" ${rowAttrs(j, "w")} />
      <input type="number" inputmode="numeric" min="0" placeholder="${tgt.aim?.[j] ?? `${ex.lo}-${ex.hi}`}" value="${row.r}" ${rowAttrs(j, "r")} />
    `)
    .join("");
  return `
    ${ex.image ? `<img src="${ex.image}" alt="${ex.name} form example" loading="lazy" />` : ""}
    ${youtubeSearchLinkHtml(ex.name)}
    ${gymCueHtml(ex.cue)}
    <div class="target-line ${tgt.status}">${tgt.note}</div>
    <div class="sets-grid">
      <span class="hd">Set</span><span class="hd">Weight (lb${ex.inc === 0 ? ", optional" : ""})</span><span class="hd">${isHold ? "Hold (sec)" : "Reps"}</span>
      ${rows}
    </div>
    ${tgt.rest ? `<p class="subtle small gym-rest">Rest ${tgt.rest} between sets</p>` : ""}`;
}

// A click handler shared by every rendered gym-cue "Show more" toggle —
// pure DOM mutation, no re-render, so it can't interfere with (or be wiped
// out by) the slot-level expand/collapse state below.
function wireCueToggles(container) {
  container.querySelectorAll("[data-cue-toggle]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const cue = btn.previousElementSibling;
      const expanded = !cue.classList.contains("clamped");
      cue.classList.toggle("clamped", expanded);
      btn.textContent = expanded ? "Show more" : "Show less";
    });
  });
}

function renderGymSplitSummary() {
  const el = document.getElementById("gym-split-summary");
  if (!split) {
    el.innerHTML = `<p class="subtle">Finish onboarding (or set your availability in Goals) to get a split.</p>`;
    return;
  }
  el.innerHTML = `<h2>${split.name}</h2><p class="subtle small">${split.daysPerWeek} day${split.daysPerWeek === 1 ? "" : "s"}/week. Change this anytime in Goals.</p>`;
}

function gymJumpToDate(newDateKey) {
  selectedDateKey = newDateKey;
  dashboardEditingCard = null; // don't carry an open edit form from one day over to another
  syncLogDatePickers();
  renderGymDayPanel();
  renderDashCalendar();
  renderDashDayPanel();
  renderTodayEntries();
  renderFoodEntries();
  renderDashboard();
}

function gymJumpDay(delta) {
  const d = dateFromKey(selectedDateKey);
  gymJumpToDate(todayKey(new Date(d.getFullYear(), d.getMonth(), d.getDate() + delta)));
}

function renderGymDayPanel() {
  const el = document.getElementById("gym-day-panel");
  if (catalogError) {
    el.innerHTML = `<p class="error">Couldn't load the exercise catalog. <button type="button" class="link-btn" id="retry-catalog">Retry</button></p>`;
    document.getElementById("retry-catalog").addEventListener("click", () => location.reload());
    return;
  }
  if (!exerciseCatalog.length) {
    el.innerHTML = `<p class="subtle">Loading exercise catalog...</p>`;
    return;
  }
  if (!split) {
    el.innerHTML = "";
    return;
  }
  if (!selectedDateKey) selectedDateKey = todayKey();

  const scheduled = scheduledDayTypeFor(selectedDateKey);
  const existing = logForDate(selectedDateKey);
  const dayType = existing?.dayType || scheduled?.dayType;
  const dateLabel = dateFromKey(selectedDateKey).toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" });

  if (!dayType) {
    el.innerHTML = `
      <div class="row" style="justify-content:space-between;align-items:center;margin-bottom:4px;">
        <div class="row" style="align-items:center;gap:8px;">
          <button type="button" class="btn small" id="gym-day-prev">&lsaquo;</button>
          <h2 style="margin:0;">${dateLabel}</h2>
          <button type="button" class="btn small" id="gym-day-next">&rsaquo;</button>
        </div>
      </div>
      <p class="subtle small">${selectedDateKey === todayKey() ? "" : `<button type="button" class="link-btn" id="gym-day-today">Jump to today</button> — `}Pick any date on the <button type="button" class="link-btn" data-switch-view="calendar">Calendar</button> to come straight here.</p>
      <div class="panel">
        <p class="subtle">Rest day — nothing scheduled. Move a training day here?</p>
        <select id="gym-restday-type">
          <option value="" disabled selected>Pick a workout type</option>
          ${distinctDayTypes().map((t) => `<option value="${t}">${t}</option>`).join("")}
        </select>
      </div>`;
    document.getElementById("gym-day-prev").addEventListener("click", () => gymJumpDay(-1));
    document.getElementById("gym-day-next").addEventListener("click", () => gymJumpDay(1));
    document.getElementById("gym-day-today")?.addEventListener("click", () => gymJumpToDate(todayKey()));
    el.querySelector('[data-switch-view="calendar"]')?.addEventListener("click", () => switchView("calendar"));
    document.getElementById("gym-restday-type").addEventListener("change", (e) => {
      swapScheduledDayByType(e.target.value);
    });
    return;
  }

  if (!gymDraft || gymDraft.dateKey !== selectedDateKey || gymDraft.dayType !== dayType) {
    gymDraft = buildGymDraft(selectedDateKey, dayType);
    resetGymExpandState();
  }

  const typeOptions = distinctDayTypes().map((t) => `<option value="${t}" ${t === dayType ? "selected" : ""}>${t}</option>`).join("");

  const slots = slotsForDayType(dayType, selectedDateKey);
  const slotsHtml = slots
    .map((slot, i) => {
      const exId = gymDraft.picks[i];
      const ex = exerciseById.get(exId);
      if (!ex) return "";
      const tgt = targetForUser(historyForExercise(exId, selectedDateKey), ex);
      const options = slot.options
        .map((id) => `<option value="${id}" ${id === exId ? "selected" : ""}>${exerciseById.get(id)?.name || id}</option>`)
        .join("");

      const muscleLabel = slot.muscleLabel || MUSCLE_LABEL_BY_SLOT[slot.label] || "";
      return `
        <details class="gym-slot" data-slot-details="${i}"${expandedGymSlots.has(i) ? " open" : ""}>
          <summary class="gym-slot-summary">
            <div>
              <strong>${muscleLabel || slot.label}</strong>
              <span class="subtle small">${ex.name} &middot; ${gymSlotSummaryLine(ex, gymDraft.sets[i])}</span>
            </div>
            <span class="tab-icon gym-slot-chevron" aria-hidden="true">${icon("chevron-right", { size: 16 })}</span>
          </summary>
          <div class="gym-slot-body">
            <select data-slot-select="${i}">${options}</select>
            ${exerciseSlotCardHtml(ex, tgt, gymDraft.sets[i], (j, field) => `data-slot="${i}" data-set="${j}" data-field="${field}"`)}
            <button type="button" class="btn ghost small" data-add-set="${i}">+ set</button>
          </div>
        </details>`;
    })
    .join("");

  const extraHtml = gymDraft.extra
    .map((item, i) => {
      const ex = exerciseById.get(item.exerciseId);
      if (!ex) return "";
      const tgt = targetForUser(historyForExercise(item.exerciseId, selectedDateKey), ex);
      return `
        <details class="gym-slot" data-extra-details="${i}"${expandedGymExtras.has(i) ? " open" : ""}>
          <summary class="gym-slot-summary">
            <div>
              <strong>${ex.name}</strong>
              <span class="subtle small">${gymSlotSummaryLine(ex, item.sets)}</span>
            </div>
            <span class="row" style="gap:6px;align-items:center;">
              <button type="button" class="remove-btn" data-remove-extra="${i}" title="Remove">&times;</button>
              <span class="tab-icon gym-slot-chevron" aria-hidden="true">${icon("chevron-right", { size: 16 })}</span>
            </span>
          </summary>
          <div class="gym-slot-body">
            ${exerciseSlotCardHtml(ex, tgt, item.sets, (j, field) => `data-extra="${i}" data-set="${j}" data-field="${field}"`)}
            <button type="button" class="btn ghost small" data-add-extra-set="${i}">+ set</button>
          </div>
        </details>`;
    })
    .join("");

  el.innerHTML = `
    <div class="row" style="justify-content:space-between;align-items:center;margin-bottom:4px;flex-wrap:wrap;gap:8px;">
      <div class="row" style="align-items:center;gap:8px;flex:1 1 auto;min-width:0;">
        <button type="button" class="btn small" id="gym-day-prev">&lsaquo;</button>
        <h2 style="margin:0;white-space:nowrap;">${dateLabel}</h2>
        <button type="button" class="btn small" id="gym-day-next">&rsaquo;</button>
      </div>
      <select id="gym-daytype-select" style="flex:1 1 auto;min-width:140px;">${typeOptions}</select>
    </div>
    <p class="subtle small" style="margin-top:0;">${selectedDateKey === todayKey() ? "" : `<button type="button" class="link-btn" id="gym-day-today">Jump to today</button> — `}Pick any date on the <button type="button" class="link-btn" data-switch-view="calendar">Calendar</button> to come straight here.</p>
    ${checklistHtml(WARMUPS_BY_DAYTYPE[dayType], "Warm-up", `warmup-${dayType}`, selectedDateKey)}
    ${slotsHtml}
    ${checklistHtml(COOLDOWNS_BY_DAYTYPE[dayType], "Cool-down", `cooldown-${dayType}`, selectedDateKey)}

    <div class="panel" style="padding:0;background:transparent;border:none;margin:0;">
      <h3>Add any other exercise</h3>
      <p class="subtle small">Not limited to today's suggestions — search the full catalog (${exerciseCatalog.length} exercises) and log anything.</p>
      <input type="text" id="gym-exercise-search" placeholder="Search exercises (e.g. lat pulldown, hip thrust)..." autocomplete="off" />
      <div id="gym-exercise-search-results"></div>
    </div>
    ${extraHtml}

    <label class="small">Notes for today's session (how it felt, anything off — the coach reads these)
      <textarea id="gym-day-notes" rows="2" placeholder="Optional">${gymDraft.notes || ""}</textarea>
    </label>
    <button type="button" class="btn primary" id="gym-save-day">Save day</button>
    <p id="gym-saved" class="subtle small" hidden>Saved.</p>
  `;

  document.getElementById("gym-daytype-select").addEventListener("change", (e) => {
    if (scheduled?.dayType) {
      swapScheduledDayByType(e.target.value);
    } else {
      // Not a scheduled day (e.g. picking a type after already logging one
      // today) — no other weekday to swap with, so just show it.
      gymDraft = buildGymDraft(selectedDateKey, e.target.value);
      resetGymExpandState();
      renderGymDayPanel();
    }
  });

  document.getElementById("gym-day-prev").addEventListener("click", () => gymJumpDay(-1));
  document.getElementById("gym-day-next").addEventListener("click", () => gymJumpDay(1));
  document.getElementById("gym-day-today")?.addEventListener("click", () => gymJumpToDate(todayKey()));
  el.querySelector('[data-switch-view="calendar"]')?.addEventListener("click", () => switchView("calendar"));
  wireChecklists(el);
  // Keep gymDraft.notes current as you type, same as every set's weight/rep
  // input already does — otherwise any other interaction that re-renders
  // this panel (adding a set, swapping an exercise, switching tabs away and
  // back) redraws the textarea from stale state and silently discards
  // whatever was typed but never explicitly saved yet.
  document.getElementById("gym-day-notes")?.addEventListener("input", (e) => {
    gymDraft.notes = e.target.value;
  });

  el.querySelectorAll("[data-slot-select]").forEach((sel) => {
    sel.addEventListener("change", (e) => {
      const i = Number(e.target.dataset.slotSelect);
      gymDraft.picks[i] = Number(e.target.value);
      const ex = exerciseById.get(gymDraft.picks[i]);
      const tgt = targetForUser(historyForExercise(gymDraft.picks[i], selectedDateKey), ex);
      gymDraft.sets[i] = Array.from({ length: ex.sets }, () => ({ w: tgt.weight != null ? String(tgt.weight) : "", r: "" }));
      renderGymDayPanel();
    });
  });

  el.querySelectorAll("[data-add-set]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      const i = Number(e.target.dataset.addSet);
      gymDraft.sets[i].push({ w: "", r: "" });
      renderGymDayPanel();
    });
  });

  el.querySelectorAll("[data-slot][data-set][data-field]").forEach((input) => {
    input.addEventListener("input", (e) => {
      const { slot: i, set: j, field } = e.target.dataset;
      gymDraft.sets[i][j][field] = e.target.value;
    });
  });

  // Extra (free-form) exercises: search the full catalog and log anything,
  // not just today's suggested slots.
  const searchInput = document.getElementById("gym-exercise-search");
  const searchResultsEl = document.getElementById("gym-exercise-search-results");
  searchInput.addEventListener("input", () => {
    const q = searchInput.value.trim().toLowerCase();
    if (q.length < 2) { searchResultsEl.innerHTML = ""; return; }
    const matches = searchExercises(q, exerciseCatalog, 10);
    searchResultsEl.innerHTML = matches.length
      ? `<ul class="entry-list">${matches.map((ex) => `<li class="entry-row"><span>${ex.name} <span class="subtle small">(${ex.category})</span></span><button type="button" class="btn small" data-add-exercise="${ex.id}">Add</button></li>`).join("")}</ul>`
      : `<p class="subtle small">No matches.</p>`;

    searchResultsEl.querySelectorAll("[data-add-exercise]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const exId = Number(btn.dataset.addExercise);
        const ex = exerciseById.get(exId);
        const tgt = targetForUser(historyForExercise(exId, selectedDateKey), ex);
        gymDraft.extra.push({
          exerciseId: exId,
          sets: Array.from({ length: ex.sets }, () => ({ w: tgt.weight != null ? String(tgt.weight) : "", r: "" }))
        });
        searchInput.value = "";
        renderGymDayPanel();
      });
    });
  });

  el.querySelectorAll("[data-remove-extra]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.preventDefault(); // sits inside a <summary> — don't also toggle it open/closed
      e.stopPropagation();
      gymDraft.extra.splice(Number(btn.dataset.removeExtra), 1);
      renderGymDayPanel();
    });
  });

  el.querySelectorAll("[data-slot-details]").forEach((details) => {
    details.addEventListener("toggle", () => {
      const i = Number(details.dataset.slotDetails);
      if (details.open) expandedGymSlots.add(i);
      else expandedGymSlots.delete(i);
    });
  });

  el.querySelectorAll("[data-extra-details]").forEach((details) => {
    details.addEventListener("toggle", () => {
      const i = Number(details.dataset.extraDetails);
      if (details.open) expandedGymExtras.add(i);
      else expandedGymExtras.delete(i);
    });
  });

  wireCueToggles(el);

  el.querySelectorAll("[data-add-extra-set]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const i = Number(btn.dataset.addExtraSet);
      gymDraft.extra[i].sets.push({ w: "", r: "" });
      renderGymDayPanel();
    });
  });

  el.querySelectorAll("[data-extra][data-set][data-field]").forEach((input) => {
    input.addEventListener("input", (e) => {
      const { extra: i, set: j, field } = e.target.dataset;
      gymDraft.extra[i].sets[j][field] = e.target.value;
    });
  });

  document.getElementById("gym-save-day").addEventListener("click", saveGymDay);
}

async function saveGymDay() {
  if (!currentUid || !gymDraft) return;
  const slots = slotsForDayType(gymDraft.dayType, gymDraft.dateKey);
  const slotEntries = slots
    .map((slot, i) => {
      const exId = gymDraft.picks[i];
      const ex = exerciseById.get(exId);
      const sets = gymDraft.sets[i]
        .map((s) => ({ w: Number(s.w) || 0, r: Number(s.r) || 0 }))
        .filter((s) => s.r > 0);
      return sets.length ? { slotLabel: slot.label, exerciseId: exId, exerciseName: ex?.name || "", sets } : null;
    })
    .filter(Boolean);

  const extraEntries = gymDraft.extra
    .map((item) => {
      const ex = exerciseById.get(item.exerciseId);
      const sets = item.sets
        .map((s) => ({ w: Number(s.w) || 0, r: Number(s.r) || 0 }))
        .filter((s) => s.r > 0);
      return sets.length ? { extra: true, exerciseId: item.exerciseId, exerciseName: ex?.name || "", sets } : null;
    })
    .filter(Boolean);

  const entries = [...slotEntries, ...extraEntries];

  if (!entries.length) {
    alert("Log at least one set before saving.");
    return;
  }

  const notes = document.getElementById("gym-day-notes")?.value.trim() || null;

  await setDoc(doc(db, "users", currentUid, "workoutLogs", gymDraft.dateKey), {
    dateKey: gymDraft.dateKey,
    dayType: gymDraft.dayType,
    entries,
    notes,
    updatedAt: Timestamp.now()
  });

  const saved = document.getElementById("gym-saved");
  if (saved) {
    saved.hidden = false;
    setTimeout(() => (saved.hidden = true), 2000);
  }
}

// Tagging a calendar event "Cardio" (see EVENT_CATEGORIES) makes the Gym
// tab aware of it — this is the "add a run to the calendar, see it reflected
// in the Gym tab" sync Adrian asked for.
function upcomingCardioEvents() {
  const today = todayKey();
  const horizon = todayKey(new Date(new Date().getTime() + 7 * 86400000));
  return calendarEvents
    .filter((e) => e.category === "Cardio" && e.dateKey >= today && e.dateKey <= horizon)
    .sort((a, b) => a.dateKey.localeCompare(b.dateKey));
}

function renderGymCardioEntries() {
  const list = document.getElementById("gym-cardio-entries");
  if (!list) return;
  const warmupEl = document.getElementById("gym-cardio-warmup");
  if (warmupEl && !warmupEl.dataset.rendered) {
    warmupEl.innerHTML = checklistHtml(CARDIO_WARMUP, "Warm-up", "cardio-warmup", todayKey()) + checklistHtml(CARDIO_COOLDOWN, "Cool-down", "cardio-cooldown", todayKey());
    wireChecklists(warmupEl);
    warmupEl.dataset.rendered = "1";
  }
  const upcomingEl = document.getElementById("gym-cardio-upcoming");
  if (upcomingEl) {
    const upcoming = upcomingCardioEvents();
    upcomingEl.innerHTML = upcoming.length
      ? `<p class="subtle small">Coming up: ${upcoming
          .map((e) => `${e.title} (${e.dateKey === todayKey() ? "today" : dateFromKey(e.dateKey).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })})`)
          .join(", ")}</p>`
      : "";
  }
  const heading = document.getElementById("gym-cardio-heading");
  if (heading) heading.textContent = `${selectedDateLabel()}'s cardio`;
  const today = entriesForSelectedDate().filter((e) => e.type === "cardio");
  if (!today.length) {
    list.innerHTML = `<li class="entry-row subtle">Nothing logged yet${selectedDateKey && selectedDateKey !== todayKey() ? "" : " today"}.</li>`;
    return;
  }
  list.innerHTML = today
    .map((e) => `
      <li class="entry-row">
        <span>${describeEntry(e)}</span>
        <button class="remove-btn" data-remove-id="${e.id}" title="Delete">&times;</button>
      </li>`)
    .join("");
  list.querySelectorAll("[data-remove-id]").forEach((btn) => {
    btn.addEventListener("click", () => removeEntry(btn.dataset.removeId));
  });
}

function renderGym() {
  if (!document.getElementById("view-gym")) return;
  renderGymSplitSummary();
  renderWeeklyVolume();
  renderGymCardioEntries();
  renderGymDayPanel();
}

// Reverse of gym.js's MUSCLE_GROUPS (key -> Latin names) so a logged
// exercise's `muscles` array (Latin names, from exercises.json) can be
// folded back into the same friendly groups the split-assignment slots
// already use. Built once at module load, not per render.
const MUSCLE_NAME_TO_GROUP = new Map();
for (const [group, names] of Object.entries(MUSCLE_GROUPS)) {
  for (const name of names) MUSCLE_NAME_TO_GROUP.set(name, group);
}
const MUSCLE_GROUP_DISPLAY_NAME = {
  chest: "Chest", lats: "Lats", upperBack: "Upper back", shoulders: "Shoulders",
  biceps: "Biceps", triceps: "Triceps", quads: "Quads", hamstrings: "Hamstrings",
  glutes: "Glutes", calves: "Calves", abs: "Abs"
};

// Weekly training volume (sets/muscle, trailing 7 days) — one well-evidenced
// piece of program design this app didn't surface anywhere before: Schoenfeld,
// Ogborn & Krieger's 2017 dose-response meta-analysis (Journal of Sports
// Sciences) found hypertrophy keeps scaling with weekly sets per muscle,
// roughly through 10-20 sets/week for a natural lifter, with real but
// smaller (and eventually fatigue-driven negative) returns past that.
// Frequency (full body already hits everything 2-3x/week), rest periods,
// and rep ranges by lift type were already baked into gym.js/nutrition.js
// before this — this is the one number nothing in the app computed or
// showed, so there was no way to tell whether a given week's total sets per
// muscle actually landed in a sensible range.
const VOLUME_TARGET_LOW = 10;
const VOLUME_TARGET_HIGH = 20;

// Counts a logged set toward *every* muscle group the exercise actually
// trains (e.g. a squat set counts for both quads and glutes), matching how
// volume is counted in the research this is based on — not split evenly
// across muscles, and not just the "primary" one.
function weeklySetsByMuscle() {
  const week = new Set(last7DateKeys());
  const totals = {};
  for (const log of workoutLogs) {
    if (!week.has(log.dateKey)) continue;
    for (const entry of log.entries) {
      const ex = exerciseById.get(entry.exerciseId);
      const setCount = (entry.sets || []).length;
      if (!ex || !setCount) continue;
      const groups = new Set(ex.muscles.map((m) => MUSCLE_NAME_TO_GROUP.get(m)).filter(Boolean));
      groups.forEach((g) => { totals[g] = (totals[g] || 0) + setCount; });
    }
  }
  return totals;
}

let volumePanelOpen = false; // survives renderWeeklyVolume() replacing its own innerHTML, same pattern as dailyStretchOpen
function renderWeeklyVolume() {
  const el = document.getElementById("fitness-volume");
  if (!el) return;
  const totals = weeklySetsByMuscle();
  const rows = Object.entries(MUSCLE_GROUP_DISPLAY_NAME)
    .map(([group, label]) => {
      const sets = totals[group] || 0;
      const over = sets > VOLUME_TARGET_HIGH;
      const pct = Math.min(100, (sets / VOLUME_TARGET_HIGH) * 100);
      return `
        <li class="volume-row">
          <span class="volume-row-label">${label}</span>
          <div class="bar-track"><div class="bar-fill ${over ? "over" : ""}" style="width:${pct}%"></div></div>
          <span class="volume-row-count subtle small">${sets} set${sets === 1 ? "" : "s"}</span>
        </li>`;
    })
    .join("");
  el.innerHTML = `
    <details class="panel checklist-panel"${volumePanelOpen ? " open" : ""}>
      <summary class="link-btn" style="display:inline;">
        <span class="tab-icon" style="vertical-align:middle;">${icon("bar-chart", { size: 16 })}</span>
        Weekly volume by muscle
      </summary>
      <p class="subtle small" style="margin-top:10px;">Sets logged in the last 7 days per muscle group. Research (Schoenfeld, Ogborn &amp; Krieger, 2017) found hypertrophy keeps scaling with weekly volume roughly through ${VOLUME_TARGET_LOW}-${VOLUME_TARGET_HIGH} sets/muscle/week for a natural lifter, with diminishing returns past that — a guideline to aim near, not a hard rule.</p>
      <ul class="volume-list">${rows}</ul>
    </details>`;
  const detailsEl = el.querySelector("details");
  detailsEl.addEventListener("toggle", () => { volumePanelOpen = detailsEl.open; });
}

// ---------------------------------------------------------------------
// Coach view
// ---------------------------------------------------------------------
function coachNoteHtml(note, showDelete) {
  const list = (items) => (items && items.length ? `<ul>${items.map((i) => `<li>${i}</li>`).join("")}</ul>` : "");
  const change = note.calorieGoalChange;
  const progressionTableHtml = note.progressionTable?.length
    ? `<h4>Next session targets</h4>
       <table class="progression-table">
         <tr><th>Exercise</th><th>This week</th><th>Next time</th></tr>
         ${note.progressionTable.map((p) => `<tr><td>${p.exercise}</td><td>${p.thisWeek}</td><td>${p.nextTime}</td></tr>`).join("")}
       </table>`
    : "";
  return `
    <p>${note.summary || ""}</p>
    ${note.wins?.length ? `<h4>Wins</h4>${list(note.wins)}` : ""}
    ${note.concerns?.length ? `<h4>Worth watching</h4>${list(note.concerns)}` : ""}
    ${note.flags?.length ? `<h4>Flagged</h4>${list(note.flags)}` : ""}
    ${note.suggestions?.length ? `<h4>Try this week</h4>${list(note.suggestions)}` : ""}
    ${progressionTableHtml}
    ${note.exerciseNotes?.length ? `<h4>Exercise notes</h4>${list(note.exerciseNotes)}` : ""}
    ${change ? `
      <p class="subtle small">Suggests ${change > 0 ? "adding" : "cutting"} ${Math.abs(change)} kcal/day.
        <button class="link-btn" data-apply-calorie="${change}">Apply</button>
      </p>` : ""}
    <p class="subtle small" style="margin-top:10px;">Not medical or nutrition advice — a rule-of-thumb estimate from your own logged data. Check with a doctor or dietitian for anything health-related.</p>
    ${showDelete ? `<button type="button" class="link-btn" data-delete-note="${note.id}">Delete this note</button>` : ""}
  `;
}

// Label shown on the collapsed summary row — always identifies which note
// this is (its week), regardless of whether it's open or closed.
function coachNoteSummaryLabel(note) {
  if (note.weekStart && note.weekEnd) {
    const fmt = (key) => dateFromKey(key).toLocaleDateString(undefined, { month: "short", day: "numeric" });
    return `Week of ${fmt(note.weekStart)} – ${fmt(note.weekEnd)}`;
  }
  return "Coach note";
}

// A <details>/<summary> wrapper — collapsible by default with no JS needed
// for the toggle itself, and the label stays visible whether it's open or
// closed so you always know which week's note you're looking at.
function coachNoteCardHtml(note, { showDelete = false, open = false } = {}) {
  return `
    <details class="coach-note-card"${open ? " open" : ""}>
      <summary class="coach-note-summary">
        <span>${coachNoteSummaryLabel(note)}</span>
        <span class="tab-icon coach-note-chevron" aria-hidden="true">${icon("chevron-right", { size: 16 })}</span>
      </summary>
      <div class="coach-note-body">${coachNoteHtml(note, showDelete)}</div>
    </details>`;
}

async function deleteCoachNote(id) {
  if (!currentUid) return;
  await deleteDoc(doc(db, "users", currentUid, "coachNotes", id));
}

function renderCoachNotes() {
  const el = document.getElementById("coach-notes-list");
  if (!coachNotes.length) {
    el.innerHTML = `<p class="subtle">No notes yet — check back after your coach has had a week of activity to look at.</p>`;
    return;
  }
  el.innerHTML = coachNotes
    .map((n, i) => coachNoteCardHtml(n, { showDelete: true, open: i === 0 }))
    .join("");
  wireApplyButtons(el);
  el.querySelectorAll("[data-delete-note]").forEach((btn) => {
    btn.addEventListener("click", () => deleteCoachNote(btn.dataset.deleteNote));
  });
  renderCoachPreview();
}
