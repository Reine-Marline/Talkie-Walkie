"""Generate QR image that points to the Tok join URL."""

from __future__ import annotations

from pathlib import Path

from django.conf import settings
from django.core.management.base import BaseCommand

from talkie.qr import build_join_url, discover_local_ip, render_qr_png


class Command(BaseCommand):
    help = "Generate startup QR code for mobile join flow."

    def add_arguments(self, parser):
        parser.add_argument("--host", dest="host", default="")
        parser.add_argument("--port", dest="port", type=int, default=settings.TOK_PORT)
        parser.add_argument(
            "--secure",
            action="store_true",
            default=settings.TOK_USE_HTTPS,
            help="Generate HTTPS join URL",
        )
        parser.add_argument(
            "--output",
            dest="output",
            default=str(settings.TOK_QR_OUTPUT),
            help="Path to PNG output file",
        )

    def handle(self, *args, **options):
        host = options["host"].strip() or settings.TOK_LOCAL_IP or discover_local_ip()
        port = int(options["port"])
        secure = bool(options["secure"])
        output_path = Path(options["output"]).expanduser().resolve()

        join_url = build_join_url(host, port, secure=secure)
        output_path.parent.mkdir(parents=True, exist_ok=True)
        output_path.write_bytes(render_qr_png(join_url))

        self.stdout.write(self.style.SUCCESS(f"QR generated: {output_path}"))
        self.stdout.write(self.style.SUCCESS(f"Join URL: {join_url}"))
