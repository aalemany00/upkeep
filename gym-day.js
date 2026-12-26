// The Fitness tab's day panel. One drop-down per body part; everything about
// that body part happens inside it — swap the exercise, add another, log each
// arm separately, rate the effort, write a note, change the targets.
//
// app.js owns the data (Firestore subscriptions, selected date) and passes it
// in through `ctx`; this file owns the draft being edited and its markup.

import {
  targetFor, withCustomTargets, alternativesFor, musclesForSlot, searchExercises,
  formatSets, MUSCLE_LABEL_BY_SLOT, MUSCLE_GROUPS, EFFORT_LEVELS, EFFORT_LABEL
} from "./gym.js";
import { WARMUPS_BY_DAYTYPE, COOLDOWNS_BY_DAYTYPE } from "./warmups.js";
import { icon } from "./icons.js";
import { esc, debounce } from "./ui.js";

// Body parts you can add to any day. Keys are gym.js MUSCLE_GROUPS keys.
const BODY_PARTS = {
  chest: "Chest", lats: "Lats", upperBack: "Upper back", shoulders: "Shoulders", biceps: "Biceps", triceps: "Triceps",
  quads: "Quads", hamstrings: "Hamstrings", glutes: "Glutes", calves: "Calves", abs: "Abs"
};
const OTHER = "Other";
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const PICKER_PAGE = 8;

