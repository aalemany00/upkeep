// The Coach tab's "right now" half: a check-in worked out on the spot from
// your own log (insights.js, plain code), quick answers to common problems,
// and a question box for anything that needs the coach to think about it.
//
// Questions go into a queue in Firestore. A scheduled job picks them up, has
// Claude answer, and writes the answer back (scripts/coach-ask.js) — this page
// never talks to a model itself.

import { checkIn, QUICK_HELP } from "./insights.js";
import { esc } from "./ui.js";

const MAX_QUESTION = 1500;

export function createCoachDesk(ctx) {
  const checkEl = document.getElementById("coach-checkin");
  const helpEl = document.getElementById("coach-quick-help");
  const answersEl = document.getElementById("coach-answers");
  const form = document.getElementById("coach-ask-form");
  const box = document.getElementById("coach-question");
  const status = document.getElementById("coach-ask-status");
  let items = [];
  let showAll = false;
  let sending = false;

  helpEl.innerHTML = QUICK_HELP.map((h) => `
    <details class="coach-help">
      <summary>${esc(h.q)}</summary>
      <p>${esc(h.a)}</p>
      <button type="button" class="link-btn" data-ask="${esc(h.q)} ">Ask about my case</button>
    </details>`).join("");

  function renderCheckIn() {
    if (!ctx.ready()) { checkEl.innerHTML = `<p class="subtle">Looking at your log...</p>`; return; }
    items = checkIn(ctx.checkInData());
    const shown = showAll ? items : items.slice(0, 5);
    checkEl.innerHTML = items.length
      ? `<ul class="coach-items">${shown.map((it, i) => `
          <li class="coach-item ${it.tone}">
            <span class="coach-item-area">${esc(it.area)}</span>
            <strong>${esc(it.title)}</strong>
            <p>${esc(it.text)}</p>
            ${it.ask ? `<button type="button" class="link-btn" data-ask-item="${i}">Ask about this</button>` : ""}
          </li>`).join("")}</ul>
         ${items.length > shown.length ? `<button type="button" class="link-btn" data-show-all>Show ${items.length - shown.length} more</button>` : ""}`
      : `<p class="subtle">Log a meal or a workout and your check-in will show up here.</p>`;
  }

  function renderAnswers() {
    const list = ctx.requests().filter((r) => r.kind === "question");
    answersEl.innerHTML = list.map((r, i) => {
      const a = r.answer;
      const when = r.createdAt?.toDate?.().toLocaleDateString(undefined, { month: "short", day: "numeric" }) || "";
      const body = r.status === "answered" && a
        ? `<p>${esc(a.answer)}</p>
           ${a.steps?.length ? `<h4>What to do</h4><ul>${a.steps.map((s) => `<li>${esc(s)}</li>`).join("")}</ul>` : ""}
           ${a.watchFor ? `<p class="small"><strong>Watch for:</strong> ${esc(a.watchFor)}</p>` : ""}
           <p class="subtle small">Not medical advice. For pain or anything health-related, check with a professional.</p>`
        : `<p class="subtle small">${r.status === "failed" ? esc(r.error || "Your coach couldn't answer this one.") : "Waiting for your coach. Answers usually take a few hours."}</p>`;
      return `
        <details class="coach-note-card"${i === 0 || r.status === "pending" ? " open" : ""}>
          <summary class="coach-note-summary"><span>${esc(r.text)}</span><span class="subtle small">${when}</span></summary>
          <div class="coach-note-body">${body}<button type="button" class="link-btn" data-delete-request="${esc(r.id)}">Delete</button></div>
        </details>`;
    }).join("");
  }

  function startQuestion(text) {
    ctx.switchView("coach");
    box.value = text.slice(0, MAX_QUESTION);
    status.textContent = "";
    form.scrollIntoView({ block: "center", behavior: "smooth" });
    box.focus();
    box.setSelectionRange(box.value.length, box.value.length);
  }

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const text = box.value.trim();
    if (!text || sending) return;
    sending = true;
    status.textContent = "Sending...";
    const problem = await ctx.sendRequest({ kind: "question", text });
    sending = false;
    status.textContent = problem || "Sent. The answer will show up below.";
    if (!problem) box.value = "";
  });
  document.getElementById("view-coach").addEventListener("click", (e) => {
    const t = e.target.closest("[data-ask], [data-ask-item], [data-show-all], [data-delete-request]");
    if (!t) return;
    if (t.dataset.ask !== undefined) startQuestion(t.dataset.ask);
    else if (t.dataset.askItem !== undefined) startQuestion(items[Number(t.dataset.askItem)].ask);
    else if (t.dataset.showAll !== undefined) { showAll = true; renderCheckIn(); }
    else ctx.deleteRequest(t.dataset.deleteRequest);
  });

  function render() { renderCheckIn(); renderAnswers(); }
  return { render, startQuestion, reset() { showAll = false; box.value = ""; status.textContent = ""; render(); } };
}
