import { parseConfig } from "./config.ts";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

function assertThrowsMessage(run: () => unknown, expected: string): void {
  try {
    run();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    assert(message.includes(expected), `expected "${message}" to include "${expected}"`);
    return;
  }
  throw new Error(`expected an error containing "${expected}"`);
}

const VALID_LOCAL = {
  OSU_CLIENT_ID: "45389",
  OSU_CLIENT_SECRET: "test-secret",
  REDIRECT_URI: "http://localhost:4000/callback",
  WEBAPP_URL: "http://localhost:5173",
  PORT: "4000",
};

function envFrom(values: Record<string, string | undefined>): (name: string) => string | undefined {
  return (name) => values[name];
}

Deno.test("parseConfig accepts a valid local configuration", () => {
  const config = parseConfig(envFrom(VALID_LOCAL));
  assert(config.clientId === "45389", "client id mismatch");
  assert(config.clientSecret === "test-secret", "client secret mismatch");
  assert(config.redirectUri === "http://localhost:4000/callback", "redirect uri mismatch");
  assert(config.webappUrl === "http://localhost:5173/", "webapp url mismatch");
  assert(config.port === 4000, "port mismatch");
});

Deno.test("parseConfig accepts HTTPS production URLs and default port", () => {
  const config = parseConfig(envFrom({
    ...VALID_LOCAL,
    REDIRECT_URI: "https://osynic-oauth.hakochest.deno.net/callback",
    WEBAPP_URL: "https://osynic-osuapi.hakochest.deno.net/",
    PORT: undefined,
  }));
  assert(config.redirectUri === "https://osynic-oauth.hakochest.deno.net/callback", "redirect");
  assert(config.webappUrl === "https://osynic-osuapi.hakochest.deno.net/", "webapp");
  assert(config.port === 4000, "default port");
});

Deno.test("parseConfig rejects missing or placeholder credentials", () => {
  assertThrowsMessage(
    () => parseConfig(envFrom({ ...VALID_LOCAL, OSU_CLIENT_ID: "" })),
    "OSU_CLIENT_ID is required",
  );
  assertThrowsMessage(
    () => parseConfig(envFrom({ ...VALID_LOCAL, OSU_CLIENT_ID: "abc" })),
    "positive integer",
  );
  assertThrowsMessage(
    () => parseConfig(envFrom({ ...VALID_LOCAL, OSU_CLIENT_SECRET: "" })),
    "OSU_CLIENT_SECRET is required",
  );
  assertThrowsMessage(
    () => parseConfig(envFrom({ ...VALID_LOCAL, OSU_CLIENT_SECRET: "clientsecret" })),
    "placeholder",
  );
});

Deno.test("parseConfig rejects invalid redirect and webapp URLs", () => {
  assertThrowsMessage(
    () => parseConfig(envFrom({ ...VALID_LOCAL, REDIRECT_URI: "/callback" })),
    "absolute URL",
  );
  assertThrowsMessage(
    () => parseConfig(envFrom({ ...VALID_LOCAL, REDIRECT_URI: "ftp://localhost/callback" })),
    "http or https",
  );
  assertThrowsMessage(
    () => parseConfig(envFrom({ ...VALID_LOCAL, REDIRECT_URI: "http://example.com/callback" })),
    "must use https",
  );
  assertThrowsMessage(
    () => parseConfig(envFrom({ ...VALID_LOCAL, REDIRECT_URI: "https://example.com/oauth" })),
    "/callback",
  );
  assertThrowsMessage(
    () =>
      parseConfig(
        envFrom({ ...VALID_LOCAL, REDIRECT_URI: "https://example.com/callback?x=1" }),
      ),
    "query string",
  );
  assertThrowsMessage(
    () => parseConfig(envFrom({ ...VALID_LOCAL, WEBAPP_URL: "http://example.com" })),
    "must use https",
  );
  assertThrowsMessage(
    () => parseConfig(envFrom({ ...VALID_LOCAL, WEBAPP_URL: "javascript:alert(1)" })),
    "http or https",
  );
  assertThrowsMessage(
    () => parseConfig(envFrom({ ...VALID_LOCAL, WEBAPP_URL: "https://user:pass@example.com" })),
    "credentials",
  );
  assertThrowsMessage(
    () => parseConfig(envFrom({ ...VALID_LOCAL, WEBAPP_URL: "https://example.com/#frag" })),
    "fragment",
  );
});

Deno.test("parseConfig rejects invalid ports", () => {
  for (const port of ["0", "65536", "abc", "4.5", "-1"]) {
    assertThrowsMessage(
      () => parseConfig(envFrom({ ...VALID_LOCAL, PORT: port })),
      "PORT",
    );
  }
});
