FROM python:3.11-slim
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY backend/__init__.py backend/agent.py backend/service.py backend/
CMD ["uvicorn", "backend.agent:app", "--host", "0.0.0.0", "--port", "8001"]
