# Architecture

GeoFishingAssociacion is a backend-first fishing journal and member-chat application. The API and
Cloudflare D1 are the authoritative source for every journal and chat record. The mobile application
keeps only credentials and short-lived caches on the device; it does not accept a durable mutation
until the API confirms it.

This design matches the current product: members record completed trips, browse one shared
journal, view saved locations, attach photos, and react and comment on each other's trips. It
also provides direct, group, and universal community conversations. It deliberately does not carry
the cost and conflict surface of an offline command log; failed chat bubbles remain transient and
must be retried explicitly with their stable UUID.

```mermaid
flowchart LR
    subgraph Phone[Expo mobile application]
        UI[Expo Router screens]
        Query[TanStack Query<br/>memory cache]
        Session[SecureStore<br/>tokens + account shell]
        Images[Expo Image<br/>bounded cache]
        UI --> Query
        UI --> Session
        UI --> Images
    end

    subgraph Edge[Cloudflare]
        API[Thin Python Worker<br/>framing guard + dispatch]
        PasswordDO[Private password-auth<br/>Durable Object]
        PhotoDO[Private sharded media-I/O<br/>Durable Objects]
        RuntimeDO[Private general API runtime<br/>Durable Object]
        ChatDO[Private per-room chat<br/>Durable Objects + WebSockets]
        PushDO[Private singleton push delivery<br/>Durable Object + alarms]
        D1[(D1 canonical data)]
        R2[(R2 private media)]
        API -->|login, registration, password reset| PasswordDO
        API -->|trip/chat media PUT and content GET/HEAD| PhotoDO
        API -->|chat metadata REST and socket paths| ChatDO
        API -->|every remaining non-chat request| RuntimeDO
        PasswordDO --> D1
        PhotoDO --> D1
        PhotoDO --> R2
        RuntimeDO --> D1
        RuntimeDO --> R2
        RuntimeDO -.->|admin-redaction signal RPC| ChatDO
        ChatDO --> D1
        ChatDO -.->|push wake-up RPC| PushDO
        PushDO --> D1
    end

    subgraph Admin[Next.js admin]
        Browser[Dashboard UI]
        BFF[Route handlers<br/>HttpOnly cookies]
        Browser --> BFF
    end

    Query -->|bounded REST reads and writes| API
    Images -->|authenticated, cached reads| API
    BFF -->|server-side bearer token| API
```

## Mobile decisions

- TanStack Query owns remote journal state. Its cache is intentionally not persisted and mutations
  are never queued for a later connection.
- Zustand owns session and transient UI state only. Access and refresh tokens plus a minimal,
  non-authoritative account shell remain in one versioned `expo-secure-store` snapshot; journal
  records never do. Serialized writes and a monotonic session generation prevent a late refresh,
  logout, or account transition from restoring or mixing credentials.
- App foregrounding and network reconnection revalidate stale queries. Journal state has no polling
  or background synchronization. An open chat room alone polls ordered events every 10 seconds
  while its room WebSocket is unavailable, including on local/Docker deployments.
- Screens retain previously fetched in-memory data while refreshing and always expose loading,
  empty, error, retry, and pull-to-refresh states. An offline device may display an already-rendered
  screen, but cannot create, edit, delete, or claim that a mutation succeeded.
- Reactions are the single exception, and a narrow one: the tapped state is written into the
  in-memory query cache before the server answers and rolled back if the request fails. Nothing is
  persisted and nothing is queued, so the app still never reports a save it was not given. A heart
  that waits for a round trip reads as broken. Comments stay pessimistic for the mirror-image
  reason: a comment that appears and then vanishes reads as lost.
- The journal tab is the club feed and the profile tab is the member's own trips. Both are the
  same paginated endpoint, narrowed by `?author=me` for the profile, and each scope is a separate
  infinite-query cache under a shared prefix so a write invalidates both without either screen
  ever rendering the other's rows. Both render the same card, so the delete confirmation and the
  reaction failure path live in one shared hook rather than being copied per screen.
- Journal rows use cursor pagination. The map requests compact point records rather than nested trip
  details. Details are fetched only when a member opens a trip.
