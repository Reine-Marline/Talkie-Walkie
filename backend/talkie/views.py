"""HTTP views for Tok frontend and QR onboarding page."""

from __future__ import annotations

import json

from django.conf import settings
from django.http import JsonResponse
from django.shortcuts import render

from .qr import (
    build_join_url,
    discover_local_ip,
    parse_host_without_port,
    parse_port_from_host,
    render_qr_data_uri,
)


def _split_urls(value: str) -> list[str]:
    return [item.strip() for item in (value or "").split(",") if item.strip()]


def index(request):
    port = parse_port_from_host(request.get_host(), settings.TOK_PORT)

    host_from_request = parse_host_without_port(request.get_host())
    if settings.TOK_LOCAL_IP:
        host = settings.TOK_LOCAL_IP
    elif host_from_request and host_from_request not in {"localhost", "127.0.0.1"}:
        host = host_from_request
    else:
        host = discover_local_ip()

    ice_servers = []
    stun_urls = _split_urls(settings.TOK_STUN_URL) or [f"stun:{host}:3478"]
    ice_servers.append({"urls": stun_urls})

    turn_urls = _split_urls(settings.TOK_TURN_URL) or [
        f"turn:{host}:3478?transport=udp",
        f"turn:{host}:3478?transport=tcp",
    ]
    if settings.TOK_ENABLE_TURN and turn_urls:
        ice_servers.append(
            {
                "urls": turn_urls,
                "username": settings.TOK_TURN_USERNAME,
                "credential": settings.TOK_TURN_PASSWORD,
            }
        )

    return render(
        request,
        "talkie/index.html",
        {
            "default_room": settings.TOK_DEFAULT_ROOM,
            "rtc_config_json": json.dumps(
                {
                    "iceServers": ice_servers,
                    "bundlePolicy": "max-bundle",
                    "iceTransportPolicy": "all",
                }
            ),
            "turn_enabled": settings.TOK_ENABLE_TURN,
            "turn_host": host,
            "turn_port": port,
        },
    )


def qr_page(request):
    port = parse_port_from_host(request.get_host(), settings.TOK_PORT)

    host_from_request = parse_host_without_port(request.get_host())
    if settings.TOK_LOCAL_IP:
        host = settings.TOK_LOCAL_IP
    elif host_from_request and host_from_request not in {"localhost", "127.0.0.1"}:
        host = host_from_request
    else:
        host = discover_local_ip()

    use_https = settings.TOK_USE_HTTPS or request.is_secure()
    join_url = build_join_url(host, port, secure=use_https)

    return render(
        request,
        "talkie/qr.html",
        {
            "join_url": join_url,
            "qr_data_uri": render_qr_data_uri(join_url),
        },
    )


def healthz(request):
    return JsonResponse({"status": "ok"})
