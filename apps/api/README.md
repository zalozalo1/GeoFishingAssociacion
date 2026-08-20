# GeoFishingAssociacion API

FastAPI backend for the mobile fishing journal and Next.js admin dashboard. The domain and
HTTP layers are portable. Local development uses SQLite and the filesystem; the Cloudflare
entry point injects D1 and R2 binding adapters per request.

This repository contains configuration and instructions only. **Nothing deploys automatically.**
All Cloudflare resource creation, migrations, secrets, and deployment commands are intentionally
manual.

## Current stable versions verified on 2026-08-13

Versions were checked before generation against official PyPI JSON metadata and Cloudflare's
official documentation. Runtime pins are in `pyproject.toml`.

| Tool/library | Version |
| --- | ---: |
| Python (latest Worker-compatible CPython patch) | 3.13.15 |
| FastAPI | 0.141.1 |
| Pydantic | 2.10.6 |
| pydantic-settings | 2.15.0 |
| aiosqlite | 0.22.1 |
| argon2-cffi | 25.1.0 |
| PyJWT | 2.13.0 |
| Uvicorn | 0.52.2 |
| boto3 (optional R2 S3 adapter) | 1.43.70 |
| pytest / pytest-asyncio | 9.1.1 / 1.4.0 |
| Ruff | 0.16.2 |
| workers-py / workers-runtime-sdk | 1.16.2 / 1.6.13 |
| Wrangler | 4.122.0 |
| uv / Hatchling | 0.12.3 / 1.32.0 |

