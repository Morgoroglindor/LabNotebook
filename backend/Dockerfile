# The notebook's API server: Django + the instrument readers, run by gunicorn behind Caddy.
FROM python:3.13-slim

ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 DJANGO_DEBUG=0
WORKDIR /app

# Java for OPSIN (compound names -> structures) and Tesseract with English and Portuguese (OCR of scanned pages), for
# the knowledge library
RUN apt-get update && apt-get install -y --no-install-recommends default-jre-headless tesseract-ocr tesseract-ocr-eng tesseract-ocr-por && rm -rf /var/lib/apt/lists/*

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY . .
RUN DJANGO_SECRET_KEY=build-only python manage.py collectstatic --noinput \
    && useradd --create-home --uid 1000 notebook && mkdir -p /data/media && chown -R notebook /data /app
USER notebook

EXPOSE 8000
# Uploads are read while the request waits (a large LC-MS file takes a few seconds), hence the long timeout.
CMD ["sh", "-c", "python manage.py migrate --noinput && python manage.py read_pending && gunicorn config.wsgi --bind 0.0.0.0:8000 --workers 3 --timeout 300 --access-logfile -"]
