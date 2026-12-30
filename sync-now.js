// Starts one of the scheduled jobs in .github/workflows right away, for the
// Sync button. Garmin refuses calls from web pages, so the button asks GitHub
// to run the job that can reach it. The key is the person's own GitHub token,
// allowed to do nothing but run this repository's jobs.
const JOBS = "https://api.github.com/repos/aalemany00/upkeep/actions/workflows";

// Where to make that key, with everything filled in but the repository.
export const NEW_KEY_URL = "https://github.com/settings/personal-access-tokens/new?name=Upkeep+sync+button&expires_in=365&actions=write";

// Resolves to "" once GitHub accepts, or a message to show.
export async function startJob(key, file, fetcher = fetch) {
  let res;
  try {
    res = await fetcher(`${JOBS}/${file}/dispatches`, {
      method: "POST",
      headers: { accept: "application/vnd.github+json", authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify({ ref: "master" }),
      signal: AbortSignal.timeout(15000)
    });
  } catch { return "Couldn't reach GitHub. Check your connection and try again."; }
  if (res.ok) return "";
  if (res.status === 401) return "GitHub didn't accept your key. It may have expired: make a new one in Settings, under Garmin.";
  if (res.status === 403 || res.status === 404) return "Your GitHub key isn't allowed to start the sync. It needs the upkeep repository, with Actions set to Read and write.";
  return `GitHub had a problem (${res.status}). Try again in a minute.`;
}

const ms = (t) => t?.toMillis?.() ?? 0;
export const garminMark = (garmin) => ms(garmin?.lastTriedAt);
export const feedMarks = (feeds) => new Map(feeds.map((f) => [f.id, { tried: ms(f.lastTriedAt), synced: ms(f.lastSyncedAt) }]));

// Whether each calendar has been read, or has failed, since `before`.
export const feedsDone = (feeds, before) => feeds.every((f) => {
  const was = before.get(f.id);
  return !was || ms(f.lastSyncedAt) !== was.synced || (ms(f.lastTriedAt) !== was.tried && !!f.lastSyncError);
});
