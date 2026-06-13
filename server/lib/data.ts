// lib/data.ts -- ALL RainDB data IO for the bolt.
//
// Two access paths, used deliberately:
//
//   POINTER READS (db.readLatest / db.listKeys) -- single items and whole
//   threads. O(1) per item, O(pageSize) per thread page, always-fresh.
//
//   PERISCOPE SQL (sql.query) -- listings, search, trends, stats. The
//   archive is bulk-loaded and freshness-tolerant, which is exactly the
//   SQL tier's sweet spot: DuckDB over Parquet scans the WHOLE archive in
//   milliseconds. This split (pointer for fresh-by-id, SQL for analytical)
//   is the canonical RainDB pattern -- see raindb/guide-patterns.

import { db, sql } from "@raindb/bolt-sdk";

export const FORMATION = "hn-items";

export interface HnItem {
  itemId: string;
  itemType: "story" | "comment" | "job" | "poll" | "pollopt";
  rootId: string;
  parentId: string;
  username?: string | null;
  title?: string | null;
  url?: string | null;
  text?: string | null;
  score?: number | null;
  descendants?: number | null;
  time: string;
  timeUnix: number;
  deleted?: boolean | null;
  dead?: boolean | null;
  kidCount?: number | null;
  sourceUrl: string;
}

/** Read one item's latest revision (score/descendants update on re-sync). */
export async function readItem(itemId: string): Promise<HnItem | null> {
  const d = await db.readLatest({
    formationId: FORMATION,
    indexId: "by-id-latest",
    scopeValue: itemId,
  });
  return (d?.payload as HnItem | undefined) ?? null;
}

/** Hydrate many ids (skips missing -- e.g. live front-page ids not yet synced). */
export async function readItems(ids: string[]): Promise<HnItem[]> {
  const out: HnItem[] = [];
  for (const id of ids) {
    const it = await readItem(id);
    if (it) out.push(it);
  }
  return out;
}

/**
 * A whole thread in one prefix walk: every item whose DENORMALIZED rootId
 * is this story. The client rebuilds the tree from parentId. This is the
 * payoff of denormalizing rootId at sync time -- no recursive kid-chasing,
 * no N round trips per nesting level.
 */
export async function readThreadItemIds(rootId: string): Promise<string[]> {
  const found: string[] = [];
  let cursor: string | undefined;
  for (;;) {
    const page = await db.listKeys({
      formationId: FORMATION,
      indexId: "by-root",
      opts: { first: 500, prefix: rootId + "/", ...(cursor ? { after: cursor } : {}) },
    });
    for (const k of page.keys) {
      const segs = k.key.split("/");
      const id = segs[segs.length - 2];
      if (id) found.push(id);
    }
    if (!page.hasMore) break;
    cursor = page.nextCursor ?? undefined;
    if (!cursor) break;
  }
  return found;
}

// ---- SQL plane ---------------------------------------------------------

export interface SqlRows {
  columns: string[];
  rows: unknown[][];
}

/** Run a SELECT against the archive. Caller is responsible for the SQL. */
export async function runSql(query: string, timeoutMs = 30000): Promise<SqlRows> {
  const r = await sql.query({ sql: query, formationId: FORMATION, timeoutMs });
  return { columns: r.columns, rows: r.rows as unknown[][] };
}

/** Quote a string literal for DuckDB SQL (single-quote doubling). */
export function sqlLit(s: string): string {
  return "'" + s.replace(/'/g, "''") + "'";
}

/**
 * Guard for user/model-supplied SQL: single SELECT statement only.
 * Defense in depth -- the sql binding is read-only and tenant-scoped
 * anyway (sqlRead capability); this just fails misuse earlier and with a
 * clearer message.
 */
export function assertSelectOnly(q: string): string | null {
  const trimmed = q.trim().replace(/;+\s*$/, "");
  if (!/^select\b/i.test(trimmed)) return "only SELECT statements are allowed";
  if (/;/.test(trimmed)) return "a single statement is allowed (no semicolons)";
  if (/\b(insert|update|delete|drop|create|alter|attach|copy|pragma|install|load)\b/i.test(trimmed)) {
    return "statement contains a write/DDL keyword";
  }
  return null;
}
