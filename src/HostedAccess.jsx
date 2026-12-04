import React, { useEffect, useState } from "react";
import { ArrowLeft, Mail, Smartphone } from "lucide-react";
import { Button } from "./ui.jsx";

export async function changeHostedSession(action, data) {
  const response = await fetch("/api/access/" + action, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data ?? {}),
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) throw new Error(result?.error || "The request could not be completed. Try again shortly.");
  return result;
}

export function HostedSignIn({ onSession, signupRole, allowSignup = false }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [creating, setCreating] = useState(allowSignup);
  const action = creating ? "Create " + signupRole + " account" : "Sign in";
  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const values = Object.fromEntries(new FormData(event.currentTarget));
      onSession(await changeHostedSession(creating ? "signup" : "login", creating ? { ...values, role: signupRole } : values));
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }
  return <section className="panel intake-start" aria-labelledby="pilot-sign-in">
    <h2 id="pilot-sign-in">{creating ? "Create an " + signupRole + " account" : signupRole ? "Sign in to upload results" : "Sign in to the pilot"}</h2>
    <p className="intake-muted">{creating
      ? (signupRole === "organizer" ? "Upload meet results and manage your own submissions." : "Upload your competition results.")
      : "Use the email and password for your account."}</p>
    <form onSubmit={submit} className="intake-upload">
      <label className="intake-field">Email<input name="email" type="email" autoComplete="username" required /></label>
      <div className="intake-field"><label htmlFor="account-password">Password</label>
        <input key={creating ? "new" : "current"} id="account-password" name="password" type="password"
        autoComplete={creating ? "new-password" : "current-password"} minLength={creating ? 8 : undefined}
        maxLength={creating ? 72 : 256} aria-describedby={creating ? "athlete-password-help" : undefined} required />
        {creating && <small id="athlete-password-help">Use at least 8 characters.</small>}
      </div>
      <Button type="submit" disabled={busy}>{busy ? "Please wait…" : action}</Button>
    </form>
    {error && <p role="alert" className="intake-error">{error}</p>}
    {allowSignup && <Button variant="ghost" disabled={busy} onClick={() => { setCreating(!creating); setError(""); }}>
      {creating ? "Already have an account? Sign in" : "Create a new account"}
    </Button>}
  </section>;
}

export function AthleteOtpSignIn({ channels, onSession }) {
  const [channel, setChannel] = useState(channels[0]);
  const [address, setAddress] = useState("");
  const [token, setToken] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [resendAt, setResendAt] = useState(0);
  const [remaining, setRemaining] = useState(0);
  const email = channel === "email";

  useEffect(() => {
    if (!resendAt) return;
    const tick = () => {
      const seconds = Math.max(0, Math.ceil((resendAt - Date.now()) / 1000));
      setRemaining(seconds);
      if (!seconds) setResendAt(0);
    };
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [resendAt]);

  async function run(action) {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  function send() {
    return run(async () => {
      await changeHostedSession("otp/request", { channel, address: address.trim() });
      setSent(true);
      setNotice("Code sent.");
      setRemaining(60);
      setResendAt(Date.now() + 60_000);
    });
  }

  function submit(event) {
    event.preventDefault();
    if (!sent) return void send();
    void run(async () => onSession(await changeHostedSession("otp/verify", { channel, address: address.trim(), token })));
  }

  return <section className="panel intake-start otp-panel" aria-labelledby="athlete-sign-in">
    <h2 id="athlete-sign-in">{sent ? "Enter your code" : "Sign in to upload your records"}</h2>
    <p className="intake-muted">{sent
      ? "Enter the six-digit code sent to " + address + "."
      : "Use " + (channels.length > 1 ? "your email or mobile number" : email ? "your email" : "your mobile number") +
        " to create an athlete account or sign back in."}</p>
    {!sent && channels.length > 1 && <div className="otp-methods" role="group" aria-label="Sign-in method">
      {channels.map(method => {
        const Icon = method === "email" ? Mail : Smartphone;
        return <Button variant={method === channel ? "primary" : "outline"} key={method} aria-pressed={method === channel}
          disabled={busy} onClick={() => { setChannel(method); setAddress(""); setError(""); }}>
          <Icon size={16} aria-hidden="true" />{method === "email" ? "Email" : "Mobile"}
        </Button>;
      })}
    </div>}
    <form onSubmit={submit} className="otp-form">
      {sent ? <label className="intake-field">One-time code
        <input key="otp" autoFocus type="text" inputMode="numeric" autoComplete="one-time-code" required
          value={token} maxLength={6} pattern="[0-9]{6}" onChange={event => setToken(event.target.value.replace(/\D/g, ""))} />
      </label> : <label className="intake-field">{email ? "Email address" : "Indian mobile number"}
        <input key={channel} name={channel} type={email ? "email" : "tel"} autoComplete={email ? "email" : "tel"}
          value={address} placeholder={email ? undefined : "+91"} required onChange={event => setAddress(event.target.value)} />
      </label>}
      <Button type="submit" disabled={busy}>{busy ? "Please wait…" : sent ? "Verify and continue" : "Send code"}</Button>
    </form>
    {error && <p role="alert" className="intake-error">{error}</p>}
    <span className="sr-only" role="status">{notice}</span>
    {sent && <div className="otp-methods">
      <Button variant="outline" disabled={busy} onClick={() => { setSent(false); setToken(""); setNotice(""); setError(""); }}>
        <ArrowLeft size={15} aria-hidden="true" />Change {email ? "email" : "number"}
      </Button>
      <Button variant="ghost" disabled={busy || remaining > 0} onClick={() => { setNotice(""); void send(); }}>
        {remaining > 0 ? "Resend in " + remaining + " s" : "Resend code"}
      </Button>
    </div>}
  </section>;
}
