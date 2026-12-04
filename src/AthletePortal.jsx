import React, { useEffect, useState } from "react";
import { ArrowRight, FileUp, Fingerprint, ShieldCheck } from "lucide-react";
import { Button, Status } from "./ui.jsx";

const api = "/api/intake/athlete";
const emptyProfile = { fullName: "", dateOfBirth: "", gender: "", district: "", state: "", contact: "", guardianConsent: false, consent: false };
const fields = {
  athleteReference: "Sports registration ID with issuer (optional)", event: "Event",
  category: "Recorded category", ageGroup: "Age group", meetName: "Meet name",
  date: "Result date", markRaw: "Recorded mark", timing: "Timing method (optional)", wind: "Wind in m/s (optional)",
};

async function request(path, options) {
  const response = await fetch(api + path, options);
  const result = await response.json();
  if (!response.ok) throw Object.assign(new Error(result.error || "Athlete submission is unavailable."), { errors: result.errors });
  return result;
}

function json(body) {
  return { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
}

function fileData(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1]);
    reader.onerror = () => reject(new Error("The ID image could not be read."));
    reader.readAsDataURL(file);
  });
}

function Field({ label, issue, children }) {
  return <label className="intake-field"><span>{label}</span>{children}
    {issue && <small className="field-error">{issue}</small>}</label>;
}

