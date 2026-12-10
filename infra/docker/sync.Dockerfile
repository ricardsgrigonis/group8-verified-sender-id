# Runtime image for the registry sync worker (apps/registry-sync) and the Node
# SMS gateway with its fixture tools (apps/sms-gateway).
#
# It starts from plain Node. Neither service needs the contract toolchain:
# each installs its own dependency from its own frozen lockfile, and the
# contract interface comes from packages/registry-abi.
FROM node:26.13.0-bookworm-slim

WORKDIR /workspace

# psql is how both services reach PostgreSQL.
# Debian's apt package signatures are verified independently of HTTPS.
RUN apt-get update \
    && apt-get install -y --no-install-recommends postgresql-client \
    && rm -rf /var/lib/apt/lists/* \
    && npm install --global pnpm@12.18.0

# Manifests first, so source edits do not repeat the dependency install.
COPY --chown=node:node apps/registry-sync/package.json \
  apps/registry-sync/pnpm-workspace.yaml \
  apps/registry-sync/pnpm-lock.yaml ./apps/registry-sync/
COPY --chown=node:node apps/sms-gateway/package.json \
  apps/sms-gateway/pnpm-workspace.yaml \
  apps/sms-gateway/pnpm-lock.yaml ./apps/sms-gateway/

RUN chown node:node /workspace
USER node

RUN pnpm --dir apps/registry-sync install --frozen-lockfile \
    && pnpm --dir apps/sms-gateway install --frozen-lockfile

# Shared code that both services import by relative path.
COPY --chown=node:node packages/sms-policy/src ./packages/sms-policy/src
COPY --chown=node:node packages/registry-abi/src ./packages/registry-abi/src
COPY --chown=node:node packages/sms-gateway-core/src ./packages/sms-gateway-core/src
COPY --chown=node:node packages/postgres-password/src ./packages/postgres-password/src
COPY --chown=node:node apps/registry-sync ./apps/registry-sync
COPY --chown=node:node apps/sms-gateway ./apps/sms-gateway

# Fail the build, not the first container start, if a dependency is missing.
RUN command -v psql \
    && for app in registry-sync sms-gateway; do \
         (cd "apps/$app" && node --input-type=module -e "import('ethers').then((m) => { if (!m.version.startsWith('6.')) throw new Error('Unexpected ethers version'); })") || exit 1; \
       done

CMD ["node", "--experimental-strip-types", "apps/registry-sync/besu-db-sync.mjs"]
