#!/usr/bin/env sh
set -eu

CERT_PATH="${1:?cert path required}"
KEY_PATH="${2:?key path required}"
HOST_IP="${3:?host ip required}"

CERT_DIR="$(dirname "$CERT_PATH")"
mkdir -p "$CERT_DIR"

TMP_CONF="$(mktemp)"
cat > "$TMP_CONF" <<EOF
[req]
default_bits = 2048
prompt = no
default_md = sha256
distinguished_name = dn
x509_extensions = v3_req

[dn]
CN = ${HOST_IP}

[v3_req]
subjectAltName = @alt_names

[alt_names]
DNS.1 = localhost
IP.1 = 127.0.0.1
IP.2 = ${HOST_IP}
EOF

openssl req -x509 -nodes -newkey rsa:2048 \
  -days 825 \
  -keyout "$KEY_PATH" \
  -out "$CERT_PATH" \
  -config "$TMP_CONF" >/dev/null 2>&1

rm -f "$TMP_CONF"

echo "TLS cert generated: $CERT_PATH"
echo "TLS key generated: $KEY_PATH"
