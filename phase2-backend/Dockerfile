FROM python:3.12-slim

WORKDIR /code

RUN apt-get update && apt-get install -y --no-install-recommends \
    gcc libpq-dev curl \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY engine ./engine
COPY app ./app
COPY alembic ./alembic
COPY scripts ./scripts
COPY alembic.ini .

ENV PYTHONPATH=/code:/code/engine

EXPOSE 8000

CMD ["sh", "-c", "python scripts/run_migrations.py && exec uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000}"]
