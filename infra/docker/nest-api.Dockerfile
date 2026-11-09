# Isolated experimental NestJS + pooled PostgreSQL API. The existing
# trusted-sender-contracts:dev and trusted-sender-sync:dev images are unchanged.
# This Dockerfile requires a separately generated + reviewed frozen pnpm lock.
FROM node:26.13.0-bookworm-slim
WORKDIR /workspace

RUN --mount=type=secret,id=work_ca,required=false,mode=0444 \
    if [ -s /run/secrets/work_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/work_ca; fi; \
    npm install --global pnpm@12.18.0

COPY --chown=node:node integrations/nest-api/package.json \
  integrations/nest-api/pnpm-workspace.yaml \
  integrations/nest-api/pnpm-lock.yaml \
  integrations/nest-api/tsconfig.json ./integrations/nest-api/
COPY --chown=node:node integrations/nest-api/src ./integrations/nest-api/src
COPY --chown=node:node apps/sms-gateway/gateway.mjs \
  apps/sms-gateway/gateway.d.mts ./apps/sms-gateway/
COPY --chown=node:node packages/sms-policy/src/evaluate.mts \
  ./packages/sms-policy/src/evaluate.mts

RUN chown node:node /workspace
USER node

RUN --mount=type=secret,id=work_ca,required=false,mode=0444 \
    if [ -s /run/secrets/work_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/work_ca; fi; \
    pnpm --dir integrations/nest-api install --frozen-lockfile \
    && pnpm --dir integrations/nest-api build \
    && test -s integrations/nest-api/dist/main.js

ENV NODE_ENV=production
EXPOSE 3000
CMD ["node", "--experimental-strip-types", "integrations/nest-api/dist/main.js"]
