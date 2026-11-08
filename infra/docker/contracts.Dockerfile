# M0 development image. Uses the same Node version as .nvmrc.
FROM node:26.13.0-bookworm-slim

WORKDIR /workspace

RUN npm install --global pnpm@12.18.0

# Copy project code as an unprivileged user.
COPY --chown=node:node . .
USER node

# Until pnpm-lock.yaml exists, allow initial resolution. Once committed,
# Docker enforces the exact lockfile with --frozen-lockfile.
RUN if [ -f pnpm-lock.yaml ]; then \
      pnpm install --frozen-lockfile; \
    else \
      pnpm install --no-frozen-lockfile; \
    fi

CMD ["pnpm", "contracts:test"]
