FROM mwader/static-ffmpeg:9.1 AS ffmpeg

FROM rust:1-bookworm AS builder

WORKDIR /app
COPY Cargo.toml Cargo.lock ./
COPY .sqlx ./.sqlx
COPY migrations ./migrations
COPY src ./src
COPY --from=ffmpeg /ffmpeg /usr/local/bin/ffmpeg
COPY --from=ffmpeg /ffprobe /usr/local/bin/ffprobe

ENV SQLX_OFFLINE=true \
    SWAGGER_UI_DOWNLOAD_URL=https://codeload.github.com/swagger-api/swagger-ui/zip/refs/tags/v5.17.14
RUN cargo build --release

FROM debian:bookworm-slim

# curl backs the container healthcheck; ca-certificates is required for HTTPS
# calls to Google/R2. The backend runs as an unprivileged user and only owns
# the storage directory (uploaded media is the only writable path).
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --system --uid 10001 --no-create-home --shell /usr/sbin/nologin swipe

WORKDIR /app
COPY --from=builder /app/target/release/backend /usr/local/bin/backend
COPY --from=builder /usr/local/bin/ffmpeg /usr/local/bin/ffmpeg
COPY --from=builder /usr/local/bin/ffprobe /usr/local/bin/ffprobe
COPY migrations ./migrations

# Safe defaults that do NOT include environment-specific URLs. Set
# LOCAL_MEDIA_BASE_URL / PUBLIC_APP_URL / R2_PUBLIC_URL_PREFIX in .env.
ENV HOST=0.0.0.0 \
    PORT=8000 \
    BASE_DIR=/app \
    DATABASE_URL=sqlite:///app/storage/app.db \
    COOKIE_SECURE=true

RUN mkdir -p /app/storage/uploads /app/storage/hls /app/storage/processing \
    /app/storage/videos /app/storage/avatars /app/storage/banners /app/storage/comments \
    && chown -R swipe:swipe /app/storage

USER swipe

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=5 \
    CMD curl -fsS http://127.0.0.1:8000/health || exit 1

CMD ["backend"]
