# Explore Space API

FastAPI service for orbital data, the Virtual Astronomer, and saved discoveries. It computes ephemerides from pinned SPICE kernels, caches results in Redis, and stores favorites in PostgreSQL.

## Quick start

Use Python 3.12. Run these commands from `sse3d-api/`.

```sh
python -m venv .venv
```

Activate the environment with `.venv\Scripts\Activate.ps1` in PowerShell or `source .venv/bin/activate` in Bash.

```sh
python -m pip install -r requirements-dev.txt
python scripts/fetch_kernels.py --ensure
uvicorn app.main:app --reload --port 8000
```

For PostgreSQL, first set `DATABASE_URL` in `.env` and run `alembic upgrade head` before starting Uvicorn. The local [Swagger UI](http://localhost:8000/docs) and [OpenAPI schema](http://localhost:8000/openapi.json) describe request and response fields.

## Configuration

Create `sse3d-api/.env` for the features you need.

| Variables | Purpose |
|---|---|
| `DATABASE_URL` | PostgreSQL URL using `postgresql+asyncpg://`, for favorites and account linking |
| `BFF_JWT_SECRET` | Shared secret for authenticated requests from the Next.js backend |
| `GEMINI_API_KEY`, `GEMINI_MODEL` | Virtual Astronomer credentials and model. The default model is `gemini-2.5-flash`. |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | Enable ephemeris caching and Astronomer rate limiting |
| `RATE_LIMIT_REQUESTS`, `RATE_LIMIT_WINDOW_SECONDS` | Default limit is 5 questions per 3,600 seconds per resolved identity. |
| `ALLOWED_ORIGINS` | Comma-separated browser origins. The default is `http://localhost:3000`. |
| `SPICE_ENABLED`, `SPICE_KERNEL_DIR`, `SPICE_LOCK_FILE` | Defaults are `true`, `kernels` and `assets/kernels.lock.json`. Docker and Fly use `/data/kernels`. |
| `ORBIT_READY_ENABLED` | Enables orbit-ready requests. Defaults to `true`. |

## Routes and orbital data

| Next.js browser endpoint | FastAPI endpoint |
|---|---|
| `GET /api/ephemeris` | `GET /api/ephemeris` |
| `POST /api/ai` | `POST /api/ai` |
| `GET/POST /api/favorites` | `GET/POST /api/ai/favorites` |
| `DELETE /api/favorites/{id}` | `DELETE /api/ai/favorites/{favorite_id}` |
| `POST /api/users/merge` | `POST /api/users/merge-anonymous` |

- The default ephemeris request covers the Sun and eight planets. Request up to 32 body IDs. Results depend on the kernel coverage for each body and date. A response can contain a subset of the requested bodies. With effective `orbitReady`, unresolved IDs produce 503.
- The API converts ECLIPJ2000/NONE vectors into scene axes `(x, z, -y)`. With the default observer, planet states are relative to the Sun and moon states to their parent’s physical center. Positions are in km and velocities in km/s.
- A window crossing a coverage boundary can contain multiple trajectory sections with different reference centers. The primary `trajectory` covers the requested date when available. Other available sections appear in `additionalTrajectories`. Full orbit lines may use system barycenters for longer coverage.
- `SPICE_AND_FALLBACK` identifies fallback JSON data or a system-barycenter approximation in the response. Read `referenceCenter` on each section. A full-orbit request groups its reference date into a 10-day bucket.
- FastAPI validation and ephemeris errors use `detail`. Astronomer and favorites business errors use a top-level `error` code. Temporary SPICE capacity errors return 503 with `Retry-After: 1`.
- `GET /health` reports process state. `GET /ready` returns 200 once the pinned release is verified and SPICE has loaded all eight kernels, or 503 when orbital readiness is incomplete.

## Checks

```sh
python -m ruff check .
python -m pytest tests/ -v
python scripts/fetch_kernels.py --verify-only
python scripts/check_kernel_runtime.py --kernel-root kernels --output kernel-runtime.json
```

The last two commands check installed orbital assets and exercise the SPICE runtime separately from the regular test suite.

## Deployment

The [kernel lock](assets/kernels.lock.json) pins the published archive and manifest, including their sizes and SHA-256 digests. The image installs or verifies kernels on its mounted volume before starting Uvicorn on port 8080. Public release downloads require no GitHub or AWS credentials.

```sh
docker build -t sse3d-api .
docker run -p 127.0.0.1:8080:8080 --env-file .env -v spice_data:/data sse3d-api
```

For Fly.io, run from `sse3d-api/`. Confirm the target app and the `spice_data` volume mounted at `/data` in [fly.toml](fly.toml). Set the production credentials before deploying.

```sh
fly secrets set DATABASE_URL=... BFF_JWT_SECRET=... GEMINI_API_KEY=... UPSTASH_REDIS_REST_URL=... UPSTASH_REDIS_REST_TOKEN=...
fly deploy
fly logs
```

Fly applies `alembic upgrade head` as its release command. The 180-second readiness grace period assumes a prepared volume. Validate empty-volume installation separately, allowing space for the archive and staged extraction. Confirm `/ready` and a representative ephemeris request before promoting the deployment.

Keep the previous image, configuration, and verified kernel release for rollback. Restore compatible versions together, then recheck readiness and ephemeris. Stop the consumer before switching kernels. Database migrations require their own rollback plan.

[Back to Explore Space](../README.md)
