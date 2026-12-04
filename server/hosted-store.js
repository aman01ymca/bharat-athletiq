import { randomUUID } from "node:crypto";
import pg from "pg";
import { createClient } from "@supabase/supabase-js";
import { draftFields } from "./record-schema.js";
import { digest, resultId } from "./result-id.js";

const bucketName = "performance-proof";
const uuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
const jobColumns = "id, filename, role, kind, mime, language, provider_id, status, drafts, warning, published_count";

export function openHostedStore(env, dependencies = {}) {
  const pool = dependencies.pool ?? createPool(env);
  const connect = pool.connect.bind(pool);
  const query = pool.query.bind(pool);
  function logDatabaseFailure(error) {
    const code = typeof error?.code === "string" && /^[A-Z0-9_]+$/.test(error.code) ? error.code : "UNKNOWN";
    console.warn("Hosted database operation failed:", code);
  }
  async function runDatabase(operation) {
    try {
      return await operation();
    } catch (error) {
      logDatabaseFailure(error);
      throw error;
    }
  }
  pool.on?.("error", () => console.warn("An idle hosted database connection closed."));
  const bucket = dependencies.bucket ?? createClient(env.SUPABASE_URL, env.SUPABASE_SECRET_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  }).storage.from(bucketName);

  const database = { query: (...args) => runDatabase(() => query(...args)) };
  async function find(id, owner, sql = database) {
    if (!uuid.test(id)) return null;
    const { rows } = await sql.query(
      "SELECT " + jobColumns + " FROM athletiq.intake_jobs WHERE id = $1 AND ($2::uuid IS NULL OR owner_id = $2)",
      [id, owner ?? null],
    );
    return rows[0] ?? null;
  }

  async function recent(owner) {
    const { rows } = await database.query(
      "SELECT id, filename, status, created_at FROM athletiq.intake_jobs " +
      "WHERE owner_id = $1 AND role = 'organizer' ORDER BY created_at DESC LIMIT 20", [owner],
    );
    return rows;
  }

  async function create({ name, role, kind, mime = null, language = null, bytes = null, owner }) {
    const id = randomUUID();
    const fingerprint = bytes && role !== "athlete_portal"
      ? digest(JSON.stringify([owner, name, role, kind, language, digest(bytes)])) : null;
    const drafts = kind === "manual" ? [{ fields: draftFields({}), location: "Manual entry" }] : [];
    const connection = await runDatabase(connect);
    let uploaded = false;
    let commitAttempted = false;
    try {
      await connection.query("BEGIN");
      const { rows } = await connection.query(
        "INSERT INTO athletiq.intake_jobs (id, owner_id, fingerprint, filename, role, kind, mime, language, status, drafts) " +
        "VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT(fingerprint) DO NOTHING RETURNING " + jobColumns,
        [id, owner, fingerprint, name, role, kind, mime, language, kind === "manual" ? "review" : "extracting", JSON.stringify(drafts)],
      );
      let job = rows[0];
      if (job && bytes) {
        const { error } = await bucket.upload(id, bytes, { contentType: mime });
        if (error) throw error;
        uploaded = true;
      }
      if (!job) {
        const previous = await connection.query("SELECT " + jobColumns + " FROM athletiq.intake_jobs WHERE fingerprint = $1", [fingerprint]);
        job = previous.rows[0];
      }
      commitAttempted = true;
      await connection.query("COMMIT");
      return job;
    } catch (error) {
      await connection.query("ROLLBACK").catch(() => {});
      if (uploaded && !commitAttempted) await bucket.remove([id]).catch(() => {});
      throw error;
    } finally {
      connection.release();
    }
  }

  async function publish(id, rows, athleteSubmission = null, { publicDiscovery = false } = {}) {
    const connection = await runDatabase(connect);
    try {
      await connection.query("BEGIN");
      const locked = await connection.query(
        "SELECT " + jobColumns + " FROM athletiq.intake_jobs WHERE id = $1 FOR UPDATE", [id],
      );
      let job = locked.rows[0];
      if (job?.status === "review") {
        if ((job.role === "athlete_portal") !== Boolean(athleteSubmission)) throw new Error("Wrong submission flow");
        let count = 0;
        for (const { index, record } of rows) {
          const publishedRecord = {
            ...record, ...(athleteSubmission ? { nameCheck: athleteSubmission.nameCheck } : {}),
            ...(publicDiscovery ? { publicDiscovery: true } : {}),
          };
          const legacyId = resultId(id, index, record, athleteSubmission);
          const result = await connection.query(
            "INSERT INTO athletiq.approved_results (id, job_id, location, record) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING",
            [publicDiscovery ? digest("public:" + legacyId) : legacyId, id, job.drafts[index].location, JSON.stringify(publishedRecord)],
          );
          count += result.rowCount;
        }
        if (athleteSubmission) {
          await connection.query(
            "INSERT INTO athletiq.athlete_submissions (job_id, profile, name_check) VALUES ($1,$2,$3)",
            [id, JSON.stringify(athleteSubmission.profile), JSON.stringify(athleteSubmission.nameCheck)],
          );
        }
        const confirmed = await connection.query(
          "UPDATE athletiq.intake_jobs SET status = 'published', published_count = $2 WHERE id = $1 RETURNING " + jobColumns,
          [id, count],
        );
        job = confirmed.rows[0];
      }
      await connection.query("COMMIT");
      return job;
    } catch (error) {
      await connection.query("ROLLBACK").catch(() => {});
      throw error;
    } finally {
      connection.release();
    }
  }

  return {
    find, recent, create, publish,
    close: () => pool.end(),
    async original(id) {
      const { data, error } = await bucket.download(id);
      if (error) throw error;
      return Buffer.from(await data.arrayBuffer());
    },
    async setProvider(id, providerId) {
      await database.query("UPDATE athletiq.intake_jobs SET provider_id = $2 WHERE id = $1 AND status = 'extracting'", [id, providerId]);
    },
    async saveDrafts(id, drafts, warning) {
      await database.query("UPDATE athletiq.intake_jobs SET status = 'review', drafts = $2, warning = $3 WHERE id = $1 AND status = 'extracting'",
        [id, JSON.stringify(drafts), warning]);
    },
    async nameCheck(id) {
      const { rows } = await database.query("SELECT name_check FROM athletiq.athlete_submissions WHERE job_id = $1", [id]);
      return rows[0]?.name_check ?? null;
    },
    async list({ publicOnly = false } = {}) {
      const { rows } = await database.query(
        "SELECT results.id, results.job_id, results.location, results.record, jobs.role, jobs.kind " +
        "FROM athletiq.approved_results AS results JOIN athletiq.intake_jobs AS jobs ON jobs.id = results.job_id " +
        "WHERE jobs.status = 'published' AND (NOT $1::boolean OR results.record @> '{\"publicDiscovery\":true}'::jsonb) ORDER BY results.id",
        [publicOnly],
      );
      return rows.map(({ record, ...provenance }) => ({ ...record, ...provenance }));
    },
  };
}

function createPool(env) {
  const connectionUrl = new URL(env.BHARAT_DATABASE_URL);
  // node-postgres replaces the whole SSL options object if SSL settings are in the URL.
  for (const option of ["ssl", "sslmode", "sslcert", "sslkey", "sslrootcert", "uselibpqcompat"]) {
    connectionUrl.searchParams.delete(option);
  }
  return new pg.Pool({
    connectionString: connectionUrl.href,
    ssl: { rejectUnauthorized: true, ...(env.BHARAT_DATABASE_CA ? { ca: env.BHARAT_DATABASE_CA } : {}) },
    max: 3,
    connectionTimeoutMillis: 5_000,
    idleTimeoutMillis: 10_000,
  });
}
