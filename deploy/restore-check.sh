#!/usr/bin/env bash
set -euo pipefail
source="${1:?Pass a backup file}"
database="enterprise_restore_$(date +%s)_$$"
test -s "$source"
docker compose exec -T db createdb -U enterprise "$database"
trap 'docker compose exec -T db dropdb -U enterprise "$database"' EXIT
docker compose exec -T db pg_restore -U enterprise --exit-on-error -d "$database" < "$source"
docker compose exec -T db psql -U enterprise -d "$database" -v ON_ERROR_STOP=1 -c 'SELECT version FROM schema_migrations ORDER BY version; SELECT count(*) FROM organizations;'
