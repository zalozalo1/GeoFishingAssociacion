# GeoFishingAssociacion mobile

Backend-first Expo/React Native fishing journal for iOS and Android. The server is authoritative for
trips, journal totals, map points, photos, reactions, and comments. TanStack Query keeps a short-lived,
in-memory UI cache only; it is not persisted and it is cleared whenever the authenticated account
changes. Authentication tokens and a minimal non-authoritative account shell remain in
`expo-secure-store`; journal records never do.

The app requires a connection to create, edit, delete, or upload a trip. Existing query data stays on
screen during background refresh failures, with an explicit retry action. A cold start never opens
protected screens from a cached active user alone: `GET /api/v1/auth/me` must verify the session first.

## Toolchain

Generated from Expo SDK 57 and pinned to React Native 0.86.2, React 19.2.3, and TypeScript 6.0.x.
Server state uses TanStack Query 5. A write corrects the cache in place rather than invalidating
the feed prefix: invalidating makes a mounted infinite query refetch _every_ page it holds, so a
member ten pages into the feed paid ten round trips because one card's comment count moved by one.
An edit writes back the trip the server just returned, a delete removes the row, a comment or
reaction moves a number the client already knows the size of, and a photo upload re-reads that one
trip because only the server decides which item becomes the cover. Creating a trip is the one case
that still refetches -- a back-dated trip does not belong at the top, so only the server can place
it -- and the cached pages are trimmed to the first one beforehand so it costs a single request.
The pure transforms behind this live in `src/services/trip-cache.ts` and are tested directly.

`TripPostCard` is memoized, and both screens that render it pass handlers built once with
`useCallback` rather than a closure per row. The two go together: a fresh closure per card
makes every card's props new and skips the memo entirely, which matters more now that a
reaction or comment updates the cache in place and therefore re-renders the list.

Images are fetched by handing the access token to the image loader, which means they miss
the refresh-on-401 that `apiFetch` performs. A failed load asks for a fresh token once --
single-flighted, so a screenful of stale images produces one refresh -- and the new token
arrives through the token store, rebuilding the source. Uploads take a form _factory_
rather than a built `FormData`: a body already handed to `fetch` cannot be replayed, and a
120-second upload window is long enough for a 15-minute token to expire underneath it. Photos render through `expo-image` with authenticated requests and
memory/disk caching. New photos are resized to a maximum 1920-pixel edge and encoded as JPEG before
upload. Videos play through `expo-video`, which sends the same bearer token with its own request;
adding it means the native project must be rebuilt, so a JS-only reload will not pick it up. Each
trip accepts at most eight media items -- photos and videos share the cap.

## Run locally

1. Install the repository's required Node version and run `npm install` at the repository root.
2. Copy `.env.example` to `.env`. `EXPO_PUBLIC_API_URL=auto` derives the API host from the current
   Expo/Metro LAN address for local development. Keep FastAPI reachable on port 8000 from the device.
3. Start the API, then run `npm run dev:mobile` from the root (or `npm start` here).
4. Run `npm run typecheck`, `npm run lint`, and `npm test` before committing.

`auto` is development-only. Preview and production builds must set `EXPO_PUBLIC_API_URL` to an
explicit public HTTPS origin. This is compatible with a free Cloudflare front door for the API; the
mobile binary itself is distributed through an Expo/native build channel, not deployed to Cloudflare.
Keep photos behind the same authenticated API contract even when their bytes are stored in R2.

## Backend contract

Auth credentials use one versioned SecureStore snapshot with serialized, generation-checked writes
so logout and account changes cannot race a late refresh. Auth uses
`POST /api/v1/auth/register`, `/login`, `/refresh`, `/logout`, and
`GET /api/v1/auth/me`.

Journal reads are direct server queries:

- `GET /api/v1/journal/overview`
- `GET /api/v1/trips?limit=&cursor=` with an opaque cursor
- `GET /api/v1/trips/points?north=&south=&east=&west=&limit=`
- `GET /api/v1/trips/{id}`

Trip writes use client-generated UUIDs and optimistic version checks:

- `POST /api/v1/trips`
- `PUT /api/v1/trips/{id}`
- `DELETE /api/v1/trips/{id}?version=N&photo_count=N`

Photos use an idempotent client-generated photo UUID and authenticated multipart upload to
`PUT /api/v1/trips/{trip_id}/photos/{photo_id}`. The `file` field is required and `captured_at` is
included. If only some uploads fail, the trip remains saved and failed drafts remain selected so
the member can retry with the same IDs. Media content renders from
`GET /api/v1/photos/{photo_id}/content`.

## Chat and notifications

The Chats tab includes the fixed community room, unique direct conversations, and named groups.
Room screens support replies, six reactions, image/video/file/voice messages, edit/unsend, read
receipts, typing, mute, failed-send retry, member roles, leaving, direct blocking, and message reporting. Chat data is canonical on the
server. Only pending/failed bubbles and typing are held in component memory; there is deliberately
no persistent offline outbox that could send stale text from a previous account.

