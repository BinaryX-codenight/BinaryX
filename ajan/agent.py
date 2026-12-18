"""Karar ajanının Uvicorn giriş noktası."""
from backend.agent import app, ask, explain, parse

__all__ = ["app", "ask", "explain", "parse"]
