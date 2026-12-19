export interface Config {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  webappUrl: string;
  port: number;
}

type EnvReader = (name: string) => string | undefined;

const PLACEHOLDER_SECRET = "clientsecret";
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

function readRequired(env: EnvReader, name: string): string {
  const value = (env(name) ?? "").trim();
  if (!value) {
    throw new Error(`${name} is required`);
  }
  return value;
}

function parseHttpUrl(name: string, raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`${name} must be an absolute URL`);
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error(`${name} must use http or https`);
  }
  if (url.username || url.password) {
    throw new Error(`${name} must not contain credentials`);
  }
  if (!url.hostname) {
    throw new Error(`${name} must include a hostname`);
  }
  if (url.protocol === "http:" && !LOOPBACK_HOSTS.has(url.hostname)) {
    throw new Error(`${name} must use https outside localhost`);
  }
  return url;
}

/**
 * Parse and validate OAuth configuration from environment variables.
 *
 * Placeholder credentials and insecure non-loopback URLs are rejected so a
 * misconfigured deployment fails during startup/warmup instead of silently
 * serving a broken OAuth callback.
 */
export function parseConfig(env: EnvReader): Config {
  const clientId = readRequired(env, "OSU_CLIENT_ID");
  if (!/^[1-9]\d*$/.test(clientId)) {
    throw new Error("OSU_CLIENT_ID must be a positive integer");
  }

  const clientSecret = readRequired(env, "OSU_CLIENT_SECRET");
  if (clientSecret === PLACEHOLDER_SECRET) {
    throw new Error("OSU_CLIENT_SECRET must not use the example placeholder");
  }

  const redirectUrl = parseHttpUrl("REDIRECT_URI", readRequired(env, "REDIRECT_URI"));
  if (redirectUrl.pathname !== "/callback") {
    throw new Error("REDIRECT_URI must point to the /callback path");
  }
  if (redirectUrl.search || redirectUrl.hash) {
    throw new Error("REDIRECT_URI must not include a query string or fragment");
  }

  const webappUrl = parseHttpUrl("WEBAPP_URL", readRequired(env, "WEBAPP_URL"));
  if (webappUrl.hash) {
    throw new Error("WEBAPP_URL must not include a fragment");
  }

  const portRaw = (env("PORT") ?? "4000").trim();
  if (!/^\d+$/.test(portRaw)) {
    throw new Error("PORT must be an integer between 1 and 65535");
  }
  const port = Number.parseInt(portRaw, 10);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("PORT must be an integer between 1 and 65535");
  }

  return {
    clientId,
    clientSecret,
    redirectUri: redirectUrl.toString(),
    webappUrl: webappUrl.toString(),
    port,
  };
}
