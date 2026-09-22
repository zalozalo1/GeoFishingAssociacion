# Chat architecture and implementation practices

This document records the production boundary for GeoFishing chat. The original review covered
Cloudflare Durable Objects, Workers, D1, Expo Notifications, OWASP WebSocket, Apple, and Google Play
on 2026-08-27. Mobile synchronization and push reliability were reviewed against TanStack Query v5,
Expo SDK 57, and Cloudflare guidance again on 2026-09-07.

## Product contract

Chat is available only to active members and has three conversation types:

- A direct conversation is unique for an unordered pair of members. Blocking either direction
  prevents new direct-chat interaction; it does not hide messages in shared rooms.
- A named group has one owner, optional administrators, and at most 50 active members. The owner
  and administrators manage membership; ordinary members may leave.
- The community conversation is a fixed virtual room available to every active member. It cannot
  be left or have a manually maintained membership list.

The chat release includes replies, one of six reactions per member and message, typing, unread and
seen state, per-chat mute, push notifications, group management, reporting, direct blocking, and
image, short-video, conservative-file, and voice-note attachments. Authors may edit a text caption
or unsend the whole message for 15 minutes; attachments are immutable after send. Unsent messages
remain as tombstones so sequence, replies, and moderation context stay coherent. Search, pinning,
end-to-end encryption, and a durable offline outbox remain outside this release.

## State and real-time flow

```mermaid
sequenceDiagram
    participant App as Expo app
    participant Room as Per-chat Durable Object + REST runtime
    participant D1 as D1 canonical store
    participant Push as Push-delivery Durable Object

    App->>Room: POST message with client UUID (Worker dispatch)
    Room->>D1: authorize + atomic ordered write
    D1-->>Room: canonical message and event sequence
    Room-->>App: acknowledged canonical message
    Room-->>App: event.available (no message content)
    Room->>Push: private RPC wake-up
    Push->>D1: claim one outbox row
    App->>Room: GET ordered events after last sequence
    Room->>D1: membership-authorized catch-up
    D1-->>App: canonical events/messages
```

D1/SQLite is the sole durable source for conversations, messages, reactions, membership, read
state, reports, audit evidence, socket tickets, and push delivery state. One hibernating Durable
Object instance per chat coordinates connected sockets and transient typing only. It never becomes
a second message database. REST remains useful when WebSockets are unavailable, and reconnecting
clients recover from the ordered event stream rather than trusting that every socket frame arrived.
Administrator redaction runs in the general API object because its route is not room-scoped; after
the D1 transaction commits, private Durable Object RPC signals the affected room. Signal failure
does not roll back moderation because reconnect/polling still discovers the canonical event.

Messages and events have independent monotonically increasing per-chat sequences. A client applies
only contiguous events; a gap triggers catch-up. A server-directed resync discards the affected
in-memory room cache and reloads canonical details/messages. Client-provided UUIDs make an ambiguous
send retry address the same message, and a failed bubble is kept only in memory for manual retry.
Hydration splits 100-message/event pages into queries with at most 100 bound parameters, including
the seen-receipt query that binds each message twice, so SQLite tests do not hide D1-only failures.
Maximum-size group membership is inserted in multi-row statements for the same reason: neither the
100-parameter statement limit nor the Free plan's 50-query invocation limit is allowed to depend on
how many of the permitted 50 members are present.

## Attachment lifecycle

The client creates the message UUID and attachment UUIDs before uploading. Each raw upload is
authorized against the current member, room, and future message, validated by byte size and file
signature, and written under a server-generated opaque object key. A repeated attachment UUID with
the same immutable metadata is an idempotent retry; conflicting reuse is rejected and never
overwrites the original object. Storage keys and user filenames never become authorization data.

The final message write includes an ordered attachment-ID list. One D1 transaction creates the
message and claims only ready attachments belonging to the same sender, room, and draft-message
UUID. Consequently, a partial upload is never visible and an attachment cannot be stolen by another
message. The message creation hash includes the ordered IDs, so a lost response can be retried
without duplicating either the message or its media.

