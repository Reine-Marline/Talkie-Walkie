#!/usr/bin/env sh
set -eu

ROOT_DIR="$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)"
cd "$ROOT_DIR/backend"

if [ -z "${TOK_LOCAL_IP:-}" ]; then
  TOK_LOCAL_IP="$(python manage.py shell -c 'from talkie.qr import discover_local_ip; print(discover_local_ip())')"
fi

PORT="${PORT:-8000}"
TOK_PORT="${TOK_PORT:-$PORT}"
TOK_USE_HTTPS="${TOK_USE_HTTPS:-True}"
TOK_TLS_CERT="${TOK_TLS_CERT:-$ROOT_DIR/backend/certs/cert.pem}"
TOK_TLS_KEY="${TOK_TLS_KEY:-$ROOT_DIR/backend/certs/key.pem}"
TOK_ENABLE_TURN="${TOK_ENABLE_TURN:-True}"
TOK_TURN_USERNAME="${TOK_TURN_USERNAME:-tok}"
TOK_TURN_PASSWORD="${TOK_TURN_PASSWORD:-tokpass}"
TOK_TURN_URL="${TOK_TURN_URL:-turn:${TOK_LOCAL_IP}:3478?transport=udp,turn:${TOK_LOCAL_IP}:3478?transport=tcp}"
TOK_STUN_URL="${TOK_STUN_URL:-stun:${TOK_LOCAL_IP}:3478}"

cleanup_turn() {
  docker rm -f tok-turn >/dev/null 2>&1 || true
}

if [ "$TOK_ENABLE_TURN" = "True" ] || [ "$TOK_ENABLE_TURN" = "true" ]; then
  if command -v docker >/dev/null 2>&1; then
    if docker info >/dev/null 2>&1; then
      cleanup_turn
      if docker run -d --name tok-turn --network host \
        coturn/coturn:latest \
        -n \
        --no-cli \
        --no-tls \
        --no-dtls \
        --fingerprint \
        --realm=tok.local \
        --lt-cred-mech \
        --user "${TOK_TURN_USERNAME}:${TOK_TURN_PASSWORD}" \
        --listening-ip "${TOK_LOCAL_IP}" \
        --relay-ip "${TOK_LOCAL_IP}" \
        --external-ip "${TOK_LOCAL_IP}" \
        --listening-port 3478 \
        --min-port 49160 \
        --max-port 49200 >/dev/null; then
        trap cleanup_turn EXIT INT TERM
        echo "TURN relay started on ${TOK_LOCAL_IP}:3478 (user=${TOK_TURN_USERNAME})"
      else
        if docker ps --format '{{.Names}}' | grep -qx "tok-turn"; then
          echo "TURN relay already running in existing container tok-turn."
        else
          echo "Warning: failed to start local TURN relay; WebRTC audio may fail on restricted Wi-Fi."
        fi
      fi
    else
      echo "Warning: docker daemon is not available, TURN relay not started."
    fi
  else
    echo "Warning: docker not found, TURN relay not started."
  fi
fi

export TOK_LOCAL_IP
export TOK_PORT
export TOK_USE_HTTPS
export TOK_TLS_CERT
export TOK_TLS_KEY
export TOK_ENABLE_TURN
export TOK_TURN_USERNAME
export TOK_TURN_PASSWORD
export TOK_TURN_URL
export TOK_STUN_URL

python manage.py migrate --noinput
if [ "$TOK_USE_HTTPS" = "True" ] || [ "$TOK_USE_HTTPS" = "true" ]; then
  if [ ! -f "$TOK_TLS_CERT" ] || [ ! -f "$TOK_TLS_KEY" ]; then
    "$ROOT_DIR/scripts/generate_local_cert.sh" "$TOK_TLS_CERT" "$TOK_TLS_KEY" "$TOK_LOCAL_IP"
  fi
  python manage.py generate_qr --host "$TOK_LOCAL_IP" --port "$TOK_PORT" --secure
  echo "Tok dev server (HTTPS): https://${TOK_LOCAL_IP}:${PORT}/"
  echo "QR page: https://${TOK_LOCAL_IP}:${PORT}/qr/"
  echo "Warning: first mobile access will require accepting the self-signed certificate."
  daphne -e "ssl:${PORT}:privateKey=${TOK_TLS_KEY}:certKey=${TOK_TLS_CERT}" tok_backend.asgi:application
  status=$?
  cleanup_turn
  exit $status
fi

python manage.py generate_qr --host "$TOK_LOCAL_IP" --port "$TOK_PORT"
echo "Tok dev server (HTTP): http://${TOK_LOCAL_IP}:${PORT}/"
echo "QR page: http://${TOK_LOCAL_IP}:${PORT}/qr/"
echo "Warning: microphone is usually blocked on mobile HTTP origins."

daphne -b 0.0.0.0 -p "$PORT" tok_backend.asgi:application
status=$?
cleanup_turn
exit $status
