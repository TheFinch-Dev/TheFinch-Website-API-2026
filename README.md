# TheFinch API

Node.js 24 TypeScript API, Better Auth session owner, and authoritative Prisma schema/migration history. The Admin remains a separate Next.js application and preserves its same-origin `/api/*` browser contract by proxying to this service.

## Source layout

- `src/app/` owns the HTTP server, central router, and existing authentication and administration routes.
- `src/features/blog-posts/` owns Blog routing, services, validation, rendering, media, and messages.
- `src/lib/` contains shared authentication, database, permissions, HTTP and CMS utilities.
- `prisma/` owns the schema and migration history; `tests/` exercises the API contracts.

## Local setup

1. Install Node.js 24 and MySQL 9.1.0 locally.
2. Create a dedicated database and least-privilege account. Do not use root.
3. Copy `.env.example` to `.env` and set `DATABASE_URL`, a random `AUTH_SECRET` of at least 32 characters, and `AUTH_URL` to the Admin origin. Never commit `.env`.
4. From this repository run:

```powershell
npm ci
npm run db:generate
npm run db:deploy
npm run db:check
npm run build
```

Run the API and local mail catcher in separate terminals:

```powershell
npm run inbox
```

```powershell
npm run dev
```

Invitation and password-reset messages are captured at `http://127.0.0.1:1080` and are not delivered to external mailboxes.

### Development-only account setup

Use `yopmail.com` addresses only for development test users. `SEED_SUPER_ADMIN_EMAIL`
defaults to `sarojfinch@yopmail.com` for local development; `npm run seed:super-admin`
ensures that account has only the Super Admin role without setting or printing a
password. Change `SEED_SUPER_ADMIN_EMAIL` to a private address before going live.
If the account has no password, the setup invitation uses the existing invite flow;
in development, the one-time setup link is printed without other account data.

The local API binds to `127.0.0.1:4000`. The Admin's `API_URL` must point to `http://127.0.0.1:4000`; both services must use the same `AUTH_URL`. `AUTH_SECRET` is API-only and must not be copied to Admin. The Admin origin stays the browser-facing authentication origin; the API issues and validates the existing Better Auth database sessions.

## Build and verification

`npm run build` generates the Prisma client and compiles `src/` into `dist/`. `npm start` runs `dist/app/index.js`; the generated output is not committed. An older `.api-build/` directory, if present, is not used by the current start command.


```powershell
npm run lint
npm run typecheck
npm test
npm run build
npm start
```

`npm run db:deploy` is the only supported migration command. It validates existing history and applies forward migrations; do not reset or rewrite applied migrations. See `SECURITY.md` for the auth, permissions, data handling and release requirements.

Protected API routes validate the current database session, active user state, direct role/action permissions and record ownership on every request. Authenticated responses are private/no-store. Admin credentials are never accepted as authority from request bodies.

The database integration suite is destructive to its configured database: copy `.env.test.example` to `.env.test`, use a dedicated local database whose name ends in `_test`, apply the migrations there, start the local inbox with `npm run inbox`, then run `npm run test:integration`. Never point it at development or production data.

Previous local verification after the API source reorganization passed lint, type-check, five unit tests, 62 integration tests and the API production build. A built Admin-to-API smoke test covered Blog listing, detail, draft saving and publication using local test content. These are historical results; rerun the release checks against the intended artifacts.

An earlier dependency audit reported GHSA-7589-6fvf-x4pw through `prisma@7.10.1` → `@prisma/config` → `effect`. The reported automatic fix required a breaking Prisma downgrade, which was not applied. Audit results and reachability can change; review the installed dependency graph and advisory before production release.

## Blog lifecycle and media

Editors can save incomplete drafts; publication requires the existing validation and publisher permission. Trash removes a post from public access and cancels its schedule; Restore returns it to draft. Scheduling stores a private snapshot of the saved draft. Later edits cancel the schedule, and the API rechecks the publisher's permissions when processing it. The API checks due posts on startup and approximately every 15 seconds while running, so processing resumes after a restart.

Uploads use API-owned local storage by default and the existing published-snapshot access check. The optional S3 backend stores new uploads in a private bucket; existing local uploads remain readable. Configure `BLOG_MEDIA_BACKEND=s3`, `BLOG_S3_BUCKET` and `BLOG_S3_REGION`, and grant the runtime identity the required access to the `blog-uploads/` prefix. Use the AWS SDK credential provider chain, never commit credentials, and keep bucket public access blocked. This storage option has only been tested with a local fake client; actual AWS bucket access, migration of existing uploads and a full WordPress import remain unverified. Validated external HTTPS image links are supported without an API-side fetch. The frontend repository contains the Blog lifecycle handoff, WordPress migration plan and field audit.

## Read-only WordPress inventory

`scripts/audit-wordpress-blog.mjs` reads a supplied SQL export without executing it or importing posts. It prints aggregate counts for published posts and their metadata. The optional conversion dry run uses the existing converter in memory; it does not write imported content or establish content parity.

```powershell
node --env-file=.env --import tsx scripts/audit-wordpress-blog.mjs '<path-to-export.sql>' --check-conversion
```

Keep SQL exports, backup archives, credentials and generated reports outside Git. Review unsupported content and media mappings before any import or publication.
