export default function About() {
  return (
    <div style={{ maxWidth: "75ch" }}>
      <h1 className="item-title">About</h1>
      <div className="item-text">
        <p>
          This is an independent, read-only interface to the Hacker News archive, running
          entirely on <a href="https://raindb.io">RainDB</a> -- an S3-native immutable data
          platform. Every item is an immutable droplet; listings, search, and trends are live
          SQL over the whole archive (DuckDB on Parquet via RainDB Periscope); the
          &quot;ask the archive&quot; page is an AI agent grounded in real threads with mandatory
          citations.
        </p>
        <p>
          Content is user-generated on{" "}
          <a href="https://news.ycombinator.com">news.ycombinator.com</a> and synced from the{" "}
          <a href="https://github.com/HackerNews/API">official Hacker News API</a>. Every item
          and user links back to its source. This site is not affiliated with Y Combinator or
          Hacker News; if you are the rights holder and want something changed, open an issue at{" "}
          <a href="https://github.com/gignit/raindb-hackernews">gignit/raindb-hackernews</a>.
        </p>
        <p>
          The entire application -- formations (the data model), sync pipeline, server, and
          this UI -- is open source:{" "}
          <a href="https://github.com/gignit/raindb-hackernews">github.com/gignit/raindb-hackernews</a>.
          It was built by an AI agent in an afternoon, which is rather the point.
        </p>
      </div>
    </div>
  );
}
