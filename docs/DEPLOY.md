# Deploying NegotiationIQ

NegotiationIQ runs as **one long-lived Node server plus a ChromaDB server**, with meeting files on a persistent disk. That rules out serverless hosts like Vercel: they lose the `data/` folder between requests and can't run ChromaDB. The default target is **Railway**. Any host that runs a Docker image with a volume works the same way, and `docker compose` covers a single VPS.

## What has to persist

| Where | What | How to keep it |
| --- | --- | --- |
| `/app/data` in the app container | Everything stored per meeting: knowledge graphs, outcomes, consent log, saved recaps, follow-ups, tip feedback, activity times and Claude usage (`data/graphs`, `outcomes`, `consent`, `recaps`, `followups`, `feedback`, `activity`, `usage`) | Volume mounted at `/app/data` |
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
| `TRUST_PROXY_HOPS` | No | How many proxies in front of the app add to `X-Forwarded-For`. Rate limits and the login lockout use the client address that the last of those proxies recorded. Default `0` ignores the header, because a client can set it to anything; every client then shares one rate-limit bucket. Use `1` on Railway or behind one reverse proxy. |
| `COOKIE_SECURE` | No | Defaults to on in production, so the login cookie is only sent over HTTPS. Over plain HTTP the browser drops it and login loops back to `/login`; set `false` only for a first test before HTTPS is set up. |
| `MEETING_RETENTION_DAYS` | No | Meetings with no activity for this many days are deleted. Default `90`; `0` turns it off. |
| `MEETING_COST_CAP_USD` | No | Refuses further Claude calls for a meeting once it has spent this many US dollars. Unset means no cap. |
| `LOG_LEVEL` | No | `debug`, `info` (default), `warn` or `error`. Logs are one JSON object per line. |
| `RATE_LIMIT_DISABLED` | No | `1` turns off the per-IP API rate limit (load tests only). |
| `BACKUP_KEEP` | No | How many daily backups to keep. Default `7`; `0` turns the daily backup off. See [Backups](#backups). |
| `BACKUP_DIR` | No | Where backups are written. Default `data/backups` (inside the data volume). |

When the server starts, `instrumentation.ts` runs `lib/env.ts`. In production, a missing required variable or a malformed optional one (a bad `CHROMA_PORT`, `MEETING_RETENTION_DAYS`, `MEETING_COST_CAP_USD`, `TRUST_PROXY_HOPS`, `COOKIE_SECURE`, `LOG_LEVEL` or `BACKUP_KEEP`) **stops the server** with a message naming the problem, so a bad deploy fails health checks instead of failing on the first request. In development it only logs warnings.

## Check the keys first: `npm run smoke`

Before a deploy, and whenever a key changes, run:

```bash
npm run smoke
```

It reads the keys from the environment, then `.env.local` and `.env`, makes one small real call to each service and prints a line per service:

```
NegotiationIQ smoke test
  PASS  Claude   key works with claude-haiku-5-5 and claude-sonnet-5-5
  PASS  Deepgram key works and can create temporary keys for the browser
  FAIL  Tavily   key rejected (401). Check TAVILY_API_KEY.
1 of 3 services failed.
```

It exits with `1` if any service fails, so it can gate a script. What each check does:

- **Claude:** a 1-token message to both models the app uses. This catches a wrong key, an account with no credit, and a key without access to a model. Cost: a fraction of a cent.
- **Deepgram:** the same thing the app does when a meeting starts: finds the project and creates a 60-second key, then deletes it. This catches a key that isn't Admin or Owner, which would otherwise only show up as a silent transcript in the first meeting. Free.
- **Tavily:** one basic search with one result. Cost: 1 credit.

Keys are never printed. On Railway, run it with the service's variables from your own machine: `railway run npm run smoke`.

## Health checks

`/api/health` is public (it skips the login gate) and returns no secrets or variable names.

- `GET /api/health`: liveness. Returns 200 while the process is up. Railway and the Docker `HEALTHCHECK` use this.
- `GET /api/health?ready=1`: readiness. Returns 200 only when the env is valid **and** ChromaDB answers its heartbeat. Otherwise it returns 503 with `{"checks":{"env":true,"chroma":false}}`. Use it for uptime monitors.

## Railway (default)

1. **Create a project** from the GitHub repo. Railway picks up `railway.json`, which builds the `Dockerfile` and health-checks `/api/health`.
2. **Add ChromaDB:** + New, then Docker Image, `chromadb/chroma:1.5.9`. Attach a volume mounted at `/data`. Don't give it a public domain.
3. **App service settings:**
   - Variables: open the service's Variables tab, choose **Raw Editor**, and paste this, filling in the four keys (rename `chroma` to whatever you called the Chroma service):

     ```
     ANTHROPIC_API_KEY=
     DEEPGRAM_API_KEY=
     TAVILY_API_KEY=
     APP_ACCESS_PASSWORD=
     CHROMA_HOST=${{chroma.RAILWAY_PRIVATE_DOMAIN}}
     CHROMA_PORT=8000
     TRUST_PROXY_HOPS=1
     RAILWAY_RUN_UID=0
     BACKUP_KEEP=7
     ```

     `TRUST_PROXY_HOPS=1` makes rate limits and the login lockout see each visitor's own address behind Railway's proxy; without it every visitor shares one rate-limit bucket. `RAILWAY_RUN_UID=0` is needed because Railway mounts volumes as root and the image runs as the `node` user, so without it the app can't write to the volume. These have to be set in the dashboard: `railway.json` can't hold variables.
   - Volume mounted at `/app/data`.
   - Replicas: 1.
   - Networking: generate a public domain. HTTPS is automatic, which the browser needs for microphone and screen capture.
4. From your own machine, with the Railway CLI linked to the project: `railway run npm run smoke`. All three should pass before you deploy.
5. Deploy, then open `https://<your-domain>/api/health?ready=1`. It should return `{"status":"ok",...}`.

If readiness shows `"chroma":false`, check that `CHROMA_HOST` points at the private domain. Older Railway environments only route private traffic over IPv6. If Chroma isn't listening on IPv6 there, set the Chroma service's start command to listen on `::`.

## Docker Compose (any VPS)

```bash
cp .env.example .env        # fill in the keys; .env is git-ignored
docker compose up -d --build
curl localhost:3000/api/health?ready=1
```

`docker-compose.yml` runs the app and `chromadb/chroma:1.5.9`, sets `CHROMA_HOST=chroma`, and keeps the data in named volumes (`app-data`, `chroma-data`), with daily backups on a third (`app-backups`, via `BACKUP_DIR=/app/backups`). Put a TLS proxy (Caddy, nginx, Cloudflare Tunnel) in front of port 3000 and set `TRUST_PROXY_HOPS=1`. Browsers only allow microphone and screen capture on HTTPS or localhost.

Before the proxy is in place, `http://<server-ip>:3000` will not keep you logged in: the login cookie is HTTPS-only in production. For a quick first check, set `COOKIE_SECURE=false`, and remove it once HTTPS works.

## The image

`Dockerfile` is a three-stage build on `node:20-bookworm-slim`. It uses Debian rather than Alpine because `sharp` and `onnxruntime-node` ship glibc binaries.

1. `deps`: `npm ci` from the lockfile.
2. `build`: `next build`, then drops dev dependencies.
3. `runner`: runs as the non-root `node` user with `NODE_ENV=production` and `next start` on `$PORT` (default 3000). It pre-downloads the MiniLM embedding model, so the first upload doesn't wait for it, and includes `scripts/`, so `node scripts/backup.mjs` and the others work from a shell on the server.

Build and run it by hand:

```bash
docker build -t negotiationiq .
docker run -p 3000:3000 --env-file .env -v negotiationiq-data:/app/data negotiationiq
```

## CI

The GitHub Actions workflow (`.github/workflows/ci.yml`) has three jobs, and none needs secrets:

- `check`: type-check, lint, `npm test` and `npm run build`. The tests mock every external service, and env validation is skipped during `next build`.
- `e2e`: the Playwright browser tests (`npm run test:e2e`), with Claude, Deepgram, Tavily and ChromaDB faked.
- `docker`: builds the production image, so Dockerfile breakage shows up before a deploy.

## Backups

The server backs up everything once a day: the `data/` folder and every ChromaDB collection (read through Chroma's API, so this works when Chroma is a separate service). Each backup is one file, `negoiq-backup-<UTC time>.tar.gz`, in `BACKUP_DIR` (default `data/backups`). The newest `BACKUP_KEEP` (default 7) are kept and older ones are deleted. The server checks every hour whether the newest backup is a day old, so redeploys and restarts don't push the next one back. The first check runs 5 minutes after the server starts. If Chroma can't be reached, `data/` is still backed up, and the log shows `backup.chroma_skipped`.

By hand:

```bash
npm run backup                      # one backup now (add -- --skip-chroma for data/ only)
npm run restore -- --latest         # stop the app first; puts the newest backup back
npm run restore -- data/backups/negoiq-backup-2026-11-28T03-00-00Z.tar.gz
```

Restore never deletes anything: what is in `data/` is moved to `data/backups/pre-restore-<time>/` first. Collections in the backup replace Chroma collections with the same name; other collections are left alone.

Where backups live matters:

- **Docker Compose:** they go to their own `app-backups` volume. Copy that volume off the server now and then (`docker volume ls` shows its full name, `<project>_app-backups`; then `docker run --rm -v <project>_app-backups:/b -v "$PWD":/out alpine cp -r /b /out`).
- **Railway:** a service can have only one volume, so backups sit in `/app/data/backups` on the same disk as the data. That protects against a bad delete, a broken file or a bad restore, but not against losing the volume. Also turn on Railway's own backups for both volumes (the volume's **Backups** tab), which keeps snapshots outside the volume.
- **Local (`npm run dev`):** they go to `data/backups/` in the repo folder, which git ignores.

Negotiation data is sensitive, so keep backups private. Deleting a meeting in the app (or the retention sweep) removes it from `data/` and Chroma but not from backups made earlier; it drops out of the backups after `BACKUP_KEEP` days.
