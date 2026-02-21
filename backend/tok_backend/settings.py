"""Django settings for Tok local talkie-walkie project."""

from __future__ import annotations

import os
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent.parent
BASE_DIR = BACKEND_DIR.parent


# SECURITY
SECRET_KEY = os.getenv("SECRET_KEY", "dev-only-insecure-secret-key-change-me")
DEBUG = os.getenv("DEBUG", "True").lower() in {"1", "true", "yes", "on"}

ALLOWED_HOSTS = [
    host.strip()
    for host in os.getenv("ALLOWED_HOSTS", "*").split(",")
    if host.strip()
]

csrf_origins_raw = os.getenv("CSRF_TRUSTED_ORIGINS", "")
CSRF_TRUSTED_ORIGINS = [
    origin.strip() for origin in csrf_origins_raw.split(",") if origin.strip()
]


# APPLICATIONS
INSTALLED_APPS = [
    "daphne",
    "channels",
    "django.contrib.admin",
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "django.contrib.messages",
    "django.contrib.staticfiles",
    "talkie",
]

MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "django.contrib.messages.middleware.MessageMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
]

ROOT_URLCONF = "tok_backend.urls"

TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "DIRS": [BASE_DIR / "frontend" / "templates"],
        "APP_DIRS": True,
        "OPTIONS": {
            "context_processors": [
                "django.template.context_processors.request",
                "django.contrib.auth.context_processors.auth",
                "django.contrib.messages.context_processors.messages",
            ],
        },
    }
]

WSGI_APPLICATION = "tok_backend.wsgi.application"
ASGI_APPLICATION = "tok_backend.asgi.application"


# DATABASE
DATABASES = {
    "default": {
        "ENGINE": "django.db.backends.sqlite3",
        "NAME": BACKEND_DIR / "db.sqlite3",
    }
}


# PASSWORDS
AUTH_PASSWORD_VALIDATORS = [
    {
        "NAME": "django.contrib.auth.password_validation.UserAttributeSimilarityValidator",
    },
    {
        "NAME": "django.contrib.auth.password_validation.MinimumLengthValidator",
    },
    {
        "NAME": "django.contrib.auth.password_validation.CommonPasswordValidator",
    },
    {
        "NAME": "django.contrib.auth.password_validation.NumericPasswordValidator",
    },
]


# I18N/TIME
LANGUAGE_CODE = "en-us"
TIME_ZONE = "UTC"
USE_I18N = True
USE_TZ = True


# STATIC
STATIC_URL = "/static/"
STATICFILES_DIRS = [BASE_DIR / "frontend" / "static"]
STATIC_ROOT = BACKEND_DIR / "staticfiles"


DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"


# TOK RUNTIME CONFIG
TOK_DEFAULT_ROOM = os.getenv("TOK_DEFAULT_ROOM", "main")
TOK_PORT = int(os.getenv("TOK_PORT", os.getenv("PORT", "8000")))
TOK_LOCAL_IP = os.getenv("TOK_LOCAL_IP", "").strip()
TOK_USE_HTTPS = os.getenv("TOK_USE_HTTPS", "True").lower() in {
    "1",
    "true",
    "yes",
    "on",
}
TOK_TLS_CERT = os.getenv("TOK_TLS_CERT", str(BACKEND_DIR / "certs" / "cert.pem"))
TOK_TLS_KEY = os.getenv("TOK_TLS_KEY", str(BACKEND_DIR / "certs" / "key.pem"))
TOK_ENABLE_TURN = os.getenv("TOK_ENABLE_TURN", "True").lower() in {
    "1",
    "true",
    "yes",
    "on",
}
TOK_STUN_URL = os.getenv("TOK_STUN_URL", "").strip()
TOK_TURN_URL = os.getenv("TOK_TURN_URL", "").strip()
TOK_TURN_USERNAME = os.getenv("TOK_TURN_USERNAME", "tok").strip()
TOK_TURN_PASSWORD = os.getenv("TOK_TURN_PASSWORD", "tokpass").strip()
TOK_QR_OUTPUT = Path(
    os.getenv(
        "TOK_QR_OUTPUT",
        str(BACKEND_DIR / "staticfiles" / "generated" / "join_qr.png"),
    )
)

REDIS_URL = os.getenv("REDIS_URL", "").strip()

if REDIS_URL:
    CHANNEL_LAYERS = {
        "default": {
            "BACKEND": "channels_redis.core.RedisChannelLayer",
            "CONFIG": {
                "hosts": [REDIS_URL],
            },
        }
    }
else:
    CHANNEL_LAYERS = {
        "default": {
            "BACKEND": "channels.layers.InMemoryChannelLayer",
        }
    }


LOGGING = {
    "version": 1,
    "disable_existing_loggers": False,
    "handlers": {
        "console": {
            "class": "logging.StreamHandler",
        }
    },
    "root": {
        "handlers": ["console"],
        "level": os.getenv("LOG_LEVEL", "INFO"),
    },
}
