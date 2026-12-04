import React, { useEffect, useState } from "react";
import { FileUp, PenLine, RotateCcw } from "lucide-react";
import { Button } from "./ui.jsx";

const labels = {
  athleteName: "Athlete name", athleteReference: "Registration ID with issuer (optional)",
  event: "Event", category: "Recorded category", ageGroup: "Age group",
  district: "Athlete district", state: "Athlete state", meetName: "Meet name",
  date: "Result date", markRaw: "Recorded mark", timing: "Timing method (optional)", wind: "Wind in m/s (optional)",
};
const hints = { athleteReference: "Example: State federation / 12345", event: "Example: 100 m",
  ageGroup: "Example: U20", date: "YYYY-MM-DD or DD/MM/YYYY", markRaw: "Example: 12.04 s or 5.62 m" };
const languages = [["en-IN", "English"], ["hi-IN", "Hindi"], ["mr-IN", "Marathi"], ["kn-IN", "Kannada"],
  ["ta-IN", "Tamil"], ["te-IN", "Telugu"], ["bn-IN", "Bengali"], ["pa-IN", "Punjabi"],
  ["gu-IN", "Gujarati"], ["ml-IN", "Malayalam"], ["or-IN", "Odia"], ["as-IN", "Assamese"]];
const api = "/api/intake";

async function request(path, options) {
  const response = await fetch(api + path, options);
  const payload = await response.json();
  if (!response.ok) throw Object.assign(new Error(payload.error || "Result intake is unavailable."), { fields: payload.errors });
  return payload;
}

