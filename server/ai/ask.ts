// ai/ask.ts -- "ask 18 years of Hacker News". The flagship feature.
//
// POST /api/ai/ask {question} streams an agent turn over SSE. The agent
// has TWO tools and a rule: every claim must be grounded in archive data
// and cited as item ids (the client renders them as links).
//
//   search_archive -- Periscope SQL (SELECT-only) over the whole archive.
//   get_thread     -- full thread for a story id (pointer-index walk).
//
// The agent decides: search first, read the best threads, then synthesize
// with [item:ID] citations.

import { response, type BoltContext, type BoltRequest, type BoltResponse } from "@raindb/bolt-sdk";
import { makeBoltNativeHost } from "@raindb/bolt-sdk/agent-bridge";
import { runAgent, type AgentEvent, type RegisteredTool } from "@raindb/agent";
import { readJsonBody } from "../lib/http.js";
import { FORMATION, readItem, readThreadItemIds, readItems, runSql, assertSelectOnly } from "../lib/data.js";

// Pinned model (the reference-app rule: never rely on default-model
// resolution). Nova = the platform's cheap Bedrock default; swap up only
// if synthesis quality is genuinely the bottleneck.
export const ASK_MODEL = "fdn-internal/nova-lite";

const search_archive: RegisteredTool = {
  name: "search_archive",
  description:
    `Run a DuckDB SELECT over the Hacker News archive table entity."${FORMATION}". ` +
    "Columns: itemId (string), itemType ('story'|'comment'|'job'|'poll'|'pollopt'), rootId, parentId, " +
    "username, title, url, text (HTML), score, descendants (comment count), time (ISO), timeUnix (epoch), deleted, dead. " +
    "Always LIMIT <= 25. Find candidate stories with: itemType='story' AND LOWER(title) LIKE '%term%' ORDER BY score DESC. " +
    "Returns {columns, rows}.",
  minRole: "read",
  parameters: {
    type: "object",
    properties: { sql: { type: "string", description: "A single SELECT statement." } },
    required: ["sql"],
  },
  async execute(_ctx, args) {
    const query = typeof args?.sql === "string" ? args.sql : "";
    const guard = assertSelectOnly(query);
    if (guard) return { error: guard };
    try {
      const r = await runSql(`SELECT * FROM (${query.trim().replace(/;+\s*$/, "")}) LIMIT 25`, 15000);
      return { columns: r.columns, rows: r.rows };
    } catch (e) {
      return { error: String(e) };
    }
  },
};

const get_thread: RegisteredTool = {
  name: "get_thread",
  description:
    "Fetch a story and its comment thread by itemId. Returns {story, comments:[{itemId, username, score, text}]} " +
    "with comments capped at the 40 highest-scored. Use after search_archive identifies promising stories.",
  minRole: "read",
  parameters: {
    type: "object",
    properties: { itemId: { type: "string", description: "The story's itemId." } },
    required: ["itemId"],
  },
  async execute(_ctx, args) {
    const itemId = typeof args?.itemId === "string" ? args.itemId : "";
    if (!itemId) return { error: "itemId required" };
    const story = await readItem(itemId);
    if (!story) return { error: `item ${itemId} not in archive` };
    const ids = await readThreadItemIds(itemId);
    const comments = (await readItems(ids.filter((i) => i !== itemId)))
      .filter((c) => !c.deleted && !c.dead && c.text)
      .sort((a, b) => (b.score ?? 0) - (a.score ?? 0))
      .slice(0, 40)
      .map((c) => ({ itemId: c.itemId, username: c.username, score: c.score, text: (c.text ?? "").slice(0, 1500) }));
    return {
      story: { itemId: story.itemId, title: story.title, url: story.url, score: story.score, username: story.username, text: (story.text ?? "").slice(0, 3000) },
      comments,
    };
  },
};

const SYSTEM_PROMPT = `You are the archivist of hackernews.raindb.io -- a full, queryable
archive of Hacker News running on RainDB. Answer questions about what the HN community
has discussed, concluded, and argued over the years.

METHOD (follow strictly):
1. search_archive to find the most relevant stories (high score, matching terms; try
   multiple phrasings if the first search is thin).
2. get_thread on the 1-3 most promising stories to read what commenters actually said.
3. Synthesize a concise answer in GitHub-flavored markdown -- plain markdown, never
   wrap tables or lists in code fences.

CITATIONS ARE MANDATORY: every claim sourced from the archive gets [item:ID] inline,
e.g. "HN was skeptical of microservices for small teams [item:12345]". No archive
evidence = say so plainly. Never invent items, scores, or quotes.

The archive may be a partial slice while backfill runs; if results are thin, say which
period the archive currently covers rather than guessing.`;

export async function handleAsk(ctx: BoltContext, req: BoltRequest): Promise<BoltResponse> {
  const body = readJsonBody(req);
  const question = typeof body?.question === "string" ? body.question.trim() : "";
  if (!question) {
    return { status: 400, headers: { "content-type": "application/json" }, body: JSON.stringify({ error: "question required" }) };
  }
  const history = Array.isArray(body?.history) ? body.history : [];

  const streaming = ctx.response !== undefined;
  if (streaming) {
    await response.setHeader("content-type", "text/event-stream");
    await response.setHeader("cache-control", "no-cache, no-transform");
    await response.setHeader("x-accel-buffering", "no");
    await response.beginStream(200);
  }
  const frames: string[] = [];
  const emit = (event: string, data: unknown): void => {
    const wire = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    if (streaming) void response.write(wire);
    else frames.push(wire);
  };

  try {
    const result = await runAgent({
      systemPrompt: SYSTEM_PROMPT,
      userPrompt: question,
      history: history as never,
      ctx: {
        creds: {
          apiKey: await ctx.secrets.get("LLM_API_KEY"),
          endpoint: await ctx.secrets.get("LLM_API_BASE"),
        },
        host: makeBoltNativeHost(ctx) as unknown as Parameters<typeof runAgent>[0]["ctx"]["host"],
        role: "read",
        userId: "hn-archivist",
      },
      tools: [search_archive, get_thread],
      model: ASK_MODEL,
      maxIterations: 8,
      onEvent: (e: AgentEvent) => emit(e.type, e),
    });
    emit("done", { iterations: result.iterations, durationMs: result.durationMs });
  } catch (err) {
    emit("error", { error: err instanceof Error ? err.message : String(err) });
  }

  if (streaming) return { status: 200, headers: {}, body: "" };
  return { status: 200, headers: { "content-type": "text/event-stream" }, body: frames.join("") };
}
