import { createHandler } from "./app.ts";
import type { Config } from "./config.ts";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

const CONFIG: Config = {
  clientId: "45389",
  clientSecret: "test-client-secret",
  redirectUri: "https://oauth.example.test/callback",
  webappUrl: "https://app.example.test/",
  port: 4000,
};

const NOW = 1_700_000_000_000;
const TOKEN_RESPONSE = {
  access_token: "access-token",
  refresh_token: "refresh-token",
  expires_in: 3600,
  token_type: "Bearer",
};

function cookieValue(response: Response): string {
  const header = response.headers.get("set-cookie");
  assert(header, "missing Set-Cookie header");
  return header.split(";")[0];
}

async function beginFlow(handler: (req: Request) => Promise<Response>): Promise<{
  cookie: string;
  state: string;
  authResponse: Response;
}> {
  const authResponse = await handler(new Request("https://oauth.example.test/auth"));
  const location = authResponse.headers.get("location");
  assert(location, "missing auth redirect location");
  const state = new URL(location).searchParams.get("state");
  assert(state, "missing state parameter");
  return { cookie: cookieValue(authResponse), state, authResponse };
}

function callbackRequest(state: string, cookie: string, extra = ""): Request {
  const query = new URLSearchParams({ state });
  const suffix = extra ? `&${extra}` : "";
  return new Request(`https://oauth.example.test/callback?${query}${suffix}`, {
    headers: { Cookie: cookie },
  });
}

Deno.test("GET / serves the HTML page with configuration and security headers", async () => {
  const handler = createHandler(CONFIG);
  const response = await handler(new Request("https://oauth.example.test/"));
  assert(response.status === 200, `unexpected status ${response.status}`);
  assert(response.headers.get("content-type") === "text/html; charset=utf-8", "content type");
  assert(response.headers.get("x-content-type-options") === "nosniff", "nosniff");
  assert(response.headers.get("x-frame-options") === "DENY", "frame options");
  assert(response.headers.get("cache-control") === "no-store", "no-store");
  const html = await response.text();
  assert(html.includes("45389"), "client ID missing from page");
  assert(html.includes(CONFIG.redirectUri), "redirect URI missing from page");
  assert(html.includes(CONFIG.webappUrl), "webapp URL missing from page");
  assert(!html.includes(CONFIG.clientSecret), "client secret leaked into HTML");
});

Deno.test("OPTIONS and unsupported methods behave correctly", async () => {
  const handler = createHandler(CONFIG);
  const options = await handler(
    new Request("https://oauth.example.test/auth", { method: "OPTIONS" }),
  );
  assert(options.status === 204, "OPTIONS status");
  assert(options.headers.get("access-control-allow-origin") === "*", "CORS origin");
  for (const path of ["/", "/auth", "/callback"]) {
    const response = await handler(
      new Request(`https://oauth.example.test${path}`, { method: "POST" }),
    );
    assert(response.status === 405, `expected 405 for POST ${path}, got ${response.status}`);
    assert(response.headers.get("allow") === "GET, HEAD, OPTIONS", "Allow header");
  }
  const missing = await handler(new Request("https://oauth.example.test/missing"));
  assert(missing.status === 404, "unknown path should be 404");
});

Deno.test("GET /auth redirects to osu! with signed state cookie", async () => {
  const handler = createHandler(CONFIG, { now: () => NOW });
  const { cookie, state, authResponse } = await beginFlow(handler);
  assert(authResponse.status === 302, "auth should redirect");
  assert(authResponse.headers.get("cache-control") === "no-store", "auth no-store");
  const location = new URL(authResponse.headers.get("location") ?? "");
  assert(location.origin + location.pathname === "https://osu.ppy.sh/oauth/authorize", "osu auth");
  assert(location.searchParams.get("client_id") === "45389", "client id");
  assert(location.searchParams.get("redirect_uri") === CONFIG.redirectUri, "redirect uri");
  assert(location.searchParams.get("response_type") === "code", "response type");
  assert(location.searchParams.get("scope") === "public identify", "scope");
  assert(location.searchParams.get("state") === state, "state query");

  const setCookie = authResponse.headers.get("set-cookie") ?? "";
  assert(cookie === `osynic_oauth_state=${state}.${NOW}.${cookie.split(".")[2]}`, "cookie shape");
  assert(setCookie.includes("HttpOnly"), "cookie HttpOnly");
  assert(setCookie.includes("SameSite=Lax"), "cookie SameSite");
  assert(setCookie.includes("Path=/callback"), "cookie path");
  assert(setCookie.includes("Max-Age=600"), "cookie max age");
  assert(setCookie.includes("Secure"), "https cookie should be Secure");
  assert(!setCookie.includes(CONFIG.clientSecret), "secret in cookie");
});

