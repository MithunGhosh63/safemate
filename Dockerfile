# SafeMate — one image that serves the API and the PWA.
# Build:  docker build -t safemate .
# Run:    see docker-compose.yml

# ---- build stage ------------------------------------------------------------
FROM node:22-bookworm-slim AS build
WORKDIR /app

# Install dependencies first (cached unless a package.json changes)
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY tools/device-sim/package.json tools/device-sim/
RUN npm ci --no-audit --no-fund

COPY tsconfig.base.json ./
COPY packages packages
COPY apps apps
COPY tools/compress-dist.mjs tools/
RUN npm run build

# ---- runtime stage ----------------------------------------------------------
FROM node:22-bookworm-slim AS runtime
ENV NODE_ENV=production \
    PORT=8080 \
    HOST=0.0.0.0 \
    WEB_DIST=/app/apps/web/dist
WORKDIR /app

# Production dependencies of the API only (no React, Vite, test tools)
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY tools/device-sim/package.json tools/device-sim/
RUN npm ci --omit=dev --no-audit --no-fund -w @safemate/api \
 && npm cache clean --force

COPY --from=build /app/apps/api/dist apps/api/dist
COPY --from=build /app/apps/web/dist apps/web/dist

USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

# server.js runs pending migrations on start (guarded by an advisory lock)
CMD ["node", "apps/api/dist/server.js"]
