# LinkCraft Backend

NestJS 11 + MongoDB API for LinkCraft. The web app lives in the sibling `frontend` folder, and proxies `/api/*` to this server.

## Run

```bash
docker compose up -d
cp .env.example .env
npm install
npm run dev
```

Set `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET` (32+ characters each) in `.env`. They must differ from each other. `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` and `GOOGLE_CALLBACK_URL` are required too: the example values let the API start, and Google sign-in works once you put in real credentials. The API listens on `http://localhost:4000/api`.

| Script | Does |
| --- | --- |
| `npm run dev` | Start with watch |
| `npm run build` / `npm start` | Production build and run |
| `npm run seed` | Demo accounts and listings (only on an empty database) |
| `npm run typecheck` | Type check |
| `npm test` | Unit tests |
| `npm run test:e2e` | End-to-end tests (needs MongoDB) |

## Shared contracts

`contracts/` holds the zod schemas and types shared with the `frontend` folder (`@linkcraft/contracts`). It builds on `npm install`. This folder is the source of truth: after you change it, copy `contracts/` into `frontend/contracts/` and run `npm run build:contracts` there.

## Web app settings

Set `FRONTEND_URL` to the web app's URL (default `http://localhost:3000`). It is the one place to change it: email links, the Google sign-in redirect and the allowed origins all use it. `ALLOWED_ORIGINS` only lists extra origins.

## Auth, routes and production notes

Base URL `http://localhost:4000/api`. The web app proxies `/api/*` to it (`API_ORIGIN`), so the browser talks to one origin. Authentication is cookie-only: the API reads the access token from the `lc_access` cookie and does not accept an `Authorization: Bearer` header, and no token is ever returned in a response body or stored in localStorage. Sessions live in httpOnly cookies: `lc_access` (15 min), `lc_refresh` (path `/api/auth`, rotated on every refresh, 30 days with "Keep me signed in", otherwise until the browser closes) and `lc_session` (a non-secret flag the UI reads). Each device has its own row in `sessions`. Writes must be JSON and come from an allowed origin (`ALLOWED_ORIGINS`). Every success is `{ success, data, timestamp }`; every error is `{ success: false, statusCode, message, errors?, path, timestamp }`.

| Route | Auth | Purpose |
| --- | --- | --- |
| `POST /auth/sign-up` | public | Create account with `name`, `email`, `password`, `roles[]` |
| `POST /auth/verify-email` | public | Verify email with 6-digit OTP |
| `POST /auth/resend-verification` | public | Send a new verification link |
| `POST /auth/sign-in` | public | Returns the user and sets the session cookies; `remember` keeps it for 30 days |
| `POST /auth/refresh` | refresh cookie | Rotate the session cookies |
| `POST /auth/sign-out` | refresh cookie | End this device's session and clear cookies |
| `GET /auth/me` | cookie | Current user |
| `POST /auth/forgot-password`, `POST /auth/reset-password` | public | Password reset by emailed link; signs out every device |
| `POST /auth/change-password` | cookie | Change password; signs out the other devices |
| `GET /health` | public | API and database status |

Roles: `member`, `freelancer`, `company`, `organizer` (chosen at sign-up) and `admin` (set in the database only).

## Production notes

### Request path and rate limiting

```
Browser -> edge proxy (TLS) -> Next.js (rewrites /api/*) -> NestJS
```

Next's rewrite does not add the visitor's address to `X-Forwarded-For`. It only fills the header when it is missing and passes on whatever the client sent. NestJS therefore sees the browser's address only if something in front of Next wrote it, and a client can fake the header if nothing does. `TRUST_PROXY` tells Express which hops to believe. Express reads `X-Forwarded-For` from the right and stops at the first address it does not trust, so entries a client puts on the left are ignored.

| `TRUST_PROXY` | Rate limiter sees | Use for |
| --- | --- | --- |
| `false` (default) | The address of whatever connects to NestJS (Next) | Local development. In production this makes every visitor share one bucket, so 10 failed logins from anyone lock everyone out |
| `loopback` | The client address from `X-Forwarded-For`, when Next runs on the same host as NestJS | Single server |
| An address or CIDR list, for example `172.18.0.0/16` | The same, when Next runs in another container or host | Docker or separate hosts: list only the Next network |
| A number | Counts hops from NestJS | Avoid. It also trusts a client that reaches NestJS directly |
| `true` | Not accepted: the app refuses to start | |

Requirements for production:

- An edge proxy (nginx, Caddy, a load balancer or a CDN) must terminate TLS in front of Next and set `X-Forwarded-For` to the real client address. nginx: `proxy_set_header X-Forwarded-For $remote_addr;`. Appending with `$proxy_add_x_forwarded_for` is also safe, because only the rightmost untrusted entry is used. Without the edge proxy, Next is exposed directly and clients choose their own address.
- NestJS must be reachable only from Next (same host, private network or firewall). Port 4000 must not be public, or a client could skip the proxy and send its own header.
- Set `TRUST_PROXY` to the address Next connects from, as in the table. Check it after deploying: send 11 bad sign-ins with different `X-Forwarded-For` values and expect a 429 on the 11th.

### Allowed origins

Writes (`POST`, `PUT`, `PATCH`, `DELETE`) must be JSON, and a request that carries an `Origin` header must match `ALLOWED_ORIGINS`: a comma-separated list of bare origins (scheme, host, port; no path, no `*`). The origin of `FRONTEND_URL` is always included. Production refuses any origin that is not `https`. For development, list `http://localhost:3000` and `http://127.0.0.1:3000` if you open the site on both. Requests with no `Origin` (curl, server to server) pass; browsers send one on cross-site writes, and the cookies are `SameSite=Lax` as a second layer.

### Sessions and browsers

- Without "Keep me signed in", the three cookies have no expiry, so the browser drops them when it closes. Chrome with "Continue where you left off" and the session-restore options in Firefox and Safari bring session cookies back, so a user can still be signed in after reopening the browser. The server cannot change that: on a shared computer, use Log out.
- The server ends such a session after `JWT_REFRESH_TTL_SECONDS` (7 days) anyway. With "Keep me signed in" it lasts `JWT_REFRESH_REMEMBER_TTL_SECONDS` (30 days), and every refresh renews the window.
- Each authenticated request reads the user and the session row from MongoDB. There is no token cache and no Redis, so Log out and "sign out other devices" take effect on the next request.
