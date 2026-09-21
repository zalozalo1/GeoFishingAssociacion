# Docker guide

Docker is available for the FastAPI service, the Next.js admin dashboard, and an optional
Caddy HTTPS proxy. The Expo mobile application intentionally stays outside Docker because it
must run in Expo Go, an emulator, or a native device build.

Nothing in this repository deploys automatically. Every `docker compose` command below is a
manual developer or operator action.

Docker Engine is open source. Docker Desktop is free under Docker's current terms for personal
use, education, non-commercial open source, and small businesses with fewer than 250 employees
**and** under USD 10 million in annual revenue; larger commercial organizations and government
entities require a paid subscription. Confirm that the association fits the current license.

## What this mode runs

- One FastAPI/Uvicorn process with one worker.
- One Next.js standalone server process.
- A named Docker volume containing SQLite and, by default, local photo files.
- In the production file only, Caddy 2.11.4 for automatic HTTPS on two hostnames.

Keep the API at one replica while it uses SQLite; do not use `--scale api`. The admin's local
refresh coordinator is process-local, while FastAPI's bounded idempotency window protects normal
cross-process overlap. This small deployment still defaults to one admin replica and should be load
tested before scaling it.

The containerized API does **not** use Cloudflare D1. D1 is available through the Python Worker
entry point because it is a Worker binding. A container can use SQLite with local photos, or
SQLite with R2 through the S3-compatible adapter. The image includes both adapters.

## Requirements

- Docker Desktop 4.86.0 or a current Docker Engine installation.
- Docker Compose 5.3.1 or newer.
- At least 2 GB of memory available to Docker for building the two images.

The application images pin Python 3.13.15, Node.js 24.19.0, and Caddy 2.11.4 by exact tag and
multi-platform image digest. Review and update both the tag and digest together when upgrading.

## Run locally

Start Docker Desktop or the Docker Engine, then run these commands from the repository root:

```powershell
docker compose config
docker compose up --build
```

Open:

- Admin dashboard: `http://localhost:3000`
- API documentation: `http://localhost:8000/docs`
- API health: `http://localhost:8000/health`

The local Compose file uses a development-only JWT secret and binds both ports to loopback by
default. Open the containerized admin specifically through `http://localhost:3000`; its standalone
production runtime marks authentication cookies `Secure`, and browsers special-case localhost for
local development. A LAN hostname over plain HTTP is not equivalent. This stack is for development,
not an internet-facing server.

Register the future administrator normally so FastAPI hashes the password, then promote that
known account from another terminal:

```powershell
docker compose exec api python /app/scripts/promote_admin.py admin@example.com
```

