import { defineConfig, loadEnv } from "vite";
import { createScoutApi } from "./server/api.js";

export default defineConfig(({ mode }) => {
  const mount = server => {
    const app = createScoutApi(loadEnv(mode, process.cwd(), ""));
    server.middlewares.use(app);
    server.httpServer?.once("close", app.locals.closeIntakeStore);
  };
  return {
    server: {
      fs: { deny: [".env", ".env.*", "*.{crt,pem}", "**/.git/**", "**/sarvam_api_key.txt", "**/.athletiq/**"] },
      watch: { ignored: ["**/.athletiq/**"] },
    },
    plugins: [{ name: "scout-search-api", configureServer: mount, configurePreviewServer: mount }],
  };
});
