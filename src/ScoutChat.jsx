import React from "react";
import { ArrowUp, ArrowUpRight, ListFilter, MessageCircle, Plus } from "lucide-react";
import { Button } from "./ui.jsx";

export function ScoutChat({
  draft, onDraft, onSend, inputRef, history, query, search, examples, onExample,
  onReset, filtersOpen, onToggleFilters, activeFilters, children,
}) {
  const conversation = Boolean(history.length || query);
  return <section className="panel scout-chat" aria-labelledby="scout-chat-title">
    <header className="scout-chat-header">
      <div className="scout-chat-title">
        <span className="scout-chat-icon"><MessageCircle size={20} aria-hidden="true" /></span>
        <div>
          <h2 id="scout-chat-title">Scout assistant</h2>
          <p>Ask for athletes by event, location, age group, or performance.</p>
        </div>
      </div>
      {(conversation || activeFilters > 0) && <Button variant="outline" onClick={onReset}>
        <Plus size={15} aria-hidden="true" />New chat
      </Button>}
    </header>
    {(conversation || search.payload?.summary || search.pending) && <div className="scout-chat-thread" aria-label="Scout conversation" role="log">
      {history.map(({ prompt, summary }, index) => <React.Fragment key={index}>
        <p className="scout-message scout-message-you"><span>You</span>{prompt}</p>
        <p className="scout-message scout-message-assistant"><span>Scout assistant</span>{summary}</p>
      </React.Fragment>)}
      {query && <p className="scout-message scout-message-you"><span>You</span>{query}</p>}
      {search.pending && <p className="scout-message scout-message-assistant"><span>Scout assistant</span>Checking competition records…</p>}
      {search.payload?.summary && <p className="scout-message scout-message-assistant"><span>Scout assistant</span>{search.payload.summary}</p>}
    </div>}
    {!conversation && <div className="scout-chat-examples" aria-label="Suggested prompts">
      {examples.map(example => <button type="button" key={example} onClick={() => onExample(example)}>
        {example}<ArrowUpRight aria-hidden="true" size={14} />
      </button>)}
    </div>}
    <form className="scout-composer" onSubmit={event => { event.preventDefault(); onSend(draft); }}>
      <label htmlFor="scout-prompt" className="sr-only">Message the scout assistant</label>
      <textarea id="scout-prompt" ref={inputRef} value={draft} onChange={event => onDraft(event.target.value)}
        rows={2} maxLength={400} placeholder={conversation ? "Ask a follow-up, e.g. Only U20" : "e.g. Find U20 women running 100 m under 12.5 seconds"}
        onKeyDown={event => {
          if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            event.currentTarget.form.requestSubmit();
          }
        }} />
      <div className="scout-composer-actions">
        <Button variant="outline" aria-expanded={filtersOpen} aria-controls="search-filters" onClick={onToggleFilters}>
          <ListFilter size={16} aria-hidden="true" />Filters{activeFilters ? " (" + activeFilters + ")" : ""}
        </Button>
        <Button type="submit" disabled={!draft.trim() || search.pending}>Send <ArrowUp size={17} aria-hidden="true" /></Button>
      </div>
    </form>
    <div id="search-filters" className="filters-row" hidden={!filtersOpen}>{children}</div>
  </section>;
}
