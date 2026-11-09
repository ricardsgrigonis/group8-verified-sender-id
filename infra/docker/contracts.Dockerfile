# Shared M0/M1 contract tooling image. Uses the version pinned in .nvmrc.
FROM node:26.13.0-bookworm-slim

WORKDIR /workspace

RUN npm install --global pnpm@12.18.0

# Copy project code as an unprivileged user. .dockerignore excludes secrets.
COPY --chown=node:node . .

RUN chown node:node /workspace
USER node

RUN test -w /workspace

# One build-time download of the Solidity 0.8.38 compiler. Persist the compiled
# artifact + Hardhat cache in the image so ephemeral Besu deployment / RPC smoke
# containers can work with no external network at runtime.
# Any compiler download / dependency error fails the build immediately.
RUN pnpm install --frozen-lockfile && pnpm contracts:build && \
    test -s packages/contracts/artifacts/contracts/SenderRegistry.sol/SenderRegistry.json && \
    node --input-type=module -e "import('./apps/sms-gateway/chain-ethers.mjs').then(m => { if (!m.version.startsWith('6.')) throw new Error('Unexpected ethers version'); })"

CMD ["pnpm", "contracts:test"]
