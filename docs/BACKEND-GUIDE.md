# LinkCraft Backend Guide

Read this once. After that, you know where everything lives.

## 1. What the backend is

- A NestJS API (TypeScript) with MongoDB through Mongoose.
- It owns all business rules. The frontend only shows data.
- Every route lives under `/api`. Auth uses httpOnly cookies, not headers.

## 2. Folder map

All paths are inside `backend/`.

```
src/
  main.ts            start the server
  app.setup.ts       helmet, cookies, /api prefix (shared with tests)
  app.module.ts      wires everything + global guards/pipe/filter
  seed.ts            demo data script
  common/            small shared tools
  config/            env checks
  health/            GET /api/health
  modules/           one folder per feature
contracts/src/       shared zod schemas + types (also used by frontend)
test/                e2e tests (real HTTP + real MongoDB)
```

### src/common

| File or folder | What it does | When you open it |
|---|---|---|
| `errors/rules.ts` | One-line error helpers | Writing any rule |
| `filters/all-exceptions.filter.ts` | Turns errors into standard JSON | Error shape looks wrong |
| `interceptors/response.interceptor.ts` | Wraps success in `{ success, data }` | Response shape looks wrong |
| `guards/same-origin.guard.ts` | Blocks cross-site writes (CSRF) | A POST is rejected as cross-site |
| `guards/jwt-auth.guard.ts` | Requires login unless `@Public()` | Route is 401 |
| `guards/roles.guard.ts` | Enforces `@Roles(...)` | Route is 403 for a role |
| `decorators/` | `@Public()`, `@Roles()`, `@CurrentUser()` | Opening or locking a route |
| `utils/query.util.ts` | Paging, slugs, id checks, search regex, duplicate-key check | Any list or lookup |
| `interfaces/` | Types for the logged-in user | Typing `@CurrentUser()` |

### src/config

- `config/env.validation.ts` checks `.env` with zod at startup. Open it when adding an env variable.

### src/modules

| Folder | Owns |
|---|---|
| `auth` | Sign-up, sign-in, sessions, cookies, passwords |
| `users` | The users collection (schema + repository). No controller. |
| `profiles` | Member and freelancer profiles |
| `orgs` | Company and organizer pages, verification |
| `listings` | Jobs, projects, collaborations |
| `applications` | Applying and the status machine |
| `events` | Events, staff roles, registrations |
| `engagement` | Saves, messages, dashboard counters |
| `admin` | Reports, verification queue, audit log |
| `domain` | Shared models, views, DTOs, notifications |
| `mail` | Sends email (or logs it when SMTP is off) |

### contracts, test, seed

| Where | What | When you open it |
|---|---|---|
| `contracts/src/domain/domain.ts` | Request schemas, enums, status rules | Add a field or a status |
| `contracts/src/auth/` | Auth schemas, roles, cookie names | Change sign-up or roles |
| `contracts/src/common/api-response.ts` | Success and error JSON types | Change response shape |
| `test/*.e2e-spec.ts` | Full-flow tests | Check how a flow behaves |
| `src/**/*.spec.ts` | Small unit tests | Check a guard or util |
| `src/seed.ts` | Demo accounts and data | Need local data |

## 3. The life of one request

Every request goes through the same pipeline. The order is set in `app.module.ts`.

```
Request
  → SameOriginGuard   (write calls must come from an allowed origin and send JSON)
  → ThrottlerGuard    (rate limit: 60 per minute; off in tests)
  → JwtAuthGuard      (reads the access cookie; skipped for @Public())
  → RolesGuard        (checks @Roles(...) against roles read from the database)
  → ZodValidationPipe (checks body/query against the shared zod schema)
  → Controller        (picks the service method)
  → Service           (rules + database)
  → ResponseInterceptor (wraps result as { success, data, timestamp })

If anything throws at any step:
  → AllExceptionsFilter → standard error JSON
```

### Tiny example: apply to a job

`POST /api/listings/:id/applications` with body `{ "note": "Hi", "links": [] }`

```
Browser sends cookie + JSON
  → same-origin ok → rate limit ok → logged in ok (no role needed)
  → zod checks the body (ApplyBodySchema)
  → ApplicationsController.applyToListing
  → ApplicationsService.applyToListing
      id is a valid ObjectId?          else 404
      listing exists, not removed?     else 404
      not your own listing?            else 403
      listing open, deadline not past? else 409 "closed"
      insert application (status "applied", first history row)
        → unique index (applicant + listing) blocks a second apply → 409
      notify the listing owner (bell)
  → applicationView() picks what the API may show
  → ResponseInterceptor: { success: true, data: {...}, timestamp }
```

Services return plain data. They never build the HTTP response themselves.

## 4. Error helpers and the error JSON

File: `src/common/errors/rules.ts`.

The condition always describes the GOOD state. If it is false, the error is thrown.