Deno.test("HTTP localhost flow omits the Secure cookie attribute", async () => {
  const localConfig = { ...CONFIG, redirectUri: "http://localhost:4000/callback" };
  const handler = createHandler(localConfig, { now: () => NOW });
  const response = await handler(new Request("http://localhost:4000/auth"));
  const setCookie = response.headers.get("set-cookie") ?? "";
  assert(setCookie.includes("HttpOnly"), "HttpOnly");
  assert(!setCookie.includes("; Secure"), "localhost HTTP should not require Secure cookie");
});

Deno.test("callback rejects missing, mismatched, tampered and expired state", async () => {
  let fetchCalls = 0;
  let now = NOW;
  const handler = createHandler(CONFIG, {
    now: () => now,
    fetch: (() => {
      fetchCalls++;
      return Promise.resolve(new Response(JSON.stringify(TOKEN_RESPONSE)));
    }) as typeof fetch,
  });

  const noCookie = await handler(
    new Request("https://oauth.example.test/callback?code=abc&state=forged"),
  );
  assert(noCookie.status === 400, "missing cookie");
  assert((noCookie.headers.get("set-cookie") ?? "").includes("Max-Age=0"), "clear cookie");

  const { cookie, state } = await beginFlow(handler);
  const mismatched = await handler(callbackRequest("wrong-state", cookie, "code=abc"));
  assert(mismatched.status === 400, "mismatched state");

  const tampered = `${cookie.slice(0, -1)}${cookie.endsWith("A") ? "B" : "A"}`;
  const tamperedResponse = await handler(callbackRequest(state, tampered, "code=abc"));
  assert(tamperedResponse.status === 400, "tampered cookie");

  now = NOW + 10 * 60 * 1000 + 1;
  const expired = await handler(callbackRequest(state, cookie, "code=abc"));
  assert(expired.status === 400, "expired state");
  assert(fetchCalls === 0, "token endpoint must not be called for invalid state");
});

Deno.test("callback handles provider errors and missing code after state validation", async () => {
  let fetchCalls = 0;
  const handler = createHandler(CONFIG, {
    now: () => NOW,
    fetch: (() => {
      fetchCalls++;
      return Promise.reject(new Error("should not be called"));
    }) as typeof fetch,
  });
  const { cookie, state } = await beginFlow(handler);

  const providerError = await handler(
    callbackRequest(state, cookie, "error=access_denied&error_description=bad"),
  );
  assert(providerError.status === 400, "provider error status");
  const errorText = await providerError.text();
  assert(!errorText.includes("<script"), "provider error must not be reflected as HTML");
  assert((providerError.headers.get("set-cookie") ?? "").includes("Max-Age=0"), "clear cookie");

  const missingCode = await handler(callbackRequest(state, cookie));
  assert(missingCode.status === 400, "missing code status");
  const missingText = await missingCode.text();
  assert(missingText.includes("授权码"), "missing code message");
  assert(fetchCalls === 0, "token endpoint must not be called without code");
});

