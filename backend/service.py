import os
import secrets

from fastapi import Header, HTTPException


def service_key():
    key = os.getenv("SERVICE_KEY")
    if not key:
        raise HTTPException(503, "Servis anahtarı tanımlanmamış.")
    return key


def authenticate(x_service_key: str = Header(default="")):
    if not secrets.compare_digest(service_key().encode(), x_service_key.encode()):
        raise HTTPException(401, "Geçersiz servis anahtarı.")
