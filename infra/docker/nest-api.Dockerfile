# Isolated experimental NestJS + pooled PostgreSQL API. The existing
# trusted-sender-contracts:dev and trusted-sender-sync:dev images are unchanged.
# This Dockerfile requires a separately generated + reviewed frozen pnpm lock.
FROM node:26.13.0-bookworm-slim
WORKDIR /workspace

RUN npm install --global pnpm@12.18.0

COPY --chown=node:node integrations/nest-api/package.json \
  integrations/nest-api/pnpm-workspace.yaml \
  integrations/nest-api/pnpm-lock.yaml \
  integrations/nest-api/tsconfig.json ./integrations/nest-api/
COPY --chown=node:node packages/application-review/package.json ./packages/application-review/
COPY --chown=node:node packages/application-review/src/workflow.mts ./packages/application-review/src/
COPY --chown=node:node integrations/nest-api/src ./integrations/nest-api/src
COPY --chown=node:node packages/sms-gateway-core/src/gateway.mjs \
  packages/sms-gateway-core/src/gateway.d.mts ./packages/sms-gateway-core/src/
COPY --chown=node:node packages/sms-policy/src/evaluate.mts \
  ./packages/sms-policy/src/evaluate.mts
COPY --chown=node:node packages/registry-abi/src/sender-registry.mjs \
  packages/registry-abi/src/sender-registry.d.mts ./packages/registry-abi/src/
COPY --chown=node:node packages/postgres-password/src/postgres-password.mjs \
  packages/postgres-password/src/postgres-password.d.mts ./packages/postgres-password/src/

RUN chown node:node /workspace
USER node

RUN pnpm --dir integrations/nest-api install --frozen-lockfile \
    && pnpm --dir integrations/nest-api build \
    && test -s integrations/nest-api/dist/main.js

ENV NODE_ENV=production
EXPOSE 3000
CMD ["node", "--experimental-strip-types", "integrations/nest-api/dist/main.js"]
