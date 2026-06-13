// server/index.ts -- the bolt entrypoint: every /api request lands here.
// Static assets (the built client) are served by the platform directly.

import { setCtx, type BoltContext, type BoltRequest, type BoltResponse } from "@raindb/bolt-sdk";
import { ok, bad } from "./lib/http.js";
import { handleAsk } from "./ai/ask.js";
import {
  handleStories,
  handleItem,
  handleSearch,
  handleTrends,
  handleStats,
  handleSql,
} from "./routes/items.js";

export async function onHttpRequest(
  ctx: BoltContext,
  req: BoltRequest,
): Promise<BoltResponse> {
  setCtx(ctx); // REQUIRED first line -- wires the ambient SDK bindings.
  ctx.log.info("hn.request", { method: req.method, path: req.path });

  try {
    const { method, path } = req;

    if (method === "GET" && path === "/api/health") {
      return ok({ status: "ok", service: "raindb-hackernews", ts: new Date().toISOString() });
    }

    if (method === "POST" && path === "/api/ai/ask") return await handleAsk(ctx, req);

    if (method === "GET" && path === "/api/stories") return await handleStories(ctx, req);
    if (method === "GET" && path.startsWith("/api/items/")) return await handleItem(req);
    if (method === "GET" && path === "/api/search") return await handleSearch(req);
    if (method === "GET" && path === "/api/trends") return await handleTrends(req);
    if (method === "GET" && path === "/api/stats") return await handleStats();
    if (method === "POST" && path === "/api/sql") return await handleSql(req);

    return bad("route_not_found: " + path, 404);
  } catch (e) {
    ctx.log.error("hn.request.exception", { err: String(e) });
    return bad(String(e), 500);
  }
}
