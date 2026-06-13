#!/usr/bin/env node
// backfill.mjs -- fetch a range of HN items from the official Firebase API
// and write them as ingest-ready chunk files. Node 20 stdlib only (fetch),
// no npm install needed -- runs identically on a laptop or the AWS api
// instance (scp the scripts/sync dir + node, nothing else).
//
// HN item ids are SEQUENTIAL, which makes the whole sync model trivial:
// a range [from, to) of ids IS the work unit, and data/manifest.json
// records which ranges are done. Resumable, parallel, idempotent
// (re-ingesting an item just writes a new revision).
//
// Usage:
//   node scripts/sync/backfill.mjs --latest 50000          # newest 50k items
//   node scripts/sync/backfill.mjs --from 1 --to 500000    # explicit range
//   node scripts/sync/backfill.mjs --story 44567890        # one story + its whole thread (recursive)
//   ...then: bash scripts/sync/ingest.sh <profile>
//
// Concurrency: --parallel 64 (default). The API is unauthenticated and
// CDN-backed; 64 concurrent gets sustain ~300-600 items/s.
//
// Long runs: launch under the runner MCP (or nohup) -- a full 45M-item
// backfill is days of API time; ranges make it stoppable/resumable at any
// point. Progress lines go to stdout every 1000 items.

import { mkdirSync, existsSync, readFileSync, writeFileSync, appendFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const DATA = path.join(ROOT, "data");
const CHUNKS = path.join(DATA, "chunks");
const MANIFEST = path.join(DATA, "manifest.json");
const API = "https://hacker-news.firebaseio.com/v0";
const CHUNK_SIZE = 500;

// ---- args ----------------------------------------------------------------
const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf("--" + name);
  return i >= 0 ? args[i + 1] : undefined;
};
const PARALLEL = parseInt(flag("parallel") ?? "64", 10);

// ---- manifest ------------------------------------------------------------
const manifest = existsSync(MANIFEST)
  ? JSON.parse(readFileSync(MANIFEST, "utf8"))
  : { ranges: [], chunkSeq: 0, lastSyncedMax: 0 };
const saveManifest = () => writeFileSync(MANIFEST, JSON.stringify(manifest, null, 2));

// ---- fetch helpers ---------------------------------------------------------
async function getJson(url, tries = 4) {
  for (let t = 0; t < tries; t++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
      if (res.ok) return await res.json();
      if (res.status === 404) return null;
    } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 500 * (t + 1)));
  }
  return null;
}

export function normalize(raw) {
  if (!raw || typeof raw.id !== "number" || !raw.type) return null;
  if (!["story", "comment", "job", "poll", "pollopt"].includes(raw.type)) return null;
  return {
    itemId: String(raw.id),
    itemType: raw.type,
    rootId: "root", // patched below once the thread root is known
    parentId: raw.parent !== undefined ? String(raw.parent) : "root",
    username: raw.by ?? null,
    title: raw.title ?? null,
    url: raw.url ?? null,
    text: raw.text ?? null,
    score: raw.score ?? null,
    descendants: raw.descendants ?? null,
    time: new Date((raw.time ?? 0) * 1000).toISOString(),
    timeUnix: raw.time ?? 0,
    deleted: raw.deleted ?? null,
    dead: raw.dead ?? null,
    kidCount: Array.isArray(raw.kids) ? raw.kids.length : 0,
    sourceUrl: `https://news.ycombinator.com/item?id=${raw.id}`,
  };
}

// rootId resolution: within a batch we can resolve most parents locally;
// unresolved chains walk parents via the API. Heavily memoized AND
// fetch-deduplicated -- comments in a batch overlap on the same threads,
// so the chain walks collapse to a handful of real GETs per thread.
const rootCache = new Map(); // itemId -> rootId
const parentFetches = new Map(); // itemId -> Promise<{itemId, parentId} | null>
function fetchParentOnce(id) {
  let p = parentFetches.get(id);
  if (!p) {
    p = getJson(`${API}/item/${id}.json`).then((raw) =>
      raw ? { itemId: String(raw.id), parentId: raw.parent !== undefined ? String(raw.parent) : "root" } : null,
    );
    parentFetches.set(id, p);
    // keep the in-flight map bounded
    if (parentFetches.size > 50000) parentFetches.clear();
  }
  return p;
}
async function resolveRoot(item, batchById) {
  if (item.parentId === "root") return item.itemId;
  let cur = item;
  const hops = [];
  for (let depth = 0; depth < 200; depth++) {
    if (cur.parentId === "root") break;
    const cached = rootCache.get(cur.parentId);
    if (cached) { cur = { itemId: cached, parentId: "root" }; break; }
    const local = batchById.get(cur.parentId);
    if (local) { hops.push(cur.itemId); cur = local; continue; }
    const parent = await fetchParentOnce(cur.parentId);
    if (!parent) break; // orphan: treat the highest reachable node as root
    hops.push(cur.itemId);
    cur = parent;
  }
  const root = cur.itemId;
  for (const h of hops) rootCache.set(h, root);
  rootCache.set(item.itemId, root);
  return root;
}