Deno.test("callback exchanges code and redirects with token fragment", async () => {
  let capturedRequest: Request | undefined;
  let capturedBody = "";
  const handler = createHandler(CONFIG, {
    now: () => NOW,
    fetch: (async (input: string | URL | Request, init?: RequestInit) => {
      capturedRequest = new Request(input, init);
      capturedBody = await capturedRequest.text();
      return new Response(JSON.stringify(TOKEN_RESPONSE), {
        headers: { "Content-Type": "application/json" },
      });
    }) as typeof fetch,
  });
  const { cookie, state } = await beginFlow(handler);
  const response = await handler(callbackRequest(state, cookie, "code=authorization-code"));

  assert(response.status === 302, `unexpected status ${response.status}`);
  assert(capturedRequest?.url === "https://osu.ppy.sh/oauth/token", "token endpoint");
  assert(capturedRequest.method === "POST", "token method");
  const form = new URLSearchParams(capturedBody);
  assert(form.get("client_id") === "45389", "body client id");
  assert(form.get("client_secret") === "test-client-secret", "body client secret");
  assert(form.get("code") === "authorization-code", "body code");
  assert(form.get("grant_type") === "authorization_code", "body grant type");
  assert(form.get("redirect_uri") === CONFIG.redirectUri, "body redirect uri");

  const setCookie = response.headers.get("set-cookie") ?? "";
  assert(setCookie.includes("Max-Age=0"), "callback should clear state cookie");
  assert((await response.text()) === "", "redirect response must have no body");
  const location = new URL(response.headers.get("location") ?? "");
  assert(location.origin === "https://app.example.test", "webapp origin");
  assert(location.search === "", "token must not be placed in the query string");
  const fragment = new URLSearchParams(location.hash.slice(1));
  assert(fragment.get("access_token") === "access-token", "access token fragment");
  assert(fragment.get("refresh_token") === "refresh-token", "refresh token fragment");
  assert(fragment.get("expires_in") === "3600", "expires_in fragment");
  assert(fragment.get("token_type") === "Bearer", "token type fragment");
  assert(!location.toString().includes(CONFIG.clientSecret), "secret leaked to redirect");
});

Deno.test("callback omits an absent refresh token from the redirect fragment", async () => {
  const handler = createHandler(CONFIG, {
    now: () => NOW,
    fetch: (() =>
      Promise.resolve(
        new Response(JSON.stringify({ ...TOKEN_RESPONSE, refresh_token: undefined })),
      )) as typeof fetch,
  });
  const { cookie, state } = await beginFlow(handler);
  const response = await handler(callbackRequest(state, cookie, "code=abc"));
  assert(response.status === 302, "redirect status");
  const fragment = new URLSearchParams(
    new URL(response.headers.get("location") ?? "").hash.slice(1),
  );
  assert(!fragment.has("refresh_token"), "refresh token should be absent");
});

Deno.test("callback maps token endpoint failures to 502 without leaking details", async () => {
  const scenarios: Array<() => Promise<Response>> = [
    () => Promise.resolve(new Response("upstream says secret?", { status: 400 })),
    () => Promise.resolve(new Response("not-json", { status: 200 })),
    () => Promise.resolve(new Response(JSON.stringify({ token_type: "Bearer" }), { status: 200 })),
    () => Promise.reject(new TypeError("network unreachable")),
  ];

  for (const fetchScenario of scenarios) {
    const handler = createHandler(CONFIG, { now: () => NOW, fetch: fetchScenario as typeof fetch });
    const { cookie, state } = await beginFlow(handler);
    const response = await handler(callbackRequest(state, cookie, "code=abc"));
    assert(response.status === 502, `expected 502, got ${response.status}`);
    const body = await response.text();
    assert(!body.includes("secret?"), "upstream body leaked");
    assert(!body.includes(CONFIG.clientSecret), "client secret leaked");
    assert((response.headers.get("set-cookie") ?? "").includes("Max-Age=0"), "clear cookie");
  }
});

Deno.test("callback preserves a path in WEBAPP_URL and appends the fragment", async () => {
  const handler = createHandler(
    { ...CONFIG, webappUrl: "https://app.example.test/demo?lang=zh" },
    {
      now: () => NOW,
      fetch: (() => Promise.resolve(new Response(JSON.stringify(TOKEN_RESPONSE)))) as typeof fetch,
    },
  );
  const { cookie, state } = await beginFlow(handler);
  const response = await handler(callbackRequest(state, cookie, "code=abc"));
  const location = new URL(response.headers.get("location") ?? "");
  assert(location.pathname === "/demo", "webapp path preserved");
  assert(location.search === "?lang=zh", "webapp query preserved");
  assert(location.hash.startsWith("#access_token="), "fragment appended");
});