The launch limits are deliberately conservative: up to four images, or one video, voice note, or
general file; 40 MiB combined; 10 MiB per image, voice note, or file; and 25 MiB per video. Mobile
also limits video to 60 seconds and voice notes to five minutes. General files are limited to PDF,
UTF-8 plain text, and CSV and always download through the native share sheet instead of rendering
inside a WebView. Declared MIME types and extensions are hints only: the API derives a canonical
type from the bytes and rejects mismatches, empty bodies, unsupported executable/script file types,
and over-limit content. Path components and control characters are stripped from display filenames;
the cleaned name is bounded and never used as an object-storage key. This repository does not
include malware scanning or content-disarm/reconstruction: the narrow allowlist, download-only
handling, `nosniff`, and sandbox policy are launch containment, not a scanner. Do not widen the
allowlist until a quarantine-and-scan pipeline has been designed and tested.

Width, height, and duration are currently client-provided presentation metadata; byte ceilings and
signature/type agreement are the server-enforced controls. If clip duration, embedded metadata
removal, or codec safety becomes a moderation/security boundary, route uploads through a trusted
media probe/transcode service before marking them ready rather than trusting those client fields.

Attached objects live in the private media store. Reads join the attachment back to a live message
and re-run current chat access checks before returning any cache or conditional response. Video and
voice playback use authenticated single-range requests with `206`, `Content-Range`,
`Accept-Ranges`, and `416` for invalid ranges. File responses use a sanitized RFC 5987 download
name; every response is private and `nosniff`.

Abandoned uploads expire. Unsend and moderator redaction deny member access immediately while the
object is retained with restricted moderation evidence for the same 30-day window as text audit
copies, after which bounded maintenance removes metadata and bytes. A failed object deletion enters
the existing orphan ledger for retry.

## Authorization and transport

Every REST read and mutation verifies the active account and its current membership at the object
level. A chat or message UUID is an identifier, never authorization. The virtual community room
uses active-account status as membership. Suspended accounts lose access immediately, while their
historical messages remain labeled in room history unless a moderator redacts them.

The app obtains a short-lived, one-use, room-scoped socket ticket through authenticated REST. The
ticket travels in `Sec-WebSocket-Protocol`, not a URL query or log-prone bearer token. The room
object consumes it during the upgrade and accepts only an allowed origin, the reviewed subprotocol,
and secure `wss://` production traffic. Configured browser origins are exact and normalized; the
native React Native origin is accepted when it is the API's own normalized origin. An absent Origin
is allowed only because the one-use authenticated ticket is still mandatory for non-browser native
clients. Reauthorization happens on reconnect and ticket renewal.

Socket frames are deliberately small and non-canonical:

- server to client: `event.available` and bounded typing state;
- client to server: bounded typing state only;
- no message bodies, credentials, SQL identifiers, or arbitrary event payloads.

The room object validates JSON shape and type, rejects oversized frames, rate-limits typing, clears
typing on disconnect/timeout, and hibernates idle sockets. Logs must contain connection/chat/user
identifiers and aggregate outcomes, never ticket values or message text.
Typing signals include the display name loaded from the active account at ticket/frame validation,
which lets the virtual community room render identity without materializing an unbounded member
list. A suspended socket is refused on connect and closed when it next attempts a typing frame.

## Message consistency and retention

- Message creation allocates the next message sequence and event sequence with the canonical write.
  Reusing a message UUID with identical content returns the existing result; changed content is a
  conflict.
- Edits and unsends require the author's expected message version and the 15-minute server-time
  window. A stale version is a conflict. The previous body is copied to restricted audit storage
  before mutation.
- A reply stores both its target UUID and a bounded author/body snapshot. Later edit, unsend, or
  moderation does not make the conversation structure disappear. Media-only replies also retain a
  bounded attachment-kind preview, never an object key or URL.
- Reactions are keyed by `(message_id, user_id)`, so a member has exactly one reaction and repeated
  PUT/DELETE requests assert an end state instead of inflating counts.
- Audit copies for edit, unsend, and moderation expire after 30 days. Normal application routes
  cannot read them. Retention cleanup must be scheduled and observable.

