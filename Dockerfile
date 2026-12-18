# syntax=docker/dockerfile:1.6
# ---------- Frontend build ----------
FROM node:22-bookworm-slim AS frontend
WORKDIR /build/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
RUN npm run build

# ---------- Runtime ----------
FROM python:3.12-slim-bookworm
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PYTHONPATH=/app/backend \
    TAHBEER_ENV=production \
    TAHBEER_DATA_DIR=/data \
    TAHBEER_STATIC_DIR=/app/frontend/dist \
    TAHBEER_SEED_ASSETS=/app/seed_assets \
    TAHBEER_VOSK_MODEL=/opt/vosk/model \
    TAHBEER_APP_ORIGIN=https://tahbeer.ghawadi.com \
    TAHBEER_CORS_ORIGINS=https://tahbeer.ghawadi.com

# Free system media tooling: FFmpeg (probe/transcode/HLS/waveform), Chromaprint fpcalc when available.
RUN apt-get update \
    && apt-get install -y --no-install-recommends ffmpeg curl unzip ca-certificates \
    && (apt-get install -y --no-install-recommends libchromaprint-tools || true) \
    && rm -rf /var/lib/apt/lists/*

# Free offline Arabic speech recognition model (Vosk, Apache-2.0). Used only for draft lyrics/transcripts;
# every draft is reviewed by the editorial team before publication.
ARG VOSK_MODEL_URL=https://alphacephei.com/vosk/models/vosk-model-small-ar-tn-0.1-linto.zip
RUN mkdir -p /opt/vosk && cd /opt/vosk \
    && curl -fsSL --retry 3 --retry-delay 2 "$VOSK_MODEL_URL" -o model.zip \
    && unzip -q model.zip \
    && mv vosk-model-* model \
    && rm -f model.zip

WORKDIR /app
COPY backend/requirements.txt /app/backend/requirements.txt
RUN pip install --no-cache-dir -r /app/backend/requirements.txt

COPY backend/app /app/backend/app
COPY seed_assets /app/seed_assets
COPY --from=frontend /build/frontend/dist /app/frontend/dist

RUN mkdir -p /data && useradd --create-home --uid 10001 tahbeer && chown -R tahbeer:tahbeer /app /data /opt/vosk
USER tahbeer

VOLUME ["/data"]
EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=6s --start-period=90s --retries=6 \
    CMD curl -fsS http://127.0.0.1:8000/api/health || exit 1

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--workers", "1", "--proxy-headers", "--forwarded-allow-ips", "*"]
