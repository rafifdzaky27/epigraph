# Build context is the repository root: docker build -f deploy/Dockerfile -t epigraph:<sha> .
ARG NODE_IMAGE=node:22.24.0-trixie-slim

FROM ${NODE_IMAGE} AS manifests
WORKDIR /src
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
COPY e2e/package.json e2e/

# Install scripts stay blocked: the native packages ship ready binaries.
FROM manifests AS build
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY tsconfig.base.json ./
COPY packages packages
COPY apps apps
RUN npm run build

FROM manifests AS production
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund --workspace @epigraph/server

FROM ${NODE_IMAGE}
# The CLI is pinned. Raise the version on purpose and test one recap before relying on it.
ARG CLAUDE_VERSION=2.1.352-1
# The package repository is trusted only if its key has the published fingerprint.
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl gnupg \
 && install -d -m 0755 /etc/apt/keyrings \
 && curl -fsSL https://downloads.claude.ai/keys/claude-code.asc -o /etc/apt/keyrings/claude-code.asc \
 && gpg --show-keys --with-colons /etc/apt/keyrings/claude-code.asc | grep -q '^fpr:::::::::31DDDE24DDFAB679F42D7BD2BAA929FF1A7ECACE:' \
 && echo "deb [signed-by=/etc/apt/keyrings/claude-code.asc] https://downloads.claude.ai/claude-code/apt/stable stable main" > /etc/apt/sources.list.d/claude-code.list \
 && apt-get update \
 && apt-get install -y --no-install-recommends "claude-code=${CLAUDE_VERSION}" \
 && apt-get purge -y --auto-remove gnupg \
 && rm -rf /var/lib/apt/lists/* \
 && install -d -o 10001 -g 10001 -m 0700 /data /claude /codex
# Draws pictures when PICTURE_ENGINE=codex. The official package, pinned like the CLI above.
ARG CODEX_VERSION=0.180.0
RUN npm install -g --ignore-scripts --no-audit --no-fund "@openai/codex@${CODEX_VERSION}" \
 && npm cache clean --force \
 && codex --version
WORKDIR /app
COPY --from=production /src/node_modules node_modules
COPY --from=build /src/apps/server/dist dist
COPY apps/server/migrations migrations
ARG GIT_SHA=dev
ENV NODE_ENV=production DISABLE_AUTOUPDATER=1 GIT_SHA=${GIT_SHA} DATA_DIR=/data CLAUDE_CONFIG_DIR=/claude CODEX_HOME=/codex HOME=/tmp
USER 10001:10001
EXPOSE 8080
CMD ["node", "--enable-source-maps", "dist/main.js"]
