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

| Tool/library                                    |         Version |
| ----------------------------------------------- | --------------: |
| Python (latest Worker-compatible CPython patch) |         3.13.15 |
| FastAPI                                         |         0.141.1 |
| Pydantic                                        |          2.10.6 |
| pydantic-settings                               |          2.15.0 |
| aiosqlite                                       |          0.22.1 |
| argon2-cffi                                     |          25.1.0 |
| PyJWT                                           |          2.13.0 |
| Uvicorn                                         |          0.52.2 |
| boto3 (optional R2 S3 adapter)                  |         1.43.70 |
| pytest / pytest-asyncio                         |   9.1.1 / 1.4.0 |
| Ruff                                            |          0.16.2 |
| workers-py / workers-runtime-sdk                | 1.17.1 / 1.8.2 |
| Wrangler                                        |         4.129.0 |
| uv / Hatchling                                  | 0.12.3 / 1.32.0 |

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

- `src/geofishing_api/routers`: thin authentication, administration, journal, photo, and chat HTTP
  endpoints.
- `repositories.py`: SQL persistence shared by SQLite and D1 adapters.
- `chat_repository.py`: canonical room/message/event, membership, moderation, and device state.
- `chat_push.py`: bounded Expo outbox claims, delivery, receipts, retry, and invalid-token cleanup.
- `db/sqlite.py`: local async SQLite implementation and migration runner. It holds one
  connection open behind an asyncio lock rather than opening a new one per query, and runs
  it in WAL: SQLite admits a single writer regardless, so the lock costs no concurrency the
  engine was not already charging, while the connection reuse removes a file open, a page
  cache and three PRAGMA round trips from every statement -- including the `current_user`
  lookup on every authenticated request.
- `maintenance.py`: the bounded sweeps that keep `refresh_tokens`, `pending_registrations`,
  `rate_limits`, and orphaned storage objects from growing without limit.
- `rate_limit.py`: how often one caller may reach an endpoint, counted in the database
  because neither runtime has a process that sees all the traffic.
- `db/d1.py`: Cloudflare D1 binding implementation.
- `storage/local.py`: local private-media objects.
- `storage/r2_binding.py`: Worker R2 private-media binding implementation (no credentials).
- `storage/r2_s3.py`: optional S3-compatible R2 media implementation for containers/VMs.
- `src/worker.py`: Python Worker entry point, execution boundaries, per-room hibernatable WebSocket
  objects, and the alarm-driven push coordinator.
- `migrations`: D1-compatible SQLite SQL. Migrations are never run automatically in production.

## Local setup

Use Python 3.13.15, pinned by the repository for native/Worker package parity. The package metadata
intentionally accepts only Python 3.13.x until the Worker runtime's native dependency set supports
3.14. Configuration lives in one gitignored `.env` at the **repository root**, created from the
`.env.example` beside it; `config.py` finds that file from any working directory. From `apps/api`:

