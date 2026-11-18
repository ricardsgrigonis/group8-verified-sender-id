#!/usr/bin/env bash
# Run with Bash from a Linux or WSL checkout.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
project=${COMPOSE_PROJECT_NAME:-trusted-sender-registry}

compose() {
  docker compose -p "$project" --env-file .env.besu --env-file .env.db \
    -f compose.yaml -f compose.besu.yaml -f compose.postgres.yaml \
    -f compose.sync.yaml -f compose.api.yaml -f compose.nest.yaml -f compose.m2.yaml \
    --profile besu --profile db --profile sync --profile api --profile nest "$@"
}

case "${1:-}" in
  fresh)
    for path in .env.besu .env.db infra/besu/generated; do
      if [[ -e "$path" || -L "$path" ]]; then
        echo "Found existing lab files at $path. Use the existing-lab instructions." >&2
        exit 1
      fi
    done
    # The Compose project name is shared by default, even across different clones.
    volumes=$(docker volume ls -q --filter "label=com.docker.compose.project=$project")
    if [[ -n "$volumes" ]]; then
      echo "Found volumes for $project. Use the checkout that owns that lab or a fresh Docker context." >&2
      exit 1
    fi
    bash scripts/besu-init.sh
    bash scripts/db-init.sh
    bash scripts/besu-roles-init.sh
    docker compose -p "$project" -f compose.yaml build hardhat-node
    docker buildx build --load -f infra/docker/sync.Dockerfile -t trusted-sender-sync:dev .
    ;;
  existing)
    if [[ ! -f .env.besu || ! -f .env.db || ! -f infra/besu/generated/genesis.json || ! -f infra/besu/generated/deployment.json ]]; then
      echo "Use the original checkout with its environment files and registry deployment." >&2
      exit 1
    fi
    # An incorrect project name would otherwise create empty replacement volumes.
    docker volume inspect "${project}_besu-lmt-data" "${project}_besu-tele2-data" \
      "${project}_besu-bite-data" "${project}_besu-verifier-data" "${project}_postgres18-data" >/dev/null
    ;;
  check)
    compose run --rm m2-api-smoke
    exit
    ;;
  *)
    echo "Usage: bash scripts/m2-lab.sh {fresh|existing|check}" >&2
    exit 2
    ;;
esac

compose config --quiet
compose up -d --wait besu-lmt besu-tele2 besu-bite besu-verifier postgres
if [[ $1 == fresh ]]; then
  compose run --rm besu-smoke
  compose run --rm besu-deploy
  compose run --rm db-migrate-sync
  bash scripts/api-fixture-init.sh
  compose run --rm api-fixture-seed
fi

bash scripts/m2-fixture-init.sh
docker buildx build --load -f infra/docker/nest-api.Dockerfile -t trusted-sender-nest:dev .
compose run --rm db-migrate-review
compose up -d --wait sms-api-nest
