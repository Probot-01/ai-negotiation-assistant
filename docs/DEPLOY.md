# Deploying NegotiationIQ

NegotiationIQ runs as **one long-lived Node server plus a ChromaDB server**, with meeting files on a persistent disk. That rules out serverless hosts like Vercel: they lose the `data/` folder between requests and can't run ChromaDB. The default target is **Railway**. Any host that runs a Docker image with a volume works the same way, and `docker compose` covers a single VPS.

## What has to persist

| Where | What | How to keep it |
| --- | --- | --- |
| `/app/data` in the app container | Knowledge graphs, outcomes, consent log (`data/graphs`, `data/outcomes`, `data/consent`) | Volume mounted at `/app/data` |
| ChromaDB `/data` | Embedded meeting documents | Volume on the Chroma service |
| App memory | Live meeting sessions | Run **exactly one** app instance. A restart mid-meeting drops that live session. |

## Environment variables

Set these on the app service. `.env.example` has the same list with comments.

| Variable | Required | Notes |
| --- | --- | --- |
| `ANTHROPIC_API_KEY` | Yes | All LLM calls. |
| `DEEPGRAM_API_KEY` | Yes | Must be an **Admin or Owner** key: the server uses it to mint 10-minute keys for the browser. Never exposed to the client. |
| `APP_ACCESS_PASSWORD` | Yes | The login password. Use 12+ characters. Changing it signs everyone out. |
| `TAVILY_API_KEY` | No | Web search for pre-meeting research. Without it research has no sources. |
| `DEEPGRAM_PROJECT_ID` | No | Saves one Deepgram API call per meeting. |
| `CHROMA_HOST` / `CHROMA_PORT` | No | Defaults `localhost` / `8000`. Point them at your Chroma service. |

When the server starts, `instrumentation.ts` runs `lib/env.ts`. In production, a missing required variable or a bad `CHROMA_PORT` **stops the server** with a message naming the problem, so a bad deploy fails health checks instead of failing on the first request. In development it only logs warnings.

## Health checks

`/api/health` is public (it skips the login gate) and returns no secrets or variable names.

- `GET /api/health`: liveness. Returns 200 while the process is up. Railway and the Docker `HEALTHCHECK` use this.
- `GET /api/health?ready=1`: readiness. Returns 200 only when the env is valid **and** ChromaDB answers its heartbeat. Otherwise it returns 503 with `{"checks":{"env":true,"chroma":false}}`. Use it for uptime monitors.

## Railway (default)

1. **Create a project** from the GitHub repo. Railway picks up `railway.json`, which builds the `Dockerfile` and health-checks `/api/health`.
2. **Add ChromaDB:** + New, then Docker Image, `chromadb/chroma:1.5.9`. Attach a volume mounted at `/data`. Don't give it a public domain.
3. **App service settings:**
   - Variables: the required ones above, plus
     `CHROMA_HOST=${{chroma.RAILWAY_PRIVATE_DOMAIN}}` and `CHROMA_PORT=8000` (rename `chroma` to whatever you called the service).
   - Add `RAILWAY_RUN_UID=0`. Railway mounts volumes as root, and the image runs as the `node` user, so without this the app can't write to the volume.
   - Volume mounted at `/app/data`.
   - Replicas: 1.
   - Networking: generate a public domain. HTTPS is automatic, which the browser needs for microphone and screen capture.
4. Deploy, then open `https://<your-domain>/api/health?ready=1`. It should return `{"status":"ok",...}`.

If readiness shows `"chroma":false`, check that `CHROMA_HOST` points at the private domain. Older Railway environments only route private traffic over IPv6. If Chroma isn't listening on IPv6 there, set the Chroma service's start command to listen on `::`.

## Docker Compose (any VPS)

```bash
cp .env.example .env        # fill in the keys; .env is git-ignored
docker compose up -d --build
curl localhost:3000/api/health?ready=1
```

`docker-compose.yml` runs the app and `chromadb/chroma:1.5.9`, sets `CHROMA_HOST=chroma`, and keeps both data folders in named volumes (`app-data`, `chroma-data`). Put a TLS proxy (Caddy, nginx, Cloudflare Tunnel) in front of port 3000. Browsers only allow microphone and screen capture on HTTPS or localhost.

## The image

`Dockerfile` is a three-stage build on `node:20-bookworm-slim`. It uses Debian rather than Alpine because `sharp` and `onnxruntime-node` ship glibc binaries.

1. `deps`: `npm ci` from the lockfile.
2. `build`: `next build`, then drops dev dependencies.
3. `runner`: runs as the non-root `node` user with `NODE_ENV=production` and `next start` on `$PORT` (default 3000). It pre-downloads the MiniLM embedding model, so the first upload doesn't wait for it.

Build and run it by hand:

```bash
docker build -t negotiationiq .
docker run -p 3000:3000 --env-file .env -v negotiationiq-data:/app/data negotiationiq
```

## CI

The GitHub Actions workflow (`.github/workflows/ci.yml`) runs the type-check, lint, `npm test` and `npm run build`. No secrets are needed: the tests mock every external service, and env validation is skipped during `next build`.

To also catch Dockerfile breakage before a deploy, add this job to the workflow:

```yaml
  docker:
    runs-on: ubuntu-latest
    timeout-minutes: 20
    steps:
      - uses: actions/checkout@v4
      - name: Build production image
        run: docker build -t negotiationiq:ci .
```

## Backups

Back up both volumes, `/app/data` and Chroma's `/data`. Negotiation data is sensitive, so keep backups private and delete them with the meeting. The in-app delete removes the Chroma collection and the files under `data/`, but it can't reach your backups.
