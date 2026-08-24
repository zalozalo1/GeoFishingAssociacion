# Mobile architecture evaluation

## Product and stack fit

The Expo SDK 57 application is a completed-trip journal: a member creates or edits a trip, browses
a feed, opens details, views saved coordinates, and attaches photos. It is not currently a live
catch/event tracker. Expo Router, strict TypeScript, React Native lists, SecureStore, and the shared
visual primitives are sound foundations for that product.

The previous device-SQLite/outbox/background-task design was optimized for a different workflow.
It duplicated every server entity, introduced conflict and migration states into the UI, retried
radio work in the background, and made account suspension only eventually enforceable. That cost is
not justified when a completed trip can be submitted with a deliberate online save.

The important pre-cutover risks were:

- screens read directly from SQLite, so removing it before direct journal endpoints would erase the
  application's only data path;
- list, summary, map, edit, and detail screens had no shared remote-state lifecycle;
- original-resolution selections and full photo downloads could dominate memory, upload time, and
  Cloudflare operations;
- several screens lacked first-load, retry, refresh, and mutation-conflict states;
- the map is a WebView that downloads executable renderer assets from public CDNs and then receives
  precise trip markers; top-level navigation and native messages are constrained, but they cannot
  contain compromised in-page code, so a bundled/pinned or native renderer is a store-release gate;
- the large trip form combines location, weather, media, and review concerns, making future live
  catch entry difficult to add safely.

The read surfaces left over from the abandoned live-session model have since been removed. Per-fish
catches and per-event timelines had no writer anywhere in the product, so every count they fed was
structurally zero; a trip now reports its outcome through the 1-5 star rating and the catch review.
Migration 0013 drops the `catches` and `trip_events` tables, along with `sync_operations` and
`sync_changes`: nothing had read or written them since that model was removed, so every fresh
database was still creating four tables and five indexes that only cost writes.

## Selected mobile practices

The backend-first implementation follows these rules:

1. **Separate server and client state.** TanStack Query owns journal responses in memory. Zustand
   owns session and transient interface state. One atomic, versioned SecureStore snapshot contains
   tokens plus the minimal cached account shell needed to show pending status; that shell never
   authorizes journal access. Serialized generation checks prevent stale refresh/account writes.
   No journal query or mutation queue is persisted.
2. **Make connectivity honest.** A mutation succeeds only after an API acknowledgement. Transport
   failures keep the editable form/draft visible and offer retry; they never show a false saved
   state. Startup revalidates `/auth/me` before entering protected routes.
3. **Fetch for the screen.** The home screen uses one overview resource, the journal uses cursor
   pages, the map uses a compact capped projection, and details are fetched on demand. Foregrounding
   and reconnection revalidate stale data; there is no polling or background sync.
4. **Make retries safe.** The client assigns a UUID before trip creation and before each photo
   upload. Updates/deletes send the last server version. Ambiguous retries therefore do not create
   duplicates, and stale edits become visible conflicts.
5. **Bound media work.** A trip accepts at most eight selected photos. Images are resized to a
   maximum 1920-pixel edge and converted to JPEG before upload. Expo Image handles lazy decoding and
   replaceable memory/disk caching; private media requests include authorization.
6. **Render mobile states deliberately.** Data screens expose loading, empty, error/retry, stale
   refresh, and pull-to-refresh states. Mutations disable duplicate submission and show actionable
   errors. Existing content remains visible during a background refetch.
7. **Respect device layout.** Screens use safe-area insets, keyboard-aware forms, minimum touch
   targets, flexible wrapping, and constrained content widths rather than fixed phone dimensions.
   Long collections remain virtualized and stable keys are server UUIDs.
8. **Invalidate narrowly.** A successful mutation refreshes overview/list/map plus the affected
   detail instead of clearing all application state. Signing out or changing account clears the
   entire query cache to prevent cross-account disclosure.

## Performance and release bounds

| Surface | Bound or behavior |
| --- | --- |
| Journal | Cursor pagination; no unbounded `OFFSET` or full-history preload |
| Map | Compact point DTO, server capped at 200 records |
| Details | One aggregate fetched only when opened |
| Photos | Maximum 8 selections; 1920 px JPEG preprocessing; private cached rendering |
| Refresh | App foreground/network events and explicit pull-to-refresh; no polling |
| Persistence | Credentials/account shell only; query/image cache is replaceable and mutations are never queued |
| Conflict | Optimistic server version required for edit/delete |

Release acceptance requires testing a small and large phone, large text, keyboard overlap, slow and
lost connections, expired credentials, stale edit conflicts, partial photo failure, list
pagination, memory pressure while scrolling photos, and account switching. Native builds should be
profiled in release mode; development-mode timings are not meaningful performance evidence.

## Deliberate follow-ups

- Bundle and pin the renderer or replace the WebView map with native MapLibre after adopting an Expo
  development build. Before public store distribution, review CDN/tile privacy, attribution,
  caching, and supply-chain exposure; precise journal coordinates must not be entrusted to mutable
  third-party page code merely because top-level navigation is blocked.
- Split the trip form into focused, memoized sections if catch/event authoring is ever designed.
  Its read surface has been removed rather than left showing permanent zeroes, so reintroducing it
  means adding write endpoints, UI, and the matching read contract together.
- Add device-level end-to-end coverage for authentication recovery, pagination, conflict recovery,
  and partial photo upload before store release.

The complete trust boundaries and API contract are in [architecture.md](architecture.md).