export function createGymDay(ctx) {
  let draft = null;

  // -------------------------------------------------------------------
  // Lookups
  // -------------------------------------------------------------------
  const prefs = () => ctx.exercisePrefs() || {};
  const customFor = (id) => prefs().byId?.[String(id)];

  function allExercises() {
    return [...customExercises(), ...ctx.catalog()];
  }
  function customExercises() {
    return (prefs().custom || []).filter((e) => !e.deleted);
  }
  function rawExercise(id) {
    return ctx.exerciseById().get(id) || (prefs().custom || []).find((e) => e.id === id) || null;
  }
  // The exercise with this person's own sets / rep range / step applied.
  function exercise(id) {
    const ex = rawExercise(id);
    return ex ? withCustomTargets(ex, customFor(id)) : null;
  }
  function hiddenIds() {
    return new Set(Object.entries(prefs().byId || {}).filter(([, p]) => p.hidden).map(([id]) => id));
  }

  function pastSessions(exerciseId, beforeKey) {
    return ctx.workoutLogs()
      .filter((w) => w.dateKey < beforeKey)
      .sort((a, b) => a.dateKey.localeCompare(b.dateKey))
      .flatMap((w) => (w.entries || []).filter((e) => e.exerciseId === exerciseId && e.sets?.length).map((e) => ({ dateKey: w.dateKey, ...e })));
  }
  function target(exerciseId, dateKey) {
    const goals = ctx.goals();
    return targetFor(pastSessions(exerciseId, dateKey), exercise(exerciseId), {
      minIncrementLb: goals.minIncrementLb || 0,
      dumbbells: goals.dumbbells || []
    });
  }

  function pinnedFor(label, dateKey) {
    const pins = prefs().pins || {};
    const day = String(ctx.dateFromKey(dateKey).getDay());
    const id = pins[day]?.[label] ?? pins.any?.[label];
    return id != null && rawExercise(id) ? id : null;
  }

  // Which body-part drop-down an exercise belongs in when the log doesn't say
  // (anything logged before exercises were tied to a body part).
  function groupKeyForExercise(exerciseId, keys) {
    const muscles = rawExercise(exerciseId)?.muscles || [];
    let best = null;
    let bestScore = 0;
    for (const key of keys) {
      const target = musclesForSlot(key);
      const score = muscles.filter((m) => target.includes(m)).length / (target.length || 1);
      if (score > bestScore) { best = key; bestScore = score; }
    }
    return best || OTHER;
  }

  // -------------------------------------------------------------------
  // Draft
  // -------------------------------------------------------------------
  // { dateKey, dayType, stamp, dirty, groups: [{ key, open, picker, items: [item] }] }
  // item: { exerciseId, name, sets: [{ w, r, l }], perSide, effort, note }
  //   perSide: `l` is the left side's reps and `r` the right's; otherwise `l` is unused.
  function newItem(exerciseId, dateKey) {
    const ex = exercise(exerciseId);
    const tgt = ex ? target(exerciseId, dateKey) : null;
    const w = tgt?.weight ? String(tgt.weight) : "";
    return {
      exerciseId,
      name: ex?.name || "",
      sets: Array.from({ length: ex?.sets || 3 }, () => ({ w, r: "", l: "" })),
      perSide: !!customFor(exerciseId)?.perSide,
      effort: null,
      note: ""
    };
  }

  function itemFromEntry(e) {
    return {
      exerciseId: e.exerciseId,
      name: rawExercise(e.exerciseId)?.name || e.exerciseName || "Exercise",
      sets: (e.sets || []).map((s) => ({
        w: s.w ? String(s.w) : "",
        r: String((e.perSide ? s.right : s.r) ?? ""),
        l: String((e.perSide ? s.left : "") ?? "")
      })),
      perSide: !!e.perSide,
      effort: e.effort || null,
      note: e.note || ""
    };
  }

  const stampOf = (log) => log?.updatedAt?.toMillis?.() || 0;

  function buildDraft(dateKey, dayType) {
    const log = ctx.logForDate(dateKey);
    const entries = log?.entries || [];
    const slotLabels = ctx.slotsForDayType(dayType, dateKey).map((s) => ({ label: s.label, defaultId: s.defaultId }));
    const groups = slotLabels.map((s) => ({ key: s.label, items: [], open: false, picker: null, defaultId: s.defaultId }));
    const find = (key) => {
      let g = groups.find((x) => x.key === key);
      if (!g) { g = { key, items: [], open: false, picker: null }; groups.push(g); }
      return g;
    };
    for (const e of entries) {
      const key = e.slotLabel || groupKeyForExercise(e.exerciseId, groups.map((g) => g.key));
      const group = find(key);
      if (e.extra || !group.items.length) group.items.push(itemFromEntry(e));
      else group.items.unshift(itemFromEntry(e));
    }
    for (const g of groups) {
      if (g.items.length) continue;
      const id = pinnedFor(g.key, dateKey) ?? g.defaultId;
      if (id != null && rawExercise(id)) g.items.push(newItem(id, dateKey));
    }
    return { dateKey, dayType, stamp: stampOf(log), dirty: false, groups };
  }

  // A phone will happily throw away a backgrounded page mid-workout, so
  // unsaved edits are kept on this device until they're saved. A draft made
  // from an older version of the day (it was since saved from another device)
  // is dropped rather than overwriting the newer one.
  const storageKey = (dateKey) => `upkeep-gymdraft-${ctx.uid()}-${dateKey}`;
  const persist = debounce(() => {
    if (!draft?.dirty) return;
    try {
      localStorage.setItem(storageKey(draft.dateKey), JSON.stringify({ ...draft, groups: draft.groups.map(({ picker, ...g }) => g) }));
    } catch { /* storage unavailable — the draft just won't survive a reload */ }
  }, 250);
  function restore(dateKey, dayType) {
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey(dateKey)));
      if (saved && saved.dayType === dayType && saved.stamp === stampOf(ctx.logForDate(dateKey))) return saved;
      if (saved) localStorage.removeItem(storageKey(dateKey));
    } catch { /* unreadable draft — start clean */ }
    return null;
  }
  function touched() {
    draft.dirty = true;
    const el = document.getElementById("gym-save-status");
    if (el) el.textContent = "Not saved yet (kept on this device).";
    persist();
  }

  // -------------------------------------------------------------------
  // Markup
  // -------------------------------------------------------------------
  const groupTitle = (key) => MUSCLE_LABEL_BY_SLOT[key] || BODY_PARTS[key] || key;
  const repsDone = (item, s) => (item.perSide ? Number(s.l) > 0 || Number(s.r) > 0 : Number(s.r) > 0);
  const unitWord = (ex) => (ex.unit === "sec" ? "sec" : "reps");
  const shortDate = (key) => ctx.dateFromKey(key).toLocaleDateString(undefined, { month: "short", day: "numeric" });

  function itemSummary(item) {
    const ex = exercise(item.exerciseId);
    if (!ex) return esc(item.name);
    const done = item.sets.filter((s) => repsDone(item, s)).length;
    const state = done
      ? `${done} set${done === 1 ? "" : "s"} logged${item.effort ? `, ${EFFORT_LABEL[item.effort].toLowerCase()}` : ""}`
      : `${ex.sets} × ${ex.lo}-${ex.hi} ${unitWord(ex)}`;
    return `${esc(ex.name)} &middot; ${state}`;
  }

  function sideGapHtml(item) {
    if (!item.perSide) return "";
    const both = item.sets.filter((s) => Number(s.l) > 0 && Number(s.r) > 0);
    const gap = both.reduce((a, s) => a + Number(s.r) - Number(s.l), 0);
    if (!both.length || gap === 0) return "";
    const weak = gap > 0 ? "Left" : "Right";
    return `${weak} is ${Math.abs(gap)} rep${Math.abs(gap) === 1 ? "" : "s"} behind across ${both.length} set${both.length === 1 ? "" : "s"}. Start each set with your ${weak.toLowerCase()} side and stop the other at the same number.`;
  }

  function setsHtml(item, ex, tgt, at) {
    const hold = ex.unit === "sec";
    const placeholder = (j) => tgt.aim?.[j] ?? `${ex.lo}-${ex.hi}`;
    const repInput = (j, field, value, label) =>
      `<input type="number" inputmode="numeric" min="0" placeholder="${placeholder(j)}" value="${esc(value)}" aria-label="Set ${j + 1} ${label}" ${at} data-set="${j}" data-field="${field}" />`;
    const rows = item.sets.map((s, j) => `
      <span class="n">${j + 1}</span>
      <input type="number" inputmode="decimal" step="any" min="0" placeholder="lb" value="${esc(s.w)}" aria-label="Set ${j + 1} weight in pounds" ${at} data-set="${j}" data-field="w" />
      ${item.perSide ? repInput(j, "l", s.l, "left") + repInput(j, "r", s.r, "right") : repInput(j, "r", s.r, hold ? "seconds" : "reps")}`).join("");
    const head = item.perSide
      ? `<span class="hd">Left</span><span class="hd">Right</span>`
      : `<span class="hd">${hold ? "Hold (sec)" : "Reps"}</span>`;
    return `<div class="sets-grid${item.perSide ? " per-side" : ""}"><span class="hd">Set</span><span class="hd">Weight (lb)</span>${head}${rows}</div>`;
  }

  function customizeHtml(item, ex, group, at) {
    const day = ctx.dateFromKey(draft.dateKey).getDay();
    const pins = prefs().pins || {};
    const pinnedDay = pins[String(day)]?.[group.key] === item.exerciseId;
    const pinnedAny = pins.any?.[group.key] === item.exerciseId;
    return `
      <details class="gym-more">
        <summary class="link-btn">Change targets</summary>
        <div class="gym-target-fields">
          <label class="small">Sets<input type="number" min="1" max="10" value="${ex.sets}" data-target="sets" /></label>
          <label class="small">${ex.unit === "sec" ? "Seconds" : "Reps"} from<input type="number" min="1" value="${ex.lo}" data-target="lo" /></label>
          <label class="small">to<input type="number" min="1" value="${ex.hi}" data-target="hi" /></label>
          <label class="small">Add (lb)<input type="number" min="0" step="0.5" value="${ex.inc || ""}" placeholder="auto" data-target="inc" /></label>
        </div>
        <div class="row gym-wrap">
          <button type="button" class="btn small" data-act="save-targets" ${at}>Save targets</button>
          ${customFor(item.exerciseId)?.hi ? `<button type="button" class="link-btn" data-act="reset-targets" ${at}>Use the defaults</button>` : ""}
        </div>
        ${group.key in MUSCLE_LABEL_BY_SLOT ? `
        <p class="small gym-more-label">Start with this exercise for ${esc(groupTitle(group.key).toLowerCase())}:</p>
        <div class="chip-row">
          <button type="button" class="chip-btn${pinnedDay ? " taken" : ""}" data-act="pin-day" ${at} aria-pressed="${pinnedDay}">Every ${WEEKDAYS[day]}</button>
          <button type="button" class="chip-btn${pinnedAny ? " taken" : ""}" data-act="pin-any" ${at} aria-pressed="${pinnedAny}">Every gym day</button>
        </div>` : ""}
      </details>`;
  }

  function itemHtml(group, gi, item, ii) {
    const at = `data-g="${gi}" data-i="${ii}"`;
    const ex = exercise(item.exerciseId);
    if (!ex) return `<div class="gym-item"><strong>${esc(item.name)}</strong> <button type="button" class="link-btn" data-act="remove" ${at}>Remove</button></div>`;
    const past = pastSessions(item.exerciseId, draft.dateKey);
    const last = past[past.length - 1];
    const tgt = target(item.exerciseId, draft.dateKey);
    const youtube = `https://www.youtube.com/results?search_query=${encodeURIComponent(`${ex.name} exercise form`)}`;
    return `
      <div class="gym-item">
        <div class="gym-item-head">
          <strong>${esc(ex.name)}</strong>
          <span class="row gym-wrap">
            <button type="button" class="btn small" data-act="swap" ${at}>Swap</button>
            <button type="button" class="btn small" data-act="remove" ${at} aria-label="Remove ${esc(ex.name)}">Remove</button>
          </span>
        </div>
        ${group.picker?.mode === "swap" && group.picker.item === ii ? pickerHtml(group, gi) : ""}
        ${last ? `<p class="small gym-last"><strong>Last time (${shortDate(last.dateKey)}):</strong> ${formatSets(last)}${last.effort ? `. ${EFFORT_LABEL[last.effort]}` : ""}${last.note ? `<br /><span class="subtle">“${esc(last.note)}”</span>` : ""}</p>` : ""}
        <div class="target-line ${tgt.status}">${esc(tgt.note)}</div>
        ${setsHtml(item, ex, tgt, at)}
        <div class="row gym-wrap">
          <button type="button" class="btn small" data-act="add-set" ${at}>+ Set</button>
          ${item.sets.length > 1 ? `<button type="button" class="btn small" data-act="drop-set" ${at}>&minus; Set</button>` : ""}
          <button type="button" class="chip-btn${item.perSide ? " taken" : ""}" data-act="per-side" ${at} aria-pressed="${item.perSide}">Log left / right</button>
        </div>
        <p class="small gym-side-gap" data-gap="${gi}-${ii}">${sideGapHtml(item)}</p>
        ${tgt.rest ? `<p class="subtle small gym-rest">Rest ${tgt.rest} between sets</p>` : ""}

        <div>
          <p class="small gym-more-label">How hard was it?</p>
          <div class="chip-row" role="group" aria-label="Effort for ${esc(ex.name)}">
            ${EFFORT_LEVELS.map((e) => `<button type="button" class="chip-btn gym-effort${item.effort === e.id ? " taken" : ""}" data-act="effort" data-effort="${e.id}" ${at} aria-pressed="${item.effort === e.id}">${e.label}<span>${e.hint}</span></button>`).join("")}
          </div>
        </div>
        <label class="small">Notes on this exercise
          <textarea rows="2" data-note ${at} placeholder="How it felt, which band, foot position, which rep went wrong">${esc(item.note)}</textarea>
        </label>
        <button type="button" class="link-btn gym-ask" data-act="ask" ${at}>Ask your coach about this</button>

        <details class="gym-more"${past.length ? "" : " open"}>
          <summary class="link-btn">How to do it</summary>
          ${ex.image ? `<img src="${esc(ex.image)}" alt="${esc(ex.name)} form example" loading="lazy" />` : ""}
          <p class="gym-cue">${esc(ex.cue)}</p>
          <a class="link-btn" href="${youtube}" target="_blank" rel="noopener">Watch form videos &#8599;</a>
        </details>
        ${customizeHtml(item, ex, group, at)}
      </div>`;
  }

  // The picker is shared by "Swap" and "Add another": same list, scoped to
  // this body part, limited to today's equipment unless you say otherwise.
  function pickerHtml(group, gi) {
    const p = group.picker;
    const title = groupTitle(group.key);
    return `
      <div class="gym-picker" data-picker="${gi}">
        <div class="gym-item-head">
          <strong>${p.mode === "swap" ? "Swap for" : `Add for ${esc(title.toLowerCase())}`}</strong>
          <button type="button" class="btn small" data-act="close-picker" data-g="${gi}">Close</button>
        </div>
        <input type="search" data-picker-search="${gi}" value="${esc(p.query)}" placeholder="Search ${esc(title.toLowerCase())} exercises" aria-label="Search exercises" autocomplete="off" />
        <label class="checklist-item small"><input type="checkbox" data-picker-equip="${gi}" ${p.myEquipment ? "checked" : ""} /> <span>Only what I have equipment for</span></label>
        <div data-picker-results="${gi}">${pickerResultsHtml(group, gi)}</div>
        <details class="gym-more"${p.creating ? " open" : ""}>
          <summary class="link-btn">Can't find it? Make your own</summary>
          <div class="gym-custom">
            <input type="text" data-custom="name" placeholder="Exercise name" maxlength="80" aria-label="Exercise name" />
            <select data-custom="kind" aria-label="How it's measured">
              <option value="weight">Weight and reps</option>
              <option value="body">Bodyweight reps</option>
              <option value="time">Timed hold</option>
            </select>
            <button type="button" class="btn primary small" data-act="create-custom" data-g="${gi}">Create and use</button>
          </div>
        </details>
      </div>`;
  }

  function pickerResultsHtml(group, gi) {
    const p = group.picker;
    const equipment = p.myEquipment ? ctx.equipmentFor(draft.dateKey) : null;
    const pool = allExercises();
    const known = group.key in MUSCLE_LABEL_BY_SLOT || group.key in MUSCLE_GROUPS;
    let list = known ? alternativesFor(group.key, pool, { equipment, hiddenIds: hiddenIds(), query: p.query }) : [];
    let elsewhere = [];
    if (p.query.trim().length > 1) {
      const inList = new Set(list.map((e) => e.id));
      elsewhere = searchExercises(p.query, pool, 60).filter((e) => !inList.has(e.id)).slice(0, 5);
    }
    const using = new Set(group.items.map((i) => i.exerciseId));
    list = list.filter((e) => !using.has(e.id));
    const total = list.length;
    const row = (ex) => {
      const past = pastSessions(ex.id, draft.dateKey);
      const last = past[past.length - 1];
      const gear = ex.equipment.filter((q) => !/bodyweight/i.test(q)).join(", ") || "No equipment";
      return `
        <li class="gym-pick">
          <div>
            <strong>${esc(ex.name)}</strong>${ex.tag ? ` <span class="gym-tag">${esc(ex.tag)}</span>` : ""}
            <span class="subtle small">${ex.custom ? "Yours. " : ""}${esc(gear)}${last ? `. Last: ${formatSets(last)}` : ""}</span>
          </div>
          <span class="row">
            <button type="button" class="btn primary small" data-act="pick" data-g="${gi}" data-ex="${esc(ex.id)}">${p.mode === "swap" ? "Use" : "Add"}</button>
            <button type="button" class="link-btn" data-act="hide" data-g="${gi}" data-ex="${esc(ex.id)}" aria-label="Never suggest ${esc(ex.name)}">Hide</button>
          </span>
        </li>`;
    };
    const hiddenCount = [...hiddenIds()].filter((id) => rawExercise(Number(id) || id)?.muscles?.some((m) => musclesForSlot(group.key).includes(m))).length;
    return `
      ${total ? `<ul class="gym-picks">${list.slice(0, p.shown).map(row).join("")}</ul>` : `<p class="subtle small">Nothing here matches${p.myEquipment ? " with your equipment. Untick the box to see everything" : ""}.</p>`}
      ${total > p.shown ? `<button type="button" class="link-btn" data-act="more" data-g="${gi}">Show more (${total - p.shown})</button>` : ""}
      ${elsewhere.length ? `<p class="small gym-more-label">Other matches</p><ul class="gym-picks">${elsewhere.map(row).join("")}</ul>` : ""}
      ${hiddenCount ? `<button type="button" class="link-btn" data-act="unhide" data-g="${gi}">Bring back ${hiddenCount} hidden</button>` : ""}`;
  }

  function groupHtml(group, gi) {
    const summary = group.items.length ? group.items.map(itemSummary).join("<br />") : "Nothing picked. Open to choose one.";
    return `
      <details class="gym-slot" data-group="${gi}"${group.open ? " open" : ""}>
        <summary class="gym-slot-summary">
          <div>
            <strong>${esc(groupTitle(group.key))}</strong>
            <span class="subtle small" data-group-summary="${gi}">${summary}</span>
          </div>
          <span class="tab-icon gym-slot-chevron" aria-hidden="true">${icon("chevron-right", { size: 16 })}</span>
        </summary>
        <div class="gym-slot-body">
          ${group.items.map((item, ii) => itemHtml(group, gi, item, ii)).join("")}
          ${group.picker?.mode === "add" ? pickerHtml(group, gi) : `<button type="button" class="btn" data-act="add" data-g="${gi}">+ Add another ${esc(groupTitle(group.key).toLowerCase())} exercise</button>`}
        </div>
      </details>`;
  }

  function navHtml(dateLabel, extra = "") {
    const today = ctx.selectedDateKey() === ctx.todayKey();
    return `
      <div class="row gym-day-nav">
        <div class="row" style="align-items:center;gap:8px;flex:1 1 auto;min-width:0;">
          <button type="button" class="btn small" data-act="prev" aria-label="Previous day">&lsaquo;</button>
          <h2 style="margin:0;white-space:nowrap;">${dateLabel}</h2>
          <button type="button" class="btn small" data-act="next" aria-label="Next day">&rsaquo;</button>
        </div>
        ${extra}
      </div>
      <p class="subtle small" style="margin-top:0;">${today ? "" : `<button type="button" class="link-btn" data-act="today">Jump to today</button>. `}Pick any date on the <button type="button" class="link-btn" data-act="calendar">Calendar</button>.</p>`;
  }

  function lastWorkout(dayType, dateKey) {
    return ctx.workoutLogs()
      .filter((w) => w.dateKey < dateKey && w.dayType === dayType && (w.entries || []).length > 2)
      .sort((a, b) => b.dateKey.localeCompare(a.dateKey))[0] || null;
  }

  function render() {
    const el = document.getElementById("gym-day-panel");
    if (!el) return;
    if (ctx.catalogError()) {
      el.innerHTML = `<p class="error">Couldn't load the exercise catalog. <button type="button" class="link-btn" data-act="reload">Retry</button></p>`;
      return;
    }
    if (!ctx.catalog().length) { el.innerHTML = `<p class="subtle">Loading exercise catalog...</p>`; return; }
    if (!ctx.split()) { el.innerHTML = ""; return; }
    // Until the saved days have arrived, a fresh draft would hide them.
    if (!ctx.ready()) { el.innerHTML = `<p class="subtle">Loading your workouts...</p>`; return; }

    const dateKey = ctx.selectedDateKey();
    const scheduled = ctx.scheduledDayTypeFor(dateKey);
    const log = ctx.logForDate(dateKey);
    const dayType = (draft?.dateKey === dateKey && draft.override) || log?.dayType || scheduled?.dayType;
    const dateLabel = ctx.dateFromKey(dateKey).toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" });
    const types = ctx.dayTypes();

    if (!dayType) {
      draft = null;
      el.innerHTML = `
        ${navHtml(dateLabel)}
        <div class="panel">
          <p class="subtle">Rest day, nothing scheduled. Training anyway?</p>
          <select data-restday aria-label="Workout type">
            <option value="" disabled selected>Pick a workout type</option>
            ${types.map((t) => `<option value="${esc(t)}">${esc(t)}</option>`).join("")}
          </select>
        </div>`;
      return;
    }

    if (!draft || draft.dateKey !== dateKey || draft.dayType !== dayType) {
      draft = restore(dateKey, dayType) || buildDraft(dateKey, dayType);
    }

    const typeOptions = [...new Set([...types, dayType])]
      .map((t) => `<option value="${esc(t)}" ${t === dayType ? "selected" : ""}>${esc(t)}</option>`).join("");
    const used = new Set(draft.groups.map((g) => groupTitle(g.key)));
    const parts = Object.entries(BODY_PARTS).filter(([, label]) => !used.has(label));
    const previous = lastWorkout(dayType, dateKey);
    const started = draft.groups.some((g) => g.items.some((i) => i.sets.some((s) => repsDone(i, s))));

    el.innerHTML = `
      ${navHtml(dateLabel, `<select data-daytype aria-label="Workout type" style="flex:1 1 auto;min-width:140px;">${typeOptions}</select>`)}
      ${previous && !started ? `<div class="gym-repeat"><button type="button" class="btn small" data-act="repeat">Use the same exercises as ${shortDate(previous.dateKey)}</button></div>` : ""}
      ${ctx.checklistHtml(WARMUPS_BY_DAYTYPE[dayType], "Warm-up", `warmup-${dayType}`, dateKey)}
      ${draft.groups.map(groupHtml).join("")}
      ${parts.length ? `
        <select data-add-part class="gym-add-part" aria-label="Train another body part today">
          <option value="" selected>+ Train another body part today</option>
          ${parts.map(([key, label]) => `<option value="${key}">${label}</option>`).join("")}
        </select>` : ""}
      ${ctx.checklistHtml(COOLDOWNS_BY_DAYTYPE[dayType], "Cool-down", `cooldown-${dayType}`, dateKey)}
      <div class="gym-save-bar">
        <button type="button" class="btn primary" data-act="save">Save day</button>
        <span class="subtle small" id="gym-save-status" role="status">${draft.dirty ? "Not saved yet (kept on this device)." : log ? "Saved." : ""}</span>
      </div>
      <p class="subtle small">Something to say about the whole day? That's in the <button type="button" class="link-btn" data-act="day-note">Log tab's day note</button>.</p>`;
    ctx.wireChecklists(el);
  }

  // -------------------------------------------------------------------
  // Saving
  // -------------------------------------------------------------------
  function entryFrom(group, item, index) {
    const sets = item.sets.filter((s) => repsDone(item, s)).map((s) => {
      const w = Number(s.w) || 0;
      if (!item.perSide) return { w, r: Number(s.r) };
      const left = Number(s.l) || 0;
      const right = Number(s.r) || 0;
      // The weaker side is the honest number to progress from.
      return { w, r: left && right ? Math.min(left, right) : left || right, left, right };
    });
    if (!sets.length) return null;
    return {
      slotLabel: group.key,
      exerciseId: item.exerciseId,
      exerciseName: exercise(item.exerciseId)?.name || item.name,
      sets,
      ...(index > 0 ? { extra: true } : {}),
      ...(item.perSide ? { perSide: true } : {}),
      ...(item.effort ? { effort: item.effort } : {}),
      ...(item.note.trim() ? { note: item.note.trim() } : {})
    };
  }

  async function save(button) {
    const status = document.getElementById("gym-save-status");
    const entries = draft.groups.flatMap((g) => g.items.map((item, i) => entryFrom(g, item, i)).filter(Boolean));
    if (!entries.length) {
      status.textContent = "Fill in the reps for at least one set first.";
      return;
    }
    const saving = draft;
    button.disabled = true;
    status.textContent = "Saving...";
    try {
      await ctx.saveWorkout(saving.dateKey, { dayType: saving.dayType, entries });
      saving.dirty = false;
      saving.stamp = stampOf(ctx.logForDate(saving.dateKey));
      try { localStorage.removeItem(storageKey(saving.dateKey)); } catch { /* nothing to clear */ }
      render();
    } catch (err) {
      console.error("Could not save the workout", err);
      status.textContent = "Couldn't save. Your sets are still here, so check your connection and try again.";
      button.disabled = false;
    }
  }

  // -------------------------------------------------------------------
  // Events — one listener per type on the panel itself, so re-rendering
  // never needs re-wiring.
  // -------------------------------------------------------------------
  function parseId(raw) {
    return /^\d+$/.test(raw) ? Number(raw) : raw;
  }
  function openPicker(group, mode, item) {
    group.open = true;
    group.picker = { mode, item, query: "", myEquipment: true, shown: PICKER_PAGE, creating: false };
  }
  function choose(group, exerciseId) {
    const item = newItem(exerciseId, draft.dateKey);
    if (group.picker.mode === "swap") group.items[group.picker.item] = item;
    else group.items.push(item);
    group.picker = null;
    touched();
    render();
  }

  const actions = {
    prev: () => ctx.jumpDay(-1),
    next: () => ctx.jumpDay(1),
    today: () => ctx.jumpTo(ctx.todayKey()),
    calendar: () => ctx.switchView("calendar"),
    reload: () => location.reload(),
    "day-note": () => ctx.openDayNote(),
    save: (_, __, btn) => save(btn),
    repeat() {
      const previous = lastWorkout(draft.dayType, draft.dateKey);
      const keys = draft.groups.map((g) => g.key);
      for (const g of draft.groups) g.items = [];
      for (const e of previous.entries) {
        if (!rawExercise(e.exerciseId)) continue;
        const key = keys.includes(e.slotLabel) ? e.slotLabel : groupKeyForExercise(e.exerciseId, keys);
        let g = draft.groups.find((x) => x.key === key);
        if (!g) { g = { key, items: [], open: false, picker: null }; draft.groups.push(g); }
        if (g.items.some((i) => i.exerciseId === e.exerciseId)) continue;
        const item = newItem(e.exerciseId, draft.dateKey);
        item.perSide = item.perSide || !!e.perSide;
        g.items.push(item);
      }
      for (const g of draft.groups) {
        if (!g.items.length && g.defaultId != null) g.items.push(newItem(pinnedFor(g.key, draft.dateKey) ?? g.defaultId, draft.dateKey));
      }
      touched();
      render();
    },
    swap(group, item, btn) { openPicker(group, "swap", Number(btn.dataset.i)); render(); },
    add(group) { openPicker(group, "add"); render(); },
    "close-picker"(group) { group.picker = null; render(); },
    pick(group, _, btn) { choose(group, parseId(btn.dataset.ex)); },
    more(group, _, btn) { group.picker.shown += 12; refreshResults(group, Number(btn.dataset.g)); },
    async hide(group, _, btn) {
      await ctx.savePrefs({ byId: { [btn.dataset.ex]: { hidden: true } } });
      if (group.picker) refreshResults(group, Number(btn.dataset.g));
    },
    async unhide(group, _, btn) {
      const byId = Object.fromEntries([...hiddenIds()].map((id) => [id, { hidden: false }]));
      await ctx.savePrefs({ byId });
      if (group.picker) refreshResults(group, Number(btn.dataset.g));
    },
    async "create-custom"(group, _, btn) {
      const box = btn.closest(".gym-custom");
      const name = box.querySelector('[data-custom="name"]').value.trim();
      const kind = box.querySelector('[data-custom="kind"]').value;
      if (!name) { box.querySelector('[data-custom="name"]').focus(); return; }
      const shape = {
        weight: { lo: 8, hi: 12, inc: 5, unit: "reps" },
        body: { lo: 8, hi: 20, inc: 0, unit: "reps" },
        time: { lo: 20, hi: 60, inc: 0, unit: "sec" }
      }[kind];
      const ex = {
        id: `c${Date.now().toString(36)}`, custom: true, name, category: groupTitle(group.key), muscles: musclesForSlot(group.key),
        equipment: ["Bodyweight"], image: null, cue: "One of your own exercises. Use the notes to keep track of how you set it up.", sets: 3, ...shape
      };
      await ctx.savePrefs({ custom: [...(prefs().custom || []), ex] });
      choose(group, ex.id);
    },
    remove(group, item, btn) {
      const logged = item.sets.some((s) => repsDone(item, s));
      if (logged && !confirm(`Remove ${item.name} and the sets you typed for it?`)) return;
      group.items.splice(Number(btn.dataset.i), 1);
      group.picker = null;
      touched();
      render();
    },
    "add-set"(group, item) {
      const last = item.sets[item.sets.length - 1];
      item.sets.push({ w: last?.w || "", r: "", l: "" });
      touched();
      render();
    },
    "drop-set"(group, item) { item.sets.pop(); touched(); render(); },
    "per-side"(group, item) {
      item.perSide = !item.perSide;
      touched();
      render();
      ctx.savePrefs({ byId: { [String(item.exerciseId)]: { perSide: item.perSide } } });
    },
    effort(group, item, btn) {
      item.effort = item.effort === btn.dataset.effort ? null : btn.dataset.effort;
      btn.parentElement.querySelectorAll("[data-effort]").forEach((b) => {
        const on = b.dataset.effort === item.effort;
        b.classList.toggle("taken", on);
        b.setAttribute("aria-pressed", on);
      });
      touched();
      refreshSummary(Number(btn.dataset.g));
    },
    ask(group, item) {
      const logged = entryFrom(group, item, 0);
      const sets = logged ? formatSets(logged) : "";
      ctx.askCoach(`About ${exercise(item.exerciseId)?.name || item.name}${sets ? ` (today: ${sets})` : ""}: ${item.note.trim()}`);
    },
    async "save-targets"(group, item, btn) {
      const box = btn.closest(".gym-more");
      const custom = {};
      box.querySelectorAll("[data-target]").forEach((i) => { custom[i.dataset.target] = Number(i.value) || 0; });
      if (!custom.sets || !custom.lo || !custom.hi) return;
      if (custom.hi < custom.lo) custom.hi = custom.lo;
      await ctx.savePrefs({ byId: { [String(item.exerciseId)]: custom } });
      render();
    },
    async "reset-targets"(group, item) {
      await ctx.savePrefs({ byId: { [String(item.exerciseId)]: { sets: 0, lo: 0, hi: 0, inc: 0 } } });
      render();
    },
    "pin-day": (group, item) => togglePin(String(ctx.dateFromKey(draft.dateKey).getDay()), group, item),
    "pin-any": (group, item) => togglePin("any", group, item)
  };

  async function togglePin(day, group, item) {
    const on = prefs().pins?.[day]?.[group.key] === item.exerciseId;
    await ctx.savePrefs({ pins: { [day]: { [group.key]: on ? null : item.exerciseId } } });
    render();
  }
  function refreshResults(group, gi) {
    const box = document.querySelector(`[data-picker-results="${gi}"]`);
    if (box) box.innerHTML = pickerResultsHtml(group, gi);
  }
  function refreshSummary(gi) {
    const box = document.querySelector(`[data-group-summary="${gi}"]`);
    if (box) box.innerHTML = draft.groups[gi].items.map(itemSummary).join("<br />");
  }

  const panel = document.getElementById("gym-day-panel");
  panel.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-act]");
    if (!btn) return;
    const group = draft?.groups[Number(btn.dataset.g)];
    actions[btn.dataset.act]?.(group, group?.items[Number(btn.dataset.i)], btn);
  });
  panel.addEventListener("input", (e) => {
    const t = e.target;
    if (t.dataset.pickerSearch !== undefined) {
      const group = draft.groups[Number(t.dataset.pickerSearch)];
      group.picker.query = t.value;
      group.picker.shown = PICKER_PAGE;
      refreshResults(group, Number(t.dataset.pickerSearch));
      return;
    }
    const item = draft?.groups[Number(t.dataset.g)]?.items[Number(t.dataset.i)];
    if (!item) return;
    if (t.dataset.note !== undefined) { item.note = t.value; touched(); return; }
    if (t.dataset.field) {
      item.sets[Number(t.dataset.set)][t.dataset.field] = t.value;
      touched();
      refreshSummary(Number(t.dataset.g));
      const gap = panel.querySelector(`[data-gap="${t.dataset.g}-${t.dataset.i}"]`);
      if (gap) gap.textContent = sideGapHtml(item);
    }
  });
  panel.addEventListener("change", (e) => {
    const t = e.target;
    if (t.dataset.pickerEquip !== undefined) {
      const group = draft.groups[Number(t.dataset.pickerEquip)];
      group.picker.myEquipment = t.checked;
      refreshResults(group, Number(t.dataset.pickerEquip));
    } else if (t.dataset.restday !== undefined) {
      ctx.moveTrainingDayHere(t.value);
    } else if (t.dataset.daytype !== undefined) {
      const type = t.value;
      if (ctx.scheduledDayTypeFor(draft.dateKey)?.dayType && !ctx.logForDate(draft.dateKey)) ctx.moveTrainingDayHere(type);
      else { draft = { ...buildDraft(draft.dateKey, type), override: type }; render(); }
    } else if (t.dataset.addPart !== undefined && t.value) {
      const group = { key: t.value, items: [], open: true, picker: null };
      draft.groups.push(group);
      openPicker(group, "add");
      render();
      document.querySelector(`[data-group="${draft.groups.length - 1}"]`)?.scrollIntoView({ block: "start", behavior: "smooth" });
    }
  });
  // `toggle` doesn't bubble, so catch it on the way down.
  panel.addEventListener("toggle", (e) => {
    const gi = e.target.dataset?.group;
    if (gi !== undefined && draft?.groups[Number(gi)]) draft.groups[Number(gi)].open = e.target.open;
  }, true);

  return {
    render,
    // New data arrived underneath the draft. Edits in progress win; an
    // untouched draft is rebuilt from what's now stored.
    refresh() {
      if (draft && !draft.dirty) {
        const open = new Set(draft.groups.filter((g) => g.open).map((g) => g.key));
        const pickers = new Map(draft.groups.filter((g) => g.picker).map((g) => [g.key, g.picker]));
        const { dateKey, dayType, override } = draft;
        draft = { ...buildDraft(dateKey, dayType), override };
        for (const g of draft.groups) { g.open = open.has(g.key); g.picker = pickers.get(g.key) || null; }
      }
      render();
    },
    reset() { draft = null; },
    exercise,
    // Used for the very first render of a freshly chosen type on a rest day.
    useDayType(dateKey, type) { draft = { ...buildDraft(dateKey, type), override: type }; render(); }
  };
}
