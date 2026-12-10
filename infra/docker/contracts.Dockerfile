# Contract tooling image: the sandbox's contract-deploy step runs from it.
# Uses the version pinned in .nvmrc.
FROM node:26.13.0-bookworm-slim

WORKDIR /workspace

RUN npm install --global pnpm@12.18.0

# Copy project code as an unprivileged user. .dockerignore excludes secrets.
COPY --chown=node:node . .

RUN chown node:node /workspace
USER node

RUN test -w /workspace

# One build-time download of the Solidity 0.8.38 compiler. Persist the compiled
# artifact + Hardhat cache in the image so the deployment container can work
# with no external network at runtime.
# Any compiler download / dependency error fails the build immediately.
RUN pnpm install --frozen-lockfile && pnpm contracts:build && \
    test -s packages/contracts/artifacts/contracts/SenderRegistry.sol/SenderRegistry.json

CMD ["pnpm", "contracts:test"]
