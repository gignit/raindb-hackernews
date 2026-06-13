// Search.tsx -- archive-wide search: one SQL statement, whole history.

import { useState } from "react";
import { Link } from "react-router-dom";
import { search, zip, timeAgo } from "../api";

interface Hit {
  itemId: string;
  itemType: string;
  title: string | null;
  text: string | null;
  username: string | null;
  score: number | null;
  descendants: number | null;
  time: string;
}

export default function Search() {
  const [q, setQ] = useState("");
  const [type, setType] = useState<"story" | "comment">("story");
  const [hits, setHits] = useState<Hit[]>([]);
  const [ran, setRan] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const go = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!q.trim()) return;
    setBusy(true);
    setError(null);
    try {
      setHits(zip<Hit>(await search(q.trim(), type)));
      setRan(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <div className="rdb-panel">
        <h2>Archive search <span className="rdb-tag">Periscope SQL</span></h2>
        <form onSubmit={go} className="row">
          <input type="text" value={q} onChange={(e) => setQ(e.target.value)} placeholder="search every story title (or comment) ever posted..." />
          <select value={type} onChange={(e) => setType(e.target.value as "story" | "comment")}>
            <option value="story">stories</option>
            <option value="comment">comments</option>
          </select>
          <button disabled={busy || !q.trim()}>{busy ? "scanning..." : "search"}</button>
        </form>
        <p className="meta">One SELECT over the entire archive -- no search index, no ElasticSearch, just DuckDB on Parquet.</p>
      </div>

      {error && <p className="error">{error}</p>}
      {ran && !busy && hits.length === 0 && <p className="meta">no matches in the loaded archive.</p>}
      {hits.map((h, i) => (
        <div key={h.itemId}>
          <div className="story">
            <span className="rank">{i + 1}.</span>
            <span className="title">
              <Link to={`/item/${h.itemId}`}>
                {h.itemType === "story" ? h.title : (h.text ?? "").replace(/<[^>]+>/g, "").slice(0, 120) + "..."}
              </Link>
            </span>
          </div>
          <div className="subtext">
            {h.score ?? 0} points by {h.username} {timeAgo(h.time)}
            {h.itemType === "story" && <> | <Link to={`/item/${h.itemId}`}>{h.descendants ?? 0} comments</Link></>}
          </div>
        </div>
      ))}
    </div>
  );
}
