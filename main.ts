import { createHandler } from "./app.ts";
import { parseConfig } from "./config.ts";

const config = parseConfig((name) => Deno.env.get(name));
const handler = createHandler(config);

console.info(`Osynic osu! OAuth server ready; callback: ${config.redirectUri}`);

if (Deno.env.get("DENO_DEPLOY") === "true") {
  // The platform supplies the listening address and performs its own warmup.
  Deno.serve(handler);
} else {
  Deno.serve({
    port: config.port,
    onListen: ({ port }) => {
      console.info(`Local server listening on http://localhost:${port}`);
    },
  }, handler);
}
