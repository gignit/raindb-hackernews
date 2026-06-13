// Ask.tsx -- "ask 18 years of Hacker News". Streams the agent's progress
// (search_archive / get_thread tool calls) live, renders the final answer
// as markdown, and turns [item:ID] citations into links.

import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import "github-markdown-css/github-markdown-light.css";
import { streamAsk, type AskEvent } from "../api";

interface Line { kind: "q" | "a" | "act" | "err"; text: string }

/** Replace [item:123] with markdown links to /item/123. */
const citeLinks = (md: string): string =>
  md.replace(/\[item:(\d+)\]/g, (_m, id: string) => `[[${id}]](/item/${id})`);

export default function Ask() {
  const [lines, setLines] = useState<Line[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const historyRef = useRef<{ role: string; content: string }[]>([]);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    scrollRef.current?.scrollIntoView({ block: "end" });
  }, [lines]);

  const send = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const question = input.trim();
    if (!question || busy) return;
    setInput("");
    setBusy(true);
    setLines((ls) => [...ls, { kind: "q", text: question }]);

    const onEvent = (ev: AskEvent) => {
      if (ev.type === "thinking") {
        setLines((ls) => [...ls.filter((l) => l.kind !== "act"), { kind: "act", text: "thinking..." }]);
      } else if (ev.type === "tool-call") {
        const tool = String(ev.toolName ?? "");
        const args = ev.arguments && typeof ev.arguments === "object" ? JSON.stringify(ev.arguments).slice(0, 120) : "";
        setLines((ls) => [...ls.filter((l) => l.kind !== "act"), { kind: "act", text: `${tool} ${args}` }, { kind: "act", text: "..." }]);
      } else if (ev.type === "final") {
        const content = String(ev.content ?? "");
        setLines((ls) => [...ls.filter((l) => l.kind !== "act"), { kind: "a", text: content }]);
        historyRef.current.push({ role: "user", content: question });
        historyRef.current.push({ role: "assistant", content });
      } else if (ev.type === "error") {
        setLines((ls) => [...ls.filter((l) => l.kind !== "act"), { kind: "err", text: String(ev.error ?? "unknown error") }]);
      }
    };

    try {
      await streamAsk(question, historyRef.current, onEvent);
    } catch (err) {
      setLines((ls) => [...ls, { kind: "err", text: err instanceof Error ? err.message : String(err) }]);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <div className="rdb-panel">
        <h2>Ask the archive <span className="rdb-tag">agent: SQL + threads, cited</span></h2>
        <p className="meta">
          An AI agent that searches the whole archive with SQL, reads the actual threads, and
          answers with [item] citations -- every claim links to the real discussion.
          Try: &quot;what does HN think about microservices?&quot; or &quot;how did sentiment on remote work change?&quot;
        </p>
        <form onSubmit={send} className="row">
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={busy ? "the archivist is reading threads..." : "ask 18 years of Hacker News..."}
            disabled={busy}
          />
          <button className="rdb" disabled={busy || !input.trim()}>ask</button>
        </form>
      </div>

      <div className="ask-log">
        {lines.map((l, i) => {
          if (l.kind === "q") return <div key={i} className="ask-q">{l.text}</div>;
          if (l.kind === "act") return <div key={i} className="ask-activity">{l.text}</div>;
          if (l.kind === "err") return <div key={i} className="error">{l.text}</div>;
          return (
            <div key={i} className="ask-a markdown-body">
              <Markdown
                remarkPlugins={[remarkGfm]}
                components={{
                  a: ({ href, children }) =>
                    href?.startsWith("/item/") ? (
                      <Link to={href}>{children}</Link>
                    ) : (
                      <a href={href} target="_blank" rel="noreferrer">{children}</a>
                    ),
                }}
              >
                {citeLinks(l.text)}
              </Markdown>
            </div>
          );
        })}
        <div ref={scrollRef} />
      </div>
    </div>
  );
}
