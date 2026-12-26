#!/usr/bin/env node
// Copies steps, sleep, weight and cardio from Garmin Connect into one Upkeep
// account, from .github/workflows/sync-garmin.yml. Plain code, no AI.
//
// One-way: Garmin's personal key can only read. The key belongs to one person,
// so it only ever fills the account named by GARMIN_ACCOUNT_EMAIL. Logs are
// public: no health data, email, key or Garmin reply is ever printed.
//
// Usage:  GARMIN_PERSONAL_API_KEY=... GARMIN_ACCOUNT_EMAIL=... node sync-garmin.js

import { Timestamp } from "firebase-admin/firestore";
import { connect, localNow } from "./lib/data.js";
import { readGarmin, planChanges } from "./lib/garmin.js";
import { shiftKey } from "../insights.js";

const HOST = process.env.GARMIN_PERSONAL_API_BASE_URL || "https://personal.connectapi.garmin.com";
const KEY = (process.env.GARMIN_PERSONAL_API_KEY || "").trim();
const EMAIL = (process.env.GARMIN_ACCOUNT_EMAIL || "").trim();
const FIRST_DAYS = 28; // Garmin's limits are 28 to 31 days a request
const USUAL_DAYS = 7;  // a watch can take days to upload

// Raise this when readGarmin changes, so the next run redoes the full 28 days.
const VERSION = 2;

class GarminError extends Error {} // a message that's safe to show

if (!KEY || !EMAIL) {
  console.log("Garmin isn't set up: add GARMIN_PERSONAL_API_KEY and GARMIN_ACCOUNT_EMAIL (see scripts/README.md).");
  process.exit(0);
}

async function call(path, { method = "GET", authorization }) {
  let res;
  try { res = await fetch(HOST + path, { method, headers: { accept: method === "GET" ? "application/json" : "*/*", authorization }, redirect: "error", signal: AbortSignal.timeout(30000) }); }
  catch { throw new GarminError("Garmin didn't answer. It will be tried again."); }
  if (res.status === 401 || (res.status === 403 && method === "POST")) throw new GarminError("Garmin didn't accept the key. It may have expired: make a new one in Garmin Connect.");
  if (res.status === 404 || res.status === 204) return "";
  if (res.status === 429) throw new GarminError("Garmin asked for a break. It will be tried again.");
  if (!res.ok) throw new GarminError(`Garmin had a problem (${res.status}). It will be tried again.`);
  return res.text();
}

const { db, auth } = connect();
let uid;
try { uid = (await auth.getUserByEmail(EMAIL)).uid; }
catch (err) { console.log(err.code === "auth/user-not-found" || err.code === "auth/invalid-email" ? "GARMIN_ACCOUNT_EMAIL isn't the email of an Upkeep account." : `Couldn't look up the account (${err.code || err.name}).`); process.exit(0); }

const user = db.collection("users").doc(uid);
const status = user.collection("meta").doc("garmin");

try {
  const before = (await status.get()).data() || {};
  const to = localNow().dateKey;
  const last = before.lastSyncedAt?.toMillis?.();
  const days = last && before.version === VERSION ? Math.min(FIRST_DAYS, Math.max(USUAL_DAYS, Math.ceil((Date.now() - last) / 86400000) + 2)) : FIRST_DAYS;
  const from = shiftKey(to, -(days - 1));

  const token = (await call("/personalapitoken-service/personal-api/personal-api-key/token", { method: "POST", authorization: `ApiKey ${KEY}` })).trim();
  if (!/^[\w.~+/=-]+$/.test(token)) throw new GarminError("Garmin's sign-in reply wasn't what was expected.");
  const read = async (path) => {
    const text = await call(path, { authorization: `Bearer ${token}` });
    try { return text ? JSON.parse(text) : null; } catch { throw new GarminError("Garmin's reply couldn't be read. It will be tried again."); }
  };
  const wanted = {
    steps: `/usersummary-service/stats/steps/daily/${from}/${to}`,
    summaries: `/usersummary-service/v2/dailysummaries?startDate=${from}&endDate=${to}`,
    sleep: `/sleep-service/sleep/dailySleepSummariesByDate?startDate=${from}&endDate=${to}`,
    weight: `/weight-service/weight/range/${from}/${to}?includeAll=false`,
    activities: `/activitylist-service/activities/search/activities?start=0&limit=200&excludeChildren=false&startDate=${from}&endDate=${to}`
  };
  const names = Object.keys(wanted);
  const results = await Promise.allSettled(names.map((n) => read(wanted[n])));
  const failed = names.filter((n, i) => results[i].status === "rejected");
  if (failed.length === names.length) throw results[0].reason;
  const data = Object.fromEntries(names.map((n, i) => [n, results[i].value]));
  // A full page may have left workouts out, so don't treat any as deleted.
  const activitiesRead = Array.isArray(data.activities) && data.activities.length < 200;

  const existing = (await user.collection("entries").where("dateKey", ">=", from).where("dateKey", "<=", to).get()).docs.map((d) => ({ ...d.data(), id: d.id }));
  const incoming = readGarmin(data);
  const { writes, deletes } = planChanges(incoming, existing, { skip: before.skip, from, to, activitiesRead });

  const batch = db.batch();
  for (const w of writes) batch.set(user.collection("entries").doc(w.id), { ...w.fields, createdAt: Timestamp.fromMillis(w.at) });
  for (const id of deletes) batch.delete(user.collection("entries").doc(id));
  const label = { steps: "steps", summaries: "calories", sleep: "sleep", weight: "weight", activities: "workouts" };
  // Kept in the account, not printed: tells a gap in Garmin from a bug here.
  const found = { days, summaries: data.summaries?.data?.length ?? 0, activities: data.activities?.length ?? 0 };
  for (const g of incoming) found[g.type] = (found[g.type] || 0) + 1;
  const latest = {};
  for (const g of incoming) if (!latest[g.type] || g.dateKey > latest[g.type].dateKey) latest[g.type] = { dateKey: g.dateKey, ...g.fields };
  batch.set(status, { found, latest, lastTriedAt: Timestamp.now(), error: failed.length ? `Couldn't read ${failed.map((n) => label[n]).join(" or ")} this time.` : null, ...(!failed.length && { lastSyncedAt: Timestamp.now(), version: VERSION }) }, { merge: true });
  await batch.commit();
  console.log(`Synced ${days} days: ${writes.length + deletes.length} changes${failed.length ? `, ${failed.length} of ${names.length} parts failed` : ""}.`);
} catch (err) {
  const known = err instanceof GarminError;
  console.log(known ? err.message : `Failed (${err.code || err.name}).`);
  await status.set({ lastTriedAt: Timestamp.now(), error: known ? err.message : "Something went wrong. It will be tried again." }, { merge: true }).catch(() => {});
}
process.exit(0);
