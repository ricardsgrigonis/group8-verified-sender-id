# M1 Besu -> PostgreSQL worker. Reuses the verified Solidity ABI artifact,
# ethers and SMS reducer bundled in the locally built contract-tools image.
FROM trusted-sender-contracts:dev

USER root
# psql is the only extra runtime dependency; no changes to pnpm-lock.yaml.
# Debian's apt package signatures are verified independently of HTTPS.
RUN apt-get update \
    && apt-get install -y --no-install-recommends postgresql-client \
    && rm -rf /var/lib/apt/lists/*

USER node
RUN command -v psql && test -s packages/contracts/artifacts/contracts/SenderRegistry.sol/SenderRegistry.json

CMD ["node", "--experimental-strip-types", "packages/contracts/scripts/besu-db-sync.mjs"]