- `expo-image` provides lazy decoding plus memory/disk caching. Selected photos are resized and
  converted on the device before upload, with a bounded count and concurrency. These files are
  cache artifacts, not durable journal copies.
- Every create, comment, and photo upload uses a client-generated UUID. An identical retry after an ambiguous
  timeout therefore addresses the same server resource instead of creating a duplicate; reusing a
  trip UUID with changed form data returns a conflict rather than a false success. Updates and
  deletes carry the last server version and fail with a conflict when stale. Destructive trip
  deletion also carries the last visible photo count, so media added on another device invalidates
  the delete.

## API decisions

The V1 mobile contract is direct REST rather than an operation envelope:

- `GET /api/v1/journal/overview` returns the caller's own counts and latest trip in one request.
- `GET /api/v1/trips` is cursor-paginated and returns feed-ready rows for the shared journal.
  `?author=me` (or a member id) narrows it without a second endpoint.
- `GET /api/v1/trips/points` returns a bounded map projection across every member.
- `GET /api/v1/trips/{id}` returns one aggregate readable by any active member.
- `POST /api/v1/trips`, `PUT /api/v1/trips/{id}`, and
  `DELETE /api/v1/trips/{id}` are server-authoritative mutations.
- `PUT /api/v1/trips/{trip_id}/photos/{photo_id}` is an idempotent multipart upload of one media
  item, photo or video; the declared content type decides which limit applies.
- `GET /api/v1/photos/{photo_id}/content` re-checks visibility before returning private media.
- `GET /api/v1/members` is a bounded id-and-name directory, used to tag trip companions.
- `GET`/`POST /api/v1/trips/{id}/comments`, `GET /api/v1/comments/{id}/replies`, and
  `DELETE /api/v1/comments/{id}` carry the conversation on a trip.
- `PUT`/`DELETE /api/v1/trips/{id}/reaction` and `GET /api/v1/trips/{id}/reactions` carry the
  member's single reaction and the aggregate.

## Read and write boundaries

Reading and writing are separate authorizations, and this is the core of the shared journal:

- **Reads are member-wide.** A trip, its photos, comments, and reactions are visible to every
  active member. Visibility is a property of the record, not of who is asking.
- **Writes stay authorship-scoped.** Every trip mutation still carries `user_id` at the database
  boundary. A member who can read a trip and tries to edit or delete it gets `403`, not `404`:
  collapsing both into "not found" would tell them a trip visible on their own feed does not
  exist. A trip that genuinely does not exist still returns `404`.
- **Nested rows follow the author, not the caller.** `details()` scopes photos with
  `p.user_id = t.user_id`. Scoping them to the caller was correct while a trip was only readable
  by its writer; under public reads it would serve every visitor an empty trip.
- **Suspension is the moderation lever.** Every shared surface joins `users` and requires
  `status='active'`, so suspending a member withdraws their trips, comments, reactions, and photos
  from the feed, the map, and the counts without deleting anything.

Client UUIDs and route parameters are identifiers, never proof of ownership. Writes use server
timestamps, server-controlled versions, and database constraints. Deleting a trip removes its
database descendants -- now including its comments and reactions -- and then best-effort deletes
referenced objects. Operators must retain a D1-reference-to-R2 reconciliation procedure because D1
and R2 cannot participate in one atomic transaction. Age-only lifecycle deletion is not safe
because live and orphan objects share the same prefix.

## Trip media, baits and companions

One `photos` table holds both stills and clips: it already carries `content_type`, so a second
table would buy nothing and split every count, cap, and cleanup path in two. Videos get their own
byte ceiling because that ceiling is the peak memory a media request costs the Worker, which reads
and writes each object whole. `cover_photo_id` prefers a still, and `cover_content_type` says which
kind was chosen, so a feed card can badge a video-covered trip instead of decoding video bytes as
an image -- and no list surface ever mounts a player.

A trip's baits are a list (`baits_json`), because a day is rarely fished on one bait and a journal
that records only the first loses the part worth reading back. The retired `initial_bait` /
`current_bait` columns stay NOT NULL and keep the comma-joined spelling, and the response mirrors
it back as a computed `bait` field, so the migration is reversible and an installed client keeps
rendering trips across the deploy.

