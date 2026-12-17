FROM python:3.12-slim

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app/pressure_centers

COPY scripts/pressure_centers/ /app/pressure_centers/
COPY gfs-grib-worker/container/requirements.txt /app/requirements.txt

RUN python -m pip install --no-cache-dir --upgrade pip \
    && python -m pip install --no-cache-dir -r /app/requirements.txt \
    && python -m eccodes selfcheck \
    && python -m unittest -v test_detector.py

WORKDIR /app
COPY gfs-grib-worker/container/server.py /app/server.py

EXPOSE 8080
CMD ["python", "-u", "/app/server.py"]
