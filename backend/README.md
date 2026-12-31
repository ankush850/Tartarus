
# Tartarus Backend

The backend is built with FastAPI and uses Python 3.12.
Dependencies are managed with uv.

## Getting started

Make sure you have uv installed. From the repository root, run:

```sh
cd backend
uv sync --locked
cp .env.example .env
```

The `.env` file contains the local backend configuration.
You can change `APP_VERSION` or `FRONTEND_ORIGIN` if needed.
The frontend origin defaults to `http://localhost:5173`.

The storage layer talks to MongoDB. `MONGODB_URL` defaults to
`mongodb://localhost:27017` and `MONGODB_DATABASE` defaults to
`tartarus`. Start MongoDB before the backend, for example:

```sh
docker run -d --name tartarus-mongo -p 127.0.0.1:27017:27017 mongo:7
```

The application connects on startup, creates its indexes if they are
missing, and closes the connection on shutdown. If MongoDB is not
reachable the backend stops with a connection error instead of serving
requests with a broken database.

Keep `.env` out of Git and use `.env.example` as the template.

## Running the backend

From the `backend/` directory, run:

```sh
uv run uvicorn app.main:app --reload
```

The server will be available at http://localhost:8000.

To check if the backend is running, visit:

- http://localhost:8000/api/health — returns the status, version and current UTC time.
- http://localhost:8000/docs — interactive API documentation.

## Running checks

CI runs these on every pull request. From the `backend/` directory, run:

```sh
uv run ruff check .
uv run pytest
```

## Adding dependencies

Use `uv add <package>` when adding a new dependency so that
`pyproject.toml` and `uv.lock` stay in sync.

## Request limits and queue capacity

Set the API environment in Compose or use `backend/.env` for local development.
Use the same Redis database, prefix, rules and capacity on all API instances.

| Variable | Default | Purpose |
| --- | --- | --- |
| REDIS_URL | redis://localhost:6379/0 | Redis for SlowAPI and RQ. Compose uses the redis service. |
| RATE_LIMIT_ENABLED | true | Enables per-IP quotas. The queue cap remains active when disabled. |
| UPLOAD_RATE_LIMIT | 10/10minutes | Fixed window for POST /api/upload, including rejected attempts. |
| READ_RATE_LIMIT | 120/minute | One window for status polling and file downloads combined. |
| RATE_LIMIT_KEY_PREFIX | tartarus:rl | Isolates quota counters between deployments. |
| MAX_QUEUE_LENGTH | 50 | Maximum pending jobs in the default queue, excluding running jobs. |
| QUEUE_FULL_RETRY_AFTER_SECONDS | 30 | Suggested wait for capacity or Redis failures. |
| REDIS_SOCKET_TIMEOUT_SECONDS | 2 | Connect and socket timeout for API Redis calls. |
| FORWARDED_ALLOW_IPS | empty in Compose | Trusted proxy IPs or CIDRs for Uvicorn, comma-separated. |

Set FORWARDED_ALLOW_IPS in the server process environment before starting
Uvicorn. For direct traffic set it to an empty string. Behind a reverse proxy,
trust only the proxy addresses and configure the proxy to supply the real
client IP. Without forwarding, clients behind a proxy share its quota.
The Vite dev proxy is intended for local use. Compose sets
`VITE_UPLOAD_API_URL=/api/upload`. Set the same variable when starting Vite
locally to exercise real uploads instead of the mock.

Health checks and CORS preflights are exempt. A 429 includes Retry-After in
seconds, the rule and the affected scope. X-RateLimit-Limit, -Remaining
and -Reset describe the quota and reset time (Unix seconds). Each rule
accepts a single positive limits expression such as `2/5seconds`.

A full queue returns 503 with `queue_full` before parsing uploads, including
duplicates. RQ enqueueing rechecks capacity in a watched Redis transaction.
If Redis is unavailable, uploads return 503 with `service_unavailable` and
reads continue with a warning.

### Verify locally

Start a fresh test API with Redis, MongoDB, `UPLOAD_RATE_LIMIT=2/5seconds`
and an unused prefix. From backend, run
`uv run --group dev python scripts/verify_rate_limits.py --uploads 2`.
The script submits a repeated PNG, checks 429, independent reads and health,
waits for Retry-After, then checks recovery. The defaults exercise ten uploads
and can take ten minutes. Use a test instance because this creates a submission.

Run `uv run --group dev pytest tests/test_ratelimit.py` with
`TARTARUS_REQUIRE_REDIS_TESTS=1` to require the Redis tests.