The composer can resize JPEG images, select or record a short video, choose a PDF/TXT/CSV file, or
record a voice note. Attachments upload before the message commit and retain their message/media
UUIDs on retry. Authenticated images render inline, video and voice playback use authorized ranged
content requests, and files download to an attachment-ID cache path before the native share sheet
opens them. A native rebuild is required after adding the audio/document/file-sharing modules.

Cloudflare deployments use one hibernatable WebSocket Durable Object per room. Frames only announce
that ordered REST events are available or carry bounded typing identity/state. Every connection
open, foreground/network transition, and sequence gap performs REST catch-up, and connection
attempts are single-flight so a lifecycle race cannot leave an orphan room socket. Local Uvicorn
and Docker do not expose that Durable Object upgrade. Their authenticated ticket response explicitly
reports `realtime_available: false`; the app then stops WebSocket acquisition/reconnect attempts and
polls every 10 seconds, so messages/reactions still update without noisy failed upgrades, but typing
is not realtime.

Notification registration occurs only for an active authenticated account after OS permission.
The same registration receives grouped chat bursts plus reaction, comment, and reply activity.
An authenticated activity screen owns server-backed read/unread state and links each item to the
related trip (opening comments for comment activity); the app icon badge combines chat and activity
unread totals. Routes accept only validated chat/trip UUIDs and notification IDs, and a foreground
chat banner is suppressed for the room already open. Logout removes the current physical device
registration as part of the refresh-family revoke; the client also makes a best-effort delete before
logout. The API's `APP_EXPO_ACCESS_TOKEN` is a server secret and must never be added to
`EXPO_PUBLIC_*` configuration.

Remote push notifications require a native development/preview/production build with the project
configured for Expo push credentials; Expo Go is suitable for the rest of the UI but is not the
release push environment. The app detects Expo Go before loading `expo-notifications`, so chat and
the rest of the application continue to run there without attempting unsupported remote-push APIs.
Test notification tap routing, account switching, Android channels, iOS permission states, and both
foreground/background behavior on real devices before publishing.

## Trip media

One endpoint carries both kinds; the declared content type tells them apart. Videos are capped at
60 seconds of recording and at `APP_MAX_VIDEO_BYTES`, and both limits are checked against the picked
asset before any bytes leave the phone, so an oversized library clip fails immediately instead of
after a long upload. A rejected item in a multi-selection is reported by name and the rest of the
selection is kept.

Playback is always opt-in. A `VideoView` holds a decoder, a surface, and a network reader, so no
feed, grid, or card ever mounts one: a video-covered trip shows a badged still and plays only on
its own page, where the member taps to start it.

## Maps and weather suggestions

The Map tab uses the supported `react-native-webview` with MapLibre GL JS and key-free OpenFreeMap
tiles. Spots load by region rather than all at once: the map reports the window the camera settles
on, the screen asks for the spots inside it, and every window it has already loaded is kept, so
panning back over covered ground draws instantly and asks for nothing. The requested window is
widened past the screen edge and snapped to a grid, so a small pan resolves to the window already
held instead of becoming another request; the pins on screen stay put while the next region loads. It includes an accessible list fallback, fit/recenter controls, and retry behavior. Map tiles and
MapLibre CDN assets require internet access. The current page downloads executable renderer assets
from third-party CDNs and then receives precise trip markers. Top-level navigation controls do not
protect those locations if a CDN script is compromised. Before a public native-store release,
bundle and pin the renderer or move to native MapLibre; at minimum complete an explicit map-provider,
privacy, attribution, and supply-chain review and disclose the third-party location processing.

## Fishing spots and companions

The trip form's fishing spot field searches OpenStreetMap through the same Photon geocoder as the
map, filtered with `osm_tag` to water features -- rivers, streams, canals, lakes, reservoirs, bays,
seas, beaches, springs, wetlands and marinas -- so searching "Rioni" offers the river rather than
the district. A thin result set widens to an ordinary search, and Nominatim covers a Photon outage.
Nothing is required: whatever the member types stands on its own, because a favourite bend often
has a name only they use. Choosing a match sets the spot name and drops the map pin together, so
the two cannot disagree. Both geocoders are public and shared, so lookups are debounced at 350 ms,
need at least two characters, and abort in flight.

"Fishing with" tags real members from `GET /api/v1/members` rather than taking typed names, and the
search is debounced and cached per term by TanStack Query. Guests without an account are still
recorded as free text in the same field.

Current and historical weather suggestions come from Open-Meteo. Suggestions are optional and must be
accepted explicitly; a failure never blocks manual condition entry. Review Open-Meteo licensing and
usage terms before commercial distribution.
