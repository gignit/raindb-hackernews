// routes/items.ts -- stories, threads, search, trends, stats, raw SQL.
//
// Every listing/analytical route is ONE Periscope SQL statement over the
// whole archive -- that speed is the product. Thread reads use pointer
// indexes (always fresh, O(pageSize)).

import type { BoltContext, BoltRequest, BoltResponse } from "@raindb/bolt-sdk";
import { ok, bad, notFound, readJsonBody } from "../lib/http.js";
import {
  FORMATION,
  readItem,
  readItems,
  readThreadItemIds,
  runSql,
  sqlLit,
  assertSelectOnly,
  type HnItem,
} from "../lib/data.js";

const ENTITY = `entity."${FORMATION}"`;

function q(req: BoltRequest, name: string): string {
  const raw = req.query?.[name];
  return Array.isArray(raw) ? (raw[0] ?? "") : (raw ?? "");
}

/**
 * GET /api/stories?feed=front|new|top&page=0
 *   front -- LIVE front page: topstories.json ids from the official API,
 *            hydrated from the archive (live + archive hybrid).
 *   new   -- newest stories in the archive (SQL).
 *   top   -- highest-scored stories of all time (SQL over everything --
 *            the "scan the whole archive in milliseconds" demo).
 */
export async function handleStories(ctx: BoltContext, req: BoltRequest): Promise<BoltResponse> {
  const feed = q(req, "feed") || "front";
  const page = Math.max(0, parseInt(q(req, "page") || "0", 10) || 0);
  const pageSize = 30;

  if (feed === "front") {
    const res = await ctx.fetch("https://hacker-news.firebaseio.com/v0/topstories.json", { method: "GET" });
    if (res.status !== 200) return bad("could not fetch live front page ids", 502);
    const ids = (JSON.parse(res.body) as number[]).slice(page * pageSize, (page + 1) * pageSize).map(String);
    const items = await readItems(ids);
    // Preserve the live ranking; note ids we have not synced yet.
    const have = new Set(items.map((i) => i.itemId));
    return ok({
      feed,
      page,
      items: ids.map((id) => items.find((i) => i.itemId === id) ?? null).filter(Boolean),
      missing: ids.filter((id) => !have.has(id)).length,
    });
  }

  const where = "itemType = 'story' AND COALESCE(deleted, false) = false AND COALESCE(dead, false) = false";
  const order = feed === "top" ? "score DESC NULLS LAST" : "timeUnix DESC";
  const r = await runSql(
    `SELECT itemId, title, url, username, score, descendants, time
       FROM ${ENTITY}
      WHERE ${where}
      ORDER BY ${order}
      LIMIT ${pageSize} OFFSET ${page * pageSize}`,
  );
  return ok({ feed, page, columns: r.columns, rows: r.rows });
}

/** GET /api/items/:id -- one item + its full thread (tree built client-side). */
export async function handleItem(req: BoltRequest): Promise<BoltResponse> {
  const itemId = req.path.slice("/api/items/".length);
  if (!itemId) return bad("itemId required");
  const item = await readItem(itemId);
  if (!item) return notFound(`item ${itemId} is not in the archive (yet) -- it may predate the loaded slice or be newer than the last sync`);
  // Comments live under the thread ROOT; an item deep in a thread still
  // fetches its whole conversation.
  const rootId = item.itemType === "story" || item.itemType === "poll" || item.itemType === "job"
    ? item.itemId
    : item.rootId;
  const root = rootId === item.itemId ? item : await readItem(rootId);
  const ids = await readThreadItemIds(rootId);
  const thread = await readItems(ids.filter((id) => id !== rootId));
  return ok({ item, root, thread });
}

/** GET /api/search?q=...&type=story|comment&page=0 -- SQL LIKE over the archive. */
export async function handleSearch(req: BoltRequest): Promise<BoltResponse> {
  const term = q(req, "q").trim();
  if (!term) return bad("q required");
  if (term.length > 200) return bad("q too long");
  const type = q(req, "type") === "comment" ? "comment" : "story";
  const page = Math.max(0, parseInt(q(req, "page") || "0", 10) || 0);
  const like = sqlLit("%" + term.toLowerCase() + "%");
  const field = type === "story" ? "LOWER(COALESCE(title,''))" : "LOWER(COALESCE(text,''))";
  const r = await runSql(
    `SELECT itemId, itemType, title, text, username, score, descendants, time
       FROM ${ENTITY}
      WHERE itemType = '${type}' AND ${field} LIKE ${like}
        AND COALESCE(deleted, false) = false
      ORDER BY COALESCE(score, 0) DESC, timeUnix DESC
      LIMIT 30 OFFSET ${page * 30}`,
  );
  return ok({ q: term, type, page, columns: r.columns, rows: r.rows });
}

/**
 * GET /api/trends?term=rust -- mentions per year across the whole archive
 * in one aggregation. The historical-analytics demo.
 */
export async function handleTrends(req: BoltRequest): Promise<BoltResponse> {
  const term = q(req, "term").trim();
  if (!term) return bad("term required");
  if (term.length > 100) return bad("term too long");
  const like = sqlLit("%" + term.toLowerCase() + "%");
  const r = await runSql(
    `SELECT strftime(to_timestamp(timeUnix), '%Y') AS year,
            COUNT(*) AS mentions,
            SUM(CASE WHEN itemType = 'story' THEN 1 ELSE 0 END) AS stories
       FROM ${ENTITY}
      WHERE LOWER(COALESCE(title,'') || ' ' || COALESCE(text,'')) LIKE ${like}
      GROUP BY 1 ORDER BY 1`,
  );
  return ok({ term, columns: r.columns, rows: r.rows });
}

/** GET /api/stats -- archive size, span, sync freshness. Homepage hero. */
export async function handleStats(): Promise<BoltResponse> {
  const r = await runSql(
    `SELECT COUNT(*) AS items,
            SUM(CASE WHEN itemType = 'story' THEN 1 ELSE 0 END) AS stories,
            SUM(CASE WHEN itemType = 'comment' THEN 1 ELSE 0 END) AS comments,
            MIN(timeUnix) AS oldestUnix,
            MAX(timeUnix) AS newestUnix,
            MAX(CAST(itemId AS BIGINT)) AS maxItem
       FROM ${ENTITY}`,
  );
  return ok({ columns: r.columns, rows: r.rows });
}

/** POST /api/sql {sql} -- the public SQL explorer. SELECT-only, capped. */
export async function handleSql(req: BoltRequest): Promise<BoltResponse> {
  const body = readJsonBody(req);
  const query = typeof body?.sql === "string" ? body.sql : "";
  if (!query.trim()) return bad("sql required");
  const guard = assertSelectOnly(query);
  if (guard) return bad(guard);
  const started = Date.now();
  const r = await runSql(`SELECT * FROM (${query.trim().replace(/;+\s*$/, "")}) LIMIT 200`, 20000);
  return ok({ columns: r.columns, rows: r.rows, ms: Date.now() - started, capped: r.rows.length === 200 });
}

export type { HnItem };
