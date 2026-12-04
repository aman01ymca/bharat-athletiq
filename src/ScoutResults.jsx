import React from "react";
import { Bookmark, ExternalLink, Search, TrendingUp } from "lucide-react";
import { countFormat, formatMark } from "./athletes.js";
import { Button, Status } from "./ui.jsx";

const modeLabel = {
  sample: "Rules-based search",
  fallback: "Rules-based results available",
};

function EvidenceLink({ evidence, sourceLink, showMark = false }) {
  const { sourceId, recordId, sourceName, date, mark } = evidence;
  return <a className="evidence-link" href={sourceLink.href(sourceId, recordId)}
    onClick={event => sourceLink.open(event, sourceId, recordId)} title={sourceName + " · " + date + " · " + mark}>
    {sourceName}{showMark && <span> · {mark}</span>}<ExternalLink size={12} aria-hidden="true" />
  </a>;
}

export function ScoutResults({ search, saved, onSave, onClear, athleteLink, sourceLink, byId }) {
  const { pending, payload, error, retry } = search;
  const matches = payload?.matches ?? [];
  const count = matches.length;
  return <section className="panel results" aria-labelledby="scout-results-title" aria-busy={Boolean(pending)}>
    <header className="panel-heading">
      <div>
        <h2 id="scout-results-title">Scout recommendations</h2>
        <p role="status">{pending ? "Searching competition records…" : payload && !payload.clarification
          ? countFormat.format(count) + (count === 1 ? " matching athlete" : " matching athletes") : ""}</p>
      </div>
      {payload && <span className="recommendation-mode">{payload.mode === "agent"
        ? (payload.provider === "sarvam" ? "Sarvam scout agent" : "OpenAI scout agent")
        : modeLabel[payload.mode]}</span>}
    </header>
    {error && <div className="empty-state" role="alert">
      <h3>Search is temporarily unavailable</h3><p>Try again to check the records.</p>
      <Button variant="outline" onClick={retry}>Retry search</Button>
    </div>}
    {payload && count === 0 && <div className="empty-state">
      <Search aria-hidden="true" />
      <h3>{payload.clarification ? "Refine your search" : "No athletes match your search"}</h3>
      {!payload.summary && <p>{payload.clarification ?? "Try a different event, district, or performance threshold."}</p>}
      <Button variant="outline" onClick={onClear}>Clear search and filters</Button>
    </div>}
    {count > 0 && <ol className="recommendations" aria-label="Ranked athlete matches">
      {matches.map(match => {
        const athlete = byId.get(match.athleteId);
        if (!athlete) return null;
        const isSaved = saved.includes(athlete.id);
        return <li key={athlete.id} value={match.rank} className="recommendation">
          <div className="recommendation-header">
            <span className="recommendation-rank" aria-label={"Rank " + match.rank}>{countFormat.format(match.rank)}</span>
            <div className="recommendation-athlete">
              <h3><a href={athleteLink.href(athlete.id)} onClick={event => athleteLink.open(event, athlete.id)}>{athlete.name}</a></h3>
              <p>{athlete.category} / {athlete.age} · {athlete.district}</p>
            </div>
            <div className="recommendation-mark">
              <strong>{formatMark(match.mark, athlete.event)}</strong>
              <Status verified={match.evidence.verified} nameCheck={match.evidence.nameCheck} />
            </div>
            <Button size="icon" variant="ghost" className={isSaved ? "is-saved" : ""} aria-pressed={isSaved}
              aria-label={"Shortlist " + athlete.name} onClick={() => onSave(athlete)}><Bookmark size={17} aria-hidden="true" /></Button>
          </div>
          <div className="recommendation-body">
            <div><p>{match.reason}</p>{match.evidence.nameCheck && <p>{match.evidence.nameCheck.reason}</p>}
              <EvidenceLink evidence={match.evidence} sourceLink={sourceLink} /></div>
            <div>
              <p className="recommendation-highlight"><TrendingUp size={15} aria-hidden="true" />{match.highlight.text}</p>
              <div className="evidence-links">{match.highlight.evidence.map(evidence =>
                <EvidenceLink key={evidence.recordId} evidence={evidence} sourceLink={sourceLink} showMark />)}</div>
            </div>
          </div>
        </li>;
      })}
    </ol>}
  </section>;
}