export function Intake({ onPublished, onDiscover, hosted = false }) {
  const role = "organizer";
  const [language, setLanguage] = useState("en-IN");
  const [job, setJob] = useState(null);
  const [rows, setRows] = useState([]);
  const [jobs, setJobs] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [fieldErrors, setFieldErrors] = useState({});
  const [pollAttempt, setPollAttempt] = useState(0);
  const uploadLimit = hosted ? 3 : 10;

  useEffect(() => {
    const controller = new AbortController();
    request("/jobs", { signal: controller.signal }).then(setJobs).catch(() => {});
    return () => controller.abort();
  }, [job?.id, job?.status]);

  function showJob(next) {
    setJob(next);
    setRows(next.drafts.map((draft, index) => ({ index, included: true, fields: draft.fields })));
  }

  useEffect(() => {
    if (job?.status !== "extracting") return;
    const controller = new AbortController();
    let timeout;
    let started = Date.now();
    async function poll() {
      try {
        const next = await request("/jobs/" + job.id, { signal: controller.signal });
        if (controller.signal.aborted) return;
        if (next.status !== "extracting") {
          showJob(next);
          return;
        }
        setJob(next);
        if (Date.now() - started < 90_000) timeout = setTimeout(poll, 2500);
        else setError("Extraction is still running. You can resume it from Recent submissions.");
      } catch (error) {
        if (!controller.signal.aborted) setError(error.message);
      }
    }
    void poll();
    return () => { controller.abort(); clearTimeout(timeout); };
  }, [job?.id, job?.status, pollAttempt]);

  async function run(action, finished = showJob) {
    setBusy(true);
    setError("");
    setFieldErrors({});
    try {
      finished(await action());
    } catch (error) {
      setError(error.message);
      setFieldErrors(error.fields || {});
    } finally {
      setBusy(false);
    }
  }

  function upload(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const file = form.get("file");
    if (!file?.size) return;
    if (file.size > uploadLimit * 1024 * 1024) { setError("Choose a file up to " + uploadLimit + " MB."); return; }
    void run(() => request("/uploads", {
      method: "POST", body: file, headers: {
        "Content-Type": "application/octet-stream", "X-Upload-Name": encodeURIComponent(file.name),
        "X-Upload-Role": role, "X-Upload-Language": language,
        ...(hosted ? { "X-Adult-Consent": String(form.has("adultConsent")) } : {}),
      },
    }), next => { showJob(next); setPollAttempt(value => value + 1); });
  }

  function patchRow(index, patch) {
    setRows(previous => previous.map(row => row.index === index ? { ...row, ...patch(row) } : row));
  }

  function publish(event) {
    event.preventDefault();
    const selected = rows.filter(row => row.included).map(({ index, fields }) => ({ index, fields }));
    const approved = new FormData(event.currentTarget).has("adultConsent");
    void run(() => request("/jobs/" + job.id + "/publish", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        rows: selected,
        ...(hosted ? { adultConsent: approved, publicConsent: approved } : {}),
      }),
    }), next => { showJob(next); onPublished(); });
  }

  return <>
    <header className="page-intro">
      <h1>Meet organizer intake</h1>
      <p>Upload a meet report or enter a result. Review the extracted values before publishing them to Discover.</p>
    </header>
    <section className="panel intake-start" aria-labelledby="intake-start-title">
      <h2 id="intake-start-title">New submission</h2>
      <form onSubmit={upload} className="intake-upload">
        <label className="intake-field"><span>Result file</span>
          <input name="file" type="file" accept=".pdf,.png,.jpg,.jpeg,.tif,.tiff,.xlsx,.csv" required aria-describedby="intake-formats" />
        </label>
        <label className="intake-field"><span>Document language</span>
          <select value={language} onChange={event => setLanguage(event.target.value)}>
            {languages.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>
        <p id="intake-formats">PDF, PNG, JPG, TIFF, Excel (.xlsx), or CSV up to {uploadLimit} MB. {hosted
          ? "Transcribe PDF and image results by hand. Upload competition proof only."
          : "PDFs and images are sent to Sarvam for extraction."}</p>
        {hosted && <label className="intake-include"><input type="checkbox" name="adultConsent" required />All people in this file are adults who consented to sharing their results.</label>}
        <Button type="submit" disabled={busy}><FileUp size={16} aria-hidden="true" />Upload for review</Button>
      </form>
      <Button variant="outline" disabled={busy} onClick={() => void run(() => request("/manual", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ role }),
      }))}><PenLine size={15} aria-hidden="true" />Enter a result by hand</Button>
    </section>

    {error && <p className="intake-error" role="alert">{error}</p>}
    {job && <section className="panel intake-review" aria-labelledby="intake-review-title" aria-busy={busy}>
      <h2 id="intake-review-title">{job.status === "published" ? "Results published" : "Review submission"}</h2>
      <p className="intake-muted">{job.filename}</p>
      {job.kind !== "manual" && <a className="evidence-link" href={api + "/jobs/" + job.id + "/original"}>Download original file</a>}
      {job.warning && <p className="intake-notice" role="status">{job.warning}</p>}
      {job.status === "extracting" && <div className="intake-status">
        <p role="status">Preparing result drafts…</p>
        {error && <Button variant="outline" onClick={() => { setError(""); setPollAttempt(value => value + 1); }}><RotateCcw size={15} aria-hidden="true" />Resume extraction</Button>}
      </div>}
      {job.status === "review" && <form onSubmit={publish}>
        <p className="intake-muted">Compare each draft with the source. Publishing makes confirmed values searchable as reported results.</p>
        {rows.map(row => {
          const { index, fields } = row;
          const draft = job.drafts[index];
          return <details key={job.id + "-" + index} className="intake-row" open={index === 0 || Boolean(fieldErrors[index])}>
            <summary>{fields.athleteName || "Result " + (index + 1)}<small>{draft.location}</small></summary>
            <div className="intake-row-content">
              <label className="intake-include"><input type="checkbox" checked={row.included}
                onChange={event => patchRow(index, () => ({ included: event.target.checked }))} />Include this result</label>
              <div className="intake-fields">
                {Object.entries(labels).map(([key, label]) => {
                  const issue = fieldErrors[index]?.[key];
                  const uncertain = draft.lowConfidence?.includes(key);
                  const messageId = "review-" + index + "-" + key;
                  return <label className="intake-field" key={key}>
                    <span>{label}</span>
                    <input value={fields[key]} name={key} maxLength={180} autoComplete="off" placeholder={hints[key]}
                      aria-invalid={Boolean(issue)} aria-describedby={issue || uncertain ? messageId : undefined}
                      onChange={event => patchRow(index, current => ({ fields: { ...current.fields, [key]: event.target.value } }))} />
                    {(issue || uncertain) && <small id={messageId} className={issue ? "field-error" : ""}>{issue || "Check this extracted value against the original."}</small>}
                  </label>;
                })}
              </div>
            </div>
          </details>;
        })}
        {hosted && <label className="intake-include"><input type="checkbox" name="adultConsent" required />These adult athletes consented to making their names, locations and results searchable by anyone. Original files stay private.</label>}
        <Button type="submit" disabled={busy || !rows.some(row => row.included)}>Confirm and publish results</Button>
      </form>}
      {job.status === "published" && <>
        <p role="status">{job.publishedCount ? job.publishedCount + " new result(s) are searchable in Discover." : "These results were already in Discover."}</p>
        <Button onClick={onDiscover}>Open Discover</Button>
      </>}
    </section>}
    {jobs.length > 0 && <section className="panel intake-review" aria-labelledby="intake-history-title">
      <h2 id="intake-history-title">Recent submissions</h2>
      <ul className="intake-history">{jobs.map(item => <li key={item.id}>
        <span>{item.filename}<small>{({ extracting: "Processing", review: "Ready for review", published: "Published" })[item.status]}</small></span>
        <Button variant="outline" size="small" disabled={busy} onClick={() => void run(() => request("/jobs/" + item.id), next => {
          showJob(next); setPollAttempt(value => value + 1);
        })}>{item.status === "review" ? "Review" : "Open"}</Button>
      </li>)}</ul>
    </section>}
  </>;
}
