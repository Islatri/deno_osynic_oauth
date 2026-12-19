import type { Config } from "./config.ts";

export interface AppDependencies {
  fetch?: typeof fetch;
  now?: () => number;
  randomBytes?: (length: number) => Uint8Array;
}

const STATE_COOKIE = "osynic_oauth_state";
const STATE_TTL_MS = 10 * 60 * 1000;
const STATE_CLOCK_SKEW_MS = 60 * 1000;
const TOKEN_ENDPOINT = "https://osu.ppy.sh/oauth/token";
const AUTHORIZE_ENDPOINT = "https://osu.ppy.sh/oauth/authorize";

const encoder = new TextEncoder();

const BASE_HEADERS = {
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
} as const;

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
} as const;

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) {
    return false;
  }
  let difference = 0;
  for (let index = 0; index < a.length; index++) {
    difference |= a.charCodeAt(index) ^ b.charCodeAt(index);
  }
  return difference === 0;
}

async function signStatePayload(payload: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(payload));
  return toBase64Url(new Uint8Array(signature));
}

async function createState(
  secret: string,
  now: number,
  randomBytes: (length: number) => Uint8Array,
): Promise<string> {
  const nonce = toBase64Url(randomBytes(32));
  const payload = `${nonce}.${now}`;
  const signature = await signStatePayload(payload, secret);
  return `${payload}.${signature}`;
}

async function verifyState(
  cookieValue: string,
  queryState: string,
  secret: string,
  now: number,
): Promise<boolean> {
  const parts = cookieValue.split(".");
  if (parts.length !== 3) {
    return false;
  }
  const [nonce, issuedAtRaw, signature] = parts;
  if (!/^\d+$/.test(issuedAtRaw) || !nonce || !signature) {
    return false;
  }
  const issuedAt = Number.parseInt(issuedAtRaw, 10);
  if (
    !Number.isSafeInteger(issuedAt) || issuedAt > now + STATE_CLOCK_SKEW_MS ||
    now - issuedAt > STATE_TTL_MS
  ) {
    return false;
  }
  const expected = await signStatePayload(`${nonce}.${issuedAtRaw}`, secret);
  return timingSafeEqual(signature, expected) && timingSafeEqual(nonce, queryState);
}

function readCookie(req: Request, name: string): string | null {
  const header = req.headers.get("cookie");
  if (!header) {
    return null;
  }
  for (const part of header.split(";")) {
    const separator = part.indexOf("=");
    if (separator === -1) {
      continue;
    }
    if (part.slice(0, separator).trim() === name) {
      return part.slice(separator + 1).trim();
    }
  }
  return null;
}

