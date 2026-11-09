#!/usr/bin/env bash
# One-time local PostgreSQL credentials for the academic M1 development database.
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
env_file="$root/.env.db"

if [[ -e "$env_file" ]]; then
  echo ".env.db already exists; keeping the current development database credentials."
  exit 0
fi
if ! command -v od >/dev/null 2>&1 || ! command -v tr >/dev/null 2>&1; then
  echo "GNU coreutils (od and tr) are required for local secret generation." >&2
  exit 1
fi

# A randomly generated secret is local to this installation. Never commit it.
umask 077
password="$(od -An -N24 -tx1 /dev/urandom | tr -d '[:space:]')"
if [[ "${#password}" -ne 48 ]]; then
  echo "Failed to generate the expected random database password." >&2
  exit 1
fi
cat > "$env_file" <<EOF
POSTGRES_USER=trusted_sender
POSTGRES_DB=trusted_sender
POSTGRES_PASSWORD=$password
POSTGRES_HOST_PORT=15432
EOF
chmod 600 "$env_file"
echo "Created local .env.db with a random password; it is excluded from Git."
echo "See docs/postgres-setup.md for the optional M1 PostgreSQL Compose commands."
