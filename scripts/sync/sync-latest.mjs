#!/usr/bin/env node
// sync-latest.mjs -- the incremental sync: everything from the manifest's
// lastSyncedMax up to the API's current maxitem, PLUS a refresh of the
// current front page (so scores/comment-counts stay current for what
// people actually look at).
//
// Run it on a schedule (cron / runner). It chains backfill (fetch +
// normalize + chunk) and ingest.
//
//   node scripts/sync/sync-latest.mjs [--profile core.prod.raindb-hackernews]

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const MANIFEST = path.join(ROOT, "data", "manifest.json");
const API = "https://hacker-news.firebaseio.com/v0";

const argProfile = (() => {
  const i = process.argv.indexOf("--profile");
  return i >= 0 ? process.argv[i + 1] : "";
})();

const maxitem = await (await fetch(`${API}/maxitem.json`)).json();
const manifest = existsSync(MANIFEST) ? JSON.parse(readFileSync(MANIFEST, "utf8")) : { lastSyncedMax: 0 };
const from = manifest.lastSyncedMax > 0 ? manifest.lastSyncedMax + 1 : Math.max(1, maxitem - 5000);

const run = (cmd, args) => {
  console.log(`[sync] ${cmd} ${args.join(" ")}`);
  execFileSync(cmd, args, { stdio: "inherit", cwd: ROOT });
};

// 1. New items since last sync.
if (from <= maxitem) {
  run("node", ["scripts/sync/backfill.mjs", "--from", String(from), "--to", String(maxitem + 1)]);
} else {
  console.log("[sync] no new items");
}

// 2. Refresh the live front page (scores move; re-write = new revision).
const top = await (await fetch(`${API}/topstories.json`)).json();
const topIds = top.slice(0, 60);
console.log(`[sync] refreshing ${topIds.length} front-page stories (+threads of top 10)`);
for (const id of topIds.slice(0, 10)) {
  run("node", ["scripts/sync/backfill.mjs", "--story", String(id)]);
}

// 3. Ingest everything pending.
run("bash", argProfile ? ["scripts/sync/ingest.sh", argProfile] : ["scripts/sync/ingest.sh"]);

console.log("[sync] done");
