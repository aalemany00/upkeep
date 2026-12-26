// The Food tab: your Diet (editable meals for the day), My meals (foods you
// saved), and what's logged. One food editor is shared by all of them — a
// food can be typed in, built from a database search or barcode, or read off
// a nutrition label, and it's always shown for checking before it's saved.
//
// app.js owns the data and passes it in through `ctx`.

import { searchFoods, lookupBarcode, isBarcode, lookupReady, readLabel, shrinkPhoto } from "./food-lookup.js";
import { esc, debounce } from "./ui.js";

const STARTING_MEALS = [
  { id: "breakfast", label: "Breakfast", category: "breakfast" },
  { id: "lunch", label: "Lunch", category: "lunch" },
  { id: "dinner", label: "Dinner", category: "dinner" },
  { id: "snack1", label: "Snack 1", category: "snack" },
  { id: "snack2", label: "Snack 2", category: "snack" }
];
const MEALS_SHOWN = 8; // before "Show all" and the search box
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const round1 = (n) => Math.round(n * 10) / 10;
const macros = (calories, protein) => `${Math.round(calories || 0)} kcal, ${round1(protein || 0)}g protein`;
const sameFood = (a, b) => a.name.trim().toLowerCase() === b.name.trim().toLowerCase();

export function createFoodView(ctx) {
  const dietEl = document.getElementById("diet-meals");
  const mealsEl = document.getElementById("my-meals");
  const requestsEl = document.getElementById("food-requests");
  const entriesEl = document.getElementById("food-entries");

  // The one open editor, or null.
  // where: "meals" (My meals), "add" (a new Diet meal), or a Diet meal's id
  let editor = null;
  let results = [];     // last search results, for the picker buttons
  let showAllMeals = false;
  let mealSearch = "";

  // -------------------------------------------------------------------
  // Diet data
  // -------------------------------------------------------------------
  function dietMeals() {
    const stored = ctx.diet();
    if (stored?.meals) return stored.meals;
    // First visit: start from the built-in ideas, keeping whatever this
    // device had picked back when picks were saved per device.
    let old = {};
    try { old = JSON.parse(localStorage.getItem(`upkeep.dietPicks.${ctx.uid()}`)) || {}; } catch { /* nothing saved */ }
    return STARTING_MEALS.map((m) => {
      const options = ideasFor(m.category);
      return { ...m, servings: 1, ...asFood(options.find((f) => f.id === old[m.id]) || options[0]) };
    });
  }
  const asFood = (f) => ({ name: f?.name || "", detail: f?.detail || f?.serving || "", calories: Number(f?.calories) || 0, protein: Number(f?.protein) || 0 });
  const ideasFor = (category) => {
    const own = ctx.foodCatalog().filter((f) => f.category === category);
    return own.length ? own : ctx.foodCatalog();
  };
  function updateMeal(id, change) {
    ctx.saveDiet(dietMeals().map((m) => (m.id === id ? { ...m, ...change } : m)));
  }

  // -------------------------------------------------------------------
  // The editor
  // -------------------------------------------------------------------
  function openEditor(where, food = {}, extra = {}) {
    results = [];
    editor = {
      where, id: food.id || null, label: extra.label || "", keep: false, parts: [], query: "", status: "",
      name: food.name || "", calories: food.calories ?? "", protein: food.protein ?? "", serving: food.detail || food.serving || "", source: food.source || "typed"
    };
    render();
    document.querySelector(".food-editor")?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }
  function closeEditor() { editor = null; results = []; render(); }

  function partTotals(p) {
    const grams = p.portions[p.portion].grams * (Number(p.qty) || 0);
    return { calories: (p.per100.calories * grams) / 100, protein: (p.per100.protein * grams) / 100 };
  }
  function recalc() {
    const sum = editor.parts.reduce((a, p) => { const t = partTotals(p); return { c: a.c + t.calories, p: a.p + t.protein }; }, { c: 0, p: 0 });
    editor.calories = Math.round(sum.c);
    editor.protein = round1(sum.p);
    editor.serving = editor.parts.map((p) => `${p.qty} × ${p.portions[p.portion].label} ${p.name}`).join(", ").slice(0, 200);
  }

  function editorHtml() {
    const e = editor;
    const inDiet = e.where !== "meals";
    return `
      <div class="food-editor">
        ${inDiet ? `<label class="small">Meal<input type="text" data-f="label" value="${esc(e.label)}" placeholder="e.g. Post-workout" maxlength="40" /></label>` : ""}
        ${inDiet ? pickListHtml() : ""}
        <label class="small">Look up a food or barcode
          <input type="search" data-f="query" value="${esc(e.query)}" placeholder="e.g. scrambled egg, or 737628064502" autocomplete="off" />
        </label>
        <div data-results>${resultsHtml()}</div>
        ${partsHtml()}
        <div class="row food-photo-row">
          <label class="btn small">Read a nutrition label<input type="file" accept="image/*" data-photo="label" hidden /></label>
          <label class="btn small">Estimate a meal photo<input type="file" accept="image/*" data-photo="meal" hidden /></label>
        </div>
        <p class="small food-status" data-status role="status">${esc(e.status)}</p>
        <label class="small">Food<input type="text" data-f="name" value="${esc(e.name)}" placeholder="What is it?" maxlength="120" /></label>
        <div class="row">
          <label class="small grow">Calories<input type="number" inputmode="decimal" min="0" data-f="calories" value="${esc(e.calories)}" /></label>
          <label class="small grow">Protein (g)<input type="number" inputmode="decimal" min="0" step="0.1" data-f="protein" value="${esc(e.protein)}" /></label>
        </div>
        <label class="small">What that amount is<input type="text" data-f="serving" value="${esc(e.serving)}" placeholder="e.g. 1 bottle, 2 eggs + toast" maxlength="200" /></label>
        ${inDiet ? `<label class="checklist-item small"><input type="checkbox" data-f="keep" ${e.keep ? "checked" : ""} /> <span>Also save it to My meals</span></label>` : ""}
        <div class="row gym-wrap">
          ${e.where === "add"
            ? `<button type="button" class="btn primary small" data-do="save-log">Log it once</button><button type="button" class="btn small" data-do="save">Keep it in my Diet</button>`
            : `<button type="button" class="btn primary small" data-do="save">Save</button><button type="button" class="btn small" data-do="save-log">Save and log</button>`}
          <button type="button" class="btn small" data-do="cancel">Cancel</button>
        </div>
        ${inDiet && e.where !== "add" ? `<button type="button" class="link-btn food-remove" data-do="remove-meal">Remove this meal from my Diet</button>` : ""}
      </div>`;
  }

  function pickListHtml() {
    const meal = dietMeals().find((m) => m.id === editor.where);
    const mine = sortedMeals();
    const option = (f, kind) => `<option value="${kind}:${esc(f.id)}">${esc(f.name)} (${macros(f.calories, f.protein)})</option>`;
    return `
      <label class="small">Pick one
        <select data-pick-food>
          <option value="">Choose from a list</option>
          ${mine.length ? `<optgroup label="My meals">${mine.map((f) => option(f, "mine")).join("")}</optgroup>` : ""}
          <optgroup label="Ideas">${ideasFor(meal?.category).map((f) => option(f, "idea")).join("")}</optgroup>
        </select>
      </label>`;
  }

  function resultsHtml() {
    if (!results.length) return "";
    return `<ul class="food-results">${results.map((f, i) => {
      const portion = f.portions[0];
      const c = (f.per100.calories * portion.grams) / 100;
      const p = (f.per100.protein * portion.grams) / 100;
      return `
        <li>
          <span>${esc(f.name)}${f.brand ? ` <span class="subtle">${esc(f.brand)}</span>` : ""}<span class="subtle small">${macros(c, p)} per ${esc(portion.label)}</span></span>
          <button type="button" class="btn small" data-add-part="${i}">Add</button>
        </li>`;
    }).join("")}</ul>`;
  }

  // Foods added from the database, each with its own amount. Two or more make
  // a meal: eggs, then toast, then butter.
  function partsHtml() {
    if (!editor.parts.length) return "";
    return `<ul class="food-parts">${editor.parts.map((p, i) => `
      <li>
        <span class="food-part-name">${esc(p.name)}</span>
        <input type="number" inputmode="decimal" min="0" step="0.25" value="${esc(p.qty)}" data-part-qty="${i}" aria-label="How many" />
        <select data-part-portion="${i}" aria-label="Portion">${p.portions.map((o, j) => `<option value="${j}" ${j === p.portion ? "selected" : ""}>${esc(o.label)}</option>`).join("")}</select>
        <button type="button" class="remove-btn" data-part-remove="${i}" aria-label="Remove ${esc(p.name)}">&times;</button>
      </li>`).join("")}</ul>`;
  }

  function setStatus(text) {
    if (!editor) return;
    editor.status = text;
    const el = document.querySelector("[data-status]");
    if (el) el.textContent = text;
  }

  const runSearch = debounce(async (q) => {
    const target = editor;
    if (!target || q.trim().length < 3) { results = []; refreshResults(); return; }
    if (!lookupReady && !isBarcode(q)) { setStatus("Food search isn't set up. You can still type the numbers in."); return; }
    setStatus("Searching...");
    try {
      let found;
      if (isBarcode(q)) {
        const hit = await lookupBarcode(q);
        found = hit ? [hit] : [];
      } else found = await searchFoods(q.trim());
      if (editor !== target || editor.query !== q) return; // moved on while waiting
      results = found;
      setStatus(found.length ? "" : isBarcode(q) ? "That barcode isn't in either database. Try a photo of its nutrition label." : "No match. Try fewer words, or type the numbers in.");
    } catch (err) {
      console.error("Food lookup failed", err);
      if (editor === target) setStatus("Couldn't reach the food database. Type the numbers in, or try again in a minute.");
    }
    refreshResults();
  }, 450);
  function refreshResults() {
    const box = document.querySelector("[data-results]");
    if (box) box.innerHTML = resultsHtml();
  }

  function editedFood() {
    const e = editor;
    const calories = Number(e.calories);
    if (!e.name.trim()) { setStatus("Give the food a name first."); return null; }
    if (e.calories === "" || !Number.isFinite(calories) || calories < 0) { setStatus("Fill in the calories first. An estimate is fine."); return null; }
    return { name: e.name.trim(), calories: Math.round(calories), protein: round1(Number(e.protein) || 0), detail: e.serving.trim() };
  }

  function saveEditor(alsoLog) {
    const food = editedFood();
    if (!food) return;
    const e = editor;
    if (e.where === "meals") {
      ctx.saveFood(e.id, { name: food.name, calories: food.calories, protein: food.protein, serving: food.detail, source: e.source });
    } else {
      if (e.keep) keepFood(food, e.source);
      const label = e.label.trim() || "Meal";
      if (e.where !== "add") updateMeal(e.where, { ...food, label });
      else if (!alsoLog) ctx.saveDiet([...dietMeals(), { id: newId(), category: null, servings: 1, label, ...food }]);
    }
    if (alsoLog) log(food, e.where === "meals" || e.where === "add" ? 1 : dietMeals().find((m) => m.id === e.where)?.servings || 1);
    closeEditor();
  }

  // Saving a food you already have updates it instead of making a second one.
  function keepFood(food, source = "typed") {
    const existing = ctx.savedMeals().find((m) => sameFood(m, food));
    ctx.saveFood(existing?.id || null, { name: food.name, calories: food.calories, protein: food.protein || 0, serving: food.detail || food.serving || "", source });
  }

  function log(food, servings = 1) {
    const n = Number(servings) || 1;
    ctx.logFood({
      name: n === 1 ? food.name : `${food.name} (×${n})`,
      calories: Math.round(food.calories * n),
      protein: round1((food.protein || 0) * n)
    });
    ctx.toast(`Logged ${food.name}.`);
  }

  async function handlePhoto(kind, file) {
    const target = editor;
    if (!file || !target) return;
    try {
      if (kind === "label") {
        setStatus("Reading the label. The first time takes a little longer.");
        const found = await readLabel(file, (pct) => { if (editor === target) setStatus(`Reading the label... ${pct}%`); });
        if (editor !== target) return;
        if (found.calories == null && found.protein == null) {
          setStatus("Couldn't read that label. Get closer, keep it flat and well lit, or type the numbers in.");
          return;
        }
        Object.assign(editor, { source: "label", query: "", parts: [] });
        results = [];
        if (found.calories != null) editor.calories = found.calories;
        if (found.protein != null) editor.protein = found.protein;
        if (found.serving) editor.serving = `1 serving: ${found.serving}`;
        const missing = found.calories == null ? "calories" : found.protein == null ? "protein" : "";
        editor.status = missing
          ? `Couldn't make out the ${missing}, so fill that in. Check the rest against the label.`
          : "Read from your label, for one serving. Check it against the photo before saving.";
        render();
      } else {
        setStatus("Preparing your photo...");
        const image = await shrinkPhoto(file);
        if (editor !== target) return;
        const problem = await ctx.sendRequest({ kind: "meal", text: [editor.name, editor.serving].filter((s) => s.trim()).join(". "), image });
        if (editor !== target) return;
        if (problem) { setStatus(problem); return; }
        closeEditor();
        requestsEl.scrollIntoView({ block: "center", behavior: "smooth" });
      }
    } catch (err) {
      console.error("Photo failed", err);
      if (editor === target) setStatus(/picture|photo/i.test(err.message) ? err.message : "Couldn't load the label reader. Check your connection and try again.");
    }
  }

  // -------------------------------------------------------------------
  // Panels
  // -------------------------------------------------------------------
  function dietHtml() {
    const meals = dietMeals();
    const total = meals.reduce((a, m) => ({ c: a.c + m.calories * (m.servings || 1), p: a.p + m.protein * (m.servings || 1) }), { c: 0, p: 0 });
    const goals = ctx.goals();
    const goalText = goals.calorieGoal ? ` Your goal is ${goals.calorieGoal.toLocaleString()} kcal${goals.proteinGoal ? ` and ${goals.proteinGoal}g` : ""}.` : "";
    const card = (m) => {
      if (editor?.where === m.id) return `<div class="log-form diet-card editing">${editorHtml()}</div>`;
      const n = m.servings || 1;
      return `
        <div class="log-form diet-card">
          <h3>${esc(m.label)}</h3>
          <p class="diet-food"><strong>${esc(m.name || "Nothing picked yet")}</strong>${m.detail ? `<span class="subtle small">${esc(m.detail)}</span>` : ""}</p>
          <p class="small"><strong>${macros(m.calories * n, m.protein * n)}</strong></p>
          <div class="row diet-servings">
            <button type="button" class="btn small" data-do="fewer" data-meal="${esc(m.id)}" aria-label="Less ${esc(m.label)}">&minus;</button>
            <span class="small">${n} serving${n === 1 ? "" : "s"}</span>
            <button type="button" class="btn small" data-do="more" data-meal="${esc(m.id)}" aria-label="More ${esc(m.label)}">+</button>
          </div>
          <div class="row gym-wrap">
            <button type="button" class="btn primary small" data-do="log-meal" data-meal="${esc(m.id)}" ${m.name ? "" : "disabled"}>Log this</button>
            <button type="button" class="btn small" data-do="change" data-meal="${esc(m.id)}">Change</button>
            <button type="button" class="btn small" data-do="shuffle" data-meal="${esc(m.id)}">Shuffle</button>
          </div>
        </div>`;
    };
    return `
      <p class="subtle small">This whole list is ${macros(total.c, total.p)}.${goalText}</p>
      <div class="log-grid">
        ${meals.map(card).join("")}
        ${editor?.where === "add"
          ? `<div class="log-form diet-card editing">${editorHtml()}</div>`
          : `<button type="button" class="diet-add" data-do="add-meal">+ Add a meal</button>`}
      </div>`;
  }

  // Foods logged at least three times but not saved yet.
  function frequentFoods() {
    const counts = new Map();
    for (const e of ctx.entries()) {
      if (e.type !== "food" || !e.name || /\(×/.test(e.name)) continue;
      const key = e.name.trim().toLowerCase();
      const c = counts.get(key) || { name: e.name.trim(), calories: e.calories || 0, protein: e.protein || 0, count: 0 };
      c.count++;
      counts.set(key, c);
    }
    const saved = ctx.savedMeals();
    const ideas = ctx.foodCatalog();
    return [...counts.values()]
      .filter((c) => c.count >= 3 && !saved.some((s) => sameFood(s, c)) && !ideas.some((s) => sameFood(s, c)))
      .sort((a, b) => b.count - a.count)
      .slice(0, 6);
  }

  // Pinned first, then whatever was logged (or saved) most recently, so meals
  // you've stopped eating sink without having to be deleted.
  function sortedMeals() {
    const last = new Map();
    for (const e of ctx.entries()) {
      if (e.type !== "food" || !e.name) continue;
      const key = e.name.replace(/ \(×[\d.]+\)$/, "").trim().toLowerCase(); // "Shake (×2)" is still Shake
      last.set(key, Math.max(last.get(key) || 0, e.createdAt?.toMillis?.() || 0));
    }
    const recent = (m) => Math.max(last.get(m.name.trim().toLowerCase()) || 0, m.updatedAt?.toMillis?.() || 0);
    return [...ctx.savedMeals()].sort((a, b) => !!b.pinned - !!a.pinned || recent(b) - recent(a) || a.name.localeCompare(b.name));
  }

  function myMealsHtml() {
    const mine = sortedMeals();
    const words = mine.length > MEALS_SHOWN ? mealSearch.toLowerCase().split(/\s+/).filter(Boolean) : [];
    const found = words.length ? mine.filter((m) => { const text = `${m.name} ${m.serving || ""}`.toLowerCase(); return words.every((w) => text.includes(w)); }) : mine;
    // The one being edited stays on screen whatever the search or order.
    const shown = found.filter((m, i) => showAllMeals || i < MEALS_SHOWN);
    const editing = editor?.where === "meals" && editor.id ? mine.find((m) => m.id === editor.id) : null;
    if (editing && !shown.includes(editing)) shown.unshift(editing);
    const frequent = frequentFoods();
    const row = (m) => (editor?.where === "meals" && editor.id === m.id
      ? `<li class="food-editing">${editorHtml()}</li>`
      : `
        <li class="entry-row food-row">
          <button type="button" class="pin-btn" data-do="pin-mine" data-food="${esc(m.id)}" aria-pressed="${!!m.pinned}" aria-label="Keep ${esc(m.name)} at the top" title="Keep at the top">${m.pinned ? "★" : "☆"}</button>
          <span><strong>${esc(m.name)}</strong><span class="entry-meta">${macros(m.calories, m.protein)}${m.serving ? `. ${esc(m.serving)}` : ""}</span></span>
          <span class="row food-row-actions">
            <input type="number" inputmode="decimal" min="0.25" step="0.25" value="1" data-qty="${esc(m.id)}" aria-label="Servings of ${esc(m.name)}" />
            <button type="button" class="btn primary small" data-do="log-mine" data-food="${esc(m.id)}">Log</button>
            <button type="button" class="btn small" data-do="edit-mine" data-food="${esc(m.id)}">Edit</button>
            <button type="button" class="remove-btn" data-do="delete-mine" data-food="${esc(m.id)}" aria-label="Delete ${esc(m.name)}">&times;</button>
          </span>
        </li>`);
    return `
      ${editor?.where === "meals" && !editor.id ? editorHtml() : `<button type="button" class="btn small" data-do="new-mine">+ New meal</button>`}
      ${mine.length > MEALS_SHOWN ? `<input type="search" class="food-search" data-meal-search value="${esc(mealSearch)}" placeholder="Search your ${mine.length} meals" aria-label="Search My meals" />` : ""}
      ${words.length && !found.length ? `<p class="subtle small">No saved meal matches that.</p>` : ""}
      ${mine.length ? `<ul class="entry-list food-list">${shown.map(row).join("")}</ul>` : `<p class="subtle small">Save anything you eat often and log it again in one tap. It follows your account to every device.</p>`}
      ${found.length > MEALS_SHOWN ? `<button type="button" class="link-btn" data-do="all-mine">${showAllMeals ? "Show fewer" : `Show all ${found.length}`}</button>` : ""}
      ${frequent.length ? `
        <div class="food-frequent">
          <h3>You log these a lot</h3>
          <ul class="entry-list">${frequent.map((f, i) => `
            <li class="entry-row"><span>${esc(f.name)}<span class="entry-meta">${macros(f.calories, f.protein)}. Logged ${f.count} times</span></span>
              <button type="button" class="btn small" data-do="keep-frequent" data-i="${i}">Save</button></li>`).join("")}</ul>
          ${frequent.length > 1 ? `<button type="button" class="link-btn" data-do="keep-all">Save all ${frequent.length}</button>` : ""}
        </div>` : ""}`;
  }

  function renderRequests() {
    const list = ctx.requests().filter((r) => r.kind === "meal" && !r.dismissed);
    requestsEl.hidden = !list.length;
    if (!list.length) { requestsEl.innerHTML = ""; return; }
    requestsEl.innerHTML = `
      <h2>Meal photo estimates</h2>
      <ul class="entry-list">${list.map((r) => {
        const a = r.answer;
        const id = esc(r.id);
        if (r.status === "answered" && a) return `
          <li class="entry-row food-row">
            <span><strong>${esc(a.name)}</strong><span class="entry-meta">About ${macros(a.calories, a.protein)}${a.low && a.high ? `, likely ${Number(a.low)} to ${Number(a.high)} kcal` : ""}</span>${a.note ? `<span class="entry-meta">${esc(a.note)}</span>` : ""}</span>
            <span class="row food-row-actions">
              <button type="button" class="btn primary small" data-do="log-estimate" data-req="${id}">Log</button>
              <button type="button" class="btn small" data-do="keep-estimate" data-req="${id}">Save meal</button>
              <button type="button" class="remove-btn" data-do="drop-request" data-req="${id}" aria-label="Remove this estimate">&times;</button>
            </span>
          </li>`;
        return `
          <li class="entry-row food-row">
            <span>${esc(r.text || "Meal photo")}<span class="entry-meta">${r.status === "failed" ? esc(r.error || "Your coach couldn't estimate this one.") : "Waiting for your coach. This can take a few hours, so log a rough guess if you need today's total now."}</span></span>
            <button type="button" class="remove-btn" data-do="drop-request" data-req="${id}" aria-label="Remove this photo">&times;</button>
          </li>`;
      }).join("")}</ul>`;
  }

  function renderEntries() {
    const heading = document.getElementById("food-entries-heading");
    if (heading) heading.textContent = `${ctx.dateLabel()}'s food`;
    const today = ctx.entriesForDay().filter((e) => e.type === "food");
    const saved = ctx.savedMeals();
    entriesEl.innerHTML = today.length
      ? today.map((e) => `
        <li class="entry-row food-row">
          <span>${esc(e.name)}<span class="entry-meta">${macros(e.calories, e.protein)}</span></span>
          <span class="row food-row-actions">
            ${ctx.isToday() ? "" : `<button type="button" class="link-btn" data-do="again" data-entry="${esc(e.id)}">Log today too</button>`}
            ${saved.some((m) => sameFood(m, e)) || /\(×/.test(e.name) ? "" : `<button type="button" class="link-btn" data-do="keep-entry" data-entry="${esc(e.id)}">Save to My meals</button>`}
            <button type="button" class="remove-btn" data-do="delete-entry" data-entry="${esc(e.id)}" aria-label="Delete ${esc(e.name)}">&times;</button>
          </span>
        </li>`).join("")
      : `<li class="entry-row subtle">Nothing logged yet${ctx.isToday() ? " today" : ""}.</li>`;
    // "You log these a lot" comes from the same entries.
    if (!editor) renderMyMeals();
  }

  // Redraws when data arrives too, so someone typing a search keeps their place.
  function renderMyMeals() {
    const active = document.activeElement;
    const caret = active?.dataset?.mealSearch !== undefined ? active.selectionStart : null;
    mealsEl.innerHTML = ctx.uid() ? myMealsHtml() : "";
    const search = caret === null ? null : mealsEl.querySelector("[data-meal-search]");
    search?.focus({ preventScroll: true });
    search?.setSelectionRange(caret, caret);
  }

  function render() {
    if (!ctx.uid()) { dietEl.innerHTML = ""; mealsEl.innerHTML = ""; renderRequests(); renderEntries(); return; }
    // Typing survives a redraw caused by new data arriving.
    const active = document.activeElement;
    const field = active?.closest?.(".food-editor") ? active.dataset.f : null;
    const caret = field && active.type !== "number" ? active.selectionStart : null;
    dietEl.innerHTML = ctx.dietReady() && ctx.foodCatalog().length ? dietHtml() : `<p class="subtle">Loading your Diet...</p>`;
    renderMyMeals();
    renderRequests();
    renderEntries();
    if (field) {
      const again = document.querySelector(`.food-editor [data-f="${field}"]`);
      again?.focus();
      if (caret != null) try { again.setSelectionRange(caret, caret); } catch { /* not a text field */ }
    }
  }

  // -------------------------------------------------------------------
  // Events
  // -------------------------------------------------------------------
  const meal = (btn) => dietMeals().find((m) => m.id === btn.dataset.meal);
  const mine = (btn) => ctx.savedMeals().find((m) => m.id === btn.dataset.food);
  const entry = (btn) => ctx.entriesForDay().find((e) => e.id === btn.dataset.entry);
  const request = (btn) => ctx.requests().find((r) => r.id === btn.dataset.req);
  const actions = {
    cancel: closeEditor,
    save: () => saveEditor(false),
    "save-log": () => saveEditor(true),
    fewer(btn) { const m = meal(btn); updateMeal(m.id, { servings: Math.max(0.5, (m.servings || 1) - 0.5) }); render(); },
    more(btn) { const m = meal(btn); updateMeal(m.id, { servings: (m.servings || 1) + 0.5 }); render(); },
    "log-meal"(btn) { const m = meal(btn); log(m, m.servings); },
    change(btn) { const m = meal(btn); openEditor(m.id, { ...m, id: null }, { label: m.label }); },
    shuffle(btn) {
      const m = meal(btn);
      const pool = ideasFor(m.category).filter((f) => f.name !== m.name);
      updateMeal(m.id, asFood(pool[Math.floor(Math.random() * pool.length)]));
      render();
    },
    "add-meal": () => openEditor("add"),
    "remove-meal"() {
      const m = dietMeals().find((x) => x.id === editor.where);
      if (!confirm(`Remove ${m.label} from your Diet?`)) return;
      ctx.saveDiet(dietMeals().filter((x) => x.id !== m.id));
      closeEditor();
    },
    "new-mine": () => openEditor("meals"),
    "edit-mine": (btn) => openEditor("meals", mine(btn)),
    "delete-mine"(btn) { const m = mine(btn); if (confirm(`Delete ${m.name} from My meals? What you already logged stays.`)) ctx.deleteFood(m.id); },
    "log-mine"(btn) { log(mine(btn), mealsEl.querySelector(`[data-qty="${CSS.escape(btn.dataset.food)}"]`)?.value); },
    "all-mine"() { showAllMeals = !showAllMeals; renderMyMeals(); },
    "pin-mine"(btn) { const m = mine(btn); ctx.pinFood(m.id, !m.pinned); },
    "keep-frequent": (btn) => keepFood(frequentFoods()[Number(btn.dataset.i)], "history"),
    "keep-all": () => frequentFoods().forEach((f) => keepFood(f, "history")),
    "keep-entry": (btn) => keepFood(entry(btn), "history"),
    again(btn) { const e = entry(btn); ctx.logFood({ name: e.name, calories: e.calories || 0, protein: e.protein || 0 }, ctx.todayKey()); ctx.toast(`Logged ${e.name} for today.`); },
    "delete-entry": (btn) => ctx.removeEntry(btn.dataset.entry),
    "log-estimate"(btn) {
      const r = request(btn);
      ctx.logFood({ name: r.answer.name, calories: r.answer.calories, protein: r.answer.protein, estimated: true }, r.dateKey);
      ctx.toast(`Logged ${r.answer.name} on ${r.dateKey === ctx.todayKey() ? "today" : r.dateKey}.`);
      ctx.dismissRequest(r.id);
    },
    "keep-estimate"(btn) { const r = request(btn); keepFood({ ...r.answer, detail: "Estimated from a photo" }, "photo"); ctx.toast("Saved to My meals."); },
    "drop-request": (btn) => ctx.deleteRequest(btn.dataset.req)
  };

  const view = document.getElementById("view-food");
  view.addEventListener("click", (e) => {
    const btn = e.target.closest("button");
    if (!btn) return;
    if (btn.dataset.foodJump) document.getElementById(btn.dataset.foodJump).closest(".panel").scrollIntoView({ behavior: "smooth", block: "start" });
    else if (btn.dataset.do) actions[btn.dataset.do]?.(btn);
    else if (btn.dataset.addPart !== undefined) {
      const f = results[Number(btn.dataset.addPart)];
      editor.parts.push({ ...f, qty: 1, portion: 0 });
      // A name typed by hand stays; otherwise it's named after what's in it.
      if (!editor.name.trim() || editor.autoName) { editor.name = editor.parts.map((p) => p.name).join(" + ").slice(0, 120); editor.autoName = true; }
      editor.source = "database";
      editor.query = "";
      editor.status = "Set the amount below. Add more foods to build a full meal.";
      results = [];
      recalc();
      render();
    } else if (btn.dataset.partRemove !== undefined) {
      editor.parts.splice(Number(btn.dataset.partRemove), 1);
      if (editor.autoName) editor.name = editor.parts.map((p) => p.name).join(" + ").slice(0, 120);
      recalc();
      render();
    }
  });
  view.addEventListener("input", (e) => {
    const t = e.target;
    if (t.dataset.mealSearch !== undefined) { mealSearch = t.value; renderMyMeals(); return; }
    if (!editor) return;
    if (t.dataset.f === "keep") editor.keep = t.checked;
    else if (t.dataset.f) {
      editor[t.dataset.f] = t.value;
      if (t.dataset.f === "name") editor.autoName = false;
      if (t.dataset.f === "query") runSearch(t.value);
    } else if (t.dataset.partQty !== undefined) {
      editor.parts[Number(t.dataset.partQty)].qty = t.value;
      recalc();
      for (const f of ["calories", "protein", "serving"]) document.querySelector(`.food-editor [data-f="${f}"]`).value = editor[f];
    }
  });
  view.addEventListener("change", (e) => {
    const t = e.target;
    if (!editor) return;
    if (t.dataset.partPortion !== undefined) {
      editor.parts[Number(t.dataset.partPortion)].portion = Number(t.value);
      recalc();
      render();
    } else if (t.dataset.photo) {
      const file = t.files[0];
      t.value = "";
      handlePhoto(t.dataset.photo, file);
    } else if (t.dataset.pickFood !== undefined && t.value) {
      const [kind, id] = [t.value.slice(0, 4), t.value.slice(5)];
      const f = kind === "mine" ? ctx.savedMeals().find((m) => m.id === id) : ctx.foodCatalog().find((m) => String(m.id) === id);
      Object.assign(editor, { name: f.name, calories: f.calories, protein: f.protein, serving: f.detail || f.serving || "", parts: [], autoName: false, source: kind === "mine" ? "mine" : "idea", status: "" });
      render();
    }
  });

  return { render, renderEntries, renderRequests, reset() { editor = null; results = []; showAllMeals = false; mealSearch = ""; render(); } };
}
