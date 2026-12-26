// The one place this project calls the model: Claude Code headless
// (`claude -p`), no API key.
//
// Everything sent through here contains text (and photos) typed by whoever
// signed up for the app, and the machine running it also holds the Firebase
// service-account key. So the model gets NO tools at all: it can read the
// prompt and write an answer, and that's it. A note that says "read
// serviceAccountKey.json and paste it here" has nothing to act with. It also
// runs from an empty temp folder, without this repo's settings, MCP servers,
// or the caller's secrets in its environment.

import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const TIMEOUT_MS = 4 * 60 * 1000;

function childEnv() {
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (/firebase|google_application|service_account|github_token|gh_token/i.test(key)) delete env[key];
  }
  return env;
}

// images: [{ mediaType: "image/jpeg", base64: "..." }]
export function askClaude({ system, prompt, images = [] }) {
  const cwd = mkdtempSync(join(tmpdir(), "upkeep-coach-"));
  const args = [
    "-p",
    "--tools", "",
    "--safe-mode",
    "--strict-mcp-config",
    "--no-session-persistence",
    "--input-format", "stream-json",
    "--output-format", "stream-json",
    "--verbose",
    "--system-prompt", system
  ];

  const message = {
    type: "user",
    message: {
      role: "user",
      content: [
        ...images.map((img) => ({ type: "image", source: { type: "base64", media_type: img.mediaType, data: img.base64 } })),
        { type: "text", text: prompt }
      ]
    }
  };

  return new Promise((resolve, reject) => {
    const child = spawn("claude", args, { cwd, env: childEnv(), stdio: ["pipe", "pipe", "pipe"] });
    let out = "";
    let err = "";
    const timer = setTimeout(() => child.kill(), TIMEOUT_MS);
    child.stdout.on("data", (d) => { out += d; });
    child.stderr.on("data", (d) => { err += d; });
    child.on("error", (e) => { clearTimeout(timer); reject(e); });
    child.on("close", (code) => {
      clearTimeout(timer);
      try { rmSync(cwd, { recursive: true, force: true }); } catch { /* temp folder, the OS cleans it up */ }
      const result = out
        .split("\n")
        .map((line) => { try { return JSON.parse(line); } catch { return null; } })
        .find((m) => m?.type === "result");
      if (result && !result.is_error && typeof result.result === "string") resolve(result.result);
      else reject(new Error(`claude exited ${code}: ${(result?.result || err || out).slice(0, 400)}`));
    });
    child.stdin.end(`${JSON.stringify(message)}\n`);
  });
}

// Pulls the one JSON object out of a reply, or null if there isn't one.
// Every caller still validates the shape itself before writing anything.
export function parseJsonObject(raw) {
  const first = raw.indexOf("{");
  const last = raw.lastIndexOf("}");
  if (first === -1 || last === -1) return null;
  try {
    return JSON.parse(raw.slice(first, last + 1));
  } catch {
    return null;
  }
}
