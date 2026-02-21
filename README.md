# Tok

Tok is a local-network talkie-walkie web app built with Django, Channels, WebSocket signaling, and WebRTC audio.

Users connect to the same Wi-Fi, scan a QR code, open the web app, and use **push-to-talk** audio where only one user can speak at a time.

## Features

- Local-only operation (no cloud services required)
- QR onboarding page for mobile join flow
- WebRTC real-time audio between peers
- Local TURN relay support for Wi-Fi networks that block peer-to-peer media
- WebSocket signaling and single-speaker microphone lock
- Redis-backed shared state (optional, recommended)
- Dockerized runtime

## Project Tree

```text
.
├── backend/
│   ├── manage.py
│   ├── talkie/
│   │   ├── apps.py
│   │   ├── consumers.py
│   │   ├── management/commands/generate_qr.py
│   │   ├── qr.py
│   │   ├── routing.py
│   │   ├── state.py
│   │   ├── urls.py
│   │   └── views.py
│   └── tok_backend/
│       ├── asgi.py
│       ├── settings.py
│       ├── urls.py
│       └── wsgi.py
├── frontend/
│   ├── static/
│   │   ├── css/styles.css
│   │   └── js/
│   │       ├── app.js
│   │       ├── signaling.js
│   │       └── webrtc.js
│   └── templates/talkie/
│       ├── index.html
│       └── qr.html
├── scripts/
│   ├── run_dev.sh
│   └── start.sh
├── .env.example
├── .dockerignore
├── docker-compose.yml
├── Dockerfile
├── package.json
├── requirements.txt
└── README.md
```

## Local Run (Without Docker)

1. Create environment and install deps:

```bash
python -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
```

2. Optional env setup:

```bash
cp .env.example .env
```

3. Start (auto-migrate + QR generation + Daphne):

```bash
./scripts/run_dev.sh
```

4. Open:

- App: `https://<LOCAL_IP>:8000/`
- QR page: `https://<LOCAL_IP>:8000/qr/`

Important for mobile microphones:

- The default dev mode uses HTTPS with a self-signed cert.
- On first access, accept/trust the certificate warning in the phone browser.
- If you force HTTP (`TOK_USE_HTTPS=False`), most mobile browsers block microphone APIs.
- `run_dev.sh` starts a local coturn container automatically (needs Docker daemon available).
- On each listening device, tap `Enable Listening` once so mobile autoplay restrictions do not block remote audio.
- If you still see old behavior, hard-refresh the page or clear browser cache (static assets are cache-busted).

## Docker Run

### Docker only

```bash
docker build -t tok .
docker run --rm -p 8000:8000 --name tok \
  -e ALLOWED_HOSTS='*' \
  -e PORT=8000 \
  -e REDIS_URL='redis://host.docker.internal:6379/0' \
  tok
```

To force HTTP mode:

```bash
docker run --rm -p 8000:8000 --name tok \
  -e TOK_USE_HTTPS=False \
  tok
```

### Docker Compose (includes Redis)

```bash
export TOK_LOCAL_IP=<YOUR_LAN_IP>
docker compose up --build
```

## Notes

- `REDIS_URL` is optional. If omitted, lock/session state is process-local in memory.
- For production-like local deployment, prefer Redis and a single trusted LAN.
- Dev startup scripts now generate and use a self-signed HTTPS cert by default.
- TURN credentials default to `tok / tokpass` and can be changed with env vars.
- Default TURN URL now includes both UDP and TCP transports for better Wi-Fi compatibility.
