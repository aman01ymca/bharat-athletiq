import express from "express";
import { z } from "zod";
import { importTabular, readExtraction, startExtraction, uploadKind } from "./import-files.js";
import { draftFields, editorSchema, maxRows, roles, validateResult } from "./record-schema.js";
import { ageInIndia, athleteProfileSchema, createVerifierAgent } from "./verifier-agent.js";

const manualRequest = z.strictObject({ role: roles });
const languages = z.enum(["en-IN", "hi-IN", "mr-IN", "kn-IN", "ta-IN", "te-IN", "bn-IN", "pa-IN", "gu-IN", "ml-IN", "or-IN", "as-IN"]);
const approval = z.strictObject({
  rows: z.array(z.strictObject({ index: z.number().int().nonnegative(), fields: editorSchema })).min(1).max(maxRows),
  adultConsent: z.boolean().optional(),
  publicConsent: z.boolean().optional(),
});
const manualDraft = () => [{ fields: draftFields({}), location: "Manual transcription" }];
const athleteRole = "athlete_portal";
const athleteSubmission = z.strictObject({
  profile: athleteProfileSchema,
  index: z.number().int().nonnegative(),
  fields: editorSchema,
  aadhaarImage: z.string().max(4 * 1024 * 1024).optional(),
  aadhaarConsent: z.boolean(),
  publicConsent: z.boolean().optional(),
}).refine(data => !data.aadhaarImage || data.aadhaarConsent, {
  path: ["aadhaarConsent"], message: "Allow the local name check or remove the ID image.",
});