Companions are stored as an `{id, name}` snapshot resolved from `users` at write time, not as bare
ids resolved on read. Reading is the hot path: resolving ids per trip would add a fan-out query to
every feed page and can exceed D1's per-statement parameter limit at 50 trips. The snapshot costs
one bounded lookup on the low-frequency write path and nothing at all on reads. The name is always
the directory's, never the client's, and an id that no longer belongs to an active member is
dropped rather than rejected, so a later suspension cannot block an unrelated edit. Guests without
an account remain free text in `participants_json`.

## Reactions and comments

Reactions are one row per `(trip_id, user_id)`: the primary key is the whole identity of the row,
so changing a reaction replaces it, repeating a request re-asserts the same end state, and the
count cannot be inflated by a retry. `PUT` sets, `DELETE` clears; clearing a reaction that is not
there is a success because the requested end state already holds. The allowed set is a SQL `CHECK`,
so adding a reaction type needs a reviewed migration rather than a client release.

Comment threads are exactly one level deep. A reply points at a top-level comment, and a reply can
never become a parent; both guards live in the `INSERT`'s `WHERE` clause rather than in a preceding
read, so a parent cannot be deleted or a trip retracted between the check and the write. Arbitrary
nesting would make a thread's page size, and therefore its D1 read cost, unbounded. Listing a
trip's comments returns each root with an opening preview of its replies, gathered for the whole
page in one windowed query rather than one query per root; the full thread is a separate paginated
request.

Comments carry no `version` and no `deleted_at`. They cannot be edited, so there is no lost-update
window for optimistic concurrency to protect, and a delete is a real delete that cascades to the
replies written underneath. A comment can be removed by its author, by the owner of the trip it
sits on, or by an administrator.

The shared feed's ordering predicate no longer has a `user_id` prefix, so
`idx_trips_started_live` is load-bearing rather than an optimization: without it every global
cursor page degrades from an index seek into a scan of the live trip set.

Photo UUIDs are create-once and immutable. Retrying a completed upload returns its existing
metadata without another object write; replacing an image creates a new UUID/URL. That keeps
ambiguous retries cheap and prevents an authenticated image cache from serving old bytes beneath an
unchanged key.

The original sync tables remain in existing databases as inert compatibility data so the cutover
does not require a destructive migration. The sync router, schemas, and repository have been
removed; `/api/v1/sync` is not mounted and new code never writes those tables. They can be removed
in a separately reviewed retention migration after any legacy-client window has ended.

## Cloudflare free-tier shape

The initial Cloudflare footprint is one thin API Worker, one D1 database, one private R2 bucket, and
five private SQLite-backed Durable Object classes. Separate namespaces isolate password work,
media I/O, general non-chat API work, per-room chat coordination, and singleton alarm-driven push
delivery. Trip media and chat attachment upload/content requests are sharded by canonical media UUID,
while chat metadata and signal requests are sharded by canonical chat UUID. Static admin assets
can be hosted at Cloudflare, but the
current Next.js BFF requires a Worker-capable deployment rather than a static Pages export.

The data path is designed around free-plan limits:

- Every API request performs a small, fixed number of D1 binding operations, well below the free
  plan's per-invocation subrequest limit.
- Feed predicates and sort order have matching indexes, cursors avoid deep `OFFSET` scans, and
  response limits are capped.
- `GET /api/v1/trips/points` is capped at 200 rows. That bound was effectively unreachable while
  the map showed one member's spots; across the whole association it is a real ceiling, and past
  it the map silently shows only the most recent spots. Raising the number is not the fix, because
  the response is materialized in one Worker invocation -- a bounding-box or cursor contract is,
  and it is a release requirement before the club's live trip count approaches 200.
- Journal revalidation is event-driven; chat uses socket signals with bounded REST recovery.
- Photos, videos, voice notes, and allowlisted files are size/count bounded and stored in R2 rather
  than D1. Chat attachment metadata and claims remain canonical in D1.
- A pre-parser limiter caps ordinary bodies at 64 KiB and exact media upload routes at the
  configured media ceiling plus bounded multipart framing/form overhead; each endpoint applies the
  per-kind limit after validating the actual bytes.
- D1 and R2 usage must be monitored; free allowances are hard failure thresholds, not automatic
  paid overage.

The planning baseline (checked 2026-08-21) is:

