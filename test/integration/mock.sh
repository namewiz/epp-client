#!/usr/bin/env bash
# Starts or stops the epp-test mock EPP server used by the integration tests.
#
#   eval "$(test/integration/mock.sh up)"   # start it and export the settings
#   npm run test:integration
#   test/integration/mock.sh down
#
# The mock is riftcell/epp-mock (https://github.com/riftcell/epp-test), a
# stateful in-memory EPP registry. Override the image with EPP_MOCK_IMAGE.
set -euo pipefail

IMAGE="${EPP_MOCK_IMAGE:-riftcell/epp-mock:v1.5.0}"
NAME="${EPP_MOCK_CONTAINER:-epp-client-mock}"
EPP_PORT="${EPP_MOCK_PORT:-7700}"
ADMIN_PORT="${EPP_MOCK_ADMIN_PORT:-8700}"
TOKEN="${EPP_MOCK_ADMIN_TOKEN:-epp-client-integration}"
CA_FILE="${EPP_MOCK_CA_FILE:-${TMPDIR:-/tmp}/epp-client-mock-ca.pem}"

up() {
  docker rm -f "$NAME" >/dev/null 2>&1 || true
  # A frozen virtual clock and a fixed seed make dates and generated
  # authInfo the same on every run.
  docker run -d --name "$NAME" \
    -p "127.0.0.1:${EPP_PORT}:7700" -p "127.0.0.1:${ADMIN_PORT}:8700" \
    -e EPP_MOCK_ADMIN_ADDR=0.0.0.0:8700 -e EPP_MOCK_ADMIN_TOKEN="$TOKEN" \
    "$IMAGE" --clock-start=2026-01-01T00:00:00Z --rand-seed=42 >/dev/null

  for _ in $(seq 1 60); do
    if curl -fsS "http://127.0.0.1:${ADMIN_PORT}/healthz" >/dev/null 2>&1; then
      break
    fi
    sleep 0.5
  done

  # The server generates a new CA at every start; trusting it lets the tests
  # keep certificate verification on.
  curl -fsS -H "Authorization: Bearer ${TOKEN}" \
    "http://127.0.0.1:${ADMIN_PORT}/ca.pem" -o "$CA_FILE"

  echo "export EPP_MOCK_HOST=localhost"
  echo "export EPP_MOCK_PORT=${EPP_PORT}"
  echo "export EPP_MOCK_ADMIN_URL=http://127.0.0.1:${ADMIN_PORT}"
  echo "export EPP_MOCK_ADMIN_TOKEN=${TOKEN}"
  echo "export EPP_MOCK_CA_FILE=${CA_FILE}"
}

down() {
  docker rm -f "$NAME" >/dev/null 2>&1 || true
}

case "${1:-}" in
  up) up ;;
  down) down ;;
  *) echo "usage: $0 up|down" >&2; exit 2 ;;
esac