| Helper | HTTP | Use when | Example |
|---|---|---|---|
| `mustExist(value, msg)` | 404 | Thing was not found | `mustExist(role, "Role not found")` |
| `mustBeAllowed(cond, msg)` | 403 | Wrong owner or role | `mustBeAllowed(org, "Create your company page before posting")` |
| `mustBeValid(cond, msg)` | 400 | Request breaks a rule | event already ended |
| `mustBeFree(cond, msg)` | 409 | Clash with current state | duplicate, full, already decided |
| `orConflict(promise, msg)` | 409 | Wrap a write; a duplicate-key error becomes your message | `orConflict(model.create(...), "You have already applied")` |

Notes:

- `mustExist` also narrows the TypeScript type. After it, the value is not null.
- The database unique index is the real duplicate guard. `orConflict` only makes the message friendly.
- Services do not need try/catch just to report a rule.

### Standard success JSON

```json
{ "success": true, "data": { }, "timestamp": "..." }
```

### Standard error JSON

```json
{ "success": false, "statusCode": 409, "message": "You have already applied",
  "path": "/api/listings/abc/applications", "timestamp": "..." }
```

Validation errors also add an `errors` list of `{ path, message }`.

- 5xx errors always say "Internal server error" to the client. Details go to the server log.
- Types for both shapes: `contracts/src/common/api-response.ts`.

## 5. Modules, one by one

### auth

- Owns: accounts, sessions, cookies, passwords, email verification.
- Routes: `sign-up`, `verify-email`, `resend-verification`, `sign-in`, `refresh`, `sign-out`, `me`, `forgot-password`, `reset-password`, `change-password` (all under `/api/auth`).
- Key rules:
  - Sign-up creates an unverified account and emails a link. Verifying signs the user in.
  - One session row per device. Access and refresh tokens are httpOnly cookies.
  - Refresh rotates the token. Using an old refresh token again deletes the session (it was copied).
  - Unknown email on sign-in still does a fake password check, so timing leaks nothing.
  - Forgot-password always gives the same answer, so emails cannot be discovered.
  - Changing the password ends all other sessions.
- Open it for: login bugs, cookie settings, token lifetimes.

### users

- Owns the `users` collection via `users.repository.ts`. No routes. Secrets are left out unless asked for.

### profiles

- Owns: member and freelancer profile, public freelancer list.
- Routes: `profiles/me`, `me/roles` (add a role), `freelancers`, `freelancers/:slug`.
- Key rules:
  - A profile is created on first read (race-safe upsert).
  - Public list shows only freelancers who opted in and have a headline. No contact details.

### orgs

- Owns: company page and organizer page, plus the trust flow.
- Routes: `orgs/me` (get, create, update), `orgs/me/verification`, `companies/:slug`, `organizers/:slug`.
- Key rules:
  - One page per owner per kind (unique index).
  - Trust flow: `unverified → pending → verified`. Admin decides.
  - To ask for verification you need an about text and a website.

### listings

- Owns: jobs, projects, collaborations (one collection, one rule set).
- Routes: create, update, close (company only), `me/listings`, public search, public detail.
- Key rules:
  - Only a company with a company page can post.
  - Every write checks ownership. Not yours → 403.
  - Removed listings act as if they do not exist (404).
  - Applicant counts come from one aggregate query, not one query per listing.

### applications

- Owns: applying, the status machine, withdrawing.
- One machine serves three kinds: `application` (job or collaboration), `proposal` (project), `staff` (event role).
- Routes: apply to listing, apply to staff role, `me/applications`, `me/received-applications`, per-listing and per-event inboxes, `applications/:id/status`, `applications/:id/withdraw`.

Status machine (defined in `contracts/src/domain/domain.ts`):

```
applied         → shortlisted, in_conversation, hired, rejected
shortlisted     → in_conversation, hired, rejected
in_conversation → hired, rejected
hired, rejected, withdrawn → nothing (final)
```

Key rules:

| Rule | How |
|---|---|
| No duplicate apply | Unique index (applicant + listing, or applicant + event + role) |
| No self-apply | Owner id equals your id → 403 |
| Only the owner moves forward | Else 403 |
| Only the applicant withdraws | Allowed from applied, shortlisted, in_conversation |
| Final states never change | Transition table above → 409 |
| Two clicks at once | Update only matches if status is still what we read; loser gets 409 |
| Staff `hired` takes a slot | Atomic `$inc` on the role. If the status write then loses a race, the slot is given back. Full role → 409 |

Every change writes a `history` entry and notifies the other side.

### events

- Owns: events, staff roles inside events, registrations.
- Routes: create, update, publish, cancel (organizer only), `me/events`, `events/:id/registrations` (owner list), public list, public `events/:slug`, public register, `me/registrations`.
- Key rules:
  - Only an organizer with an organizer page can create events.
  - Staff roles can only be replaced while the event is a draft.
  - Public list shows published events from yesterday onward.
- Seat claim and waitlist:

```
register(email)
  → email already registered for this event? → 409
  → ONE atomic update: if registeredCount < capacity then +1
      matched   → status "registered"
      no match  → status "waitlist"
  → create registration row (unique index event + email)
      fails? → give the seat back, return 409 or the error
  → send email (failure is logged, never blocks)
```

- Why atomic: the 51st person on a 50-seat event cannot slip in when requests arrive together.
- Attendees need no account. Matching is by email.
- Note: the code does not move waitlist people up automatically when a seat opens.