export function createIntakeApi(store, apiKey, verify = createVerifierAgent(), { hosted = false } = {}) {
  const router = express.Router();
  const inFlight = new Map();
  const submissions = new Map();

  async function review(id, drafts, warning) {
    await store.saveDrafts(id, drafts.length ? drafts : manualDraft(), warning);
    return store.find(id);
  }

  async function loadDraft(job) {
    if (job.status !== "extracting") return job;
    if (job.kind === "document") {
      if (!apiKey) return review(job.id, [], "Document extraction requires Sarvam. You can still transcribe the original.");
      if (!job.provider_id) {
        const id = await startExtraction(apiKey, job, await store.original(job.id), job.mime, job.language);
        await store.setProvider(job.id, id);
        return store.find(job.id);
      }
      const result = await readExtraction(apiKey, job.provider_id);
      return result ? review(job.id, result.drafts, result.warning || (!result.drafts.length
        ? "No athletics marks were extracted. Compare the upload with the draft or transcribe a result." : null)) : job;
    }
    const drafts = await importTabular(job.kind, Buffer.from(await store.original(job.id)));
    return review(job.id, drafts, drafts.length ? null : "No result columns were recognised. Review the original and transcribe a result.");
  }

  function process(job) {
    if (!inFlight.has(job.id)) {
      const promise = loadDraft(job).catch(error => {
        if (job.kind === "document" && (error.status === 429 || error.status >= 500 || ["TimeoutError", "TypeError"].includes(error.name))) throw error;
        const warning = job.kind === "document"
          ? "Sarvam could not extract this upload. Use the original to enter the result."
          : "This table could not be read. Check the file and split workbooks with more than 200 result rows.";
        return review(job.id, [], warning);
      }).finally(() => inFlight.delete(job.id));
      inFlight.set(job.id, promise);
    }
    return inFlight.get(job.id);
  }

  async function jobView(job) {
    const { status, id, filename, kind, warning, drafts, published_count } = job;
    const nameCheck = job.role === athleteRole && status === "published" ? await store.nameCheck(id) : null;
    return { status, id, filename, kind, warning, drafts, publishedCount: published_count, nameCheck };
  }

  router.use((_request, response, next) => {
    response.set("Cache-Control", "no-store");
    next();
  });
  if (!hosted) router.use("/athlete", (request, response, next) => {
    if (!["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(request.socket.remoteAddress)) {
      return response.status(403).json({ error: "Athlete submissions are available on the local preview only." });
    }
    return next();
  });

  router.get("/jobs", async (request, response) => response.json(await store.recent(request.member?.id)));
  router.post("/manual", express.json({ limit: "4kb" }), async (request, response) => {
    const payload = manualRequest.safeParse(request.body);
    if (!payload.success) return response.status(400).json({ error: "Choose Athlete or Meet organizer." });
    const job = await store.create({ name: "Manual result", kind: "manual", role: hosted ? "organizer" : payload.data.role, owner: request.member?.id });
    return response.status(201).json(await jobView(job));
  });

  function receiveUpload(athlete) {
    return async (request, response) => {
      if (hosted && !athlete && request.get("X-Adult-Consent") !== "true") {
        return response.status(422).json({ error: "Confirm that all people in the upload are adults who consented to sharing these results." });
      }
    const role = athlete ? { success: true, data: athleteRole } : roles.safeParse(request.get("X-Upload-Role"));
    const language = languages.safeParse(request.get("X-Upload-Language") ?? "en-IN");
    let name = "";
    try {
      name = decodeURIComponent(request.get("X-Upload-Name") ?? "").split(/[\\/]/).at(-1);
    } catch {
      return response.status(400).json({ error: "The filename could not be decoded." });
    }
    if (!name || name.length > 180 || !role.success || !language.success || !Buffer.isBuffer(request.body) || !request.body.length) {
      return response.status(400).json({ error: "Choose a file, your role, and the document language." });
    }
    const kind = uploadKind(name, request.body);
    if (!kind) return response.status(415).json({ error: "Upload a valid PDF, PNG, JPG, TIFF, XLSX or CSV file. Export legacy Excel files as XLSX." });
      const job = await store.create({ name, role: hosted && !athlete ? "organizer" : role.data, kind: kind.format, mime: kind.mime,
        language: kind.format === "document" ? language.data : null, bytes: request.body, owner: request.member?.id });
      return response.status(201).json(await jobView(job));
    };
  }

  const readUpload = express.raw({ type: "application/octet-stream", limit: hosted ? "3mb" : "10mb" });
  router.post("/uploads", readUpload, receiveUpload(false));
  router.post("/athlete/uploads", readUpload, receiveUpload(true));
  router.post("/athlete/manual", async (request, response) => {
    const job = await store.create({ name: "Manual athlete result", kind: "manual", role: athleteRole, owner: request.member?.id });
    return response.status(201).json(await jobView(job));
  });

  const getJob = athlete => async (request, response) => {
    const job = await store.find(request.params.id, request.member?.id);
    if (!job || (job.role === athleteRole) !== athlete) return response.status(404).json({ error: "This intake job could not be found." });
    try {
      return response.json(await jobView(await process(job)));
    } catch {
      return response.json({ ...await jobView(await store.find(job.id)), warning: "The extraction service is temporarily busy. The upload is saved and will be retried." });
    }
  };
  router.get("/jobs/:id", getJob(false));
  router.get("/athlete/jobs/:id", getJob(true));

  router.get("/jobs/:id/original", async (request, response) => {
    const job = await store.find(request.params.id, request.member?.id);
    const bytes = job && job.role !== athleteRole && job.kind !== "manual" && await store.original(job.id);
    if (!bytes) return response.status(404).json({ error: "No original file is stored for this job." });
    return response.attachment(job.filename).set("X-Content-Type-Options", "nosniff").type("application/octet-stream").send(Buffer.from(bytes));
  });

  router.post("/jobs/:id/publish", express.json({ limit: "1mb" }), async (request, response) => {
    const job = await store.find(request.params.id, request.member?.id);
    if (!job || job.role === athleteRole) return response.status(404).json({ error: "This intake job could not be found." });
    if (job.status === "published") return response.json(await jobView(job));
    if (job.status !== "review") return response.status(409).json({ error: "Wait for extraction before confirming results." });
    const payload = approval.safeParse(request.body);
    const indices = new Set(payload.success ? payload.data.rows.map(row => row.index) : []);
    if (!payload.success || indices.size !== payload.data.rows.length || [...indices].some(index => !job.drafts[index])) {
      return response.status(400).json({ error: "Choose one or more valid rows from this upload." });
    }
    const results = payload.data.rows.map(({ index, fields }) => ({ index, ...validateResult(fields) }));
    const errors = Object.fromEntries(results.filter(item => item.errors).map(item => [item.index, item.errors]));
    if (Object.keys(errors).length) return response.status(422).json({ error: "Correct the marked values before publishing.", errors });
    if (hosted && (!payload.data.adultConsent || results.some(item => item.record.ageGroup === "U18"))) {
      return response.status(422).json({ error: "Confirm consent and publish only adult results. U18 results are excluded from organizer publication during this pilot." });
    }
    return response.json(await jobView(await store.publish(job.id, results, null, {
      publicDiscovery: hosted && payload.data.publicConsent === true,
    })));
  });

  router.post("/athlete/jobs/:id/submit", express.json({ limit: hosted ? "16kb" : "5mb" }), async (request, response) => {
    const job = await store.find(request.params.id, request.member?.id);
    if (!job || job.role !== athleteRole) return response.status(404).json({ error: "This athlete submission could not be found." });
    if (job.status === "published") return response.json(await jobView(job));
    if (job.status !== "review") return response.status(409).json({ error: "Wait for the result proof to finish processing." });
    const payload = athleteSubmission.safeParse(request.body);
    if (!payload.success) {
      return response.status(422).json({ error: payload.error.issues[0]?.message || "Check your athlete details." });
    }
    const { index, profile, fields, aadhaarImage } = payload.data;
    if (hosted && (aadhaarImage || ageInIndia(profile.dateOfBirth) < 18)) {
      return response.status(422).json({ error: "The hosted pilot accepts adult submissions without government ID images." });
    }
    if (!job.drafts[index]) return response.status(400).json({ error: "Choose a result from this upload." });
    const reviewed = { ...fields, athleteName: profile.fullName, district: profile.district, state: profile.state };
    const { record, errors } = validateResult(reviewed);
    if (!record) return response.status(422).json({ error: "Complete the result fields before submitting.", errors });
    const proof = job.kind === "manual" ? null : job.drafts[index].fields;
    if (!submissions.has(job.id)) {
      const submission = verify({ profile, fields: reviewed, proof, aadhaarImage })
        .then(nameCheck => store.publish(job.id, [{ index, record }], { profile, nameCheck }, {
          publicDiscovery: hosted && payload.data.publicConsent === true,
        }))
        .finally(() => submissions.delete(job.id));
      submissions.set(job.id, submission);
    }
    const published = await submissions.get(job.id);
    return response.json(await jobView(published));
  });

  router.use((error, _request, response, _next) => {
    const status = error.status === 413 ? 413 : error.status === 400 ? 400 : 500;
    response.status(status).json({ error: status === 413 ? "This upload exceeds the local file or request size limit."
      : status === 400 ? "The request could not be read." : "Result intake is unavailable. Try again." });
  });
  return router;
}