```powershell
Copy-Item ../../.env.example ../../.env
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

- Registration fields are name, email, and password; the initial status is `pending` and the
  email address starts unconfirmed.
- Passwords use Argon2id. Plain-text passwords are never persisted.
- Login requires a confirmed email address **and** an `active` status, in that order: an
  unconfirmed address returns 403 with a message the client uses to reopen the code screen,
  which a generic "account is pending" response could not.
- Access JWTs default to 15 minutes. Refresh JWTs default to 30 days, are rotated on every use,
  and only their SHA-256 hashes are stored. A direct concurrent/lost-response retry within
  `APP_REFRESH_ROTATION_GRACE_SECONDS` (10 seconds by default) reconstructs and returns the exact
  same successor after verifying its stored hash. The grace path cannot recover a logged-out,
  suspended, or already-rotated successor; invalid or later reuse revokes the entire family.
- Every protected request loads the current user and checks current status. Admin routes also
  check the server-side role.
- Allowed V1 transitions are `pending -> active`, `pending -> rejected`, `active -> suspended`,
  and `suspended -> active`. Rejected is terminal. An administrator cannot self-suspend.

## Email verification and transactional mail

Registration proves address ownership with a six-digit code before an administrator reviews
anything, and approval is announced by email.

**A registration is not an account.** `register` writes only to `pending_registrations`; the row in
`users` is created by `verify-email`. Every account in `users` therefore has a confirmed address.
That is what keeps an abandoned signup from occupying an email address forever: registering again
with the same address replaces the parked attempt (newest name and password win, attempt counter
resets) instead of colliding with a half-made account.

Flow:

1. `POST /api/v1/auth/register` parks the name, email, and password hash, stores one challenge, and
   emails the code. It returns only the address plus `verification_email_sent`, so the app can offer
   "resend" instead of claiming a mail was delivered that never left. There is no user to return.
2. `POST /api/v1/auth/verify-email` with `{email, code}` creates the account with
   `status='pending'` and `email_verified_at` set, then clears the parked registration.
   Re-submitting the winning code stays successful so a lost response cannot strand the app on the
   code screen.
3. The member then waits on the "awaiting confirmation" screen.
4. `POST /api/v1/admin/users/{id}/approve` activates the account and emails the member; `reject`
   emails them as well.

`POST /api/v1/auth/resend-verification` issues a replacement code, which resets the attempt
counter and retires the previous one.

Hardening:

- Only an HMAC fingerprint of the code (keyed with `APP_JWT_SECRET`) is stored, so a leaked row
  cannot be reversed across the small six-digit space.
- Codes expire after `APP_EMAIL_VERIFICATION_TTL_MINUTES` and allow
  `APP_EMAIL_VERIFICATION_MAX_ATTEMPTS` wrong guesses before requiring a resend.
- `verify-email` and `resend-verification` answer identically for an unknown address, a wrong
  code, an expired code, and a throttled resend, so neither endpoint becomes an
  account-existence oracle.
- Neither response carries a user record. Once a challenge is consumed a retry cannot be told
  apart from a guess, so returning the account's id, name, and role would hand them to anyone
  who knows the address.

- `login` recognises a parked registration's password and answers 403 "not confirmed" rather than
  401, so the app can reopen the code screen. A wrong password against a parked registration is
  indistinguishable from an address nobody has used. Exactly one Argon2 verification runs on every
  path, whichever record supplied the hash.
- Every send is best-effort: a mail outage is logged and never fails registration or turns a
  committed approval into an error the administrator would retry.

Password recovery follows the same email-code model through
`POST /api/v1/auth/request-password-reset` and `POST /api/v1/auth/reset-password`. Requests
always return the same message whether the address exists, and repeated requests preserve the
live code for `APP_PASSWORD_RESET_RESEND_SECONDS`. Codes expire after
`APP_PASSWORD_RESET_TTL_MINUTES`, lock after `APP_PASSWORD_RESET_MAX_ATTEMPTS` wrong guesses,
and are fingerprinted against the current password hash. A successful reset consumes the code
and revokes every refresh-token session for that account.

Transports:

| Runtime          | Adapter                 | Notes                                                   |
| ---------------- | ----------------------- | ------------------------------------------------------- |
| Uvicorn / Docker | `emails/smtp.py`        | stdlib `smtplib`, run off the event loop                |
| Python Worker    | `emails/smtp_socket.py` | SMTP over `cloudflare:sockets`; Pyodide has no `socket` |

Configure with `APP_SMTP_HOST`, `APP_SMTP_PORT`, `APP_SMTP_SECURITY` (`starttls`, `ssl`, or
`none`), `APP_SMTP_USERNAME`, `APP_SMTP_PASSWORD`, `APP_EMAIL_FROM_ADDRESS`, and
`APP_EMAIL_FROM_NAME`. Leaving `APP_SMTP_HOST` empty disables delivery and logs each rendered
message instead, which keeps local registration usable without a mail account.

After a registrant confirms their email, the API sends one pending-registration notice
to each active, email-verified administrator account. Repeat verification requests do
not send another notice. Administrators review the account on the dashboard's Pending
registrations page; SMTP failure does not undo the pending account. Approval and rejection
emails still go to the registrant.

**Cloudflare blocks outbound port 25.** On the Worker only the submission ports work: 587 with
`starttls` or 465 with `ssl`. Set `APP_SMTP_PASSWORD` with `wrangler secret put`, never in
`wrangler.toml`.

Admin API contract:

- `GET /api/v1/admin/stats`
- `GET /api/v1/admin/users?status=&search=&limit=&offset=` returns `{items,total,limit,offset}`
- `POST /api/v1/admin/users/{id}/approve`
- `POST /api/v1/admin/users/{id}/reject`
- `POST /api/v1/admin/users/{id}/suspend`
- `POST /api/v1/admin/users/{id}/reactivate`

Approve and reject email the member; suspend and reactivate do not.

## Backend-first journal contract

D1 (or local SQLite during development) is authoritative. The mobile client does not save journal
writes locally or queue mutations for later delivery. It generates stable UUIDs so a retry after an
ambiguous network failure addresses the same resource, and it sends the last observed version for
updates and deletes so stale clients receive a conflict instead of overwriting newer data.

Authenticated member routes:

- `GET /api/v1/journal/overview` (the caller's own counts and latest trip)
- `GET /api/v1/trips?limit=&cursor=&author=` (the shared feed; `author=me` or a member id
  narrows it, which is how the mobile profile screen lists one member's trips)
- `GET /api/v1/trips/points?north=&south=&east=&west=&limit=` (the map's spots; the four
  edges are the window on screen, and are supplied together or not at all)
- `GET /api/v1/members?q=&limit=` (the companion directory the trip form tags people from)
- `GET /api/v1/trips/{trip_id}`
- `POST /api/v1/trips`
- `PUT /api/v1/trips/{trip_id}`
- `DELETE /api/v1/trips/{trip_id}?version=&photo_count=`
- `PUT /api/v1/trips/{trip_id}/photos/{photo_id}`
- `GET /api/v1/photos/{photo_id}/content`
- `GET /api/v1/trips/{trip_id}/comments?limit=&cursor=` (roots, each with a reply preview)
- `POST /api/v1/trips/{trip_id}/comments`
- `GET /api/v1/comments/{comment_id}/replies?limit=&cursor=`
- `DELETE /api/v1/comments/{comment_id}`
- `GET /api/v1/trips/{trip_id}/reactions`
- `PUT /api/v1/trips/{trip_id}/reaction`
- `DELETE /api/v1/trips/{trip_id}/reaction`

The journal is shared. Reads are member-wide: any active member can list the feed, open a trip,
read its photos, comments, and reactions, and fetch its photo content. Writes
remain scoped to the author at the database boundary, so a member who can see a trip but does not
own it receives `403` when editing or deleting it -- `404` is reserved for a trip that really is
absent. Every shared surface additionally requires the author's account to be `active`, so
suspending a member withdraws their trips, comments, and reactions from the feed, the map, and the
counts without deleting anything.

The shared feed and the map both pin their join order with `CROSS JOIN`. Left to choose,
SQLite drives them from `users` -- `status='active'` looks like the selective term -- and
then has to sort every visible trip, so `LIMIT` bounded the response but not the work and
one feed page cost the whole archive. Pinning `trips` first lets `idx_trips_started_live`
supply the ordering directly. `tests/test_query_plans.py` explains the statements the
repository actually issues, which is the part that had drifted: the migration test meant to
catch this explained a query with no join, and the application has never run one.

The trip list uses an opaque cursor and has a server-side page cap. The points endpoint is a
compact projection for the map, loaded one viewport at a time: the client sends the window it is
showing and receives only the spots inside it, newest first, capped at 200 rows per request. A
response that reaches the cap sets `truncated`, which is a prompt to zoom in rather than an error --
what came back is still the most recent. A window whose west edge is numerically east of its east
edge is a viewport dragged across the antimeridian and is answered as one window, not as none. All
four edges must be supplied together: completing a missing one with a default would answer a small
window with a global scan. Omitting all four keeps the earlier whole-club projection, still capped,
for a client that has no camera to report yet.
An identical trip-create retry is idempotent for the same owner/resource; reusing its UUID with
different data returns `409` instead of pretending the changed form was saved.

A trip carries `baits` as a list rather than one bait, because a day is rarely fished on one:
migration 0011 adds `baits_json` and backfills it from the retired single-bait column, which stays
NOT NULL and keeps receiving the comma-joined spelling so a rollback still reads every trip. The
response mirrors that spelling back as a computed `bait` field, and a write that still sends the
singular key is understood rather than rejected, so an installed client keeps working across the
deploy.

Companions come in two kinds. `participant_ids` names members from `GET /api/v1/members`; the write
path resolves each id against `users` and stores an `{id, name}` snapshot in
`participant_members_json`, so the name is always the directory's and never the client's, and a
feed page renders companions without a per-trip lookup -- resolving ids on read would add a
fan-out query to every journal read and can exceed D1's per-statement parameter limit. An id that
is not an active member is dropped rather than rejected, so an account suspended after a trip was
written cannot block an unrelated edit; the response echoes exactly what was stored. `participants`
keeps its meaning: free-text names for guests who have no account. The directory endpoint returns
only id and name, excludes the caller, is bounded by `limit`, and is served by
`idx_users_active_name` so a keystroke costs an indexed range read rather than a table scan.

Reactions are one row per `(trip_id, user_id)`, so `PUT` replaces rather than accumulates and a
retry cannot inflate a count; `DELETE` clears, and clearing an absent reaction succeeds because
the requested end state already holds. The allowed reaction set is a SQL `CHECK`, so adding one
needs a reviewed migration. Comment threads are exactly one level deep and the depth and trip
guards live in the insert's `WHERE` clause, so a parent cannot disappear between check and write.
Comments cannot be edited -- and therefore carry no version -- and a delete cascades to the
replies underneath it. A comment can be removed by its author, the trip's owner, or an
administrator. Photo `PUT` retries
are idempotent, updates and deletes use optimistic versions, and server timestamps are canonical.

Trip deletion also sends the last visible `photo_count`. Its transactional predicate checks both
the trip version and that aggregate, so a photo added by another device makes a stale destructive
request fail rather than silently cascading over unseen media.

A trip's media is photos and videos together. `PUT /api/v1/trips/{trip_id}/photos/{photo_id}`
takes `image/jpeg`, `image/png`, `image/webp`, `image/heic`, `video/mp4`, and `video/quicktime`;
the `photos` table already carries `content_type`, so a clip needs no second table and shares the
eight-item cap. A clip gets its own ceiling, `APP_MAX_VIDEO_BYTES`, because it is uploaded and
served in one piece: that ceiling is also the peak memory a single media request costs the Worker,
so raising it without measuring is unsafe. Content responses carry an `ETag` derived from the
storage key -- every key names immutable bytes -- so a client revalidating with
`If-None-Match` is answered `304` before the object is read at all. That matters more here
than on an ordinary endpoint: the storage adapters return whole objects, so revalidating the
long way would materialize a clip of up to `APP_MAX_VIDEO_BYTES` inside the Worker only to
discard every byte. `cover_photo_id` prefers a still over a clip, and
`cover_content_type` reports which was chosen, so a feed card can badge a video-covered trip
instead of trying to decode video bytes as an image. Both come from one `json_object` subquery
rather than two, because they describe the same row: as separate subqueries the identical ordered
seek ran twice for every trip on every feed page.

The multipart media upload accepts a required `file` and an optional `captured_at`. Clients
cannot select object keys. A photo UUID is immutable after its first successful
upload: repeating it for the same trip returns the existing representation without another R2
write, while an identifier already owned by another trip or user is rejected. Content reads
re-check that the photo still belongs to a live trip whose author is active, and remain
`Cache-Control: private` because they are served per-viewer against a bearer token. Replacing a photo therefore uses a new UUID, which also gives image caches a
new URL. A trip can have at most eight completed media items; the database enforces the final slot
atomically, and confirmed over-limit or concurrent-loser attempts remove their private R2 object.
An ambiguous database failure preserves its attempt object because an orphan is safer than a
committed photo row whose content was deleted. Authenticated immutable content uses a one-year
private cache lifetime to avoid unnecessary R2 reads.

Request bodies are bounded before FastAPI parses JSON or multipart data. Ordinary bodies have a
64 KiB total limit. The exact once-decoded photo PUT route receives
`max(APP_MAX_PHOTO_BYTES, APP_MAX_VIDEO_BYTES) + 32 KiB`, because the guard runs before the
multipart framing is parsed and cannot yet know which kind is arriving; the fixed addition is only
multipart boundary, header, filename, and small form-field allowance, while the endpoint still
independently enforces the per-kind file-byte cap once the content type is known.
Malformed or repeated `Content-Length` fails with 400, and a declared or streamed over-limit body
fails with generic JSON 413. The streaming counter stops requesting chunks as soon as the total
crosses its limit. Limit responses are non-cacheable, include `nosniff`, and retain allowed-origin
CORS headers.

Trip deletion removes dependent metadata transactionally, then attempts object deletion. D1 and R2
cannot share a transaction, so operators must also run a reviewed reconciliation that compares live
D1 storage keys with R2 objects before deleting confirmed orphans. Do not use object age alone:
live and orphan objects intentionally share a prefix.

A delete that cannot reach object storage is now written to `orphaned_objects` instead of only
being logged, and the housekeeping sweep retries it until the object is gone. Reconciliation
remains the backstop for objects that were never recorded at all -- an orphan predating this
table, or one stranded by a process that died between the storage write and the database write.

Migration 0013 removes the legacy sync schema. `trip_events`, `catches`, `sync_operations`, and
`sync_changes` were retained for a non-destructive pre-release cutover after the sync router,
schemas, and repository were deleted; nothing has read or written them since, so every fresh
database was creating four tables and five indexes that only cost writes. `photos.catch_id` was
the last reference to `catches`, so the table is rebuilt without it -- dropping the parent while
the column still declared a foreign key would have left the constraint pointing at nothing.

## Backend-first chat contract

Migration `0017_chat_system.sql` adds canonical direct/group/community rooms, ordered messages and
events, membership and per-user state, reactions, blocks, reports, restricted audit snapshots,
one-use socket tickets, and the transactional Expo push outbox. The fixed community UUID is virtual:
every active account can open it without one membership row per user, and notifications start muted.

Direct rooms are unique per unordered pair. Named groups have an owner, optional administrators,
and a database-enforced 50-member ceiling. Messages use client UUIDs for idempotent retry;
replies retain a bounded snapshot, reactions assert one end state per member, and edits/unsends use
an expected version plus a 15-minute server window. Unsent/redacted content becomes a tombstone and
restricted evidence expires after 30 days. Every object read and mutation rechecks current room
access; blocking either direction disables private interaction without erasing shared-room history.

Migration `0018_chat_attachments.sql` adds immutable image, short-video, voice, and conservative
file attachments. Upload UUIDs are bound to a sender, room, and future message; the final message
write atomically claims the complete ordered attachment set. Canonical bytes live under opaque keys
in the same private object-storage abstraction as trip media, while D1 stores authorization and
bounded metadata only. Normal reads require current room access and a live parent message, support
authenticated single-byte ranges, and never disclose storage keys. Media-only messages are valid;
caption edits do not mutate attachments, and unsend/redaction moves bytes into the existing 30-day
restricted evidence window before cleanup.

D1/SQLite is the only durable source. On Cloudflare, the top-level Worker routes a chat request to
the stable `ChatRoomDurableObject` for that room. The object runs the authorized FastAPI write and
then broadcasts only `event.available`; clients fetch ordered canonical events over REST. Socket
tickets expire after 60 seconds, are single-use and room-scoped, and travel as a WebSocket
subprotocol. Browser origins must be configured; the native React Native client is also accepted
when its platform-supplied Origin is the API's own normalized origin. Frames contain only bounded
typing identity/state or availability signals, never message content or bearer credentials.

Local Uvicorn and Docker expose the complete REST contract but not the Durable Object WebSocket
upgrade. The authenticated socket-ticket response reports `realtime_available: false` without
minting a ticket, and the mobile room polls ordered events every 10 seconds without attempting an
unsupported upgrade or reconnect loop. Realtime typing is a Cloudflare-runtime feature. Every
successful socket open also catches up, so the event that expired an old 15-minute connection cannot
be lost.

Push acknowledgement is decoupled from Expo by an atomic outbox. Migration
`0020_notifications.sql` extends that same device, outbox, receipt, retry, and invalid-token pipeline
to durable trip-reaction, trip-comment, and comment-reply activity. Chat writes use a five-second
sliding debounce and one pending row per room, then Expo collapse/tag/thread keys keep each delivered
room burst grouped in the system tray. Social writes are deduplicated by their source interaction,
exclude self-actions, and reset the existing item to unread when a reaction changes.

A Worker chat or social write wakes the singleton `PushDeliveryDurableObject` through private RPC,
and the five-minute cron recovers failures; local/Docker polls every five seconds when
`APP_EXPO_ACCESS_TOKEN` is set. The coordinator chains one bounded provider batch per Durable Object
alarm, so Expo network waits never serialize an active room. Claims prevent duplicates, sends use
Expo's 100-device batches, and receipt/device writes are combined into parameter-capped SQL
statements so the worst batch remains below D1 Free's 50-query invocation ceiling. Completed and
terminal delivery history is purged after 30 days. The token is a server secret; leaving it empty
deliberately disables delivery.
See `../../docs/chat-architecture.md` for the product decisions, threat boundaries, and release
checklist.

## Rate limits

Login is the most expensive request this API serves -- Argon2id at 19 MiB is slow by design
-- so an unthrottled login endpoint is both a password-guessing channel and a way to
exhaust the CPU budget of the very Durable Object that exists to afford that hash. Both
budgets are counted _before_ the password is verified, so a refused attempt never reaches
Argon2.

Two budgets guard login, because one attacker is not one shape: a per-address budget stops
a single source working through a password list, and a per-account budget stops a
distributed attempt on one member where every request arrives from somewhere new.
Registration, resend, and code entry are bounded per address. Password-reset requests and
confirmation attempts have both per-address and per-account budgets, so distributed attempts
cannot escape the limit; comment creation is bounded per member, since it is authenticated and
the account is the honest identity to count.

The counter is a database row rather than process memory because there is no process to
hold it: Workers spreads requests across isolates that share nothing, and Docker is a
different runtime again. A fixed window costs one upsert; at a window boundary a caller can
send up to twice the limit across two adjacent windows, which is the accepted price. The
limiter fails open -- it must never be the reason nobody can sign in, and every endpoint it
guards needs the same database for its real work anyway.

Callers are identified from `CF-Connecting-IP`, which Cloudflare writes and a client cannot
forge. `X-Forwarded-For` is believed only when `APP_TRUST_PROXY_HEADERS=true`, and then only
its rightmost hop, because a client can prepend to that header and would otherwise mint a
fresh identity per request. Identities are stored as a keyed fingerprint: the limiter needs
to know two requests came from the same caller, not who that caller is.

Registration itself carries a second limit that is not about rate but about correctness.
`resend-verification` has always refused to mail the same address twice inside
`APP_EMAIL_VERIFICATION_RESEND_SECONDS`; `register` reaches the same code by the same route
and did not, so it would mail any address on demand without limit. It now honours the same
clock, and inside the window it leaves the parked attempt untouched rather than replacing
it -- which also means the code already in that person's inbox keeps working instead of
being invalidated by a request they did not make. A code whose expiry has passed protects
nothing, so it does not hold up a fresh attempt.

A verification code is fingerprinted against the parked password hash as well as the
address. Registering an address someone else has already started replaces the parked
credentials; without that binding the code already delivered would still verify, and would
create the account holding the second registrant's password. Deploying this invalidates
codes issued by the previous build, which expire within
`APP_EMAIL_VERIFICATION_TTL_MINUTES` anyway.

## Housekeeping

Three things grow on their own and nothing used to shrink them: `refresh_tokens` gained a row per
login and per refresh and rotation only ever soft-revokes, `pending_registrations` kept every
signup nobody came back to finish, and a failed object delete was logged and forgotten.

Neither deployment target has a scheduler that covers the other -- a Worker `scheduled()` handler
would not run for the Docker deployment, and the Docker deployment has no cron of its own -- so the
sweep rides along with `register`, `login`, and `refresh`: the requests that create these rows in
the first place. It runs at most once every `SWEEP_INTERVAL_SECONDS` per runtime instance, is
bounded by a per-pass batch size so a long-neglected table is worked off over successive passes
rather than in one stall, and can never fail the request that carried it.

Expiry is the safe line to cut refresh tokens on: an expired token fails signature validation
before any lookup, so its row can prove nothing the clock has not already proven, and a revoked
but unexpired row is left alone because it is the evidence that detects a replay. Unfinished
signups are kept far past their code's expiry, because `resend-verification` reads that row for
the name and password hash it needs -- sweeping on expiry alone would turn "my code ran out" into
"start over".

## Tests and quality checks

```powershell
python -m pip install -e ".[local]" pytest==9.1.1 pytest-asyncio==1.4.0 httpx==0.28.1 ruff==0.16.2
python -m pytest
ruff check src tests
```

Tests cover query plans for the statements whose cost must not grow with the archive, rate
limits and the caller identification behind them, pending approval, admin
authorization/state transitions, concurrent refresh-token grace, member-wide journal reads with author-scoped writes, suspension withdrawing shared content,
idempotent creates/uploads/comments, cursor pagination, one-level comment threading, reaction
replacement, comment deletion permissions, cascading deletes, and stale-version conflicts.

Adding a JSON route also means adding it to `body_bearing_api_request` in `request_limits.py`.
The Worker and Durable Object entry points reject a declared body on any path they believe takes
none, so a route missing from that predicate returns `413` in production while working normally
under a local ASGI server. `tests/test_worker_routing.py` covers each write route's framing.

## Cloudflare Free deployment boundary

The journal endpoints use bounded pages and a fixed, small number of D1 operations per request so
they can fit the Free plan's 50-subrequest ceiling. The old bulk sync endpoint could not provide
that guarantee and is intentionally absent from the runtime API.

Workers Free allows 10 ms of CPU per top-level HTTP invocation, while secure Argon2id exceeds that
in a native benchmark. The Worker entry point therefore forwards login, registration, and
password-reset requests that perform password hashing to the
configured private SQLite-backed `PasswordAuthDurableObject`, whose request CPU allowance is
separate and large enough for the unchanged password profile. Binding/quota errors fail closed with
503; password work never falls back to the top-level Worker.

Large multipart parsing and private photo content materialization run in the separate SQLite-backed
`PhotoIoDurableObject`. The entry point forwards only the exact photo PUT and content GET routes,
after the same single percent-decoding pass used by the ASGI adapter. Instances are sharded by the
canonical photo UUID, so unrelated images do not serialize while upload and content access for one
photo converge. Binding/quota/dispatch failures return a generic 503 and never fall back to the
top-level Worker.

All remaining non-chat requests—including health, CORS preflight, validation/error paths, and ordinary
FastAPI/Pydantic/JWT work—execute in one private SQLite-backed `ApiRuntimeDurableObject`. Those
Python paths do not yet have remote evidence that they reliably fit the top-level Free-plan 10 ms
CPU allowance. The entry point therefore performs only bounded request framing/routing and a binding
fetch; a missing binding, exhausted quota, or dispatch failure returns generic 503 and never falls
back to top-level ASGI execution. FastAPI is constructed globally following Cloudflare's supported
Python pattern, so the approved remote upload must also report a compressed script within the Free
3 MB limit and `startup_time_ms` below the separate 1-second startup limit.

The general runtime singleton is a deliberate low-traffic launch trade-off, not horizontal scaling.
It has one JavaScript thread; asynchronous requests can interleave at awaits, but CPU-heavy work and
shared dependencies can still create a common throughput/head-of-line bottleneck during bursts.
Requests to all five object namespaces share the Free Durable Object request and duration
allowances. Profile concurrent traffic and active duration remotely; if the association outgrows
this boundary, adopt a reviewed stable-key shard or a paid/native runtime rather than assuming the
Free allowance scales per class. Photo correctness remains enforced by D1 uniqueness/atomic write
predicates and does not assume that asynchronous object requests execute strictly serially.

Chat REST and socket paths use `ChatRoomDurableObject`, deterministically
sharded by canonical chat UUID. It owns only realtime coordination; D1 authorization, sequences,
events, and history remain canonical. An admin redaction committed through the general runtime
signals the target room through private Durable Object RPC so connected clients catch up promptly.
The singleton `PushDeliveryDurableObject` is a fifth namespace dedicated to alarm-driven Expo
outbox/receipt work, preventing provider latency from blocking a room or the general API singleton.

The locked Python ASGI adapter queues the request stream before application middleware runs. The
Worker entry point and all four HTTP/ASGI Durable Object boundaries therefore inspect framing
first. Current JSON/multipart routes require one valid `Content-Length`; normal bodyless routes require none but
reject a non-null body stream or positive declared length. Missing required framing returns 411,
invalid framing returns 400, and a declared over-limit/disallowed body returns 413 before
`asgi.fetch`. JavaScript `Headers` may expose repeated `Content-Length` fields as one comma-combined
value; that representation is invalid and rejected. The ASGI streamed counter remains defense in
depth and supplies native-runtime coverage.

The controlled React Native and Next.js clients materialize their JSON/FormData requests and are
expected to receive generated framing. Confirm that behavior with remote Android, iOS, and admin
smoke tests before release. A falsely low declared length reaches the ASGI counter only after the
current Worker adapter has queued the platform-provided stream, so edge HTTP framing enforcement is
still part of the security boundary; do not describe the application counter as a pre-read Worker
memory limit for that residual case.

This is a practical zero-cost launch boundary for a small association, subject to the shared Free
Durable Object quotas and singleton concurrency. Add reviewed edge throttling and verify all four
HTTP dispatch paths plus the push coordinator's alarm/RPC recovery, ordinary-request concurrency,
and duration remotely before launch. Python Workers
remain beta, so managed OIDC (keeping D1 `status`/`role`) or Workers Paid remain sensible future
hardening paths. See `../../docs/architecture.md` for the evaluated trade-off.

## Manual Cloudflare setup (do not run until you intend to configure Cloudflare)

1. Install the verified Wrangler 4.129.0 and `uv`, then install the Worker development group:
   `uv sync --group dev`.
2. Copy `wrangler.toml.example` to `wrangler.toml`.
3. Manually create D1 and R2 resources, keep R2 public-development/custom-domain access disabled,
   then put their actual identifiers in `wrangler.toml`. Authenticated API reads are the only
   supported media path.
   Review the singleton `PASSWORD_AUTH`, sharded `PHOTO_IO`, singleton `API_RUNTIME`, singleton
   `PUSH_DELIVERY`, and per-room `CHAT_ROOM` Durable Object bindings plus their SQLite-backed class
   exports; Wrangler creates those private namespaces only when an explicitly approved deployment
   is run.
4. Review the target account/database and every SQL file, capture a recoverable D1 backup/Time
   Travel point, then use Wrangler's migration ledger rather than executing files ad hoc. From
   `apps/api`, run
   `npx wrangler@4.129.0 d1 migrations list <database-name> --remote`, inspect the exact pending
   set, and only then approve
   `npx wrangler@4.129.0 d1 migrations apply <database-name> --remote`. The configured
   `d1_migrations` table records successful files and a failed migration is rolled back. Run `list`
   again and explicitly verify the expected tables, refresh-token `issued_at` column, journal
   indexes, foreign-key cascades, and a restore before deployment. Migrations `0007` and `0008` are
   intentionally not rerunnable outside that ledger: `0008` adds `users.email_verified_at`, creates
   `email_verifications`, and backfills every pre-existing account as verified so accounts created
   before email verification existed are not locked out of login. Apply it **before** deploying the
   Worker; the login path reads that column and a Worker running ahead of the migration returns 500.
   `0009` then creates `pending_registrations`, moves every remaining unverified `users` row into it
   (name, email, and password hash survive; the carried-over challenge is stored already expired so
   a fresh code must be requested), and drops `email_verifications`. Review that move against the
   real data before approving it: it deletes those `users` rows.
   Migration `0017` creates the core chat schema and fixed virtual community room, and `0018` adds
   attachment metadata plus media-only message constraints; apply both before deploying code that
   exposes `/api/v1/chats` or the room Durable Object.
   Migration `0023` adds optional chat-image preview metadata; apply it before deploying the chat
   loading improvements. Old attachments retain a zero preview size and continue to serve originals.
   If a database predates the ledger, stop and perform an audited schema/data baseline; never mark
   files applied or replay them by guesswork.
5. Register the first admin through the deployed API, then manually update that known user's
   `role='admin'` and `status='active'` in D1. Review the email and database target carefully.
6. Set `APP_JWT_SECRET` with at least 32 cryptographically random characters as a Worker secret.
   Never put it in `wrangler.toml` or source control.
7. Set exact dashboard origins in `APP_ALLOWED_ORIGINS`; wildcard origins are intentionally not
   supported. Browser WebSocket origins use the same list. React Native's platform-supplied API
   origin is normalized and accepted automatically; no wildcard is needed for the native client.
   7b. For transactional email, set `APP_SMTP_HOST`, `APP_SMTP_PORT`, `APP_SMTP_SECURITY`,
   `APP_SMTP_USERNAME`, `APP_EMAIL_FROM_ADDRESS`, and `APP_EMAIL_FROM_NAME` in `wrangler.toml`
   `[vars]`, and set `APP_SMTP_PASSWORD` as a Worker secret. Cloudflare refuses outbound port 25,
   so use 587 with `starttls` or 465 with `ssl`; port 25 is rejected before any connection is
   attempted. Publish SPF/DKIM/DMARC for the sending domain, then send one real registration and
   one approval through the deployed Worker and confirm both arrive: the Workers SMTP transport
   talks to `cloudflare:sockets` and cannot be exercised from a local test run. While
   `APP_SMTP_HOST` is empty the Worker logs each message and members never receive a code, so
   registration cannot complete.
   7c. Set `APP_EXPO_ACCESS_TOKEN` as a Worker secret to enable push delivery. Keep the five-minute
   `[triggers].crons` entry: acknowledged messages wake the coordinator for immediate delivery,
   while the scheduled pass recovers provider/network failures, checks receipts, and purges expired
   chat audit, socket-ticket, and completed/terminal push history.
   Send a real notification to Android and iOS development builds before release; Expo Go is not
   the production push environment.
8. Before exposing the API publicly, manually configure reviewed edge or gateway rate limits for
   `POST /api/v1/auth/login`, registration/password-reset routes, `POST /api/v1/auth/refresh`, photo
   upload/content, and abusive general API traffic. Add measured per-member trip/storage quotas for
   the initial association and a scheduled expiry-indexed refresh-token pruning procedure before
   growth can exhaust D1/R2 or their daily allowances.
   Cloudflare Rate Limiting/WAF rules are one deployment option; another host can provide its own
   equivalent. The portable application deliberately does not assume a particular edge vendor.
   Test the rules for shared networks and trusted administrator access, monitor rejected requests,
   and do not treat CORS as abuse protection. Reconcile every live D1 media reference, including
   ready/attached/retained `chat_attachments`, against R2 before removing confirmed orphan
   attempts; never delete objects using bucket age alone.
9. Verify password dispatch, multipart photo PUT/authenticated content GET, chat REST/socket
   dispatch, and representative ordinary/health/error requests with `uv run pywrangler dev`.
   Exercise concurrent ordinary calls
   and inspect CPU, duration, and head-of-line latency. Confirm that Android, iOS, and the admin BFF
   supply `Content-Length` for body-bearing requests, and exercise 400/411/413 framing failures.
   During an explicitly approved remote versions upload/deploy, inspect Wrangler's compressed bundle
   size and `startup_time_ms`; require at most 3 MB and less than 1,000 ms respectively. Deploy only
   after explicit developer approval, using the current manual Cloudflare workflow.

The Worker reads secrets/config and D1/R2 bindings from `request.scope["env"]` for every request;
it does not depend on process environment mutation. Production does not run migrations at startup.
