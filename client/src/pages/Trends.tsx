// Trends.tsx -- "mentions per year" across the whole archive. One GROUP BY.

import { useState } from "react";
import { getTrends, zip } from "../api";

interface TrendRow { year: string; mentions: number; stories: number }

export default function Trends() {
  const [term, setTerm] = useState("");
  const [rows, setRows] = useState<TrendRow[]>([]);
  const [shown, setShown] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const go = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!term.trim()) return;
    setBusy(true);
    setError(null);
    try {
      setRows(zip<TrendRow>(await getTrends(term.trim())));
      setShown(term.trim());
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const max = Math.max(1, ...rows.map((r) => Number(r.mentions)));

  return (
    <div>
      <div className="rdb-panel">
        <h2>Trends <span className="rdb-tag">Periscope SQL</span></h2>
        <form onSubmit={go} className="row">
          <input type="text" value={term} onChange={(e) => setTerm(e.target.value)} placeholder="rust, kubernetes, crypto, remote work..." />
          <button disabled={busy || !term.trim()}>{busy ? "aggregating..." : "chart it"}</button>
        </form>
        <p className="meta">Mentions per year across every story and comment -- a full-archive aggregation in one query.</p>
      </div>

      {error && <p className="error">{error}</p>}
      {shown && !busy && rows.length === 0 && <p className="meta">no mentions of "{shown}" in the loaded archive.</p>}
      {rows.length > 0 && (
        <div style={{ marginTop: 12 }}>
          {rows.map((r) => (
            <div className="trend-row" key={r.year}>
              <span className="year">{r.year}</span>
              <div className="bar" style={{ width: `${(Number(r.mentions) / max) * 70}%` }} />
              <span className="n">{r.mentions} ({r.stories} stories)</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
