import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  ArrowDownToLine, Bookmark, ChevronDown, ChevronRight,
  Compass, Database, FileUp, FlaskConical, MapPin, Search, ShieldCheck, TrendingUp, UserRound, Users, X,
} from "lucide-react";
import {
  athletes, countFormat, dateFormat, events, formatMark, percentFormat, sourceRecords,
} from "./athletes.js";
import { Button, Logo, Status } from "./ui.jsx";
import { ScoutResults } from "./ScoutResults.jsx";
import { ScoutChat } from "./ScoutChat.jsx";
import { useScoutSearch } from "./useScoutSearch.js";
import { Intake } from "./Intake.jsx";
import { AthletePortal } from "./AthletePortal.jsx";
import { AthleteOtpSignIn, changeHostedSession, HostedSignIn } from "./HostedAccess.jsx";
import "./styles.css";

const examples = ["Women’s 100 m in Maharashtra", "Improving U20 400 m runners", "U18 long jump over 5.4 m"];
const nav = [
  { id: "discover", text: "Discover athletes", icon: Compass },
  { id: "shortlist", text: "My shortlist", icon: Bookmark },
  { id: "records", text: "Competition records", icon: Database },
  { id: "intake", text: "Meet organizer intake", icon: FileUp },
  { id: "athlete", text: "Athlete workspace", icon: UserRound },
];
const emptyFilters = { event: "", age: "", category: "", district: "", status: "" };
const sortModes = ["default", "progress", "name"];
const sampleCatalog = { athletes, sourceRecords };

function hydrateCatalog(payload) {
  const readRecord = record => ({ ...record, date: new Date(record.date) });
  return {
    athletes: payload.athletes.map(athlete => ({ ...athlete, records: athlete.records.map(readRecord) })),
    sourceRecords: payload.sourceRecords.map(source => ({ ...source, results: source.results.map(readRecord) })),
  };
}

function readLocation() {
  const params = new URLSearchParams(location.search);
  const page = location.pathname.replace(/\/$/, "") === "/athlete" ? "athlete" : nav.some(item => item.id === params.get("view")) ? params.get("view") : "discover";
  const filters = Object.fromEntries(Object.keys(emptyFilters).map(key => [key, params.get(key) || ""]));
  const sort = sortModes.includes(params.get("sort")) ? params.get("sort") : "default";
  return { page, filters, sort, query: params.get("q") || "", athleteId: params.get("athlete") || "", sourceId: params.get("source") || "", recordId: params.get("record") || "" };
}

function makeUrl(state) {
  const params = new URLSearchParams();
  if (!["discover", "athlete"].includes(state.page)) params.set("view", state.page);
  if (state.query) params.set("q", state.query);
  for (const [key, value] of Object.entries(state.filters)) if (value) params.set(key, value);
  if (state.sort !== "default") params.set("sort", state.sort);
  if (state.athleteId) params.set("athlete", state.athleteId);
  if (state.sourceId) params.set("source", state.sourceId);
  if (state.recordId) params.set("record", state.recordId);
  return (state.page === "athlete" ? "/athlete" : "/scout") + (params.size ? "?" + params : "");
}

function loadSaved() {
  try {
    const items = JSON.parse(localStorage.getItem("athletiq-shortlist-v1") || "[]");
    return Array.isArray(items) ? [...new Set(items.filter(id => typeof id === "string"))] : [];
  } catch {
    return [];
  }
}

function formatCount(value, singular, plural = singular + "s") {
  return countFormat.format(value) + " " + (value === 1 ? singular : plural);
}

function Avatar({ athlete }) {
  const initials = athlete.name.split(" ").map(part => part[0]).join("");
  return <span className="avatar" data-tone={athlete.name.charCodeAt(0) % 4} aria-hidden="true">{initials.slice(0, 3)}</span>;
}

