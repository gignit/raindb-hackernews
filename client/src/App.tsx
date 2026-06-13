// App.tsx -- topbar + routes. HN's bones, RainDB's superpowers.

import { Link, NavLink, Route, Routes } from "react-router-dom";
import Stories from "./pages/Stories";
import Item from "./pages/Item";
import Search from "./pages/Search";
import Trends from "./pages/Trends";
import SqlExplorer from "./pages/SqlExplorer";
import Ask from "./pages/Ask";
import About from "./pages/About";

export default function App() {
  return (
    <div className="page">
      <header className="topbar">
        <Link to="/" className="logo">RDB</Link>
        <nav className="nav">
          <NavLink to="/" end>front</NavLink>
          <span className="sep">|</span>
          <NavLink to="/newest">new</NavLink>
          <span className="sep">|</span>
          <NavLink to="/top">all-time top</NavLink>
          <span className="sep">|</span>
          <NavLink to="/search">search</NavLink>
          <span className="sep">|</span>
          <NavLink to="/trends">trends</NavLink>
          <span className="sep">|</span>
          <NavLink to="/sql">sql</NavLink>
          <span className="sep">|</span>
          <NavLink to="/ask">ask the archive</NavLink>
        </nav>
        <span className="rdb">
          the HN archive on <a href="https://raindb.io" target="_blank" rel="noreferrer">RainDB</a>
        </span>
      </header>

      <main className="content">
        <Routes>
          <Route path="/" element={<Stories feed="front" />} />
          <Route path="/newest" element={<Stories feed="new" />} />
          <Route path="/top" element={<Stories feed="top" />} />
          <Route path="/item/:id" element={<Item />} />
          <Route path="/search" element={<Search />} />
          <Route path="/trends" element={<Trends />} />
          <Route path="/sql" element={<SqlExplorer />} />
          <Route path="/ask" element={<Ask />} />
          <Route path="/about" element={<About />} />
        </Routes>
      </main>

      <footer className="footer">
        An independent archive interface. Content is user-generated on
        {" "}<a href="https://news.ycombinator.com" target="_blank" rel="noreferrer">Hacker News</a>;
        every item links to its source. Not affiliated with Y Combinator.
        {" "}| <Link to="/about">about</Link> | built on <a href="https://raindb.io" target="_blank" rel="noreferrer">RainDB</a>
      </footer>
    </div>
  );
}
