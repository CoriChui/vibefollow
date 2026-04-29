FROM python:3.12-slim

# Install build tools needed by some markitdown[pdf,docx] native deps at install time,
# then purge them to keep the final image small.
RUN apt-get update \
    && apt-get install -y --no-install-recommends gcc g++ \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY requirements.txt ./

# Install Python deps — no cache dir keeps image lean.
RUN pip install --no-cache-dir -r requirements.txt \
    && apt-get purge -y --auto-remove gcc g++ 2>/dev/null || true

COPY app/ ./app/

EXPOSE 8080

# Body size cap: sidecar accepts up to ~10 MB (5 MB KB_FETCH_MAX_BYTES + multipart envelope overhead).
# Configured via Starlette/FastAPI at runtime; uvicorn itself has no separate limit.
HEALTHCHECK --interval=15s --timeout=5s --start-period=10s --retries=3 \
    CMD python -c "import urllib.request; urllib.request.urlopen('http://localhost:8080/healthz')" || exit 1

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8080", "--workers", "1"]