function Filter({ label, value, choices, onChange }) {
  return <label className="select-wrap">
    <span className="sr-only">{label}</span>
    <select value={value} onChange={event => onChange(event.target.value)}>
      {choices.map(([id, text]) => <option key={id} value={id}>{text}</option>)}
    </select>
    <ChevronDown size={14} aria-hidden="true" />
  </label>;
}

function Stats({ athletes, districts, states }) {
  const verifiedCount = athletes.reduce((total, athlete) => total + athlete.records.filter(record => record.verified).length, 0);
  const stats = [
    { icon: Users, count: new Set(athletes.map(athlete => athlete.id)).size, title: "Athlete profiles", detail: "Across six track and field events", tone: "clay" },
    { icon: MapPin, count: districts.length, title: "Districts covered", detail: "Across " + formatCount(states.length, "state"), tone: "blue" },
    { icon: ShieldCheck, count: verifiedCount, title: "Verified results", detail: "With source evidence", tone: "green" },
  ];
  return <section className="stats" aria-label="Record coverage">
    {stats.map(({ icon: Icon, count, title, detail, tone }) => <article className="stat-card" key={title}>
      <span className={"stat-icon " + tone}><Icon size={19} aria-hidden="true" /></span>
      <div><div className="stat-title">{title}</div><strong>{countFormat.format(count)}</strong><p>{detail}</p></div>
    </article>)}
  </section>;
}

function AthleteResults({ list, saved, onSave, onAthlete, sort, onSort, onClear, total = list.length, shortlist = false }) {
  return <section className="panel results" aria-labelledby="result-title">
    <header className="panel-heading">
      <div>
        <h2 id="result-title">{shortlist ? "Saved athletes" : "Athlete results"}</h2>
        <p aria-live="polite">{formatCount(total, shortlist ? "saved athlete" : "matching athlete")}</p>
      </div>
      {list.length > 0 && <Filter label="Sort athletes" value={sort}
        choices={[["default", "Default order"], ["progress", "Most improved"], ["name", "Name A–Z"]]} onChange={onSort} />}
    </header>
    {list.length === 0 ? <div className="empty-state">
      {shortlist ? <Bookmark aria-hidden="true" /> : <Search aria-hidden="true" />}
      <h3>{shortlist ? "Your shortlist is empty" : "No athletes match your search"}</h3>
      <p>{shortlist ? "Save athletes as you review results to assemble a shortlist for trials." : "Try a different event, district, or performance threshold."}</p>
      <Button variant="outline" onClick={onClear}>{shortlist ? "Discover athletes" : "Clear search and filters"}</Button>
    </div> : <div className="table-scroll" tabIndex={0} role="region" aria-label="Athlete results table">
      <table className="athlete-table">
        <thead><tr><th scope="col">Athlete</th><th scope="col">District</th><th scope="col">Event</th><th scope="col">Best mark</th><th scope="col">Progress</th><th scope="col">Evidence</th><th scope="col"><span className="sr-only">Shortlist</span></th></tr></thead>
        <tbody>{list.map(athlete => {
          const isSaved = saved.includes(athlete.id);
          return <tr key={athlete.id}>
            <th scope="row"><div className="athlete-name"><Avatar athlete={athlete} />
              <div><a href={onAthlete.href(athlete.id)} onClick={event => onAthlete.open(event, athlete.id)}>{athlete.name}</a><small>{athlete.category} / {athlete.age}</small></div>
            </div></th>
            <td>{athlete.district}<small>{athlete.state}</small></td>
            <td>{athlete.event}</td>
            <td className="mark">{formatMark(athlete.best, athlete.event)}</td>
            <td>{athlete.improvement == null ? "—" : <span className="progress"><TrendingUp size={14} aria-hidden="true" />{percentFormat.format(athlete.improvement)}</span>}</td>
            <td><Status verified={athlete.verified} nameCheck={athlete.records.at(-1)?.nameCheck} /></td>
            <td><Button size="icon" variant="ghost" className={isSaved ? "is-saved" : ""} aria-pressed={isSaved}
              aria-label={"Shortlist " + athlete.name} title={isSaved ? "Remove from shortlist" : "Add to shortlist"}
              onClick={() => onSave(athlete)}><Bookmark size={17} aria-hidden="true" /></Button></td>
          </tr>;
        })}</tbody>
      </table>
    </div>}
  </section>;
}