## Moderation and store-policy controls

Members can report a message with a fixed category and bounded details. Evidence is snapshotted at
report time so an author cannot erase the case by editing or unsending. The administrator dashboard
shows a bounded surrounding context and supports dismiss, redact, or suspend. Each resolution is
attributed and idempotent; administrators cannot use a chat report to suspend themselves.

Direct blocking prevents either participant from creating or sending in their direct conversation.
It does not erase shared group/community history or silently remove another member. This preserves
the meaning of public club discussions while meeting the need to stop private contact.

## Mobile behavior

TanStack Query owns acknowledged remote chat state. Zustand/local component state owns typing and
pending/failed bubbles only. A private AsyncStorage snapshot persists the first chat-list page and
up to eight rooms with forty recent messages each, details, and their event cursors. The snapshot
expires after 24 hours and is capped at 400,000 characters; rooms are dropped together when the
cap is exceeded. It is restored only for the matching active account, immediately marked stale,
and removed on logout/account change. Outbound commands are not persisted. On foreground,
network restoration, socket signal, or sequence gap, the open room catches up from REST. Reconnect
uses capped exponential backoff with jitter, ticket acquisition is single-flight, stale callbacks
are ignored, and the app owns at most one room socket. A successful open always catches up because
the event that causes the server to expire a 15-minute socket is not sent over that expired socket.
When the Durable Object upgrade is unavailable (including local Uvicorn/Docker), the foreground
ticket endpoint returns an explicit unavailable capability without minting a ticket. The foreground
room then polls every 10 seconds without WebSocket retries; canonical chat remains usable but
realtime typing is unavailable.

Chat details and history load concurrently. Each message page includes `latest_event_sequence`,
captured before its message reads, so initial catch-up cannot skip a write racing either request.
An older API without that field falls back to sequence zero and canonical resynchronization.
Room caches survive 30 minutes without an observer and are still cleared on session identity
changes. The list warms details and the first message page for its three most recent rooms, one
room at a time; pressing any row starts that room's fetch before navigation. An uncached room shows
its list title and a chat-shaped skeleton while loading, and enables interaction only after canonical
details and messages arrive. Cached messages render during background refresh. Automatic list
refreshes do not activate the user's pull-to-refresh spinner.

Incoming canonical snapshots win equal-version cache ties: reactions and read receipts do not
increment the text-edit version. Pending reaction variables overlay that canonical state until
acknowledgement/catch-up completes, so rapid taps remain visible and failed reactions cannot roll
back newer text, other members' reactions, or seen receipts. Writes run in order. Catch-up is
single-flight per QueryClient/room and discards responses after the room cache/session is cleared.
A failed resync never advances the event cursor.
Empty catch-up polls do not invalidate the chat list. An authoritative room 404 removes cached
history and list previews, and the room renders an error instead of continuing to show stale data.

Message enrichment (attachments, reactions, read receipts, reply targets) uses a single D1 batch.
The SQL statements keep their existing parameter bounds. Membership, latest-message, and block
reads for chat summaries run concurrently; authorization and event-watermark ordering remain intact.

Chat images use account/room/attachment/variant-specific local files, a shared download per image,
and at most three concurrent downloads. Files are reused before fetching; the image file cache is
trimmed to 96 MiB. Session changes cancel queued work and prevent late response bodies from writing
private files after logout. A decode failure removes the cached file so retry downloads clean bytes.

New image uploads optionally include a JPEG preview (640px longest side, quality 0.65, at most
256 KiB and smaller than the full image). Chat bubbles request `?variant=preview`; the fullscreen
viewer continues to request the full image. Previews are stored under the original opaque R2 key
plus `.preview`, share its authorization and retention lifecycle, and participate in the immutable
upload hash. Older clients and attachments work without previews; this does not backfill old images.

### Deploying the loading improvements

Apply `0023_chat_image_previews.sql` before deploying this API; its reads require the new column.
Then deploy the API and publish the mobile JavaScript through EAS Update to the installed APK's
channel and compatible runtime, with the same public API environment used for that build.
The app version, runtime policy, native dependencies and native updater configuration are unchanged.
No new APK is needed for an existing compatible EAS-enabled installation. A local Expo export only
validates the bundle; it does not publish an update or run remote migrations.