export function AthletePortal({ onPublished, onDiscover, hosted = false }) {
  const uploadLimit = hosted ? 3 : 10;
  const [profile, setProfile] = useState(emptyProfile);
  const [job, setJob] = useState(null);
  const [index, setIndex] = useState(0);
  const [result, setResult] = useState(null);
  const [idProof, setIdProof] = useState(null);
  const [idConsent, setIdConsent] = useState(false);
  const [language, setLanguage] = useState("en-IN");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [errors, setErrors] = useState({});
  const [poll, setPoll] = useState(0);

  function openJob(next) {
    setJob(next);
    setIndex(0);
    setResult(next.drafts[0]?.fields ?? null);
    try { sessionStorage.setItem("athletiq-athlete-job", next.id); } catch { /* Optional recovery. */ }
  }

  useEffect(() => {
    let id;
    try { id = sessionStorage.getItem("athletiq-athlete-job"); } catch { return; }
    if (!id) return;
    const controller = new AbortController();
    request("/jobs/" + id, { signal: controller.signal })
      .then(next => { if (!controller.signal.aborted) openJob(next); }).catch(() => {});
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (job?.status !== "extracting") return;
    const controller = new AbortController();
    const deadline = Date.now() + 90_000;
    let timer;
    async function refresh() {
      try {
        const next = await request("/jobs/" + job.id, { signal: controller.signal });
        if (controller.signal.aborted) return;
        if (next.status === "review") { openJob(next); return; }
        setJob(next);
        if (Date.now() < deadline) timer = setTimeout(refresh, 2500);
        else setMessage("The upload is saved. Resume processing to check again.");
      } catch (error) {
        if (!controller.signal.aborted) setMessage(error.message);
      }
    }
    void refresh();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [job?.id, job?.status, poll]);

  async function run(action, handle = openJob) {
    setMessage("");
    setErrors({});
    setBusy(true);
    try { handle(await action()); } catch (error) {
      setMessage(error.message);
      setErrors(error.errors ?? {});
    } finally { setBusy(false); }
  }

  function upload(event) {
    event.preventDefault();
    const file = new FormData(event.currentTarget).get("proof");
    if (!file?.size) return;
    if (file.size > uploadLimit * 1024 * 1024) { setMessage("Choose a result file up to " + uploadLimit + " MB."); return; }
    void run(() => request("/uploads", {
      method: "POST", body: file, headers: {
        "Content-Type": "application/octet-stream", "X-Upload-Name": encodeURIComponent(file.name),
        "X-Upload-Language": language,
      },
    }), next => { openJob(next); setPoll(value => value + 1); });
  }

  function submit(event) {
    event.preventDefault();
    if (idProof && idProof.size > 3 * 1024 * 1024) { setMessage("Choose a Masked Aadhaar image up to 3 MB."); return; }
    const dateOfBirth = String(new FormData(event.currentTarget).get("dateOfBirth") ?? "");
    void run(async () => request("/jobs/" + job.id + "/submit", json({
      profile: { ...profile, dateOfBirth }, index, fields: result, aadhaarConsent: idConsent,
      ...(hosted ? { publicConsent: profile.consent } : {}),
      ...(idProof?.size ? { aadhaarImage: await fileData(idProof) } : {}),
    })), next => {
      openJob(next);
      setIdProof(null);
      setProfile(emptyProfile);
      setIdConsent(false);
      onPublished();
    });
  }

  function bind(key) {
    return { name: key, value: profile[key], onChange: event => setProfile(previous => ({ ...previous, [key]: event.target.value })) };
  }

  return <>
    <section className="hero athlete-hero" aria-labelledby="athlete-title">
      <img src="./images/track-sprint.webp" width="1350" height="900" alt="" fetchPriority="high" />
      <div className="hero-content"><p className="hero-kicker"><span aria-hidden="true" />Athlete workspace</p>
        <h1 id="athlete-title">Build your<br />record.</h1>
        <p>Share a performance with scouts. Upload your proof, check the details, and see your verification status.</p>
      </div>
    </section>
    {(!job || job.status !== "published") && <section className="panel intake-start athlete-step" aria-labelledby="athlete-proof-title">
      <h2 id="athlete-proof-title">Performance proof</h2>
      <form onSubmit={upload} className="intake-upload">
        <Field label="Competition result file">
          <input type="file" name="proof" accept=".pdf,.png,.jpg,.jpeg,.tif,.tiff,.xlsx,.csv" required aria-describedby="athlete-file-note" />
        </Field>
        <Field label="Document language">
          <select value={language} onChange={event => setLanguage(event.target.value)}>
            <option value="en-IN">English</option><option value="hi-IN">Hindi</option><option value="mr-IN">Marathi</option>
            <option value="kn-IN">Kannada</option><option value="ta-IN">Tamil</option><option value="te-IN">Telugu</option>
            <option value="bn-IN">Bengali</option><option value="pa-IN">Punjabi</option>
          </select>
        </Field>
        <p id="athlete-file-note">Certificate, report, or results sheet up to {uploadLimit} MB. {hosted
          ? "This pilot is for adults. Transcribe PDF and image results by hand. Keep government ID out of your proof."
          : "Sarvam processes PDFs and images of performance proof. Use the separate Masked Aadhaar field for ID."}</p>
        <Button type="submit" disabled={busy}><FileUp size={16} aria-hidden="true" />Upload result proof</Button>
      </form>
      <Button variant="outline" disabled={busy} onClick={() => void run(() => request("/manual", { method: "POST" }))}>Enter a mark without a file</Button>
      {job?.status === "extracting" && <div className="intake-status"><p role="status">{job.warning || "Reading your performance proof…"}</p>
        {message && <Button variant="outline" onClick={() => { setMessage(""); setPoll(value => value + 1); }}>Resume processing</Button>}</div>}
    </section>}

    {message && <p className="intake-error" role="alert">{message}</p>}
    {job?.status === "review" && result && <form onSubmit={submit} className="athlete-form">
      <section className="panel intake-review" aria-labelledby="athlete-profile-title">
        <h2 id="athlete-profile-title">Your profile</h2>
        <p className="intake-muted">{hosted ? "Anyone on Discover" : "Scouts"} can see your name, district, state, competition category, age group, and result. Your proof file, contact number, date of birth, and profile gender stay private.</p>
        <div className="intake-fields">
          <Field label="Full name on your ID"><input required maxLength={150} autoComplete="name" {...bind("fullName")} /></Field>
          <Field label="Date of birth"><input required type="date" name="dateOfBirth" autoComplete="bday" /></Field>
          <Field label="Gender">
            <select required {...bind("gender")}><option value="">Choose a response</option><option value="woman">Woman</option><option value="man">Man</option>
              <option value="non_binary">Non-binary</option><option value="self_described">Another gender</option><option value="prefer_not_to_say">Prefer not to say</option></select>
          </Field>
          <Field label="Home or represented district"><input required maxLength={120} {...bind("district")} /></Field>
          <Field label="Home or represented state"><input required maxLength={120} {...bind("state")} /></Field>
          <Field label="Athlete or guardian mobile number"><input required type="tel" autoComplete="tel" maxLength={22} placeholder="+91 98765 43210" {...bind("contact")} /></Field>
        </div>
      </section>
      <section className="panel intake-review" aria-labelledby="athlete-result-title">
        <h2 id="athlete-result-title">Review your result</h2>
        <p className="intake-muted">{job.filename} · {job.drafts[index].location}</p>
        {job.warning && <p className="intake-notice" role="status">{job.warning}</p>}
        {job.drafts.length > 1 && <Field label="Which result is yours?">
          <select value={index} onChange={event => {
            const selected = Number(event.target.value);
            setIndex(selected); setResult(job.drafts[selected].fields);
          }}>{job.drafts.map((draft, i) => <option key={i} value={i}>{draft.fields.athleteName || "Result " + (i + 1)} · {draft.fields.event || draft.location}</option>)}</select>
        </Field>}
        {job.drafts[index].fields.athleteName && <p className="intake-muted">Name read from proof: {job.drafts[index].fields.athleteName}</p>}
        <div className="intake-fields">
          {Object.entries(fields).map(([key, label]) => <Field key={key} label={label} issue={errors[key]}>
            <input name={key} value={result[key]} maxLength={180} aria-invalid={Boolean(errors[key])}
              onChange={event => setResult(previous => ({ ...previous, [key]: event.target.value }))} />
          </Field>)}
        </div>
      </section>
      <section className="panel intake-review" aria-labelledby="athlete-id-title">
        {hosted ? <h2 id="athlete-id-title">Consent to share your result</h2> : <>
        <h2 id="athlete-id-title"><Fingerprint size={18} aria-hidden="true" /> Masked Aadhaar</h2>
        <p className="intake-muted">Optional. Upload a PNG or JPEG up to 3 MB that shows your name and only the last four digits. The image is read locally for the name check and discarded. Scouts see the outcome and reason.</p>
        <Field label="Masked Aadhaar image"><input type="file" accept=".png,.jpg,.jpeg" onChange={event => setIdProof(event.target.files[0] ?? null)} /></Field>
        {idProof && <label className="intake-include"><input type="checkbox" required checked={idConsent} onChange={event => setIdConsent(event.target.checked)} />I consent to using the image for a local name comparison.</label>}
        <label className="intake-include"><input type="checkbox" checked={profile.guardianConsent}
          onChange={event => setProfile(previous => ({ ...previous, guardianConsent: event.target.checked }))} />For an athlete under 18, I am their parent or guardian and consent to this submission.</label>
        </>}
        <label className="intake-include"><input type="checkbox" required checked={profile.consent}
          onChange={event => setProfile(previous => ({ ...previous, consent: event.target.checked }))} />{hosted
          ? "I agree to save my profile and make my name, location, result and verification status searchable by anyone."
          : "I consent to saving my profile and sharing this result and its verification outcome with scouts."}</label>
        <Button type="submit" disabled={busy}><ShieldCheck size={17} aria-hidden="true" />{busy ? "Checking and submitting…" : hosted ? "Submit for scout review" : "Submit result for verification"}</Button>
      </section>
    </form>}
    {job?.status === "published" && <section className="panel intake-review athlete-step" aria-labelledby="athlete-outcome-title">
      <h2 id="athlete-outcome-title">Result added to Discover</h2>
      <p><Status verified={false} nameCheck={job.nameCheck} /></p>
      <p>{job.nameCheck?.reason}</p>
      <p className="intake-muted">The scout can review your performance evidence and decide how to follow up.</p>
      <div className="athlete-actions"><Button onClick={onDiscover}>Open Discover <ArrowRight size={16} aria-hidden="true" /></Button>
        <Button variant="outline" onClick={() => {
          setJob(null); setResult(null);
          try { sessionStorage.removeItem("athletiq-athlete-job"); } catch { /* Optional recovery. */ }
        }}>Submit another result</Button></div>
    </section>}
  </>;
}
