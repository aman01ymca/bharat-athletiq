import express from "express";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";

const cookieName = "__Host-athletiq";
const roles = new Set(["athlete", "organizer", "scout", "admin"]);
const credentials = z.strictObject({
  email: z.string().trim().pipe(z.email().max(254)).transform(value => value.toLowerCase()),
  password: z.string().min(1).max(256),
});
const registration = credentials.extend({
  password: z.string().min(8).refine(value => Buffer.byteLength(value, "utf8") <= 72),
  role: z.enum(["athlete", "organizer"]).default("athlete"),
});
const cookieOptions = { httpOnly: true, secure: true, sameSite: "strict", path: "/" };
const otpAddress = {
  channel: z.enum(["email", "phone"]),
  address: z.string().trim().min(1).max(254),
};
const otpRequest = z.strictObject(otpAddress);
const otpVerification = z.strictObject({ ...otpAddress, token: z.string().regex(/^\d{6}$/) });

function allowedRole(user) {
  const metadata = user?.app_metadata;
  if (Object.hasOwn(metadata ?? {}, "athletiq_role")) return roles.has(metadata.athletiq_role) ? metadata.athletiq_role : null;
  return metadata?.athletiq_otp_enrolled === true && (user.email_confirmed_at || user.phone_confirmed_at) ? "athlete" : null;
}

function recipient(channel, address) {
  if (channel === "email") return z.email().safeParse(address).success ? { email: address.toLowerCase() } : null;
  const digits = address.replace(/[()\s-]/g, "");
  const phone = /^[6-9]\d{9}$/.test(digits) ? "+91" + digits : digits;
  return /^\+91[6-9]\d{9}$/.test(phone) ? { phone } : null;
}

