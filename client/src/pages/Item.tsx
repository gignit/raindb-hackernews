// Item.tsx -- a story + its whole thread. The thread arrives FLAT from one
// by-root index walk; the tree is rebuilt here from parentId pointers.

import { useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { getItem, timeAgo, hostOf, type HnItem } from "../api";

function CommentNode({ c, byParent, depth }: { c: HnItem; byParent: Map<string, HnItem[]>; depth: number }) {
  const kids = byParent.get(c.itemId) ?? [];
  if (c.deleted || c.dead) {
    return (
      <div className="comment" style={{ marginLeft: depth * 20 }}>
        <div className="chead">[{c.deleted ? "deleted" : "flagged"}]</div>
        {kids.map((k) => <CommentNode key={k.itemId} c={k} byParent={byParent} depth={depth + 1} />)}
      </div>
    );
  }
  return (
    <div className="comment" style={{ marginLeft: depth * 20 }}>
      <div className="chead">
        <a href={`https://news.ycombinator.com/user?id=${c.username}`} target="_blank" rel="noreferrer">{c.username}</a>{" "}
        {timeAgo(c.time)} | <a href={c.sourceUrl} target="_blank" rel="noreferrer">source</a>
      </div>
      {/* HN item text is the API's own escaped-HTML subset (p, a, i, pre/code). */}
      <div className="cbody" dangerouslySetInnerHTML={{ __html: c.text ?? "" }} />
      {kids.map((k) => <CommentNode key={k.itemId} c={k} byParent={byParent} depth={depth + 1} />)}
    </div>
  );
}

export default function Item() {
  const { id } = useParams<{ id: string }>();
  const [data, setData] = useState<{ item: HnItem; root: HnItem | null; thread: HnItem[] } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!id) return;
    setData(null);
    setError(null);
    getItem(id).then(setData).catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, [id]);

  const byParent = useMemo(() => {
    const m = new Map<string, HnItem[]>();
    for (const c of data?.thread ?? []) {
      const list = m.get(c.parentId) ?? [];
      list.push(c);
      m.set(c.parentId, list);
    }
    // chronological within a level (itemIds are sequential)
    for (const list of m.values()) list.sort((a, b) => Number(a.itemId) - Number(b.itemId));
    return m;
  }, [data]);

  if (error) return <p className="error">{error}</p>;
  if (!data) return <p className="meta">loading thread from the archive...</p>;

  const story = data.root ?? data.item;
  const topLevel = byParent.get(story.itemId) ?? [];

  return (
    <div>
      <h1 className="item-title">
        {story.url ? (
          <a className="ext" href={story.url} target="_blank" rel="noreferrer">{story.title}</a>
        ) : (
          story.title
        )}
        {hostOf(story.url) && <span className="host">({hostOf(story.url)})</span>}
      </h1>
      <div className="subtext" style={{ padding: 0 }}>
        {story.score ?? 0} points by{" "}
        <a href={`https://news.ycombinator.com/user?id=${story.username}`} target="_blank" rel="noreferrer">{story.username}</a>{" "}
        {timeAgo(story.time)} | {story.descendants ?? 0} comments |{" "}
        <a href={story.sourceUrl} target="_blank" rel="noreferrer">view on news.ycombinator.com</a>
      </div>
      {story.text && <div className="item-text" dangerouslySetInnerHTML={{ __html: story.text }} />}

      <div style={{ marginTop: 16 }}>
        {topLevel.map((c) => <CommentNode key={c.itemId} c={c} byParent={byParent} depth={0} />)}
        {data.thread.length === 0 && <p className="meta">no comments in the archive for this thread.</p>}
      </div>

      <p className="meta" style={{ marginTop: 24 }}>
        <Link to="/">back to front page</Link>
      </p>
    </div>
  );
}
