"""QR and local network helper functions."""

from __future__ import annotations

import base64
import io
import socket
from typing import Optional

import qrcode


def discover_local_ip(fallback: str = "127.0.0.1") -> str:
    """Discover the machine's LAN IP without external dependencies."""
    probe = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        probe.connect(("10.255.255.255", 1))
        ip = probe.getsockname()[0]
        return ip or fallback
    except OSError:
        return fallback
    finally:
        probe.close()


def build_join_url(host: str, port: int, secure: bool = False) -> str:
    scheme = "https" if secure else "http"
    return f"{scheme}://{host}:{port}/"


def render_qr_png(content: str) -> bytes:
    qr = qrcode.QRCode(
        version=None,
        error_correction=qrcode.constants.ERROR_CORRECT_M,
        box_size=10,
        border=2,
    )
    qr.add_data(content)
    qr.make(fit=True)
    image = qr.make_image(fill_color="#111111", back_color="white")

    output = io.BytesIO()
    image.save(output, format="PNG")
    return output.getvalue()


def render_qr_data_uri(content: str) -> str:
    png = render_qr_png(content)
    encoded = base64.b64encode(png).decode("ascii")
    return f"data:image/png;base64,{encoded}"


def parse_port_from_host(host_header: str, default_port: int) -> int:
    if not host_header:
        return default_port

    if ":" not in host_header:
        return default_port

    try:
        return int(host_header.rsplit(":", 1)[1])
    except (ValueError, IndexError):
        return default_port


def parse_host_without_port(host_header: str) -> Optional[str]:
    if not host_header:
        return None

    return host_header.rsplit(":", 1)[0]
