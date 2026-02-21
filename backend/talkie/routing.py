from django.urls import path

from .consumers import TalkieConsumer

websocket_urlpatterns = [
    path("ws/talkie/", TalkieConsumer.as_asgi()),
]
