import assert from "node:assert/strict";

const { ATHLETIQ_SMOKE_URL, ATHLETIQ_SMOKE_STORAGE_URL, ATHLETIQ_SMOKE_LABEL,
  ATHLETIQ_SMOKE_ATHLETE_EMAIL, ATHLETIQ_SMOKE_ATHLETE_PASSWORD,
  ATHLETIQ_SMOKE_SCOUT_EMAIL, ATHLETIQ_SMOKE_SCOUT_PASSWORD,
  ATHLETIQ_SMOKE_ORGANIZER_EMAIL, ATHLETIQ_SMOKE_ORGANIZER_PASSWORD } = process.env;
const base = new URL(ATHLETIQ_SMOKE_URL).origin;
const storage = new URL(ATHLETIQ_SMOKE_STORAGE_URL).origin;
assert.ok(base.startsWith("https://") && storage.startsWith("https://"));
assert.match(ATHLETIQ_SMOKE_LABEL, /^[a-z0-9-]+$/i);
const credentials = {
  athlete: [ATHLETIQ_SMOKE_ATHLETE_EMAIL, ATHLETIQ_SMOKE_ATHLETE_PASSWORD],
  scout: [ATHLETIQ_SMOKE_SCOUT_EMAIL, ATHLETIQ_SMOKE_SCOUT_PASSWORD],
  organizer: [ATHLETIQ_SMOKE_ORGANIZER_EMAIL, ATHLETIQ_SMOKE_ORGANIZER_PASSWORD],
};
assert.ok(Object.values(credentials).every(pair => pair.every(Boolean)), "Supply disposable credentials for all three roles");

const athleteName = "Synthetic Pilot Runner " + ATHLETIQ_SMOKE_LABEL;
const proofFilename = "synthetic-private-proof-" + ATHLETIQ_SMOKE_LABEL + ".csv";
const contact = "+919000000000";
const dateOfBirth = "2003-01-14";
const filters = { event: "", age: "", category: "", district: "", status: "" };

async function send(label, path, expected, { method = "GET", session, data, body, headers = {} } = {}) {
  const response = await fetch(base + "/api/" + path, {
    method, redirect: "manual", signal: AbortSignal.timeout(30_000),
    headers: { Origin: base, ...(session ? { Cookie: session } : {}),
      ...(data ? { "Content-Type": "application/json" } : {}), ...headers },
    body: data ? JSON.stringify(data) : body,
  });
  console.log(label + " — HTTP " + response.status);
  assert.equal(response.status, expected, label);
  const text = await response.text();
  const isJson = response.headers.get("content-type")?.includes("application/json");
  return { text, data: isJson ? JSON.parse(text) : null, headers: response.headers };
}

async function login(role) {
  const [email, password] = credentials[role];
  const signedIn = await send(role + " sign-in", "access/login", 200, { method: "POST", data: { email, password } });
  assert.equal(signedIn.data.role, role);
  const header = signedIn.headers.get("set-cookie");
  assert.match(header, /^__Host-athletiq=/);
  for (const attribute of ["HttpOnly", "Secure", "SameSite=Strict"]) assert.ok(header.includes(attribute));
  return header.split(";")[0];
}

async function search(label, session, query = athleteName, status = "") {
  const result = await send(label, "scout/search", 200, { method: "POST", session, data: { query, filters: { ...filters, status } } });
  assert.equal(result.headers.get("cache-control"), "no-store");
  return result;
}

const access = await send("Anonymous pilot status", "access", 200);
assert.deepEqual(access.data, { mode: "pilot", role: null });
const sample = await search("Anonymous sample search", undefined, "Women’s 100 m in Maharashtra");
assert.deepEqual(sample.data.matches.map(match => match.athleteId), ["aanya-raut", "ishita-kale", "tanvi-patil"]);
await send("Anonymous athlete intake denied", "intake/athlete/manual", 403, { method: "POST" });

const athlete = await login("athlete");
const scout = await login("scout");
const organizer = await login("organizer");
await send("Organizer cannot use athlete intake", "intake/athlete/manual", 403, { method: "POST", session: organizer });

