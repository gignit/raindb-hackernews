// Stories.tsx -- the three feeds. "front" is live HN ranking hydrated from
// the archive; "new"/"top" are single SQL statements over everything.

import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { getStories, zip, timeAgo, hostOf, type HnItem } from "../api";

interface StoryRow {
  itemId: string;
  title: string | null;
  url: string | null;
  username: string | null;
  score: number | null;
  descendants: number | null;
  time: string;
}

export default function Stories({ feed }: { feed: "front" | "new" | "top" }) {
  const [rows, setRows] = useState<StoryRow[]>([]);
  const [missing, setMissing] = useState(0);
  const [page, setPage] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    setError(null);
    getStories(feed, page)
      .then((r) => {
        setRows(r.items ? (r.items as unknown as StoryRow[]) : zip<StoryRow>(r));
        setMissing(r.missing ?? 0);
      })
      .catch((e) => setError(e instanceof Error ? e.message : String(e)))
      .finally(() => setLoading(false));
  }, [feed, page]);

  useEffect(() => { setPage(0); }, [feed]);

  return (
    <div>
      {feed === "front" && missing > 0 && (
        <p className="meta">
          {missing} of today&apos;s front-page stories are not in the archive slice yet -- the sync
          will pick them up.
        </p>
      )}
      {loading && <p className="meta">querying the archive...</p>}
      {error && <p className="error">{error}</p>}
      <ol start={page * 30 + 1} style={{ margin: 0, padding: 0, listStyle: "none" }}>
        {rows.map((s, i) => (
          <li key={s.itemId}>
            <div className="story">
              <span className="rank">{page * 30 + i + 1}.</span>
              <span className="title">
                {s.url ? (
                  <a className="ext" href={s.url} target="_blank" rel="noreferrer">{s.title}</a>
                ) : (
                  <Link to={`/item/${s.itemId}`}>{s.title}</Link>
                )}
                {hostOf(s.url) && <span className="host">({hostOf(s.url)})</span>}
              </span>
            </div>
            <div className="subtext">
              {s.score ?? 0} points by{" "}
              <a href={`https://news.ycombinator.com/user?id=${s.username}`} target="_blank" rel="noreferrer">
                {s.username}
              </a>{" "}
              {timeAgo(s.time)} |{" "}
              <Link to={`/item/${s.itemId}`}>{s.descendants ?? 0} comments</Link>
            </div>
          </li>
        ))}
      </ol>
      {!loading && rows.length === 0 && !error && (
        <p className="meta">nothing here yet -- run the backfill (scripts/sync/backfill.mjs) to load the archive.</p>
      )}
      <div className="more">
        {page > 0 && <a href="#" onClick={(e) => { e.preventDefault(); setPage(page - 1); }}>prev</a>}{" "}
        {rows.length === 30 && <a href="#" onClick={(e) => { e.preventDefault(); setPage(page + 1); }}>More</a>}
      </div>
    </div>
  );
}

export type { StoryRow, HnItem };
