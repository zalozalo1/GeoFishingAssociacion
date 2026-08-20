# GeoFishingAssociacion mobile

Offline-first Expo/React Native fishing journal. All fishing actions commit to `expo-sqlite` before any network request. Authentication tokens and the device sync ID use `expo-secure-store`; photos are copied into the app document directory.

V1 targets iOS and Android. A web target is intentionally not included because the journal relies on native SQLite, secure storage, location, background tasks, and durable local photo files.

## Toolchain

Generated August 13, 2026 from the official Expo SDK 57 template. Expo's compatibility matrix pins React Native 0.86.2, React 19.2.3, and TypeScript 6.0.x. Native packages use `npx expo install` compatible versions rather than unrelated npm-latest React Native versions.

## Run locally (no deployment)

1. Install the repository's required Node version and run `npm install` at the repository root.
2. Copy `.env.example` to `.env`. Its `EXPO_PUBLIC_API_URL=auto` setting derives the API host from the current Expo/Metro LAN address during local development, so normal DHCP address changes do not require editing the file. Keep FastAPI exposed on port 8000 with `API_BIND_ADDRESS=0.0.0.0` when using Docker and a physical phone.
3. Start FastAPI separately, then run `npm run dev:mobile` from the root (or `npm start` here).
4. Run `npm run typecheck` and `npm run lint` before committing.

No deployment command or automatic deployment configuration is included.

`auto` is for local LAN development. Metro's tunnel mode does not expose FastAPI. Preview and production builds must use an explicit reachable HTTPS API URL because the Expo development host is not embedded in those builds.

## FastAPI contract

Auth uses `POST /api/v1/auth/register`, `/login`, `/refresh`, `/logout`, and `GET /api/v1/auth/me`. Registration intentionally stores no token; a pending member returns to login after approval.

Sync uses `POST /api/v1/sync` with the backend's versioned operation envelope: numeric pull cursor, idempotent UUID operation/device/entity IDs, entity versions, tombstones, and discriminated `trip`, `event`, `catch`, and `photo` payloads. Applied and duplicate acknowledgements remove only the matching immutable operation snapshot; conflicts remain queued and are rebased to `server_version + 1` under V1's documented client-wins policy. A newer local edit coalesces the queued full-state mutation under a fresh operation ID, so an acknowledgement already in flight cannot delete it. Incoming server changes are version-gated. SQLite `PRAGMA user_version` migrations preserve journals across upgrades. Every local query is scoped to the authenticated user.

Photo metadata syncs through the same outbox, after which the local binary uploads as authenticated multipart field `file` to `PUT /api/v1/photos/{photo_id}/content`. Failed uploads remain pending.

Sync triggers when connectivity returns, the app becomes active, the user taps **Sync now**, and via best-effort OS background task (minimum 15 minutes; the OS controls actual timing). Failure never blocks recording.

## Maps and weather suggestions

The Map tab uses Expo SDK 57's supported `react-native-webview` with MapLibre GL JS and the
key-free OpenFreeMap tile service. It shows saved trip pins, fit/recenter controls, a selected-trip
preview, and an accessible list fallback. Trip entry forms let the member tap or drag a pin while
retaining manual coordinate inputs. Every map can open in a safe-area-aware full-screen modal, and
the map canvas resizes with the modal and device. No Google Maps SDK key is required. Map tiles and MapLibre CDN
assets still require internet access, so an accessible list fallback and explicit retry state remain
available when the map cannot load. OpenFreeMap, OpenMapTiles, and OpenStreetMap attribution is shown
inside the map.

Current and historical weather suggestions come from Open-Meteo and include mean-sea-level pressure,
air temperature, wind, precipitation, cloud cover, and a condition summary. Weather selection is kept
separate from an optional member-written description for unusual conditions. A member must explicitly
accept suggested conditions; accepted air temperature, wind, pressure, summary, source, and observation time are saved. Weather
failures never block saving. The hosted Open-Meteo free tier is suitable for evaluation and
noncommercial use and requires attribution; use an appropriate commercial plan or self-hosted service
before commercial distribution.
