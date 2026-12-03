# The app on one port: the server answers the API under /api and serves the
# built web app. Drawings are kept in the /data volume.
#   docker compose up --build        then open http://localhost:8080

# Build: all dependencies, then the web app.
FROM node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/dxf-core/package.json packages/dxf-core/
COPY packages/dxf-viewer/package.json packages/dxf-viewer/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
RUN npm ci --no-audit --no-fund
COPY tsconfig.base.json ./
COPY packages packages
COPY apps apps
RUN npm run build -w @cad/web

# Run: the server's own dependencies only, its source (run by tsx), and the
# built web app.
FROM node:22-slim
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    API_PORT=8080 \
    DATA_DIR=/data \
    WEB_DIR=/app/apps/web/dist
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/dxf-core/package.json packages/dxf-core/
COPY packages/dxf-viewer/package.json packages/dxf-viewer/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
RUN npm ci --omit=dev --no-audit --no-fund -w @cad/server && npm cache clean --force
COPY packages/dxf-core/src packages/dxf-core/src
COPY apps/server/src apps/server/src
COPY --from=build /app/apps/web/dist apps/web/dist
RUN mkdir /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s \
  CMD node -e "fetch('http://127.0.0.1:8080/health').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"
CMD ["node", "--import", "tsx", "apps/server/src/index.ts"]
