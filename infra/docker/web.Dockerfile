# M3 React interface. Builds the Vite bundle from the isolated apps/web
# workspace and serves it with the dependency-free same-origin API proxy.
FROM node:26.13.0-bookworm-slim AS build
WORKDIR /workspace/apps/web

RUN npm install --global pnpm@12.18.0 && chown node:node /workspace/apps/web
USER node

COPY --chown=node:node apps/web/package.json apps/web/pnpm-workspace.yaml \
  apps/web/pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile

COPY --chown=node:node apps/web/ ./
RUN pnpm build && pnpm test && test -s dist/index.html

FROM node:26.13.0-bookworm-slim
WORKDIR /srv/web
COPY --from=build --chown=node:node /workspace/apps/web/dist ./dist
COPY --chown=node:node apps/web/server.mjs apps/web/smoke.mjs ./
USER node

ENV NODE_ENV=production \
    WEB_PORT=8080 \
    WEB_ROOT=/srv/web/dist \
    API_UPSTREAM_URL=http://sms-api-nest:3000
EXPOSE 8080
CMD ["node", "server.mjs"]
