# Multi-stage Dockerfile for self-hosting Alt-F-Tetra relay-server
FROM rust:slim-bookworm AS builder
WORKDIR /app

COPY Cargo.toml Cargo.lock ./
COPY crates/core crates/core
COPY crates/core-wasm crates/core-wasm
COPY crates/verifier-cli crates/verifier-cli
COPY crates/protocol crates/protocol
COPY crates/relay-server crates/relay-server
COPY rulesets rulesets

RUN cargo build --release -p alt-f-tetra-relay-server

FROM debian:bookworm-slim
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --system --no-create-home --uid 10001 relay

COPY --from=builder /app/target/release/alt-f-tetra-relay-server /usr/local/bin/alt-f-tetra-relay-server

USER relay
EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
    CMD curl -fsS "http://127.0.0.1:${PORT:-8080}/health" || exit 1

ENTRYPOINT ["alt-f-tetra-relay-server"]
CMD ["--server-id", "alt-f-tetra-community-node"]
