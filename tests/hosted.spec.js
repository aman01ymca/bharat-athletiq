import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { PGlite } from "@electric-sql/pglite";
import express from "express";
import { createScoutApi } from "../server/api.js";
import { createHostedAccess } from "../server/hosted-access.js";
import { openHostedStore } from "../server/hosted-store.js";

const mockEnv = {
  BHARAT_PILOT_ENABLED: "true",
  SUPABASE_URL: "https://unused.invalid", SUPABASE_PUBLISHABLE_KEY: "test",
  SUPABASE_SECRET_KEY: "test", BHARAT_DATABASE_URL: "test",
};
const fixtureName = "Synthetic Cloud Runner";
const athleteName = "Synthetic Adult Athlete";
const contact = "+919000000000";
const users = Object.fromEntries(Object.entries({
  organizer: "10000000-0000-4000-a000-000000000001",
  otherOrganizer: "10000000-0000-4000-a000-000000000002",
  scout: "10000000-0000-4000-a000-000000000003",
  athlete: "10000000-0000-4000-a000-000000000004",
}).map(([name, id]) => [name, { id, app_metadata: { athletiq_role: name === "otherOrganizer" ? "organizer" : name } }]));
const opts = { filters: { event: "", age: "", category: "", district: "", status: "" } };

let server;
let activeApp;

test.afterEach(async () => {
  if (server?.listening) await new Promise(resolve => server.close(resolve));
  await activeApp?.locals.closeIntakeStore();
  server = null;
  activeApp = null;
});

async function serve(app) {
  activeApp = app;
  app.use(express.static(fileURLToPath(new URL("../dist/", import.meta.url))));
  app.get(["/athlete", "/scout"], (_req, res) => res.sendFile(fileURLToPath(new URL("../dist/index.html", import.meta.url))));
  server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  return "http://127.0.0.1:" + server.address().port;
}

test("public demo exposes sample catalog and rejects submissions without connecting providers", async ({ page, request }) => {
  const origin = await serve(createScoutApi({ ...mockEnv, BHARAT_PILOT_ENABLED: "false" }, { hosted: true }));
  await page.goto(origin + "/?view=athlete");
  await expect(page.getByRole("heading", { name: "Explore the sample workspace" })).toBeVisible();
  expect((await request.post(origin + "/api/intake/athlete/manual")).status()).toBe(403);
  const { athletes } = await (await request.get(origin + "/api/catalog")).json();
  expect(athletes.some(athlete => athlete.id === "aanya-raut")).toBeTruthy();
});