### engagement

- Owns: saves, messages, dashboard counters.
- Routes: `saves` (post, delete), `me/keys`, `me/saves`, `me/threads`, `applications/:id/messages`, `me/notifications`, `me/notifications/read`, `me/overview`.
- Key rules:
  - Messages exist only inside an application. Only the applicant and the owner can read or write.
  - Saves are unique per user and target (listing, event, freelancer).
  - `me/keys` is a compact list of what you already applied to or saved, so every card shows its state from one request.
  - Threads and counters use aggregates and parallel queries.

### admin

- Owns: reports, verification queue, moderation, audit log.
- Routes: `reports` (any logged-in user files a report), and under `admin/`: `overview`, `verifications`, `orgs/:id/verify|reject`, `reports`, `reports/:id/resolve`, `listings/:id/remove`, `audit`, `users`, `orgs`, `listings`.
- Key rules:
  - Admin routes need the `admin` role.
  - Reports must point at a real item.
  - Only `pending` orgs can be decided.
  - "Remove" hides content, it does not delete it.
  - Every admin write is saved in the audit log.

### domain and notifications

- `domain` is a global module. It registers every collection once, so feature modules inject models without re-importing.

| File | What it does | When you open it |
|---|---|---|
| `models.ts` | Mongoose schemas and indexes | Add a database field or index |
| `views.ts` | Maps database docs to API shapes. The only place that decides what is exposed. | A field leaks or is missing in the response |
| `dto.ts` | Request classes built from the shared zod schemas | New request schema |
| `notifications.service.ts` | In-app bell alerts, optional email | Change an alert |
| `domain.module.ts` | Registers models | New collection |

- Key rule: indexes ARE business rules. The unique ones stop duplicate applications, registrations, saves and reports.
- Notifications never roll back the action. A failed alert is logged and ignored.

### mail

- `mail.service.ts` sends SMTP email. No `SMTP_HOST` means it only logs the message (fine locally). Production requires SMTP.

## 6. Shared contracts package

- Location: `backend/contracts` (package name `@linkcraft/contracts`).
- It holds zod schemas, enums, types and status rules.
- Backend and frontend validate with the SAME schema. One change fixes both sides.
- The frontend has its own copy at `frontend/contracts`. It is not a link. You must copy it after a change.

After you change anything in `backend/contracts/src`:

```bash
# 1. rebuild in the backend
cd backend
npm run build:contracts

# 2. copy the source to the frontend and rebuild there
cp -R contracts/src/. ../frontend/contracts/src/
cd ../frontend
npm run build:contracts
```

## 7. How to run

### Setup and dev

```bash
cd backend
cp .env.example .env   # set two different JWT secrets, 32+ chars
docker compose up -d   # MongoDB 7
npm install            # also builds contracts
```

```bash
npm run dev         # API on http://localhost:4000/api
npm run typecheck   # types only
```

Health check: `GET /api/health`.

### Seed demo data

```bash
npm run seed
```

- Builds the app, then fills the database.
- It refuses to run if users already exist. Drop the database first to re-seed.
- Every account uses the password `Demo@12345`.

Accounts (all roles include member where noted):

- `admin@linkcraft.dev` (admin)
- `member@linkcraft.dev` (member)
- `company@linkcraft.dev` (company)
- `organizer@linkcraft.dev` (organizer)
- `ananya@linkcraft.dev`, `rohan@`, `meera@`, `kabir@` (freelancers)

### Unit tests

`npm test` runs `src/**/*.spec.ts` (guards, token util, env). No database needed.

### E2E tests

```bash
npm run test:e2e
```

- Needs MongoDB running (`docker compose up -d`).
- Each file uses its own test database (names like `linkcraft_e2e`), so your dev data is safe.
- Runs one file at a time (`--runInBand`).
- They use the same `setupApp()` as production, so middleware is the same.

## 8. Where do I change X?

### Add a field to an existing thing

Example: add `portfolioUrl` to a listing.

```
1. contracts/src/domain/domain.ts   add to the zod schema (create + update share fields)
2. src/modules/domain/models.ts     add to the Mongoose schema
3. src/modules/domain/views.ts      add to the view so the API returns it
4. contracts view type              add to the type the view returns (contracts/src/domain/domain.ts)
5. rebuild + copy contracts         (section 6)
6. frontend form + display
```

### Add an endpoint

```
1. contracts/src/domain/domain.ts   body/query schema (if it takes input)
2. src/modules/domain/dto.ts        make a DTO class from the schema
3. the module's *.service.ts        write the method (rules + database)
4. the module's *.controller.ts     add the route; add @Roles(...) or @Public() if needed
5. add a test in test/domain.e2e-spec.ts
```

Routes default to "logged in, any role". `@Public()` opens one. `@Roles("x")` limits it.

### Add a rule

- Pick the helper by the error you want (section 4). Put it in the service before any write.
- Duplicate protection? Add a unique index in `models.ts`, then wrap the write in `orConflict`.
- Race risk (two users at once)? Make the write conditional or atomic, like the status change and seat claim do.
- Rule shared with the frontend (a status table, a limit)? Put it in `contracts`.