function ProgressChart({ athlete }) {
  const { records, event, benchmark } = athlete;
  const lowerIsBetter = events[event].lowerIsBetter;
  const marks = records.map(record => record.mark);
  if (benchmark != null) marks.push(benchmark);
  const min = Math.min(...marks);
  const max = Math.max(...marks);
  const x = index => 46 + index * 435 / Math.max(1, records.length - 1);
  const y = mark => 24 + 112 * (lowerIsBetter ? (mark - min) : (max - mark)) / (max - min || 1);
  const points = records.map((record, index) => x(index) + "," + y(record.mark)).join(" ");
  return <div className="chart-box">
    <svg viewBox="0 0 530 158" role="img" aria-labelledby="chart-title">
      <title id="chart-title">{athlete.name + "’s recorded marks over time."}</title>
      {[24, 80, 136].map(line => <line key={line} x1="46" x2="481" y1={line} y2={line} className="chart-grid" />)}
      {benchmark != null && <line x1="46" x2="481" y1={y(benchmark)} y2={y(benchmark)} className="chart-benchmark" />}
      <polyline points={points} className="chart-line" />
      {records.map((record, index) => <circle key={record.id} cx={x(index)} cy={y(record.mark)} r="5" className={record.verified ? "chart-point" : "chart-point pending"} />)}
    </svg>
    <ol className="chart-labels" style={{ gridTemplateColumns: "repeat(" + Math.min(records.length, 4) + ", minmax(0, 1fr))" }}>{records.slice(-4).map(record => <li key={record.id}><strong>{formatMark(record.mark, event)}</strong><span>{dateFormat.format(record.date)}</span></li>)}</ol>
  </div>;
}

