import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { draftFields } from "./record-schema.js";
import { digest, resultId } from "./result-id.js";

export function openIntakeStore(filename = resolve(".athletiq/intake.sqlite")) {
  if (filename !== ":memory:") mkdirSync(dirname(filename), { recursive: true });
  const db = new DatabaseSync(filename);
  db.exec("PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;");
  db.exec(
    "CREATE TABLE IF NOT EXISTS intake_jobs (" +
    "id TEXT PRIMARY KEY, fingerprint TEXT UNIQUE, filename TEXT NOT NULL, role TEXT NOT NULL, " +
    "kind TEXT NOT NULL, mime TEXT, language TEXT, original BLOB, provider_id TEXT, " +
    "status TEXT NOT NULL, draft_json TEXT NOT NULL, warning TEXT, published_count INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);" +
    "CREATE TABLE IF NOT EXISTS approved_results (" +
    "id TEXT PRIMARY KEY, job_id TEXT NOT NULL REFERENCES intake_jobs(id), location TEXT NOT NULL, record_json TEXT NOT NULL);" +
    "CREATE TABLE IF NOT EXISTS athlete_submissions (" +
    "job_id TEXT PRIMARY KEY REFERENCES intake_jobs(id), profile_json TEXT NOT NULL, name_check_json TEXT NOT NULL, submitted_at TEXT NOT NULL);"
  );

  const jobFields = "id, filename, role, kind, mime, language, status, provider_id, draft_json, warning, published_count, created_at";
  const read = db.prepare("SELECT " + jobFields + " FROM intake_jobs WHERE id = ?");
  const recent = db.prepare("SELECT id, filename, status, created_at FROM intake_jobs WHERE role <> 'athlete_portal' ORDER BY created_at DESC LIMIT 20");
  const original = db.prepare("SELECT original FROM intake_jobs WHERE id = ?");
  const add = db.prepare(
    "INSERT INTO intake_jobs(id, fingerprint, filename, role, kind, mime, language, original, status, draft_json, created_at) " +
    "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(fingerprint) DO NOTHING"
  );
  const lookup = db.prepare("SELECT id FROM intake_jobs WHERE fingerprint = ?");
  const setProvider = db.prepare("UPDATE intake_jobs SET provider_id = ? WHERE id = ? AND status = 'extracting'");
  const updateDraft = db.prepare(
    "UPDATE intake_jobs SET status = 'review', draft_json = ?, warning = ? WHERE id = ? AND status = 'extracting'"
  );
  const confirm = db.prepare("UPDATE intake_jobs SET status = 'published', published_count = ? WHERE id = ?");
  const addResult = db.prepare("INSERT INTO approved_results VALUES (?, ?, ?, ?) ON CONFLICT(id) DO NOTHING");
  const saveAthlete = db.prepare("INSERT INTO athlete_submissions VALUES (?, ?, ?, ?)");
  const readNameCheck = db.prepare("SELECT name_check_json FROM athlete_submissions WHERE job_id = ?");
  const list = db.prepare(
    "SELECT approved_results.id, job_id, location, record_json, filename, role, kind FROM approved_results " +
    "JOIN intake_jobs ON intake_jobs.id = approved_results.job_id ORDER BY approved_results.id"
  );

  function find(id) {
    const job = read.get(id);
    if (!job) return null;
    const { draft_json, ...metadata } = job;
    return { ...metadata, drafts: JSON.parse(draft_json) };
  }
  return {
    find,
    recent: () => recent.all(),
    nameCheck(id) {
      const submission = readNameCheck.get(id);
      return submission ? JSON.parse(submission.name_check_json) : null;
    },
    original: id => original.get(id)?.original,
    setProvider: (id, providerId) => setProvider.run(providerId, id),
    saveDrafts: (id, drafts, warning) => updateDraft.run(JSON.stringify(drafts), warning, id),
    create({ name, role, kind, mime = null, language = null, bytes = null }) {
      const id = randomUUID();
      const fingerprint = bytes && role !== "athlete_portal" ? digest(JSON.stringify([name, role, kind, language, digest(bytes)])) : null;
      const initial = kind === "manual" ? [{ fields: draftFields({}), location: "Manual entry" }] : [];
      add.run(id, fingerprint, name, role, kind, mime, language, bytes, kind === "manual" ? "review" : "extracting",
        JSON.stringify(initial), new Date().toISOString());
      return find(fingerprint ? lookup.get(fingerprint).id : id);
    },
    publish(id, rows, athleteSubmission = null) {
      db.exec("BEGIN IMMEDIATE");
      try {
        const current = find(id);
        if (current?.status === "review") {
          if ((current.role === "athlete_portal") !== Boolean(athleteSubmission)) throw new Error("Wrong submission flow");
          let count = 0;
          for (const { index, record } of rows) {
            const publicRecord = athleteSubmission ? { ...record, nameCheck: athleteSubmission.nameCheck } : record;
            count += Number(addResult.run(resultId(id, index, record, athleteSubmission),
              id, current.drafts[index].location, JSON.stringify(publicRecord)).changes);
          }
          if (athleteSubmission) saveAthlete.run(id, JSON.stringify(athleteSubmission.profile),
            JSON.stringify(athleteSubmission.nameCheck), new Date().toISOString());
          confirm.run(count, id);
        }
        db.exec("COMMIT");
        return find(id);
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
    list: () => list.all().map(({ record_json, ...provenance }) => ({ ...JSON.parse(record_json), ...provenance })),
    close: () => db.close(),
  };
}
