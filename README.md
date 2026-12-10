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

The local API binds to `127.0.0.1:4000`. The Admin's `API_URL` must point to `http://127.0.0.1:4000`; both services must use the same `AUTH_URL`. `AUTH_SECRET` is API-only and must not be copied to Admin. The Admin origin stays the browser-facing authentication origin; the API issues and validates the existing Better Auth database sessions.

## Build and verification

```powershell
npm run lint
npm run typecheck
npm test
npm run build
npm start
```

`npm run db:deploy` is the only supported migration command. It validates existing history and applies forward migrations; do not reset or rewrite applied migrations. See `SECURITY.md` for the auth, permissions, data handling and release requirements.

Protected API routes validate the current database session, active user state, direct role/action permissions and record ownership on every request. Authenticated responses are private/no-store. Admin credentials are never accepted as authority from request bodies.

The database integration suite is destructive to its configured database: copy `.env.test.example` to `.env.test`, use a dedicated local database whose name ends in `_test`, apply the migrations there, then run `npm run test:integration`. Never point it at development or production data.

Current local verification: lint, type-check, unit tests (2), production build, and the MySQL 9.1.0 connection/schema check passed. The dedicated `_test` integration suite passed 56/56. The isolated Admin-to-API browser flow verified invitation-based setup, sign-in, Blog listing, draft save/reload, and private full-page preview.

`npm audit --omit=dev` currently reports three high findings for GHSA-7589-6fvf-x4pw through `prisma@7.10.1` → `@prisma/config` → `effect`. The suggested automatic fix downgrades Prisma to 6.12.0, a breaking change; no downgrade was applied. Review this advisory before production release.