References: [PyPI](https://pypi.org/),
[FastAPI on Python Workers](https://developers.cloudflare.com/workers/languages/python/packages/fastapi/),
[D1 Python binding example](https://developers.cloudflare.com/d1/examples/query-d1-from-python-workers/),
[R2 Workers API](https://developers.cloudflare.com/r2/api/workers/workers-api-reference/), and
[R2 S3/boto3](https://developers.cloudflare.com/r2/examples/aws/boto3/).

Python Workers currently run on Pyodide and remain a Cloudflare beta feature. Cloudflare's current
Pyodide 0.28.3 package catalog pins Pydantic 2.10.6 / pydantic-core 2.27.2, so that is the newest
stable Worker-compatible Pydantic pair; newer native pydantic-core wheels cannot be bundled by the
current Worker runtime. Argon2 is present in the same catalog, while PyJWT HS256 is pure Python and
does not require the optional cryptography extra. Local/native-only dependencies (`aiosqlite`,
Uvicorn, boto3) are kept out of the Worker core dependency set.

`pylock.toml` commits the resolved Worker package graph produced by `pywrangler`; regenerate and
review it whenever the Worker runtime or a core dependency pin changes.

## Architecture

- `src/geofishing_api/routers`: thin authentication, admin, sync, and photo HTTP endpoints.
- `repositories.py`: SQL persistence shared by SQLite and D1 adapters.
- `db/sqlite.py`: local async SQLite implementation and migration runner.
- `db/d1.py`: Cloudflare D1 binding implementation.
- `storage/local.py`: local photo files.
- `storage/r2_binding.py`: Worker R2 binding implementation (no credentials).
- `storage/r2_s3.py`: optional S3-compatible R2 implementation for containers/VMs.
- `src/worker.py`: Python Worker ASGI entry point with request-scoped bindings and settings.
- `migrations`: D1-compatible SQLite SQL. Migrations are never run automatically in production.

## Local setup

Use Python 3.13.15, pinned by the repository for native/Worker package parity. The package metadata
intentionally accepts only Python 3.13.x until the Worker runtime's native dependency set supports
3.14. From `apps/api`:

```powershell
Copy-Item .env.example .env
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -e ".[local]"
uvicorn geofishing_api.main:app --reload
```

The local lifespan applies unapplied SQL files to `APP_DATABASE_PATH`. API documentation is at
`http://127.0.0.1:8000/docs` and health is at `/health`.

The repository also contains a native Docker image with the local SQLite adapter and both local
filesystem and R2 S3 photo adapters. Native container startup applies pending SQLite migrations
just like the local Uvicorn process. It always runs one Uvicorn worker; do not scale it while using
SQLite. See `../../docs/docker.md` for the Compose workflow, persistent volume, HTTPS proxy, and
backup procedure. D1 remains available only through the Worker binding path.

To create the first local administrator safely:

1. Register normally through `POST /api/v1/auth/register` so the password is Argon2id-hashed.
2. Run `python scripts/promote_admin.py admin@example.com` from `apps/api`.

The script only promotes an existing local account; it never accepts or stores a password.

## Authentication and authorization

- Registration fields are name, email, and password; the initial status is `pending`.
- Passwords use Argon2id. Plain-text passwords are never persisted.
- Login is allowed only for `active` accounts.
- Access JWTs default to 15 minutes. Refresh JWTs default to 30 days, are rotated on every use,
  and only their SHA-256 hashes are stored. Reuse revokes the entire refresh-token family.
- Every protected request loads the current user and checks current status. Admin routes also
  check the server-side role.
- Allowed V1 transitions are `pending -> active`, `pending -> rejected`, `active -> suspended`,
  and `suspended -> active`. Rejected is terminal. An administrator cannot self-suspend.

Admin API contract:

- `GET /api/v1/admin/stats`
- `GET /api/v1/admin/users?status=&search=&limit=&offset=` returns `{items,total,limit,offset}`
- `POST /api/v1/admin/users/{id}/approve`
- `POST /api/v1/admin/users/{id}/reject`
- `POST /api/v1/admin/users/{id}/suspend`
- `POST /api/v1/admin/users/{id}/reactivate`

## Offline sync contract

`POST /api/v1/sync` accepts up to 500 operations plus a pull cursor. Each client must:

1. Generate stable UUIDs for device, operation, and entity records.
2. Save locally first and keep each operation until the server acknowledges `applied` or
   `duplicate`.
3. Increase an entity's integer version on every edit or tombstone.
4. Retry an operation with the same operation UUID and unchanged body.
5. Apply returned changes in `change_id` order, store `next_cursor`, and pull again while
   `has_more` is true.

Duplicate operation UUIDs are idempotent only when reused for the same entity type and entity UUID;
reuse for a different entity returns `conflict`. A write whose version is not newer also returns
`conflict`. The client should reconcile it with its local record and any available server change;
an authoritative copy is not guaranteed in that response when the supplied pull cursor has already
passed the entity's last change. Deletes are tombstones (`deleted_at`), so offline devices can
observe deletions. Entity UUID ownership and live parent trip/catch ownership are validated. When a
photo supplies both parents, its catch must belong to that trip. One request processes pushes before
pulls, enabling immediate convergence for accepted writes.

Photo metadata is synchronized as a normal entity and always requires a live `trip_id`; `catch_id`
is optional, but when present the catch must be live and belong to that trip. Binary content is
separately retried through `PUT /api/v1/photos/{photo_id}/content`; metadata must exist first.
Clients cannot select R2 keys: the server generates a user-scoped key. The upload route accepts
JPEG, PNG, WebP, and HEIC up to `APP_MAX_PHOTO_BYTES`, and `GET .../content` re-checks ownership.

V1 photo tombstones and replacement uploads do not synchronously delete the previous R2/local
object. This avoids coupling an idempotent database sync transaction to non-transactional object
storage, but can leave orphan objects (including an old extension after a format change). Operators
should add a later scheduled cleanup job that deletes objects not referenced by live `photos` rows;
until then, bucket lifecycle/retention rules should bound orphan retention.

## Tests and quality checks

```powershell
python -m pip install -e ".[local]" pytest==9.1.1 pytest-asyncio==1.4.0 httpx==0.28.1 ruff==0.16.2
pytest
ruff check src tests
```

Tests cover pending approval, admin authorization/state transitions, rotating refresh-token reuse,
idempotent sync, cursor pull, and stale-version conflicts.

## Manual Cloudflare setup (do not run until you intend to configure Cloudflare)

1. Install the verified Wrangler 4.122.0 and `uv`, then install the Worker development group:
   `uv sync --group dev`.
2. Copy `wrangler.toml.example` to `wrangler.toml`.
3. Manually create D1 and R2 resources, then put their actual identifiers in `wrangler.toml`.
4. Manually apply every unapplied SQL file in `migrations` to D1 in filename order. For example,
   after reviewing the target, use
   `npx wrangler@4.122.0 d1 execute <database-name> --remote --file migrations/0001_initial.sql`,
    then repeat for `migrations/0002_trip_weather_context.sql`,
    `migrations/0003_trip_catch_review.sql`, `migrations/0004_trip_weather_metrics.sql`, and
    `migrations/0005_trip_weather_description.sql`.
    Existing databases only need the later migrations they have not already applied.
5. Register the first admin through the deployed API, then manually update that known user's
   `role='admin'` and `status='active'` in D1. Review the email and database target carefully.
6. Set `APP_JWT_SECRET` with at least 32 cryptographically random characters as a Worker secret.
   Never put it in `wrangler.toml` or source control.
7. Set exact dashboard origins in `APP_ALLOWED_ORIGINS`; wildcard origins are intentionally not
   supported.
8. Before exposing the API publicly, manually configure reviewed edge or gateway rate limits for
   `POST /api/v1/auth/login`, `POST /api/v1/auth/register`, and `POST /api/v1/auth/refresh`.
   Cloudflare Rate Limiting/WAF rules are one deployment option; another host can provide its own
   equivalent. The portable application deliberately does not assume a particular edge vendor.
   Test the rules for shared networks and trusted administrator access, monitor rejected requests,
   and do not treat CORS as abuse protection.
9. Verify with `uv run pywrangler dev`. Deploy only after explicit developer approval, using the
   current manual Cloudflare workflow.

The Worker reads secrets/config and D1/R2 bindings from `request.scope["env"]` for every request;
it does not depend on process environment mutation. Production does not run migrations at startup.
