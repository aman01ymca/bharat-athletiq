import express from "express";
import { createScoutSearch } from "./agent.js";
import { searchRequestSchema, summarizeScoutSearch } from "./search.js";
import { buildCatalog } from "./catalog.js";
import { createIntakeApi } from "./intake-api.js";
import { openIntakeStore } from "./intake-store.js";
import { createHostedAccess } from "./hosted-access.js";
import { openHostedStore } from "./hosted-store.js";

export function createScoutApi(env = {}, { hosted = false, store: injectedStore, access: injectedAccess } = {}) {
  const app = express();
  const search = createScoutSearch(hosted ? {} : env);
  const hostedAgent = hosted && env.BHARAT_SCOUT_AI_ENABLED === "true" ? createScoutSearch(env) : null;
  const hostedEnv = { ...env, BHARAT_DATABASE_URL: env.BHARAT_DATABASE_URL || env.POSTGRES_URL };
  const access = hosted ? injectedAccess ?? createHostedAccess(hostedEnv) : null;
  const store = hosted ? (access.configured ? injectedStore ?? openHostedStore(hostedEnv) : null)
    : openIntakeStore(env.BHARAT_INTAKE_DB_PATH);
  app.disable("x-powered-by");
  app.locals.closeIntakeStore = () => store?.close();
  if (access) {
    app.use("/api/access", access.session);
    app.use("/api/intake", access.intake);
    app.use(["/api/catalog", "/api/scout/search"], access.identify);
  } else {
    app.get("/api/access", (_request, response) => response.set("Cache-Control", "no-store").json({ mode: "local", role: null }));
  }
  if (store) app.use("/api/intake", createIntakeApi(store, hosted ? undefined : env.SARVAM_API_KEY?.trim(), undefined, { hosted }));
  async function catalog(request) {
    const publicOnly = hosted && !["scout", "admin"].includes(request.member?.role);
    return buildCatalog(store ? await store.list({ publicOnly }) : []);
  }
  app.get("/api/catalog", async (request, response) => {
    response.set("Cache-Control", "no-store").json(await catalog(request));
  });

  app.post("/api/scout/search", express.json({ limit: "16kb" }), async (request, response) => {
    response.set("Cache-Control", "no-store");
    const parsed = searchRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return response.status(400).json({ error: "Enter a search of up to 400 characters and use the available filters." });
    }

    const controller = new AbortController();
    response.once("close", () => controller.abort());
    const records = await catalog(request);
    const searchForMember = hostedAgent && ["scout", "admin"].includes(request.member?.role) ? hostedAgent : search;
    const result = await searchForMember(parsed.data, controller.signal, records);
    if (!controller.signal.aborted) response.json({ ...result, summary: summarizeScoutSearch(result, records) });
  });

  app.all("/api/scout/search", (_request, response) => {
    response.set("Allow", "POST").status(405).json({ error: "Use POST to search for athletes." });
  });

  app.use("/api/scout/search", (error, _request, response, _next) => {
    const status = error.status === 413 ? 413 : error.status === 400 ? 400 : 500;
    const message = status === 413 ? "The search request is too large."
      : status === 400 ? "Send the search request as valid JSON." : "Search is unavailable. Try again.";
    response.status(status).json({ error: message });
  });
  app.use((error, _request, response, _next) => {
    if (response.headersSent) return _next(error);
    response.status(503).json({ error: "The service is temporarily unavailable." });
  });

  return app;
}
