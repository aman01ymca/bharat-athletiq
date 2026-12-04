import assert from "node:assert/strict";
import { test } from "node:test";
import { buildCatalog } from "./catalog.js";
import { openIntakeStore } from "./intake-store.js";
import { draftFields, validateResult } from "./record-schema.js";
import { parseSampleQuery, retrieveAthletes } from "./search.js";
import { athleteProfileSchema, createVerifierAgent, verifyEvidence } from "./verifier-agent.js";

const profile = {
  fullName: "Devika Fixture", dateOfBirth: "2007-01-01", gender: "woman",
  district: "Coimbatore", state: "Tamil Nadu", contact: "+919000000000", guardianConsent: false, consent: true,
};
const fields = draftFields({
  athleteName: profile.fullName, event: "100 m", category: "Women", ageGroup: "U20", district: profile.district,
  state: profile.state, meetName: "Fictional District Meet", date: "2026-09-07", markRaw: "12.24 s",
});
const aadhaarText = "Government of India\nName: Devika Fixture\nMasked Aadhaar\nXXXX XXXX 0000";
const verify = overrides => verifyEvidence({ profile, fields, proof: fields, aadhaarText, ...overrides });

test("the verifier differentiates a name match from unreadable, mismatched, and changed evidence", async () => {
  assert.equal(verify({}).status, "passed");
  assert.equal(verify({ aadhaarText: aadhaarText.replace("Devika", "Ananya") }).code, "name_mismatch");
  assert.equal(verify({ aadhaarText: aadhaarText.replace("XXXX XXXX", "1111 2222") }).code, "unmasked_id");
  assert.equal(verify({ proof: { ...fields, athleteName: "Ananya Fixture" } }).code, "proof_mismatch");
  assert.equal(verify({ proof: { ...fields, markRaw: "12.54 s" } }).code, "result_mismatch");
  assert.equal(verify({ proof: { ...fields, markRaw: "" } }).code, "proof_incomplete");
  assert.equal((await createVerifierAgent()({ profile, fields, proof: fields })).code, "no_id");
  assert.equal(athleteProfileSchema.safeParse({ ...profile, dateOfBirth: "2020-01-01" }).success, false);
  assert.equal(athleteProfileSchema.safeParse({ ...profile, dateOfBirth: "2020-01-01", guardianConsent: true }).success, true);
});

test("passed and failed checks are both searchable while the private profile stays outside the catalog", t => {
  const store = openIntakeStore(":memory:");
  t.after(() => store.close());
  const job = () => store.create({ name: "Athlete test", role: "athlete_portal", kind: "manual" });
  const passed = job();
  const failed = job();
  const { record } = validateResult(fields);
  assert.equal(store.recent().length, 0);
  assert.throws(() => store.publish(passed.id, [{ index: 0, record }]), /Wrong submission flow/);
  const finding = verify({});
  assert.equal(store.publish(passed.id, [{ index: 0, record }], { profile, nameCheck: finding }).published_count, 1);
  store.publish(failed.id, [{ index: 0, record }], { profile, nameCheck: verify({ proof: null }) });
  const catalog = buildCatalog(store.list());
  const publicJson = JSON.stringify(catalog);
  assert.ok(!publicJson.includes(profile.contact) && !publicJson.includes(profile.dateOfBirth) && !publicJson.includes("XXXX"));
  const query = "Devika Fixture";
  const hits = status => retrieveAthletes({ query, filters: { status } }, parseSampleQuery(query, catalog), null, catalog).hits;
  assert.equal(hits("").length, 2);
  assert.equal(hits("verified").length, 0);
  assert.equal(hits("name_match")[0].evidence.nameCheck.status, "passed");
  assert.equal(hits("name_unverified")[0].evidence.nameCheck.code, "no_proof");
});
