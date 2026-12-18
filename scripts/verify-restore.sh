#!/bin/bash
# Stream a snapshot directly to an isolated, temporary PostgreSQL instance.
set -euo pipefail
cd "$(dirname "$0")/.."
instance=$(docker run -d --rm --network none --tmpfs /var/lib/postgresql/data -e POSTGRES_USER=crosslink -e POSTGRES_HOST_AUTH_METHOD=trust postgres:17-alpine@sha256:69bacad2d537e24ac7f3e54cf875c3f0c2e8a985a40db3f63d27ab777748cd67)
trap 'docker stop "$instance" >/dev/null' EXIT
for i in {1..40}; do
  if docker exec "$instance" pg_isready -q -h 127.0.0.1 -U crosslink; then break; fi
  sleep 1
done
docker compose exec -T db pg_dump -Fc -U crosslink crosslink |
  docker exec -i "$instance" pg_restore --exit-on-error --no-owner -U crosslink -d crosslink
for table in church broadcast audit; do
  query="SELECT COUNT(*) FROM $table"
  source_count=$(docker compose exec -T db psql -U crosslink -Atc "$query")
  restored_count=$(docker exec "$instance" psql -U crosslink -Atc "$query")
  test "$source_count" = "$restored_count"
  echo "$table row count matches"
done