Only a focused room owns the socket. Initial connection is quiet; a failed connection shows the
reconnect status. A stalled socket handshake expires after 10 seconds, and a foreground open
socket still checks REST every 30 seconds to recover a missed signal.

Push registration happens only after an active session and explicit OS permission. Notifications
route only through validated chat IDs, suppress foreground presentation for the room currently open,
and contain the minimum preview data. A device registration must be disabled or transferred during
logout/account change before another account can receive the previous member's notifications.
Community notifications default to muted to avoid turning the universal room into an unavoidable
alert source.

Android creates the `chat-messages` high-importance channel before requesting permission/tokens.
Visible chat pushes explicitly use high delivery priority and default sound. Foreground suppression
applies only to the focused, active room. Receiving a notification refreshes chat previews/unread
counts, while taps are handled only after authenticated navigation is mounted. Registration retries
transient failures with capped backoff, preserves token-rollover signals arriving during a request,
and times out stalled Expo token acquisition after 15 seconds. It pauses in background/offline and
uses the original session generation for the device write.

The composer stages selected media in app-owned cache storage so failed sends can be retried with
the same IDs. Images are resized and re-encoded before upload; files are copied into the cache;
voice notes use the platform audio recorder with an explicit start/stop control. Uploads run before
the message commit and the pending bubble shows progress. Successful acknowledgement, explicit
discard, logout, and cache clearing remove private temporary/downloaded files. Images render through
authenticated requests, video and voice players send bearer headers, and generic files are first
downloaded to an attachment-ID-based cache path and then opened with the native share sheet.

## Capacity and operations

The community room is intentionally one coordination atom and therefore the likely hot Durable
Object. Before release, load-test connection churn, broadcast latency, typing rate limits, ordered
catch-up, and message bursts against that single room. Monitor connected sockets, frame rejection,
reconnect rate, D1 rows read/written, sequence conflicts, push backlog age, provider errors, and
report-queue age. A throughput problem is not solved by randomly sharding canonical room order;
first reduce signal fan-out/work, then introduce a reviewed partitioning design that preserves one
logical sequence.

Push uses an idempotent transactional outbox keyed by chat event and recipient. Delivery workers
atomically claim one row, split delivery into provider batches of 100 devices, retry transient and
missing results with backoff and a bound, and disable invalid tokens from provider receipts. Receipt
inserts and outcome/device updates are grouped into parameter-capped SQL statements: even a provider
batch in which all 100 devices are invalid uses about 15 D1 queries, safely below the Free limit of
50 per invocation. A singleton `PushDeliveryDurableObject` owns provider I/O and chains one bounded
batch per alarm invocation, keeping network waits and backlog processing out of latency-sensitive
room objects. Message writes await the short private RPC that persists its wake-up alarm before
acknowledging the message; a five-minute cron is the recovery path,
checks receipts, and purges retention. Local/Docker polls every five seconds. The server-side Expo
access token is optional unless enhanced push security is enabled for the EAS project. Message
acknowledgement never depends on the push provider. Delayed retries and abandoned claims keep a
future alarm scheduled; a new room message wakes the coordinator ahead of that backoff. Temporary
per-device rejections retry only recipients without an accepted ticket, avoiding duplicate sends
to recipients already accepted in the same batch.
Do not pass bare Python coroutines into JavaScript `ctx.waitUntil`: the borrowed proxy can be
destroyed before execution. Await the durable scheduling RPC; the provider request belongs in the
coordinator alarm. The same rule applies to room signals after moderator redaction. Runtime smoke
checks must exercise an actual message POST with a connected WebSocket and confirm that its outbox
row drains without invoking Cron. Compare `chat_events.created_at` to the corresponding
`chat_push_receipts.created_at` when diagnosing dispatch latency; an empty queue alone does not prove
timely delivery, and a provider receipt does not prove the phone displayed a notification.
Muted rooms, the sending member, suspended accounts, and the user's currently open room are
excluded where the available server/device signal permits it. Completed and terminal delivery
records are retained for 30 days for diagnosis, then purged with their receipt rows so notification
bookkeeping does not grow forever.

