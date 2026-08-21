# Version baseline

Verified on **2026-08-13** before implementation. Package versions were read from the
official npm and PyPI registries; platform compatibility was checked against the
framework vendors' current documentation. Prerelease, beta, RC, and canary tags are
not used.

## Development runtimes

| Tool | Selected version | Notes |
| --- | ---: | --- |
| Node.js | 24.19.0 LTS | Current Krypton LTS patch; pinned in `.nvmrc`. |
| npm | 12.0.2 | Current stable npm; recorded in root `packageManager`. |
| Python | 3.13.15 | Latest stable patch on the Python line supported by the current Worker/Pyodide dependency graph; pinned in `.python-version`. |
| uv | 0.12.3 | Current stable Python project/package manager. |
| Wrangler | 4.122.0 | Current stable Workers CLI. No deployment command is run by this repository. |
| workers-py | 1.16.2 | Current Python Workers development package. |
| workers-runtime-sdk | 1.6.13 | Current Python Workers runtime SDK. |
| Docker Desktop | 4.86.0 | Current stable desktop release used as the Docker/Compose baseline. |
| Docker Engine | 29.7.2 | Engine bundled with the verified Docker Desktop release. |
| Docker Compose | 5.3.1 | Current stable Compose plugin included in the verified desktop toolchain. |
| Dockerfile frontend | 1.24.0 | Current stable version 1 syntax, pinned by digest in both Dockerfiles. |

## Mobile

| Package | Selected version |
| --- | ---: |
| Expo SDK | 57.0.15 |
| React Native | 0.86.2 |
| React | 19.2.3 |
| Expo Router | 57.0.15 |
| TanStack Query | 5.101.4 |
| expo-image | 57.0.3 |
| expo-image-manipulator | 57.0.12 |
| expo-secure-store | 57.0.1 |
| expo-location | 57.0.12 |
| expo-image-picker | 57.0.12 |
| NetInfo | 12.0.1 |
| TypeScript | 6.0.3 |

Expo SDK 57 is the latest stable SDK. Its official template targets React Native
0.86.2, React 19.2.3, and TypeScript 6.0.3. Although newer standalone React Native
and TypeScript packages exist, forcing those into Expo 57 would leave the supported
compatibility matrix. These are therefore the latest **compatible stable** versions.
Journal state is fetched through TanStack Query and is not persisted on the device. SecureStore is
reserved for session tokens; Expo Image and ImageManipulator provide bounded media caching and
upload preprocessing without restoring an offline database.

## Backend

| Package | Selected version |
| --- | ---: |
| FastAPI | 0.141.1 |
| Pydantic | 2.10.6 |
| pydantic-core | 2.27.2 |
| pydantic-settings | 2.15.0 |
| PyJWT | 2.13.0 |
| argon2-cffi | 25.1.0 |
| aiosqlite | 0.22.1 |
| Uvicorn | 0.52.2 |
| HTTPX | 0.28.1 |
| pytest | 9.1.1 |
| pytest-asyncio | 1.4.0 |
| Ruff | 0.16.2 |

Worker-safe runtime dependencies are kept separate from local-server or optional
adapter dependencies when their native/runtime requirements differ. Pydantic 2.10.6 with
pydantic-core 2.27.2 is the newest stable pair in Cloudflare's current Pyodide 0.28.3 catalog;
newer Pydantic releases require native core wheels the Worker runtime cannot yet bundle.
That core version also predates native CPython 3.14 support, so local development uses the latest
3.13 maintenance release rather than selecting an incompatible newer interpreter.

## Admin

| Package | Selected version |
| --- | ---: |
| Next.js | 16.3.0 |
| React / React DOM | 19.2.8 |
| TypeScript | 7.0.2 |
| ESLint | 10.8.1 |
| Prettier | 3.9.6 |
| Lucide React | 1.31.0 |

## Container images

| Image | Selected version |
| --- | ---: |
| Python slim (Debian Bookworm) | 3.13.15 |
| Node.js slim (Debian Bookworm) | 24.19.0 |
| Caddy Alpine | 2.11.4 |

Dockerfiles and Compose pin both the exact image tag and current multi-platform digest. This
prevents a rebuild from silently changing its base OS. Upgrade the tag and digest together after
reviewing the upstream image and release notes.

## Primary references

- [Expo SDK version matrix](https://docs.expo.dev/versions/latest/)
- [Expo SDK 57 default template package](https://www.npmjs.com/package/expo-template-default)
- [FastAPI on Python Workers](https://developers.cloudflare.com/workers/languages/python/packages/fastapi/)
- [Python packages on Workers](https://developers.cloudflare.com/workers/languages/python/packages/)
- [Pyodide 0.28.3 package catalog](https://pyodide.org/en/0.28.3/usage/packages-in-pyodide.html)
- [D1 Worker binding API](https://developers.cloudflare.com/d1/worker-api/)
- [R2 Worker binding API](https://developers.cloudflare.com/r2/api/workers/workers-api-reference/)
- [Wrangler installation and update policy](https://developers.cloudflare.com/workers/wrangler/install-and-update/)
- [Next.js releases](https://nextjs.org/blog)
- [Node.js release status](https://nodejs.org/en/about/previous-releases)
- [Python 3.13.15](https://www.python.org/downloads/release/python-31315/)
- [Docker Desktop release notes](https://docs.docker.com/desktop/release-notes/)
- [Caddy releases](https://github.com/caddyserver/caddy/releases)
- [Docker Official Images](https://hub.docker.com/search?image_filter=official)
- [npm registry](https://www.npmjs.com/)
- [Python Package Index](https://pypi.org/)

Re-run the registry checks before a future install or upgrade; "latest" is a moving
target, while committed lockfiles preserve this verified baseline.
