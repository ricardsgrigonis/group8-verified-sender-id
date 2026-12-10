#!/usr/bin/env bash
# One-shot lab setup steps, run inside containers by compose.setup.yaml.
#
#   secrets      database passwords, one file per secret
#   chain        genesis file, four validator identities and lab.env
#   roles        admin and verifier signing keys
#   credentials  review API credentials and the SMS fixture directory
#
# Every step is safe to run again: finished work is kept, never regenerated.
# A half-finished step stops with an error instead of guessing, because
# replacing keys under an existing chain would silently break the lab.
set -euo pipefail

# The Besu and Node containers that later read these files run as UID/GID 1000.
# Windows bind mounts ignore or refuse ownership changes; that is harmless there.
hand_over() { chown -R 1000:1000 "$@" 2>/dev/null || true; }

fail() { echo "$*" >&2; exit 1; }

# Rename a file into place. On a Windows bind mount a rename can be refused
# for a moment while an indexer, antivirus or editor holds the new file open.
move() {
  local attempt
  for attempt in 1 2 3 4 5; do
    mv "$1" "$2" 2>/dev/null && return 0
    sleep 0.5
  done
  mv "$1" "$2"
}

# 24 random bytes as 48 hex characters.
random_secret() {
  local value
  value="$(od -An -N24 -tx1 /dev/urandom | tr -d '[:space:]')"
  [[ ${#value} -eq 48 ]] || fail "Could not generate a random secret."
  printf '%s' "$value"
}

# --- secrets -----------------------------------------------------------------

# One file per database password, in the form Compose mounts as a secret at
# /run/secrets/<name>. No trailing newline, hex only.
secrets() {
  local dir=/secrets name found=0
  local names=(db_superuser_password db_owner_password db_app_password)

  for name in "${names[@]}"; do
    # Starting the database before this job makes Docker create an empty
    # folder where each secret file belongs. Clear those out of the way.
    if [[ -d "$dir/$name" ]]; then
      rmdir "$dir/$name" 2>/dev/null ||
        fail "infra/besu/generated/secrets/$name is a non-empty folder; expected a password file. Remove it and run again."
    fi
    if [[ -f "$dir/$name" && -s "$dir/$name" ]]; then found=$((found + 1)); fi
  done

  if (( found == ${#names[@]} )); then
    echo "Database password files already exist; keeping them."
  elif (( found > 0 )); then
    echo "Only $found of ${#names[@]} database password files exist in infra/besu/generated/secrets." >&2
    fail "Not regenerating: an existing PostgreSQL volume was created with the old values. Restore the file, or remove the folder and that volume together."
  else
    for name in "${names[@]}"; do
      (umask 077; random_secret > "$dir/$name.tmp")
      move "$dir/$name.tmp" "$dir/$name"
    done
    echo "Created ${#names[@]} database password files."
  fi

  # Each file is mounted on its own into containers that run as different
  # users (postgres, evolve, node), so the files are readable by all of them.
  # The folder is what keeps them private on the host.
  chmod 444 "$dir"/db_*_password
  # 700 suits a host folder. A Docker volume mounted whole into containers
  # that run as other users needs 755, set through LAB_SECRETS_DIR_MODE.
  chmod "${LAB_SECRETS_DIR_MODE:-700}" "$dir"
  hand_over "$dir"
}

# --- chain -------------------------------------------------------------------

generate_chain() {
  local out=$1 work="$1/.chain-setup" i
  local names=(lmt tele2 bite verifier)

  # Build everything in a scratch directory first so an interrupted run
  # leaves nothing that looks like a finished network.
  rm -rf "$work"
  mkdir -p "$work"
  echo "Generating QBFT genesis and validator keys..."
  /opt/besu/bin/besu operator generate-blockchain-config \
    --config-file=/config/qbft-config.json \
    --to="$work/network-files" \
    --private-key-file-name=key
  [[ -s "$work/network-files/genesis.json" ]] || fail "Besu did not create genesis.json."

  local key_dirs
  mapfile -t key_dirs < <(find "$work/network-files/keys" -mindepth 1 -maxdepth 1 -type d -name '0x*' | LC_ALL=C sort)
  (( ${#key_dirs[@]} == ${#names[@]} )) || fail "Expected 4 validator identities; got ${#key_dirs[@]}."

  for i in "${!names[@]}"; do
    [[ -s "${key_dirs[$i]}/key" && -s "${key_dirs[$i]}/key.pub" ]] || fail "Missing key pair in ${key_dirs[$i]}."
    mkdir -p "$work/validators/${names[$i]}"
    cp "${key_dirs[$i]}/key" "${key_dirs[$i]}/key.pub" "$work/validators/${names[$i]}/"
    chmod 600 "$work/validators/${names[$i]}/key"
    echo "${names[$i]} validator: $(basename "${key_dirs[$i]}")"
  done

  # Copy rather than rename the folders: renaming a just-created folder is
  # unreliable on Windows bind mounts.
  cp -Rp "$work/network-files" "$out/network-files"
  cp -Rp "$work/validators" "$out/validators"
  # genesis.json goes last: its presence marks the network as complete.
  cp "$out/network-files/genesis.json" "$out/genesis.json.tmp"
  move "$out/genesis.json.tmp" "$out/genesis.json"
  rm -rf "$work"
}

# One generated env file for every lab command, kept next to the files it
# describes. The bootnode address is derived from the LMT validator key, so an
# existing file is checked against the current key instead of being rewritten.
write_lab_env() {
  local out=$1 env_file="$1/lab.env" public_key enode stored
  public_key="$(tr -d '\r\n[:space:]' < "$out/validators/lmt/key.pub")"
  public_key="${public_key#0x}"
  # Accept both 64-byte X||Y and 65-byte 04||X||Y public key encodings.
  if [[ ${#public_key} -eq 130 && ${public_key:0:2} == "04" ]]; then
    public_key="${public_key:2}"
  fi
  [[ "$public_key" =~ ^[a-fA-F0-9]{128}$ ]] || fail "Unexpected key.pub format; cannot build the bootnode address."
  # The LMT validator's fixed address on the chain network. A second lab on the
  # same machine needs its own subnet, hence the override.
  enode="enode://${public_key}@${LAB_BOOTNODE_ADDRESS:-172.29.188.11}:30303"

  if [[ -e "$env_file" ]]; then
    stored="$(sed -n 's/^BESU_BOOTNODE_ENODE=//p' "$env_file" | tr -d '\r')"
    if [[ "$stored" != "$enode" ]]; then
      # Same key, other address: the chain subnet changed after the lab was
      # created (SANDBOX_CHAIN_PREFIX in the sandbox). lab.env is in
      # infra/besu/generated for the lab scripts and in the "chain" volume for
      # the sandbox, so this advice names no path.
      if [[ "${stored%@*}" == "${enode%@*}" ]]; then
        fail "lab.env has the bootnode at ${stored#*@}, but this start expects ${enode#*@}: the chain subnet changed since this lab was created. Start it with the original subnet, or reset the lab (generated files and Besu data together) to use the new one."
      fi
      fail "lab.env does not match the LMT validator key. Remove lab.env (infra/besu/generated/lab.env for the lab scripts) to rebuild it."
    fi
    echo "lab.env already matches the validator keys; keeping it."
    return
  fi

  # No password belongs here. The database and the services that use it read
  # theirs from the files in secrets/ (see compose.evolve-services.yaml).
  cat > "$env_file.tmp" <<EOF
# Generated by compose.setup.yaml. Pass it to every lab command:
#   docker compose --env-file infra/besu/generated/lab.env -f ... up
# It holds no secrets: passwords are files under secrets/, mounted as Compose
# secrets.
BESU_BOOTNODE_ENODE=$enode
BESU_RPC_PORT=18545

# Application database user and database, created by compose.evolve.yaml.
POSTGRES_USER=trusted_sender_app
POSTGRES_DB=trusted_sender
POSTGRES_HOST_PORT=15432
EOF
  chmod 644 "$env_file.tmp"
  move "$env_file.tmp" "$env_file"
  echo "Wrote infra/besu/generated/lab.env."
}

chain() {
  local out=/generated complete=1 present=0 name
  [[ -s "$out/genesis.json" ]] && present=1 || complete=0
  for name in lmt tele2 bite verifier; do
    if [[ -s "$out/validators/$name/key" && -s "$out/validators/$name/key.pub" ]]; then
      present=1
    else
      complete=0
    fi
  done
  if [[ -e "$out/validators" || -e "$out/network-files" ]]; then present=1; fi

  if (( complete )); then
    echo "Genesis and validator keys already exist; keeping them."
  elif (( present )); then
    echo "Incomplete chain files under infra/besu/generated (genesis.json, validators/, network-files/)." >&2
    fail "Not regenerating: existing Besu volumes may depend on them. Inspect them, or remove the folder and the Besu volumes together."
  else
    generate_chain "$out"
  fi

  write_lab_env "$out"
  chmod 755 "$out"
  hand_over "$out/genesis.json" "$out/validators" "$out/network-files" "$out/lab.env"
  # The deploy job (UID 1000) writes deployment.json into this folder later.
  chown 1000:1000 "$out" 2>/dev/null || true
}

# --- roles -------------------------------------------------------------------

roles() {
  local dir=/roles role
  if [[ -s "$dir/admin.key" && -s "$dir/verifier.key" ]]; then
    echo "Admin and verifier keys already exist; keeping them."
  elif [[ -e "$dir/admin.key" || -e "$dir/verifier.key" ]]; then
    fail "Only one of admin.key and verifier.key exists in infra/besu/generated/roles. Inspect before proceeding."
  else
    umask 077
    # An EVM signing key is a 32-byte secp256k1 scalar. With uniform random
    # bytes the chance of an invalid scalar is negligible; ethers validates it.
    for role in admin verifier; do
      node -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString("hex") + "\n")' > "$dir/$role.key.tmp"
    done
    for role in admin verifier; do
      move "$dir/$role.key.tmp" "$dir/$role.key"
    done
    echo "Created admin and verifier signing keys."
  fi
  chmod 700 "$dir"
  chmod 600 "$dir/admin.key" "$dir/verifier.key"
  hand_over "$dir"
}

# --- credentials -------------------------------------------------------------

credentials() {
  # The SMS seed job (UID 1000) writes its fixture files here after deployment.
  chmod 700 /fixture/api /fixture/m2
  hand_over /fixture/api /fixture/m2
  # m2-fixture.mjs creates the token and digest files once and validates an
  # existing pair. Run it as the user that the API and its tests read them as.
  cd /fixture/m2
  setpriv --reuid=1000 --regid=1000 --clear-groups node /setup/m2-fixture.mjs
  echo "Review API credentials are in place."
}

case "${1:-}" in
  secrets | chain | roles | credentials) "$1" ;;
  *) fail "Usage: lab-setup.sh {secrets|chain|roles|credentials}" ;;
esac
