FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    ENABLE_LOCAL_EMBEDDINGS=false

WORKDIR /app

COPY apps/analyzer/requirements.txt ./requirements.txt
RUN pip install --no-cache-dir -r requirements.txt

COPY apps/analyzer/analyzer ./analyzer

EXPOSE 8000

CMD ["sh", "-c", "exec uvicorn analyzer.main:app --host 0.0.0.0 --port ${PORT:-8000} --limit-concurrency 4"]
