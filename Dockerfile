# Production image for NegotiationIQ. See docs/DEPLOY.md.
# Debian (glibc) base because sharp and onnxruntime-node ship glibc binaries.

FROM node:20-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

FROM node:20-bookworm-slim AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build && npm prune --omit=dev --no-audit --no-fund

FROM node:20-bookworm-slim AS runner
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000

COPY --from=build --chown=node:node /app/package.json /app/next.config.mjs ./
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/.next ./.next
# npm run smoke / backup / restore, for use from a shell on the server (railway ssh).
COPY --from=build --chown=node:node /app/scripts ./scripts
RUN mkdir -p data/graphs data/outcomes backups && chown -R node:node data backups

USER node

# Bake the local embedding model into the image so the first upload doesn't wait on a download.
# Non-fatal: if Hugging Face is unreachable at build time, the model downloads on first use instead.
RUN node --input-type=module -e "import { pipeline } from '@huggingface/transformers'; await pipeline('feature-extraction', 'Xenova/all-MiniLM-L6-v2');" \
  || echo "Embedding model not pre-downloaded; it will download on first use."

EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

# Meeting data (knowledge graphs, outcomes, consent log) lives in /app/data: mount a volume there.
CMD ["node_modules/.bin/next", "start"]
