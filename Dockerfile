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
    TAHBEER_WHISPER_QURAN_MODEL=/opt/whisper/quran \
    TAHBEER_WHISPER_GENERAL_MODEL=/opt/whisper/general \
    TAHBEER_WHISPER_THREADS=4 \
    TAHBEER_WHISPER_WORKERS=2 \
    TAHBEER_WHISPER_BEAM=3 \
    TAHBEER_WORKER_CONCURRENCY=3 \
    TAHBEER_APP_ORIGIN=https://tahbeer.ghawadi.com \
    TAHBEER_CORS_ORIGINS=https://tahbeer.ghawadi.com

# Free system media tooling: FFmpeg (probe/transcode/HLS/waveform), Chromaprint fpcalc when available.
RUN apt-get update \
    && apt-get install -y --no-install-recommends ffmpeg curl unzip ca-certificates libgomp1 \
    && (apt-get install -y --no-install-recommends libchromaprint-tools || true) \
    && rm -rf /var/lib/apt/lists/*

# Free offline Arabic speech recognition (faster-whisper / CTranslate2, Apache-2.0).
# Tarteel's Quran fine-tuned Whisper-base model for recitations and OpenAI's
# multilingual Whisper-base for other content. Used only for draft lyrics and
# analysis suggestions; every draft is reviewed by the editorial team.
ARG WHISPER_QURAN_SHA=b704f0275faa945b52c01180a1f579d2cee119fd
ARG WHISPER_GENERAL_SHA=ebe41f70d5b6dfa9166e2c581c45c9c0cfc57b66
RUN mkdir -p /opt/whisper/quran /opt/whisper/general \
    && for f in added_tokens.json config.json model.bin normalizer.json preprocessor_config.json special_tokens_map.json tokenizer.json tokenizer_config.json vocabulary.json; do \
         curl -fsSL --retry 3 --retry-delay 2 "https://huggingface.co/hkhan0327/faster-whisper-base-ar-quran/resolve/${WHISPER_QURAN_SHA}/$f" -o "/opt/whisper/quran/$f" || exit 1; \
       done \
    && for f in config.json model.bin tokenizer.json vocabulary.txt; do \
         curl -fsSL --retry 3 --retry-delay 2 "https://huggingface.co/Systran/faster-whisper-base/resolve/${WHISPER_GENERAL_SHA}/$f" -o "/opt/whisper/general/$f" || exit 1; \
       done

WORKDIR /app
COPY backend/requirements.txt /app/backend/requirements.txt
RUN pip install --no-cache-dir -r /app/backend/requirements.txt

COPY backend/app /app/backend/app
COPY seed_assets /app/seed_assets
COPY --from=frontend /build/frontend/dist /app/frontend/dist

RUN mkdir -p /data && useradd --create-home --uid 10001 tahbeer && chown -R tahbeer:tahbeer /app /data /opt/whisper
USER tahbeer

VOLUME ["/data"]
EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=6s --start-period=90s --retries=6 \
    CMD curl -fsS http://127.0.0.1:8000/api/health || exit 1

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--workers", "1", "--proxy-headers", "--forwarded-allow-ips", "*"]