For the standard Android Studio emulator, use this mobile API URL (`10.0.2.2` is specific to
that emulator's host network):

```dotenv
EXPO_PUBLIC_API_URL=http://10.0.2.2:8000
```

For the iOS Simulator on the same Mac that runs Docker, use:

```dotenv
EXPO_PUBLIC_API_URL=http://127.0.0.1:8000
```

For a physical phone, the API must listen on the LAN interface. Set this in the shell before
starting Compose and use the computer's LAN address in `apps/mobile/.env`:

```powershell
$env:API_BIND_ADDRESS = "0.0.0.0"
docker compose up --build
```

```dotenv
EXPO_PUBLIC_API_URL=http://192.168.1.50:8000
```

Replace the example IP and allow TCP 8000 through the development machine's firewall. The phone
and computer must be on the same network. Verify `http://192.168.1.50:8000/health` from the phone
or another LAN device before debugging Expo. If it fails, check the active-interface IP, firewall,
VPN, and guest-Wi-Fi/client-isolation settings. A Metro tunnel does not expose FastAPI.

These plain-HTTP URLs are for Expo Go or debug development. Use a reachable HTTPS API for any
installable preview or release build. Android release builds reject cleartext traffic by default;
do not weaken that production protection merely to keep a LAN URL.

`apps/mobile/.env.example` uses `http://localhost:8000`, which works only when the app runtime
shares the API host. It is wrong for a physical phone and the standard Android emulator. After
changing `apps/mobile/.env`, restart Metro or perform a full reload. Rebuild a standalone native
app because Expo inlines `EXPO_PUBLIC_*` values into the JavaScript bundle. These variables are
public configuration and must never contain secrets.

Stop the local stack without deleting its data:

```powershell
docker compose down
```

Do not add `-v` unless you deliberately intend to permanently delete the Docker database and
locally stored photos.

## Manual single-server deployment

This is a portable deployment option for one Linux VM or one existing server. Docker itself is
free, but it does not make a server, public IP, domain, or app-store account free. A provider's
free VM allowance can work for a small V1 installation, but its limits and eligibility can
change. The Cloudflare Worker/D1/R2 route remains the better zero-server option when its free
allowances fit the project.

Before exposing this stack, prepare:

1. A current Linux host with Docker Engine and Compose.
2. Two DNS records, such as `admin.example.com` and `api.example.com`, pointing to the host.
3. Inbound TCP 80/443 and UDP 443. Do not publish container ports 3000 or 8000.
4. A reviewed rate-limit or gateway rule for `/api/v1/auth/register`, `/login`,
   `/request-password-reset`, `/reset-password`, and `/refresh`.
   Caddy provides TLS here, but this configuration is not a WAF or abuse limiter.
5. An off-host backup destination and a tested recovery procedure.

Copy and edit the production environment file on the server:

```bash
cp .env.docker.production.example .env.docker.production
chmod 600 .env.docker.production
python3 -c 'import secrets; print(secrets.token_urlsafe(48))'
```

Put the generated value in `APP_JWT_SECRET`. Replace both example hostnames and make
`APP_ALLOWED_ORIGINS` a JSON array containing the exact HTTPS admin origin. Keep this file out of
source control. Compose environment variables remain visible to privileged operators through
container inspection, so protect Docker daemon access and the host. The application does not yet
support Docker's file-mounted `*_FILE` secret convention.

Set the optional server-only `APP_EXPO_ACCESS_TOKEN` to enable chat push delivery. The API then
drains its transactional outbox and checks receipts every five seconds; leaving the value empty
keeps delivery disabled without affecting chat history. Docker does not host the Cloudflare
per-room WebSocket objects, so the mobile app uses its 10-second ordered REST fallback and realtime
typing is unavailable on this deployment path.

With `APP_PHOTO_BACKEND=local`, SQLite and photos both live in the `geofishing_api_data` named
volume. To use R2 from the container, change it to `r2` and provide the R2 S3 endpoint, a bucket,
and narrowly scoped S3 API credentials in the same private environment file. D1 is not available
in this container mode.

Validate, build, and start only when you deliberately choose to deploy:

```bash
docker compose --env-file .env.docker.production -f compose.production.yaml config --quiet
docker compose --env-file .env.docker.production -f compose.production.yaml build --pull
docker compose --env-file .env.docker.production -f compose.production.yaml up -d
```

Caddy requests and renews certificates after DNS reaches the server. Check the result:

```bash
docker compose --env-file .env.docker.production -f compose.production.yaml ps
docker compose --env-file .env.docker.production -f compose.production.yaml logs --tail=100
curl --fail https://api.example.com/health
```

The admin trusts forwarded host/protocol headers only in this production file, where its port is
private and Caddy is the sole ingress. Do not publish port 3000 while that setting is enabled.

Register the first administrator through the public API, then promote that exact email:

```bash
docker compose --env-file .env.docker.production -f compose.production.yaml \
  exec api python /app/scripts/promote_admin.py admin@example.com
```

Finally set `EXPO_PUBLIC_API_URL=https://api.example.com` before producing a mobile build. This
value is public by design; never place credentials in an `EXPO_PUBLIC_*` variable.

The native container startup applies pending SQLite migrations. Take a backup and review new SQL
before replacing an existing API image. Cloudflare D1 migrations remain separate and manual.

## Backups

A named volume survives normal container replacement, but it is not a backup. The production
Compose file includes a manual `tools` profile that creates a SQLite Online Backup API snapshot,
adds local photos and a manifest, and writes a SHA-256 checksum under `backups/`.

For one point-in-time set of the database and local photo files, briefly stop API writes:

```bash
mkdir -p backups
docker compose --env-file .env.docker.production -f compose.production.yaml stop api
docker compose --env-file .env.docker.production -f compose.production.yaml \
  --profile tools run --rm backup
docker compose --env-file .env.docker.production -f compose.production.yaml start api
```

Copy both the `.tar.gz` and `.sha256` files to encrypted off-host storage. When R2 is enabled, the
archive contains the SQLite metadata but not R2 objects; configure R2 retention/versioning and an
independent object recovery policy.

Restoration is intentionally not automated because it overwrites live data. Verify the checksum,
restore into a separate empty volume or test host, confirm SQLite `PRAGMA quick_check`, verify
photo access, and only then schedule a stopped-service cutover. Always preserve the current volume
until the restored installation is verified.

## Updates and troubleshooting

- `docker compose ... build --pull` refreshes the pinned base digest only after the repository is
  deliberately updated; a digest pin will not silently move.
- `docker compose ... logs api` shows migration or configuration failures.
- A production API refuses a short or unchanged development JWT secret.
- If Caddy cannot obtain a certificate, check DNS, ports 80/443, and its logs before changing the
  application containers.
- If the phone cannot reach the journal, confirm it uses the public HTTPS API hostname, not `api`,
  `localhost`, or a private Docker address.
- Never use `docker compose down -v` as a troubleshooting step on a server with real data.
