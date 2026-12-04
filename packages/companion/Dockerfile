# Telephony for Twenty companion.
# Build from the REPOSITORY ROOT (npm workspaces share one lockfile):
#   docker build -f packages/companion/Dockerfile -t telephony-companion .

FROM node:22-slim AS build
WORKDIR /repo
COPY package.json package-lock.json ./
COPY packages/companion/package.json packages/companion/
COPY packages/twenty-app/package.json packages/twenty-app/
RUN npm ci --workspace packages/companion --no-audit --no-fund
COPY packages/companion packages/companion
RUN npm run build --workspace packages/companion

FROM node:22-slim AS runtime
ENV NODE_ENV=production
WORKDIR /repo
COPY package.json package-lock.json ./
COPY packages/companion/package.json packages/companion/
COPY packages/twenty-app/package.json packages/twenty-app/
RUN npm ci --workspace packages/companion --omit=dev --no-audit --no-fund && npm cache clean --force
COPY --from=build /repo/packages/companion/dist packages/companion/dist
COPY --from=build /repo/packages/companion/public packages/companion/public
COPY packages/companion/migrations packages/companion/migrations
WORKDIR /repo/packages/companion
RUN mkdir -p /data/recordings && chown -R node:node /data
USER node
ENV PORT=8787 RECORDINGS_DIR=/data/recordings
EXPOSE 8787
VOLUME ["/data"]
CMD ["node", "dist/server.js"]
