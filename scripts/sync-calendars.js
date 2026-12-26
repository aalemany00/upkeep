#!/usr/bin/env node
// Copies imported calendars (Apple, Google, Outlook, Canvas...) into the app.
// Browsers aren't allowed to read calendar links, so this does it for them,
// from .github/workflows/sync-calendars.yml. Plain code, no AI.
//
// One-way: nothing is ever sent back to the calendar. Anyone can add a link,
// and logs are public, so links, names and events are never printed.
//
// Usage:  node sync-calendars.js
//         ONLY_USER=<uid> node sync-calendars.js    one account, for testing

import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";
import { Timestamp } from "firebase-admin/firestore";
import { connect, localNow, DEFAULT_TIMEZONE } from "./lib/data.js";
import { readCalendar, fingerprint, validZone } from "./lib/ics.js";
import { shiftKey } from "../insights.js";
import { normalizeFeedUrl } from "../calendar.js";

const EVERY_HOURS = 3;        // unless someone taps Sync
const PER_USER = 10;
const MAX_BYTES = 5_000_000;
const DAYS_BACK = 31;
const DAYS_AHEAD = 365;
const BATCH = 400;

class FeedError extends Error {} // a message that's safe to show the user

// This runs on a machine that holds the Firebase admin key, so a link may
// only lead to a public https address.
const privateNets = new BlockList();
for (const [net, bits] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 3]]) privateNets.addSubnet(net, bits, "ipv4");
// IPv4 written as IPv6 (::ffff:127.0.0.1) is matched by the rules above.
for (const [net, bits] of [["::", 96], ["64:ff9b::", 96], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8]]) privateNets.addSubnet(net, bits, "ipv6");

async function checkAddress(url) {
  if (url.protocol !== "https:" || (url.port && url.port !== "443") || url.username) throw new FeedError("That link has to start with https:// or webcal://.");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const found = isIP(host) ? [{ address: host, family: isIP(host) }] : await lookup(host, { all: true }).catch(() => []);
  if (!found.length) throw new FeedError("That address doesn't exist. Check the link.");
  if (found.some((a) => privateNets.check(a.address, a.family === 6 ? "ipv6" : "ipv4"))) throw new FeedError("That link isn't a public calendar.");
}

async function download(link) {
  let url;
  try { url = new URL(normalizeFeedUrl(String(link ?? "")).replace(/^http:/i, "https:")); } catch { throw new FeedError("That isn't a link. Copy it again from your calendar app."); }
  const signal = AbortSignal.timeout(20000);
  for (let hop = 0; hop < 5; hop++) {
    await checkAddress(url);
    let res;
    try { res = await fetch(url, { redirect: "manual", signal, headers: { accept: "text/calendar, */*;q=0.5" } }); }
    catch { throw new FeedError("The calendar didn't answer. It will be tried again."); }
    const next = res.headers.get("location");
    if (res.status >= 300 && res.status < 400 && next) { await res.body?.cancel(); url = new URL(next, url); continue; }
    if ([400, 401, 403, 404, 410].includes(res.status)) throw new FeedError("The calendar isn't shared publicly, or the link has changed.");
    if (!res.ok) throw new FeedError("The calendar didn't answer. It will be tried again.");
    const chunks = [];
    let size = 0;
    for await (const chunk of res.body) {
      size += chunk.length;
      if (size > MAX_BYTES) throw new FeedError("That calendar is too big to import.");
      chunks.push(chunk);
    }
    return Buffer.concat(chunks).toString("utf8");
  }
  throw new FeedError("That link redirects too many times.");
}

