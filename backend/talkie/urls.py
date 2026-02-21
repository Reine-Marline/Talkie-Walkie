from django.urls import path

from . import views

urlpatterns = [
    path("", views.index, name="talkie_index"),
    path("qr/", views.qr_page, name="talkie_qr"),
    path("healthz/", views.healthz, name="talkie_healthz"),
]
