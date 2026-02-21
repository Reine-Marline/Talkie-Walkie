#!/usr/bin/env sh
set -eu

cd /app/backend

if [ -z "${TOK_LOCAL_IP:-}" ]; then
  TOK_LOCAL_IP="$(python manage.py shell -c 'from talkie.qr import discover_local_ip; print(discover_local_ip())')"
fi

PORT="${PORT:-8000}"
TOK_PORT="${TOK_PORT:-$PORT}"
TOK_USE_HTTPS="${TOK_USE_HTTPS:-True}"
TOK_TLS_CERT="${TOK_TLS_CERT:-/app/backend/certs/cert.pem}"
TOK_TLS_KEY="${TOK_TLS_KEY:-/app/backend/certs/key.pem}"
TOK_ENABLE_TURN="${TOK_ENABLE_TURN:-True}"
TOK_TURN_USERNAME="${TOK_TURN_USERNAME:-tok}"
TOK_TURN_PASSWORD="${TOK_TURN_PASSWORD:-tokpass}"
TOK_TURN_URL="${TOK_TURN_URL:-turn:${TOK_LOCAL_IP}:3478?transport=udp,turn:${TOK_LOCAL_IP}:3478?transport=tcp}"
TOK_STUN_URL="${TOK_STUN_URL:-stun:${TOK_LOCAL_IP}:3478}"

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
python manage.py collectstatic --noinput
if [ "$TOK_USE_HTTPS" = "True" ] || [ "$TOK_USE_HTTPS" = "true" ]; then
  if [ ! -f "$TOK_TLS_CERT" ] || [ ! -f "$TOK_TLS_KEY" ]; then
    /app/scripts/generate_local_cert.sh "$TOK_TLS_CERT" "$TOK_TLS_KEY" "$TOK_LOCAL_IP"
  fi
  python manage.py generate_qr --host "$TOK_LOCAL_IP" --port "$TOK_PORT" --secure
  echo "Tok available at https://${TOK_LOCAL_IP}:${PORT}/"
  echo "QR page: https://${TOK_LOCAL_IP}:${PORT}/qr/"
  echo "TURN URL: ${TOK_TURN_URL}"
  echo "Warning: first mobile access will require accepting the self-signed certificate."
  exec daphne -e "ssl:${PORT}:privateKey=${TOK_TLS_KEY}:certKey=${TOK_TLS_CERT}" tok_backend.asgi:application
fi

python manage.py generate_qr --host "$TOK_LOCAL_IP" --port "$TOK_PORT"
echo "Tok available at http://${TOK_LOCAL_IP}:${PORT}/"
echo "QR page: http://${TOK_LOCAL_IP}:${PORT}/qr/"
echo "TURN URL: ${TOK_TURN_URL}"
echo "Warning: microphone is usually blocked on mobile HTTP origins."
exec daphne -b 0.0.0.0 -p "$PORT" tok_backend.asgi:application
