#!/usr/bin/env bash
# Run with Bash from a Linux or WSL checkout.
# M3 adds the React interface on top of the accepted M2 lab. The M2 steps run
# unchanged through scripts/m2-lab.sh.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
project=${COMPOSE_PROJECT_NAME:-trusted-sender-registry}

compose() {
  docker compose -p "$project" --env-file .env.besu --env-file .env.db \
    -f compose.yaml -f compose.besu.yaml -f compose.postgres.yaml \
    -f compose.sync.yaml -f compose.api.yaml -f compose.nest.yaml -f compose.m2.yaml \
    -f compose.web.yaml \
    --profile besu --profile db --profile sync --profile api --profile nest --profile web "$@"
}

start_web() {
  docker buildx build --load -f infra/docker/web.Dockerfile -t trusted-sender-web:dev .
  # The operator screens and SMS checks read each operator's local registry
  # copy, which only these M1 workers keep fresh. They resume from their
  # saved cursors and never reset chain or database state.
  compose up -d --wait sync-lmt sync-tele2 sync-bite web
  echo "Web interface: http://127.0.0.1:${WEB_HOST_PORT:-13080}"
}

case "${1:-}" in
  fresh | existing)
    bash scripts/m2-lab.sh "$1"
    start_web
    ;;
  web)
    # Rebuild and restart only the interface on an M2 lab that is already running.
    start_web
    ;;
  check)
    bash scripts/m2-lab.sh check
    compose run --rm web-smoke
    ;;
  *)
    echo "Usage: bash scripts/m3-lab.sh {fresh|existing|web|check}" >&2
    exit 2
    ;;
esac
