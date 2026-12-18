"""Çekirdek servisin Uvicorn giriş noktası."""
from backend.main import app, create_app

__all__ = ["app", "create_app"]
