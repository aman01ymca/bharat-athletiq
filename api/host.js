import { createScoutApi } from "../server/api.js";
import { createHostedAccess } from "../server/hosted-access.js";

const access = createHostedAccess(process.env, undefined, { registrationEndpoint: false });
const app = createScoutApi(process.env, { hosted: true, access });

export default function handle(request, response) {
  const url = new URL(request.url, "http://localhost");
  if (url.pathname === "/api/host") {
    const route = url.searchParams.get("athletiqRoute");
    if (route) request.url = "/api/" + route;
  }
  return app(request, response);
}
