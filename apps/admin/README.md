# GeoFishingAssociacion admin

Small Next.js dashboard for approving registrations, managing account access, and reviewing chat
reports. It uses the same FastAPI API as the mobile app and contains no deployment automation.

## Requirements

- Node.js 24.19.0
- npm 12.0.2 or newer within the version supported by the root workspace
- The GeoFishingAssociacion FastAPI service running locally or at a developer-provided URL

Dependency versions were verified against the official npm registry on 2026-08-13. The project pins Next.js 16.3.0, React 19.2.8, TypeScript 7.0.2, and the matching current supporting packages for reproducible installs.

## Local setup

```bash
cp .env.example .env.local
npm install
npm run dev
```

On PowerShell, copy the environment file with:

```powershell
Copy-Item .env.example .env.local
```

Open `http://localhost:3000`. Set `FASTAPI_BASE_URL` to the FastAPI origin without `/api/v1`. It is intentionally server-only; never rename it to `NEXT_PUBLIC_FASTAPI_BASE_URL`.

A multi-stage Docker image is also provided. It builds the Next.js standalone output from the root
npm workspace and runs as a non-root user. Compose sets `FASTAPI_BASE_URL=http://api:8000` on the
private container network. Compose defaults to one admin replica, but refresh correctness does not
depend on a single process; see `../../docs/docker.md` for local and manual production instructions.

## Checks

```bash
npm run typecheck
npm run lint
npm run build
```

These commands verify or build local code only. They do not deploy the dashboard.

## Authentication design

The browser sends credentials to a same-origin Next.js route handler. That handler signs in through FastAPI, asks FastAPI for the current user, and only creates a session if FastAPI confirms the account is an administrator. Access and refresh JWTs are stored in `HttpOnly`, `SameSite` cookies and are never exposed to client JavaScript.

Admin browser requests go through route handlers under `/api/admin`. The handlers attach the access token server-side and attempt one refresh after a `401`. Concurrent requests carrying the same rotating refresh token are coalesced within one Next.js server process, and a successful result is reused for 10 seconds so overlapping browser requests do not replay the old token. Cross-site mutation requests are rejected. FastAPI remains the security boundary: every admin endpoint must validate the JWT, active user status, and administrator role. The Next.js controls and route layout are user-experience protections, not authorization.

The refresh coordinator is process-local and remains a latency optimization. FastAPI also provides
a narrow 10-second rotation-idempotency window backed by D1: overlapping requests with the exact old
token receive the same verified successor, so requests landing on different Next.js isolates do not
revoke the winning session. Reuse after that window or after the successor rotates still revokes the
family. Keep the local coalescer, monitor refresh failures, and test the deployed multi-isolate path.

Use HTTPS in any non-local environment. Cookies are automatically marked `Secure` in production; `AUTH_COOKIE_SECURE=true` can enforce that behavior during local HTTPS testing.

## FastAPI contract

All upstream paths below are relative to `{FASTAPI_BASE_URL}/api/v1`.

| Method | Path                                                   | Purpose                                                                                                              |
| ------ | ------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------- |
| `POST` | `/auth/login`                                          | Accepts `{ email, password }`; returns `{ access_token, refresh_token, token_type }`                                 |
| `POST` | `/auth/refresh`                                        | Accepts `{ refresh_token }`; returns a new access token and rotated refresh token                                    |
| `POST` | `/auth/logout`                                         | Accepts `{ refresh_token }`; revokes the entire refresh-token family                                                 |
| `GET`  | `/auth/me`                                             | Returns the authenticated user including `role: "admin"` (or `is_admin: true`)                                       |
| `GET`  | `/admin/stats`                                         | Returns user counts keyed by `pending_users`, `active_users`, `suspended_users`, `rejected_users`, and `total_users` |
| `GET`  | `/admin/users?status=&search=&limit=&offset=`          | Returns `{ items: AdminUser[], total }`; a bare array is tolerated during early backend development                  |
| `POST` | `/admin/users/{id}/approve`                            | Changes a pending account to active                                                                                  |
| `POST` | `/admin/users/{id}/reject`                             | Changes a pending account to rejected                                                                                |
| `POST` | `/admin/users/{id}/suspend`                            | Changes an active account to suspended                                                                               |
| `POST` | `/admin/users/{id}/reactivate`                         | Changes a suspended account to active                                                                                |
| `GET`  | `/admin/chat-reports?status=&category=&limit=&cursor=` | Returns the bounded moderation queue and opaque next cursor                                                          |
| `GET`  | `/admin/chat-reports/{id}`                             | Returns snapshotted evidence and bounded surrounding context                                                         |
| `POST` | `/admin/chat-reports/{id}/dismiss`                     | Attributes and idempotently dismisses a pending report                                                               |
| `POST` | `/admin/chat-reports/{id}/redact`                      | Tombstones the reported message and retains restricted audit evidence                                                |
| `POST` | `/admin/chat-reports/{id}/suspend`                     | Suspends the reported author and revokes that account's refresh families                                             |

An `AdminUser` contains `id`, `name`, `email`, `status`, `role`, `created_at`, and optional `updated_at`. Errors should use FastAPI's normal `{ "detail": "..." }` shape. Authorization failures should return `401` or `403`.

Report evidence is captured when the member reports, so a later edit or unsend cannot erase the
case. Resolution remains enforced transactionally by FastAPI; the dashboard never infers success
from optimistic UI state. Administrator accounts cannot be suspended through a chat report.

## Manual deployment boundary

No Cloudflare, hosting, or deployment configuration is executed by this project. A developer must choose and run any deployment process explicitly at a later time.
