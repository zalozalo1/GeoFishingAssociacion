# GeoFishingAssociacion

A backend-first fishing association app. Members share fishing journals and use direct, group,
and association-wide community chat with replies, reactions, image/video/file/voice attachments,
read state, typing, moderation, and push notifications. The repository contains an Expo mobile app, a portable FastAPI service with
Cloudflare D1/R2 and Durable Object adapters, and a Next.js administration dashboard.

No deployment has been started or performed. Nothing in the normal setup, test, build, or
start commands deploys infrastructure or application code.

## Projects

| Project                      | Stack                                                       | Purpose                                                                          |
| ---------------------------- | ----------------------------------------------------------- | -------------------------------------------------------------------------------- |
| [`apps/mobile`](apps/mobile) | Expo, React Native, TypeScript, TanStack Query, SecureStore | Fishing journal and Messenger-style member chat                                  |
| [`apps/api`](apps/api)       | Python, FastAPI, SQLite/D1, filesystem/R2, Durable Objects  | Authentication, journal/chat REST API, realtime signaling, media, and moderation |
| [`apps/admin`](apps/admin)   | Next.js, React, TypeScript                                  | Account administration and chat-report moderation                                |

See [`docs/design-system.md`](docs/design-system.md) for the mobile design tokens, primitives and
interaction patterns, and [`docs/mobile-evaluation.md`](docs/mobile-evaluation.md) for the mobile
practice and performance review. [`docs/architecture.md`](docs/architecture.md) defines the trust boundaries, remote-state
model, Cloudflare limits, and cutover decision. [`docs/version-baseline.md`](docs/version-baseline.md)
records the stable versions verified before implementation, and [`docs/docker.md`](docs/docker.md)
covers the local Compose workflow and manual single-server deployment option.
[`docs/chat-architecture.md`](docs/chat-architecture.md) records the chat product contract,
authorization, consistency, realtime, push, moderation, and release practices used by the build.

## Requirements

- Node.js 24.19.0 LTS and npm 12.0.2
- Python 3.13.15 (latest stable patch on the Worker-compatible Python line)
- `uv` 0.12.3
- Expo Go for ordinary local UI work, or a native development build for push notifications
- Optional: Docker Desktop 4.86.0 with Compose 5.3.1, or a current Linux Docker Engine

Cloudflare credentials are not required for local development.

## Local setup

Install JavaScript dependencies from the repository root:

```powershell
npm install
```

Create the single local configuration file at the repository root, then start the API in a
second terminal:

```powershell
Copy-Item .env.example .env
Set-Location apps/api
uv sync --extra local
uv run uvicorn geofishing_api.main:app --reload
```

One repository-root `.env` supplies both the API's `APP_*` settings and Docker Compose. The API
locates it from any working directory, so it does not matter where uvicorn is launched from.

The API creates its local SQLite database and applies local migrations at startup. Follow
the API README's explicit first-administrator step before using the dashboard.

Registration confirms the email address with a six-digit code, then emails every active
administrator that the account is awaiting review. The account stays pending until an
administrator approves it, and approval is announced by email. Set `APP_SMTP_*` and `APP_EMAIL_FROM_ADDRESS`
in the root `.env` to send real mail; while `APP_SMTP_HOST` is empty the API logs each rendered
message instead, so the code appears in the API console and local registration still works.
Cloudflare Workers cannot open outbound port 25 -- use 587 with STARTTLS or 465 with implicit
TLS. See the API README's "Email verification and transactional mail" section.

Prepare the admin dashboard:

```powershell
Copy-Item apps/admin/.env.example apps/admin/.env.local
npm run dev:admin
```

Prepare the mobile app:

```powershell
Copy-Item apps/mobile/.env.example apps/mobile/.env
npm run dev:mobile
```

For a physical phone, set `EXPO_PUBLIC_API_URL` to an address the phone can reach, such as
the development machine's LAN IP. `localhost` on a phone means the phone itself.

Detailed platform-specific instructions live in each application's README.

## Docker

Docker support covers FastAPI, Next.js, persistent SQLite/local-photo data, an optional R2 S3
adapter, and production HTTPS through Caddy. Expo remains host-native.

For local development, start Docker Desktop and run:

```powershell
docker compose up --build
```

This exposes the admin at `http://localhost:3000` and the API at `http://localhost:8000`. The
production Compose file is separate and is never started automatically. Read the full Docker guide
before using it; in particular, preserve the named volume, configure rate limiting, and establish
off-host backups before public exposure.

## Verification

From the root, the JavaScript checks are:

```powershell
npm run typecheck
npm run lint
npm run test
npm run build:admin
```

The Python checks are run inside `apps/api`:

```powershell
uv run ruff check .
uv run python -m pytest
```

These commands are local verification only. They do not deploy.

### Dependency audit note

The admin production dependency graph is currently clean. npm reports transitive advisories in the
Expo/Metro/React Native toolchain; its suggested forced resolution would move the app outside Expo
SDK 57's supported dependency matrix. The incompatible forced change is intentionally not applied.
Keep Expo patched, rerun `npx expo-doctor` and `npm audit` during upgrades, and review the advisory
set before publishing a native build.

## Backend-first and Cloudflare Free

Cloudflare D1 is the canonical journal/chat database and R2 stores private media. The mobile app keeps
only SecureStore credentials, a non-persisted in-memory query cache, and replaceable image-cache
artifacts. There is no device database, outbox, background synchronization, or queued mutation:
an online API acknowledgement is required before the app reports a save, edit, or deletion.

Journal reads are member-wide: the feed, the map, trip details, and photos are visible to every
active member, while every trip mutation remains scoped to its author at the database boundary.
Suspending a member withdraws their trips, comments, and reactions from the shared surfaces
without deleting anything. The journal endpoints use capped cursor pagination and indexed,
bounded queries suitable for an initial D1/R2 free-tier workload; the map loads one viewport at a
time rather than the whole club at once, and the mobile client corrects its cached feed in place
after a write instead of refetching every page it has scrolled through. Expired refresh tokens,
abandoned signups, stale rate-limit counters, and storage objects whose deletion failed are swept
on a bounded interval by the auth requests that create them, because neither deployment target has
a scheduler covering the other. Authentication, registration, code entry, and commenting are rate
limited against counters held in the database for the same reason: neither runtime has a process
that sees all of the traffic, and login is refused before it reaches Argon2 so a rejected attempt
never pays for the hash. Workers Free's 10 ms CPU budget cannot safely run the existing
Argon2id profile, so login, registration, and password reset are fail-closed behind a private SQLite-backed Durable
Object with its separate CPU allowance; the hash is never weakened. Multipart photo upload and
authenticated photo content routes similarly fail closed behind UUID-sharded photo-I/O Durable
Objects so large-payload work never falls back to the top-level invocation. Every remaining ASGI
request is fail-closed through one private general-runtime Durable Object because ordinary Python
paths also lack remote proof under 10 ms. Route-aware request limits reject oversized bodies before
FastAPI parsing, while Worker/object entrypoints require declared framing before invoking the
current pre-buffering ASGI adapter. The general singleton is appropriate only for the small initial
workload: Python Workers remain beta, and remote client-framing, concurrency/duration, and shared
Durable Object quota monitoring are release requirements. The detailed decision is in
[`docs/architecture.md`](docs/architecture.md).

Chat follows the same server-authoritative boundary. D1/SQLite stores canonical rooms, ordered
messages/events, membership, receipts, reports, audit evidence, socket tickets, durable social
activity, and a shared Expo push outbox. One hibernatable `ChatRoomDurableObject` per room carries
only small availability/typing signals; clients always recover content through authorized REST
catch-up. Local Uvicorn/Docker keeps full chat functionality through a 10-second REST fallback, but
realtime typing requires the Cloudflare room binding. A separate alarm-driven
`PushDeliveryDurableObject` drains bounded Expo batches without blocking active rooms. Rapid chat
messages debounce into room bursts; trip reactions, comments, and replies are deduplicated and use
the same device and receipt pipeline. Push delivery is opt-in through the server-only
`APP_EXPO_ACCESS_TOKEN`; community chat starts muted.

Chat media uses a staged, idempotent flow. The app uploads each attachment under a stable client
UUID tied to its future message; the canonical message transaction then claims the complete ordered
set. Private content reads reauthorize room access and support byte ranges for video and voice
seeking. The initial file allowlist is intentionally narrow (PDF, UTF-8 text, and CSV), and all
filenames are display metadata rather than storage paths.

## Manual Cloudflare preparation

The API includes a Python Worker entrypoint plus example Wrangler bindings for D1 and R2.
Resource creation, remote migration, secret configuration, and deployment are intentionally
not automated. When a developer explicitly chooses to deploy later, follow the checklist in
`apps/api/README.md`, replace all placeholder identifiers, inspect the migration, and run each
Cloudflare operation manually. That checklist also requires reviewed edge or gateway rate limits
for authentication, photo upload/content, and abusive general API traffic, plus measured per-member
trip and storage quotas, before the API is exposed publicly.