async function syncFeed(db, ref, feed) {
  const zone = validZone(feed.timeZone) ? feed.timeZone : DEFAULT_TIMEZONE;
  const today = localNow(zone).dateKey;
  const from = shiftKey(today, -DAYS_BACK);
  const text = await download(feed.url);
  let events;
  try { events = readCalendar(text, { from, to: shiftKey(today, DAYS_AHEAD), zone }); }
  catch { throw new FeedError("That link opened, but it isn't a calendar feed."); }

  const color = /^#[0-9a-f]{6}$/i.test(feed.color) ? feed.color : "#4f8ef7";
  const hash = fingerprint([color, events]);
  const done = { lastSyncedAt: Timestamp.now(), lastSyncError: null, eventCount: events.length, contentHash: hash };
  if (hash === feed.contentHash) { await ref.update(done); return "unchanged"; }

  const col = ref.parent.parent.collection("calendarEvents");
  const existing = (await col.where("feedId", "==", ref.id).get()).docs;
  const byUid = new Map(existing.map((d) => [d.data().externalUid, d]));
  const writes = [];
  for (const e of events) {
    const prior = byUid.get(e.externalUid);
    if (prior?.data().userEdited) continue; // changed or deleted in the app: leave it
    const fields = { ...e, feedId: ref.id, source: "feed", color };
    if (!prior) writes.push((b) => b.set(col.doc(`feed-${fingerprint([ref.id, e.externalUid])}`), { ...fields, createdAt: Timestamp.now() }));
    else if (Object.entries(fields).some(([k, v]) => prior.data()[k] !== v)) writes.push((b) => b.set(prior.ref, fields, { merge: true }));
  }
  // Gone from the calendar. Days that have already scrolled past are kept.
  const current = new Set(events.map((e) => e.externalUid));
  for (const d of existing) {
    const e = d.data();
    if (!current.has(e.externalUid) && !e.userEdited && (e.endDateKey || e.dateKey) >= from) writes.push((b) => b.delete(d.ref));
  }
  for (let i = 0; i < Math.max(1, writes.length); i += BATCH) {
    const batch = db.batch();
    for (const write of writes.slice(i, i + BATCH)) write(batch);
    // update() fails if the calendar was removed meanwhile, which takes the
    // whole batch with it, so no events are left behind without a calendar.
    batch.update(ref, i + BATCH >= writes.length ? done : { lastSyncError: null });
    await batch.commit();
  }
  return `${writes.length} changes`;
}

const { db } = connect();
const ms = (t) => t?.toMillis?.() || 0;
const perUser = new Map();
const due = (await db.collectionGroup("calendarFeeds").get()).docs
  .map((d) => ({ ref: d.ref, feed: d.data() }))
  .filter(({ feed }) => feed.url) // the old browser sync could leave empty ones behind
  .filter(({ ref }) => !process.env.ONLY_USER || ref.parent.parent?.id === process.env.ONLY_USER)
  .filter(({ ref }) => { const uid = ref.parent.parent?.id; perUser.set(uid, (perUser.get(uid) || 0) + 1); return uid && perUser.get(uid) <= PER_USER; })
  .filter(({ feed }) => !ms(feed.lastTriedAt) || ms(feed.syncRequestedAt) > ms(feed.lastTriedAt) || Date.now() - ms(feed.lastTriedAt) > EVERY_HOURS * 3600000)
  .sort((a, b) => ms(a.feed.lastTriedAt) - ms(b.feed.lastTriedAt));
console.log(`${due.length} calendars to sync.`);

for (const [i, { ref, feed }] of due.entries()) {
  try {
    // Marked first, so one bad calendar can't hold up the rest every run.
    await ref.update({ lastTriedAt: Timestamp.now() });
    console.log(`  ${i + 1}: ${await syncFeed(db, ref, feed)}`);
  } catch (err) {
    if (err.code === 5) continue; // removed in the app while this ran
    console.log(`  ${i + 1}: ${err instanceof FeedError ? "the link didn't work" : `failed (${err.code || err.name})`}`);
    await ref.update({ lastSyncError: err instanceof FeedError ? err.message : "Something went wrong. It will be tried again." }).catch(() => {});
  }
}
console.log("Done.");
process.exit(0);
