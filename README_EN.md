# osu! OAuth Server (Deno)

English | [中文](./README.md)

A small osu! OAuth 2.0 authorization-code exchange service built only on native Deno Web APIs (`Deno.serve`, Web Crypto, and `fetch`). The client secret is read from server-side environment variables and is never stored in the repository or written to logs.

- Production URL: <https://osynic-oauth.hakochest.deno.net>
- Deno Deploy application: `hakochest/osynic-oauth`
- Companion frontend: <https://osynic-osuapi.hakochest.deno.net/>

## Authentication flow

1. `GET /auth` creates a random state, stores it in an HMAC-SHA256-signed `HttpOnly`, `SameSite=Lax` cookie valid for 10 minutes, and redirects to osu!.
2. osu! redirects back to `GET /callback?code=...&state=...`.
3. The server verifies that the query state matches the signed, unexpired cookie, then exchanges the code using the server-side Client Secret.
4. On success it redirects to `WEBAPP_URL#access_token=...&refresh_token=...&expires_in=...&token_type=...`. Tokens stay in the URL fragment, never in the query string or logs.

## Endpoints

| Endpoint | Behavior |
|----------|----------|
| `GET /`, `HEAD /` | Service overview and non-sensitive configuration, `200` |
| `GET /auth`, `HEAD /auth` | Sets the state cookie and `302` redirects to osu! |
| `GET /callback` | Validates state, exchanges the code, and `302` redirects to `WEBAPP_URL` with a token fragment. Invalid/expired state, missing code, or an osu! error returns `400`; upstream token exchange failures return `502` |
| Unknown path | `404` (no SPA fallback to the welcome page) |
| Methods other than GET/HEAD/OPTIONS | `405` |

## Environment variables

| Variable | Required | Description |
|----------|----------|-------------|
| `OSU_CLIENT_ID` | Yes | Positive integer Client ID of the osu! OAuth application |
| `OSU_CLIENT_SECRET` | Yes | osu! Client Secret; keep it secret. Example placeholders are rejected |
| `REDIRECT_URI` | Yes | Must point to `/callback` with no query string or fragment; HTTPS is required outside localhost |
| `WEBAPP_URL` | Yes | Frontend URL used after successful OAuth; must not contain a fragment; HTTPS is required outside localhost |
| `PORT` | No | Local listening port, default `4000`; Deno Deploy supplies the listening address itself |

Local development may use `http://localhost:4000/callback` and `http://localhost:5173`. Production example:

```env
OSU_CLIENT_ID=<osu! application Client ID>
OSU_CLIENT_SECRET=<osu! application Client Secret>
REDIRECT_URI=https://osynic-oauth.hakochest.deno.net/callback
WEBAPP_URL=https://osynic-osuapi.hakochest.deno.net/
```

Create credentials at [osu! OAuth Settings](https://osu.ppy.sh/home/account/edit#oauth) and register the production `REDIRECT_URI` in that application's Redirect URI list.

## Local development

```bash
cp .env.example .env
# Edit .env with real osu! application credentials
deno task start
```

Open `http://localhost:4000`. Other tasks:

```bash
deno task dev     # watch mode
deno task check   # type check
deno task lint    # lint
deno task test    # offline unit tests
deno task fmt     # format TypeScript and deno.json
```

Do not leave `OSU_CLIENT_ID=your_client_id` or `OSU_CLIENT_SECRET=clientsecret` in `.env`; startup fails with an explicit configuration error.

## Deployment

The new Deno Deploy GitHub integration builds and deploys `Islatri/deno_osynic_oauth` from `main`. Platform configuration:

- Runtime mode: `dynamic`
- Entrypoint: `main.ts`
- Install / build command: empty (no third-party dependencies and no build step)
- Region: `global`
- `deploy.org` / `deploy.app` in `deno.json`: `hakochest` / `osynic-oauth`

`.github/workflows/ci.yml` only runs formatting, type checking, linting, and unit tests; it does not publish production. After a merge to `main`, the platform integration creates the new Production revision.

Environment variables live on the platform application, not in `deno.json`. They can be configured with the CLI (confirm `--org` and `--app` before running):

```bash
deno deploy env add --org hakochest --app osynic-oauth OSU_CLIENT_ID "<client-id>"
deno deploy env add --org hakochest --app osynic-oauth OSU_CLIENT_SECRET "<client-secret>" --secret
deno deploy env add --org hakochest --app osynic-oauth REDIRECT_URI "https://osynic-oauth.hakochest.deno.net/callback"
deno deploy env add --org hakochest --app osynic-oauth WEBAPP_URL "https://osynic-osuapi.hakochest.deno.net/"
```

Inspect platform state:

```bash
deno deploy apps get --org hakochest --app osynic-oauth --json --non-interactive
deno deploy deployments list --org hakochest --app osynic-oauth --limit 5 --json --non-interactive
deno deploy logs --org hakochest --app osynic-oauth --once --json --non-interactive
```

> Some `deno deploy` CLI commands rewrite the repository's `deno.json`. Check `git diff -- deno.json` after deploy operations and never commit the wrong application target.

## Security notes

- Never commit `.env`; keep the Client Secret in a Deno Deploy encrypted secret.
- Classic `deployctl`, `serve.js`, and remote `deno.land/std` imports are no longer used.
- State is checked against a signed, HttpOnly cookie. Missing, mismatched, tampered, or older-than-10-minutes state is rejected.
- Upstream error bodies are not reflected to callers, and logs never contain the Client Secret, full token request body, or token.
- Responses include `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`, and `X-Frame-Options: DENY`.
- A complete OAuth round trip still requires registering the new Redirect URI in the osu! application and one real user authorization; token exchange cannot be claimed as verified live without a real authorization code.

## Lifecycle

Deno Deploy has announced that the current platform will be sunset in **April 2027**. This implementation only uses standard Deno Web APIs and has no Deno Deploy-specific storage or runtime dependency. Re-evaluate hosting before the sunset and migrate using the same environment variables.

## License

MIT
