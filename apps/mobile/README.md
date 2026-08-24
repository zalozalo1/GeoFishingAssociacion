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
Server state uses TanStack Query 5. Photos render through `expo-image` with authenticated requests and
memory/disk caching. New photos are resized to a maximum 1920-pixel edge and encoded as JPEG before
upload; each trip accepts at most eight selected photos.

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
- `GET /api/v1/trips/points`
- `GET /api/v1/trips/{id}`

Trip writes use client-generated UUIDs and optimistic version checks:

- `POST /api/v1/trips`
- `PUT /api/v1/trips/{id}`
- `DELETE /api/v1/trips/{id}?version=N&photo_count=N`

Photos use an idempotent client-generated photo UUID and authenticated multipart upload to
`PUT /api/v1/trips/{trip_id}/photos/{photo_id}`. The `file` field is required and `captured_at` is
included. If only some uploads fail, the trip remains saved and failed photo drafts remain selected so
the member can retry with the same IDs. Photo content renders from
`GET /api/v1/photos/{photo_id}/content`.

## Maps and weather suggestions

The Map tab uses the supported `react-native-webview` with MapLibre GL JS and key-free OpenFreeMap
tiles. It includes an accessible list fallback, fit/recenter controls, and retry behavior. Map tiles and
MapLibre CDN assets require internet access. The current page downloads executable renderer assets
from third-party CDNs and then receives precise trip markers. Top-level navigation controls do not
protect those locations if a CDN script is compromised. Before a public native-store release,
bundle and pin the renderer or move to native MapLibre; at minimum complete an explicit map-provider,
privacy, attribution, and supply-chain review and disclose the third-party location processing.

Current and historical weather suggestions come from Open-Meteo. Suggestions are optional and must be
accepted explicitly; a failure never blocks manual condition entry. Review Open-Meteo licensing and
usage terms before commercial distribution.
