import express from "express";
import { createHostedAccess } from "../../server/hosted-access.js";

const app = express();
app.disable("x-powered-by");
app.use("/api/access", createHostedAccess(process.env).session);

export default function signup(request, response) {
  // Keep registration on the exact path protected by the Vercel firewall rule.
  if (new URL(request.url, "http://localhost").pathname !== "/api/access/signup" || request.method !== "POST") {
    return response.writeHead(404).end();
  }
  return app(request, response);
}
