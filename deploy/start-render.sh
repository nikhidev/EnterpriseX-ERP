#!/usr/bin/env bash
set -euo pipefail

: "${DATABASE_URL:?Set the dedicated PostgreSQL connection string}"
: "${JWT_SECRET:?Set a private signing secret}"
: "${SERVICE_KEY:?Set a private processing service key}"
: "${ACCOUNT_PASSWORDS:?Set private, distinct passwords for assigned accounts}"

node db/migrate.mjs
node db/seed.mjs

pids=()
stop_services() {
  trap - EXIT INT TERM
  kill "${pids[@]}" 2>/dev/null || true
  wait || true
}
trap stop_services EXIT
trap 'exit 0' INT TERM

redis-server --bind 127.0.0.1 --save "" --appendonly no --maxmemory 24mb --maxmemory-policy noeviction &
pids+=("$!")
/opt/processing/bin/uvicorn main:app --app-dir python --host 127.0.0.1 --port 8000 &
pids+=("$!")
node api/server.mjs &
pids+=("$!")
node api/worker.mjs &
pids+=("$!")
node web/server.js &
pids+=("$!")
wait -n "${pids[@]}"
