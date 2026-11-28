#!/usr/bin/env bash
set -euo pipefail
umask 077
target="${1:?Pass a destination file}"
partial="$target.partial"
trap 'rm -f -- "$partial"' EXIT
docker compose exec -T db pg_dump -U enterprise -d enterprise -Fc > "$partial"
test -s "$partial"
mv -- "$partial" "$target"