test("email OTP enrolls an athlete, SMS uses a normalized number, and staff roles cannot be claimed", async ({ page, request }) => {
  const env = { ...mockEnv, BHARAT_OTP_EMAIL_ENABLED: "true", BHARAT_OTP_PHONE_ENABLED: "true" };
  const athlete = { id: users.athlete.id, email_confirmed_at: "2026-12-04", app_metadata: {} };
  const phoneAthlete = { id: "10000000-0000-4000-a000-000000000005", phone_confirmed_at: "2026-12-04", app_metadata: {} };
  const scout = { ...users.scout, email_confirmed_at: "2026-12-04" };
  const dispatched = [];
  const access = createHostedAccess(env, (_url, key) => ({ auth: {
    async getUser() { return { data: { user: athlete } }; },
    async signInWithOtp(input) { dispatched.push(input); return { error: null }; },
    async verifyOtp({ email, phone, token, type }) {
      if (token !== "123456") return { error: { status: 403 } };
      if (phone) expect(type).toBe("sms");
      else expect(type).toBe("email");
      return { data: { user: phone ? phoneAthlete : email === "staff@example.com" ? scout : athlete,
        session: { access_token: "synthetic-token", expires_in: 3600 } } };
    },
    admin: { async updateUserById(id, update) {
      expect(key).toBe(env.SUPABASE_SECRET_KEY);
      const account = [athlete, phoneAthlete].find(user => user.id === id);
      Object.assign(account.app_metadata, update.app_metadata);
      return { data: { user: account } };
    } },
  } }));
  const store = { list: () => [], close() {} };
  const origin = await serve(createScoutApi(env, { hosted: true, store, access }));
  await page.goto(origin + "/?view=athlete");
  await page.getByRole("button", { name: "Mobile" }).click();
  await page.getByLabel("Indian mobile number").fill("9000000000");
  await page.getByRole("button", { name: "Send code" }).click();
  await expect(page.getByLabel("One-time code")).toBeVisible();
  expect(dispatched[0]).toEqual({ phone: "+919000000000", options: { shouldCreateUser: true } });
  await page.getByRole("button", { name: "Change number" }).click();
  await page.getByRole("button", { name: "Email", exact: true }).click();
  await page.getByLabel("Email address").fill("runner@example.com");
  await page.getByRole("button", { name: "Send code" }).click();
  await page.getByLabel("One-time code").fill("000000");
  await page.getByRole("button", { name: "Verify and continue" }).click();
  await expect(page.getByRole("alert")).toContainText("invalid or expired");
  await page.getByLabel("One-time code").fill("123456");
  await page.getByRole("button", { name: "Verify and continue" }).click();
  await expect(page.getByRole("heading", { name: "Performance proof" })).toBeVisible();
  expect(athlete.app_metadata).toEqual({ athletiq_otp_enrolled: true });
  const staff = await request.post(origin + "/api/access/otp/verify", {
    headers: { Origin: origin }, data: { channel: "email", address: "staff@example.com", token: "123456" },
  });
  expect(staff.status()).toBe(403);
  expect(staff.headers()["set-cookie"]).toBeUndefined();
  const phone = await request.post(origin + "/api/access/otp/verify", {
    headers: { Origin: origin }, data: { channel: "phone", address: "9000000000", token: "123456" },
  });
  expect(phone.status()).toBe(200);
  expect(phoneAthlete.app_metadata).toEqual({ athletiq_otp_enrolled: true });
});

