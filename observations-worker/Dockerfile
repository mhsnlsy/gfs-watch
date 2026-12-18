FROM python:3.12-slim

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    GNSS_INGEST_URL=https://gfs-watch-stations.muhsin-ulusoy.workers.dev/api/gnss/ista

RUN apt-get update \
    && apt-get install -y --no-install-recommends build-essential git ca-certificates curl \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY scripts/gnss_ista/ /app/scripts/gnss_ista/
COPY scripts/update_igra_observations.py /app/scripts/update_igra_observations.py
COPY scripts/update_gts_raob_observations.py /app/scripts/update_gts_raob_observations.py
COPY scripts/test_gnss_ista.py /app/scripts/test_gnss_ista.py
COPY scripts/test_igra_observations.py /app/scripts/test_igra_observations.py
COPY scripts/test_gts_raob_observations.py /app/scripts/test_gts_raob_observations.py
COPY data/igra-climatology.json /app/data/igra-climatology.json
COPY observations-worker/container/server.py /app/server.py

RUN python -m pip install --no-cache-dir \
      "hatanaka==2.8.0" \
      "numpy==2.1.3" \
      "fm35_decoder==2.0.2" \
    && git clone --depth 1 --branch demo5 https://github.com/rtklibexplorer/RTKLIB.git /tmp/rtklib \
    && (make -C /tmp/rtklib/app/consapp/rnx2rtkp/gcc -j4 >/dev/null 2>&1 || make -C /tmp/rtklib/app/consapp/rnx2rtkp/gcc) \
    && install -m 0755 /tmp/rtklib/app/consapp/rnx2rtkp/gcc/rnx2rtkp /usr/local/bin/rnx2rtkp \
    && (curl --fail --location --retry 3 --max-time 240 \
      -o /app/scripts/gnss_ista/igs20.atx \
      https://igs.bkg.bund.de/root_ftp/IGS/station/general/igs20.atx \
      || curl --fail --location --retry 3 --max-time 240 \
      -o /app/scripts/gnss_ista/igs20.atx \
      https://files.igs.org/pub/station/general/igs20.atx) \
    && cd /app \
    && python -m unittest discover -s /app/scripts -p "test_gnss_ista.py" -v \
    && python -m unittest discover -s /app/scripts -p "test_igra_observations.py" -v \
    && python -m unittest discover -s /app/scripts -p "test_gts_raob_observations.py" -v \
    && python -m py_compile /app/server.py \
      /app/scripts/gnss_ista/ista_job.py \
      /app/scripts/gnss_ista/merge_obs.py \
      /app/scripts/gnss_ista/tec.py \
      /app/scripts/update_igra_observations.py \
      /app/scripts/update_gts_raob_observations.py \
    && (rnx2rtkp --help >/dev/null 2>&1 || true)

EXPOSE 8080
CMD ["python", "-u", "/app/server.py"]