// ---- chunk writer ----------------------------------------------------------
mkdirSync(CHUNKS, { recursive: true });
let buffer = [];
function flushChunk() {
  if (buffer.length === 0) return;
  const file = path.join(CHUNKS, `chunk_${String(manifest.chunkSeq).padStart(6, "0")}.json`);
  writeFileSync(file, JSON.stringify(buffer));
  manifest.chunkSeq += 1;
  buffer = [];
  saveManifest();
}

async function processIds(ids, label) {
  let done = 0;
  let written = 0;
  for (let i = 0; i < ids.length; i += PARALLEL) {
    const slice = ids.slice(i, i + PARALLEL);
    const raws = await Promise.all(slice.map((id) => getJson(`${API}/item/${id}.json`)));
    const batch = raws.map(normalize).filter(Boolean);
    const byId = new Map(batch.map((b) => [b.itemId, b]));
    // Resolve every root IN PARALLEL -- chains overlap on the same threads
    // and fetchParentOnce dedups the underlying GETs.
    await Promise.all(batch.map(async (item) => { item.rootId = await resolveRoot(item, byId); }));
    for (const item of batch) {
      buffer.push(item);
      written++;
      if (buffer.length >= CHUNK_SIZE) flushChunk();
    }
    done += slice.length;
    if (done % 1000 < PARALLEL) {
      console.log(`[backfill] ${label}: ${done}/${ids.length} fetched, ${written} normalized, chunk ${manifest.chunkSeq}`);
    }
  }
  flushChunk();
  return written;
}

// ---- modes -----------------------------------------------------------------
const maxitem = await getJson(`${API}/maxitem.json`);
console.log(`[backfill] HN maxitem = ${maxitem}`);

if (flag("story")) {
  // One story + every descendant (recursive kid walk). Good for demos.
  const rootId = flag("story");
  const ids = [];
  const queue = [rootId];
  while (queue.length) {
    const id = queue.shift();
    const raw = await getJson(`${API}/item/${id}.json`);
    if (!raw) continue;
    ids.push(id);
    for (const kid of raw.kids ?? []) queue.push(String(kid));
  }
  console.log(`[backfill] story ${rootId}: ${ids.length} items in thread`);
  const n = await processIds(ids, `story ${rootId}`);
  manifest.ranges.push({ kind: "story", rootId, count: n, at: new Date().toISOString() });
  saveManifest();
} else {
  let from;
  let to;
  if (flag("latest")) {
    to = maxitem + 1;
    from = Math.max(1, to - parseInt(flag("latest"), 10));
  } else {
    from = parseInt(flag("from") ?? "1", 10);
    to = parseInt(flag("to") ?? String(maxitem + 1), 10);
  }
  console.log(`[backfill] range [${from}, ${to}) -- ${to - from} ids, parallel=${PARALLEL}`);
  const ids = Array.from({ length: to - from }, (_, i) => String(from + i));
  const n = await processIds(ids, `range ${from}-${to}`);
  manifest.ranges.push({ kind: "range", from, to, count: n, at: new Date().toISOString() });
  manifest.lastSyncedMax = Math.max(manifest.lastSyncedMax, to - 1);
  saveManifest();
}

appendFileSync(path.join(DATA, "backfill.log"), `${new Date().toISOString()} ${JSON.stringify(manifest.ranges.at(-1))}\n`);
console.log(`[backfill] DONE. chunks ready in data/chunks/ -- next: bash scripts/sync/ingest.sh <profile>`);