| Resource        | Free allowance relevant to this application                                                          |
| --------------- | ---------------------------------------------------------------------------------------------------- |
| Workers         | 100,000 requests/day, 10 ms CPU/request, 50 subrequests/request, 3 MB compressed script, 1 s startup |
| D1              | 5 million rows read/day, 100,000 rows written/day, 5 GB account storage; 500 MB/database             |
| R2              | 10 GB-month, 1 million Class A and 10 million Class B operations/month; free egress                  |
| Durable Objects | 100,000 requests and 13,000 GB-s/day; SQLite-backed objects are available on Free                    |

Treat these as launch budgets rather than capacity targets. Recheck the official
[Workers](https://developers.cloudflare.com/workers/platform/limits/),
[D1](https://developers.cloudflare.com/d1/platform/pricing/),
[R2](https://developers.cloudflare.com/r2/pricing/), and
[Durable Objects](https://developers.cloudflare.com/durable-objects/platform/pricing/) pages before
provisioning because plan limits can change.

Cloudflare Workers Free currently allows only 10 ms of CPU per HTTP invocation, while the secure
Argon2id password profile takes more than that even in a native benchmark. The top-level Worker
therefore never performs password hashing or verification. It forwards the exact login,
registration, and password-reset requests to a private SQLite-backed Durable Object, whose HTTP invocations have a
30-second default CPU allowance and are available on the Free plan. If that binding or quota is
unavailable, authentication fails closed with a retryable 503; it never falls back to a weak hash or
top-level Argon2.

Ordinary FastAPI routing, Pydantic validation, JWT work, and response serialization also lack a
remote proof that they reliably fit the top-level 10 ms Python Worker allowance. Every request not
claimed by the password, photo, or per-room chat boundary therefore fails closed through one private
`ApiRuntimeDurableObject`; health checks, preflight handling, validation errors, and unknown paths
are included. For each request, the top-level entry point performs only bounded URL/header
normalization, request-body framing checks, deterministic object selection, and forwarding. The
module follows Cloudflare's global FastAPI construction pattern; an approved remote upload must
still prove the separate compressed-script and startup limits. It never falls back to ASGI when a
binding, quota, or dispatch fails.

Using one general object intentionally trades peak concurrency for the simplest honest Free launch
boundary. A Durable Object instance has one JavaScript thread; asynchronous requests can interleave
at awaits, but CPU-heavy work and shared dependencies can still create a common throughput and
head-of-line bottleneck. All five namespaces also consume the account's shared
100,000-request/day and 13,000 GB-s/day Free allowances. That is acceptable only for the
association's initially small traffic and must be verified with remote concurrency, duration, and
quota monitoring. If bursts outgrow the singleton, shard the general runtime by a reviewed stable
tenant/member key without weakening the dedicated password/photo predicates, or move to a
paid/native runtime. Do not create random shards that defeat request coordination or claim more
Free capacity than the shared quota.

Multipart parsing and materializing bounded photo bytes can also exceed the top-level Free CPU
budget. The exact `PUT /api/v1/trips/{trip_id}/photos/{photo_id}` and authenticated
`GET /api/v1/photos/{photo_id}/content` routes therefore execute in private
`PhotoIoDurableObject` instances. PUT and GET for one canonical photo UUID share a shard, while
unrelated photos do not contend. Dispatch mirrors the ASGI adapter's single percent-decoding pass,
and the object rechecks the route boundary. A missing binding, exhausted quota, or dispatch failure
returns a generic retryable 503 and never falls back to parsing or materializing the payload in the
top-level Worker.

`ChatRoomDurableObject` runs authorized room REST paths and hibernatable WebSockets on one stable
object per canonical chat UUID. D1 remains the sole source for membership, messages, monotonic
message/event sequences, read state, reports, audit, tickets, and push work; the object carries only
availability and typing signals. Clients recover every signal through the ordered REST event stream.
The virtual community is therefore one intentionally hot coordination object and must be load-tested.
Large attachment bodies bypass that hot room object: the top-level router recognizes only the exact
upload/content shapes and sends them to the attachment-UUID media shard. The API still performs the
same membership and parent-message authorization inside that private shard.
An Expo transactional outbox is claimed atomically by the singleton `PushDeliveryDurableObject`.
Room writes wake it through private RPC, and it chains one 100-device batch per alarm invocation so
provider waits do not block room traffic. Bulk receipt/outcome writes keep a worst-case batch below
D1 Free's 50-query and 100-bound-parameter limits. A five-minute Worker cron wakes recovery, checks
receipts, and purges retained history; local/Docker uses a five-second loop only when its server-side
Expo access token is configured.

Starlette/FastAPI receive middleware rejects malformed/repeated lengths before parsing and counts
actual body chunks, stopping after the first over-limit chunk. The locked Python Worker ASGI
adapter, however, queues the platform request stream before application middleware. A pre-ASGI
guard is therefore mandatory at the Worker and all four HTTP/ASGI Durable Object boundaries: current
JSON/multipart routes require one valid `Content-Length`, while routes whose contract has no body
reject a non-null body stream or positive declared length. Missing required framing, invalid
framing, and excessive/disallowed bodies return 411, 400, and 413 respectively with generic
non-cacheable JSON. If JavaScript `Headers` coalesces duplicate lengths, the resulting comma form is
rejected rather than trusted.

This removes pre-parser JSON/multipart amplification for the controlled clients, which materialize
their JSON/FormData and are expected to receive platform-generated lengths. Remote Android, iOS,
and admin tests must prove that framing. A falsely low length is caught by the ASGI byte counter
only after the current Worker adapter has queued the stream; Cloudflare's edge framing enforcement
remains part of the boundary for that residual case.

This is the selected zero-cost launch shape for a small association, not a claim of unlimited free
capacity. Protect the password routes with reviewed rate limiting, monitor both Worker and Durable
Object quotas, and remotely smoke-test all four HTTP dispatch boundaries, the push alarm/RPC path,
concurrent ordinary requests, password operations, and multipart upload/private-content forwarding
before launch. Python Workers
remain beta. A future production-hardening option is managed OIDC with D1 `status`/`role`
authorization; Workers Paid is the simpler alternative when self-hosted authentication or traffic
outgrows the free boundary. Neither option requires another journal data migration.

The mobile binary is distributed through the native stores/Expo tooling, not hosted by Cloudflare.
For the first zero-cost deployment, run the small administrator dashboard locally against the
public HTTPS API. Its current Next.js route-handler BFF cannot be exported as a static Pages site;
an OpenNext deployment needs another Worker and must separately prove that SSR and route handlers
fit the Free CPU budget. The API remains the authorization boundary, so a local dashboard does not
weaken member or administrator permissions. Do not make the dashboard public until its secure-cookie,
cross-isolate refresh, and Worker CPU smoke tests pass.

## Authentication and account state

- Passwords are Argon2id hashes; plain-text passwords are never persisted.
- Password recovery uses a short-lived, attempt-limited email code whose keyed fingerprint is
  bound to the current password hash. Completing a reset consumes the code and revokes every
  stored refresh-token session.
- Access JWTs are short lived and refresh JWTs rotate on use. Only a SHA-256 refresh-token
  fingerprint and the claims needed to reconstruct a token are persisted. A direct retry within a
  10-second grace window receives the identical successor after its fingerprint is verified. Reuse
  outside the window, after another rotation, after logout/suspension, or with inconsistent stored
  claims revokes the family.
- Registration creates a `pending` user. The API permits journal access only for an `active` user
  and checks that status on every protected request.
- The mobile shell may retain credentials through a temporary transport failure, but it does not
  treat a cached active status as authoritative during startup. The member gets a retry gate until
  `/auth/me` succeeds.
- The admin BFF keeps tokens out of browser JavaScript. FastAPI remains the authorization boundary
  for every administration action.

## Cutover and recovery

The repository states that no deployment has occurred, so this migration is a clean pre-release
cutover: there is no installed journal to import. If that assumption is ever false, do not ship a
build that simply removes SQLite. First ship a transition build that stops new offline writes,
drains every outbox and pending photo, verifies the server copy, and only then removes local data.

Backend-first makes server recovery a release requirement. D1 Time Travel is useful but is not the
only backup plan, and R2 objects need their own recovery/retention procedure. Test restoring both
metadata and photos before treating the deployment as production-ready.
