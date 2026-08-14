# GeoFishingAssociacion

An offline-first fishing journal optimized for the shortest path from **Start Fishing** to
**Log Catch**. The repository contains an Expo mobile app, a portable FastAPI service with
Cloudflare D1/R2 adapters, and a small Next.js administration dashboard.

No deployment has been started or performed. Nothing in the normal setup, test, build, or
start commands deploys infrastructure or application code.

## Projects

| Project | Stack | Purpose |
| --- | --- | --- |
| [`apps/mobile`](apps/mobile) | Expo, React Native, TypeScript, SQLite, SecureStore | Outdoor journal and resilient local-first synchronization |
| [`apps/api`](apps/api) | Python, FastAPI, SQLite/D1, filesystem/R2 | Authentication, sync, photos, and server-enforced administration |
| [`apps/admin`](apps/admin) | Next.js, React, TypeScript | Pending-registration review and user status management |

See [`docs/architecture.md`](docs/architecture.md) for the trust boundaries and offline
write path. See [`docs/version-baseline.md`](docs/version-baseline.md) for the stable versions
verified before implementation. See [`docs/docker.md`](docs/docker.md) for the local Compose
workflow and the manual single-server deployment option.

## Requirements

- Node.js 24.19.0 LTS and npm 12.0.2
- Python 3.13.15 (latest stable patch on the Worker-compatible Python line)
- `uv` 0.12.3
- Expo Go or a local native development environment for the mobile application
- Optional: Docker Desktop 4.86.0 with Compose 5.3.1, or a current Linux Docker Engine

Cloudflare credentials are not required for local development.

## Local setup

Install JavaScript dependencies from the repository root:

```powershell
npm install
```

Prepare and start the API in a second terminal:

```powershell
Set-Location apps/api
Copy-Item .env.example .env
uv sync --extra local
uv run uvicorn geofishing_api.main:app --reload
```

The API creates its local SQLite database and applies local migrations at startup. Follow
the API README's explicit first-administrator step before using the dashboard.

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
uv run pytest
```

These commands are local verification only. They do not deploy.

### Dependency audit note

The admin production dependency graph is currently clean. npm reports transitive advisories in the
Expo/Metro/React Native toolchain; its suggested forced resolution would move the app outside Expo
SDK 57's supported dependency matrix. The incompatible forced change is intentionally not applied.
Keep Expo patched, rerun `npx expo-doctor` and `npm audit` during upgrades, and review the advisory
set before publishing a native build.

## Manual Cloudflare preparation

The API includes a Python Worker entrypoint plus example Wrangler bindings for D1 and R2.
Resource creation, remote migration, secret configuration, and deployment are intentionally
not automated. When a developer explicitly chooses to deploy later, follow the checklist in
`apps/api/README.md`, replace all placeholder identifiers, inspect the migration, and run each
Cloudflare operation manually. That checklist also requires reviewed rate limits for the
password and refresh-token endpoints before the API is exposed publicly.
