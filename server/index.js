import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import express from "express";
import { createScoutApi } from "./api.js";

const site = fileURLToPath(new URL("../dist/", import.meta.url));
if (!existsSync(new URL("../dist/index.html", import.meta.url))) {
  console.error("Build Bharat AthletiQ with npm run build before starting the server.");
  process.exit(1);
}

const app = createScoutApi(process.env);
app.use(express.static(site));
app.get(["/athlete", "/scout"], (_req, res) => res.sendFile(fileURLToPath(new URL("../dist/index.html", import.meta.url))));
const port = Number(process.env.PORT || 4173);
app.listen(port, "127.0.0.1", () => console.log("Bharat AthletiQ is running at http://127.0.0.1:" + port));
