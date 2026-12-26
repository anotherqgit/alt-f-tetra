# Multi-stage Dockerfile for self-hosting Alt-F-Tetra relay-server
FROM rust:1.85-slim AS builder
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
RUN apt-get update && apt-get install -y ca-certificates && rm -rf /var/lib/apt/lists/*
COPY --from=builder /app/target/release/alt-f-tetra-relay-server /usr/local/bin/alt-f-tetra-relay-server

EXPOSE 8080
ENTRYPOINT ["alt-f-tetra-relay-server"]
CMD ["--bind", "0.0.0.0:8080", "--server-id", "alt-f-tetra-community-node"]
