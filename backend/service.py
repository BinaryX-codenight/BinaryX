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


def operator_dogrula(x_operator_key: str = Header(default="")):
    """Anahtar yapılandırılmışsa operatörün yazma yetkisini doğrular."""
    anahtar = os.getenv("OPERATOR_KEY")
    if anahtar is None:
        return
    if not x_operator_key or not secrets.compare_digest(anahtar.encode(), x_operator_key.encode()):
        raise HTTPException(401, "Operatör anahtarı gerekli.")
