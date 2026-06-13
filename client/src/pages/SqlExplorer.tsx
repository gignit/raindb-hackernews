// SqlExplorer.tsx -- the raw power demo: run your own SELECT against the
// whole archive, see the wall-clock time.

import { useState } from "react";
import { runSql, type SqlResult } from "../api";

const EXAMPLES: { label: string; sql: string }[] = [
  {
    label: "biggest stories of all time",
    sql: `SELECT itemId, title, score, descendants, time
FROM entity."hn-items"
WHERE itemType = 'story'
ORDER BY score DESC
LIMIT 20`,
  },
  {
    label: "most prolific commenters",
    sql: `SELECT username, COUNT(*) AS comments, SUM(COALESCE(score,0)) AS karma_in_slice
FROM entity."hn-items"
WHERE itemType = 'comment' AND username IS NOT NULL
GROUP BY username
ORDER BY comments DESC
LIMIT 20`,
  },
  {
    label: "posts per hour of day",
    sql: `SELECT strftime(to_timestamp(timeUnix), '%H') AS hour_utc, COUNT(*) AS posts
FROM entity."hn-items"
GROUP BY 1
ORDER BY 1`,
  },
  {
    label: "domains HN links to most",
    sql: `SELECT regexp_extract(url, 'https?://([^/]+)', 1) AS domain, COUNT(*) AS stories
FROM entity."hn-items"
WHERE itemType = 'story' AND url IS NOT NULL
GROUP BY 1
ORDER BY stories DESC
LIMIT 20`,
  },
];

export default function SqlExplorer() {
  const [sqlText, setSqlText] = useState(EXAMPLES[0]!.sql);
  const [result, setResult] = useState<SqlResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const go = async () => {
    setBusy(true);
    setError(null);
    try {
      setResult(await runSql(sqlText));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setResult(null);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <div className="rdb-panel">
        <h2>SQL Explorer <span className="rdb-tag">DuckDB on Parquet, read-only</span></h2>
        <p className="meta">
          The table is <code>entity.&quot;hn-items&quot;</code> -- columns: itemId, itemType, rootId, parentId,
          username, title, url, text, score, descendants, time, timeUnix, deleted, dead. SELECT only, 200 rows max.
          (Hyphenated names appear as <code>hn__items</code> in engine messages -- normal DuckDB
          name-mangling, both spellings refer to the same table.)
        </p>
        <div className="row">
          {EXAMPLES.map((ex) => (
            <button key={ex.label} className="rdb" type="button" onClick={() => setSqlText(ex.sql)}>{ex.label}</button>
          ))}
        </div>
        <div className="row">
          <textarea rows={7} value={sqlText} onChange={(e) => setSqlText(e.target.value)} spellCheck={false} style={{ fontFamily: "monospace", fontSize: "9pt", width: "100%" }} />
        </div>
        <div className="row">
          <button onClick={go} disabled={busy}>{busy ? "running..." : "run"}</button>
          {result?.ms !== undefined && (
            <span className="meta">
              {result.rows.length} rows in <strong>{result.ms}ms</strong>{result.capped ? " (capped at 200)" : ""}
            </span>
          )}
        </div>
      </div>

      {error && <p className="error">{error}</p>}
      {result && (
        <table className="sql-table">
          <thead>
            <tr>{result.columns.map((c) => <th key={c}>{c}</th>)}</tr>
          </thead>
          <tbody>
            {result.rows.map((r, i) => (
              <tr key={i}>{r.map((v, j) => <td key={j}>{v === null ? "" : String(v)}</td>)}</tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
