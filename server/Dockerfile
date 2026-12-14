FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /app
COPY server/requirements.txt ./requirements.txt
RUN pip install --no-cache-dir -r requirements.txt
COPY server/app.py ./app.py
COPY server/alembic.ini ./alembic.ini
COPY server/migrations ./migrations
EXPOSE 8001
CMD ["sh", "-c", "alembic -c alembic.ini upgrade head && uvicorn app:app --host 0.0.0.0 --port 8001"]