function AthleteProfile({ athlete, saved, onClose, onSave, sourceLink, sources }) {
  const dialog = useRef(null);
  useEffect(() => {
    const element = dialog.current;
    const previous = document.activeElement;
    element.showModal();
    return () => {
      if (element.open) element.close();
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, [athlete.id]);
  const benchmarkMet = athlete.verifiedBest != null && (events[athlete.event].lowerIsBetter
    ? athlete.verifiedBest <= athlete.benchmark : athlete.verifiedBest >= athlete.benchmark);
  const titles = new Map(sources.map(source => [source.id, source.name]));
  return <dialog ref={dialog} className="profile-dialog" aria-labelledby="profile-title"
    onCancel={event => { event.preventDefault(); onClose(); }}
    onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="profile-content">
      <div className="profile-top"><Status verified={athlete.verified} nameCheck={athlete.records.at(-1)?.nameCheck} />
        <Button size="icon" variant="ghost" aria-label="Close athlete profile" onClick={onClose}><X size={22} aria-hidden="true" /></Button>
      </div>
      <header className="profile-heading"><Avatar athlete={athlete} /><div>
        <h2 id="profile-title">{athlete.name}</h2>
        <p>{athlete.district}, {athlete.state} / {athlete.category} {athlete.age} / {athlete.event}</p>
      </div></header>
      <div className="profile-metrics">
        <div><span>Best recorded mark</span><strong>{formatMark(athlete.best, athlete.event)}</strong></div>
        <div><span>Progress</span><strong>{athlete.improvement == null ? "Insufficient history" : percentFormat.format(athlete.improvement)}</strong></div>
        {athlete.benchmark != null && <div><span>Sample benchmark</span><strong>{formatMark(athlete.benchmark, athlete.event)}</strong><small>{benchmarkMet ? "Met with a verified mark" : "Awaiting a qualifying verified mark"}</small></div>}
      </div>
      {athlete.records.length > 1 && <section className="profile-section"><h3>Recorded marks</h3><p>{athlete.benchmark != null && "The dashed line shows the sample benchmark. "}Hollow points indicate results awaiting independent verification.</p><ProgressChart athlete={athlete} /></section>}
      <section className="profile-section"><h3>Competition evidence</h3>
        <ul className="evidence-list">{[...athlete.records].reverse().map(record => <li key={record.id}>
          <div><a href={sourceLink.href(record.competition, record.id)} onClick={event => sourceLink.open(event, record.competition, record.id)}>{titles.get(record.competition)}</a><small>{dateFormat.format(record.date)}</small>{record.nameCheck && <small>{record.nameCheck.reason}</small>}</div>
          <strong>{formatMark(record.mark, athlete.event)}</strong><Status verified={record.verified} nameCheck={record.nameCheck} />
        </li>)}</ul>
      </section>
      <footer className="profile-footer"><Button variant={saved ? "outline" : "primary"} onClick={() => onSave(athlete)}>
        <Bookmark size={16} aria-hidden="true" />{saved ? "Remove from shortlist" : "Add to shortlist"}
      </Button></footer>
    </div>
  </dialog>;
}

function CompetitionRecords({ sourceId, recordId, sourceLink, athleteLink, sources }) {
  const source = sources.find(item => item.id === sourceId);
  return <>
    <header className="page-intro"><h1>Competition records</h1><p>Trace each result to its competition and evidence.</p></header>
    <div className="source-grid">{sources.map(item => {
      const pending = item.results.filter(record => !record.verified).length;
      return <a key={item.id} className="panel source-card" href={sourceLink.href(item.id)}
        aria-current={item.id === sourceId ? "location" : undefined}
        onClick={event => sourceLink.open(event, item.id)}>
        <div className="source-icon"><Database size={19} aria-hidden="true" /></div>
        <div><h2>{item.name}</h2><p>{item.district ? item.district + ", " + item.state : item.type}</p><small>{formatCount(item.results.length, "result")} · {pending ? formatCount(pending, "result") + " awaiting verification" : "All verified"}</small></div>
        <ChevronRight size={16} aria-hidden="true" />
      </a>;
    })}</div>
    {source && <section className="panel source-detail" id="selected-source" aria-labelledby="source-title">
      <header className="panel-heading"><div><h2 id="source-title">{source.name}</h2><p>{source.type} · {formatCount(source.results.length, "result")}{source.filename && " · " + source.filename}</p></div></header>
      <ul className="evidence-list">{source.results.map(record => <li key={record.id} id={"record-" + record.id}
        className={record.id === recordId ? "selected-evidence" : undefined} tabIndex={record.id === recordId ? -1 : undefined}>
        <div><a href={athleteLink.href(record.athlete.id)} onClick={event => athleteLink.open(event, record.athlete.id)}>{record.athlete.name}</a><small>{record.athlete.event} · {dateFormat.format(record.date)}{record.location && " · " + record.location}{record.timing && " · " + (record.timing === "automatic" ? "FAT" : "Hand timed")}{record.wind != null && " · Wind " + record.wind + " m/s"}</small>{record.nameCheck && <small>{record.nameCheck.reason}</small>}</div>
        <strong>{formatMark(record.mark, record.athlete.event)}</strong><Status verified={record.verified} nameCheck={record.nameCheck} />
      </li>)}</ul>
    </section>}
  </>;
}

function exportShortlist(list) {
  const row = values => values.map(value => {
    const text = String(value);
    const safeText = /^\s*[=+\-@]/.test(text) ? "'" + text : text;
    return '"' + safeText.replaceAll('"', '""') + '"';
  }).join(",");
  const lines = [row(["Athlete", "District", "State", "Event", "Category", "Age group", "Best mark", "Evidence"])];
  for (const athlete of list) lines.push(row([
    athlete.name, athlete.district, athlete.state, athlete.event, athlete.category, athlete.age,
    formatMark(athlete.best, athlete.event), athlete.verified ? "Verified" : "Needs review",
  ]));
  const file = new Blob(["\uFEFF" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
  const anchor = document.createElement("a");
  anchor.href = URL.createObjectURL(file);
  anchor.download = "bharat-athletiq-shortlist.csv";
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(anchor.href), 1000);
}

function App() {
  const [state, setState] = useState(readLocation);
  const [catalog, setCatalog] = useState(sampleCatalog);
  const [catalogRevision, setCatalogRevision] = useState(0);
  const [access, setAccess] = useState(null);
  const [showSignIn, setShowSignIn] = useState(false);
  const [draft, setDraft] = useState("");
  const [chatPrompt, setChatPrompt] = useState(null);
  const [chatHistory, setChatHistory] = useState([]);
  const [saved, setSaved] = useState(loadSaved);
  const [announcement, setAnnouncement] = useState("");
  const [filtersOpen, setFiltersOpen] = useState(Object.values(state.filters).some(Boolean));
  const [expandedHome, setExpandedHome] = useState(false);
  const searchInput = useRef(null);
  const profileOpenedHere = useRef(false);
  const { page, filters, sort, athleteId, sourceId, recordId } = state;
  const query = chatPrompt ?? state.query;
  const byId = new Map(catalog.athletes.map(athlete => [athlete.id, athlete]));
  const districts = [...new Set(catalog.athletes.map(athlete => athlete.district))].sort();
  const states = [...new Set(catalog.athletes.map(athlete => athlete.state))];
  const activeFilters = Object.values(filters).filter(Boolean).length;
  const isScoutSearch = page === "discover" && Boolean(query || activeFilters);
  const search = useScoutSearch(isScoutSearch ? { query, filters, context: chatHistory.map(turn => turn.prompt) } : null, catalogRevision);
  const local = access?.mode === "local";
  const pilot = access?.mode === "pilot";
  const canIntake = local || (page === "athlete" ? access?.role === "athlete" : access?.role === "organizer") || access?.role === "admin";
  const intakePage = page === "intake" || page === "athlete";
  const workspaceLabel = local ? "Local workspace" : access?.role ? "Signed in" : pilot ? "Public Discover" : "Sample records";

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/access", { signal: controller.signal }).then(response => response.ok ? response.json() : null)
      .then(status => { if (status && !controller.signal.aborted) setAccess(status); }).catch(() => {});
    return () => controller.abort();
  }, []);

  function updateSession(status) {
    clearSearch();
    setCatalog(sampleCatalog);
    setAccess(status);
    setShowSignIn(false);
    setCatalogRevision(value => value + 1);
  }

  async function logOut() {
    try {
      updateSession(await changeHostedSession("logout"));
    } catch {
      setAnnouncement("Sign-out failed. Try again.");
    }
  }

  useEffect(() => {
    if (page === "athlete") return;
    const controller = new AbortController();
    fetch("/api/catalog", { signal: controller.signal }).then(response => {
      if (!response.ok) throw new Error("Catalog unavailable");
      return response.json();
    }).then(payload => {
      if (!controller.signal.aborted) setCatalog(hydrateCatalog(payload));
    }).catch(() => {});
    return () => controller.abort();
  }, [catalogRevision, page === "athlete"]);

  useEffect(() => {
    function onPop() {
      const next = readLocation();
      setState(next);
      if (next.query) {
        setChatPrompt(null);
        setChatHistory([]);
      }
      setExpandedHome(false);
      if (Object.values(next.filters).some(Boolean)) setFiltersOpen(true);
      profileOpenedHere.current = false;
    }
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  useEffect(() => {
    document.title = nav.find(item => item.id === page).text + " | Bharat AthletiQ";
  }, [page]);

  useEffect(() => {
    if (page === "records" && sourceId && !athleteId) {
      const record = recordId && document.getElementById("record-" + recordId);
      if (record) record.focus({ preventScroll: true });
      (record || document.getElementById("selected-source"))?.scrollIntoView({ block: "nearest" });
    }
  }, [page, sourceId, recordId, athleteId, catalog.sourceRecords]);

  function navigate(next, replace = false) {
    const url = makeUrl(next);
    if (url !== location.pathname + location.search) history[replace ? "replaceState" : "pushState"](null, "", url);
    setState(next);
  }

  function follow(event, action) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    action();
  }

  function routeFor(nextPage) {
    return { ...state, page: nextPage, athleteId: "", sourceId: "", recordId: "" };
  }

  function openPage(nextPage) {
    profileOpenedHere.current = false;
    navigate(routeFor(nextPage));
    window.scrollTo(0, 0);
  }

  function updateSearch(value) {
    const nextQuery = value.trim();
    if (!nextQuery || search.pending) return;
    if (query && search.payload?.summary) {
      setChatHistory(previous => [...previous, { prompt: query, summary: search.payload.summary }].slice(-5));
    } else if (query === nextQuery) {
      search.retry();
    }
    setDraft("");
    setExpandedHome(false);
    setChatPrompt(nextQuery);
    if (state.query) navigate({ ...state, query: "" }, true);
  }

  function clearSearch() {
    setDraft("");
    setChatPrompt("");
    setChatHistory([]);
    setExpandedHome(false);
    navigate({ ...state, query: "", filters: emptyFilters });
  }

  function setFilter(key, value) {
    setExpandedHome(false);
    navigate({ ...state, filters: { ...filters, [key]: value } });
  }

  function toggleSaved(athlete) {
    const isSaved = saved.includes(athlete.id);
    const next = isSaved ? saved.filter(id => id !== athlete.id) : [...saved, athlete.id];
    setSaved(next);
    try {
      localStorage.setItem("athletiq-shortlist-v1", JSON.stringify(next));
      setAnnouncement(athlete.name + (isSaved ? " removed from shortlist." : " added to shortlist."));
    } catch {
      setAnnouncement("Shortlist updated for this session. Browser storage is unavailable.");
    }
  }

  const athleteLink = {
    href: id => makeUrl({ ...state, athleteId: id }),
    open: (event, id) => follow(event, () => {
      profileOpenedHere.current = true;
      navigate({ ...state, athleteId: id });
    }),
  };
  const sourceState = (id, record = "") => ({ ...routeFor("records"), sourceId: id, recordId: record });
  const sourceLink = {
    href: (id, record) => makeUrl(sourceState(id, record)),
    open: (event, id, record) => follow(event, () => {
      const replace = profileOpenedHere.current && Boolean(athleteId);
      profileOpenedHere.current = false;
      navigate(sourceState(id, record), replace);
    }),
  };

  const list = page === "shortlist" ? saved.map(id => byId.get(id)).filter(Boolean) : [...catalog.athletes];
  if (sort === "progress") list.sort((a, b) => (b.improvement ?? -Infinity) - (a.improvement ?? -Infinity));
  if (sort === "name") list.sort((a, b) => a.name.localeCompare(b.name, "en-IN"));
  const limited = page === "discover" && !isScoutSearch && !expandedHome && list.length > 6;
  const profile = page !== "athlete" && byId.get(athleteId);
  const current = nav.find(item => item.id === page);

  return <div className={page === "athlete" ? "athlete-shell" : "app-shell"}>
    <a className="skip-link" href="#main">Skip to content</a>
    {page !== "athlete" && <aside className="sidebar">
      <a className="brand-link" href="/" aria-label="Choose workspace"><Logo /></a>
      <nav aria-label="Scout workspace" className="main-nav">
        <div className="nav-caption">Scout workspace</div>
        {nav.filter(item => item.id !== "athlete").map(({ id, text, icon: Icon }) => <a key={id} href={makeUrl(routeFor(id))}
          onClick={event => follow(event, () => openPage(id))} aria-current={page === id ? "page" : undefined}>
          <Icon size={18} aria-hidden="true" /><span>{text}</span>
          {id === "shortlist" && saved.length > 0 && <span className="nav-count">{countFormat.format(saved.length)}</span>}
        </a>)}
      </nav>
      <div className="sidebar-foot"><div className="demo-symbol"><FlaskConical size={17} aria-hidden="true" /></div><div><strong>{workspaceLabel}</strong><span>Track and field records</span></div></div>
    </aside>}
    <div className="workspace">
      <header className="topbar"><div className="breadcrumbs"><a href="/">Choose workspace</a><ChevronRight size={14} aria-hidden="true" /><strong>{current.text}</strong></div>
        <div className="topbar-session">
          <span className="sample-label"><span aria-hidden="true" />{workspaceLabel}</span>
          {pilot && (access.role
            ? <Button variant="outline" size="small" onClick={() => void logOut()}>Sign out</Button>
            : <Button variant="outline" size="small" aria-expanded={showSignIn} onClick={() => setShowSignIn(open => !open)}>Sign in</Button>)}
        </div>
      </header>
      <main id="main" tabIndex={-1}>
        {intakePage && !canIntake && <section className="role-banner"><h1>{page === "athlete" ? "Athlete workspace" : "Meet organizer intake"}</h1></section>}
        {pilot && !access.role && (showSignIn || intakePage) && (
          page === "athlete" && !access.athleteSignup && access.otpChannels?.length
            ? <AthleteOtpSignIn channels={access.otpChannels} onSession={updateSession} />
            : <HostedSignIn key={page} onSession={updateSession}
              signupRole={page === "athlete" ? "athlete" : page === "intake" ? "organizer" : undefined}
              allowSignup={(page === "athlete" && access.athleteSignup) || (page === "intake" && access.organizerSignup)} />
        )}
        {intakePage && access?.mode === "demo" && <section className="panel intake-start">
          <h1>Explore the sample workspace</h1>
          <p>Discover uses fictional competition records. Submissions are available in the invited pilot.</p>
          <a href="/">Choose workspace</a>
        </section>}
        {intakePage && pilot && access.role && !canIntake && <section className="panel intake-start">
          <h1>This workspace needs a different account</h1>
          <p>Sign in with an {page === "athlete" ? "athlete" : "organizer"} account.</p>
        </section>}
        {page === "discover" && <>
          <section className="hero" aria-labelledby="discover-title">
            <img src="./images/track-sprint.webp" width="1350" height="900" alt="" fetchPriority="high" />
            <div className="hero-content"><p className="hero-kicker"><span aria-hidden="true" />Indian track &amp; field</p>
              <h1 id="discover-title">Find the next<br />contender.</h1>
              <p>Discover promising athletes across districts and trace their progress back to competition results.</p>
            </div>
          </section>
          <ScoutChat draft={draft} onDraft={setDraft} onSend={updateSearch} inputRef={searchInput}
            history={chatHistory} query={query} search={search} examples={examples} onExample={updateSearch}
            onReset={() => { clearSearch(); searchInput.current?.focus(); }} filtersOpen={filtersOpen}
            onToggleFilters={() => setFiltersOpen(open => !open)} activeFilters={activeFilters}>
              <Filter label="Event" value={filters.event} choices={[["", "All events"], ...Object.keys(events).map(name => [name, name])]} onChange={value => setFilter("event", value)} />
              <Filter label="Age group" value={filters.age} choices={[["", "All age groups"], ["U18", "U18"], ["U20", "U20"]]} onChange={value => setFilter("age", value)} />
              <Filter label="Competition category" value={filters.category} choices={[["", "All categories"], ["Women", "Women"], ["Men", "Men"]]} onChange={value => setFilter("category", value)} />
              <Filter label="District" value={filters.district} choices={[["", "All districts"], ...districts.map(name => [name, name])]} onChange={value => setFilter("district", value)} />
              <Filter label="Evidence status" value={filters.status} choices={[["", "All evidence"], ["verified", "Meet verified"], ["review", "Meet not verified"], ["name_match", "Name match passed"], ["name_unverified", "Name check not verified"]]} onChange={value => setFilter("status", value)} />
          </ScoutChat>
          </>}
        {page === "discover" && <Stats athletes={catalog.athletes} districts={districts} states={states} />}
        {page === "shortlist" && <header className="page-intro shortlist-intro"><div><h1>My shortlist</h1><p>Review the athletes you’re considering for in-person assessment.</p></div>
          <Button variant="outline" disabled={!list.length} onClick={() => { exportShortlist(list); setAnnouncement("Shortlist CSV exported."); }}><ArrowDownToLine size={16} aria-hidden="true" />Export CSV</Button>
        </header>}
        {isScoutSearch && <ScoutResults search={search} saved={saved} onSave={toggleSaved}
          onClear={clearSearch} athleteLink={athleteLink} sourceLink={sourceLink} byId={byId} />}
        {(page === "discover" || page === "shortlist") && !isScoutSearch && <AthleteResults list={limited ? list.slice(0, 6) : list} saved={saved} onSave={toggleSaved} onAthlete={athleteLink}
          sort={sort} total={list.length} onSort={value => navigate({ ...state, sort: value })} shortlist={page === "shortlist"}
          onClear={page === "shortlist" ? () => openPage("discover") : clearSearch} />}
        {limited && <div className="show-all"><Button onClick={() => setExpandedHome(true)} variant="outline">Show all {countFormat.format(list.length)} athletes <ChevronDown size={15} aria-hidden="true" /></Button></div>}
        {page === "records" && <CompetitionRecords sourceId={sourceId} recordId={recordId} sourceLink={sourceLink} athleteLink={athleteLink} sources={catalog.sourceRecords} />}
        {page === "intake" && canIntake && <Intake hosted={pilot} onPublished={() => setCatalogRevision(value => value + 1)} onDiscover={() => openPage("discover")} />}
        {page === "athlete" && canIntake && <AthletePortal hosted={pilot} onPublished={() => setCatalogRevision(value => value + 1)} />}
      </main>
    </div>
    <div className="sr-only" role="status">{announcement}</div>
    {profile && <AthleteProfile athlete={profile} saved={saved.includes(profile.id)} onSave={toggleSaved} sourceLink={sourceLink} sources={catalog.sourceRecords}
      onClose={() => {
        if (profileOpenedHere.current) {
          profileOpenedHere.current = false;
          history.back();
        } else {
          navigate({ ...state, athleteId: "" }, true);
        }
      }} />}
  </div>;
}

function RoleEntry() {
  return <main className="role-entry">
    <header><Logo /></header>
    <div className="role-stage">
      <img src="/images/track-sprint.webp" alt="" fetchPriority="high" />
      <div className="lane-ribbon" aria-hidden="true" />
      <h1>Choose your<br />workspace.</h1>
    </div>
    <div className="role-choices">
      <a href="/athlete"><strong>Athlete</strong><span>Upload your competition records.</span><b aria-hidden="true">↗</b></a>
      <a href="/scout"><strong>Scout / Meet organizer</strong><span>Discover athletes or publish meet results.</span><b aria-hidden="true">↗</b></a>
    </div>
  </main>;
}

const entryParams = new URLSearchParams(location.search);
const legacyRoute = ["view", "q", "athlete", "source", "record", "sort", ...Object.keys(emptyFilters)].some(key => entryParams.has(key));
if (location.pathname === "/" && legacyRoute) {
  history.replaceState(null, "", makeUrl(readLocation()) + location.hash);
}
createRoot(document.getElementById("root")).render(location.pathname === "/" ? <RoleEntry /> : <App />);