const csv = "Participant,Event,Gender,Age group,Home district,State,Competition,Date,Time\n" +
  athleteName + ",800m,Women,U20,Coimbatore,Tamil Nadu,Synthetic Pilot Finals,07/09/2026,2:21.56\n";
const upload = await send("Athlete uploaded CSV proof", "intake/athlete/uploads", 201, {
  method: "POST", session: athlete, body: csv,
  headers: { "Content-Type": "application/octet-stream", "X-Upload-Name": proofFilename, "X-Upload-Language": "en-IN" },
});
const job = upload.data.id;
const athletePath = "intake/athlete/jobs/" + job;
const draft = await send("Athlete reviewed extracted draft", athletePath, 200, { session: athlete });
assert.equal(draft.data.status, "review");
assert.equal(draft.data.drafts[0].fields.athleteName, athleteName);
assert.deepEqual((await search("Scout search before publication", scout)).data.matches, []);
const submitted = await send("Athlete published result", athletePath + "/submit", 200, {
  method: "POST", session: athlete, data: {
    profile: { fullName: athleteName, dateOfBirth, gender: "woman", district: "Coimbatore", state: "Tamil Nadu",
      contact, guardianConsent: false, consent: true },
    index: 0, fields: draft.data.drafts[0].fields, aadhaarConsent: false,
  },
});
assert.equal(submitted.data.status, "published");
assert.equal(submitted.data.nameCheck.status, "not_verified");
const found = await search("Scout found published result", scout, athleteName, "name_unverified");
assert.equal(found.data.matches.length, 1);
const [{ mark, evidence }] = found.data.matches;
assert.equal(mark, 141.56);
assert.equal(evidence.location, "row 2");
assert.equal(evidence.nameCheck.status, "not_verified");
assert.equal(evidence.verified, false);
assert.deepEqual((await search("Meet-verified filter excludes result", scout, athleteName, "verified")).data.matches, []);
assert.deepEqual((await search("Anonymous search excludes result")).data.matches, []);

const catalog = await send("Scout loaded evidence citation", "catalog", 200, { session: scout });
assert.equal(catalog.headers.get("cache-control"), "no-store");
const source = catalog.data.sourceRecords.find(item => item.id === evidence.sourceId);
assert.ok(source.results.some(item => item.id === evidence.recordId));
assert.ok(!source.filename && !source.originalUrl);
for (const output of [catalog.text, found.text]) {
  for (const privateValue of [contact, dateOfBirth, proofFilename, job, "aadhaarImage"]) assert.ok(!output.includes(privateValue));
}
for (const [label, session, status] of [
  ["Anonymous visitor", undefined, 403], ["Scout", scout, 403], ["Organizer", organizer, 404], ["Athlete", athlete, 403],
]) {
  await send(label + " blocked from athlete proof download", "intake/jobs/" + job + "/original", status, { session });
}
const direct = await fetch(storage + "/storage/v1/object/public/performance-proof/" + job, { signal: AbortSignal.timeout(30_000) });
assert.ok([400, 401, 403, 404].includes(direct.status) && !(await direct.text()).includes(athleteName));
console.log("Anonymous direct Storage request blocked — HTTP " + direct.status);
console.log("Verified 141.56 s, row 2 citation, and separation of the raw proof and private profile.");

const organizerUpload = await send("Organizer uploaded a separate proof", "intake/uploads", 201, {
  method: "POST", session: organizer, body: csv,
  headers: { "Content-Type": "application/octet-stream", "X-Upload-Name": "organizer-" + proofFilename,
    "X-Upload-Language": "en-IN", "X-Upload-Role": "organizer", "X-Adult-Consent": "true" },
});
const organizerProof = "intake/jobs/" + organizerUpload.data.id + "/original";
const original = await send("Organizer retrieved their own proof", organizerProof, 200, { session: organizer });
assert.equal(original.text, csv);
await send("Scout cannot download organizer proof", organizerProof, 403, { session: scout });
await send("Anonymous visitor cannot download organizer proof", organizerProof, 403);