function stateCookieHeader(value: string, maxAge: number, secure: boolean): string {
  const attributes = [
    `${STATE_COOKIE}=${value}`,
    "Path=/callback",
    `Max-Age=${maxAge}`,
    "HttpOnly",
    "SameSite=Lax",
  ];
  if (secure) {
    attributes.push("Secure");
  }
  return attributes.join("; ");
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function textResponse(
  body: string,
  status: number,
  extraHeaders: Record<string, string> = {},
): Response {
  return new Response(body, {
    status,
    headers: {
      ...BASE_HEADERS,
      "Content-Type": "text/plain; charset=utf-8",
      ...extraHeaders,
    },
  });
}

function redirectResponse(location: string, extraHeaders: Record<string, string> = {}): Response {
  return new Response(null, {
    status: 302,
    headers: {
      ...BASE_HEADERS,
      Location: location,
      ...extraHeaders,
    },
  });
}

function renderHomePage(config: Config): string {
  const clientId = escapeHtml(config.clientId);
  const redirectUri = escapeHtml(config.redirectUri);
  const webappUrl = escapeHtml(config.webappUrl);
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Osynic osu! OAuth Server</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      background: #1a1a2e;
      color: #f0f0f0;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "Microsoft YaHei", sans-serif;
    }
    .container {
      width: min(900px, calc(100% - 32px));
      margin: 48px auto;
      padding: 40px;
      background: #16213e;
      border: 1px solid rgba(255, 105, 180, 0.4);
      box-shadow: 0 4px 16px rgba(0, 0, 0, 0.4);
    }
    .title { display: flex; align-items: center; gap: 14px; }
    .logo {
      display: grid;
      place-items: center;
      width: 48px;
      height: 48px;
      background: #ff69b4;
      color: white;
      font-size: 26px;
      flex: none;
    }
    h1 { margin: 0; color: #ff69b4; font-size: clamp(1.8rem, 5vw, 2.5rem); }
    h2 { margin: 30px 0 14px; color: #ff69b4; font-size: 1.15rem; letter-spacing: 0.04em; }
    .subtitle {
      margin: 18px 0 22px;
      padding-bottom: 14px;
      color: #ff69b4;
      border-bottom: 1px solid rgba(255, 105, 180, 0.3);
      font-weight: 600;
    }
    p, li { color: #d0d0d0; line-height: 1.7; }
    a { color: #ff69b4; font-weight: 600; text-decoration: none; }
    a:hover { color: #ff1493; text-decoration: underline; }
    .panel {
      margin: 16px 0;
      padding: 18px 20px;
      background: rgba(255, 105, 180, 0.07);
      border: 1px solid rgba(255, 105, 180, 0.3);
    }
    .panel p { margin: 6px 0; overflow-wrap: anywhere; }
    code {
      padding: 3px 7px;
      color: #ff8cc6;
      background: rgba(255, 105, 180, 0.12);
      border: 1px solid rgba(255, 105, 180, 0.25);
      font-family: "Courier New", monospace;
      font-size: 0.9em;
    }
    ol { margin: 0 0 22px; padding-left: 22px; }
    .button {
      display: inline-block;
      padding: 13px 34px;
      color: white;
      background: #ff69b4;
      font-weight: 700;
      letter-spacing: 0.03em;
    }
    .button:hover { color: white; background: #ff1493; text-decoration: none; }
    .endpoint { padding: 9px 0; border-bottom: 1px solid rgba(255, 105, 180, 0.12); }
    .endpoint:last-child { border-bottom: 0; }
    .endpoint span { color: #b0b0c0; }
    @media (max-width: 600px) {
      .container { margin: 24px auto; padding: 24px; }
      .button { display: block; text-align: center; }
    }
  </style>
</head>
<body>
  <main class="container">
    <div class="title"><div class="logo">♪</div><h1>Osynic osu!</h1></div>
    <div class="subtitle">OAuth 2.0 认证服务</div>
    <p>为 osu! 应用提供 OAuth 授权码交换服务。客户端密钥仅保存在服务端环境变量中。</p>
    <p>Git 仓库：<a href="https://github.com/Islatri/deno_osynic_oauth">github.com/Islatri/deno_osynic_oauth</a></p>
    <section class="panel">
      <h2>系统配置</h2>
      <p><strong>Client ID:</strong> <code>${clientId}</code></p>
      <p><strong>回调地址:</strong> <code>${redirectUri}</code></p>
      <p><strong>应用地址:</strong> <code>${webappUrl}</code></p>
    </section>
    <h2>快速开始</h2>
    <ol>
      <li>点击下方按钮开始认证，服务会生成一次性 state 并写入 HttpOnly Cookie。</li>
      <li>在 osu! 官网登录并授权应用。</li>
      <li>回调校验 state 后交换 token，再通过 URL Fragment 返回应用地址。</li>
    </ol>
    <a class="button" href="/auth">♪ 启动认证流程 ♪</a>
    <h2>API 端点</h2>
    <div class="panel">
      <div class="endpoint"><code>GET /</code> <span>- 欢迎页面</span></div>
      <div class="endpoint"><code>GET /auth</code> <span>- 生成 state 并重定向至 osu! 授权页</span></div>
      <div class="endpoint"><code>GET /callback</code> <span>- 校验 state、交换 token 并重定向回应用</span></div>
    </div>
  </main>
</body>
</html>`;
}

async function parseTokenResponse(response: Response): Promise<Record<string, unknown> | null> {
  try {
    const payload: unknown = await response.json();
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      return null;
    }
    return payload as Record<string, unknown>;
  } catch {
    return null;
  }
}

export function createHandler(
  config: Config,
  dependencies: AppDependencies = {},
): (req: Request) => Promise<Response> {
  const fetchImpl = dependencies.fetch ?? fetch;
  const now = dependencies.now ?? (() => Date.now());
  const randomBytes = dependencies.randomBytes ??
    ((length: number) => crypto.getRandomValues(new Uint8Array(length)));
  const redirectUrl = new URL(config.redirectUri);
  const secureCookie = redirectUrl.protocol === "https:";
  const clearStateCookie = stateCookieHeader("", 0, secureCookie);

  return async function handler(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const path = url.pathname;
    const isRead = req.method === "GET" || req.method === "HEAD";

    if (req.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: { ...BASE_HEADERS, ...CORS_HEADERS } });
    }

    if (path === "/") {
      if (!isRead) {
        return textResponse("405 - Method Not Allowed", 405, { Allow: "GET, HEAD, OPTIONS" });
      }
      return new Response(renderHomePage(config), {
        headers: {
          ...BASE_HEADERS,
          ...CORS_HEADERS,
          "Content-Type": "text/html; charset=utf-8",
        },
      });
    }

    if (path === "/auth") {
      if (!isRead) {
        return textResponse("405 - Method Not Allowed", 405, { Allow: "GET, HEAD, OPTIONS" });
      }
      const stateCookie = await createState(config.clientSecret, now(), randomBytes);
      const state = stateCookie.split(".")[0];
      const authUrl = new URL(AUTHORIZE_ENDPOINT);
      authUrl.searchParams.set("client_id", config.clientId);
      authUrl.searchParams.set("redirect_uri", config.redirectUri);
      authUrl.searchParams.set("response_type", "code");
      authUrl.searchParams.set("scope", "public identify");
      authUrl.searchParams.set("state", state);
      console.info("OAuth authorization started");
      return redirectResponse(authUrl.toString(), {
        "Set-Cookie": stateCookieHeader(stateCookie, STATE_TTL_MS / 1000, secureCookie),
      });
    }

    if (path === "/callback") {
      if (!isRead) {
        return textResponse("405 - Method Not Allowed", 405, { Allow: "GET, HEAD, OPTIONS" });
      }

      const cookieState = readCookie(req, STATE_COOKIE);
      const queryState = url.searchParams.get("state") ?? "";
      const stateIsValid = cookieState !== null && queryState.length > 0 &&
        await verifyState(cookieState, queryState, config.clientSecret, now());
      if (!stateIsValid) {
        console.warn("OAuth callback rejected: missing or invalid state");
        return textResponse("无效或已过期的 OAuth state，请返回应用重新发起认证。", 400, {
          "Set-Cookie": clearStateCookie,
        });
      }

      const providerError = url.searchParams.get("error");
      if (providerError) {
        const safeCode = /^[a-z0-9_]{1,64}$/i.test(providerError) ? providerError : "unknown";
        console.warn(`OAuth provider returned an error: ${safeCode}`);
        return textResponse("osu! 授权未完成，请返回应用重试。", 400, {
          "Set-Cookie": clearStateCookie,
        });
      }

      const code = url.searchParams.get("code");
      if (!code) {
        console.warn("OAuth callback rejected: missing authorization code");
        return textResponse("缺少授权码，请返回应用重新发起认证。", 400, {
          "Set-Cookie": clearStateCookie,
        });
      }

      const requestBody = new URLSearchParams({
        client_id: config.clientId,
        client_secret: config.clientSecret,
        code,
        grant_type: "authorization_code",
        redirect_uri: config.redirectUri,
      });

      let tokenResponse: Response;
      try {
        tokenResponse = await fetchImpl(TOKEN_ENDPOINT, {
          method: "POST",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/x-www-form-urlencoded",
          },
          body: requestBody,
        });
      } catch (error) {
        console.error(
          "OAuth token exchange request failed:",
          error instanceof Error ? error.name : "unknown error",
        );
        return textResponse("无法连接 osu! 认证服务，请稍后重试。", 502, {
          "Set-Cookie": clearStateCookie,
        });
      }

      if (!tokenResponse.ok) {
        await tokenResponse.body?.cancel();
        console.error(`OAuth token exchange failed with status ${tokenResponse.status}`);
        return textResponse("osu! 拒绝了授权码交换，请返回应用重新发起认证。", 502, {
          "Set-Cookie": clearStateCookie,
        });
      }

      const tokenData = await parseTokenResponse(tokenResponse);
      const accessToken = typeof tokenData?.access_token === "string" ? tokenData.access_token : "";
      const tokenType = typeof tokenData?.token_type === "string" ? tokenData.token_type : "";
      const expiresIn = typeof tokenData?.expires_in === "number" ||
          typeof tokenData?.expires_in === "string"
        ? Number(tokenData.expires_in)
        : Number.NaN;
      if (
        !accessToken || !tokenType || !Number.isInteger(expiresIn) || expiresIn <= 0
      ) {
        console.error("OAuth token endpoint returned an invalid payload");
        return textResponse("osu! 返回了无效的 token 响应，请稍后重试。", 502, {
          "Set-Cookie": clearStateCookie,
        });
      }

      const fragment = new URLSearchParams({
        access_token: accessToken,
        expires_in: String(expiresIn),
        token_type: tokenType,
      });
      if (typeof tokenData?.refresh_token === "string" && tokenData.refresh_token) {
        fragment.set("refresh_token", tokenData.refresh_token);
      }
      const target = new URL(config.webappUrl);
      target.hash = fragment.toString();
      console.info("OAuth token exchange succeeded");
      return redirectResponse(target.toString(), { "Set-Cookie": clearStateCookie });
    }

    return textResponse("404 - Not Found", 404);
  };
}
