FROM mwader/static-ffmpeg:7.0 AS ffmpeg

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

WORKDIR /app
COPY --from=builder /app/target/release/backend /usr/local/bin/backend
COPY --from=builder /usr/local/bin/ffmpeg /usr/local/bin/ffmpeg
COPY --from=builder /usr/local/bin/ffprobe /usr/local/bin/ffprobe
COPY --from=builder /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/ca-certificates.crt
COPY migrations ./migrations

ENV HOST=0.0.0.0 \
    PORT=8000 \
    BASE_DIR=/app \
    DATABASE_URL=sqlite:///app/storage/app.db \
    COOKIE_SECURE=false \
    R2_PUBLIC_URL_PREFIX=http://localhost:8000/media

RUN mkdir -p /app/storage/uploads /app/storage/hls /app/storage/processing

EXPOSE 8000

CMD ["backend"]