## Release checklist

The Android 1.1.0 chat-loading release uses version code 18 and the existing `preview`
EAS channel. Its explicit runtime version remains `1.0.0`: the changes use native modules
already present in Android 1.0.0 (version code 17), allowing those installations to receive
the update without reinstalling. Keep the app version and native runtime separate; change
the runtime and build a new binary whenever native dependencies or native behavior become
incompatible. Apply migration `0023_chat_image_previews.sql` and deploy the API before
publishing the mobile update. EAS Update changes JavaScript and app configuration; the
version shown in Android system settings changes only when a new APK is installed.

- Run migrations and query-plan tests on both SQLite and D1-compatible paths.
- Exercise direct uniqueness, two-way blocking, group ownership/limit, community access, and every
  cross-room object-level authorization case.
- Exercise idempotent send/reaction/read/report retries and stale edit/unsend conflicts.
- Exercise attachment UUID conflicts, cross-room/owner claim attempts, MIME-signature mismatches,
  exact byte limits, incomplete-upload cleanup, range `200`/`206`/`416`, and authenticated playback.
- Prove socket ticket expiry, single use, room scope, origin/subprotocol checks, size/rate limits,
  disconnect cleanup, hibernation, and ordered REST recovery after dropped signals.
- Prove logout/account-switch push privacy, mute behavior, invalid-token cleanup, notification deep
  links, and no banner for the currently open room.
- Prove report evidence survives edit/unsend, administrator actions are attributed, and 30-day audit
  cleanup cannot be invoked from member routes.
- Load-test the community room and set alerts before enabling it for all accounts.

## Primary references

- [Cloudflare Durable Objects rules and coordination model](https://developers.cloudflare.com/durable-objects/best-practices/rules-of-durable-objects/)
- [Cloudflare Durable Objects WebSocket hibernation](https://developers.cloudflare.com/durable-objects/best-practices/websockets/)
- [Cloudflare Workers production best practices](https://developers.cloudflare.com/workers/best-practices/workers-best-practices/)
- [Cloudflare D1 read replication and consistency](https://developers.cloudflare.com/d1/best-practices/read-replication/)
- [Cloudflare D1 platform limits](https://developers.cloudflare.com/d1/platform/limits/)
- [OWASP WebSocket Security Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/WebSocket_Security_Cheat_Sheet.html)
- [OWASP API1:2023 Broken Object Level Authorization](https://owasp.org/API-Security/editions/2023/en/0xa1-broken-object-level-authorization/)
- [OWASP File Upload Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html)
- [Cloudflare R2 Workers API](https://developers.cloudflare.com/r2/api/workers/workers-api-reference/)
- [Expo Audio](https://docs.expo.dev/versions/v57.0.0/sdk/audio/)
- [Expo DocumentPicker](https://docs.expo.dev/versions/v57.0.0/sdk/document-picker/)
- [Expo FileSystem](https://docs.expo.dev/versions/v57.0.0/sdk/filesystem/)
- [Expo Sharing](https://docs.expo.dev/versions/v57.0.0/sdk/sharing/)
- [Expo Video](https://docs.expo.dev/versions/v57.0.0/sdk/video/)
- [Expo notifications API](https://docs.expo.dev/versions/v57.0.0/sdk/notifications/)
- [Expo push delivery and receipt guidance](https://docs.expo.dev/push-notifications/sending-notifications/)
- [Expo SDK 57 Notifications API](https://docs.expo.dev/versions/v57.0.0/sdk/notifications/)
- [TanStack Query optimistic updates](https://tanstack.com/query/latest/docs/framework/react/guides/optimistic-updates)
- [TanStack Query cache defaults](https://tanstack.com/query/latest/docs/framework/react/guides/important-defaults)
- [Apple App Review Guidelines: user-generated content](https://developer.apple.com/app-store/review/guidelines/)
- [Google Play policy: user-generated content](https://support.google.com/googleplay/android-developer/answer/9876937)
