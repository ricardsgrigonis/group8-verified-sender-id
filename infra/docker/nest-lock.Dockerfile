# Export a separate, reviewable pnpm lockfile for the staged NestJS app.
# This does NOT change or overwrite the stable root pnpm-lock.yaml.
FROM node:26.13.0-bookworm-slim AS lock-generator
WORKDIR /workspace/integrations/nest-api

RUN npm install --global pnpm@12.18.0

COPY integrations/nest-api/package.json integrations/nest-api/pnpm-workspace.yaml ./
RUN pnpm install --lockfile-only --no-frozen-lockfile --ignore-scripts \
    && test -s pnpm-lock.yaml

FROM scratch AS nest-lock
COPY --from=lock-generator /workspace/integrations/nest-api/pnpm-lock.yaml /pnpm-lock.yaml
