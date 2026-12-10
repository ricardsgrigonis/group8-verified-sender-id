# Evolve migration runner for the sandbox's db-migrate step (compose.sandbox.yaml).
# Evolve publishes no container image, so this pins the 3.2.0 standalone CLI
# release and verifies its SHA-256 before use. The binary is a self-contained
# .NET program linked against glibc, hence Debian rather than Alpine.
FROM debian:bookworm-slim

# Native libraries a self-contained .NET program needs on Debian 12.
RUN apt-get update \
    && apt-get install -y --no-install-recommends \
       ca-certificates libgcc-s1 libgssapi-krb5-2 libicu72 libssl3 libstdc++6 zlib1g \
    && rm -rf /var/lib/apt/lists/*

ADD --checksum=sha256:58f456c476f3fb0971ec00845c593a3a2f86c3ba1325bc28df11f40381292e4f \
    https://github.com/lecaillon/Evolve/releases/download/3.2.0/evolve_3.2.0_Linux-64bit.tar.gz \
    /tmp/evolve.tar.gz
RUN tar -xzf /tmp/evolve.tar.gz -C /tmp \
    && install -m 0755 /tmp/evolve_3.2.0_Linux-64bit/evolve /usr/local/bin/evolve \
    && rm -rf /tmp/evolve.tar.gz /tmp/evolve_3.2.0_Linux-64bit

# The repository's migrations are named 001_init.sql and wrap themselves in
# BEGIN/COMMIT, because they are also applied directly with psql. Evolve
# expects V<version>__<description>.sql and opens its own transaction.
# This entrypoint stages renamed copies, leaving the source files untouched:
#   001_init.sql -> V001__init.sql
# A file that manages its own transaction gets Evolve's "evolve-tx-off"
# first-line marker, so its BEGIN/COMMIT stays in charge. A file without
# BEGIN is copied as is and runs inside Evolve's transaction.
COPY --chmod=0755 <<'EOF' /usr/local/bin/evolve-migrate
#!/bin/sh
set -eu

source_dir="${MIGRATIONS_DIR:-/migrations}"
staged_dir="$(mktemp -d)"
count=0

for file in "$source_dir"/[0-9]*_*.sql; do
  [ -f "$file" ] || continue
  name="$(basename "$file")"
  target="$staged_dir/V${name%%_*}__${name#*_}"
  if grep -q '^BEGIN;' "$file"; then
    { printf '%s\n' '-- evolve-tx-off'; cat "$file"; } > "$target"
  else
    cp "$file" "$target"
  fi
  count=$((count + 1))
done

if [ "$count" -eq 0 ]; then
  echo "No migration files (NNN_name.sql) found in $source_dir" >&2
  exit 1
fi
echo "Staged $count migration file(s) from $source_dir"

# The owner password arrives as a mounted secret file, never as a variable.
password_file="${APP_DB_OWNER_PASSWORD_FILE:?set APP_DB_OWNER_PASSWORD_FILE to the mounted secret file}"
[ -r "$password_file" ] || { echo "Cannot read the owner password file $password_file" >&2; exit 1; }
owner_password="$(cat "$password_file")"
[ -n "$owner_password" ] || { echo "The owner password file $password_file is empty" >&2; exit 1; }

# Connection values must not contain ';' (the connection-string separator).
exec evolve "${EVOLVE_COMMAND:-migrate}" postgresql \
  --connection-string "Server=${DB_HOST};Port=${DB_PORT:-5432};Database=${APP_DB_NAME};User Id=${APP_DB_OWNER};Password=${owner_password};" \
  --location "$staged_dir" \
  --schema "$APP_DB_SCHEMA" \
  --metadata-table-schema "${EVOLVE_METADATA_SCHEMA:-evolve}" \
  --erase-disabled true \
  "$@"
EOF

RUN useradd --system --create-home --home-dir /home/evolve evolve
USER evolve

# The single-file .NET program unpacks its native parts here on first start.
ENV DOTNET_BUNDLE_EXTRACT_BASE_DIR=/tmp/dotnet-bundle

ENTRYPOINT ["evolve-migrate"]