test("organizers register and isolate their intake while consented results are searchable without sign-in", async ({ page, request }) => {
  const db = new PGlite();
  await db.exec(
    "CREATE ROLE anon; CREATE ROLE authenticated; CREATE SCHEMA auth; CREATE TABLE auth.users (id uuid primary key);" +
    "CREATE SCHEMA storage; CREATE TABLE storage.buckets (id text, name text, public bool, file_size_limit int, allowed_mime_types text[]);",
  );
  await db.exec(await readFile(new URL("../supabase/migrations/202612030001_hosted_intake.sql", import.meta.url), "utf8"));
  for (const user of Object.values(users)) await db.query("INSERT INTO auth.users (id) VALUES ($1)", [user.id]);
  const { rows: grants } = await db.query("SELECT has_schema_privilege('anon', 'athletiq', 'USAGE') AS allowed");
  expect(grants[0].allowed).toBe(false);
  const { rows: buckets } = await db.query("SELECT public FROM storage.buckets WHERE id = 'performance-proof'");
  expect(buckets[0].public).toBe(false);
  const files = new Map();
  const query = async (...input) => {
    const result = await db.query(...input);
    return { ...result, rowCount: result.affectedRows };
  };
  const pool = { query, connect: async () => ({ query, release() {} }), end: () => db.close() };
  const bucket = {
    async upload(id, bytes) { files.set(id, Buffer.from(bytes)); return { error: null }; },
    async download(id) { return { data: new Blob([files.get(id)]) }; },
    async remove(ids) { for (const id of ids) files.delete(id); },
  };
  const env = { ...mockEnv, BHARAT_ATHLETE_SIGNUP_ENABLED: "true", BHARAT_ORGANIZER_SIGNUP_ENABLED: "true" };
  const roster = { otherOrganizer: users.otherOrganizer, scout: users.scout };
  const store = openHostedStore(env, { pool, bucket });
  const access = createHostedAccess(env, (_url, key) => ({ auth: {
    async getUser(token) { return { data: { user: roster[token] } }; },
    async signInWithPassword({ email }) {
      const key = email.split("@")[0];
      return { data: { user: roster[key], session: { access_token: key, expires_in: 3600 } } };
    },
    admin: { async createUser({ email, app_metadata, email_confirm }) {
      expect(key).toBe(env.SUPABASE_SECRET_KEY);
      expect(email_confirm).toBe(true);
      const name = email.split("@")[0];
      expect(app_metadata).toEqual({ athletiq_role: name === "organizer" ? "organizer" : "athlete" });
      if (roster[name]) return { error: { code: "email_exists" } };
      roster[name] = { id: users[name].id, app_metadata };
      return { data: { user: roster[name] } };
    } },
  } }));
  const origin = await serve(createScoutApi(env, { hosted: true, store, access }));
  const at = path => origin + "/api/" + path;
  const signedHeaders = name => ({ Origin: origin, Cookie: "__Host-athletiq=" + name });
  await page.goto(origin + "/?view=intake");
  await page.getByLabel("Email", { exact: true }).fill("organizer@example.test");
  await page.getByLabel("Password", { exact: true }).fill("test-password");
  await page.getByRole("button", { name: "Create organizer account" }).click();
  await expect(page.getByRole("heading", { name: "Meet organizer intake" })).toBeVisible();
  const upload = Buffer.from("Participant,Event,Gender,Age group,Home district,State,Competition,Date,Time\n" +
    fixtureName + ",800m,Women,U20,Coimbatore,Tamil Nadu,Fictional Cloud Finals,07/09/2026,2:21.56\n");
  await page.getByLabel("Result file").setInputFiles({ name: "private-cloud-filename.csv", mimeType: "text/csv", buffer: upload });
  await page.getByLabel(/All people in this file/).check();
  const created = page.waitForResponse(response => response.url().endsWith("/uploads") && response.ok());
  await page.getByRole("button", { name: "Upload for review" }).click();
  const job = await (await created).json();
  await expect(page.getByLabel("Athlete name")).toHaveValue(fixtureName);
  expect(files.get(job.id)).toEqual(upload);
  expect((await (await request.get(at("intake/jobs"), { headers: signedHeaders("otherOrganizer") })).json())).toEqual([]);
  expect((await request.get(at("intake/jobs/" + job.id), { headers: signedHeaders("otherOrganizer") })).status()).toBe(404);
  expect((await request.get(at("intake/jobs/" + job.id + "/original"), { headers: signedHeaders("otherOrganizer") })).status()).toBe(404);
  expect((await request.post(at("intake/jobs/" + job.id + "/publish"), { headers: signedHeaders("otherOrganizer"), data: {} })).status()).toBe(404);
  expect((await (await request.get(at("intake/jobs/" + job.id + "/original"), { headers: signedHeaders("organizer") })).body())).toEqual(upload);
  expect((await request.post(at("intake/ATHLETE/manual"), { headers: signedHeaders("organizer") })).status()).toBe(403);
  const search = (name, headers) => request.post(at("scout/search"), { headers, data: { ...opts, query: name } });
  expect((await (await search(fixtureName, signedHeaders("scout"))).json()).matches).toEqual([]);
  expect((await (await search(fixtureName)).json()).matches).toEqual([]);
  await page.getByLabel(/These adult athletes consented/).check();
  await page.getByRole("button", { name: "Confirm and publish results" }).click();
  await expect(page.getByRole("heading", { name: "Results published" })).toBeVisible();
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("heading", { name: "Create an organizer account" })).toBeVisible();
  await page.goto(origin + "/?view=athlete");
  const signup = data => request.post(at("access/signup"), { headers: { Origin: origin }, data });
  expect((await signup({ email: "scout@example.test", password: "test-password", role: "scout" })).status()).toBe(400);
  expect((await signup({ email: "scout@example.test", password: "test-password" })).status()).toBe(409);
  await page.getByLabel("Email", { exact: true }).fill("Athlete@example.test");
  await page.getByLabel("Password", { exact: true }).fill("test-password");
  await page.getByRole("button", { name: "Create athlete account" }).click();
  await expect(page.getByRole("heading", { name: "Performance proof" })).toBeVisible();
  const athleteProof = Buffer.from(upload.toString().replace(fixtureName, athleteName));
  await page.getByLabel("Competition result file").setInputFiles({ name: "private-athlete-proof.csv", mimeType: "text/csv", buffer: athleteProof });
  const athleteUpload = page.waitForResponse(response => response.url().endsWith("/athlete/uploads") && response.ok());
  await page.getByRole("button", { name: "Upload result proof" }).click();
  const { id: athleteJob } = await (await athleteUpload).json();
  await expect(page.getByText("Name read from proof: " + athleteName)).toBeVisible();
  const draft = await request.get(at("intake/athlete/jobs/" + athleteJob), { headers: signedHeaders("athlete") });
  expect(draft.status()).toBe(200);
  expect(files.get(athleteJob)).toEqual(athleteProof);
  const athleteDraft = await draft.json();
  const submitPath = at("intake/athlete/jobs/" + athleteDraft.id + "/submit");
  const profile = { fullName: athleteName, dateOfBirth: "2007-01-01", gender: "woman", district: "Coimbatore",
    state: "Tamil Nadu", contact, guardianConsent: false, consent: true };
  const fields = { ...athleteDraft.drafts[0].fields, event: "800 m", category: "Women", ageGroup: "U20",
    meetName: "Synthetic Athlete Finals", date: "2026-09-07", markRaw: "2:21.56" };
  const data = { index: 0, fields, profile, aadhaarConsent: false, publicConsent: true };
  const submit = payload => request.post(submitPath, { headers: signedHeaders("athlete"), data: payload });
  expect((await submit({ ...data, profile: { ...profile, dateOfBirth: "2020-01-01", guardianConsent: true } })).status()).toBe(422);
  expect((await submit({ ...data, aadhaarImage: "SYNTHETIC", aadhaarConsent: true })).status()).toBe(422);
  const submitted = await submit(data);
  expect(submitted.ok()).toBeTruthy();
  expect((await submitted.json()).nameCheck.status).toBe("not_verified");

  for (const name of [fixtureName, athleteName]) {
    for (const headers of [undefined, signedHeaders("organizer"), signedHeaders("scout")]) {
      const result = await (await search(name, headers)).json();
      expect(result.matches).toHaveLength(1);
      expect(result.matches[0].evidence).toMatchObject({ mark: "141.56 s", verified: false });
    }
  }
  const legacyName = "Synthetic Private Result";
  const legacy = await request.post(at("intake/manual"), { headers: signedHeaders("otherOrganizer"), data: { role: "organizer" } });
  expect(legacy.status()).toBe(201);
  const { id: legacyId } = await legacy.json();
  const privatePublish = await request.post(at("intake/jobs/" + legacyId + "/publish"), {
    headers: signedHeaders("otherOrganizer"), data: { adultConsent: true, rows: [{ index: 0, fields: { ...fields, athleteName: legacyName } }] },
  });
  expect(privatePublish.status()).toBe(200);
  expect((await (await search(legacyName)).json()).matches).toEqual([]);
  expect((await (await search(legacyName, signedHeaders("scout"))).json()).matches).toHaveLength(1);
  const publicCatalog = await request.get(at("catalog"));
  expect(publicCatalog.headers()["cache-control"]).toBe("no-store");
  const catalog = await publicCatalog.text();
  for (const value of [contact, profile.dateOfBirth, "private-cloud-filename.csv", "private-athlete-proof.csv", legacyName, "aadhaarImage"]) expect(catalog).not.toContain(value);
  expect((await request.get(at("intake/jobs/" + job.id + "/original"))).status()).toBe(403);
  expect((await request.get(at("intake/jobs/" + job.id + "/original"), { headers: signedHeaders("scout") })).status()).toBe(403);
  expect((await request.get(at("intake/jobs/" + athleteJob + "/original"), { headers: signedHeaders("organizer") })).status()).toBe(404);
  expect((await request.post(at("intake/athlete/manual"), { headers: { ...signedHeaders("athlete"), Origin: "https://unrelated.invalid" } })).status()).toBe(403);
});
