// api.ts -- the client's entire API surface against the bolt.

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
  sourceUrl: string;
}

export interface SqlResult {
  columns: string[];
  rows: unknown[][];
  ms?: number;
  capped?: boolean;
}

async function json<T>(res: Response): Promise<T> {
  if (!res.ok) {
    const text = await res.text();
    let msg = text.slice(0, 300);
    try { msg = (JSON.parse(text) as { error?: string }).error ?? msg; } catch { /* raw */ }
    throw new Error(msg);
  }
  return (await res.json()) as T;
}

export const getStats = () =>
  fetch("/api/stats").then((r) => json<SqlResult>(r));

export const getStories = (feed: string, page = 0) =>
  fetch(`/api/stories?feed=${feed}&page=${page}`).then((r) =>
    json<{ feed: string; page: number; items?: HnItem[]; columns?: string[]; rows?: unknown[][]; missing?: number }>(r));

export const getItem = (id: string) =>
  fetch(`/api/items/${id}`).then((r) => json<{ item: HnItem; root: HnItem | null; thread: HnItem[] }>(r));

export const search = (q: string, type: string, page = 0) =>
  fetch(`/api/search?q=${encodeURIComponent(q)}&type=${type}&page=${page}`).then((r) => json<SqlResult & { q: string }>(r));

export const getTrends = (term: string) =>
  fetch(`/api/trends?term=${encodeURIComponent(term)}`).then((r) => json<SqlResult & { term: string }>(r));

export const runSql = (sqlText: string) =>
  fetch("/api/sql", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ sql: sqlText }),
  }).then((r) => json<SqlResult>(r));

// SQL feed rows arrive as positional arrays; zip them into objects once here.
export function zip<T = Record<string, unknown>>(r: { columns?: string[]; rows?: unknown[][] }): T[] {
  if (!r.columns || !r.rows) return [];
  return r.rows.map((row) => Object.fromEntries(r.columns!.map((c, i) => [c, row[i]])) as T);
}

// ---- SSE for /api/ai/ask ------------------------------------------------

export interface AskEvent { type: string; [k: string]: unknown }

export async function streamAsk(
  question: string,
  history: { role: string; content: string }[],
  onEvent: (e: AskEvent) => void,
): Promise<void> {
  const res = await fetch("/api/ai/ask", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ question, history }),
  });
  if (!res.ok || !res.body) throw new Error(`ask failed: HTTP ${res.status}`);
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let end: number;
    while ((end = buf.indexOf("\n\n")) >= 0) {
      const frame = buf.slice(0, end);
      buf = buf.slice(end + 2);
      const ev = frame.match(/^event:\s*(\S+)/m);
      const data = frame.match(/^data:\s*(.+)$/m);
      if (ev && data) {
        try { onEvent({ ...(JSON.parse(data[1]!) as object), type: ev[1]! }); } catch { /* skip */ }
      }
    }
  }
}

export const timeAgo = (iso: string): string => {
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 3600) return `${Math.max(1, Math.floor(s / 60))} minutes ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} hours ago`;
  if (s < 86400 * 365) return `${Math.floor(s / 86400)} days ago`;
  return new Date(iso).toLocaleDateString();
};

export const hostOf = (url?: string | null): string | null => {
  if (!url) return null;
  try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return null; }
};