export function createHostedAccess(env, clientFactory = createClient, { registrationEndpoint = true } = {}) {
  const makeClient = (key = env.SUPABASE_PUBLISHABLE_KEY) => clientFactory(env.SUPABASE_URL, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const configured = env.BHARAT_PILOT_ENABLED === "true" &&
    Boolean(env.SUPABASE_URL && env.SUPABASE_PUBLISHABLE_KEY && env.SUPABASE_SECRET_KEY && (env.BHARAT_DATABASE_URL || env.POSTGRES_URL));
  const otpChannels = ["email", "phone"].filter(channel => configured && env["BHARAT_OTP_" + channel.toUpperCase() + "_ENABLED"] === "true");
  const athleteSignup = configured && env.BHARAT_ATHLETE_SIGNUP_ENABLED === "true";
  const organizerSignup = configured && env.BHARAT_ORGANIZER_SIGNUP_ENABLED === "true";
  const status = role => ({ mode: configured ? "pilot" : "demo", role,
    ...(athleteSignup ? { athleteSignup: true } : {}), ...(organizerSignup ? { organizerSignup: true } : {}),
    ...(otpChannels.length ? { otpChannels } : {}) });

  function startSession(response, token, role) {
    response.cookie(cookieName, token.access_token, { ...cookieOptions, maxAge: 1000 * Math.min(token.expires_in, 3600) });
    return response.json(status(role));
  }

  function sameOrigin(request, response, next) {
    const site = request.get("Origin");
    const host = request.get("Host");
    if (!site || !host || !["https://" + host, "http://" + host].includes(site)) {
      return response.status(403).json({ error: "Open Bharat AthletiQ directly to submit." });
    }
    next();
  }

  async function identify(request, response, next) {
    response.set("Cache-Control", "no-store");
    const token = request.headers.cookie?.split(/;\s*/).find(pair => pair.startsWith(cookieName + "="))?.slice(cookieName.length + 1);
    if (!configured || !token) return next();
    const { data, error } = await makeClient().auth.getUser(token);
    if (error && (error.status === undefined || error.status >= 500)) {
      return response.status(503).json({ error: "Sign-in is temporarily unavailable." });
    }
    const role = allowedRole(data?.user);
    if (role) request.member = { id: data.user.id, role };
    next();
  }

  const session = express.Router();
  session.use(identify);
  session.get("/", (request, response) => response.json(status(request.member?.role ?? null)));
  function otpInput(schema) {
    return (request, response, next) => {
      const parsed = schema.safeParse(request.body);
      if (!parsed.success) return response.status(400).json({ error: "Check the email or mobile number and any six-digit code." });
      const { channel, address, token } = parsed.data;
      if (!otpChannels.includes(channel)) return response.status(403).json({ error: "This sign-in method is unavailable." });
      const destination = recipient(channel, address);
      if (!destination) return response.status(400).json({ error: channel === "email" ? "Enter a valid email address." : "Enter a valid Indian mobile number." });
      request.otp = { channel, destination, token };
      next();
    };
  }
  const otpBody = express.json({ limit: "2kb" });
  session.post("/otp/request", sameOrigin, otpBody, otpInput(otpRequest), async (request, response) => {
    const { destination } = request.otp;
    const { error } = await makeClient().auth.signInWithOtp({ ...destination, options: { shouldCreateUser: true } });
    if (error?.status === 429) return response.status(429).json({ error: "Wait a minute before requesting another code." });
    if (error) return response.status(503).json({ error: "A code could not be sent. Try again later." });
    return response.json({ sent: true });
  });
  session.post("/otp/verify", sameOrigin, otpBody, otpInput(otpVerification), async (request, response) => {
    const { channel, destination, token } = request.otp;
    const { data, error } = await makeClient().auth.verifyOtp({ ...destination, token, type: channel === "email" ? "email" : "sms" });
    if (error || !data?.session || !data?.user) return response.status(401).json({ error: "This code is invalid or expired. Try again or request a new one." });
    const { user } = data;
    const confirmed = channel === "email" ? user.email_confirmed_at : user.phone_confirmed_at;
    if (!confirmed) return response.status(401).json({ error: "The address could not be verified." });
    if (Object.hasOwn(user.app_metadata ?? {}, "athletiq_role") && allowedRole(user) !== "athlete") {
      return response.status(403).json({ error: "Use the staff sign-in for this account." });
    }
    if (!allowedRole(user)) {
      const enrollment = await makeClient(env.SUPABASE_SECRET_KEY).auth.admin.updateUserById(user.id, {
        app_metadata: { athletiq_otp_enrolled: true },
      });
      if (enrollment.error || allowedRole(enrollment.data?.user) !== "athlete") {
        return response.status(503).json({ error: "The athlete account could not be activated. Try signing in again." });
      }
    }
    return startSession(response, data.session, "athlete");
  });
  session.post("/login", sameOrigin, express.json({ limit: "2kb" }), async (request, response) => {
    if (!configured) return response.status(403).json({ error: "This preview uses fictional records." });
    const parsed = credentials.safeParse(request.body);
    if (!parsed.success) return response.status(400).json({ error: "Enter your email and password." });
    const { data, error } = await makeClient().auth.signInWithPassword(parsed.data);
    const role = allowedRole(data?.user);
    if (error || !data?.session || !role) return response.status(401).json({ error: "Sign-in failed. Check your email and password." });
    return startSession(response, data.session, role);
  });
  session.post("/signup", sameOrigin, express.json({ limit: "2kb" }), async (request, response) => {
    if (!registrationEndpoint) return response.status(404).json({ error: "Route not found." });
    if (!athleteSignup && !organizerSignup) return response.status(403).json({ error: "Registration is currently closed." });
    const parsed = registration.safeParse(request.body);
    if (!parsed.success) return response.status(400).json({ error: "Enter a valid email and a password of at least 8 characters and at most 72 bytes." });
    const { role, email, password } = parsed.data;
    if (role === "athlete" ? !athleteSignup : !organizerSignup) {
      return response.status(403).json({ error: "Registration for this role is currently closed." });
    }
    const created = await makeClient(env.SUPABASE_SECRET_KEY).auth.admin.createUser({
      email, password, email_confirm: true, app_metadata: { athletiq_role: role },
    });
    if (["email_exists", "user_already_exists"].includes(created.error?.code)) {
      return response.status(409).json({ error: "An account already uses this email. Sign in instead." });
    }
    if (created.error?.status === 429) return response.status(429).json({ error: "Too many attempts. Try again in a moment." });
    if (created.error?.code === "weak_password") return response.status(400).json({ error: "Choose a stronger password." });
    if (created.error || !created.data?.user) return response.status(503).json({ error: "Account creation is temporarily unavailable." });
    const { data, error } = await makeClient().auth.signInWithPassword({ email, password });
    if (error || !data?.session || data.user?.id !== created.data.user.id || allowedRole(data.user) !== role) {
      return response.status(503).json({ error: "Your account was created. Sign in with your email and password to continue." });
    }
    return startSession(response, data.session, role);
  });
  session.post("/logout", sameOrigin, (_request, response) => {
    response.clearCookie(cookieName, cookieOptions).json(status(null));
  });
  session.use((error, _request, response, _next) =>
    response.status(error.status === 413 ? 413 : error.status === 400 ? 400 : 503).json({ error: "Sign-in is temporarily unavailable." }));

  function intake(request, response, next) {
    if (!configured) return response.status(403).json({ error: "Submissions are unavailable in the fictional demo." });
    return identify(request, response, () => {
      const needed = /^\/athlete(?:\/|$)/i.test(request.path) ? "athlete" : "organizer";
      if (!request.member || ![needed, "admin"].includes(request.member.role)) {
        return response.status(403).json({ error: needed === "athlete"
          ? "Sign in with an athlete account." : "Sign in with an organizer account." });
      }
      return request.method === "GET" || request.method === "HEAD" ? next() : sameOrigin(request, response, next);
    });
  }

  return { configured, identify, intake, session };
}
